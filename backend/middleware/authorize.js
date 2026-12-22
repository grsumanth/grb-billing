/**
 * Role-Based Access Control (RBAC) Middleware
 * Supports three-tier shop hierarchy: owner > admin > user (staff/cashier)
 */

const ROLE_HIERARCHY = {
  owner: 3,
  admin: 2,
  user: 1
};

const VALID_ROLES = ['owner', 'admin', 'user'];

/**
 * Restrict endpoint to exact allowlisted roles.
 * @param  {...string} allowedRoles
 */
function requireRole(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Access denied. Please login.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}.`
      });
    }
    next();
  };
}

/**
 * Restrict endpoint to users whose role level meets or exceeds minRole.
 * @param {'owner'|'admin'|'user'} minRole
 */
function requireMinRole(minRole) {
  const minLevel = ROLE_HIERARCHY[minRole] || 999;
  return function minRoleGuard(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Access denied. Please login.' });
    }
    const userLevel = ROLE_HIERARCHY[req.user.role] || 0;
    if (userLevel < minLevel) {
      return res.status(403).json({
        error: 'Access denied. Insufficient privileges for this operation.'
      });
    }
    next();
  };
}

module.exports = {
  ROLE_HIERARCHY,
  VALID_ROLES,
  requireRole,
  requireMinRole
};
