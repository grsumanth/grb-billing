const express = require('express');
const crypto  = require('crypto');
const pool    = require('../db');
const { generateBillPDF, generateWhatsAppPDF } = require('../pdfHelper');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

// Helper to parse cookies
function parseCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

// ── POST /api/bills/:id/pdf-ticket — Generate single-use 2-minute download ticket ──
router.post('/:id/pdf-ticket', authMiddleware, async (req, res) => {
  try {
    const billId = req.params.id;

    // Verify bill exists
    const billCheck = await pool.query('SELECT id FROM bills WHERE id = $1', [billId]);
    if (!billCheck.rows.length) {
      return res.status(404).json({ error: 'Bill not found.' });
    }

    // Generate cryptographic single-use ticket valid for 2 minutes
    const ticket = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 2 * 60 * 1000); // 2 minutes TTL

    await pool.query(
      `INSERT INTO download_tickets (ticket, bill_id, user_id, expires_at, used)
       VALUES ($1, $2, $3, $4, FALSE)`,
      [ticket, billId, req.user.id, expiresAt.toISOString()]
    );

    res.json({
      ticket,
      billId,
      expiresAt: expiresAt.toISOString(),
      expiresInSeconds: 120,
      url: `/api/bills/${billId}/pdf?ticket=${ticket}`
    });
  } catch (err) {
    console.error('PDF ticket error:', err.message);
    res.status(500).json({ error: 'Failed to generate PDF download ticket.' });
  }
});

// ── PDF Auth verification middleware ──────────────────────────────
async function verifyPDFAuth(req, res, next) {
  // Option 1: Scoped single-use download ticket (atomic consume-if-unused)
  if (req.query.ticket) {
    try {
      const ticketValue = String(req.query.ticket);
      const consumedRes = await pool.query(
        `UPDATE download_tickets
         SET used = TRUE, used_at = NOW()
         WHERE ticket = $1 AND bill_id = $2 AND used = FALSE AND expires_at > NOW()
         RETURNING user_id`,
        [ticketValue, req.params.id]
      );

      if (consumedRes.rows.length) {
        req.ticketAuth = true;
        req.user = { id: consumedRes.rows[0].user_id };
        return next();
      }

      // Inspect failure reason for accurate user feedback
      const ticketRes = await pool.query(
        'SELECT used, expires_at FROM download_tickets WHERE ticket = $1 AND bill_id = $2',
        [ticketValue, req.params.id]
      );

      if (!ticketRes.rows.length) {
        return res.status(401).send('<h2>Invalid download ticket.</h2>');
      }
      if (ticketRes.rows[0].used) {
        return res.status(401).send('<h2>This download ticket has already been used. Please request a new ticket.</h2>');
      }
      return res.status(401).send('<h2>Download ticket has expired. Tickets are valid for 2 minutes.</h2>');
    } catch (err) {
      console.error('Ticket verification error:', err.message);
      return res.status(500).send('<h2>Failed to verify download ticket.</h2>');
    }
  }

  // Option 2: Authorization Header (Bearer token) or HttpOnly Cookie
  const authHeader = req.headers['authorization'];
  const cookieToken = parseCookie(req.headers.cookie, 'grb_session');
  let token = (authHeader && authHeader.split(' ')[1]) || cookieToken;

  // Option 3: Legacy ?token= fallback (with deprecation warning header)
  if (!token && req.query.token) {
    token = req.query.token;
    res.setHeader('X-Auth-Warning', 'Query parameter tokens are deprecated for security. Use POST /api/bills/:id/pdf-ticket');
  }

  if (!token) {
    return res.status(401).send('<h2>Access denied. Please login or provide a valid ticket.</h2>');
  }

  const { decoded, errorStatus, errorMessage } = await authMiddleware.verifyTokenAndSession(token);
  if (errorStatus) {
    return res.status(errorStatus).send(`<h2>${errorMessage}</h2>`);
  }

  req.user = decoded;
  next();
}

// ── GET /api/bills/:id/pdf — Authenticated PDF download ─────────────
router.get('/:id/pdf', verifyPDFAuth, async (req, res) => {
  try {
    const billResult = await pool.query(`
      SELECT b.*, c.phone AS customer_phone 
      FROM bills b 
      LEFT JOIN customers c ON b.customer_id = c.id 
      WHERE b.id = $1
    `, [req.params.id]);

    if (!billResult.rows.length) {
      return res.status(404).send('<h2>Bill not found.</h2>');
    }
    const bill = billResult.rows[0];

    const itemsResult = await pool.query(
      'SELECT * FROM bill_items WHERE bill_id = $1 ORDER BY id',
      [req.params.id]
    );
    const items = itemsResult.rows;

    let pdfBuffer;
    if (req.query.template === 'whatsapp') {
      pdfBuffer = await generateWhatsAppPDF(bill, items);
    } else {
      pdfBuffer = await generateBillPDF(bill, items);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="GRB-Bill-${bill.id}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('PDF generation error:', err.message);
    res.status(500).send('<h2>Failed to generate PDF. Please try again.</h2>');
  }
});

module.exports = router;