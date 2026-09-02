/**
 * adminOnly middleware — must be applied AFTER the auth middleware.
 * Rejects requests from non-admin users with a 403 Forbidden response.
 * Never reveals whether the resource exists to non-admins.
 */
module.exports = function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Admin privileges required.' });
  }
  next();
};
