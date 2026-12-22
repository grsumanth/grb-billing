-- ══════════════════════════════════════════════════════════════
--  GRB Billing — Master Production Database Schema
--  Authoritative Source of Truth (PostgreSQL / Supabase)
-- ══════════════════════════════════════════════════════════════

-- ── 1. EXTENSIONS & SEQUENCES ─────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE SEQUENCE IF NOT EXISTS bill_number_seq START WITH 1 INCREMENT BY 1;

-- ── 2. USERS ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   VARCHAR(100) NOT NULL,
  username               VARCHAR(50) UNIQUE,
  email                  VARCHAR(150) UNIQUE,
  password               VARCHAR(255) NOT NULL,
  role                   VARCHAR(20)  NOT NULL DEFAULT 'user' CONSTRAINT chk_users_role CHECK (role IN ('owner', 'admin', 'user')),
  phone                  VARCHAR(20),
  profile_pic            TEXT,
  verified               BOOLEAN DEFAULT false,
  reset_token            VARCHAR(255),
  reset_token_expiry     TIMESTAMP,
  token_version          INTEGER NOT NULL DEFAULT 1,
  failed_login_attempts  INTEGER NOT NULL DEFAULT 0,
  locked_until           TIMESTAMP WITH TIME ZONE DEFAULT NULL,
  is_active              BOOLEAN NOT NULL DEFAULT true,
  deleted_at             TIMESTAMP WITH TIME ZONE,
  created_at             TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL;

-- ── 3. CUSTOMERS ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       VARCHAR(100) NOT NULL,
  phone      VARCHAR(20)  NOT NULL,
  email      VARCHAR(150),
  address    TEXT,
  notes      TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Unique index to prevent duplicate phone numbers per customer
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_unique ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);

-- ── 4. PRODUCTS ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_name VARCHAR(150) NOT NULL,
  type         VARCHAR(50)  NOT NULL DEFAULT 'Piece' CONSTRAINT chk_products_type CHECK (LOWER(type) IN ('piece', 'box', 'pack', 'kg', 'g', 'gram', 'grams', 'liter', 'meter', 'dozen', 'set', 'unit')),
  stock_quantity      INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  low_stock_threshold INT NOT NULL DEFAULT 5,
  price        NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  created_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name);

-- ── 5. BILLS ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bills (
  id               VARCHAR(20) PRIMARY KEY,
  customer_name    VARCHAR(100) NOT NULL,
  customer_id      UUID REFERENCES customers(id) ON DELETE SET NULL,
  gst_percent      NUMERIC(5,2) DEFAULT 0 CHECK (gst_percent >= 0),
  gst_amount       NUMERIC(10,2) DEFAULT 0 CHECK (gst_amount >= 0),
  subtotal         NUMERIC(10,2) NOT NULL CHECK (subtotal >= 0),
  total            NUMERIC(10,2) NOT NULL CHECK (total >= 0),
  amount_paid      NUMERIC(10,2) DEFAULT 0 CHECK (amount_paid >= 0),
  balance_amount   NUMERIC(10,2) DEFAULT 0 CHECK (balance_amount >= 0),
  payment_status   VARCHAR(20)  DEFAULT 'unpaid' CONSTRAINT chk_bills_payment_status CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  show_balance     BOOLEAN DEFAULT true,
  pdf_url          TEXT,
  previous_balance NUMERIC(10,2) DEFAULT 0,
  backup_status    VARCHAR(50) DEFAULT 'Pending (Waiting for Payment)',
  backup_date_time TIMESTAMP WITH TIME ZONE,
  gd_file_id       TEXT,
  gd_file_link     TEXT,
  cancelled_at     TIMESTAMP WITH TIME ZONE,
  cancelled_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  cancel_reason    TEXT,
  deleted_at       TIMESTAMP WITH TIME ZONE,
  created_at       TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Active bills index (filters out cancelled and soft-deleted)
CREATE INDEX IF NOT EXISTS idx_bills_active ON bills(created_at DESC) WHERE cancelled_at IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bills_customer_id ON bills(customer_id);
CREATE INDEX IF NOT EXISTS idx_bills_payment_status ON bills(payment_status);
CREATE INDEX IF NOT EXISTS idx_bills_balance_active ON bills(balance_amount) WHERE balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL;

-- ── 6. BILL ITEMS ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bill_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id      VARCHAR(20) NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  product_id   UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name VARCHAR(150) NOT NULL,
  type         VARCHAR(50),
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  price        NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  total        NUMERIC(10,2) NOT NULL CHECK (total >= 0)
);

CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id);
CREATE INDEX IF NOT EXISTS idx_bill_items_product_id ON bill_items(product_id);

-- ── 7. BALANCE HISTORY ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS balance_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id     VARCHAR(20) NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  old_balance NUMERIC(10,2),
  new_balance NUMERIC(10,2),
  old_paid    NUMERIC(10,2),
  new_paid    NUMERIC(10,2),
  note        TEXT,
  changed_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_balance_history_bill_id ON balance_history(bill_id, changed_at DESC);

-- ── 8. AUDIT LOGS ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  username      VARCHAR(100),
  action        VARCHAR(100) NOT NULL,
  resource_type VARCHAR(50),
  resource_id   VARCHAR(100),
  metadata      JSONB DEFAULT '{}'::jsonb,
  ip_address    VARCHAR(60),
  created_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id);

-- ── 9. GALLERY ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS gallery (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       VARCHAR(150) NOT NULL,
  price      NUMERIC(10,2) NOT NULL DEFAULT 0,
  images     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ── 10. IDEMPOTENCY KEYS ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key           VARCHAR(100) PRIMARY KEY,
  request_hash  VARCHAR(64)  NOT NULL,
  resource_id   VARCHAR(20),
  response_code INTEGER      NOT NULL,
  response_body JSONB        NOT NULL,
  created_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);

-- ── 11. USER SESSIONS ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent  TEXT,
  device_info TEXT,
  ip_address  VARCHAR(60),
  is_revoked  BOOLEAN NOT NULL DEFAULT false,
  revoked_at  TIMESTAMP WITH TIME ZONE,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_active TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, is_revoked);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);

-- ── 12. DOWNLOAD TICKETS (PDF) ────────────────────────────────
CREATE TABLE IF NOT EXISTS download_tickets (
  ticket      VARCHAR(64) PRIMARY KEY,
  bill_id     VARCHAR(20) NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  used        BOOLEAN NOT NULL DEFAULT false,
  used_at     TIMESTAMP WITH TIME ZONE,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_download_tickets_bill ON download_tickets(bill_id);
CREATE INDEX IF NOT EXISTS idx_download_tickets_expires ON download_tickets(expires_at);

-- ── 13. ROW LEVEL SECURITY (RLS) ──────────────────────────────
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE balance_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE gallery ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE download_tickets ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to users') THEN
    CREATE POLICY "Allow service_role full access to users" ON users FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to customers') THEN
    CREATE POLICY "Allow service_role full access to customers" ON customers FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to products') THEN
    CREATE POLICY "Allow service_role full access to products" ON products FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to bills') THEN
    CREATE POLICY "Allow service_role full access to bills" ON bills FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to bill items') THEN
    CREATE POLICY "Allow service_role full access to bill items" ON bill_items FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to balance history') THEN
    CREATE POLICY "Allow service_role full access to balance history" ON balance_history FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to audit logs') THEN
    CREATE POLICY "Allow service_role full access to audit logs" ON audit_logs FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to gallery') THEN
    CREATE POLICY "Allow service_role full access to gallery" ON gallery FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to idempotency keys') THEN
    CREATE POLICY "Allow service_role full access to idempotency keys" ON idempotency_keys FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to user sessions') THEN
    CREATE POLICY "Allow service_role full access to user sessions" ON user_sessions FOR ALL TO service_role USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow service_role full access to download tickets') THEN
    CREATE POLICY "Allow service_role full access to download tickets" ON download_tickets FOR ALL TO service_role USING (true);
  END IF;
END $$;