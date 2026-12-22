-- ══════════════════════════════════════════════════════════════
--  GRB Billing — Consolidated Production Migration (Idempotent)
--  Safe to run on existing live PostgreSQL databases.
-- ══════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Sequence
CREATE SEQUENCE IF NOT EXISTS bill_number_seq START WITH 1 INCREMENT BY 1;

-- Users table updates
ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(50);
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified BOOLEAN DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expiry TIMESTAMP;
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_username_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_username_key UNIQUE (username);
  END IF;
END $$;

-- Customers table unique phone index
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_unique ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);

-- Products index
CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name);

-- Bills table columns
ALTER TABLE bills ADD COLUMN IF NOT EXISTS pdf_url TEXT;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS previous_balance NUMERIC(10,2) DEFAULT 0;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS carried_to_bill_id VARCHAR(20) REFERENCES bills(id) ON DELETE SET NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS gd_file_id TEXT;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS gd_file_link TEXT;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS backup_status VARCHAR(50) DEFAULT 'Pending (Waiting for Payment)';
ALTER TABLE bills ADD COLUMN IF NOT EXISTS backup_date_time TIMESTAMP WITH TIME ZONE;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(10,2) DEFAULT 0;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS balance_amount NUMERIC(10,2) DEFAULT 0;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'unpaid';
ALTER TABLE bills ADD COLUMN IF NOT EXISTS show_balance BOOLEAN DEFAULT true;

-- Bills performance indexes
CREATE INDEX IF NOT EXISTS idx_bills_active ON bills(created_at DESC) WHERE cancelled_at IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bills_customer_id ON bills(customer_id);
CREATE INDEX IF NOT EXISTS idx_bills_payment_status ON bills(payment_status);
CREATE INDEX IF NOT EXISTS idx_bills_balance_active ON bills(balance_amount) WHERE balance_amount > 0 AND cancelled_at IS NULL AND deleted_at IS NULL;

-- Bill Items indexes
CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id);
CREATE INDEX IF NOT EXISTS idx_bill_items_product_id ON bill_items(product_id);

-- Balance History table and index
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

-- Audit Logs table and indexes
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

-- Gallery table
CREATE TABLE IF NOT EXISTS gallery (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       VARCHAR(150) NOT NULL,
  price      NUMERIC(10,2) NOT NULL DEFAULT 0,
  images     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Idempotency Keys table (Module 2: Server-side duplicate prevention)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key           VARCHAR(100) PRIMARY KEY,
  request_hash  VARCHAR(64)  NOT NULL,
  resource_id   VARCHAR(20),
  response_code INTEGER      NOT NULL,
  response_body JSONB        NOT NULL,
  created_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);

-- Module 3: Authentication & Security Hardening
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP WITH TIME ZONE DEFAULT NULL;

CREATE TABLE IF NOT EXISTS user_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_info TEXT,
  ip_address  VARCHAR(60),
  is_revoked  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_active TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, is_revoked);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS download_tickets (
  ticket      VARCHAR(64) PRIMARY KEY,
  bill_id     VARCHAR(20) NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  used        BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_download_tickets_bill ON download_tickets(bill_id);
CREATE INDEX IF NOT EXISTS idx_download_tickets_expires ON download_tickets(expires_at);

