# GRB Billing — API Reference & Contract Specification

**Version:** 1.0.0 (API v1 Ready)  
**Base URL:** `http://localhost:5000/api` (or `/api/v1`)  
**Production URL:** `https://grb-billing.onrender.com/api` (or `/api/v1`)

---

## 1. Architectural Standards & Conventions

### 1.1 API Versioning
All endpoints are available under both `/api/*` and `/api/v1/*`.
- `/api/*`: Default legacy-compatible routes. Collection endpoints return raw JSON arrays by default, with pagination metadata provided in standard HTTP response headers.
- `/api/v1/*`: Version 1 aliases designated for mobile applications, external integrations, and future clients.

### 1.2 Request Correlation ID (`X-Request-ID`)
- Every HTTP request receives a unique UUID v4 identifier.
- If the incoming client passes `X-Request-ID`, it is validated and reused. Otherwise, the server generates a new one.
- The ID is attached to the response header `X-Request-ID` and is logged in all server access entries and error responses for end-to-end auditability.

### 1.3 Rate Limiting Tiers
| Tier | Scope | Window | Limit | Target Endpoints |
|---|---|---|---|---|
| **General API** | IP Address | 15 minutes | 600 requests | All `/api/*` endpoints |
| **Authentication** | IP Address | 15 minutes | 15 requests | `/api/auth/login`, `/api/auth/signup` |
| **Public PDF Ticket** | IP Address | 15 minutes | 60 requests | `/api/bills/ticket/:id` |

Rate limit headers returned on all endpoints:
- `RateLimit-Limit`: Maximum requests allowed in the current window.
- `RateLimit-Remaining`: Remaining request quota.
- `RateLimit-Reset`: Seconds remaining until quota reset.

### 1.4 Centralized Error Response Format
When any request fails (validation error, unauthorized, rate limited, internal fault), the API responds with a consistent JSON envelope:
```json
{
  "success": false,
  "error": "Human readable error description",
  "code": "ERROR_CODE",
  "details": ["Optional array of granular field error messages"],
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```
**Standard Error Codes:**
- `VALIDATION_ERROR` (400): Malformed input, negative values, missing required fields.
- `INVALID_ID` (400): Malformed UUID format.
- `UNAUTHORIZED` (401): Missing or expired JWT token, missing device token.
- `FORBIDDEN` (403): User lacks required role (e.g., non-admin attempting admin routes).
- `NOT_FOUND` (404): Resource or route not found.
- `RATE_LIMITED` (429): Rate limit threshold exceeded.
- `DATABASE_UNAVAILABLE` (503): Database connection offline or failed.
- `INTERNAL_ERROR` (500): Unhandled exception (sensitive traces masked from clients).

### 1.5 Pagination & Sorting Protocol
Collection endpoints (`/api/bills`, `/api/customers`, `/api/products`, `/api/gallery`) support standard pagination query parameters:
- `page`: 1-indexed page number (default: `1`, minimum: `1`).
- `limit`: Items per page (default: `50`, maximum: `100`).
- `offset`: Optional 0-indexed offset (alternative to `page`).
- `sort`: Validated sort key (e.g., `date_desc`, `date_asc`, `total_desc`, `name_asc`).
- `order`: `ASC` or `DESC` (case-insensitive).

**Response Metadata (Headers):**
- `X-Total-Count`: Total number of matching records in the database.
- `X-Page`: Current page number.
- `X-Limit`: Page size limit.
- `X-Total-Pages`: Total calculated pages.

**Envelope Mode:**
Clients can request an enveloped response containing data and pagination metadata by supplying any of:
- Query parameter: `?envelope=true`
- Request header: `Accept-Version: v1`
- Request header: `X-Response-Format: envelope`

*Enveloped Response Format:*
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "total": 1420,
    "page": 1,
    "limit": 50,
    "totalPages": 29,
    "hasNextPage": true,
    "hasPrevPage": false
  },
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```

---

## 2. Complete Endpoint Inventory (44 Endpoints)

### 2.1 Authentication (`/api/auth` & `/api/v1/auth`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/login` | Public | Password-based login. Returns JWT token, user info, and sets device cookie. |
| `POST` | `/signup` | Public | Register new user account. |
| `POST` | `/pin-login` | Public | Fast 4-6 digit POS PIN login. |
| `POST` | `/change-pin` | Bearer Token | Update user security PIN. |
| `GET` | `/session-valid` | Bearer Token | Check whether current session token and device are valid. |
| `POST` | `/logout` | Bearer Token | Invalidate device session and clear refresh credentials. |

