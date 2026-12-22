/**
 * Centralized Global Error Handler Middleware
 * - Normalizes all errors into predictable, production-safe JSON structures
 * - Categorizes errors: VALIDATION_ERROR, AUTHENTICATION_ERROR, AUTHORIZATION_ERROR,
 *   NOT_FOUND, CONFLICT, RATE_LIMITED, DATABASE_UNAVAILABLE, INTERNAL_ERROR
 * - Attaches request correlation ID to response
 * - Sanitizes internal database queries, passwords, credentials, and stack traces
 * - Preserves backward compatibility by ensuring `error` is a readable string
 */

module.exports = function errorHandler(err, req, res, next) {
  const requestId = req.id || 'unknown';

  let statusCode = err.status || err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'An unexpected error occurred.';
  let details = err.details || null;

  // 1. JSON Body Parsing Errors
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Malformed JSON payload in request body.';
  }

  // 2. CORS Errors
  else if (err.message === 'Not allowed by CORS') {
    statusCode = 403;
    code = 'AUTHORIZATION_ERROR';
    message = 'Cross-Origin Request Blocked.';
  }

  // 3. Database & Network Connectivity Errors
  else if (
    err.code === 'ECONNREFUSED' ||
    err.code === 'ENOTFOUND' ||
    err.code === 'ETIMEDOUT' ||
    err.name === 'DatabaseUnavailableError' ||
    (typeof err.message === 'string' && (
      err.message.includes('DatabaseUnavailableError') ||
      err.message.includes('Connection terminated') ||
      err.message.includes('connection timeout') ||
      err.message.includes('database system is in recovery mode')
    ))
  ) {
    statusCode = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = 'Database service is currently unavailable. Please try again later.';
  }

  // 4. PostgreSQL Relational Integrity Constraint Errors
  else if (err.code === '23505') {
    // Unique violation
    statusCode = 409;
    code = 'CONFLICT';
    message = 'A record with this identifier already exists.';
  } else if (err.code === '23503') {
    // Foreign key violation
    statusCode = 400;
    code = 'FOREIGN_KEY_VIOLATION';
    message = 'Referenced entity does not exist.';
  } else if (err.code === '23514') {
    // Check constraint violation
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Data value violates constraint validation.';
  }

  // 5. JWT Auth Errors
  else if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    code = 'AUTHENTICATION_ERROR';
    message = 'Invalid authentication token.';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'AUTHENTICATION_ERROR';
    message = 'Session token has expired. Please login again.';
  }

  // 6. Generic Internal 500 Errors (Sanitize database implementation leaks)
  if (statusCode === 500) {
    // In production or when leaking internal SQL/stack traces, use a generic safe message
    if (process.env.NODE_ENV === 'production' || /pg-|postgres|sql|select|insert|update|delete/i.test(message)) {
      message = 'Internal server error. Please try again later.';
    }
  }

  // Structured server log for non-4xx or 500 errors
  if (statusCode >= 500) {
    console.error(`[ERROR] [${requestId}] ${req.method} ${req.originalUrl || req.url}:`, err.message);
  }

  const errorResponse = {
    success: false,
    error: message,
    code,
    requestId
  };

  if (details) {
    errorResponse.details = details;
  }

  res.status(statusCode).json(errorResponse);
};
