const express = require('express');
const pool = require('../db');
const { generateBillPDF, generateWhatsAppPDF } = require('../pdfHelper');
const jwt = require('jsonwebtoken');

const router = express.Router();

// ── Auth helper for PDF route ─────────────────────────────────────────────────
// PDFs are accessed directly in the browser (not via fetch with headers),
// so we support both Authorization header AND ?token= query param.
function authPDF(req, res, next) {
  const header = req.headers['authorization'];
  const token  = (header && header.split(' ')[1]) || req.query.token;

  if (!token) {
    return res.status(401).send('<h2>Access denied. Please login to view this bill.</h2>');
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).send('<h2>Session expired. Please login again.</h2>');
    }
    return res.status(401).send('<h2>Invalid token. Please login again.</h2>');
  }
}

// ── GET /api/bills/:id/pdf — authenticated PDF download ──────────────────────
router.get('/:id/pdf', authPDF, async (req, res) => {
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