const express = require('express');
const crypto = require('crypto');
const pool = require('../db');
const { generateBillPDF } = require('../pdfHelper');
const { uploadPDF } = require('../supabaseHelper');
const adminOnly = require('../middleware/adminOnly');
const { auditLog, writeAuditLog } = require('../middleware/auditLog');
const {
  toPaise,
  toRupees,
  toRupeesStr,
  calcItemTotalPaise,
  calcSubtotalPaise,
  calcGstAmountPaise,
  computePaymentStatusFromPaise
} = require('../helpers/moneyHelper');

const router = express.Router();

// ── Helper: validate items array and financial bounds ──
function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return 'At least one item is required.';
  }
  if (items.length > 500) {
    return 'Too many items in a single bill (maximum 500 items allowed).';
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object') {
      return `Item ${i + 1} is invalid.`;
    }

    if (!item.product_name || typeof item.product_name !== 'string' || !item.product_name.trim()) {
      return `Item ${i + 1} is missing a product name.`;
    }
    if (item.product_name.trim().length > 150) {
      return `Item ${i + 1} product name exceeds 150 characters.`;
    }

    const price = parseFloat(item.price);
    if (isNaN(price) || price < 0 || !isFinite(price)) {
      return `Item ${i + 1} has an invalid price. Price must be zero or positive.`;
    }
    if (price > 10000000) {
      return `Item ${i + 1} price exceeds maximum allowed limit (₹10,000,000).`;
    }

    const numQty = Number(item.quantity);
    if (!Number.isInteger(numQty) || numQty < 1) {
      return `Item ${i + 1} has an invalid quantity. Quantity must be a positive whole number (minimum 1).`;
    }
    if (numQty > 100000) {
      return `Item ${i + 1} quantity exceeds maximum allowed limit (100,000).`;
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

const {
  parsePagination,
  sendPaginatedResponse,
  sendApiError,
  validateSort,
  isValidUUID,
  isNonNegativeNumber,
  isPositiveInt
} = require('../helpers/validationHelper');

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills — list bills with scalable pagination & filters
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/', async (req, res) => {
  try {
    const { date, start_date, end_date, customer, customer_id, payment_status, status, sort } = req.query;
    const { page, limit, offset, isEnveloped } = parsePagination(req.query, 50, 100);

    let whereConds = [];
    let params = [];

    // 1. Status filter (default active, cancelled, all)
    if (status === 'cancelled') {
      whereConds.push('b.cancelled_at IS NOT NULL');
    } else if (status !== 'all') {
      whereConds.push('b.cancelled_at IS NULL AND b.deleted_at IS NULL');
    }

    // 2. Date filters (validated to prevent 500 SQL timestamp syntax errors)
    const isValidDateInput = (val) => typeof val === 'string' && !isNaN(Date.parse(val.trim()));
    if (date) {
      if (!isValidDateInput(date)) return sendApiError(res, req, 400, 'Invalid date filter format.', 'VALIDATION_ERROR');
      params.push(date.trim());
      whereConds.push(`DATE(b.created_at) = $${params.length}`);
    } else if (start_date && end_date) {
      if (!isValidDateInput(start_date) || !isValidDateInput(end_date)) {
        return sendApiError(res, req, 400, 'Invalid start_date or end_date format.', 'VALIDATION_ERROR');
      }
      params.push(start_date.trim(), end_date.trim());
      whereConds.push(`b.created_at BETWEEN $${params.length - 1}::timestamp AND $${params.length}::timestamp + interval '1 day'`);
    } else if (start_date) {
      if (!isValidDateInput(start_date)) return sendApiError(res, req, 400, 'Invalid start_date format.', 'VALIDATION_ERROR');
      params.push(start_date.trim());
      whereConds.push(`b.created_at >= $${params.length}::timestamp`);
    } else if (end_date) {
      if (!isValidDateInput(end_date)) return sendApiError(res, req, 400, 'Invalid end_date format.', 'VALIDATION_ERROR');
      params.push(end_date.trim());
      whereConds.push(`b.created_at <= $${params.length}::timestamp + interval '1 day'`);
    }

    // 3. Customer filters
    if (customer_id) {
      if (!isValidUUID(customer_id)) return sendApiError(res, req, 400, 'Invalid customer_id UUID format.', 'INVALID_ID');
      params.push(customer_id);
      whereConds.push(`b.customer_id = $${params.length}`);
    } else if (customer) {
      params.push(`%${String(customer).trim()}%`);
      whereConds.push(`b.customer_name ILIKE $${params.length}`);
    }

    // 4. Payment status filter
    if (payment_status && ['unpaid', 'partial', 'paid'].includes(payment_status.toLowerCase())) {
      params.push(payment_status.toLowerCase());
      whereConds.push(`b.payment_status = $${params.length}`);
    }

    const whereClause = whereConds.length ? ' WHERE ' + whereConds.join(' AND ') : '';

    // Count total matching records
    const countSql = `SELECT COUNT(*) AS total FROM bills b ${whereClause}`;
    const countRes = await pool.query(countSql, params);
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    // Sorting allowlist
    const sortMap = {
      'created_at_desc': 'b.created_at DESC',
      'created_at_asc': 'b.created_at ASC',
      'total_desc': 'b.total DESC',
      'total_asc': 'b.total ASC',
      'balance_desc': 'b.balance_amount DESC',
      'balance_asc': 'b.balance_amount ASC'
    };
    const orderClause = validateSort(sort, sortMap, 'b.created_at DESC');

    // Fetch paginated slice with item counts
    const queryParams = [...params];
    queryParams.push(limit);
    const limitParam = `$${queryParams.length}`;
    queryParams.push(offset);
    const offsetParam = `$${queryParams.length}`;

    const dataSql = `
      SELECT b.*, c.phone AS customer_phone,
        COALESCE(bi.items_count, 0) AS items_count
      FROM bills b 
      LEFT JOIN customers c ON b.customer_id = c.id
      LEFT JOIN (
        SELECT bill_id, COUNT(*) AS items_count
        FROM bill_items
        GROUP BY bill_id
      ) bi ON bi.bill_id = b.id
      ${whereClause}
      ORDER BY ${orderClause}
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const result = await pool.query(dataSql, queryParams);

    return sendPaginatedResponse(req, res, result.rows, totalCount, page, limit, isEnveloped);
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
    if (!req.params.id || typeof req.params.id !== 'string' || !req.params.id.trim() || req.params.id.length > 100) {
      return sendApiError(res, req, 400, 'Invalid bill ID format.', 'INVALID_ID');
    }

    const bill = await pool.query(
      `SELECT b.*, c.phone AS customer_phone 
       FROM bills b 
       LEFT JOIN customers c ON b.customer_id = c.id 
       WHERE b.id = $1`,
      [req.params.id]
    );
    if (!bill.rows.length) return sendApiError(res, req, 404, 'Bill not found.', 'NOT_FOUND');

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
    console.error('Fetch bill error:', err.message);
    res.status(500).json({ error: 'Failed to fetch bill.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/bills — create a new bill (Idempotent & Exact Financial Math)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/',
  auditLog('BILL_CREATED', 'bill', (req) => null, (req) => ({ customer_name: req.body?.customer_name })),
  async (req, res) => {
    // 1. Idempotency Key check from header or body
    const rawIdempotencyKey = req.headers['idempotency-key'] || req.body?.idempotency_key;
    const cleanIdempotencyKey = rawIdempotencyKey ? String(rawIdempotencyKey).trim().slice(0, 100) : null;

    let requestHash = null;
    if (cleanIdempotencyKey) {
      // Canonical request payload hash
      const canonicalPayload = {
        customer_name: req.body.customer_name,
        customer_id: req.body.customer_id,
        gst_percent: req.body.gst_percent,
        amount_paid: req.body.amount_paid,
        balance_amount: req.body.balance_amount,
        items: req.body.items,
        previous_balance: req.body.previous_balance
      };
      requestHash = crypto.createHash('sha256').update(JSON.stringify(canonicalPayload)).digest('hex');

      // Pre-check outside transaction to avoid lock overhead for replays
      try {
        const existingKeyRes = await pool.query(
          'SELECT * FROM idempotency_keys WHERE key = $1',
          [cleanIdempotencyKey]
        );
        if (existingKeyRes.rows.length) {
          const record = existingKeyRes.rows[0];
          if (record.request_hash === requestHash) {
            return res.status(record.response_code)
              .set('Idempotent-Replayed', 'true')
              .json(record.response_body);
          } else {
            return res.status(422).json({
              error: 'Idempotency key conflict: request payload differs from original request.'
            });
          }
        }
      } catch (keyErr) {
        // Table may not exist yet if running on initial dev DB
      }
    }

    // 2. Input Validation
    const { customer_name, customer_id, items, gst_percent, show_balance, previous_balance } = req.body;

    if (!customer_name || typeof customer_name !== 'string' || !customer_name.trim()) {
      return sendApiError(res, req, 400, 'Customer name is required.', 'VALIDATION_ERROR');
    }
    if (customer_name.trim().length > 150) {
      return sendApiError(res, req, 400, 'Customer name cannot exceed 150 characters.', 'VALIDATION_ERROR');
    }

    // Validate customer_id UUID if supplied
    if (customer_id && !isValidUUID(customer_id)) {
      return sendApiError(res, req, 400, 'Invalid customer_id format. Must be a valid UUID.', 'INVALID_ID');
    }

    // Validate line items
    const itemError = validateItems(items);
    if (itemError) return sendApiError(res, req, 400, itemError, 'VALIDATION_ERROR');
    for (let i = 0; i < items.length; i++) {
      if (items[i].product_id && !isValidUUID(items[i].product_id)) {
        return sendApiError(res, req, 400, `Item ${i + 1} has an invalid product_id UUID.`, 'INVALID_ID');
      }
    }

    // Validate GST bounds
    const gstPct = parseFloat(gst_percent) || 0;
    if (isNaN(gstPct) || gstPct < 0 || gstPct > 100 || !isFinite(gstPct)) {
      return sendApiError(res, req, 400, 'GST percentage must be between 0% and 100%.', 'VALIDATION_ERROR');
    }

    // Validate payment bounds
    const paidPaise = toPaise(req.body.amount_paid);
    if (paidPaise < 0) {
      return sendApiError(res, req, 400, 'Amount paid cannot be negative.', 'VALIDATION_ERROR');
    }
    if (paidPaise > 10000000000) { // 10 crore
      return sendApiError(res, req, 400, 'Amount paid exceeds maximum allowed limit.', 'VALIDATION_ERROR');
    }

    // 3. Exact Money Calculations (All in integer paise)
    const subtotalPaise = calcSubtotalPaise(items);
    const gstAmountPaise = calcGstAmountPaise(subtotalPaise, gstPct);
    const finalTotalPaise = subtotalPaise + gstAmountPaise;

    // Server ALWAYS recomputes balance_amount — never trust client-submitted value.
    // Note: previous_balance remains tracked on the prior unpaid bill(s) so it is NOT added to this bill's balance_amount (prevents double-counting customer debt).
    const reqPrevBalancePaise = toPaise(previous_balance);
    if (reqPrevBalancePaise < 0 || reqPrevBalancePaise > 10000000000) {
      return sendApiError(res, req, 400, 'Previous balance must be between 0 and ₹10,000,000.', 'VALIDATION_ERROR');
    }
    const balancePaise = Math.max(0, finalTotalPaise - paidPaise);

    const showBal = show_balance !== false;
    const status = computePaymentStatusFromPaise(paidPaise, balancePaise);

    // 4. Database Transaction
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');

      // Atomic in-transaction check for Idempotency Key (handles concurrent parallel posts)
      if (cleanIdempotencyKey) {
        const txKeyCheck = await client.query(
          'SELECT * FROM idempotency_keys WHERE key = $1 FOR UPDATE',
          [cleanIdempotencyKey]
        );
        if (txKeyCheck.rows.length) {
          await client.query('ROLLBACK');
          const record = txKeyCheck.rows[0];
          if (record.request_hash === requestHash) {
            return res.status(record.response_code)
              .set('Idempotent-Replayed', 'true')
              .json(record.response_body);
          } else {
            return res.status(422).json({
              error: 'Idempotency key conflict: request payload differs from original request.'
            });
          }
        }
      }

      // ONLY allocate sequence number after idempotency check passes
      const seqResult = await client.query(`SELECT nextval('bill_number_seq') AS num`);
      const billId = String(seqResult.rows[0].num);

      // Insert Bill (exact rupee strings stored into NUMERIC(10,2))
      await client.query(
        `INSERT INTO bills (id, customer_name, customer_id, gst_percent, gst_amount, subtotal, total, amount_paid, balance_amount, payment_status, show_balance, previous_balance, backup_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          billId,
          customer_name.trim(),
          customer_id || null,
          gstPct,
          toRupeesStr(gstAmountPaise),
          toRupeesStr(subtotalPaise),
          toRupeesStr(finalTotalPaise),
          toRupeesStr(paidPaise),
          toRupeesStr(balancePaise),
          status,
          showBal,
          toRupeesStr(reqPrevBalancePaise),
          status === 'paid' ? 'Pending' : 'Pending (Waiting for Payment)'
        ]
      );

      // Insert Bill Items with exact paise calculations
      for (const item of items) {
        const itemQty = parseInt(item.quantity, 10);
        const itemPricePaise = toPaise(item.price);
        const itemTotalPaise = itemPricePaise * itemQty;

        await client.query(
          `INSERT INTO bill_items (id, bill_id, product_id, product_name, type, quantity, price, total)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7)`,
          [
            billId,
            item.product_id || null,
            item.product_name.trim(),
            item.type || 'Piece',
            itemQty,
            toRupeesStr(itemPricePaise),
            toRupeesStr(itemTotalPaise)
          ]
        );

        // Deduct stock for items linked to a product (floor at 0 to prevent negative stock)
        if (item.product_id) {
          await client.query(
            `UPDATE products SET stock_quantity = GREATEST(0, stock_quantity - $1) WHERE id = $2`,
            [itemQty, item.product_id]
          );
        }
      }

      const saved = await client.query('SELECT * FROM bills WHERE id = $1', [billId]);
      const savedItems = await client.query('SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id', [billId]);
      const responseBody = { ...saved.rows[0], items: savedItems.rows };

      // Persist Idempotency record inside the transaction
      if (cleanIdempotencyKey) {
        try {
          await client.query(
            `INSERT INTO idempotency_keys (key, request_hash, resource_id, response_code, response_body)
             VALUES ($1, $2, $3, $4, $5)`,
            [cleanIdempotencyKey, requestHash, billId, 201, JSON.stringify(responseBody)]
          );
        } catch (idemErr) {
          // If already inserted by concurrent race, rollback and return replayed
          if (idemErr.code === '23505') { // unique_violation
            await client.query('ROLLBACK');
            const raceLookup = await pool.query('SELECT * FROM idempotency_keys WHERE key = $1', [cleanIdempotencyKey]);
            if (raceLookup.rows.length) {
              return res.status(raceLookup.rows[0].response_code)
                .set('Idempotent-Replayed', 'true')
                .json(raceLookup.rows[0].response_body);
            }
          }
          throw idemErr;
        }
      }

      await client.query('COMMIT');

      // Async background PDF generation (non-blocking)
      try {
        const pdfBuffer = await generateBillPDF(saved.rows[0], savedItems.rows);
        const { savePDFLocally } = require('../pdfHelper');
        savePDFLocally(billId, pdfBuffer);

        uploadPDF(billId, pdfBuffer).then(async (pdfUrl) => {
          if (pdfUrl) {
            await pool.query('UPDATE bills SET pdf_url = $1 WHERE id = $2', [pdfUrl, billId]);
          }
        }).catch(err => console.warn('Background Supabase PDF upload error:', err.message));

        if (saved.rows[0].payment_status === 'paid') {
          const { uploadPDFToDrive } = require('../googleDriveHelper');
          uploadPDFToDrive(billId, pdfBuffer).catch(gdErr => {
            console.warn(`Immediate GDrive backup error for Bill #${billId}:`, gdErr.message);
          });
        }
      } catch (pdfErr) {
        console.warn('PDF background generation warning:', pdfErr.message);
      }

      writeAuditLog({
        action: 'BILL_CREATED',
        resourceType: 'bill',
        resourceId: billId,
        metadata: { customer_name: customer_name.trim(), total: toRupees(finalTotalPaise), payment_status: status }
      }, req);

      res.status(201).json(responseBody);
    } catch (err) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch (rbErr) {}
      }
      console.error('Create bill error:', err.message);
      const isDbDown = err.message && err.message.includes('DatabaseUnavailableError');
      res.status(isDbDown ? 503 : 500).json({ error: isDbDown ? 'Database service temporarily unavailable. Please try again later.' : 'Failed to create bill.' });
    } finally {
      if (client) client.release();
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PUT /api/bills/:id/balance — update balance & allocate payments with row locking
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const paymentLocks = new Map();

async function withPaymentLock(key, fn) {
  while (paymentLocks.has(key)) {
    await paymentLocks.get(key);
  }
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  paymentLocks.set(key, promise);
  try {
    return await fn();
  } finally {
    paymentLocks.delete(key);
    resolve();
  }
}

router.put('/:id/balance',
  auditLog('BILL_PAYMENT_UPDATED', 'bill', (req) => req.params.id),
  async (req, res) => {
    const { amount_paid, payment_amount, amount, balance_amount, note } = req.body;
    const billId = req.params.id;

    // 1. Payment Idempotency Key (prevents duplicate payment submissions)
    const rawPayKey = req.headers['idempotency-key'] || req.body?.idempotency_key;
    const cleanPayKey = rawPayKey ? `pay:${billId}:${String(rawPayKey).trim()}`.slice(0, 100) : null;
    let payRequestHash = null;

    if (cleanPayKey) {
      const canonicalPayPayload = {
        billId,
        amount_paid,
        payment_amount,
        amount,
        balance_amount,
        note
      };
      payRequestHash = crypto.createHash('sha256').update(JSON.stringify(canonicalPayPayload)).digest('hex');

      try {
        const preKeyRes = await pool.query('SELECT * FROM idempotency_keys WHERE key = $1', [cleanPayKey]);
        if (preKeyRes.rows.length) {
          const rec = preKeyRes.rows[0];
          if (rec.request_hash === payRequestHash) {
            return res.status(rec.response_code)
              .set('Idempotent-Replayed', 'true')
              .json(rec.response_body);
          }
          return res.status(422).json({
            error: 'Idempotency key conflict: payment payload differs from original submission.'
          });
        }
      } catch (kErr) {}
    }

    const hasIncremental = payment_amount !== undefined || amount !== undefined;
    const hasCumulative = amount_paid !== undefined && amount_paid !== null;

    if (!hasIncremental && !hasCumulative) {
      return res.status(400).json({ error: 'amount_paid or payment_amount is required.' });
    }

    const rawPayment = hasIncremental ? (payment_amount !== undefined ? payment_amount : amount) : amount_paid;
    if (isNaN(Number(rawPayment)) || !isFinite(Number(rawPayment))) {
      return res.status(400).json({ error: 'Payment amount must be a valid number.' });
    }
    const inputPaise = toPaise(rawPayment);
    if (inputPaise < 0) {
      return res.status(400).json({ error: 'Payment amount cannot be negative.' });
    }
    if (inputPaise > 10000000000) {
      return res.status(400).json({ error: 'Payment amount exceeds maximum allowed limit.' });
    }
    if (balance_amount !== undefined && balance_amount !== null && balance_amount !== '') {
      const parsedOverride = Number(balance_amount);
      if (isNaN(parsedOverride) || !isFinite(parsedOverride) || parsedOverride < 0 || toPaise(balance_amount) > 10000000000) {
        return res.status(400).json({ error: 'Invalid balance_amount value.' });
      }
    }

    let lockKey = `bill:${billId}`;
    try {
      const bRes = await pool.query('SELECT customer_id, customer_name FROM bills WHERE id = $1', [billId]);
      if (bRes.rows.length) {
        const row = bRes.rows[0];
        if (row.customer_id) lockKey = `cust:${row.customer_id}`;
        else if (row.customer_name) lockKey = `cust_name:${row.customer_name.trim().toLowerCase()}`;
      }
    } catch (e) {}

    return await withPaymentLock(lockKey, async () => {
      let client;
      try {
        client = await pool.connect();
        await client.query('BEGIN');

        if (cleanPayKey) {
          const txKeyRes = await client.query('SELECT * FROM idempotency_keys WHERE key = $1 FOR UPDATE', [cleanPayKey]);
          if (txKeyRes.rows.length) {
            await client.query('ROLLBACK');
            const rec = txKeyRes.rows[0];
            if (rec.request_hash === payRequestHash) {
              return res.status(rec.response_code)
                .set('Idempotent-Replayed', 'true')
                .json(rec.response_body);
            }
            return res.status(422).json({
              error: 'Idempotency key conflict: payment payload differs from original submission.'
            });
          }
        }

        // 1. Lock the target bill row with FOR UPDATE
        const current = await client.query(
          'SELECT * FROM bills WHERE id = $1 FOR UPDATE',
          [billId]
        );
        if (!current.rows.length) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Bill not found.' });
        }

        const oldBill = current.rows[0];
        if (oldBill.cancelled_at) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Cannot record payment on a cancelled bill.' });
        }
        if (oldBill.deleted_at) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Cannot record payment on a deleted bill.' });
        }

        const oldPaidPaise = toPaise(oldBill.amount_paid);
        const netPaymentPaise = hasIncremental ? inputPaise : (inputPaise - oldPaidPaise);
        const newPaidPaise = hasIncremental ? (oldPaidPaise + inputPaise) : inputPaise;

        // Authorization guard: Prevent non-admin staff from reducing amount_paid or overriding balance on old bills
        if (netPaymentPaise <= 0 && (!req.user || !['owner', 'admin'].includes(req.user.role))) {
          await client.query('ROLLBACK');
          return res.status(403).json({
            error: 'Access denied. Only administrators or owners can reduce payments or adjust old bill balances.'
          });
        }

        const paidBillsToBackup = [];
        const updatedBillIds = new Set();

        if (netPaymentPaise > 0) {
          // 2. Lock all outstanding unpaid bills for this customer with FOR UPDATE
          let outstandingRes;
          if (oldBill.customer_id) {
            outstandingRes = await client.query(
              `SELECT * FROM bills 
               WHERE customer_id = $1 
                 AND balance_amount > 0 
                 AND cancelled_at IS NULL 
                 AND deleted_at IS NULL 
               ORDER BY created_at ASC 
               FOR UPDATE`,
              [oldBill.customer_id]
            );
          } else {
            outstandingRes = await client.query(
              `SELECT * FROM bills 
               WHERE customer_name ILIKE $1 
                 AND customer_id IS NULL 
                 AND balance_amount > 0 
                 AND cancelled_at IS NULL 
                 AND deleted_at IS NULL 
               ORDER BY created_at ASC 
               FOR UPDATE`,
              [oldBill.customer_name]
            );
          }

          let remainingPaise = netPaymentPaise;
          // Prioritize the target bill being paid first, then older customer debt
          const targetRows = [...outstandingRes.rows].sort((a, b) => (String(a.id) === String(billId) ? -1 : String(b.id) === String(billId) ? 1 : 0));

          for (const row of targetRows) {
            if (remainingPaise <= 0) break;

            const rowBalPaise = toPaise(row.balance_amount);
            const rowPaidPaise = toPaise(row.amount_paid);

            if (rowBalPaise <= remainingPaise) {
              // Settle this bill fully
              const applyPaise = rowBalPaise;
              const nextPaidPaise = rowPaidPaise + applyPaise;
              const nextBalPaise = 0;
              const nextStatus = 'paid';

              await client.query(
                `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
                [toRupeesStr(nextPaidPaise), toRupeesStr(nextBalPaise), nextStatus, row.id]
              );
              updatedBillIds.add(row.id);
              if (!paidBillsToBackup.includes(row.id)) paidBillsToBackup.push(row.id);

              await client.query(
                `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
                 VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
                [
                  row.id,
                  toRupeesStr(rowBalPaise),
                  toRupeesStr(nextBalPaise),
                  toRupeesStr(rowPaidPaise),
                  toRupeesStr(nextPaidPaise),
                  row.id === billId ? (note || null) : `Payment allocated from Bill #${billId} receipt. ${note ? 'Note: ' + note : ''}`
                ]
              );
              remainingPaise -= applyPaise;
            } else {
              // Partial allocation
              const applyPaise = remainingPaise;
              const nextPaidPaise = rowPaidPaise + applyPaise;
              const nextBalPaise = rowBalPaise - applyPaise;
              const nextStatus = 'partial';

              await client.query(
                `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
                [toRupeesStr(nextPaidPaise), toRupeesStr(nextBalPaise), nextStatus, row.id]
              );
              updatedBillIds.add(row.id);

              await client.query(
                `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
                 VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
                [
                  row.id,
                  toRupeesStr(rowBalPaise),
                  toRupeesStr(nextBalPaise),
                  toRupeesStr(rowPaidPaise),
                  toRupeesStr(nextPaidPaise),
                  row.id === billId ? (note || null) : `Partial payment allocated from Bill #${billId} receipt. ${note ? 'Note: ' + note : ''}`
                ]
              );
              remainingPaise = 0;
            }
          }

          // If leftover overpayment remains, credit the current bill
          if (remainingPaise > 0) {
            const curFresh = await client.query('SELECT amount_paid, balance_amount FROM bills WHERE id = $1 FOR UPDATE', [billId]);
            const curPaidPaise = toPaise(curFresh.rows[0].amount_paid);
            const curBalPaise = toPaise(curFresh.rows[0].balance_amount);
            const nextPaidPaise = curPaidPaise + remainingPaise;
            const nextBalPaise = Math.max(0, curBalPaise - remainingPaise);
            const nextStatus = computePaymentStatusFromPaise(nextPaidPaise, nextBalPaise);

            await client.query(
              `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
              [toRupeesStr(nextPaidPaise), toRupeesStr(nextBalPaise), nextStatus, billId]
            );
            updatedBillIds.add(billId);
            if (nextStatus === 'paid' && !paidBillsToBackup.includes(billId)) {
              paidBillsToBackup.push(billId);
            }
            await client.query(
              `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
              [
                billId,
                toRupeesStr(curBalPaise),
                toRupeesStr(nextBalPaise),
                toRupeesStr(curPaidPaise),
                toRupeesStr(nextPaidPaise),
                `Overpayment credit applied. ${note ? 'Note: ' + note : ''}`
              ]
            );
          }
        } else {
          // Direct adjustment (e.g., balance reset or correction)
          const newBalPaise = balance_amount !== undefined ? toPaise(balance_amount) : Math.max(0, toPaise(oldBill.total) - newPaidPaise);
          const newStatus = computePaymentStatusFromPaise(newPaidPaise, newBalPaise);

          await client.query(
            `UPDATE bills SET amount_paid = $1, balance_amount = $2, payment_status = $3 WHERE id = $4`,
            [toRupeesStr(newPaidPaise), toRupeesStr(newBalPaise), newStatus, billId]
          );
          updatedBillIds.add(billId);
          if (newStatus === 'paid' && !paidBillsToBackup.includes(billId)) {
            paidBillsToBackup.push(billId);
          }
          await client.query(
            `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
            [
              billId,
              toRupeesStr(toPaise(oldBill.balance_amount)),
              toRupeesStr(newBalPaise),
              toRupeesStr(oldPaidPaise),
              toRupeesStr(newPaidPaise),
              note || null
            ]
          );
        }

        const updatedInsideTx = await client.query('SELECT * FROM bills WHERE id = $1', [billId]);
        const finalPayload = updatedInsideTx.rows[0];

        if (cleanPayKey) {
          try {
            await client.query(
              `INSERT INTO idempotency_keys (key, request_hash, resource_id, response_code, response_body)
               VALUES ($1, $2, $3, $4, $5)`,
              [cleanPayKey, payRequestHash, billId, 200, JSON.stringify(finalPayload)]
            );
          } catch (idemPayErr) {
            if (idemPayErr.code === '23505') {
              await client.query('ROLLBACK');
              const replayLookup = await pool.query('SELECT * FROM idempotency_keys WHERE key = $1', [cleanPayKey]);
              if (replayLookup.rows.length) {
                return res.status(replayLookup.rows[0].response_code)
                  .set('Idempotent-Replayed', 'true')
                  .json(replayLookup.rows[0].response_body);
              }
            }
            throw idemPayErr;
          }
        }

        await client.query('COMMIT');

        // Async background PDF refresh for updated bills
        (async () => {
          for (const modId of updatedBillIds) {
            try {
              const bQuery = await pool.query('SELECT b.*, c.phone AS customer_phone FROM bills b LEFT JOIN customers c ON b.customer_id = c.id WHERE b.id = $1', [modId]);
              const iQuery = await pool.query('SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id', [modId]);
              if (bQuery.rows.length) {
                const buf = await generateBillPDF(bQuery.rows[0], iQuery.rows);
                const { savePDFLocally } = require('../pdfHelper');
                savePDFLocally(modId, buf);
                uploadPDF(modId, buf).then(url => {
                  if (url) pool.query('UPDATE bills SET pdf_url = $1 WHERE id = $2', [url, modId]);
                }).catch(() => {});
              }
            } catch (e) {}
          }
        })().catch(() => {});

        return res.json(finalPayload);
      } catch (err) {
        if (client) {
          try { await client.query('ROLLBACK'); } catch (rbErr) {}
        }
        console.error('Update balance error:', err.message);
        const isDbDown = err.message && err.message.includes('DatabaseUnavailableError');
        return res.status(isDbDown ? 503 : 500).json({ error: isDbDown ? 'Database service temporarily unavailable. Please try again later.' : 'Failed to update balance.' });
      } finally {
        if (client) client.release();
      }
    });
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/bills/:id/balance-history
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id/balance-history', async (req, res) => {
  try {
    const { page, limit, offset, isEnveloped } = parsePagination(req.query, 50, 100);
    const countRes = await pool.query('SELECT COUNT(*) AS total FROM balance_history WHERE bill_id = $1', [req.params.id]);
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    const result = await pool.query(
      'SELECT * FROM balance_history WHERE bill_id = $1 ORDER BY changed_at DESC LIMIT $2 OFFSET $3',
      [req.params.id, limit, offset]
    );
    return sendPaginatedResponse(req, res, result.rows, totalCount, page, limit, isEnveloped);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch balance history.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DELETE /api/bills/:id — SOFT CANCEL (Admin only, Atomic with row-level lock)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.delete('/:id',
  adminOnly,
  auditLog('BILL_CANCELLED', 'bill', (req) => req.params.id, (req) => ({ reason: req.body?.reason })),
  async (req, res) => {
    let client;
    try {
      const { reason } = req.body || {};
      const billId = req.params.id;

      client = await pool.connect();
      await client.query('BEGIN');

      // Lock row for update
      const existing = await client.query(
        'SELECT id, cancelled_at FROM bills WHERE id = $1 FOR UPDATE',
        [billId]
      );
      if (!existing.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Bill not found.' });
      }
      if (existing.rows[0].cancelled_at) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Bill is already cancelled.' });
      }

      // Soft cancel
      const result = await client.query(
        `UPDATE bills 
         SET cancelled_at = NOW(), cancelled_by = $1, cancel_reason = $2
         WHERE id = $3
         RETURNING id, cancelled_at, cancel_reason`,
        [req.user.id, reason || null, billId]
      );

      await client.query('COMMIT');

      res.json({
        message: 'Bill cancelled successfully. Record preserved for audit purposes.',
        bill_id: result.rows[0].id,
        cancelled_at: result.rows[0].cancelled_at,
        cancel_reason: result.rows[0].cancel_reason
      });
    } catch (err) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch (rbErr) {}
      }
      console.error('Cancel bill error:', err.message);
      res.status(500).json({ error: 'Failed to cancel bill.' });
    } finally {
      if (client) client.release();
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