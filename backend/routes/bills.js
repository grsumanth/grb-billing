const express = require('express');
const pool = require('../db');
const { generateBillPDF } = require('../pdfHelper');
const { uploadPDF } = require('../supabaseHelper');
const adminOnly = require('../middleware/adminOnly');
const { auditLog, writeAuditLog } = require('../middleware/auditLog');

const router = express.Router();

// ── Helper: compute payment status from paid/balance ──
function computePaymentStatus(amountPaid, balanceAmount) {
  const paid = parseFloat(amountPaid) || 0;
  const balance = parseFloat(balanceAmount) || 0;
  if (balance <= 0 && paid > 0) return 'paid';
  if (balance > 0 && paid > 0) return 'partial';
  return 'unpaid';
}

// ── Helper: validate items array ──────────────────────
function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return 'At least one item is required.';
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.product_name || typeof item.product_name !== 'string' || !item.product_name.trim()) {
      return `Item ${i + 1} is missing a product name.`;
    }
    const price = parseFloat(item.price);
    if (isNaN(price) || price < 0) {
      return `Item ${i + 1} has an invalid price. Price must be zero or positive.`;
    }
    const numQty = Number(item.quantity);
    if (!Number.isInteger(numQty) || numQty < 1) {
      return `Item ${i + 1} has an invalid quantity. Quantity must be a positive whole number.`;
    }
  }
  return null; // valid
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills/customer-outstanding — get outstanding balance for a customer
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/customer-outstanding', async (req, res) => {
  try {
    const { customer_id, customer_name } = req.query;
    if (!customer_id && !customer_name) {
      return res.status(400).json({ error: 'customer_id or customer_name is required' });
    }

    let query = `
      SELECT COALESCE(SUM(balance_amount), 0) AS outstanding_balance
      FROM bills
      WHERE balance_amount > 0
        AND cancelled_at IS NULL
        AND deleted_at IS NULL
    `;
    let params = [];
    if (customer_id) {
      params.push(customer_id);
      query += ` AND customer_id = $${params.length}`;
    } else {
      params.push(customer_name);
      query += ` AND customer_name ILIKE $${params.length}`;
    }

    const result = await pool.query(query, params);
    res.json({ outstanding_balance: parseFloat(result.rows[0].outstanding_balance) || 0 });
  } catch (err) {
    console.error('Fetch customer outstanding error:', err.message);
    res.status(500).json({ error: 'Failed to fetch customer outstanding balance.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills — list all bills (active only)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/', async (req, res) => {
  try {
    const { date, customer } = req.query;
    let query = `
      SELECT b.*, c.phone AS customer_phone,
        COALESCE(bi.items_count, 0) AS items_count
      FROM bills b 
      LEFT JOIN customers c ON b.customer_id = c.id
      LEFT JOIN (
        SELECT bill_id, COUNT(*) AS items_count
        FROM bill_items
        GROUP BY bill_id
      ) bi ON bi.bill_id = b.id
      WHERE b.cancelled_at IS NULL AND b.deleted_at IS NULL
    `;
    let params = [];
    let conds = [];

    if (date) {
      params.push(date);
      conds.push(`DATE(b.created_at) = $${params.length}`);
    }
    if (customer) {
      params.push(`%${customer}%`);
      conds.push(`b.customer_name ILIKE $${params.length}`);
    }

    if (conds.length) query += ' AND ' + conds.join(' AND ');
    query += ' ORDER BY b.created_at DESC';

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Fetch bills error:', err.message);
    res.status(500).json({ error: 'Failed to fetch bills.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills/:id — single bill + items
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id', async (req, res) => {
  try {
    const bill = await pool.query(
      `SELECT b.*, c.phone AS customer_phone 
       FROM bills b 
       LEFT JOIN customers c ON b.customer_id = c.id 
       WHERE b.id = $1`,
      [req.params.id]
    );
    if (!bill.rows.length) return res.status(404).json({ error: 'Bill not found.' });

    const items = await pool.query(
      'SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id',
      [req.params.id]
    );

    const fullBillData = {
      ...bill.rows[0],
      items: items.rows,
      is_permanent: true,
      accessed_at: new Date().toISOString()
    };

    res.json(fullBillData);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch bill.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/bills — create a new bill
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/',
  auditLog('BILL_CREATED', 'bill', (req) => null, (req) => ({ customer_name: req.body?.customer_name })),
  async (req, res) => {
    const client = await pool.connect();
    try {
      const { customer_name, customer_id, items, gst_percent, show_balance, previous_balance } = req.body;

      if (!customer_name || typeof customer_name !== 'string' || !customer_name.trim()) {
        return res.status(400).json({ error: 'Customer name is required.' });
      }

      // Validate items
      const itemError = validateItems(items);
      if (itemError) return res.status(400).json({ error: itemError });

      await client.query('BEGIN');

      const subtotal = Math.round(items.reduce((s, i) => s + (parseFloat(i.price) * parseInt(i.quantity, 10)), 0) * 100) / 100;
      const gstPct = parseFloat(gst_percent) || 0;
      const gstAmount = Math.round(subtotal * (gstPct / 100) * 100) / 100;
      const itemsTotal = Math.round((subtotal + gstAmount) * 100) / 100;

      const reqPrevBalance = parseFloat(previous_balance) || 0;
      const finalTotal = itemsTotal; // Bill total is just the current items total

      // Balance fields
      const paid = parseFloat(req.body.amount_paid) || 0;
      const balance = (req.body.balance_amount !== undefined && req.body.balance_amount !== null && !isNaN(parseFloat(req.body.balance_amount))) ? Math.round(parseFloat(req.body.balance_amount) * 100) / 100 : itemsTotal;
      const showBal = show_balance !== false; // default true
      const status = computePaymentStatus(paid, balance);

      // Get next sequential bill number
      const seqResult = await client.query(`SELECT nextval('bill_number_seq') AS num`);
      const billId = String(seqResult.rows[0].num);

      // 1. Insert new bill
      await client.query(
        `INSERT INTO bills (id, customer_name, customer_id, gst_percent, gst_amount, subtotal, total, amount_paid, balance_amount, payment_status, show_balance, previous_balance, backup_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [billId, customer_name.trim(), customer_id || null, gstPct, gstAmount, subtotal, finalTotal, paid, balance, status, showBal, reqPrevBalance, status === 'paid' ? 'Pending' : 'Pending (Waiting for Payment)']
      );

      // 2. Old bills are kept active and separate (no balance resets upon new bill creation)

      for (const item of items) {
        await client.query(
          `INSERT INTO bill_items (id, bill_id, product_id, product_name, type, quantity, price, total)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7)`,
          [billId, item.product_id || null, item.product_name.trim(), item.type || 'Piece', parseInt(item.quantity, 10), parseFloat(item.price), Math.round(parseFloat(item.price) * parseInt(item.quantity, 10) * 100) / 100]
        );
      }

      await client.query('COMMIT');

      const saved = await pool.query('SELECT * FROM bills WHERE id = $1', [billId]);
      const savedItems = await pool.query('SELECT * FROM bill_items WHERE bill_id = $1', [billId]);

      // Generate and upload PDF
      let pdfUrl = null;
      try {
        const pdfBuffer = await generateBillPDF(saved.rows[0], savedItems.rows);

        // Store PDF in local server storage
        try {
          const { savePDFLocally } = require('../pdfHelper');
          savePDFLocally(billId, pdfBuffer);
        } catch (localErr) {
          console.error('⚠️ PDF local save error:', localErr.message);
        }

        // Store PDF in Supabase storage
        pdfUrl = await uploadPDF(billId, pdfBuffer);
        if (pdfUrl) {
          await pool.query('UPDATE bills SET pdf_url = $1 WHERE id = $2', [pdfUrl, billId]);
          saved.rows[0].pdf_url = pdfUrl;
        }

        // Trigger GDrive backup immediately in background ONLY if paid
        if (saved.rows[0].payment_status === 'paid') {
          const { uploadPDFToDrive } = require('../googleDriveHelper');
          uploadPDFToDrive(billId, pdfBuffer).catch(gdErr => {
            console.error(`⚠️ Immediate GDrive backup failed for Bill #${billId}:`, gdErr.message);
          });
        }
      } catch (pdfErr) {
        console.error('⚠️ PDF Upload/Generation background error:', pdfErr.message);
      }

      // Update audit log with the actual bill ID now that we have it
      writeAuditLog({
        action: 'BILL_CREATED',
        resourceType: 'bill',
        resourceId: billId,
        metadata: { customer_name: customer_name.trim(), total: finalTotal, payment_status: status }
      }, req);

      res.status(201).json({ ...saved.rows[0], items: savedItems.rows });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Create bill error:', err.message);
      res.status(500).json({ error: 'Failed to create bill.' });
    } finally {
      client.release();
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PUT /api/bills/:id/balance — update balance
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.put('/:id/balance',
  auditLog('BILL_PAYMENT_UPDATED', 'bill', (req) => req.params.id),
  async (req, res) => {
    const client = await pool.connect();
    try {
      const { amount_paid, balance_amount, note } = req.body;
      const billId = req.params.id;

      // Get current bill
      const current = await pool.query('SELECT * FROM bills WHERE id = $1 AND cancelled_at IS NULL AND deleted_at IS NULL', [billId]);
      if (!current.rows.length) return res.status(404).json({ error: 'Bill not found.' });

      const oldBill = current.rows[0];
      const newPaid = parseFloat(amount_paid) || 0;
      const newBal = parseFloat(balance_amount) || 0;
      const newStatus = computePaymentStatus(newPaid, newBal);

      const paidBillsToBackup = [];
      const updatedBillIds = new Set();

      await client.query('BEGIN');

      const netPaid = newPaid - (parseFloat(oldBill.amount_paid) || 0);

      if (netPaid > 0) {
        let outstandingRes;
        if (oldBill.customer_id) {
          outstandingRes = await client.query(
            `SELECT * FROM bills WHERE customer_id = $1 AND balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL ORDER BY created_at ASC`,
            [oldBill.customer_id]
          );
        } else {
          outstandingRes = await client.query(
            `SELECT * FROM bills WHERE customer_name ILIKE $1 AND customer_id IS NULL AND balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL ORDER BY created_at ASC`,
            [oldBill.customer_name]
          );
        }

        let remainingPayment = netPaid;
        for (const row of outstandingRes.rows) {
          if (remainingPayment <= 0) break;
          const currentBal = parseFloat(row.balance_amount) || 0;
          const currentPaid = parseFloat(row.amount_paid) || 0;

          if (currentBal <= remainingPayment) {
            const applyAmt = currentBal;
            const nextPaid = currentPaid + applyAmt;
            const nextBal = 0;
            const nextStatus = 'paid';
            await client.query(
              `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
              [nextPaid, nextBal, nextStatus, row.id]
            );
            updatedBillIds.add(row.id);
            if (!paidBillsToBackup.includes(row.id)) {
              paidBillsToBackup.push(row.id);
            }
            await client.query(
              `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
              [row.id, currentBal, nextBal, currentPaid, nextPaid, row.id === billId ? (note || null) : `Payment allocated from Bill #${billId} receipt. ${note ? 'Note: ' + note : ''}`]
            );
            remainingPayment -= applyAmt;
          } else {
            const applyAmt = remainingPayment;
            const nextPaid = currentPaid + applyAmt;
            const nextBal = currentBal - applyAmt;
            const nextStatus = 'partial';
            await client.query(
              `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
              [nextPaid, nextBal, nextStatus, row.id]
            );
            updatedBillIds.add(row.id);
            await client.query(
              `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
              [row.id, currentBal, nextBal, currentPaid, nextPaid, row.id === billId ? (note || null) : `Partial payment allocated from Bill #${billId} receipt. ${note ? 'Note: ' + note : ''}`]
            );
            remainingPayment = 0;
          }
        }
        // If there's still leftover payment (overpayment), apply it to the current bill
        if (remainingPayment > 0) {
          const curFresh = await client.query('SELECT amount_paid, balance_amount FROM bills WHERE id = $1', [billId]);
          const curPaid = parseFloat(curFresh.rows[0].amount_paid) || 0;
          const curBal = parseFloat(curFresh.rows[0].balance_amount) || 0;
          const nextPaid = curPaid + remainingPayment;
          const nextBal = Math.max(0, curBal - remainingPayment);
          const nextStatus = computePaymentStatus(nextPaid, nextBal);
          await client.query(
            `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
            [nextPaid, nextBal, nextStatus, billId]
          );
          updatedBillIds.add(billId);
          if (nextStatus === 'paid' && !paidBillsToBackup.includes(billId)) {
            paidBillsToBackup.push(billId);
          }
          await client.query(
            `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
            [billId, curBal, nextBal, curPaid, nextPaid, `Overpayment credit applied. ${note ? 'Note: ' + note : ''}`]
          );
        }
      } else {
        // Standard update for no-op or adjustments
        await client.query(
          `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
          [newPaid, newBal, newStatus, billId]
        );
        updatedBillIds.add(billId);
        if (newStatus === 'paid' && !paidBillsToBackup.includes(billId)) {
          paidBillsToBackup.push(billId);
        }
        await client.query(
          `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
          [billId, parseFloat(oldBill.balance_amount) || 0, newBal, parseFloat(oldBill.amount_paid) || 0, newPaid, note || null]
        );
      }

      await client.query('COMMIT');

      // Regenerate and upload PDF for all modified bills
      for (const modId of updatedBillIds) {
        try {
          const billQuery = await pool.query(
            `SELECT b.*, c.phone AS customer_phone 
             FROM bills b 
             LEFT JOIN customers c ON b.customer_id = c.id 
             WHERE b.id = $1`,
            [modId]
          );
          const itemsQuery = await pool.query(
            'SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id',
            [modId]
          );
          if (billQuery.rows.length) {
            const pdfBuffer = await generateBillPDF(billQuery.rows[0], itemsQuery.rows);

            // Save locally
            try {
              const { savePDFLocally } = require('../pdfHelper');
              savePDFLocally(modId, pdfBuffer);
            } catch (localErr) {
              console.error(`⚠️ PDF local save error for mod bill #${modId}:`, localErr.message);
            }

            // Upload to Supabase
            const newPdfUrl = await uploadPDF(modId, pdfBuffer);
            if (newPdfUrl) {
              await pool.query('UPDATE bills SET pdf_url = $1 WHERE id = $2', [newPdfUrl, modId]);
            }
          }
        } catch (pdfErr) {
          console.error(`⚠️ Failed to regenerate PDF for updated Bill #${modId}:`, pdfErr.message);
        }
      }

      // Trigger GDrive backup for any bills that became paid
      if (paidBillsToBackup.length > 0) {
        try {
          const { uploadPDFToDrive } = require('../googleDriveHelper');
          for (const paidId of paidBillsToBackup) {
            uploadPDFToDrive(paidId).catch(gdErr => {
              console.error(`⚠️ GDrive backup failed for paid Bill #${paidId}:`, gdErr.message);
            });
          }
        } catch (backupLoadErr) {
          console.error('⚠️ Failed to load Google Drive helper or backup paid bills:', backupLoadErr.message);
        }
      }

      const updated = await pool.query('SELECT * FROM bills WHERE id = $1', [billId]);
      res.json(updated.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Update balance error:', err.message);
      res.status(500).json({ error: 'Failed to update balance.' });
    } finally {
      client.release();
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills/:id/balance-history
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id/balance-history', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM balance_history WHERE bill_id = $1 ORDER BY changed_at DESC',
      [req.params.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch balance history.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DELETE /api/bills/:id — SOFT CANCEL (admin only)
//  Does NOT permanently delete the record.
//  Sets cancelled_at, cancelled_by, cancel_reason.
//  The bill remains in the database for audit purposes.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.delete('/:id',
  adminOnly,
  auditLog('BILL_CANCELLED', 'bill', (req) => req.params.id, (req) => ({ reason: req.body?.reason })),
  async (req, res) => {
    try {
      const { reason } = req.body || {};
      const billId = req.params.id;

      // Check bill exists and is not already cancelled
      const existing = await pool.query(
        'SELECT id, cancelled_at FROM bills WHERE id = $1',
        [billId]
      );
      if (!existing.rows.length) {
        return res.status(404).json({ error: 'Bill not found.' });
      }
      if (existing.rows[0].cancelled_at) {
        return res.status(400).json({ error: 'Bill is already cancelled.' });
      }

      // Soft cancel: preserve the record, just mark it cancelled
      const result = await pool.query(
        `UPDATE bills 
         SET cancelled_at = NOW(), cancelled_by = $1, cancel_reason = $2
         WHERE id = $3
         RETURNING id, cancelled_at, cancel_reason`,
        [req.user.id, reason || null, billId]
      );

      res.json({
        message: 'Bill cancelled successfully. Record preserved for audit purposes.',
        bill_id: result.rows[0].id,
        cancelled_at: result.rows[0].cancelled_at,
        cancel_reason: result.rows[0].cancel_reason
      });
    } catch (err) {
      console.error('Cancel bill error:', err.message);
      res.status(500).json({ error: 'Failed to cancel bill.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills/:id/full — complete report data
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id/full', async (req, res) => {
  try {
    const bill = await pool.query('SELECT * FROM bills WHERE id = $1', [req.params.id]);
    if (!bill.rows.length) return res.status(404).json({ error: 'Bill not found.' });

    const items = await pool.query(
      'SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id',
      [req.params.id]
    );

    const fullReport = {
      bill: bill.rows[0],
      items: items.rows,
      report_metadata: {
        generated_at: new Date().toISOString(),
        report_id: req.params.id,
        is_permanent: true,
        total_items: items.rows.length,
        grand_total: bill.rows[0].total
      }
    };

    res.json(fullReport);
  } catch (err) {
    console.error('Error fetching full report:', err.message);
    res.status(500).json({ error: 'Failed to fetch complete report.' });
  }
});

module.exports = router;