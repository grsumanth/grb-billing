const express = require('express');
const pool    = require('../db');
const adminOnly = require('../middleware/adminOnly');
const { auditLog } = require('../middleware/auditLog');
const { isValidUUID } = require('../helpers/validationHelper');
const { 
  uploadFullBackupToDrive, 
  downloadBackupFromDrive, 
  restoreBackupFromDrive,
  processPendingBackups,
  getDriveClient
} = require('../googleDriveHelper');

const router = express.Router();

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/summary
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/summary', async (req, res) => {
  try {
    const today = await pool.query(`
      SELECT
        COUNT(*)                    AS bills_today,
        COALESCE(SUM(total),0)      AS sales_today,
        COALESCE(SUM(gst_amount),0) AS gst_today,
        COALESCE(SUM(amount_paid),0) AS paid_today,
        COALESCE(SUM(balance_amount),0) AS outstanding_today
      FROM bills
      WHERE DATE(created_at) = CURRENT_DATE
        AND cancelled_at IS NULL AND deleted_at IS NULL
    `);

    const allTime = await pool.query(`
      SELECT
        COUNT(*)                    AS total_bills,
        COALESCE(SUM(total),0)      AS total_revenue,
        COALESCE(SUM(gst_amount),0) AS total_gst,
        COALESCE(SUM(amount_paid),0) AS total_paid,
        COALESCE(SUM(balance_amount),0) AS total_outstanding
      FROM bills
      WHERE cancelled_at IS NULL AND deleted_at IS NULL
    `);

    const custCount = await pool.query('SELECT COUNT(*) AS total_customers FROM customers');

    res.json({
      today: today.rows[0],
      allTime: {
        ...allTime.rows[0],
        total_customers: parseInt(custCount.rows[0].total_customers) || 0
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch summary.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/dashboard-kpis — Date-filtered KPIs with Period Comparison
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/dashboard-kpis', async (req, res) => {
  try {
    const { range, start_date, end_date } = req.query;
    const now = new Date();
    
    let curStart = new Date();
    let curEnd = new Date();
    let prevStart = new Date();
    let prevEnd = new Date();

    if (range === 'yesterday') {
      curStart.setDate(now.getDate() - 1);
      curStart.setHours(0, 0, 0, 0);
      curEnd.setDate(now.getDate() - 1);
      curEnd.setHours(23, 59, 59, 999);

      prevStart.setDate(now.getDate() - 2);
      prevStart.setHours(0, 0, 0, 0);
      prevEnd.setDate(now.getDate() - 2);
      prevEnd.setHours(23, 59, 59, 999);
    } else if (range === '7d' || range === 'week') {
      curStart.setDate(now.getDate() - 6);
      curStart.setHours(0, 0, 0, 0);
      curEnd.setHours(23, 59, 59, 999);

      prevStart.setDate(now.getDate() - 13);
      prevStart.setHours(0, 0, 0, 0);
      prevEnd.setDate(now.getDate() - 7);
      prevEnd.setHours(23, 59, 59, 999);
    } else if (range === '30d' || range === 'month') {
      curStart.setDate(now.getDate() - 29);
      curStart.setHours(0, 0, 0, 0);
      curEnd.setHours(23, 59, 59, 999);

      prevStart.setDate(now.getDate() - 59);
      prevStart.setHours(0, 0, 0, 0);
      prevEnd.setDate(now.getDate() - 30);
      prevEnd.setHours(23, 59, 59, 999);
    } else if (range === 'this_month') {
      curStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      curEnd.setHours(23, 59, 59, 999);

      prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);
      prevEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (range === 'last_month') {
      curStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);
      curEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

      prevStart = new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0);
      prevEnd = new Date(now.getFullYear(), now.getMonth() - 1, 0, 23, 59, 59, 999);
    } else if (range === 'custom' && start_date && end_date) {
      if (isNaN(Date.parse(String(start_date))) || isNaN(Date.parse(String(end_date)))) {
        return res.status(400).json({ error: 'Invalid start_date or end_date format.' });
      }
      curStart = new Date(start_date);
      curStart.setHours(0, 0, 0, 0);
      curEnd = new Date(end_date);
      curEnd.setHours(23, 59, 59, 999);

      const diffMs = curEnd.getTime() - curStart.getTime();
      prevEnd = new Date(curStart.getTime() - 1);
      prevStart = new Date(prevEnd.getTime() - diffMs);
    } else {
      // Default: Today
      curStart.setHours(0, 0, 0, 0);
      curEnd.setHours(23, 59, 59, 999);

      prevStart.setDate(now.getDate() - 1);
      prevStart.setHours(0, 0, 0, 0);
      prevEnd.setDate(now.getDate() - 1);
      prevEnd.setHours(23, 59, 59, 999);
    }

    const curStats = await pool.query(`
      SELECT
        COUNT(*)                    AS bill_count,
        COALESCE(SUM(total),0)      AS total_sales,
        COALESCE(SUM(gst_amount),0) AS gst_collected,
        COALESCE(SUM(amount_paid),0) AS amount_paid,
        COALESCE(SUM(balance_amount),0) AS outstanding
      FROM bills
      WHERE created_at BETWEEN $1 AND $2
        AND cancelled_at IS NULL AND deleted_at IS NULL
    `, [curStart.toISOString(), curEnd.toISOString()]);

    const prevStats = await pool.query(`
      SELECT
        COUNT(*)                    AS bill_count,
        COALESCE(SUM(total),0)      AS total_sales,
        COALESCE(SUM(gst_amount),0) AS gst_collected,
        COALESCE(SUM(amount_paid),0) AS amount_paid,
        COALESCE(SUM(balance_amount),0) AS outstanding
      FROM bills
      WHERE created_at BETWEEN $1 AND $2
        AND cancelled_at IS NULL AND deleted_at IS NULL
    `, [prevStart.toISOString(), prevEnd.toISOString()]);

    // Global overall outstanding and totals
    const overallDebt = await pool.query(`
      SELECT 
        COALESCE(SUM(balance_amount),0) AS total_debt,
        COUNT(DISTINCT customer_name) AS customers_with_debt
      FROM bills
      WHERE balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL
    `);

    const custStats = await pool.query(`
      SELECT 
        COUNT(*) AS total_customers,
        COUNT(CASE WHEN created_at BETWEEN $1 AND $2 THEN 1 END) AS new_in_period
      FROM customers
    `, [curStart.toISOString(), curEnd.toISOString()]);

    const prodCount = await pool.query('SELECT COUNT(*) AS total_products FROM products');

    const cur = curStats.rows[0];
    const prev = prevStats.rows[0];

    const calcPct = (curr, previous) => {
      const c = parseFloat(curr) || 0;
      const p = parseFloat(previous) || 0;
      if (p === 0) return c > 0 ? 100 : 0;
      return Math.round(((c - p) / p) * 100 * 10) / 10;
    };

    res.json({
      period: {
        start: curStart.toISOString(),
        end: curEnd.toISOString(),
        range: range || 'today'
      },
      current: {
        total_sales: parseFloat(cur.total_sales) || 0,
        bill_count: parseInt(cur.bill_count) || 0,
        gst_collected: parseFloat(cur.gst_collected) || 0,
        amount_paid: parseFloat(cur.amount_paid) || 0,
        outstanding: parseFloat(cur.outstanding) || 0
      },
      previous: {
        total_sales: parseFloat(prev.total_sales) || 0,
        bill_count: parseInt(prev.bill_count) || 0,
        gst_collected: parseFloat(prev.gst_collected) || 0,
        amount_paid: parseFloat(prev.amount_paid) || 0,
        outstanding: parseFloat(prev.outstanding) || 0
      },
      changes: {
        sales_pct: calcPct(cur.total_sales, prev.total_sales),
        bills_pct: calcPct(cur.bill_count, prev.bill_count),
        gst_pct: calcPct(cur.gst_collected, prev.gst_collected),
        paid_pct: calcPct(cur.amount_paid, prev.amount_paid),
        outstanding_pct: calcPct(cur.outstanding, prev.outstanding)
      },
      overall: {
        total_outstanding_debt: parseFloat(overallDebt.rows[0].total_debt) || 0,
        customers_with_debt: parseInt(overallDebt.rows[0].customers_with_debt) || 0,
        total_customers: parseInt(custStats.rows[0].total_customers) || 0,
        new_customers_in_period: parseInt(custStats.rows[0].new_in_period) || 0,
        total_products: parseInt(prodCount.rows[0].total_products) || 0
      }
    });
  } catch (err) {
    console.error('Dashboard KPIs error:', err.message);
    res.status(500).json({ error: 'Failed to fetch dashboard KPIs.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/customer-analytics — Aggregated Customer Analytics
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/customer-analytics', async (req, res) => {
  try {
    const { search, sort, limit = 50, offset = 0 } = req.query;

    let query = `
      SELECT 
        c.id AS customer_id,
        c.name AS customer_name,
        c.phone,
        c.email,
        c.created_at AS registered_at,
        COALESCE(SUM(b.total), 0) AS total_purchases,
        COALESCE(SUM(b.amount_paid), 0) AS total_paid,
        COALESCE(SUM(b.balance_amount), 0) AS total_outstanding,
        COUNT(b.id) AS bill_count,
        MAX(b.created_at) AS last_purchase_date
      FROM customers c
      LEFT JOIN bills b ON (b.customer_id = c.id OR b.customer_name ILIKE c.name) 
        AND b.cancelled_at IS NULL AND b.deleted_at IS NULL
    `;

    const params = [];
    if (search) {
      params.push(`%${search.trim()}%`);
      query += ` WHERE c.name ILIKE $${params.length} OR c.phone ILIKE $${params.length}`;
    }

    query += ` GROUP BY c.id, c.name, c.phone, c.email, c.created_at`;

    if (sort === 'outstanding_desc') {
      query += ` ORDER BY total_outstanding DESC, total_purchases DESC`;
    } else if (sort === 'purchases_desc') {
      query += ` ORDER BY total_purchases DESC`;
    } else if (sort === 'name_asc') {
      query += ` ORDER BY c.name ASC`;
    } else {
      query += ` ORDER BY last_purchase_date DESC NULLS LAST, total_purchases DESC`;
    }

    params.push(Math.min(parseInt(limit, 10) || 50, 200));
    query += ` LIMIT $${params.length}`;

    params.push(parseInt(offset, 10) || 0);
    query += ` OFFSET $${params.length}`;

    const result = await pool.query(query, params);
    
    // Format numeric fields
    const formatted = result.rows.map(row => ({
      customer_id: row.customer_id,
      customer_name: row.customer_name,
      phone: row.phone,
      email: row.email,
      registered_at: row.registered_at,
      total_purchases: parseFloat(row.total_purchases) || 0,
      total_paid: parseFloat(row.total_paid) || 0,
      total_outstanding: parseFloat(row.total_outstanding) || 0,
      bill_count: parseInt(row.bill_count) || 0,
      last_purchase_date: row.last_purchase_date
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Customer analytics error:', err.message);
    res.status(500).json({ error: 'Failed to fetch customer analytics.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/outstanding — bills with balance > 0
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/outstanding', async (req, res) => {
  try {
    const { customer } = req.query;
    let query = `
      SELECT id, customer_name, customer_id, total, amount_paid, 
             balance_amount, payment_status, created_at
      FROM bills
      WHERE balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL
    `;
    let params = [];

    if (customer) {
      params.push(`%${customer}%`);
      query += ` AND customer_name ILIKE $${params.length}`;
    }

    query += ' ORDER BY created_at DESC';

    const result = await pool.query(query, params);

    // Total outstanding
    const totalResult = await pool.query(`
      SELECT COALESCE(SUM(balance_amount), 0) AS total_outstanding
      FROM bills WHERE balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL
    `);

    res.json({
      bills: result.rows,
      total_outstanding: totalResult.rows[0].total_outstanding
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch outstanding bills.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/daily?days=30
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/daily', async (req, res) => {
  try {
    let days = 30;
    if (req.query.days !== undefined) {
      const parsed = parseInt(req.query.days, 10);
      if (isNaN(parsed)) {
        return res.status(400).json({ error: 'Days must be a valid number.' });
      }
      days = parsed;
    }
    if (days < 1 || days > 365) {
      return res.status(400).json({ error: 'Days must be between 1 and 365.' });
    }

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    const result = await pool.query(`
      SELECT
        DATE(created_at)            AS date,
        COUNT(*)                    AS bill_count,
        COALESCE(SUM(total),0)      AS revenue,
        COALESCE(SUM(gst_amount),0) AS gst,
        COALESCE(SUM(amount_paid),0) AS paid,
        COALESCE(SUM(balance_amount),0) AS outstanding
      FROM bills
      WHERE created_at >= $1 AND cancelled_at IS NULL AND deleted_at IS NULL
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `, [cutoffDate.toISOString()]);

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch daily report.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/top-products?limit=5
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/top-products', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 5, 100);

    const result = await pool.query(`
      SELECT
        product_name,
        SUM(quantity) AS total_qty,
        SUM(total)    AS total_revenue
      FROM bill_items
      GROUP BY product_name
      ORDER BY total_revenue DESC
      LIMIT $1
    `, [limit]);

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch top products.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/recent-bills?limit=5
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/recent-bills', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 5, 100);

    const result = await pool.query(`
      SELECT id, customer_name, total, gst_amount, amount_paid, balance_amount, payment_status, created_at
      FROM bills
      WHERE DATE(created_at) = CURRENT_DATE AND cancelled_at IS NULL AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT $1
    `, [limit]);

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch recent bills.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/customer-history/:id — get history for a customer
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/customer-history/:id', async (req, res) => {
  try {
    const custId = req.params.id;
    if (!isValidUUID(custId)) {
      return res.status(400).json({ error: 'Invalid customer ID format. Must be a valid UUID.', code: 'INVALID_ID' });
    }
    const custRes = await pool.query('SELECT * FROM customers WHERE id = $1', [custId]);
    if (!custRes.rows.length) return res.status(404).json({ error: 'Customer not found.' });
    const customer = custRes.rows[0];

    const billsRes = await pool.query(
      `SELECT b.*, c.phone AS customer_phone 
       FROM bills b 
       LEFT JOIN customers c ON b.customer_id = c.id
       WHERE (b.customer_id = $1 OR b.customer_name ILIKE $2)
         AND b.cancelled_at IS NULL AND b.deleted_at IS NULL
       ORDER BY b.created_at DESC`,
      [custId, customer.name]
    );

    const itemsRes = await pool.query(
      `SELECT bi.product_name, MAX(bi.type) as type, SUM(bi.quantity) as total_qty, COUNT(bi.id) as purchases_count
       FROM bill_items bi
       JOIN bills b ON bi.bill_id = b.id
       WHERE (b.customer_id = $1 OR b.customer_name ILIKE $2)
         AND b.cancelled_at IS NULL AND b.deleted_at IS NULL
       GROUP BY bi.product_name
       ORDER BY total_qty DESC
       LIMIT 5`,
      [custId, customer.name]
    );

    res.json({
      customer,
      bills: billsRes.rows,
      topProducts: itemsRes.rows
    });
  } catch (err) {
    console.error('Customer history error:', err.message);
    res.status(500).json({ error: 'Failed to fetch customer history.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/product-analytics — product selling reports
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/product-analytics', async (req, res) => {
  try {
    const { range, start_date, end_date } = req.query;
    
    let dateCondition = 'WHERE b.cancelled_at IS NULL AND b.deleted_at IS NULL';
    let params = [];
    
    if (range === 'today') {
      dateCondition += ' AND b.created_at >= CURRENT_DATE';
    } else if (range === 'week') {
      dateCondition += " AND b.created_at >= DATE_TRUNC('week', NOW())";
    } else if (range === 'month') {
      dateCondition += " AND b.created_at >= DATE_TRUNC('month', NOW())";
    } else if (range === 'custom' && start_date && end_date) {
      if (isNaN(Date.parse(String(start_date))) || isNaN(Date.parse(String(end_date)))) {
        return res.status(400).json({ error: 'Invalid start_date or end_date format.' });
      }
      params.push(String(start_date).trim(), String(end_date).trim());
      dateCondition += ` AND b.created_at BETWEEN $1::timestamp AND $2::timestamp + interval '1 day'`;
    }

    const query = `
      SELECT 
        bi.product_name,
        COALESCE(SUM(bi.quantity), 0) AS quantity_sold,
        COALESCE(SUM(bi.total), 0) AS revenue_generated,
        COUNT(DISTINCT bi.bill_id) AS bill_count
      FROM bill_items bi
      JOIN bills b ON bi.bill_id = b.id
      ${dateCondition}
      GROUP BY bi.product_name
      ORDER BY quantity_sold DESC
    `;
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Product analytics error:', err.message);
    res.status(500).json({ error: 'Failed to fetch product analytics.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/backup-drive-status — get GDrive backup status
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/backup-drive-status', async (req, res) => {
  try {
    const drive = getDriveClient();
    const driveConfigured = !!drive;

    const statsResult = await pool.query(`
      SELECT 
        COUNT(*) AS total_bills,
        COUNT(CASE WHEN backup_status IN ('Backed Up', 'Completed') THEN 1 END) AS backed_up,
        COUNT(CASE WHEN backup_status = 'Pending' THEN 1 END) AS pending,
        COUNT(CASE WHEN backup_status = 'Pending (Waiting for Payment)' THEN 1 END) AS waiting_payment,
        COUNT(CASE WHEN backup_status = 'Failed' THEN 1 END) AS failed
      FROM bills
      WHERE cancelled_at IS NULL AND deleted_at IS NULL
    `);

    const stats = statsResult.rows[0];
    res.json({
      configured: driveConfigured,
      total_bills: parseInt(stats.total_bills) || 0,
      backed_up: parseInt(stats.backed_up) || 0,
      pending: parseInt(stats.pending) || 0,
      waiting_payment: parseInt(stats.waiting_payment) || 0,
      failed: parseInt(stats.failed) || 0
    });
  } catch (err) {
    console.error('Backup drive status error:', err.message);
    res.status(500).json({ error: 'Failed to fetch backup status.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/reports/backup-drive — manual GDrive backup (ADMIN ONLY)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/backup-drive',
  adminOnly,
  auditLog('BACKUP_DRIVE_TRIGGERED', 'backup'),
  async (req, res) => {
    try {
      const drive = getDriveClient();
      if (!drive) {
        return res.status(400).json({ error: 'Google Drive client is not configured.' });
      }

      // 1. Process any pending/failed bill PDFs
      await processPendingBackups();

      // 2. Upload full database JSON backup to GDrive
      const uploadInfo = await uploadFullBackupToDrive();

      res.json({
        message: 'Backup process completed successfully.',
        file_id: uploadInfo.id,
        file_name: uploadInfo.name,
        link: uploadInfo.webViewLink
      });
    } catch (err) {
      console.error('Manual backup error:', err.message);
      res.status(500).json({ error: 'Failed to complete Google Drive backup.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/backup-drive-list — list DB JSON backups (ADMIN ONLY)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/backup-drive-list',
  adminOnly,
  async (req, res) => {
    try {
      const list = await downloadBackupFromDrive();
      res.json(list);
    } catch (err) {
      console.error('List backup files error:', err.message);
      res.status(500).json({ error: 'Failed to retrieve backup list from Google Drive.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/reports/backup-drive-restore — restore DB from GDrive (ADMIN ONLY)
//  Requires: { file_id: string, confirm: true }
//  Automatically creates a safety backup before restoring.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/backup-drive-restore',
  adminOnly,
  auditLog('DB_RESTORE_FROM_DRIVE', 'backup', (req) => req.body?.file_id),
  async (req, res) => {
    try {
      const { file_id, confirm } = req.body;

      if (!file_id) {
        return res.status(400).json({ error: 'file_id is required.' });
      }
      if (confirm !== true) {
        return res.status(400).json({ error: 'You must pass confirm: true to confirm the restore. This operation will overwrite all current data.' });
      }

      // 1. Safety backup of current data before overwriting
      try {
        const drive = getDriveClient();
        if (drive) {
          console.log('🔒 Creating safety backup before restore...');
          await uploadFullBackupToDrive();
          console.log('✅ Safety backup created.');
        }
      } catch (safetyErr) {
        console.error('⚠️ Safety backup before restore failed:', safetyErr.message);
        // Proceed anyway — do not block the restore for a backup failure
      }

      // 2. Download backup JSON payload from Google Drive
      const payload = await restoreBackupFromDrive(file_id);

      // 3. Validate backup schema
      const validationError = validateBackupPayload(payload);
      if (validationError) {
        return res.status(400).json({ error: `Invalid backup file: ${validationError}` });
      }

      // 4. Execute DB restore
      await restoreDatabasePayload(payload);

      res.json({ message: 'Database restored successfully from Google Drive backup.' });
    } catch (err) {
      console.error('GDrive restore error:', err.message);
      res.status(500).json({ error: 'Failed to restore database from Google Drive.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/backup-export — export DB JSON (ADMIN ONLY)
//  NOTE: Does NOT export users table (passwords/tokens must never be exported).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/backup-export',
  adminOnly,
  auditLog('BACKUP_EXPORTED', 'backup'),
  async (req, res) => {
    try {
      const bills = await pool.query('SELECT * FROM bills ORDER BY created_at ASC');
      const billItems = await pool.query('SELECT * FROM bill_items');
      const customers = await pool.query('SELECT * FROM customers ORDER BY created_at ASC');
      const products = await pool.query('SELECT * FROM products ORDER BY created_at ASC');
      const balanceHistory = await pool.query('SELECT * FROM balance_history ORDER BY changed_at ASC');
      
      // SECURITY: Never export users table (contains hashed PINs and tokens)
      res.json({
        bills: bills.rows,
        bill_items: billItems.rows,
        customers: customers.rows,
        products: products.rows,
        balance_history: balanceHistory.rows,
        exported_at: new Date().toISOString()
      });
    } catch (err) {
      console.error('Backup export error:', err.message);
      res.status(500).json({ error: 'Failed to export database backup.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/reports/backup-import — restore DB JSON (ADMIN ONLY)
//  Requires: { ...payload, confirm: true }
//  Automatically creates a safety backup before restoring.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/backup-import',
  adminOnly,
  auditLog('DB_RESTORE_FROM_IMPORT', 'backup'),
  async (req, res) => {
    try {
      const { confirm, ...payload } = req.body;

      if (confirm !== true) {
        return res.status(400).json({ error: 'You must pass confirm: true to confirm the restore. This operation will overwrite all current data.' });
      }

      // Validate the payload before doing anything destructive
      const validationError = validateBackupPayload(payload);
      if (validationError) {
        return res.status(400).json({ error: `Invalid backup data: ${validationError}` });
      }

      // Safety backup before overwriting
      try {
        const drive = getDriveClient();
        if (drive) {
          console.log('🔒 Creating safety backup before restore...');
          await uploadFullBackupToDrive();
          console.log('✅ Safety backup created.');
        }
      } catch (safetyErr) {
        console.error('⚠️ Safety backup before restore failed:', safetyErr.message);
      }

      await restoreDatabasePayload(payload);
      res.json({ message: 'Database restored successfully.' });
    } catch (err) {
      console.error('Backup import error:', err.message);
      res.status(500).json({ error: 'Failed to restore database.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/reports/audit-logs — view audit log (ADMIN ONLY)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/audit-logs',
  adminOnly,
  async (req, res) => {
    try {
      const { action, user, resource_type, start_date, end_date } = req.query;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
      const safeOffset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

      let query = 'SELECT * FROM audit_logs';
      let conditions = [];
      let params = [];

      if (action) {
        params.push(action);
        conditions.push(`action = $${params.length}`);
      }
      if (user) {
        params.push(`%${user}%`);
        conditions.push(`username ILIKE $${params.length}`);
      }
      if (resource_type) {
        params.push(resource_type);
        conditions.push(`resource_type = $${params.length}`);
      }
      if (start_date) {
        if (isNaN(Date.parse(String(start_date)))) {
          return res.status(400).json({ error: 'Invalid start_date format.' });
        }
        params.push(String(start_date).trim());
        conditions.push(`created_at >= $${params.length}`);
      }
      if (end_date) {
        if (isNaN(Date.parse(String(end_date)))) {
          return res.status(400).json({ error: 'Invalid end_date format.' });
        }
        params.push(String(end_date).trim());
        conditions.push(`created_at <= $${params.length}`);
      }

      if (conditions.length > 0) {
        query += ' WHERE ' + conditions.join(' AND ');
      }

      query += ' ORDER BY created_at DESC';

      params.push(limit);
      query += ` LIMIT $${params.length}`;

      params.push(safeOffset);
      query += ` OFFSET $${params.length}`;

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (err) {
      console.error('Audit log fetch error:', err.message);
      res.status(500).json({ error: 'Failed to fetch audit logs.' });
    }
  }
);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  Internal: Validate backup payload schema
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return 'Payload must be a JSON object.';
  }
  // Must have at least the core tables
  const required = ['bills', 'bill_items', 'customers', 'products'];
  for (const key of required) {
    if (!(key in payload)) return `Missing required key: "${key}"`;
    if (!Array.isArray(payload[key])) return `"${key}" must be an array.`;
  }
  // Validate a sample bill record has expected fields
  if (payload.bills.length > 0) {
    const b = payload.bills[0];
    const requiredBillFields = ['id', 'customer_name', 'subtotal', 'total'];
    for (const f of requiredBillFields) {
      if (!(f in b)) return `Bill record is missing required field: "${f}"`;
    }
  }
  // Reject if users table is present (it should never be in an export)
  if ('users' in payload) {
    return 'Backup payload must not contain a "users" table.';
  }
  return null; // valid
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  Internal: Restore database from backup payload
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
async function restoreDatabasePayload(payload) {
  const client = await pool.connect();
  try {
    const { bills, bill_items, customers, products, balance_history } = payload;
    
    await client.query('BEGIN');
    
    // Delete all existing data (users are NOT touched — they are not part of backup/restore)
    await client.query('DELETE FROM balance_history');
    await client.query('DELETE FROM bill_items');
    await client.query('DELETE FROM bills');
    await client.query('DELETE FROM customers');
    await client.query('DELETE FROM products');
    
    // Restore products
    if (products && products.length) {
      for (const p of products) {
        await client.query(
          `INSERT INTO products (id, product_name, type, price, created_at, updated_at) 
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [p.id, p.product_name, p.type, p.price, p.created_at, p.updated_at]
        );
      }
    }
    
    // Restore customers
    if (customers && customers.length) {
      for (const c of customers) {
        await client.query(
          `INSERT INTO customers (id, name, phone, email, address, notes, created_at) 
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [c.id, c.name, c.phone, c.email, c.address, c.notes, c.created_at]
        );
      }
    }
    
    // Restore bills
    if (bills && bills.length) {
      for (const b of bills) {
        await client.query(
          `INSERT INTO bills (id, customer_name, customer_id, gst_percent, gst_amount, subtotal, total, amount_paid, balance_amount, payment_status, show_balance, pdf_url, previous_balance, created_at, carried_to_bill_id, gd_file_id, gd_file_link, backup_status, backup_date_time) 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [
            b.id, b.customer_name, b.customer_id, b.gst_percent, b.gst_amount, 
            b.subtotal, b.total, b.amount_paid, b.balance_amount, b.payment_status, 
            b.show_balance, b.pdf_url, b.previous_balance, b.created_at,
            b.carried_to_bill_id || null, b.gd_file_id || null, b.gd_file_link || null,
            b.backup_status || 'Pending (Waiting for Payment)', b.backup_date_time || null
          ]
        );
      }
    }
    
    // Restore bill items
    if (bill_items && bill_items.length) {
      for (const bi of bill_items) {
        await client.query(
          `INSERT INTO bill_items (id, bill_id, product_id, product_name, type, quantity, price, total) 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [bi.id, bi.bill_id, bi.product_id, bi.product_name, bi.type, bi.quantity, bi.price, bi.total]
        );
      }
    }
    
    // Restore balance history
    if (balance_history && balance_history.length) {
      for (const bh of balance_history) {
        await client.query(
          `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note, changed_at) 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [bh.id, bh.bill_id, bh.old_balance, bh.new_balance, bh.old_paid, bh.new_paid, bh.note, bh.changed_at]
        );
      }
    }
    
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = router;