### 2.2 Invoicing & Billing (`/api/bills` & `/api/v1/bills`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Bearer Token | Paginated bills list. Filters: `page`, `limit`, `date`, `start_date`, `end_date`, `customer`, `customer_id`, `payment_status`, `status`, `sort`, `order`. |
| `POST` | `/` | Bearer Token | Create bill. Atomic financial transaction with idempotency key, GST, items, and debt balance update. |
| `GET` | `/:id` | Bearer Token | Retrieve single bill by UUID with all item line records. |
| `GET` | `/:id/pdf` | Bearer Token | Download full A4 GST Tax Invoice PDF. |
| `GET` | `/ticket/:id` | Public | Download 80mm thermal receipt ticket (public token or direct ID). |
| `POST` | `/:id/cancel` | Bearer Token (Admin) | Cancel bill, reverse customer balance, log audit trail. |
| `DELETE` | `/:id` | Bearer Token (Admin) | Soft-delete bill, reverse balance, log audit trail. |
| `POST` | `/:id/undo-cancel` | Bearer Token (Admin) | Restore cancelled bill and re-apply customer debt balance. |
| `PATCH` | `/:id/balance` | Bearer Token | Record partial or full payment against bill balance. |
| `GET` | `/:id/balance-history` | Bearer Token | Paginated history of balance payments made on this bill. |

### 2.3 Customer Management (`/api/customers` & `/api/v1/customers`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Bearer Token | Paginated customer directory. Filters: `page`, `limit`, `search`, `sort`, `order`. |
| `POST` | `/` | Bearer Token | Create new customer (validates name, unique phone, email). |
| `GET` | `/:id` | Bearer Token | Get customer details and balance. |
| `PUT` | `/:id` | Bearer Token | Update customer record. |
| `DELETE` | `/:id` | Bearer Token (Admin) | Delete customer (safe cascade or balance check). |

### 2.4 Product Catalog (`/api/products` & `/api/v1/products`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Bearer Token | Paginated product catalog. Filters: `page`, `limit`, `search`, `type`, `sort`, `order`. |
| `POST` | `/` | Bearer Token | Create product (validates price >= 0, name length). |
| `GET` | `/:id` | Bearer Token | Get single product by UUID. |
| `PUT` | `/:id` | Bearer Token | Update product attributes. |
| `DELETE` | `/:id` | Bearer Token (Admin) | Delete product from catalog. |

### 2.5 Analytics, Reports & Administration (`/api/reports` & `/api/v1/reports`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/summary` | Bearer Token | Today's vs All-Time quick financial summary. |
| `GET` | `/dashboard-kpis` | Bearer Token | Detailed KPIs with period comparisons (today, week, month, custom). |
| `GET` | `/revenue-chart` | Bearer Token | Revenue trend time-series for dashboard charts. |
| `GET` | `/payment-methods` | Bearer Token | Breakdown of sales by payment method (Cash, UPI, Card, Credit). |
| `GET` | `/sales-by-product` | Bearer Token | Quantity and revenue grouped by product. |
| `GET` | `/customer-analytics` | Bearer Token | Top customer rankings by revenue and balance. |
| `GET` | `/outstanding` | Bearer Token | Unpaid bills and total customer credit debt. |
| `GET` | `/daily` | Bearer Token | Daily billing totals for past N days (1 to 365). |
| `GET` | `/top-products` | Bearer Token | Top selling items ranking. |
| `GET` | `/recent-bills` | Bearer Token | Most recent 5-10 bills for dashboard feed. |
| `GET` | `/customer-history/:id` | Bearer Token | Customer purchase history, item breakdown, and balance trail. |
| `GET` | `/audit-logs` | Bearer Token (Admin) | Paginated system audit log with date and user filters. |
| `GET` | `/backup-export` | Bearer Token (Admin) | Download encrypted DB JSON export (excluding user secrets). |
| `POST` | `/backup-import` | Bearer Token (Admin) | Restore database state from uploaded JSON backup payload. |
| `GET` | `/gdrive-backups` | Bearer Token (Admin) | List automated backups stored on Google Drive. |
| `POST` | `/gdrive-restore` | Bearer Token (Admin) | Trigger restore directly from selected Google Drive backup ID. |

