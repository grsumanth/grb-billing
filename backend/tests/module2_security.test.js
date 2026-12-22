/**
 * GRB Billing — Module 2: Security & Authentication Hardening Test Suite
 * ────────────────────────────────────────────────────────────────────────
 * Covers every Module 2 verification area:
 *   1. Unauthorized access (unauthenticated REST, Admin, Owner, PDF routes)
 *   2. Invalid JWT tokens (tampered signature, wrong secret, alg:none, malformed)
 *   3. Expired & revoked sessions (expired JWT, expired DB session, logged-out token, PDF bypass blocked, refresh flow)
 *   4. Role-based restrictions (Owner > Admin > Staff 3-tier RBAC, no login auto-promote)
 *   5. Brute-force protection (5 failed attempts -> 423 lockout, input type sanitization)
 *   6. SQL injection attempts (parameterized query safety on search/login/IDs/dates)
 *   7. Duplicate payments (Idempotency-Key replay & 422 payload-conflict rejection)
 *   8. Unauthorized bill modifications (staff reducing amount_paid / overriding balance, cancelling bill, paid/cancelled bill payment lock)
 *   9. HTTP security headers (Helmet CSP) & CORS origin blocking
 *
 * Run: node --test tests/module2_security.test.js
 */

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_for_audit_32_characters_long_minimum!';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const app = require('../server');
const pool = require('../db');

let ownerUser;
let ownerToken;
let adminUser;
let adminToken;
let staffUser;
let staffToken;
let testBillId;
let testCustomerId;

