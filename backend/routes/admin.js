/**
 * GRB Billing — Admin Management API
 * Module 7: Owner / Admin Dashboard Backend
 *
 * All routes require: auth middleware + adminOnly middleware (mounted in server.js)
 *
 * Endpoints:
 *   GET    /api/v1/admin/users                   — List all staff users
 *   POST   /api/v1/admin/users                   — Create staff user
 *   GET    /api/v1/admin/users/:id               — Get single user (safe fields only)
 *   PATCH  /api/v1/admin/users/:id/role          — Change user role
 *   PATCH  /api/v1/admin/users/:id/status        — Activate / deactivate user
 *   PATCH  /api/v1/admin/users/:id/reset-pin     — Admin-force PIN reset
 *   DELETE /api/v1/admin/users/:id               — Soft-delete user
 *   GET    /api/v1/admin/users/:id/sessions      — List user sessions
 *   DELETE /api/v1/admin/users/:id/sessions      — Revoke all sessions for user
 *   DELETE /api/v1/admin/sessions/:sessionId     — Revoke single session
 *   GET    /api/v1/admin/audit-logs              — Paginated audit log
 *   GET    /api/v1/admin/system-stats            — System + DB health stats
 *   GET    /api/v1/admin/outstanding-balances    — Top customers with open balances
 *   GET    /api/v1/admin/staff-sessions          — All active sessions (all users)
 */

'use strict';

const express   = require('express');
const bcrypt    = require('bcryptjs');
const pool      = require('../db');
const { writeAuditLog } = require('../middleware/auditLog');
const { isValidUUID }   = require('../helpers/validationHelper');
const ownerOnly         = require('../middleware/ownerOnly');

const router = express.Router();

// ── SAFE USER FIELDS — never expose password/PIN hash ──────────────────────
function safeUser(row) {
  return {
    id:                    row.id,
    name:                  row.name,
    username:              row.username,
    email:                 row.email || null,
    role:                  row.role,
    phone:                 row.phone || null,
    verified:              row.verified || false,
    failed_login_attempts: row.failed_login_attempts || 0,
    locked_until:          row.locked_until || null,
    is_active:             row.is_active !== false,   // default true if column missing
    created_at:            row.created_at
  };
}

// ── GET /users — Paginated user list ───────────────────────────────────────
router.get('/users', async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const offset = (page - 1) * limit;
    const search = (req.query.search || '').trim();
    const role   = req.query.role;

    let whereClause = 'WHERE deleted_at IS NULL';
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (name ILIKE $${params.length} OR username ILIKE $${params.length})`;
    }
    if (role && ['owner', 'admin', 'user'].includes(role)) {
      params.push(role);
      whereClause += ` AND role = $${params.length}`;
    }

    // Count query
    const countRes = await pool.query(
      `SELECT COUNT(*) AS total FROM users ${whereClause}`,
      params
    );
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    // Data query — NEVER select password column
    params.push(limit, offset);
    const dataRes = await pool.query(
      `SELECT id, name, username, email, role, phone, verified,
              failed_login_attempts, locked_until, is_active, created_at
       FROM users
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      data:  dataRes.rows.map(safeUser),
      meta:  { total, page, limit, pages: Math.ceil(total / limit) },
      requestId: req.id
    });
  } catch (err) {
    console.error('[admin/users] GET error:', err.message);
    res.status(500).json({ error: 'Failed to fetch users.', requestId: req.id });
  }
});

