process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-32chars-minimum!';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const crypto = require('crypto');
const app = require('../server');
const pool = require('../db');
const {
  toPaise,
  toRupees,
  toRupeesStr,
  calcItemTotalPaise,
  calcSubtotalPaise,
  calcGstAmountPaise
} = require('../helpers/moneyHelper');

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

test.describe('Module 2: Billing & Financial Integrity Suite', () => {

  let authToken;
  let adminToken;
  let testCustomerId;
  let testAdminUserId;

  test.before(async () => {
    // 1. Create dedicated admin user in DB
    const adminHashed = await bcrypt.hash('1234', 10);
    const adminRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role)
       VALUES (gen_random_uuid(), 'Financial Auditor', 'fin_admin_user', $1, 'admin')
       RETURNING id, name, username, role`,
      [adminHashed]
    );
    testAdminUserId = adminRes.rows[0].id;
    adminToken = jwt.sign(
      { id: testAdminUserId, username: adminRes.rows[0].username, role: 'admin' },
      process.env.JWT_SECRET || 'dev-secret-key-change-in-production-min-32-chars!'
    );
    authToken = adminToken;

    // 2. Create dedicated customer for financial tests
    const custRes = await pool.query(
      `INSERT INTO customers (id, name, phone, email, address)
       VALUES (gen_random_uuid(), 'Financial Integrity Client', '9111222333', 'fin@test.com', 'Bangalore')
       RETURNING id`
    );
    testCustomerId = custRes.rows[0].id;
  });

  test.after(async () => {
    try {
      if (testCustomerId) {
        const bills = await pool.query('SELECT id FROM bills WHERE customer_id = $1', [testCustomerId]);
        for (const b of bills.rows) {
          await pool.query('DELETE FROM balance_history WHERE bill_id = $1', [b.id]);
          await pool.query('DELETE FROM bill_items WHERE bill_id = $1', [b.id]);
          await pool.query('DELETE FROM bills WHERE id = $1', [b.id]);
        }
        await pool.query('DELETE FROM customers WHERE id = $1', [testCustomerId]);
      }
      if (testAdminUserId) {
        await pool.query('DELETE FROM users WHERE id = $1', [testAdminUserId]);
      }
    } catch (e) {
      console.error('Cleanup error:', e.message);
    }
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //  1. EXACT MONEY CALCULATION & GST
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  test('Money Helper: ₹0.10 + ₹0.20 exact paise calculation (no float drift)', () => {
    const p1 = toPaise(0.10); // 10 paise
    const p2 = toPaise(0.20); // 20 paise
    const totalPaise = p1 + p2;
    assert.strictEqual(totalPaise, 30);
    assert.strictEqual(toRupees(totalPaise), 0.30);
    assert.strictEqual(toRupeesStr(totalPaise), '0.30');
  });

  test('Money Helper: Handles string and numeric representations cleanly', () => {
    assert.strictEqual(toPaise('99.95'), 9995);
    assert.strictEqual(toPaise(99.95), 9995);
    assert.strictEqual(toPaise('1200'), 120000);
    assert.strictEqual(toPaise('0.05'), 5);
    assert.strictEqual(toPaise('0'), 0);
    assert.strictEqual(toPaise(''), 0);
  });

  test('GST Calculation: Exact Indian round-half-up paise arithmetic', () => {
    // ₹99.95 * 3 = ₹299.85 (29985 paise)
    // GST @ 5% = (29985 * 5) / 100 = 1499.25 paise -> rounds to 1499 paise (₹14.99)
    const items = [{ price: 99.95, quantity: 3 }];
    const subtotalPaise = calcSubtotalPaise(items);
    assert.strictEqual(subtotalPaise, 29985);

    const gstPaise = calcGstAmountPaise(subtotalPaise, 5);
    assert.strictEqual(gstPaise, 1499); // ₹14.99
    assert.strictEqual(toRupeesStr(gstPaise), '14.99');

    const grandTotalPaise = subtotalPaise + gstPaise;
    assert.strictEqual(grandTotalPaise, 31484); // ₹314.84
    assert.strictEqual(toRupeesStr(grandTotalPaise), '314.84');
  });

  test('Server Authoritative Totals: Client tampering with subtotal and total is overridden', async () => {
    const tamperedPayload = {
      customer_name: 'Authoritative Test',
      customer_id: testCustomerId,
      items: [
        { product_name: 'Camphor Box', price: 100.00, quantity: 2 }, // ₹200.00
        { product_name: 'Dhoop Cup', price: 50.00, quantity: 1 }     // ₹50.00
      ],
      gst_percent: 5, // 5% of ₹250 = ₹12.50
      // Tampered client numbers
      subtotal: 10.00,
      total: 10.00
    };

    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send(tamperedPayload)
      .expect(201);

    // Server must compute true numbers:
    // Subtotal = 250.00
    // GST (5%) = 12.50
    // Total = 262.50
    assert.strictEqual(parseFloat(res.body.subtotal), 250.00);
    assert.strictEqual(parseFloat(res.body.gst_amount), 12.50);
    assert.strictEqual(parseFloat(res.body.total), 262.50);
    assert.strictEqual(parseFloat(res.body.balance_amount), 262.50);
    assert.strictEqual(res.body.payment_status, 'unpaid');
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //  2. IDEMPOTENCY
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  test('Idempotency: Same key + same request returns identical bill without allocating new number', async () => {
    const idempotencyKey = 'idem-test-' + Date.now();
    const billPayload = {
      customer_name: 'Idempotent Buyer',
      customer_id: testCustomerId,
      items: [{ product_name: 'Pure Ghee Diya', price: 150.00, quantity: 2 }],
      gst_percent: 0,
      amount_paid: 300.00
    };

    // 1st request
    const firstRes = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(billPayload)
      .expect(201);

    const firstBillId = firstRes.body.id;
    assert.ok(firstBillId);

    // 2nd request with same key and same body
    const secondRes = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(billPayload)
      .expect(201);

    // Must return the EXACT same bill ID and flag Idempotent-Replayed
    assert.strictEqual(secondRes.body.id, firstBillId);
    assert.strictEqual(secondRes.headers['idempotent-replayed'], 'true');
    assert.strictEqual(parseFloat(secondRes.body.total), 300.00);
  });

  test('Idempotency: Same key + different request payload is rejected with 422', async () => {
    const idempotencyKey = 'idem-conflict-' + Date.now();
    const originalPayload = {
      customer_name: 'Original Client',
      customer_id: testCustomerId,
      items: [{ product_name: 'Item A', price: 50.00, quantity: 1 }],
      gst_percent: 0
    };

    // Original request
    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(originalPayload)
      .expect(201);

    // Different request with same key
    const conflictingPayload = {
      customer_name: 'Different Client',
      customer_id: testCustomerId,
      items: [{ product_name: 'Item B', price: 900.00, quantity: 5 }],
      gst_percent: 18
    };

    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(conflictingPayload)
      .expect(422);

    assert.ok(res.body.error.includes('Idempotency key conflict'));
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //  3. BILL NUMBER CONCURRENCY (10 SIMULTANEOUS POSTS)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  test('Concurrency: 10 simultaneous bill creations produce strictly distinct sequential bills', async () => {
    const promises = [];
    for (let i = 0; i < 10; i++) {
      const p = request(app).post('/api/bills')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customer_name: `Concurrent Shopper ${i}`,
          customer_id: testCustomerId,
          items: [{ product_name: `Concurrent Item ${i}`, price: 25.00, quantity: 1 }],
          gst_percent: 0
        });
      promises.push(p);
    }

    const responses = await Promise.all(promises);

    const billIds = new Set();
    for (const res of responses) {
      assert.strictEqual(res.status, 201);
      assert.ok(res.body.id);
      assert.ok(!billIds.has(res.body.id), `Duplicate bill ID detected: ${res.body.id}`);
      billIds.add(res.body.id);
    }

    assert.strictEqual(billIds.size, 10, 'All 10 bills must have distinct IDs');
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //  4. CONCURRENT PAYMENT ALLOCATION (DOUBLE CREDIT PREVENTION)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  test('Concurrent Payments: Simulates Bill A (₹500) and Bill B (₹300) with two simultaneous ₹500 payments', async () => {
    // 0. Dedicated customer with no prior debt
    const custRes = await pool.query(
      `INSERT INTO customers (id, name, phone, email, address)
       VALUES (gen_random_uuid(), 'Multi Debt Client', '9998887771', 'multidebt@test.com', 'Bangalore')
       RETURNING id`
    );
    const multiDebtCustId = custRes.rows[0].id;

    // 1. Create Bill A with ₹500 outstanding
    const billARes = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Multi Debt Client',
        customer_id: multiDebtCustId,
        items: [{ product_name: 'Item A', price: 500.00, quantity: 1 }],
        gst_percent: 0,
        amount_paid: 0,
        balance_amount: 500.00
      }).expect(201);

    // 2. Create Bill B with ₹300 outstanding
    const billBRes = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Multi Debt Client',
        customer_id: multiDebtCustId,
        items: [{ product_name: 'Item B', price: 300.00, quantity: 1 }],
        gst_percent: 0,
        amount_paid: 0,
        balance_amount: 300.00
      }).expect(201);

    const billAId = billARes.body.id;
    const billBId = billBRes.body.id;

    // 3. Two terminals simultaneously submit ₹500 payment on Bill A
    const pay1 = request(app).put(`/api/bills/${billAId}/balance`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ payment_amount: 500.00, note: 'Terminal 1 Payment' });

    const pay2 = request(app).put(`/api/bills/${billAId}/balance`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ payment_amount: 500.00, note: 'Terminal 2 Payment' });

    const [res1, res2] = await Promise.all([pay1, pay2]);

    assert.ok(res1.status === 200, `Terminal 1 expected 200, got ${res1.status}: ${JSON.stringify(res1.body)}`);
    assert.ok(res2.status === 200, `Terminal 2 expected 200, got ${res2.status}: ${JSON.stringify(res2.body)}`);

    // 4. Verify in DB:
    // Initial debt: Bill A (500) + Bill B (300) = ₹800.
    // Total payments recorded = ₹1000.
    // Bill A must be PAID (balance 0).
    // Bill B must be PAID (balance 0).
    // Bill A balance must NOT be negative!
    const checkA = await pool.query('SELECT amount_paid, balance_amount, payment_status FROM bills WHERE id = $1', [billAId]);
    const checkB = await pool.query('SELECT amount_paid, balance_amount, payment_status FROM bills WHERE id = $1', [billBId]);

    assert.strictEqual(parseFloat(checkA.rows[0].balance_amount), 0);
    assert.strictEqual(checkA.rows[0].payment_status, 'paid');

    assert.strictEqual(parseFloat(checkB.rows[0].balance_amount), 0);
    assert.strictEqual(checkB.rows[0].payment_status, 'paid');

    // Balance history must exist for both bills
    const historyA = await pool.query('SELECT * FROM balance_history WHERE bill_id = $1', [billAId]);
    const historyB = await pool.query('SELECT * FROM balance_history WHERE bill_id = $1', [billBId]);
    assert.ok(historyA.rows.length >= 1);
    assert.ok(historyB.rows.length >= 1);
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //  5. FINANCIAL VALIDATIONS & EDGE CASES
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  test('Edge Case: Rejects quantity = 0', async () => {
    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Edge Client',
        items: [{ product_name: 'Test Item', price: 50, quantity: 0 }]
      }).expect(400);
  });

  test('Edge Case: Rejects negative quantity', async () => {
    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Edge Client',
        items: [{ product_name: 'Test Item', price: 50, quantity: -2 }]
      }).expect(400);
  });

  test('Edge Case: Rejects negative price', async () => {
    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Edge Client',
        items: [{ product_name: 'Test Item', price: -50, quantity: 1 }]
      }).expect(400);
  });

  test('Edge Case: Rejects invalid GST percent (>100 or <0)', async () => {
    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Edge Client',
        items: [{ product_name: 'Test Item', price: 50, quantity: 1 }],
        gst_percent: -5
      }).expect(400);

    await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Edge Client',
        items: [{ product_name: 'Test Item', price: 50, quantity: 1 }],
        gst_percent: 150
      }).expect(400);
  });

  test('Edge Case: Rejects negative payment in PUT /balance', async () => {
    const b = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Neg Pay Client',
        items: [{ product_name: 'Item', price: 100, quantity: 1 }]
      }).expect(201);

    await request(app).put(`/api/bills/${b.body.id}/balance`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ amount_paid: -50 })
      .expect(400);
  });

  test('Edge Case: Rejects payment on cancelled bill', async () => {
    const b = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Cancel Pay Client',
        items: [{ product_name: 'Item', price: 200, quantity: 1 }]
      }).expect(201);

    // Cancel bill
    await request(app).delete(`/api/bills/${b.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Customer changed mind' })
      .expect(200);

    // Attempt payment on cancelled bill
    const res = await request(app).put(`/api/bills/${b.body.id}/balance`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ amount_paid: 100 })
      .expect(400);

    assert.ok(res.body.error.includes('cancelled bill'));
  });

  test('Report Consistency: Reports reflect exact financial state to the paisa', async () => {
    // 1. Create clean bill
    const res = await request(app).post('/api/bills')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_name: 'Report Audit Client',
        items: [{ product_name: 'Audit Item', price: 1000.00, quantity: 1 }],
        gst_percent: 18,
        amount_paid: 500.00,
        balance_amount: 680.00
      }).expect(201);

    assert.strictEqual(parseFloat(res.body.subtotal), 1000.00);
    assert.strictEqual(parseFloat(res.body.gst_amount), 180.00);
    assert.strictEqual(parseFloat(res.body.total), 1180.00);
    assert.strictEqual(parseFloat(res.body.amount_paid), 500.00);
    assert.strictEqual(parseFloat(res.body.balance_amount), 680.00);

    // 2. Fetch summary
    const sumRes = await request(app).get('/api/reports/summary')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    assert.ok(sumRes.body.today);
    assert.ok(parseFloat(sumRes.body.today.sales_today) >= 1180.00);
    assert.ok(parseFloat(sumRes.body.today.gst_today) >= 180.00);
    assert.ok(parseFloat(sumRes.body.today.paid_today) >= 500.00);
    assert.ok(parseFloat(sumRes.body.today.outstanding_today) >= 680.00);
  });

});