test.describe('Module 2: Security & Authentication Hardening', () => {

  test.before(async () => {
    const suffix = Date.now();
    const ownerHash = await bcrypt.hash('1111', 10);
    const adminHash = await bcrypt.hash('2222', 10);
    const staffHash = await bcrypt.hash('3333', 10);

    const oRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role, is_active, token_version)
       VALUES (gen_random_uuid(), 'M2 Owner', $1, $2, 'owner', TRUE, 1)
       RETURNING id, name, username, role`,
      [`m2_owner_${suffix}`, ownerHash]
    );
    ownerUser = oRes.rows[0];

    const aRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role, is_active, token_version)
       VALUES (gen_random_uuid(), 'M2 Admin', $1, $2, 'admin', TRUE, 1)
       RETURNING id, name, username, role`,
      [`m2_admin_${suffix}`, adminHash]
    );
    adminUser = aRes.rows[0];

    const sRes = await pool.query(
      `INSERT INTO users (id, name, username, password, role, is_active, token_version)
       VALUES (gen_random_uuid(), 'M2 Staff', $1, $2, 'user', TRUE, 1)
       RETURNING id, name, username, role`,
      [`m2_staff_${suffix}`, staffHash]
    );
    staffUser = sRes.rows[0];

    const [oLogin, aLogin, sLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({ username: ownerUser.username, pin: '1111' }),
      request(app).post('/api/auth/login').send({ username: adminUser.username, pin: '2222' }),
      request(app).post('/api/auth/login').send({ username: staffUser.username, pin: '3333' })
    ]);
    ownerToken = oLogin.body.token;
    adminToken = aLogin.body.token;
    staffToken = sLogin.body.token;

    const cRes = await pool.query(
      `INSERT INTO customers (id, name, phone) VALUES (gen_random_uuid(), 'M2 Customer', $1) RETURNING id`,
      [`+9199${String(suffix).slice(-8)}`]
    );
    testCustomerId = cRes.rows[0].id;

    const bRes = await request(app)
      .post('/api/bills')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        customer_name: 'M2 Customer',
        customer_id: testCustomerId,
        gst_percent: 0,
        amount_paid: 100,
        items: [{ product_name: 'Deepam Oil', price: 500, quantity: 1, type: 'liter' }]
      });
    testBillId = bRes.body.id;
  });

  test.after(async () => {
    try {
      if (testBillId) {
        await pool.query('DELETE FROM download_tickets WHERE bill_id = $1', [testBillId]);
        await pool.query('DELETE FROM balance_history WHERE bill_id = $1', [testBillId]);
        await pool.query('DELETE FROM bill_items WHERE bill_id = $1', [testBillId]);
        await pool.query('DELETE FROM bills WHERE id = $1', [testBillId]);
      }
      if (testCustomerId) await pool.query('DELETE FROM customers WHERE id = $1', [testCustomerId]);
      for (const u of [ownerUser, adminUser, staffUser]) {
        if (u) {
          await pool.query('DELETE FROM user_sessions WHERE user_id = $1', [u.id]);
          await pool.query('DELETE FROM users WHERE id = $1', [u.id]);
        }
      }
    } finally {
      await pool.end();
    }
  });

  // ── 1. UNAUTHORIZED ACCESS ─────────────────────────────────────
  test.describe('1. Unauthorized Access', () => {
    test('Rejects unauthenticated requests across core, admin, owner, and PDF endpoints', async () => {
      const endpoints = [
        ['get', '/api/bills'],
        ['post', '/api/bills'],
        ['get', '/api/customers'],
        ['get', '/api/products'],
        ['get', '/api/reports/summary'],
        ['get', '/api/v1/admin/users'],
        ['get', '/api/v1/admin/owner/security-overview'],
        ['get', `/api/bills/${testBillId}/pdf`]
      ];
      for (const [method, url] of endpoints) {
        const res = await request(app)[method](url);
        assert.strictEqual(res.status, 401, `Expected 401 on ${method.toUpperCase()} ${url}, got ${res.status}`);
      }
    });
  });

  // ── 2. INVALID JWT TOKENS ──────────────────────────────────────
  test.describe('2. Invalid JWT Tokens', () => {
    test('Rejects malformed token, tampered signature, wrong secret, and alg:none unsigned token', async () => {
      const wrongSecretToken = jwt.sign(
        { id: adminUser.id, username: adminUser.username, role: 'admin' },
        'attacker_secret_not_matching_server',
        { algorithm: 'HS256' }
      );
      const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const algNonePayload = Buffer.from(JSON.stringify({ id: adminUser.id, username: adminUser.username, role: 'admin' })).toString('base64url');
      const algNoneToken = `${algNoneHeader}.${algNonePayload}.`;

      for (const badToken of ['not.a.jwt', adminToken.slice(0, -4) + 'XXXX', wrongSecretToken, algNoneToken]) {
        const res = await request(app)
          .get('/api/bills')
          .set('Authorization', `Bearer ${badToken}`);
        assert.strictEqual(res.status, 401);
      }
    });
  });

  // ── 3. EXPIRED & REVOKED SESSIONS + REFRESH ────────────────────
  test.describe('3. Expired & Revoked Sessions', () => {
    test('Rejects expired JWT tokens', async () => {
      const expired = jwt.sign(
        { id: staffUser.id, username: staffUser.username, role: 'user' },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '-10s' }
      );
      const res = await request(app).get('/api/bills').set('Authorization', `Bearer ${expired}`);
      assert.strictEqual(res.status, 401);
      assert.match(res.body.error, /expired/i);
    });

    test('Rejects session whose DB expires_at is in the past', async () => {
      const login = await request(app).post('/api/auth/login').send({ username: staffUser.username, pin: '3333' });
      assert.strictEqual(login.status, 200);
      await pool.query("UPDATE user_sessions SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [login.body.sessionId]);

      const check = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
      assert.strictEqual(check.status, 401);
      assert.match(check.body.error, /revoked or expired/i);
    });

    test('Revoked/logged-out JWT cannot download bill PDFs (closes PDF auth bypass)', async () => {
      const login = await request(app).post('/api/auth/login').send({ username: staffUser.username, pin: '3333' });
      const tok = login.body.token;
      await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${tok}`).expect(200);

      const pdfRes = await request(app).get(`/api/bills/${testBillId}/pdf`).set('Authorization', `Bearer ${tok}`);
      assert.strictEqual(pdfRes.status, 401);
    });

    test('POST /api/auth/refresh issues fresh JWT with new jti and rejects revoked session', async () => {
      const login = await request(app).post('/api/auth/login').send({ username: staffUser.username, pin: '3333' });
      const refreshRes = await request(app)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${login.body.token}`);

      assert.strictEqual(refreshRes.status, 200);
      assert.ok(refreshRes.body.token);
      assert.notStrictEqual(refreshRes.body.token, login.body.token);

      await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${refreshRes.body.token}`).expect(200);
      const postLogoutRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${refreshRes.body.token}`);
      assert.strictEqual(postLogoutRefresh.status, 401);
    });
  });

  // ── 4. ROLE-BASED RESTRICTIONS (OWNER > ADMIN > STAFF) ─────────
  test.describe('4. Role-Based Restrictions (Owner > Admin > Staff)', () => {
    test('Staff cannot access admin or owner endpoints (403 Forbidden)', async () => {
      const restrictedForStaff = [
        ['get', '/api/v1/admin/users'],
        ['post', '/api/v1/admin/users'],
        ['get', '/api/v1/admin/audit-logs'],
        ['get', '/api/v1/admin/owner/security-overview'],
        ['get', '/api/reports/backup-export'],
        ['get', '/api/reports/audit-logs'],
        ['delete', `/api/customers/${testCustomerId}`],
        ['delete', `/api/bills/${testBillId}`]
      ];
      for (const [method, url] of restrictedForStaff) {
        const res = await request(app)[method](url).set('Authorization', `Bearer ${staffToken}`);
        assert.strictEqual(res.status, 403, `Expected 403 for staff on ${method.toUpperCase()} ${url}, got ${res.status}`);
      }
    });

    test('Admin cannot access owner-only endpoint or modify/demote/delete Owner accounts', async () => {
      // Owner-only telemetry
      const adminOverview = await request(app)
        .get('/api/v1/admin/owner/security-overview')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.strictEqual(adminOverview.status, 403);

      const ownerOverview = await request(app)
        .get('/api/v1/admin/owner/security-overview')
        .set('Authorization', `Bearer ${ownerToken}`);
      assert.strictEqual(ownerOverview.status, 200);
      assert.ok(ownerOverview.body.roles);

      // Admin cannot promote someone to owner
      const promoteRes = await request(app)
        .patch(`/api/v1/admin/users/${staffUser.id}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'owner' });
      assert.strictEqual(promoteRes.status, 403);

      // Admin cannot deactivate or delete owner
      const deactivateOwner = await request(app)
        .patch(`/api/v1/admin/users/${ownerUser.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ is_active: false });
      assert.strictEqual(deactivateOwner.status, 403);

      const deleteOwner = await request(app)
        .delete(`/api/v1/admin/users/${ownerUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.strictEqual(deleteOwner.status, 403);
    });

    test('Login never auto-promotes non-admin user (even if username is grs/admin)', async () => {
      const hash = await bcrypt.hash('4444', 10);
      const uRes = await pool.query(
        `INSERT INTO users (id, name, username, password, role, is_active)
         VALUES (gen_random_uuid(), 'Regular GRS', $1, $2, 'user', TRUE) RETURNING id, username`,
        [`grs_staff_${Date.now()}`, hash]
      );
      const created = uRes.rows[0];
      const loginRes = await request(app).post('/api/auth/login').send({ username: created.username, pin: '4444' });
      assert.strictEqual(loginRes.status, 200);
      assert.strictEqual(loginRes.body.user.role, 'user');
      await pool.query('DELETE FROM user_sessions WHERE user_id = $1', [created.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [created.id]);
    });
  });

  // ── 5. BRUTE-FORCE PROTECTION & INPUT SANITIZATION ─────────────
  test.describe('5. Brute-Force Protection & Login Validation', () => {
    test('Rejects non-string JSON object payloads on login without crashing (400)', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: { $ne: '' }, pin: ['1234'] });
      assert.strictEqual(res.status, 400);
    });

    test('Locks account for 15 minutes after 5 failed attempts (HTTP 423)', async () => {
      const hash = await bcrypt.hash('7777', 10);
      const uname = `bf_target_${Date.now()}`;
      const u = await pool.query(
        `INSERT INTO users (id, name, username, password, role) VALUES (gen_random_uuid(), 'BF Target', $1, $2, 'user') RETURNING id`,
        [uname, hash]
      );

      for (let i = 0; i < 4; i++) {
        const failRes = await request(app).post('/api/auth/login').send({ username: uname, pin: '0000' });
        assert.strictEqual(failRes.status, 401);
      }
      const lockRes = await request(app).post('/api/auth/login').send({ username: uname, pin: '0000' });
      assert.strictEqual(lockRes.status, 423);
      assert.strictEqual(lockRes.headers['retry-after'], '900');

      // Even correct PIN is rejected while locked
      const blockedRes = await request(app).post('/api/auth/login').send({ username: uname, pin: '7777' });
      assert.strictEqual(blockedRes.status, 423);

      await pool.query('DELETE FROM users WHERE id = $1', [u.rows[0].id]);
    });
  });

  // ── 6. SQL INJECTION ATTEMPTS ───────────────────────────────────
  test.describe('6. SQL Injection Prevention', () => {
    test('SQL injection payloads in login, search filters, IDs, and date params cannot execute SQL or cause 500s', async () => {
      // Login SQLi
      const sqliLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: "' OR '1'='1' --", pin: '1234' });
      assert.strictEqual(sqliLogin.status, 401);

      // Search SQLi on customers, products, bills
      const sqliPayload = "'; DROP TABLE users; --";
      for (const ep of ['/api/customers?search=', '/api/products?search=', '/api/bills?customer=']) {
        const res = await request(app)
          .get(ep + encodeURIComponent(sqliPayload))
          .set('Authorization', `Bearer ${staffToken}`);
        assert.strictEqual(res.status, 200);
      }

      // Invalid UUID / date injection returns 400 (never 500 SQL syntax leak)
      const badUuid = await request(app)
        .get(`/api/customers/${encodeURIComponent("1' OR '1'='1")}`)
        .set('Authorization', `Bearer ${staffToken}`);
      assert.strictEqual(badUuid.status, 400);

      const badDate = await request(app)
        .get(`/api/bills?start_date=${encodeURIComponent("2026-01-01'; SELECT 1;--")}`)
        .set('Authorization', `Bearer ${staffToken}`);
      assert.strictEqual(badDate.status, 400);

      // Verify users table still intact
      const intact = await pool.query('SELECT COUNT(*) AS cnt FROM users');
      assert.ok(parseInt(intact.rows[0].cnt, 10) >= 3);
    });
  });

  // ── 7. DUPLICATE PAYMENTS (IDEMPOTENCY) ────────────────────────
  test.describe('7. Duplicate Payment Prevention', () => {
    test('Replaying PUT /api/bills/:id/balance with same Idempotency-Key does not double-charge', async () => {
      const idemKey = `pay-idem-${Date.now()}`;
      const payPayload = { payment_amount: 150, note: 'UPI partial' };

      const first = await request(app)
        .put(`/api/bills/${testBillId}/balance`)
        .set('Authorization', `Bearer ${staffToken}`)
        .set('Idempotency-Key', idemKey)
        .send(payPayload);
      assert.strictEqual(first.status, 200);
      assert.strictEqual(parseFloat(first.body.amount_paid), 250);
      assert.strictEqual(parseFloat(first.body.balance_amount), 250);

      // Exact replay -> replayed response, NOT ₹400 paid
      const replay = await request(app)
        .put(`/api/bills/${testBillId}/balance`)
        .set('Authorization', `Bearer ${staffToken}`)
        .set('Idempotency-Key', idemKey)
        .send(payPayload);
      assert.strictEqual(replay.status, 200);
      assert.strictEqual(replay.headers['idempotent-replayed'], 'true');
      assert.strictEqual(parseFloat(replay.body.amount_paid), 250);

      // Same key with DIFFERENT payload -> 422 conflict
      const conflict = await request(app)
        .put(`/api/bills/${testBillId}/balance`)
        .set('Authorization', `Bearer ${staffToken}`)
        .set('Idempotency-Key', idemKey)
        .send({ payment_amount: 200, note: 'Tampered replay' });
      assert.strictEqual(conflict.status, 422);
    });
  });

  // ── 8. UNAUTHORIZED BILL MODIFICATIONS ─────────────────────────
  test.describe('8. Unauthorized Bill Modifications', () => {
    test('Rejects client-tampered balance_amount=0 on bill creation (server authoritative)', async () => {
      const res = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          customer_name: 'Tamper Check',
          gst_percent: 0,
          amount_paid: 0,
          balance_amount: 0, // tampered!
          items: [{ product_name: 'Camphor', price: 300, quantity: 1, type: 'pack' }]
        });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(parseFloat(res.body.balance_amount), 300);
      assert.strictEqual(res.body.payment_status, 'unpaid');

      await pool.query('DELETE FROM bill_items WHERE bill_id = $1', [res.body.id]);
      await pool.query('DELETE FROM bills WHERE id = $1', [res.body.id]);
    });

    test('Staff cannot reduce amount_paid or override old bill balance_amount (403 Forbidden)', async () => {
      const tamperRes = await request(app)
        .put(`/api/bills/${testBillId}/balance`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ amount_paid: 0, balance_amount: 0 });

      assert.strictEqual(tamperRes.status, 403);
      assert.match(tamperRes.body.error, /administrators or owners/i);

      // Verify DB balance unchanged (still 250 paid / 250 balance)
      const dbCheck = await pool.query('SELECT amount_paid, balance_amount FROM bills WHERE id = $1', [testBillId]);
      assert.strictEqual(parseFloat(dbCheck.rows[0].amount_paid), 250);
      assert.strictEqual(parseFloat(dbCheck.rows[0].balance_amount), 250);
    });

    test('Rejects negative payment amounts and direct PUT/PATCH to bill record', async () => {
      const negRes = await request(app)
        .put(`/api/bills/${testBillId}/balance`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ payment_amount: -100 });
      assert.strictEqual(negRes.status, 400);

      const editRes = await request(app)
        .put(`/api/bills/${testBillId}`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ total: 1 });
      assert.strictEqual(editRes.status, 404);
    });
  });

  // ── 9. SECURITY HEADERS & CORS ─────────────────────────────────
  test.describe('9. Helmet CSP & CORS Enforcement', () => {
    test('Includes Content-Security-Policy & security headers and blocks untrusted CORS origin', async () => {
      const res = await request(app).get('/api/health');
      const csp = res.headers['content-security-policy'];
      assert.ok(csp, 'CSP header must be active');
      assert.ok(csp.includes("script-src-attr 'unsafe-inline'"), 'CSP must permit inline event attributes for UI compatibility');
      assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');

      const corsRes = await request(app)
        .get('/api/health')
        .set('Origin', 'https://evil-attacker.example');
      assert.strictEqual(corsRes.status, 403);
    });
  });
});