// ── POST /users — Create staff user ────────────────────────────────────────
router.post('/users', async (req, res) => {
  try {
    const { name, username, pin, role, phone } = req.body;

    if (!name || !username || !pin || typeof name !== 'string' || typeof username !== 'string' || typeof pin !== 'string') {
      return res.status(400).json({ error: 'Name, username, and PIN are required.', requestId: req.id });
    }
    if (!/^\d{4,8}$/.test(pin)) {
      return res.status(400).json({ error: 'PIN must be 4–8 digits.', requestId: req.id });
    }

    const cleanUsername = username.toLowerCase().trim();
    if (!/^[a-z0-9_.]+$/.test(cleanUsername) || cleanUsername.length < 3 || cleanUsername.length > 50) {
      return res.status(400).json({ error: 'Username must be 3–50 chars: letters, numbers, underscores, dots.', requestId: req.id });
    }

    let assignedRole = 'user';
    if (role === 'owner') {
      if (req.user.role !== 'owner') {
        return res.status(403).json({ error: 'Only the Owner can create an owner account.', requestId: req.id });
      }
      assignedRole = 'owner';
    } else if (role === 'admin') {
      assignedRole = 'admin';
    }

    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [cleanUsername]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'Username already exists.', requestId: req.id });
    }

    const hashed = await bcrypt.hash(pin, 12);
    const result = await pool.query(
      `INSERT INTO users (id, name, username, password, role, phone, token_version, failed_login_attempts)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 1, 0)
       RETURNING id, name, username, role, phone, created_at`,
      [name.trim(), cleanUsername, hashed, assignedRole, phone?.trim() || null]
    );

    const newUser = result.rows[0];

    writeAuditLog({
      action: 'ADMIN_USER_CREATED',
      resourceType: 'user',
      resourceId: newUser.id,
      metadata: { target_username: newUser.username, role: newUser.role, created_by: req.user?.username }
    }, req);

    res.status(201).json({ data: safeUser(newUser), requestId: req.id });
  } catch (err) {
    console.error('[admin/users] POST error:', err.message);
    res.status(500).json({ error: 'Failed to create user.', requestId: req.id });
  }
});

