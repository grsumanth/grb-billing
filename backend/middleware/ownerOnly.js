/**
 * ownerOnly middleware — must be applied AFTER the auth middleware.
 * Restricts ultra-sensitive operations exclusively to the shop Owner ('owner' role).
 */
module.exports = function ownerOnly(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Access denied. Owner privileges required.' });
  }
  next();
};
