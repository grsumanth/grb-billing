-- ═══════════════════════════════════════════════════════════
--  GRB Billing — Security Migration
--  Run once in Supabase → SQL Editor
--  Safe to run multiple times (uses IF NOT EXISTS / IF EXISTS)
-- ═══════════════════════════════════════════════════════════

-- ── 1. AUDIT LOGS TABLE ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID         REFERENCES users(id) ON DELETE SET NULL,
  username      VARCHAR(100),
  action        VARCHAR(100) NOT NULL,
  resource_type VARCHAR(50),
  resource_id   VARCHAR(100),
  metadata      JSONB        DEFAULT '{}'::jsonb,
  ip_address    VARCHAR(60),
  created_at    TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created   ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user      ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action    ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource  ON audit_logs(resource_type, resource_id);

-- ── 2. BILLS — SOFT CANCEL COLUMNS ───────────────────────────
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_at   TIMESTAMP;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_by   UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancel_reason  TEXT;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMP;

-- Index to efficiently exclude cancelled/deleted bills
CREATE INDEX IF NOT EXISTS idx_bills_active
  ON bills(created_at DESC)
  WHERE cancelled_at IS NULL AND deleted_at IS NULL;