// ── GET /users/:id — Get single user ───────────────────────────────────────
router.get('/users/:id', async (req, res) => {
  const { id } = req.params;
  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });

  try {
    const result = await pool.query(
      `SELECT id, name, username, email, role, phone, verified,
              failed_login_attempts, locked_until, is_active, created_at
       FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });
    res.json({ data: safeUser(result.rows[0]), requestId: req.id });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch user.', requestId: req.id });
  }
});

// ── PATCH / PUT /users/:id/role — Change user role ─────────────────────────
async function handleRoleUpdate(req, res) {
  const { id } = req.params;
  const { role } = req.body;

  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });
  if (!['owner', 'admin', 'user'].includes(role)) return res.status(400).json({ error: 'Role must be owner, admin, or user.', requestId: req.id });
  if (role === 'owner' && req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Only the Owner can assign the owner role.', requestId: req.id });
  }

  // Self-demotion protection
  if (id === req.user.id && role !== req.user.role && role === 'user') {
    return res.status(403).json({ error: 'You cannot demote your own account.', requestId: req.id });
  }

  try {
    const targetRes = await pool.query('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!targetRes.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });
    if (targetRes.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can modify an owner account.', requestId: req.id });
    }

    // Last-admin protection: if demoting an admin/owner, ensure at least 1 other active admin/owner exists
    if (role === 'user') {
      const adminCount = await pool.query(
        "SELECT COUNT(*) AS cnt FROM users WHERE role IN ('owner', 'admin') AND deleted_at IS NULL AND is_active = TRUE AND id != $1", [id]
      );
      if (parseInt(adminCount.rows[0]?.cnt || '0', 10) === 0) {
        return res.status(403).json({ error: 'Cannot demote the last remaining administrator.', requestId: req.id });
      }
    }

    // Bump token_version to invalidate all existing sessions
    const result = await pool.query(
      `UPDATE users SET role = $1, token_version = token_version + 1
       WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, name, username, role, token_version`,
      [role, id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });

    // Revoke all active sessions for the target user (role change requires fresh login)
    await pool.query(
      `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
       WHERE user_id = $1 AND is_revoked = FALSE`,
      [id]
    );

    writeAuditLog({
      action: 'ADMIN_ROLE_CHANGED',
      resourceType: 'user',
      resourceId: id,
      metadata: { new_role: role, target_username: result.rows[0].username, changed_by: req.user?.username }
    }, req);

    res.json({ data: safeUser(result.rows[0]), requestId: req.id });
  } catch (err) {
    console.error('[admin/users/:id/role] error:', err.message);
    res.status(500).json({ error: 'Failed to update role.', requestId: req.id });
  }
}
router.patch('/users/:id/role', handleRoleUpdate);
router.put('/users/:id/role', handleRoleUpdate);

// ── PATCH / PUT /users/:id/status — Activate / Deactivate ──────────────────
async function handleStatusUpdate(req, res) {
  const { id } = req.params;
  const { is_active } = req.body;

  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });
  if (typeof is_active !== 'boolean') return res.status(400).json({ error: 'is_active must be boolean.', requestId: req.id });

  // Cannot deactivate self
  if (id === req.user.id && !is_active) {
    return res.status(403).json({ error: 'You cannot deactivate your own account.', requestId: req.id });
  }

  try {
    const userCheck = await pool.query('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!userCheck.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });
    if (userCheck.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can change status of an owner account.', requestId: req.id });
    }

    // Last-admin deactivation protection
    if (!is_active && ['owner', 'admin'].includes(userCheck.rows[0].role)) {
      const adminCount = await pool.query(
        "SELECT COUNT(*) AS cnt FROM users WHERE role IN ('owner', 'admin') AND is_active = TRUE AND deleted_at IS NULL AND id != $1", [id]
      );
      if (parseInt(adminCount.rows[0]?.cnt || '0', 10) === 0) {
        return res.status(403).json({ error: 'Cannot deactivate the last active administrator account.', requestId: req.id });
      }
    }

    const result = await pool.query(
      `UPDATE users SET is_active = $1, token_version = token_version + 1
       WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, name, username, role, is_active`,
      [is_active, id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });

    if (!is_active) {
      // Revoke all active sessions
      await pool.query(
        `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
         WHERE user_id = $1 AND is_revoked = FALSE`,
        [id]
      );
    }

    writeAuditLog({
      action: is_active ? 'ADMIN_USER_ACTIVATED' : 'ADMIN_USER_DEACTIVATED',
      resourceType: 'user',
      resourceId: id,
      metadata: { target_username: result.rows[0].username, changed_by: req.user?.username }
    }, req);

    return res.json({ data: safeUser(result.rows[0]), requestId: req.id });
  } catch (err) {
    console.error('[admin/users/:id/status] error:', err.message);
    res.status(500).json({ error: 'Failed to update user status.', requestId: req.id });
  }
}
router.patch('/users/:id/status', handleStatusUpdate);
router.put('/users/:id/status', handleStatusUpdate);

// ── PATCH / PUT /users/:id/reset-pin — Admin force-reset a user's PIN ──────
async function handlePinReset(req, res) {
  const { id } = req.params;
  const newPinValue = req.body.new_pin || req.body.newPin;

  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });
  if (!newPinValue || !/^\d{4,8}$/.test(newPinValue)) {
    return res.status(400).json({ error: 'new_pin must be 4–8 digits.', requestId: req.id });
  }

  // Admin cannot reset their own PIN via this endpoint (use profile/change-pin)
  if (id === req.user.id) {
    return res.status(403).json({ error: 'Use the Profile page to change your own PIN.', requestId: req.id });
  }

  try {
    const targetCheck = await pool.query('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!targetCheck.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });
    if (targetCheck.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can reset an owner PIN.', requestId: req.id });
    }

    const hashed = await bcrypt.hash(newPinValue, 12);
    const result = await pool.query(
      `UPDATE users
       SET password = $1, token_version = token_version + 1,
           failed_login_attempts = 0, locked_until = NULL
       WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, username, token_version`,
      [hashed, id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });

    // Revoke all active sessions (user must log in with new PIN)
    await pool.query(
      `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
       WHERE user_id = $1 AND is_revoked = FALSE`,
      [id]
    );

    writeAuditLog({
      action: 'ADMIN_PIN_RESET',
      resourceType: 'user',
      resourceId: id,
      metadata: { target_username: result.rows[0].username, reset_by: req.user?.username }
      // NEVER log the new PIN value
    }, req);

    res.json({ message: 'PIN reset successfully. User must login with the new PIN.', requestId: req.id });
  } catch (err) {
    console.error('[admin/users/:id/reset-pin] error:', err.message);
    res.status(500).json({ error: 'Failed to reset PIN.', requestId: req.id });
  }
}
router.patch('/users/:id/reset-pin', handlePinReset);
router.put('/users/:id/reset-pin', handlePinReset);

// ── DELETE /users/:id — Soft-delete user ──────────────────────────────────
router.delete('/users/:id', async (req, res) => {
  const { id } = req.params;
  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });

  // Cannot delete self
  if (id === req.user.id) {
    return res.status(403).json({ error: 'You cannot delete your own account.', requestId: req.id });
  }

  try {
    // Last-admin protection
    const targetRes = await pool.query(
      'SELECT role, username FROM users WHERE id = $1 AND deleted_at IS NULL', [id]
    );
    if (!targetRes.rows.length) return res.status(404).json({ error: 'User not found.', requestId: req.id });
    if (targetRes.rows[0].role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can delete an owner account.', requestId: req.id });
    }

    if (['owner', 'admin'].includes(targetRes.rows[0].role)) {
      const adminCount = await pool.query(
        "SELECT COUNT(*) AS cnt FROM users WHERE role IN ('owner', 'admin') AND deleted_at IS NULL AND id != $1", [id]
      );
      if (parseInt(adminCount.rows[0]?.cnt || '0', 10) === 0) {
        return res.status(403).json({ error: 'Cannot delete the last admin account.', requestId: req.id });
      }
    }

    // Soft delete + revoke all sessions
    await pool.query(
      `UPDATE users SET deleted_at = NOW(), token_version = token_version + 1 WHERE id = $1`,
      [id]
    );
    await pool.query(
      `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
       WHERE user_id = $1 AND is_revoked = FALSE`,
      [id]
    );

    writeAuditLog({
      action: 'ADMIN_USER_DELETED',
      resourceType: 'user',
      resourceId: id,
      metadata: { target_username: targetRes.rows[0].username, deleted_by: req.user?.username }
    }, req);

    res.json({ message: 'User account deactivated successfully.', requestId: req.id });
  } catch (err) {
    console.error('[admin/users/:id] DELETE error:', err.message);
    res.status(500).json({ error: 'Failed to delete user.', requestId: req.id });
  }
});

// ── GET /users/:id/sessions — List sessions for a user ────────────────────
router.get('/users/:id/sessions', async (req, res) => {
  const { id } = req.params;
  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });

  try {
    const result = await pool.query(
      `SELECT id, user_agent, device_info, ip_address, is_revoked,
              created_at, last_active, expires_at, revoked_at
       FROM user_sessions
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id]
    );
    res.json({ data: result.rows, requestId: req.id });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch sessions.', requestId: req.id });
  }
});

