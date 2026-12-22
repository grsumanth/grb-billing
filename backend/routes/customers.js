const express   = require('express');
const pool      = require('../db');
const adminOnly = require('../middleware/adminOnly');
const {
  isValidUUID,
  parsePagination,
  sendPaginatedResponse,
  sendApiError,
  validateSort,
  sanitizeString
} = require('../helpers/validationHelper');

const router = express.Router();

// Helper to validate customer fields
function validateCustomerInput(body) {
  const { name, phone, email, address, notes } = body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return 'Customer name is required.';
  }
  if (name.trim().length > 100) {
    return 'Customer name cannot exceed 100 characters.';
  }

  if (!phone || typeof phone !== 'string' || !phone.trim()) {
    return 'Phone number is required.';
  }
  const cleanPhone = phone.trim().replace(/[\s-]/g, '');
  if (!/^\+?[0-9]{10,15}$/.test(cleanPhone)) {
    return 'Phone number must be between 10 and 15 digits.';
  }

  if (email && typeof email === 'string' && email.trim()) {
    const cleanEmail = email.trim();
    if (cleanEmail.length > 150) {
      return 'Email address cannot exceed 150 characters.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return 'Invalid email address format.';
    }
  }

  if (address && typeof address === 'string' && address.length > 500) {
    return 'Address cannot exceed 500 characters.';
  }

  if (notes && typeof notes === 'string' && notes.length > 1000) {
    return 'Notes cannot exceed 1000 characters.';
  }

  return null;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/customers — list with scalable pagination & search
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/', async (req, res) => {
  try {
    const { search, sort } = req.query;
    const { page, limit, offset, isEnveloped } = parsePagination(req.query, 50, 100);

    let whereClause = '';
    let params = [];

    if (search && typeof search === 'string' && search.trim()) {
      params.push(`%${search.trim()}%`);
      whereClause = ' WHERE name ILIKE $1 OR phone ILIKE $1';
    }

    // Count total records
    const countSql = `SELECT COUNT(*) AS total FROM customers ${whereClause}`;
    const countRes = await pool.query(countSql, params);
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    // Sorting allowlist
    const sortMap = {
      'name_asc': 'name ASC',
      'name_desc': 'name DESC',
      'created_at_desc': 'created_at DESC',
      'created_at_asc': 'created_at ASC'
    };
    const orderClause = validateSort(sort, sortMap, 'name ASC');

    const queryParams = [...params];
    queryParams.push(limit);
    const limitParam = `$${queryParams.length}`;
    queryParams.push(offset);
    const offsetParam = `$${queryParams.length}`;

    const dataSql = `
      SELECT * FROM customers
      ${whereClause}
      ORDER BY ${orderClause}
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const result = await pool.query(dataSql, queryParams);
    return sendPaginatedResponse(req, res, result.rows, totalCount, page, limit, isEnveloped);
  } catch (err) {
    console.error('Fetch customers error:', err.message);
    res.status(500).json({ error: 'Failed to fetch customers.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/customers/:id — single customer
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id', async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid customer ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const result = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
    if (!result.rows.length) return sendApiError(res, req, 404, 'Customer not found.', 'NOT_FOUND');
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch customer.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/customers — create customer
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/', async (req, res) => {
  try {
    const validationErr = validateCustomerInput(req.body);
    if (validationErr) {
      return sendApiError(res, req, 400, validationErr, 'VALIDATION_ERROR');
    }

    const { name, phone, email, address, notes } = req.body;
    const cleanPhone = phone.trim().replace(/[\s-]/g, '');

    const dup = await pool.query('SELECT id FROM customers WHERE phone = $1', [cleanPhone]);
    if (dup.rows.length) {
      return sendApiError(res, req, 409, 'A customer with this phone number already exists.', 'CONFLICT');
    }

    const result = await pool.query(
      `INSERT INTO customers (id, name, phone, email, address, notes)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5) RETURNING *`,
      [
        name.trim(),
        cleanPhone,
        email ? email.trim() : null,
        address ? address.trim() : null,
        notes ? notes.trim() : null
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create customer error:', err.message);
    res.status(500).json({ error: 'Failed to create customer.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PUT /api/customers/:id — update customer
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.put('/:id', async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid customer ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const validationErr = validateCustomerInput(req.body);
    if (validationErr) {
      return sendApiError(res, req, 400, validationErr, 'VALIDATION_ERROR');
    }

    const { name, phone, email, address, notes } = req.body;
    const cleanPhone = phone.trim().replace(/[\s-]/g, '');

    // Check duplicate phone (excluding current customer)
    const dup = await pool.query(
      'SELECT id FROM customers WHERE phone = $1 AND id != $2',
      [cleanPhone, req.params.id]
    );
    if (dup.rows.length) {
      return sendApiError(res, req, 409, 'Another customer with this phone number already exists.', 'CONFLICT');
    }

    const result = await pool.query(
      `UPDATE customers SET name=$1, phone=$2, email=$3, address=$4, notes=$5
       WHERE id=$6 RETURNING *`,
      [
        name.trim(),
        cleanPhone,
        email ? email.trim() : null,
        address ? address.trim() : null,
        notes ? notes.trim() : null,
        req.params.id
      ]
    );

    if (!result.rows.length) return sendApiError(res, req, 404, 'Customer not found.', 'NOT_FOUND');
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update customer error:', err.message);
    res.status(500).json({ error: 'Failed to update customer.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DELETE /api/customers/:id (Admin Only)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.delete('/:id', adminOnly, async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid customer ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const result = await pool.query(
      'DELETE FROM customers WHERE id = $1 RETURNING id',
      [req.params.id]
    );
    if (!result.rows.length) return sendApiError(res, req, 404, 'Customer not found.', 'NOT_FOUND');
    res.json({ message: 'Customer deleted successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete customer.' });
  }
});

module.exports = router;