### 2.6 User Profile (`/api/profile` & `/api/v1/profile`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Bearer Token | Get profile information of the authenticated user. |
| `PUT` | `/` | Bearer Token | Update user business name, phone, address, and profile avatar. |

### 2.7 Gallery / Asset Storage (`/api/gallery` & `/api/v1/gallery`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Bearer Token | Paginated list of uploaded shop images and receipts. |
| `POST` | `/upload` | Bearer Token | Upload photo / document asset with base64 payload. |

### 2.8 System Health & Probes (`/api/health` & `/api/health/ready`)
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Liveliness probe: uptime, memory, database latency, Node version. |
| `GET` | `/api/health/ready` | Public | Readiness probe: checks Postgres pool connectivity (returns 200 or 503). |
| `GET` | `/api/ready` | Public | Readiness probe alias. |

### 2.9 Owner / Staff Administration (`/api/admin` & `/api/v1/admin`) — Module 7
All endpoints under this section are strictly protected with `authMiddleware` + `adminOnly`. Non-admins or unauthenticated callers receive `401 Unauthorized` or `403 Forbidden`.

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/users` | Bearer (Admin) | Paginated list of staff/users. Filters: `page`, `limit`, `role` (`all`, `admin`, `cashier`, `user`), `status` (`all`, `active`, `inactive`), `search`. Never exposes password or PIN hashes. |
| `POST` | `/users` | Bearer (Admin) | Create staff member. Validates unique username, name, PIN, role (`admin` or `cashier`). Audited. |
| `PATCH`/`PUT` | `/users/:id/role` | Bearer (Admin) | Update user role (`admin` or `cashier`). Blocks self-demotion and final-admin demotion (403). Increments `token_version`. Audited. |
| `PATCH`/`PUT` | `/users/:id/status` | Bearer (Admin) | Toggle `is_active` (`true` or `false`). Blocks deactivating self and last admin (403). Increments `token_version`. Audited. |
| `PATCH`/`PUT` | `/users/:id/reset-pin` | Bearer (Admin) | Administrative PIN reset (accepts `new_pin` or `newPin`). Increments `token_version`. Audited. |
| `DELETE` | `/users/:id` | Bearer (Admin) | Safe soft-deletion (`deleted_at = NOW()`). Blocks self-deletion and last-admin deletion (403). Revokes all active sessions. Audited. |
| `GET` | `/staff-sessions` | Bearer (Admin) | List all active staff login sessions with device, IP, creation time, and last activity. |
| `GET` | `/users/:id/sessions` | Bearer (Admin) | List active sessions for a specific user. |
| `DELETE` | `/users/:id/sessions` | Bearer (Admin) | Invalidate all active sessions for a specific user. Audited. |
| `DELETE` | `/sessions/:sessionId` | Bearer (Admin) | Terminate a single specific session. Audited. |
| `GET` | `/audit-logs` | Bearer (Admin) | Comprehensive paginated audit history. Filters: `action`, `user_id`, `start_date`, `end_date`, `limit`, `offset`. |
| `GET` | `/system-stats` | Bearer (Admin) | High-level system statistics: total revenue (database aggregation), bill counts, customer debt, active users, session counts, uptime, DB pool metrics. |
| `GET` | `/outstanding-balances` | Bearer (Admin) | Customer debt report with aggregation, pagination, search, and `min_balance` filter. Financial precision preserved. |

---

## 3. Mobile Application Guidelines

When consuming this API from a mobile phone application (Flutter, React Native, or Mobile Browser):
1. **Always send `Accept: application/json`** and include an `X-Request-ID` header generated by the mobile client UUID generator for transaction tracing.
2. **Use Enveloped Mode**: Pass `?envelope=true` on all list endpoints so the mobile client can consume clean `data: [...]` arrays and `pagination: { totalPages, hasNextPage }` objects.
3. **Handle 429 Gracefully**: Check `RateLimit-Reset` header and queue background sync retries using exponential backoff with jitter.
4. **Idempotency for Offline Sync**: When creating bills or recording payments, provide an `id` UUID or `idempotency_key` generated on the device. Duplicate offline sync attempts will return the existing record without double-charging or corrupting balances.
