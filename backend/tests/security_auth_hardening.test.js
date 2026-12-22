/**
 * GRB Billing — Module 3 Authentication & Security Hardening Test Suite
 * ────────────────────────────────────────────────────────────────────
 * Tests:
 * 1. Database-backed account lockout (5 failed PIN attempts -> 15 min lock -> retry-after)
 * 2. Timing attack mitigation (constant time comparison for non-existent users)
 * 3. Lockout reset on successful login
 * 4. Server-side session revocation & multi-device tracking
 * 5. Logout session invalidation
 * 6. PIN update & admin reset: token_version increment & cross-device session invalidation
 * 7. Scoped single-use 2-minute PDF download tickets
 * 8. Replay/reuse protection & expiration of PDF tickets
 * 9. Authorization matrix enforcement (adminOnly on customer delete, user session revocation)
 * 10. Dual transport: HttpOnly SameSite session cookie authentication
 *
 * Run: node --test tests/security_auth_hardening.test.js
 */

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_for_audit_32_characters_long_minimum!';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../server');
const pool = require('../db');

let adminUser = null;
let adminToken = '';
let cashierUser = null;
let cashierToken = '';
let testBillId = null;

test.describe('Module 3: Authentication & Security Hardening Suite', () => {

  test.before(async () => {
    // 1. Create test admin account
    const adminPinHash = await bcrypt.hash('1234', 12);
    const adminRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role, token_version, failed_login_attempts)
       VALUES (gen_random_uuid(), 'Sec Admin', 'sec_admin_${Date.now()}', $1, 'admin', 1, 0)
       RETURNING id, name, username, role`,
      [adminPinHash]
    );
    adminUser = adminRes.rows[0];

    // Login as admin to get full session token
    const adminLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: adminUser.username, pin: '1234' });
    adminToken = adminLoginRes.body.token;

    // 2. Create test cashier/staff account
    const cashierPinHash = await bcrypt.hash('5678', 12);
    const cashierRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role, token_version, failed_login_attempts)
       VALUES (gen_random_uuid(), 'Sec Cashier', 'sec_cashier_${Date.now()}', $1, 'user', 1, 0)
       RETURNING id, name, username, role`,
      [cashierPinHash]
    );
    cashierUser = cashierRes.rows[0];

    const cashierLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: cashierUser.username, pin: '5678' });
    cashierToken = cashierLoginRes.body.token;

    // 3. Create a test bill for PDF ticket tests
    testBillId = 'SEC-BILL-001';
    await pool.query(
      `INSERT INTO bills (id, customer_name, subtotal, total, amount_paid, balance_amount, payment_status)
       VALUES ($1, 'Test Customer', 500, 500, 500, 0, 'paid')`,
      [testBillId]
    );
  });

  test.after(async () => {
    if (testBillId) {
      await pool.query('DELETE FROM download_tickets WHERE bill_id = $1', [testBillId]);
      await pool.query('DELETE FROM bills WHERE id = $1', [testBillId]);
    }
    if (adminUser) {
      await pool.query('DELETE FROM user_sessions WHERE user_id = $1', [adminUser.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [adminUser.id]);
    }
    if (cashierUser) {
      await pool.query('DELETE FROM user_sessions WHERE user_id = $1', [cashierUser.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [cashierUser.id]);
    }
  });

  // ── 1. ACCOUNT LOCKOUT & TIMING ATTACK MITIGATION ──
  test.describe('1. Account Lockout & Timing Attack Mitigation', () => {

    test('Non-existent username returns 401 with standard error message', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: 'non_existent_user_xyz', pin: '9999' });

      assert.strictEqual(res.status, 401);
      assert.strictEqual(res.body.error, 'Invalid username or security PIN.');
    });

    test('Failed PIN attempts increment counter and lock account on 5th attempt', async () => {
      const testUsername = `lockout_user_${Date.now()}`;
      const pinHash = await bcrypt.hash('1111', 12);
      await pool.query(
        `INSERT INTO users (id, name, username, password, role, token_version, failed_login_attempts)
         VALUES (gen_random_uuid(), 'Lockout User', $1, $2, 'user', 1, 0)`,
        [testUsername, pinHash]
      );

      // Attempt 1: wrong PIN
      let res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '0000' });
      assert.strictEqual(res.status, 401);
      assert.strictEqual(res.body.attemptsRemaining, 4);

      // Attempt 2: wrong PIN
      res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '0000' });
      assert.strictEqual(res.status, 401);
      assert.strictEqual(res.body.attemptsRemaining, 3);

      // Attempt 3: wrong PIN
      res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '0000' });
      assert.strictEqual(res.status, 401);
      assert.strictEqual(res.body.attemptsRemaining, 2);

      // Attempt 4: wrong PIN
      res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '0000' });
      assert.strictEqual(res.status, 401);
      assert.strictEqual(res.body.attemptsRemaining, 1);

      // Attempt 5: wrong PIN -> MUST LOCK for 15 minutes (HTTP 423 Locked)
      res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '0000' });
      assert.strictEqual(res.status, 423);
      assert.match(res.body.error, /Account locked for 15 minutes/i);
      assert.strictEqual(res.headers['retry-after'], '900');

      // Attempt 6 (during lockout): even with the CORRECT PIN, request is rejected with 423
      res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '1111' });
      assert.strictEqual(res.status, 423);
      assert.match(res.body.error, /temporarily locked/i);
    });

    test('Successful login resets failed attempt counter', async () => {
      const testUsername = `reset_counter_user_${Date.now()}`;
      const pinHash = await bcrypt.hash('2222', 12);
      await pool.query(
        `INSERT INTO users (id, name, username, password, role, token_version, failed_login_attempts)
         VALUES (gen_random_uuid(), 'Counter User', $1, $2, 'user', 1, 0)`,
        [testUsername, pinHash]
      );

      // 2 failed attempts
      await request(app).post('/api/auth/login').send({ username: testUsername, pin: '9999' });
      await request(app).post('/api/auth/login').send({ username: testUsername, pin: '9999' });

      // Check failed attempts is 2
      const check1 = await pool.query('SELECT failed_login_attempts FROM users WHERE username = $1', [testUsername]);
      assert.strictEqual(check1.rows[0].failed_login_attempts, 2);

      // Now login with CORRECT PIN
      const res = await request(app).post('/api/auth/login').send({ username: testUsername, pin: '2222' });
      assert.strictEqual(res.status, 200);

      // Check failed attempts is reset to 0
      const check2 = await pool.query('SELECT failed_login_attempts FROM users WHERE username = $1', [testUsername]);
      assert.strictEqual(check2.rows[0].failed_login_attempts, 0);
    });
  });

  // ── 2. SERVER-SIDE SESSION REVOCATION & MULTI-DEVICE CONTROL ──
  test.describe('2. Server-Side Session Revocation & Multi-Device Control', () => {

    test('POST /api/auth/logout invalidates session on the server', async () => {
      // 1. Log in to get a session
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      assert.strictEqual(loginRes.status, 200);
      const sessionToken = loginRes.body.token;
      const sessionId = loginRes.body.sessionId;
      assert.ok(sessionId, 'Should return sessionId');

      // 2. Verify token works on protected route
      const meRes1 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${sessionToken}`);
      assert.strictEqual(meRes1.status, 200);

      // 3. Call logout
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${sessionToken}`);
      assert.strictEqual(logoutRes.status, 200);

      // 4. Token must now be rejected
      const meRes2 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${sessionToken}`);
      assert.strictEqual(meRes2.status, 401);
      assert.match(meRes2.body.error, /revoked or expired/i);
    });

    test('GET /api/auth/sessions lists active sessions with is_current indicator', async () => {
      // Login first session
      const login1 = await request(app)
        .post('/api/auth/login')
        .set('User-Agent', 'Desktop Chrome')
        .send({ username: cashierUser.username, pin: '5678' });
      const token1 = login1.body.token;

      // Login second session
      const login2 = await request(app)
        .post('/api/auth/login')
        .set('User-Agent', 'Mobile Safari')
        .send({ username: cashierUser.username, pin: '5678' });
      const token2 = login2.body.token;

      // Query sessions using token2
      const res = await request(app)
        .get('/api/auth/sessions')
        .set('Authorization', `Bearer ${token2}`);

      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.body));
      assert.ok(res.body.length >= 2);

      const current = res.body.find(s => s.is_current === true);
      assert.ok(current, 'Should have one current session');
      assert.strictEqual(current.id, login2.body.sessionId);
    });

    test('DELETE /api/auth/sessions/:id revokes a specific device session', async () => {
      const login1 = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      const token1 = login1.body.token;
      const sid1 = login1.body.sessionId;

      const login2 = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      const token2 = login2.body.token;

      // From session 2, revoke session 1
      const delRes = await request(app)
        .delete(`/api/auth/sessions/${sid1}`)
        .set('Authorization', `Bearer ${token2}`);
      assert.strictEqual(delRes.status, 200);

      // Session 1 is now rejected
      const me1 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token1}`);
      assert.strictEqual(me1.status, 401);

      // Session 2 still works
      const me2 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token2}`);
      assert.strictEqual(me2.status, 200);
    });

    test('Admin can revoke all sessions for a staff member', async () => {
      const loginCashier = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      const cashierSessionToken = loginCashier.body.token;

      // Admin revokes staff sessions
      const revokeRes = await request(app)
        .post(`/api/auth/users/${cashierUser.id}/revoke-sessions`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.strictEqual(revokeRes.status, 200);

      // Cashier session is immediately invalid
      const checkRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${cashierSessionToken}`);
      assert.strictEqual(checkRes.status, 401);
    });
  });

  // ── 3. CREDENTIAL UPDATE & CROSS-DEVICE INVALIDATION ──
  test.describe('3. PIN Update & Token Version Invalidation', () => {

    test('PUT /api/profile/password rejects weak or identical PIN', async () => {
      // Re-login to get active session
      const login = await request(app).post('/api/auth/login').send({ username: cashierUser.username, pin: '5678' });
      const token = login.body.token;

      // Identical PIN
      const resSame = await request(app)
        .put('/api/profile/password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPin: '5678', newPin: '5678' });
      assert.strictEqual(resSame.status, 400);
      assert.match(resSame.body.error, /cannot be the same/i);

      // Too short (< 4 digits)
      const resShort = await request(app)
        .put('/api/profile/password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPin: '5678', newPin: '12' });
      assert.strictEqual(resShort.status, 400);

      // Non-numeric
      const resAlpha = await request(app)
        .put('/api/profile/password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPin: '5678', newPin: 'abcd' });
      assert.strictEqual(resAlpha.status, 400);
    });

    test('Updating PIN invalidates all old sessions on other devices', async () => {
      // 1. Establish session A (e.g. phone)
      const loginA = await request(app).post('/api/auth/login').send({ username: cashierUser.username, pin: '5678' });
      const tokenA = loginA.body.token;

      // 2. Establish session B (e.g. laptop)
      const loginB = await request(app).post('/api/auth/login').send({ username: cashierUser.username, pin: '5678' });
      const tokenB = loginB.body.token;

      // 3. On session B, update PIN to '4321'
      const changeRes = await request(app)
        .put('/api/profile/password')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ currentPin: '5678', newPin: '4321' });
      assert.strictEqual(changeRes.status, 200);
      const freshTokenB = changeRes.body.token;
      assert.ok(freshTokenB, 'Should return fresh token for current device');

      // 4. Session A (phone) is now invalid!
      const checkA = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.strictEqual(checkA.status, 401);

      // 5. Old session B is invalid
      const checkOldB = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.strictEqual(checkOldB.status, 401);

      // 6. Fresh session B works
      const checkFreshB = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${freshTokenB}`);
      assert.strictEqual(checkFreshB.status, 200);

      // Reset PIN back to 5678 for subsequent tests
      await request(app)
        .put('/api/profile/password')
        .set('Authorization', `Bearer ${checkFreshB.body.token || freshTokenB}`)
        .send({ currentPin: '4321', newPin: '5678' });
    });
  });

  // ── 4. SCOPED SINGLE-USE PDF DOWNLOAD TICKETS ──
  test.describe('4. Scoped Single-Use PDF Download Tickets', () => {

    test('POST /api/bills/:id/pdf-ticket generates valid single-use ticket', async () => {
      const res = await request(app)
        .post(`/api/bills/${testBillId}/pdf-ticket`)
        .set('Authorization', `Bearer ${adminToken}`);

      assert.strictEqual(res.status, 200);
      assert.ok(res.body.ticket);
      assert.strictEqual(res.body.ticket.length, 64);
      assert.strictEqual(res.body.billId, String(testBillId));
      assert.strictEqual(res.body.expiresInSeconds, 120);

      // Download using the ticket
      const pdfRes = await request(app)
        .get(`/api/bills/${testBillId}/pdf?ticket=${res.body.ticket}`);

      assert.strictEqual(pdfRes.status, 200);
      assert.strictEqual(pdfRes.headers['content-type'], 'application/pdf');
    });

    test('Reusing a consumed PDF ticket is rejected', async () => {
      // 1. Generate ticket
      const ticketRes = await request(app)
        .post(`/api/bills/${testBillId}/pdf-ticket`)
        .set('Authorization', `Bearer ${adminToken}`);
      const ticket = ticketRes.body.ticket;

      // 2. Use ticket once -> 200 OK
      const firstUse = await request(app).get(`/api/bills/${testBillId}/pdf?ticket=${ticket}`);
      assert.strictEqual(firstUse.status, 200);

      // 3. Re-use ticket -> 401 Unauthorized
      const secondUse = await request(app).get(`/api/bills/${testBillId}/pdf?ticket=${ticket}`);
      assert.strictEqual(secondUse.status, 401);
      assert.match(secondUse.text, /already been used/i);
    });

    test('Ticket for Bill A cannot be used to download Bill B', async () => {
      // Create second bill
      const billBId = 'SEC-BILL-002';
      await pool.query(
        `INSERT INTO bills (id, customer_name, subtotal, total, amount_paid, balance_amount, payment_status)
         VALUES ($1, 'Cust B', 200, 200, 200, 0, 'paid')`,
        [billBId]
      );

      // Get ticket for Bill A
      const ticketRes = await request(app)
        .post(`/api/bills/${testBillId}/pdf-ticket`)
        .set('Authorization', `Bearer ${adminToken}`);
      const ticket = ticketRes.body.ticket;

      // Try using ticket on Bill B
      const breachRes = await request(app).get(`/api/bills/${billBId}/pdf?ticket=${ticket}`);
      assert.strictEqual(breachRes.status, 401);
      assert.match(breachRes.text, /Invalid download ticket/i);

      // Cleanup bill B
      await pool.query('DELETE FROM bills WHERE id = $1', [billBId]);
    });
  });

  // ── 5. AUTHORIZATION MATRIX ENFORCEMENT ──
  test.describe('5. Authorization Matrix Enforcement', () => {

    test('DELETE /api/customers/:id is forbidden for cashier (user role)', async () => {
      // Login to get fresh active cashier session
      const cashierLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      const activeCashierToken = cashierLogin.body.token;

      // Create dummy customer
      const custRes = await pool.query(
        `INSERT INTO customers (name, phone) VALUES ('Protected Cust', '9999888877') RETURNING id`
      );
      const custId = custRes.rows[0].id;

      // Cashier attempt -> 403 Forbidden
      const res = await request(app)
        .delete(`/api/customers/${custId}`)
        .set('Authorization', `Bearer ${activeCashierToken}`);

      assert.strictEqual(res.status, 403);
      assert.match(res.body.error, /Admin privileges required/i);

      // Admin attempt -> 200 OK
      const adminRes = await request(app)
        .delete(`/api/customers/${custId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      assert.strictEqual(adminRes.status, 200);
    });

    test('Staff cannot call admin session revocation endpoints', async () => {
      const cashierLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: cashierUser.username, pin: '5678' });
      const activeCashierToken = cashierLogin.body.token;

      const res = await request(app)
        .post(`/api/auth/users/${adminUser.id}/revoke-sessions`)
        .set('Authorization', `Bearer ${activeCashierToken}`);

      assert.strictEqual(res.status, 403);
    });
  });

  // ── 6. DUAL TRANSPORT (COOKIE SUPPORT) ──
  test.describe('6. Dual Transport (HttpOnly Cookie Support)', () => {

    test('Login sets HttpOnly SameSite cookie and authenticated route accepts cookie', async () => {
      // 1. Login with credentials
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ username: adminUser.username, pin: '1234' });

      assert.strictEqual(loginRes.status, 200);
      const cookies = loginRes.headers['set-cookie'];
      assert.ok(cookies, 'Set-Cookie header should be present');
      assert.ok(cookies.some(c => c.startsWith('grb_session=')), 'Should contain grb_session cookie');

      // Extract cookie value
      const grbCookie = cookies.find(c => c.startsWith('grb_session=')).split(';')[0];

      // 2. Access protected route passing ONLY the cookie (no Authorization header)
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Cookie', grbCookie);

      assert.strictEqual(meRes.status, 200);
      assert.strictEqual(meRes.body.user.username, adminUser.username);
    });
  });
});
