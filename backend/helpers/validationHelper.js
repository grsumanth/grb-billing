/**
 * API Validation & Pagination Helpers
 * Provides standardized validation routines and backward-compatible collection formatters.
 */

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function isValidUUID(val) {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

function isPositiveInt(val, max = 1000000) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 && num <= max;
}

function isNonNegativeNumber(val, max = 1000000000) {
  const num = Number(val);
  return typeof val !== 'boolean' && !isNaN(num) && isFinite(num) && num >= 0 && num <= max;
}

function isValidDateString(str) {
  if (typeof str !== 'string') return false;
  const d = new Date(str);
  return !isNaN(d.getTime());
}

function sanitizeString(val, maxLen = 255) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

/**
 * Parses and sanitizes pagination parameters from query string
 * Defaults to page=1, limit=50, max=100.
 */
function parsePagination(query, defaultLimit = 50, maxLimit = 100) {
  let page = parseInt(query.page, 10);
  if (isNaN(page) || page < 1) page = 1;

  let limit = parseInt(query.limit, 10);
  if (isNaN(limit) || limit < 1) {
    limit = defaultLimit;
  } else if (limit > maxLimit) {
    limit = maxLimit; // Strictly clamp to maximum allowable limit
  }

  let offset;
  if (query.offset !== undefined) {
    const rawOffset = parseInt(query.offset, 10);
    offset = isNaN(rawOffset) || rawOffset < 0 ? 0 : rawOffset;
    page = Math.floor(offset / limit) + 1;
  } else {
    offset = (page - 1) * limit;
  }

  const isEnveloped = query.envelope === 'true' || query.envelope === '1';

  return { page, limit, offset, isEnveloped };
}

/**
 * Formats a paginated collection response:
 * - Always populates standard HTTP pagination headers (X-Total-Count, X-Page, etc.)
 * - If envelope format is requested, returns { success: true, data, pagination }
 * - Otherwise, returns the raw data array (100% backward compatible with existing frontend & tests)
 */
function sendPaginatedResponse(req, res, rows, totalCount, page, limit, isEnveloped = false) {
  const total = parseInt(totalCount, 10) || 0;
  const totalPages = Math.ceil(total / limit) || 1;

  res.setHeader('X-Total-Count', total);
  res.setHeader('X-Page', page);
  res.setHeader('X-Limit', limit);
  res.setHeader('X-Total-Pages', totalPages);

  const wantsEnvelope = isEnveloped ||
    req.query.envelope === 'true' ||
    req.headers['x-response-format'] === 'envelope' ||
    req.headers['accept-version'] === 'v1';

  if (wantsEnvelope) {
    return res.json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages
      },
      requestId: req.id
    });
  }

  return res.json(rows);
}

/**
 * Sends a structured, backward-compatible error response with requestId and error code
 */
function sendApiError(res, req, status, message, code = 'VALIDATION_ERROR', details = null) {
  const payload = {
    success: false,
    error: message,
    code,
    requestId: req.id
  };
  if (details) payload.details = details;
  return res.status(status).json(payload);
}

/**
 * Validates sort parameter against an explicit allowlist of SQL columns and directions
 */
function validateSort(sort, allowedMap, defaultClause) {
  if (!sort || typeof sort !== 'string') return defaultClause;
  const normalized = sort.toLowerCase().trim();
  if (allowedMap[normalized]) {
    return allowedMap[normalized];
  }
  return defaultClause;
}

module.exports = {
  isValidUUID,
  isPositiveInt,
  isNonNegativeNumber,
  isValidDateString,
  sanitizeString,
  parsePagination,
  sendPaginatedResponse,
  sendApiError,
  validateSort
};
