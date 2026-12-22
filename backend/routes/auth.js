const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const crypto   = require('crypto');
const pool     = require('../db');
const { writeAuditLog } = require('../middleware/auditLog');
const authMiddleware = require('../middleware/auth');
const adminOnly = require('../middleware/adminOnly');
const { isValidUUID } = require('../helpers/validationHelper');

const router = express.Router();

// Constant-time cost-12 dummy hash for timing attack mitigation
const DUMMY_HASH = '$2a$12$e8Y.jW3qWb1qC6UuH0yUReC6C1fXj2n7oR0Y2U3f4h5j6k7l8m9n0';

function signSessionToken(user, sessionId) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      sid: sessionId,
      v: user.token_version || 1,
      jti: crypto.randomUUID()
    },
    process.env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: process.env.JWT_EXPIRES_IN || '7d'
    }
  );
}

// Helper to set session cookie
function setSessionCookie(res, token) {
  res.cookie('grb_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
  });
}

// ── POST /api/auth/signup ──────────────────────────────────────────
router.post('/signup', async (req, res) => {
  try {
    const { name, username, pin } = req.body;

    if (!name || !username || !pin || typeof name !== 'string' || typeof username !== 'string' || typeof pin !== 'string') {
      return res.status(400).json({ error: 'Name, username and security PIN are required.' });
    }

    if (!name.trim() || name.trim().length > 100) {
      return res.status(400).json({ error: 'Name must be between 1 and 100 characters.' });
    }

    const cleanUsername = username.toLowerCase().trim();
    if (cleanUsername.length < 3 || cleanUsername.length > 50) {
      return res.status(400).json({ error: 'Username must be between 3 and 50 characters.' });
    }
    if (!/^[a-z0-9_.]+$/.test(cleanUsername)) {
      return res.status(400).json({ error: 'Username can only contain lowercase letters, numbers, underscores, and dots.' });
    }

    if (!/^\d{4,8}$/.test(pin)) {
      return res.status(400).json({ error: 'Security PIN must be between 4 and 8 digits.' });
    }

    // Check duplicate username
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [cleanUsername]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'An account with this username already exists.' });
    }

    // Hash security PIN as the password (cost 12)
    const hashed = await bcrypt.hash(pin, 12);

    // Check if any admin or owner exists in the database (bootstrap first user only)
    const adminCheck = await pool.query("SELECT COUNT(*) AS count FROM users WHERE role IN ('owner', 'admin') AND deleted_at IS NULL");
    const noAdminExists = parseInt(adminCheck.rows[0]?.count || '0', 10) === 0;
    // First registered user automatically becomes admin. Subsequent users are 'user' role by default.
    const assignedRole = noAdminExists ? 'admin' : 'user';

    const result = await pool.query(
      `INSERT INTO users (id, name, username, password, role, token_version, failed_login_attempts)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 1, 0) RETURNING id, name, username, role, token_version, created_at`,
      [name.trim(), cleanUsername, hashed, assignedRole]
    );

    const user = result.rows[0];

    // Create session
    const sessionId = crypto.randomUUID();
    const userAgent = (req.headers['user-agent'] || 'Unknown').substring(0, 500);
    const ipAddress = (req.ip || req.connection?.remoteAddress || 'Unknown').substring(0, 45);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await pool.query(
      `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sessionId, user.id, userAgent, ipAddress, expiresAt.toISOString()]
    );

    const token = signSessionToken(user, sessionId);

    setSessionCookie(res, token);

    // Audit: new account created
    writeAuditLog({
      action: 'USER_SIGNUP',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { username: user.username, role: user.role, session_id: sessionId }
    }, { user: { id: user.id, username: user.username }, ip: req.ip, headers: req.headers, socket: req.socket });

    res.status(201).json({
      token,
      sessionId,
      user: { id: user.id, name: user.name, username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('Signup error:', err.message);
    res.status(500).json({ error: 'Signup failed. Please try again.' });
  }
});

// ── POST /api/auth/login ───────────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { username, pin } = req.body;

    if (!username || !pin || typeof username !== 'string' || typeof pin !== 'string') {
      return res.status(400).json({ error: 'Username and security PIN are required.' });
    }

    const cleanUsername = username.toLowerCase().trim();
    if (!cleanUsername || cleanUsername.length > 50 || pin.length > 50) {
      return res.status(400).json({ error: 'Invalid username or PIN input length.' });
    }

    // Find user
    const result = await pool.query(
      'SELECT * FROM users WHERE username = $1',
      [cleanUsername]
    );

    // Timing attack mitigation: if user does not exist, run dummy compare
    if (!result.rows.length) {
      await bcrypt.compare(pin, DUMMY_HASH);
      writeAuditLog({
        action: 'LOGIN_FAILED',
        resourceType: 'user',
        metadata: { reason: 'user_not_found', attempted_username: cleanUsername }
      }, req);
      return res.status(401).json({ error: 'Invalid username or security PIN.' });
    }

    const user = result.rows[0];

    // Check if account has been deleted or deactivated
    if (user.deleted_at) {
      await bcrypt.compare(pin, DUMMY_HASH);
      writeAuditLog({
        action: 'LOGIN_FAILED',
        resourceType: 'user',
        metadata: { reason: 'user_deleted', attempted_username: cleanUsername }
      }, req);
      return res.status(401).json({ error: 'Invalid username or security PIN.' });
    }

    if (user.is_active === false) {
      writeAuditLog({
        action: 'LOGIN_DEACTIVATED_ATTEMPT',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { attempted_username: cleanUsername }
      }, req);
      return res.status(403).json({ error: 'Account is deactivated. Please contact the administrator.' });
    }

    // Check account lockout status
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const remainingSec = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 1000);
      const remainingMin = Math.ceil(remainingSec / 60);
      res.setHeader('Retry-After', remainingSec);
      return res.status(423).json({
        error: `Account temporarily locked due to excessive failed attempts. Please try again in ${remainingMin} minute${remainingMin > 1 ? 's' : ''}.`,
        lockedUntil: user.locked_until,
        remainingMinutes: remainingMin
      });
    }

    // Check PIN
    const match = await bcrypt.compare(pin, user.password);
    if (!match) {
      const newAttempts = (user.failed_login_attempts || 0) + 1;
      let lockedUntil = null;

      if (newAttempts >= 5) {
        // Lock account for 15 minutes
        lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await pool.query(
          'UPDATE users SET failed_login_attempts = $1, locked_until = $2 WHERE id = $3',
          [newAttempts, lockedUntil, user.id]
        );

        writeAuditLog({
          action: 'ACCOUNT_LOCKED',
          resourceType: 'user',
          resourceId: user.id,
          metadata: { reason: 'excessive_failed_attempts', attempts: newAttempts, locked_until: lockedUntil }
        }, req);

        res.setHeader('Retry-After', 900);
        return res.status(423).json({
          error: 'Account locked for 15 minutes due to 5 consecutive failed attempts.',
          lockedUntil,
          remainingMinutes: 15
        });
      } else {
        await pool.query(
          'UPDATE users SET failed_login_attempts = $1 WHERE id = $2',
          [newAttempts, user.id]
        );

        writeAuditLog({
          action: 'LOGIN_FAILED',
          resourceType: 'user',
          resourceId: user.id,
          metadata: { reason: 'wrong_pin', username: user.username, attempts: newAttempts }
        }, req);

        return res.status(401).json({
          error: 'Invalid username or security PIN.',
          attemptsRemaining: 5 - newAttempts
        });
      }
    }

    // Successful login: reset failed login attempts and clear lockout
    if (user.failed_login_attempts > 0 || user.locked_until) {
      await pool.query(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
        [user.id]
      );
    }

    // Create session in user_sessions (never auto-promote on login)
    const sessionId = crypto.randomUUID();
    const userAgent = (req.headers['user-agent'] || 'Unknown').substring(0, 500);
    const ipAddress = (req.ip || req.connection?.remoteAddress || 'Unknown').substring(0, 45);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const tokenVersion = user.token_version || 1;

    await pool.query(
      `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sessionId, user.id, userAgent, ipAddress, expiresAt.toISOString()]
    );

    const token = signSessionToken({ ...user, token_version: tokenVersion }, sessionId);

    setSessionCookie(res, token);

    // Audit: successful login
    writeAuditLog({
      action: 'LOGIN_SUCCESS',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { username: user.username, role: user.role, session_id: sessionId }
    }, { ...req, user: { id: user.id, username: user.username } });

    res.json({
      token,
      sessionId,
      user: { id: user.id, name: user.name, username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// ── GET /api/auth/me ───────────────────────────────────────────────
router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

// ── POST /api/auth/refresh — Rotate & extend valid session JWT ─────
router.post('/refresh', authMiddleware, async (req, res) => {
  try {
    const userRes = await pool.query(
      'SELECT id, name, username, role, token_version, is_active, deleted_at, locked_until FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!userRes.rows.length || userRes.rows[0].deleted_at || userRes.rows[0].is_active === false) {
      return res.status(401).json({ error: 'Account unavailable. Please login again.' });
    }
    const user = userRes.rows[0];
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return res.status(401).json({ error: 'Account is temporarily locked.' });
    }

    let sessionId = req.sessionId;
    const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    if (sessionId) {
      const sessUpdate = await pool.query(
        `UPDATE user_sessions
         SET last_active = NOW(), expires_at = $1
         WHERE id = $2 AND user_id = $3 AND is_revoked = FALSE AND expires_at > NOW()
         RETURNING id`,
        [newExpiresAt.toISOString(), sessionId, user.id]
      );
      if (!sessUpdate.rows.length) {
        return res.status(401).json({ error: 'Session has been revoked or expired. Please login again.' });
      }
    } else {
      sessionId = crypto.randomUUID();
      const userAgent = (req.headers['user-agent'] || 'Unknown').substring(0, 500);
      const ipAddress = (req.ip || req.connection?.remoteAddress || 'Unknown').substring(0, 45);
      await pool.query(
        `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [sessionId, user.id, userAgent, ipAddress, newExpiresAt.toISOString()]
      );
    }

    const freshToken = signSessionToken(user, sessionId);
    setSessionCookie(res, freshToken);

    writeAuditLog({
      action: 'TOKEN_REFRESHED',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { username: user.username, session_id: sessionId }
    }, req);

    res.json({
      token: freshToken,
      sessionId,
      expiresAt: newExpiresAt.toISOString(),
      user: { id: user.id, name: user.name, username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('Token refresh error:', err.message);
    res.status(500).json({ error: 'Failed to refresh session token.' });
  }
});

// ── POST /api/auth/logout ──────────────────────────────────────────
router.post('/logout', async (req, res) => {
  try {
    let token = null;
    const header = req.headers['authorization'];
    if (header && header.startsWith('Bearer ')) {
      token = header.split(' ')[1];
    } else if (req.headers.cookie) {
      const match = req.headers.cookie.match(/(?:^|;\s*)grb_session=([^;]*)/);
      if (match) token = decodeURIComponent(match[1]);
    }

    let user = null;
    if (token && process.env.JWT_SECRET) {
      try {
        user = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      } catch (e) {}
    }

    if (user) {
      if (user.sid) {
        await pool.query(
          'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE id = $1',
          [user.sid]
        );
      }
      writeAuditLog({
        action: 'LOGOUT',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { username: user.username, session_id: user.sid || null }
      }, { ...req, user });
    }

    res.clearCookie('grb_session', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax'
    });

    res.json({ message: 'Logged out successfully.' });
  } catch (err) {
    console.error('Logout error:', err.message);
    res.json({ message: 'Logged out successfully.' });
  }
});

// ── GET /api/auth/sessions — List Active Sessions for Current User ──
router.get('/sessions', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, user_agent, ip_address, created_at, last_active, expires_at
       FROM user_sessions
       WHERE user_id = $1 AND is_revoked = FALSE AND expires_at > NOW()
       ORDER BY last_active DESC`,
      [req.user.id]
    );

    const sessions = result.rows.map(s => ({
      ...s,
      is_current: s.id === req.sessionId
    }));

    res.json(sessions);
  } catch (err) {
    console.error('List sessions error:', err.message);
    res.status(500).json({ error: 'Failed to fetch active sessions.' });
  }
});

// ── DELETE /api/auth/sessions/:id — Revoke a Specific Session ───────
router.delete('/sessions/:id', authMiddleware, async (req, res) => {
  try {
    const sessionId = req.params.id;

    // Users can revoke their own sessions; admins can revoke any
    let checkQuery = 'SELECT id, user_id FROM user_sessions WHERE id = $1';
    let checkParams = [sessionId];
    if (req.user.role !== 'admin') {
      checkQuery += ' AND user_id = $2';
      checkParams.push(req.user.id);
    }

    const check = await pool.query(checkQuery, checkParams);
    if (!check.rows.length) {
      return res.status(404).json({ error: 'Session not found or permission denied.' });
    }

    await pool.query(
      'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE id = $1',
      [sessionId]
    );

    writeAuditLog({
      action: 'SESSION_REVOKED',
      resourceType: 'user_session',
      resourceId: sessionId,
      metadata: { revoked_by: req.user.username, target_user_id: check.rows[0].user_id }
    }, req);

    res.json({ message: 'Session revoked successfully.' });
  } catch (err) {
    console.error('Revoke session error:', err.message);
    res.status(500).json({ error: 'Failed to revoke session.' });
  }
});

// ── POST /api/auth/revoke-all — Revoke All Other Sessions for Current User
router.post('/revoke-all', authMiddleware, async (req, res) => {
  try {
    // Revoke all active sessions for this user except optionally current
    const keepCurrent = req.query.keep_current === 'true' && req.sessionId;

    if (keepCurrent) {
      await pool.query(
        'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND id != $2 AND is_revoked = FALSE',
        [req.user.id, req.sessionId]
      );
    } else {
      // Invalidate everything including token_version
      await pool.query(
        'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND is_revoked = FALSE',
        [req.user.id]
      );
      await pool.query(
        'UPDATE users SET token_version = token_version + 1 WHERE id = $1',
        [req.user.id]
      );
      res.clearCookie('grb_session', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax'
      });
    }

    writeAuditLog({
      action: 'ALL_SESSIONS_REVOKED',
      resourceType: 'user',
      resourceId: req.user.id,
      metadata: { username: req.user.username, keep_current: keepCurrent }
    }, req);

    res.json({ message: keepCurrent ? 'All other sessions have been revoked.' : 'All sessions revoked. Please login again.' });
  } catch (err) {
    console.error('Revoke all sessions error:', err.message);
    res.status(500).json({ error: 'Failed to revoke sessions.' });
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  ADMIN-ONLY USER MANAGEMENT ENDPOINTS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ── GET /api/auth/users — List all staff accounts (Admin Only) ───────
router.get('/users', authMiddleware, adminOnly, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, username, phone, role, profile_pic, failed_login_attempts, locked_until, token_version, created_at 
       FROM users 
       ORDER BY created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Fetch users error:', err.message);
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

// ── POST /api/auth/users — Create staff account (Admin Only) ────────
router.post('/users', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { name, username, pin, role = 'user', phone } = req.body;

    if (!name || !username || !pin || typeof name !== 'string' || typeof username !== 'string' || typeof pin !== 'string') {
      return res.status(400).json({ error: 'Name, username and security PIN are required.' });
    }

    const cleanUsername = username.toLowerCase().trim();
    if (cleanUsername.length < 3 || cleanUsername.length > 50) {
      return res.status(400).json({ error: 'Username must be between 3 and 50 characters.' });
    }
    if (!/^[a-z0-9_.]+$/.test(cleanUsername)) {
      return res.status(400).json({ error: 'Username can only contain lowercase letters, numbers, underscores, and dots.' });
    }

    if (!/^\d{4,8}$/.test(pin)) {
      return res.status(400).json({ error: 'Security PIN must be between 4 and 8 digits.' });
    }

    let userRole = 'user';
    if (role === 'owner') {
      if (req.user.role !== 'owner') {
        return res.status(403).json({ error: 'Only an owner can create another owner account.' });
      }
      userRole = 'owner';
    } else if (role === 'admin') {
      userRole = 'admin';
    }

    // Check duplicate username
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [cleanUsername]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'An account with this username already exists.' });
    }

    const hashed = await bcrypt.hash(pin, 12);

    const result = await pool.query(
      `INSERT INTO users (id, name, username, password, role, phone, token_version, failed_login_attempts)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 1, 0)
       RETURNING id, name, username, phone, role, created_at`,
      [name.trim(), cleanUsername, hashed, userRole, phone ? phone.trim() : null]
    );

    const newUser = result.rows[0];

    writeAuditLog({
      action: 'ADMIN_CREATED_USER',
      resourceType: 'user',
      resourceId: newUser.id,
      metadata: { username: newUser.username, role: newUser.role }
    }, req);

    res.status(201).json(newUser);
  } catch (err) {
    console.error('Create user error:', err.message);
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

// ── PUT /api/auth/users/:id/role — Change User Role (Admin Only) ─────
router.put('/users/:id/role', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { role } = req.body;
    const targetUserId = req.params.id;

    if (!isValidUUID(targetUserId)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!['owner', 'admin', 'user'].includes(role)) {
      return res.status(400).json({ error: 'Role must be "owner", "admin", or "user".' });
    }
    if (role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can assign the owner role.' });
    }

    const targetLookup = await pool.query('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [targetUserId]);
    if (!targetLookup.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (targetLookup.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can modify another owner account.' });
    }

    // Safety: prevent admin/owner self-demotion if they are the only privileged user
    if (req.user.id === targetUserId && role === 'user') {
      const adminCount = await pool.query("SELECT COUNT(*) AS count FROM users WHERE role IN ('owner', 'admin') AND deleted_at IS NULL");
      if (parseInt(adminCount.rows[0].count, 10) <= 1) {
        return res.status(400).json({ error: 'Cannot demote the last remaining administrator.' });
      }
    }

    const result = await pool.query(
      'UPDATE users SET role = $1, token_version = token_version + 1 WHERE id = $2 AND deleted_at IS NULL RETURNING id, name, username, role',
      [role, targetUserId]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // Revoke active sessions so role changes take immediate effect
    await pool.query(
      'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND is_revoked = FALSE',
      [targetUserId]
    );

    writeAuditLog({
      action: 'USER_ROLE_CHANGED',
      resourceType: 'user',
      resourceId: targetUserId,
      metadata: { new_role: role }
    }, req);

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update role error:', err.message);
    res.status(500).json({ error: 'Failed to update user role.' });
  }
});

// ── PUT /api/auth/users/:id/reset-pin — Reset Staff PIN (Admin Only) ─
router.put('/users/:id/reset-pin', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { newPin } = req.body;
    const targetUserId = req.params.id;

    if (!isValidUUID(targetUserId)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!newPin || typeof newPin !== 'string' || !/^\d{4,8}$/.test(newPin)) {
      return res.status(400).json({ error: 'New security PIN must be between 4 and 8 digits.' });
    }

    const targetCheck = await pool.query('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [targetUserId]);
    if (!targetCheck.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (targetCheck.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can reset another owner PIN.' });
    }

    const hashed = await bcrypt.hash(newPin, 12);
    
    // Invalidate all existing sessions for this user, clear failed attempts & lockout
    const result = await pool.query(
      `UPDATE users 
       SET password = $1, token_version = token_version + 1, failed_login_attempts = 0, locked_until = NULL 
       WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, username`,
      [hashed, targetUserId]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // Revoke all active sessions in user_sessions table
    await pool.query(
      'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND is_revoked = FALSE',
      [targetUserId]
    );

    writeAuditLog({
      action: 'ADMIN_RESET_PIN',
      resourceType: 'user',
      resourceId: targetUserId,
      metadata: { username: result.rows[0].username, sessions_revoked: true }
    }, req);

    res.json({ message: 'User security PIN reset successfully.' });
  } catch (err) {
    console.error('Reset PIN error:', err.message);
    res.status(500).json({ error: 'Failed to reset PIN.' });
  }
});

// ── POST /api/auth/users/:id/revoke-sessions — Admin Revoke User Sessions (Admin Only)
router.post('/users/:id/revoke-sessions', authMiddleware, adminOnly, async (req, res) => {
  try {
    const targetUserId = req.params.id;
    if (!isValidUUID(targetUserId)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }

    const userCheck = await pool.query('SELECT username, role FROM users WHERE id = $1 AND deleted_at IS NULL', [targetUserId]);
    if (!userCheck.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (userCheck.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can revoke another owner sessions.' });
    }

    // Revoke all active sessions and increment token_version
    await pool.query(
      'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND is_revoked = FALSE',
      [targetUserId]
    );
    await pool.query(
      'UPDATE users SET token_version = token_version + 1 WHERE id = $1',
      [targetUserId]
    );

    writeAuditLog({
      action: 'ADMIN_REVOKED_USER_SESSIONS',
      resourceType: 'user',
      resourceId: targetUserId,
      metadata: { username: userCheck.rows[0].username, revoked_by: req.user.username }
    }, req);

    res.json({ message: `All active sessions for user ${userCheck.rows[0].username} have been revoked.` });
  } catch (err) {
    console.error('Admin revoke sessions error:', err.message);
    res.status(500).json({ error: 'Failed to revoke user sessions.' });
  }
});

// ── DELETE /api/auth/users/:id — Soft-Delete Staff Account (Admin Only) ───
router.delete('/users/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const targetUserId = req.params.id;
    if (!isValidUUID(targetUserId)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }

    // Safety: prevent self-deletion
    if (req.user.id === targetUserId) {
      return res.status(400).json({ error: 'You cannot delete your own admin account.' });
    }

    const checkUser = await pool.query('SELECT username, role FROM users WHERE id = $1 AND deleted_at IS NULL', [targetUserId]);
    if (!checkUser.rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (checkUser.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can delete another owner account.' });
    }

    if (['owner', 'admin'].includes(checkUser.rows[0].role)) {
      const privCount = await pool.query(
        "SELECT COUNT(*) AS cnt FROM users WHERE role IN ('owner', 'admin') AND is_active = TRUE AND deleted_at IS NULL AND id != $1",
        [targetUserId]
      );
      if (parseInt(privCount.rows[0]?.cnt || '0', 10) === 0) {
        return res.status(403).json({ error: 'Cannot delete the last remaining administrator.' });
      }
    }

    // Revoke sessions and soft-delete to preserve audit log integrity
    await pool.query('UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1', [targetUserId]);
    await pool.query('UPDATE users SET deleted_at = NOW(), is_active = FALSE, token_version = token_version + 1 WHERE id = $1', [targetUserId]);

    writeAuditLog({
      action: 'ADMIN_DELETED_USER',
      resourceType: 'user',
      resourceId: targetUserId,
      metadata: { username: checkUser.rows[0].username, role: checkUser.rows[0].role }
    }, req);

    res.json({ message: 'User deleted successfully.' });
  } catch (err) {
    console.error('Delete user error:', err.message);
    res.status(500).json({ error: 'Failed to delete user.' });
  }
});

module.exports = router;