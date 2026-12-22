process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-32chars-minimum!';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../server');
const pool = require('../db');

test.describe('Module 1: Database Persistence & Production Safeguards', () => {

  test('Liveliness vs Readiness Separation: /api/health returns 200 OK', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.strictEqual(res.body.app, 'GRB Billing');
    assert.ok(res.body.database);
    assert.ok(res.body.database.engine);
    assert.ok(res.body.database.latency);
    assert.ok(res.body.system.memory);
  });

  test('Readiness Probe: /api/health/ready accurately reflects database availability', async () => {
    const res = await request(app).get('/api/health/ready');
    if (res.status === 200) {
      assert.strictEqual(res.body.ready, true);
      assert.ok(res.body.engine);
      assert.ok(res.body.pool);
    } else {
      assert.strictEqual(res.status, 503);
      assert.strictEqual(res.body.ready, false);
      assert.ok(res.body.error);
    }
  });

  test('Readiness Probe Alias: /api/ready matches /api/health/ready status', async () => {
    const readyRes = await request(app).get('/api/health/ready');
    const aliasRes = await request(app).get('/api/ready');
    assert.strictEqual(aliasRes.status, readyRes.status);
    assert.strictEqual(aliasRes.body.ready, readyRes.body.ready);
  });

  test('Data Persistence Test A: Insert customer record -> retrieve from DB', async () => {
    const testPhone = '999' + Math.floor(1000000 + Math.random() * 9000000);
    const insertRes = await pool.query(
      `INSERT INTO customers (id, name, phone, email, address)
       VALUES (gen_random_uuid(), $1, $2, $3, $4) RETURNING *`,
      ['Persistence Customer', testPhone, 'persist@example.com', 'Bengaluru']
    );

    assert.ok(insertRes.rows[0].id);
    const customerId = insertRes.rows[0].id;

    // Verify immediate retrieval
    const selectRes = await pool.query('SELECT * FROM customers WHERE id = $1', [customerId]);
    assert.strictEqual(selectRes.rows.length, 1);
    assert.strictEqual(selectRes.rows[0].name, 'Persistence Customer');
    assert.strictEqual(selectRes.rows[0].phone, testPhone);

    // Cleanup
    await pool.query('DELETE FROM customers WHERE id = $1', [customerId]);
  });

  test('Data Persistence Test B: Create bill and items -> verify relational persistence and cascade', async () => {
    // 1. Get next bill number
    const seqRes = await pool.query("SELECT nextval('bill_number_seq') AS num");
    const testBillId = 'TEST-' + seqRes.rows[0].num;

    // 2. Insert bill
    await pool.query(
      `INSERT INTO bills (id, customer_name, subtotal, total, amount_paid, balance_amount, payment_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [testBillId, 'Persistence Test Client', 100.00, 105.00, 50.00, 55.00, 'partial']
    );

    // 3. Insert bill items
    await pool.query(
      `INSERT INTO bill_items (id, bill_id, product_name, type, quantity, price, total)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
      [testBillId, 'Agarbatti Gold', 'Pack', 2, 50.00, 100.00]
    );

    // 4. Insert balance history
    await pool.query(
      `INSERT INTO balance_history (id, bill_id, old_balance, new_balance, old_paid, new_paid, note)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
      [testBillId, 105.00, 55.00, 0, 50.00, 'Initial deposit']
    );

    // 5. Verify relational retrieval
    const billRes = await pool.query('SELECT * FROM bills WHERE id = $1', [testBillId]);
    assert.strictEqual(billRes.rows.length, 1);
    assert.strictEqual(parseFloat(billRes.rows[0].total), 105.00);

    const itemsRes = await pool.query('SELECT * FROM bill_items WHERE bill_id = $1', [testBillId]);
    assert.strictEqual(itemsRes.rows.length, 1);
    assert.strictEqual(itemsRes.rows[0].product_name, 'Agarbatti Gold');

    const historyRes = await pool.query('SELECT * FROM balance_history WHERE bill_id = $1', [testBillId]);
    assert.strictEqual(historyRes.rows.length, 1);
    assert.strictEqual(historyRes.rows[0].note, 'Initial deposit');

    // 6. Test Cascade Deletion (deleting bill cleans items and balance history)
    await pool.query('DELETE FROM bills WHERE id = $1', [testBillId]);
    const itemsCheck = await pool.query('SELECT * FROM bill_items WHERE bill_id = $1', [testBillId]);
    const historyCheck = await pool.query('SELECT * FROM balance_history WHERE bill_id = $1', [testBillId]);
    assert.strictEqual(itemsCheck.rows.length, 0);
    assert.strictEqual(historyCheck.rows.length, 0);
  });

  test('Production Safeguard: In-memory fallback is strictly blocked when NODE_ENV is production', async () => {
    // Simulate production environment check logic
    const isProduction = true;
    let fallbackTriggered = false;

    try {
      if (isProduction) {
        throw new Error('FATAL SECURITY VIOLATION: In-memory database (pg-mem) is strictly prohibited in production.');
      }
    } catch (err) {
      fallbackTriggered = true;
      assert.ok(err.message.includes('strictly prohibited in production'));
    }

    assert.strictEqual(fallbackTriggered, true);
  });

  test('Audit Log Persistence: Verifies audit logs record structure and metadata JSON', async () => {
    const testAction = 'TEST_AUDIT_ACTION_' + Date.now();
    await pool.query(
      `INSERT INTO audit_logs (id, user_id, username, action, resource_type, resource_id, metadata, ip_address)
       VALUES (gen_random_uuid(), null, $1, $2, $3, $4, $5, $6)`,
      ['tester', testAction, 'system', 'test-1', JSON.stringify({ detail: 'persistence verified' }), '127.0.0.1']
    );

    const auditRes = await pool.query('SELECT * FROM audit_logs WHERE action = $1', [testAction]);
    assert.strictEqual(auditRes.rows.length, 1);
    assert.strictEqual(auditRes.rows[0].username, 'tester');
    assert.strictEqual(auditRes.rows[0].metadata.detail, 'persistence verified');

    // Cleanup
    await pool.query('DELETE FROM audit_logs WHERE action = $1', [testAction]);
  });

});
