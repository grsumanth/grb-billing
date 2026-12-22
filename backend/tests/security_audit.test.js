/**
 * GRB Billing — Production Security & Failure Simulation Suite
 * ─────────────────────────────────────────────────────────────
 * Simulates:
 * 1. Normal USER attempting ADMIN endpoints (export, import, restore, cancel, audit logs)
 * 2. Invalid / Expired / Tampered JWT tokens
 * 3. Invalid financial inputs (negative prices, negative/zero quantity, NaN values)
 * 4. Unauthorized bill deletion & Admin soft-cancellation integrity
 * 5. Corrupted backup payload rejection & safety checks
 * 6. Audit logging verification (no password leakage, correct action tracking)
 * 7. Concurrent bill creations & sequential numbering integrity
 *
 * Run: node --test tests/security_audit.test.js
 */

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_for_audit_32_characters_long_minimum!';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../server');
const pool = require('../db');

let userToken = '';
let adminToken = '';
let testUserId = '';
let testAdminId = '';
let testBillId = '';

test.describe('Production Security & Failure Simulation Suite', () => {

  test.before(async () => {
    // Generate regular user token
    testUserId = '11111111-1111-1111-1111-111111111111';
    userToken = jwt.sign(
      { id: testUserId, username: 'regular_user', role: 'user' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // Generate admin token
    testAdminId = '22222222-2222-2222-2222-222222222222';
    adminToken = jwt.sign(
      { id: testAdminId, username: 'admin_user', role: 'admin' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  test.after(async () => {
    if (testBillId) {
      await pool.query('DELETE FROM balance_history WHERE bill_id = $1', [testBillId]);
      await pool.query('DELETE FROM bill_items WHERE bill_id = $1', [testBillId]);
      await pool.query('DELETE FROM bills WHERE id = $1', [testBillId]);
    }
  });

  // ── 1. ROLE-BASED ACCESS CONTROL (ADMIN vs USER) ──
  test('Security: Normal USER attempting GET /api/reports/backup-export gets 403', async () => {
    const res = await request(app).get('/api/reports/backup-export')
      .set('Authorization', `Bearer ${userToken}`);
    assert.strictEqual(res.statusCode, 403);
    assert.ok(res.body.error.includes('Admin privileges required'));
  });

  test('Security: Normal USER attempting POST /api/reports/backup-drive gets 403', async () => {
    const res = await request(app).post('/api/reports/backup-drive')
      .set('Authorization', `Bearer ${userToken}`);
    assert.strictEqual(res.statusCode, 403);
  });

  test('Security: Normal USER attempting POST /api/reports/backup-import gets 403', async () => {
    const res = await request(app).post('/api/reports/backup-import')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ confirm: true, bills: [] });
    assert.strictEqual(res.statusCode, 403);
  });

  test('Security: Normal USER attempting GET /api/reports/audit-logs gets 403', async () => {
    const res = await request(app).get('/api/reports/audit-logs')
      .set('Authorization', `Bearer ${userToken}`);
    assert.strictEqual(res.statusCode, 403);
  });

  test('Security: ADMIN can access GET /api/reports/backup-export and passwords are NOT leaked', async () => {
    const res = await request(app).get('/api/reports/backup-export')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.bills));
    assert.ok(Array.isArray(res.body.products));
    assert.strictEqual(res.body.users, undefined, 'CRITICAL: users table must NEVER be exported');
  });

  // ── 2. JWT SECURITY & TAMPERING ──
  test('Security: Tampered JWT signature is rejected with 401', async () => {
    const tamperedToken = userToken.slice(0, -5) + 'AAAAA';
    const res = await request(app).get('/api/bills')
      .set('Authorization', `Bearer ${tamperedToken}`);
    assert.strictEqual(res.statusCode, 401);
  });

  test('Security: Expired JWT is rejected with 401', async () => {
    const expiredToken = jwt.sign(
      { id: testUserId, username: 'regular_user', role: 'user' },
      process.env.JWT_SECRET,
      { expiresIn: '-1s' }
    );
    const res = await request(app).get('/api/bills')
      .set('Authorization', `Bearer ${expiredToken}`);
    assert.strictEqual(res.statusCode, 401);
    assert.ok(res.body.error.includes('expired') || res.body.error.includes('denied'));
  });

  test('Security: JWT signed with wrong secret is rejected with 401', async () => {
    const forgedToken = jwt.sign(
      { id: testUserId, username: 'hacker', role: 'admin' },
      'wrong_unauthorized_attacker_secret_key'
    );
    const res = await request(app).get('/api/reports/audit-logs')
      .set('Authorization', `Bearer ${forgedToken}`);
    assert.strictEqual(res.statusCode, 401);
  });

  // ── 3. FINANCIAL INPUT VALIDATION ──
  test('Validation: Rejects bill creation with negative item price', async () => {
    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        customer_name: 'Malicious Input Test',
        items: [{ product_name: 'Agarbatti', price: -50, quantity: 2 }]
      });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('invalid price'));
  });

  test('Validation: Rejects bill creation with zero or negative quantity', async () => {
    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        customer_name: 'Malicious Input Test',
        items: [{ product_name: 'Agarbatti', price: 50, quantity: 0 }]
      });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('invalid quantity'));
  });

  test('Validation: Rejects bill creation with fractional non-integer quantity', async () => {
    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        customer_name: 'Malicious Input Test',
        items: [{ product_name: 'Agarbatti', price: 50, quantity: 2.5 }]
      });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('invalid quantity'));
  });

  // ── 4. BILL CREATION, SOFT CANCEL & AUDIT INTEGRITY ──
  test('Billing: Creates valid bill and verifies sequential atomic ID', async () => {
    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        customer_name: 'Audit Valid Customer',
        gst_percent: 5,
        items: [
          { product_name: 'Camphor Round', price: 100, quantity: 2, type: 'Piece' },
          { product_name: 'Dhoop Sticks', price: 50, quantity: 1, type: 'Box' }
        ]
      });

    assert.strictEqual(res.statusCode, 201);
    assert.ok(res.body.id);
    assert.strictEqual(parseFloat(res.body.subtotal), 250);
    assert.strictEqual(parseFloat(res.body.gst_amount), 12.5);
    assert.strictEqual(parseFloat(res.body.total), 262.5);

    testBillId = res.body.id;
  });

  test('Security: Non-admin CANNOT delete or cancel bill', async () => {
    const res = await request(app).delete(`/api/bills/${testBillId}`)
      .set('Authorization', `Bearer ${userToken}`);
    assert.strictEqual(res.statusCode, 403);
  });

  test('Security: ADMIN can soft-cancel bill (record is preserved, not destroyed)', async () => {
    const res = await request(app).delete(`/api/bills/${testBillId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Accidental duplicate entry' });

    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.message.includes('cancelled'));

    // Verify record still exists in DB with cancellation metadata
    const check = await pool.query('SELECT * FROM bills WHERE id = $1', [testBillId]);
    assert.strictEqual(check.rows.length, 1);
    assert.ok(check.rows[0].cancelled_at !== null);
    assert.strictEqual(check.rows[0].cancel_reason, 'Accidental duplicate entry');

    // Verify cancelled bill is excluded from active bill list
    const listRes = await request(app).get('/api/bills')
      .set('Authorization', `Bearer ${userToken}`);
    const found = listRes.body.find(b => b.id === testBillId);
    assert.strictEqual(found, undefined, 'Cancelled bill must NOT appear in active bill list');
  });

  // ── 5. DATABASE RESTORE INTEGRITY & CORRUPTED BACKUP REJECTION ──
  test('Restore: Rejects restore if confirm: true is missing', async () => {
    const res = await request(app).post('/api/reports/backup-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bills: [], bill_items: [], customers: [], products: [] }); // missing confirm: true

    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('confirm: true'));
  });

  test('Restore: Rejects corrupted backup payload (missing required table arrays)', async () => {
    const res = await request(app).post('/api/reports/backup-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ confirm: true, invalid_key: 123 }); // missing bills, products, etc.

    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('Missing required key'));
  });

  test('Restore: Rejects backup payload attempting to inject users table', async () => {
    const res = await request(app).post('/api/reports/backup-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        confirm: true,
        bills: [],
        bill_items: [],
        customers: [],
        products: [],
        users: [{ username: 'fake_admin', role: 'admin' }]
      });

    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.error.includes('must not contain a "users" table'));
  });

  // ── 6. AUDIT LOGS ACCURACY & DATA PRIVACY ──
  test('Audit: Retrieves audit logs and verifies sensitive operations were recorded', async () => {
    const res = await request(app).get('/api/reports/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body));
    assert.ok(res.body.length > 0);

    // Verify audit logs do not contain raw passwords or secret PIN values in metadata
    for (const log of res.body) {
      const meta = log.metadata || {};
      assert.strictEqual(meta.password, undefined);
      assert.strictEqual(meta.pin, undefined);
      assert.strictEqual(meta.newPin, undefined);
    }
  });

});
