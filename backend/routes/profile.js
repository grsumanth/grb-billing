const express = require('express');
const bcrypt  = require('bcryptjs');
const crypto  = require('crypto');
const jwt     = require('jsonwebtoken');
const pool    = require('../db');
const auth    = require('../middleware/auth');
const { writeAuditLog } = require('../middleware/auditLog');

const router = express.Router();

// Helper to set session cookie
function setSessionCookie(res, token) {
  res.cookie('grb_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

// ── GET /api/profile ──────────────────────────────
router.get('/', auth, async (req, res) => {
  try {
    let result = await pool.query(
      'SELECT id, name, username, phone, role, profile_pic, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!result.rows.length && req.user.username) {
      result = await pool.query(
        'SELECT id, name, username, phone, role, profile_pic, created_at FROM users WHERE username = $1',
        [req.user.username.toLowerCase()]
      );
    }
    if (!result.rows.length) return res.status(404).json({ error: 'User not found.' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch profile.' });
  }
});

// ── PUT /api/profile ──────────────────────────────
router.put('/', auth, async (req, res) => {
  try {
    const { name, phone, profile_pic } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Name is required.' });
    }
    if (name.trim().length > 100) {
      return res.status(400).json({ error: 'Name cannot exceed 100 characters.' });
    }

    let cleanPhone = null;
    if (phone && typeof phone === 'string' && phone.trim()) {
      cleanPhone = phone.trim().replace(/[\s-]/g, '');
      if (!/^\+?[0-9]{10,15}$/.test(cleanPhone)) {
        return res.status(400).json({ error: 'Phone number must be between 10 and 15 digits.' });
      }
    }

    // Validate profile_pic: must be a valid http/https URL or absent/null
    let cleanProfilePic = null;
    if (profile_pic && typeof profile_pic === 'string' && profile_pic.trim()) {
      const pic = profile_pic.trim();
      if (pic.length > 500) {
        return res.status(400).json({ error: 'Profile picture URL cannot exceed 500 characters.' });
      }
      if (!/^https?:\/\/.+/.test(pic)) {
        return res.status(400).json({ error: 'Profile picture must be a valid http or https URL.' });
      }
      cleanProfilePic = pic;
    }

    let userId = req.user.id;
    const userCheck = await pool.query('SELECT id FROM users WHERE id = $1', [userId]);
    if (!userCheck.rows.length && req.user.username) {
      const byName = await pool.query('SELECT id FROM users WHERE username = $1', [req.user.username.toLowerCase()]);
      if (byName.rows.length) userId = byName.rows[0].id;
    }

    const result = await pool.query(
      `UPDATE users SET name=$1, phone=$2, profile_pic=$3 WHERE id=$4
       RETURNING id, name, username, phone, role, profile_pic`,
      [name.trim(), cleanPhone, cleanProfilePic, userId]
    );

    writeAuditLog({
      action: 'PROFILE_UPDATED',
      resourceType: 'user',
      resourceId: userId,
      metadata: { username: req.user.username }
    }, req);

    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// ── PUT /api/profile/password (PIN change) ────────
router.put('/password', auth, async (req, res) => {
  try {
    const currentPwd = req.body.currentPassword || req.body.currentPin;
    const newPwd = req.body.newPassword || req.body.newPin;

    if (!currentPwd || !newPwd || typeof currentPwd !== 'string' || typeof newPwd !== 'string') {
      return res.status(400).json({ error: 'Both current PIN and new PIN are required.' });
    }
    if (currentPwd.length > 50 || newPwd.length > 50) {
      return res.status(400).json({ error: 'PIN length exceeds maximum allowed characters.' });
    }
    if (!/^\d{4,8}$/.test(newPwd)) {
      return res.status(400).json({ error: 'New security PIN must be between 4 and 8 digits.' });
    }
    if (currentPwd === newPwd) {
      return res.status(400).json({ error: 'New security PIN cannot be the same as your current PIN.' });
    }

    let userRes = await pool.query('SELECT id, username, role, password, token_version FROM users WHERE id=$1', [req.user.id]);
    if (!userRes.rows.length && req.user.username) {
      userRes = await pool.query('SELECT id, username, role, password, token_version FROM users WHERE username=$1', [req.user.username.toLowerCase()]);
    }
    if (!userRes.rows.length) {
      return res.status(404).json({ error: 'User account not found. Please log in again.' });
    }

    const user = userRes.rows[0];

    const match = await bcrypt.compare(currentPwd, user.password);
    if (!match) return res.status(400).json({ error: 'Current PIN is incorrect.' });

    const hashed = await bcrypt.hash(newPwd, 12);
    const newTokenVersion = (user.token_version || 1) + 1;

    // Invalidate all existing sessions in user_sessions
    await pool.query(
      'UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW() WHERE user_id = $1 AND is_revoked = FALSE',
      [user.id]
    );

    // Update password and increment token_version
    await pool.query(
      'UPDATE users SET password=$1, token_version=$2, failed_login_attempts=0, locked_until=NULL WHERE id=$3',
      [hashed, newTokenVersion, user.id]
    );

    // Create a fresh session for the current client so they don't get abruptly locked out
    const newSessionId = crypto.randomUUID();
    const userAgent = (req.headers['user-agent'] || 'Unknown').substring(0, 500);
    const ipAddress = (req.ip || req.connection?.remoteAddress || 'Unknown').substring(0, 45);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await pool.query(
      `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [newSessionId, user.id, userAgent, ipAddress, expiresAt.toISOString()]
    );

    const freshToken = jwt.sign(
      { id: user.id, username: user.username, role: user.role, sid: newSessionId, v: newTokenVersion },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    setSessionCookie(res, freshToken);

    writeAuditLog({
      action: 'PIN_CHANGED',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { username: user.username, other_sessions_invalidated: true }
    }, req);

    res.json({
      message: 'Security PIN updated successfully. All other sessions have been invalidated.',
      token: freshToken,
      sessionId: newSessionId
    });
  } catch (err) {
    console.error('Update PIN error:', err.message);
    res.status(500).json({ error: 'Failed to update security PIN.' });
  }
});

module.exports = router;