// ── DELETE /users/:id/sessions — Revoke ALL sessions for a user ──────────
router.delete('/users/:id/sessions', async (req, res) => {
  const { id } = req.params;
  if (!isValidUUID(id)) return res.status(400).json({ error: 'Invalid user ID.', requestId: req.id });

  try {
    const userRes = await pool.query('SELECT username, role FROM users WHERE id = $1', [id]);
    if (userRes.rows[0]?.role === 'owner' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can revoke an owner sessions.', requestId: req.id });
    }

    const result = await pool.query(
      `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
       WHERE user_id = $1 AND is_revoked = FALSE
       RETURNING id`,
      [id]
    );

    writeAuditLog({
      action: 'ADMIN_SESSIONS_REVOKED',
      resourceType: 'user',
      resourceId: id,
      metadata: {
        target_username: userRes.rows[0]?.username,
        sessions_revoked: result.rowCount,
        revoked_by: req.user?.username
      }
    }, req);

    res.json({
      message: `${result.rowCount} session(s) revoked.`,
      sessions_revoked: result.rowCount,
      requestId: req.id
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to revoke sessions.', requestId: req.id });
  }
});

// ── DELETE /sessions/:sessionId — Revoke a single session ─────────────────
router.delete('/sessions/:sessionId', async (req, res) => {
  const { sessionId } = req.params;
  if (!isValidUUID(sessionId)) return res.status(400).json({ error: 'Invalid session ID.', requestId: req.id });

  try {
    const result = await pool.query(
      `UPDATE user_sessions SET is_revoked = TRUE, revoked_at = NOW()
       WHERE id = $1 AND is_revoked = FALSE
       RETURNING id, user_id`,
      [sessionId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Session not found or already revoked.', requestId: req.id });

    writeAuditLog({
      action: 'ADMIN_SESSION_REVOKED',
      resourceType: 'user_session',
      resourceId: sessionId,
      metadata: { target_user_id: result.rows[0].user_id, revoked_by: req.user?.username }
    }, req);

    res.json({ message: 'Session revoked.', requestId: req.id });
  } catch (err) {
    res.status(500).json({ error: 'Failed to revoke session.', requestId: req.id });
  }
});

// ── GET /staff-sessions — All active sessions across all users ─────────────
router.get('/staff-sessions', async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const offset = (page - 1) * limit;

    const countRes = await pool.query(
      `SELECT COUNT(*) AS total
       FROM user_sessions us
       JOIN users u ON u.id = us.user_id
       WHERE us.is_revoked = FALSE AND us.expires_at > NOW() AND u.deleted_at IS NULL`
    );
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    const result = await pool.query(
      `SELECT us.id, us.user_id, u.username, u.name, u.role,
              us.user_agent, us.ip_address, us.created_at, us.last_active, us.expires_at
       FROM user_sessions us
       JOIN users u ON u.id = us.user_id
       WHERE us.is_revoked = FALSE AND us.expires_at > NOW() AND u.deleted_at IS NULL
       ORDER BY us.last_active DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json({
      data: result.rows,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
      requestId: req.id
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch sessions.', requestId: req.id });
  }
});

// ── GET /audit-logs — Paginated audit log ─────────────────────────────────
router.get('/audit-logs', async (req, res) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const action = req.query.action?.trim();
    const userId = req.query.user_id?.trim();
    const resourceType = req.query.resource_type?.trim();
    const startDate = req.query.start_date;
    const endDate   = req.query.end_date;

    const whereClauses = [];
    const params = [];

    if (action) {
      params.push(`%${action}%`);
      whereClauses.push(`a.action ILIKE $${params.length}`);
    }
    if (userId && isValidUUID(userId)) {
      params.push(userId);
      whereClauses.push(`a.user_id = $${params.length}`);
    }
    if (resourceType) {
      params.push(resourceType);
      whereClauses.push(`a.resource_type = $${params.length}`);
    }
    if (startDate) {
      params.push(startDate);
      whereClauses.push(`a.created_at >= $${params.length}`);
    }
    if (endDate) {
      params.push(endDate);
      whereClauses.push(`a.created_at <= $${params.length}`);
    }

    const whereSQL = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRes = await pool.query(
      `SELECT COUNT(*) AS total FROM audit_logs a ${whereSQL}`,
      params
    );
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    params.push(limit, offset);
    const result = await pool.query(
      `SELECT a.id, a.user_id, a.username, a.action, a.resource_type, a.resource_id,
              a.metadata, a.ip_address, a.created_at
       FROM audit_logs a
       ${whereSQL}
       ORDER BY a.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      data: result.rows,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
      requestId: req.id
    });
  } catch (err) {
    console.error('[admin/audit-logs] error:', err.message);
    res.status(500).json({ error: 'Failed to fetch audit logs.', requestId: req.id });
  }
});

// ── GET /system-stats — System + DB health ────────────────────────────────
router.get('/system-stats', async (req, res) => {
  try {
    const dbModule = require('../db');
    const health = await dbModule.getDatabaseHealth();
    const memory = process.memoryUsage();

    // DB aggregate stats
    const [billStats, userStats, sessionStats] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) AS total_bills,
          COUNT(*) FILTER (WHERE DATE(created_at) = CURRENT_DATE) AS bills_today,
          COALESCE(SUM(total),0) AS total_revenue,
          COALESCE(SUM(balance_amount),0) AS total_outstanding
        FROM bills WHERE cancelled_at IS NULL AND deleted_at IS NULL
      `),
      pool.query(`
        SELECT
          COUNT(*) AS total_users,
          COUNT(*) FILTER (WHERE role = 'admin') AS admins,
          COUNT(*) FILTER (WHERE role = 'user')  AS cashiers,
          COUNT(*) FILTER (WHERE deleted_at IS NOT NULL) AS deleted
        FROM users
      `),
      pool.query(`
        SELECT COUNT(*) AS active_sessions
        FROM user_sessions
        WHERE is_revoked = FALSE AND expires_at > NOW()
      `)
    ]);

    res.json({
      system: {
        uptime_seconds: Math.floor(process.uptime()),
        node_version:   process.version,
        platform:       process.platform,
        memory: {
          rss_mb:        +(memory.rss / 1024 / 1024).toFixed(2),
          heap_used_mb:  +(memory.heapUsed / 1024 / 1024).toFixed(2),
          heap_total_mb: +(memory.heapTotal / 1024 / 1024).toFixed(2)
        },
        timestamp: new Date().toISOString()
      },
      database: {
        status:  health.ready ? 'healthy' : 'unhealthy',
        engine:  health.engine,
        mode:    health.mode,
        warning: health.warning || null
      },
      billing:  billStats.rows[0],
      users:    userStats.rows[0],
      sessions: { active: parseInt(sessionStats.rows[0]?.active_sessions || '0', 10) },
      requestId: req.id
    });
  } catch (err) {
    console.error('[admin/system-stats] error:', err.message);
    res.status(500).json({ error: 'Failed to fetch system stats.', requestId: req.id });
  }
});

// ── GET /outstanding-balances — Customers with outstanding dues ────────────
router.get('/outstanding-balances', async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const offset = (page - 1) * limit;
    const minBalance = parseFloat(req.query.min_balance) || 0;

    const countRes = await pool.query(
      `SELECT COUNT(DISTINCT customer_id) AS total
       FROM bills
       WHERE cancelled_at IS NULL AND deleted_at IS NULL
         AND customer_id IS NOT NULL
         AND balance_amount > $1`,
      [minBalance]
    );
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    const result = await pool.query(
      `SELECT
         c.id   AS customer_id,
         c.name AS customer_name,
         c.phone,
         c.address,
         COUNT(b.id)                      AS open_bills,
         COALESCE(SUM(b.balance_amount),0) AS total_outstanding,
         COALESCE(SUM(b.total),0)          AS total_billed,
         COALESCE(SUM(b.amount_paid),0)    AS total_paid,
         MAX(b.created_at)                 AS last_bill_date
       FROM bills b
       JOIN customers c ON c.id = b.customer_id
       WHERE b.cancelled_at IS NULL AND b.deleted_at IS NULL
         AND b.balance_amount > $1
       GROUP BY c.id, c.name, c.phone, c.address
       ORDER BY total_outstanding DESC
       LIMIT $2 OFFSET $3`,
      [minBalance, limit, offset]
    );

    res.json({
      data: result.rows,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
      requestId: req.id
    });
  } catch (err) {
    console.error('[admin/outstanding-balances] error:', err.message);
    res.status(500).json({ error: 'Failed to fetch outstanding balances.', requestId: req.id });
  }
});

// ── GET /owner/security-overview — Owner-exclusive security posture ───────
router.get('/owner/security-overview', ownerOnly, async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const [roleRes, lockedRes, revokedRes, failedLoginRes] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE role = 'owner' AND deleted_at IS NULL) AS owners,
          COUNT(*) FILTER (WHERE role = 'admin' AND deleted_at IS NULL) AS admins,
          COUNT(*) FILTER (WHERE role = 'user'  AND deleted_at IS NULL) AS staff
        FROM users
      `),
      pool.query('SELECT COUNT(*) AS locked FROM users WHERE locked_until > $1 AND deleted_at IS NULL', [nowIso]),
      pool.query('SELECT COUNT(*) AS revoked FROM user_sessions WHERE is_revoked = TRUE'),
      pool.query("SELECT COUNT(*) AS failed_logins FROM audit_logs WHERE action IN ('LOGIN_FAILED', 'ACCOUNT_LOCKED')")
    ]);

    res.json({
      roles: roleRes.rows[0],
      locked_accounts: parseInt(lockedRes.rows[0]?.locked || '0', 10),
      revoked_sessions: parseInt(revokedRes.rows[0]?.revoked || '0', 10),
      failed_login_events: parseInt(failedLoginRes.rows[0]?.failed_logins || '0', 10),
      requestId: req.id
    });
  } catch (err) {
    console.error('[admin/owner/security-overview] error:', err.message);
    res.status(500).json({ error: 'Failed to fetch owner security overview.', requestId: req.id });
  }
});

module.exports = router;
