const express = require('express');
const pool    = require('../db');
const {
  isValidUUID,
  parsePagination,
  sendPaginatedResponse,
  sendApiError,
  validateSort,
  isNonNegativeNumber
} = require('../helpers/validationHelper');

const router = express.Router();

const ALLOWED_TYPES = ['piece', 'box', 'pack', 'kg', 'g', 'gram', 'grams', 'liter', 'meter', 'dozen', 'set', 'unit'];

function validateProductInput(body) {
  const name = body.product_name || body.name;
  const { type, price } = body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return 'Product name is required.';
  }
  if (name.trim().length > 150) {
    return 'Product name cannot exceed 150 characters.';
  }

  if (!type || typeof type !== 'string' || !ALLOWED_TYPES.includes(type.trim().toLowerCase())) {
    return 'Unit type must be Piece, Box, or Pack (or Kg, Gram, Liter, Meter, Dozen, Set, Unit).';
  }

  if (price === undefined || price === null || !isNonNegativeNumber(price, 10000000)) {
    return 'Price must be a valid positive number up to ₹10,000,000.';
  }

  // stock_quantity is optional on create/update; validate only if provided
  if (body.stock_quantity !== undefined && body.stock_quantity !== null && body.stock_quantity !== '') {
    const sq = Number(body.stock_quantity);
    if (!Number.isInteger(sq) || sq < 0) {
      return 'Stock quantity must be a non-negative whole number.';
    }
    if (sq > 10000000) {
      return 'Stock quantity exceeds maximum allowed limit (10,000,000).';
    }
  }

  // low_stock_threshold is optional; validate only if provided
  if (body.low_stock_threshold !== undefined && body.low_stock_threshold !== null && body.low_stock_threshold !== '') {
    const lst = Number(body.low_stock_threshold);
    if (!Number.isInteger(lst) || lst < 0) {
      return 'Low stock threshold must be a non-negative whole number.';
    }
  }

  return null;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/products — list with scalable pagination & filters
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/', async (req, res) => {
  try {
    const { search, type, sort } = req.query;
    const { page, limit, offset, isEnveloped } = parsePagination(req.query, 50, 100);

    let whereConds = [];
    let params = [];

    if (type && ALLOWED_TYPES.includes(type.trim())) {
      params.push(type.trim());
      whereConds.push(`type = $${params.length}`);
    }

    if (search && typeof search === 'string' && search.trim()) {
      const cleanSearch = search.trim();
      if (isValidUUID(cleanSearch)) {
        params.push(cleanSearch);
        whereConds.push(`id = $${params.length}`);
      } else {
        params.push(`%${cleanSearch}%`);
        whereConds.push(`(product_name ILIKE $${params.length} OR type ILIKE $${params.length})`);
      }
    }

    const whereClause = whereConds.length ? ' WHERE ' + whereConds.join(' AND ') : '';

    // Total count
    const countSql = `SELECT COUNT(*) AS total FROM products ${whereClause}`;
    const countRes = await pool.query(countSql, params);
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    // Sorting allowlist
    const sortMap = {
      'name_asc': 'product_name ASC',
      'name_desc': 'product_name DESC',
      'price_asc': 'price ASC',
      'price_desc': 'price DESC',
      'created_at_desc': 'created_at DESC'
    };
    const orderClause = validateSort(sort, sortMap, 'product_name ASC');

    const queryParams = [...params];
    queryParams.push(limit);
    const limitParam = `$${queryParams.length}`;
    queryParams.push(offset);
    const offsetParam = `$${queryParams.length}`;

    const dataSql = `
      SELECT id, product_name, product_name AS name, type, price, stock_quantity, low_stock_threshold, created_at, updated_at
      FROM products
      ${whereClause}
      ORDER BY ${orderClause}
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const result = await pool.query(dataSql, queryParams);
    return sendPaginatedResponse(req, res, result.rows, totalCount, page, limit, isEnveloped);
  } catch (err) {
    console.error('Fetch products error:', err.message);
    res.status(500).json({ error: 'Failed to fetch products.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/products/low-stock — products at or below their threshold
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/low-stock', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, product_name, type, price, stock_quantity, low_stock_threshold, updated_at
       FROM products
       WHERE stock_quantity <= low_stock_threshold
       ORDER BY stock_quantity ASC, product_name ASC`
    );
    res.json({ low_stock_products: result.rows, count: result.rows.length });
  } catch (err) {
    console.error('Low-stock fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch low-stock products.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  GET /api/products/:id — single product
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.get('/:id', async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid product ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const result = await pool.query(
      'SELECT id, product_name, product_name AS name, type, price, stock_quantity, low_stock_threshold, created_at, updated_at FROM products WHERE id = $1',
      [req.params.id]
    );
    if (!result.rows.length) return sendApiError(res, req, 404, 'Product not found.', 'NOT_FOUND');
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch product.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  POST /api/products — create product
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.post('/', async (req, res) => {
  try {
    const validationErr = validateProductInput(req.body);
    if (validationErr) {
      return sendApiError(res, req, 400, validationErr, 'VALIDATION_ERROR');
    }

    const name = req.body.product_name || req.body.name;
    const { type, price } = req.body;
    const stockQty = (req.body.stock_quantity !== undefined && req.body.stock_quantity !== null && req.body.stock_quantity !== '')
      ? parseInt(req.body.stock_quantity, 10)
      : 0;
    const lowStockThreshold = (req.body.low_stock_threshold !== undefined && req.body.low_stock_threshold !== null && req.body.low_stock_threshold !== '')
      ? parseInt(req.body.low_stock_threshold, 10)
      : 5;

    const result = await pool.query(
      `INSERT INTO products (id, product_name, type, price, stock_quantity, low_stock_threshold) 
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5) 
       RETURNING id, product_name, product_name AS name, type, price, stock_quantity, low_stock_threshold, created_at, updated_at`,
      [name.trim(), type.trim(), parseFloat(price), stockQty, lowStockThreshold]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create product error:', err.message);
    res.status(500).json({ error: 'Failed to create product.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PUT /api/products/:id — update product
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.put('/:id', async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid product ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const validationErr = validateProductInput(req.body);
    if (validationErr) {
      return sendApiError(res, req, 400, validationErr, 'VALIDATION_ERROR');
    }

    const name = req.body.product_name || req.body.name;
    const { type, price } = req.body;
    const stockQty = (req.body.stock_quantity !== undefined && req.body.stock_quantity !== null && req.body.stock_quantity !== '')
      ? parseInt(req.body.stock_quantity, 10)
      : undefined;
    const lowStockThreshold = (req.body.low_stock_threshold !== undefined && req.body.low_stock_threshold !== null && req.body.low_stock_threshold !== '')
      ? parseInt(req.body.low_stock_threshold, 10)
      : undefined;

    // Build update query dynamically to support optional stock fields
    const setClauses = ['product_name = $1', 'type = $2', 'price = $3', 'updated_at = NOW()'];
    const params = [name.trim(), type.trim(), parseFloat(price)];

    if (stockQty !== undefined) {
      params.push(stockQty);
      setClauses.push(`stock_quantity = $${params.length}`);
    }
    if (lowStockThreshold !== undefined) {
      params.push(lowStockThreshold);
      setClauses.push(`low_stock_threshold = $${params.length}`);
    }

    params.push(req.params.id);
    const idParam = `$${params.length}`;

    const result = await pool.query(
      `UPDATE products 
       SET ${setClauses.join(', ')}
       WHERE id = ${idParam}
       RETURNING id, product_name, product_name AS name, type, price, stock_quantity, low_stock_threshold, created_at, updated_at`,
      params
    );

    if (!result.rows.length) return sendApiError(res, req, 404, 'Product not found.', 'NOT_FOUND');
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update product error:', err.message);
    res.status(500).json({ error: 'Failed to update product.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DELETE /api/products/:id
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
router.delete('/:id', async (req, res) => {
  try {
    if (!isValidUUID(req.params.id)) {
      return sendApiError(res, req, 400, 'Invalid product ID format. Must be a valid UUID.', 'INVALID_ID');
    }

    const result = await pool.query(
      'DELETE FROM products WHERE id = $1 RETURNING id',
      [req.params.id]
    );
    if (!result.rows.length) return sendApiError(res, req, 404, 'Product not found.', 'NOT_FOUND');
    res.json({ message: 'Product deleted successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete product.' });
  }
});

module.exports = router;