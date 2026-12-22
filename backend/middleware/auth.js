const jwt  = require('jsonwebtoken');
const pool = require('../db');

function parseCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Distinguish missing-table bootstrap errors (acceptable in isolated unit setups)
 * from genuine database outages (must fail closed).
 */
function isMissingTableError(err) {
  if (!err) return false;
  return err.code === '42P01' || /relation .+ does not exist|does not exist/i.test(err.message || '');
}

/**
 * Shared token + session + live user verification used by both REST middleware and PDF downloads.
 * @param {string} token
 * @returns {Promise<{ decoded?: object, errorStatus?: number, errorMessage?: string }>}
 */
async function verifyTokenAndSession(token) {
  if (!token || typeof token !== 'string') {
    return { errorStatus: 401, errorMessage: 'Access denied. Please login.' };
  }

  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is not set!');
    return { errorStatus: 500, errorMessage: 'Server configuration error.' };
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return { errorStatus: 401, errorMessage: 'Session expired. Please login again.' };
    }
    if (err.name === 'JsonWebTokenError') {
      return { errorStatus: 401, errorMessage: 'Invalid token. Please login again.' };
    }
    return { errorStatus: 401, errorMessage: 'Authentication failed. Please login again.' };
  }

  if (!decoded || !decoded.id || (!decoded.email && !decoded.username)) {
    return { errorStatus: 401, errorMessage: 'Invalid token format. Please login again.' };
  }

  // 1. Session Revocation Check (if token was issued with a session ID)
  if (decoded.sid) {
    try {
      const sessRes = await pool.query(
        'SELECT is_revoked, expires_at FROM user_sessions WHERE id = $1',
        [decoded.sid]
      );
      if (!sessRes.rows.length || sessRes.rows[0].is_revoked || new Date(sessRes.rows[0].expires_at) < new Date()) {
        return { errorStatus: 401, errorMessage: 'Session has been revoked or expired. Please login again.' };
      }
    } catch (sessErr) {
      if (!isMissingTableError(sessErr)) {
        console.error('🔒 Auth session-check DB error (failing closed):', sessErr.message);
        return { errorStatus: 503, errorMessage: 'Authentication service temporarily unavailable. Please try again.' };
      }
      console.warn('⚠️ Auth session-check table missing during bootstrap:', sessErr.message);
    }
  }

  // 2. Token Version, Deactivation, Soft-Delete & Account Lockout Check
  try {
    const userRes = await pool.query(
      'SELECT role, token_version, locked_until, is_active, deleted_at FROM users WHERE id = $1',
      [decoded.id]
    );
    if (userRes.rows.length) {
      const u = userRes.rows[0];
      if (u.deleted_at) {
        return { errorStatus: 401, errorMessage: 'User account not found or removed. Please login again.' };
      }
      if (u.is_active === false) {
        return { errorStatus: 401, errorMessage: 'Account has been deactivated. Please contact the administrator.' };
      }
      if (decoded.v !== undefined && u.token_version !== undefined && u.token_version !== decoded.v) {
        return { errorStatus: 401, errorMessage: 'Session invalidated due to PIN or role update. Please login again.' };
      }
      if (u.locked_until && new Date(u.locked_until) > new Date()) {
        return { errorStatus: 401, errorMessage: 'Account is temporarily locked. Please wait 15 minutes.' };
      }
      if (decoded.v !== undefined && u.role) {
        decoded.role = u.role;
      }
    } else if (decoded.v !== undefined) {
      return { errorStatus: 401, errorMessage: 'User account not found. Please login again.' };
    }
  } catch (vErr) {
    if (!isMissingTableError(vErr)) {
      console.error('🔒 Auth user-check DB error (failing closed):', vErr.message);
      return { errorStatus: 503, errorMessage: 'Authentication service temporarily unavailable. Please try again.' };
    }
    console.warn('⚠️ Auth user-check table missing during bootstrap:', vErr.message);
  }

  return { decoded };
}

async function auth(req, res, next) {
  const header = req.headers['authorization'];
  const token  = (header && header.split(' ')[1]) || parseCookie(req.headers.cookie, 'grb_session');

  if (!token) {
    return res.status(401).json({ error: 'Access denied. Please login.' });
  }

  const { decoded, errorStatus, errorMessage } = await verifyTokenAndSession(token);
  if (errorStatus) {
    return res.status(errorStatus).json({ error: errorMessage });
  }

  req.user = decoded;
  req.sessionId = decoded.sid || null;

  // Asynchronously update last_active for tracked sessions
  if (decoded.sid) {
    pool.query('UPDATE user_sessions SET last_active = NOW() WHERE id = $1', [decoded.sid]).catch(() => {});
  }

  next();
}

auth.parseCookie = parseCookie;
auth.verifyTokenAndSession = verifyTokenAndSession;

module.exports = auth;
