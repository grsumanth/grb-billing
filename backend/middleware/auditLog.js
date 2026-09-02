const pool = require('../db');

/**
 * Writes an audit log entry to the audit_logs table.
 * Silently fails — audit logging must never break the main request.
 *
 * @param {object} opts
 * @param {string} opts.action        - e.g. 'BILL_CREATED', 'LOGIN_SUCCESS'
 * @param {string} [opts.resourceType] - e.g. 'bill', 'user', 'backup'
 * @param {string} [opts.resourceId]   - ID of the affected record
 * @param {object} [opts.metadata]     - Any safe extra context (no passwords/tokens)
 * @param {object} req               - Express request (for user + IP)
 */
async function writeAuditLog(opts, req) {
  try {
    const userId   = req?.user?.id   || null;
    const username = req?.user?.username || req?.user?.email || null;
    const ip       = req?.ip || req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress || null;

    await pool.query(
      `INSERT INTO audit_logs (id, user_id, username, action, resource_type, resource_id, metadata, ip_address)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        username,
        opts.action,
        opts.resourceType || null,
        opts.resourceId   || null,
        JSON.stringify(opts.metadata || {}),
        ip
      ]
    );
  } catch (err) {
    // Audit log failure must NEVER crash the application
    console.error('⚠️ Audit log write failed:', err.message);
  }
}

/**
 * Returns an Express middleware that logs AFTER the response is sent.
 * Used for logging successful operations without blocking the response.
 *
 * @param {string} action        - Audit action name
 * @param {string} resourceType  - Resource type (bill, customer, etc.)
 * @param {Function} [getResourceId] - Optional fn(req, res) returning the resource ID
 * @param {Function} [getMetadata]   - Optional fn(req) returning safe metadata object
 */
function auditLog(action, resourceType, getResourceId, getMetadata) {
  return (req, res, next) => {
    res.on('finish', () => {
      // Only log on successful responses (2xx)
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const resourceId = getResourceId ? getResourceId(req) : null;
        const metadata   = getMetadata   ? getMetadata(req)   : {};
        writeAuditLog({ action, resourceType, resourceId, metadata }, req);
      }
    });
    next();
  };
}

module.exports = { writeAuditLog, auditLog };
