const crypto = require('crypto');

/**
 * Request Correlation ID Middleware
 * - Inspects incoming X-Request-ID header
 * - Validates format (UUID or safe alphanumeric up to 64 characters)
 * - Generates cryptographically random UUIDv4 if missing or malformed
 * - Sets req.id and passes X-Request-ID in response headers
 */
module.exports = function requestId(req, res, next) {
  const incomingId = req.headers['x-request-id'];

  if (incomingId && typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId.trim())) {
    req.id = incomingId.trim();
  } else {
    req.id = crypto.randomUUID();
  }

  res.setHeader('X-Request-ID', req.id);
  next();
};
