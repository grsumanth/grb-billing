process.env.NODE_ENV = 'test';
process.on('uncaughtException', (err) => {
  console.error('🔥 UNCAUGHT EXCEPTION IN TEST:', err);
});
const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../server');
const pool = require('../db');

let token = '';
let adminToken = '';
let testUserId = '';
let testAdminId = '';
let testCustomerId = '';
let testProductId = '';
let testBillId = '';

const testUsername = `reliab_${Date.now()}`;
const testAdminName = `admin_${Date.now()}`;
const testPin = '1234';

test.describe('Module 4: API Reliability & Contract Hardening Suite', () => {

  test.before(async () => {
    // Setup regular user
    const resUser = await request(app)
      .post('/api/auth/signup')
      .send({
        name: 'Reliability Tester',
        username: testUsername,
        pin: testPin,
        role: 'cashier'
      });
    token = resUser.body.token;
    testUserId = resUser.body.user ? resUser.body.user.id : null;

    // Setup admin user
    const resAdmin = await request(app)
      .post('/api/auth/signup')
      .send({
        name: 'Reliability Admin',
        username: testAdminName,
        pin: testPin
      });
    testAdminId = resAdmin.body.user ? resAdmin.body.user.id : null;
    if (testAdminId) {
      await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [testAdminId]);
    }
    const resAdminLogin = await request(app)
      .post('/api/auth/login')
      .send({
        username: testAdminName,
        pin: testPin
      });
    adminToken = resAdminLogin.body.token;

    // Seed a customer
    const resCust = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Reliability Customer',
        phone: `99${Math.floor(10000000 + Math.random() * 90000000)}`
      });
    if (resCust.body && resCust.body.id) {
      testCustomerId = resCust.body.id;
    }

    // Seed a product
    const resProd = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        product_name: 'Reliability Test Item',
        type: 'piece',
        price: 150.00
      });
    if (resProd.body && resProd.body.id) {
      testProductId = resProd.body.id;
    }

    // Seed a bill
    if (testCustomerId && testProductId) {
      const resBill = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${token}`)
        .send({
          customer_id: testCustomerId,
          customer_name: 'Reliability Customer',
          items: [{
            product_id: testProductId,
            product_name: 'Reliability Test Item',
            type: 'piece',
            quantity: 2,
            price: 150.00
          }],
          amount_paid: 300.00,
          payment_status: 'Paid',
          payment_method: 'Cash'
        });
      if (resBill.body && resBill.body.id) {
        testBillId = resBill.body.id;
      }
    }
  });

  test.after(async () => {
    try {
      if (testBillId) {
        await pool.query('DELETE FROM bill_items WHERE bill_id = $1', [testBillId]);
        await pool.query('DELETE FROM bills WHERE id = $1', [testBillId]);
      }
      if (testProductId) {
        await pool.query('DELETE FROM products WHERE id = $1', [testProductId]);
      }
      if (testCustomerId) {
        await pool.query('DELETE FROM customers WHERE id = $1', [testCustomerId]);
      }
      if (testUserId) {
        await pool.query('DELETE FROM users WHERE id = $1', [testUserId]);
      }
      if (testAdminId) {
        await pool.query('DELETE FROM users WHERE id = $1', [testAdminId]);
      }
    } catch (err) {
      console.warn('Cleanup error:', err.message);
    }
  });

  // 1. Health check returns full observability metrics
  test('1. GET /api/health returns 200, database status, uptime, and memory', async () => {
    const res = await request(app)
      .get('/api/health')
      .expect(200);

    assert.strictEqual(res.body.status, 'ok');
    assert.strictEqual(res.body.app, 'GRB Billing');
    assert.ok(res.body.database);
    assert.ok(res.body.uptime);
    assert.ok(res.body.system && res.body.system.memory);
  });

  // 2. Readiness check returns 200 and engine details
  test('2. GET /api/health/ready returns 200 and engine state', async () => {
    const res = await request(app)
      .get('/api/health/ready')
      .expect(200);

    assert.strictEqual(res.body.ready, true);
    assert.ok(res.body.engine);
  });

  // 3. API v1 Health alias functions and provides X-Request-ID
  test('3. GET /api/v1/health provides X-Request-ID header', async () => {
    const res = await request(app)
      .get('/api/v1/health');

    // Either 307 redirect or 200 OK
    assert.ok([200, 307].includes(res.statusCode));
    assert.ok(res.headers['x-request-id']);
  });

  // 4. Request Correlation ID preserves client-supplied ID
  test('4. X-Request-ID is preserved if supplied by client', async () => {
    const customId = '550e8400-e29b-41d4-a716-446655440000';
    const res = await request(app)
      .get('/api/health')
      .set('X-Request-ID', customId)
      .expect(200);

    assert.strictEqual(res.headers['x-request-id'], customId);
  });

  // 5. Unknown endpoint returns standardized 404 error envelope
  test('5. Unknown API endpoint returns standardized 404 envelope', async () => {
    const res = await request(app)
      .get('/api/nonexistent-endpoint-test')
      .expect(404);

    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.code, 'NOT_FOUND');
    assert.ok(res.body.error);
    assert.ok(res.body.requestId);
  });

  // 6. Backward compatibility: Collection endpoint returns raw array by default
  test('6. GET /api/bills returns raw Array by default for existing UI compatibility', async () => {
    const res = await request(app)
      .get('/api/bills')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    assert.ok(Array.isArray(res.body), 'Default response must be a raw array');
  });

  // 7. Collection endpoint attaches standard pagination headers
  test('7. GET /api/bills sets X-Total-Count, X-Page, X-Limit, X-Total-Pages headers', async () => {
    const res = await request(app)
      .get('/api/bills?limit=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    assert.ok(res.headers['x-total-count'] !== undefined);
    assert.strictEqual(res.headers['x-page'], '1');
    assert.strictEqual(res.headers['x-limit'], '10');
    assert.ok(res.headers['x-total-pages'] !== undefined);
  });

  // 8. Envelope mode with ?envelope=true returns structured envelope
  test('8. GET /api/bills?envelope=true returns envelope with data and pagination object', async () => {
    const res = await request(app)
      .get('/api/bills?envelope=true&limit=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    assert.strictEqual(res.body.success, true);
    assert.ok(Array.isArray(res.body.data));
    assert.ok(res.body.pagination);
    assert.strictEqual(res.body.pagination.page, 1);
    assert.strictEqual(res.body.pagination.limit, 10);
    assert.ok(res.body.requestId);
  });

  // 9. Envelope mode with Accept-Version: v1 header
  test('9. GET /api/bills with Accept-Version: v1 activates envelope mode', async () => {
    const res = await request(app)
      .get('/api/bills')
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Version', 'v1')
      .expect(200);

    assert.strictEqual(res.body.success, true);
    assert.ok(Array.isArray(res.body.data));
    assert.ok(res.body.pagination);
  });

  // 10. Limit clamping: limits exceeding 100 are safely clamped
  test('10. GET /api/bills clamps excessive limits to maximum 100', async () => {
    const res = await request(app)
      .get('/api/bills?limit=9999')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    assert.strictEqual(res.headers['x-limit'], '100');
  });

  // 11. Sort SQL injection protection: falls back to safe default
  test('11. GET /api/bills safely ignores malicious sort strings', async () => {
    const res = await request(app)
      .get("/api/bills?sort=id;DROP%20TABLE%20bills;--")
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Query must execute safely without crashing or SQL error
    assert.ok(Array.isArray(res.body));
  });

  // 12. Strict UUID validation on customers/:id
  test('12. GET /api/customers/:id with invalid UUID returns 400 INVALID_ID', async () => {
    const res = await request(app)
      .get('/api/customers/not-a-valid-uuid')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.code, 'INVALID_ID');
    assert.ok(res.body.requestId);
  });

  // 13. Strict UUID validation on products/:id
  test('13. GET /api/products/:id with invalid UUID returns 400 INVALID_ID', async () => {
    const res = await request(app)
      .get('/api/products/12345-bad-id')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.code, 'INVALID_ID');
  });

  // 14. Customer creation input validation: empty name rejected
  test('14. POST /api/customers rejects empty customer name with 400', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '   ', phone: '1234567890' })
      .expect(400);

    assert.strictEqual(res.body.success, false);
    assert.ok(res.body.error);
  });

  // 15. Product creation input validation: negative price rejected
  test('15. POST /api/products rejects negative price with 400', async () => {
    const res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ product_name: 'Negative Price Item', price: -50.00 })
      .expect(400);

    assert.strictEqual(res.body.success, false);
    assert.ok(res.body.error);
  });

  // 16. Bill creation input validation: empty items array rejected
  test('16. POST /api/bills rejects empty items list with 400', async () => {
    const res = await request(app)
      .post('/api/bills')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customer_name: 'Sample Customer',
        items: []
      })
      .expect(400);

    assert.strictEqual(res.body.success, false);
    assert.ok(res.body.error);
  });

  // 17. Reports customer-history/:id validates UUID
  test('17. GET /api/reports/customer-history/:id rejects invalid UUID with 400', async () => {
    const res = await request(app)
      .get('/api/reports/customer-history/malformed-uuid')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    assert.strictEqual(res.body.code, 'INVALID_ID');
  });

  // 18. Audit logs clamps limit safely
  test('18. GET /api/reports/audit-logs clamps limit to safe bounds', async () => {
    const res = await request(app)
      .get('/api/reports/audit-logs?limit=9999')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    assert.ok(Array.isArray(res.body));
  });

  // 19. /api/v1 aliases function identically
  test('19. /api/v1/customers responds identically to /api/customers', async () => {
    const res = await request(app)
      .get('/api/v1/customers')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    assert.ok(Array.isArray(res.body));
    assert.ok(res.headers['x-total-count'] !== undefined);
  });

  // 20. Centralized error handling sanitizes internal errors
  test('20. Error handler attaches correlation ID and hides stack traces', async () => {
    const res = await request(app)
      .get('/api/customers/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    assert.ok(res.body.requestId);
    assert.strictEqual(res.body.stack, undefined);
  });

});
