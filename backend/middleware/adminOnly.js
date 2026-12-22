/**
 * adminOnly middleware — must be applied AFTER the auth middleware.
 * Permits Shop Owner ('owner') and Administrators ('admin').
 * Rejects Staff ('user') and unauthenticated requests with 403 Forbidden.
 * Never reveals whether the resource exists to unauthorized callers.
 */
module.exports = function adminOnly(req, res, next) {
  if (!req.user || !['owner', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Access denied. Admin privileges required.' });
  }
  next();
};
