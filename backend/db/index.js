const { Pool, types } = require('pg');
const crypto = require('crypto');
const path = require('path');
require('dotenv').config();

// Parse PostgreSQL TIMESTAMP WITHOUT TIME ZONE (OID 1114) as UTC so naive UTC
// timestamps from Supabase never shift by the Node host's local timezone offset.
types.setTypeParser(1114, (str) => {
  if (!str) return null;
  return new Date(str.replace(' ', 'T') + 'Z');
});

// ── 1. ENVIRONMENT DETERMINATION ──────────────────────────────
const isProduction  = process.env.NODE_ENV === 'production' || process.env.DATABASE_ENV === 'production';
const isTest        = process.env.NODE_ENV === 'test';
const isDevelopment = !isProduction && !isTest;

// ── 2. POOL CONFIGURATION ─────────────────────────────────────
const poolConfig = {
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT || '30000', 10),
  query_timeout: parseInt(process.env.DB_QUERY_TIMEOUT || '30000', 10),
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT || '10000', 10),
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT || '30000', 10),
  max: parseInt(process.env.DB_POOL_MAX || process.env.DB_POOL_SIZE || (isProduction ? '10' : '5'), 10),
};

if (process.env.DATABASE_URL) {
  poolConfig.connectionString = process.env.DATABASE_URL;
} else if (process.env.DB_HOST) {
  poolConfig.host = process.env.DB_HOST;
  poolConfig.port = parseInt(process.env.DB_PORT || '5432', 10);
  poolConfig.database = process.env.DB_NAME || 'postgres';
  poolConfig.user = process.env.DB_USER;
  poolConfig.password = process.env.DB_PASSWORD;
}

let host = poolConfig.host || '';
if (!host && poolConfig.connectionString) {
  try {
    const urlObj = new URL(poolConfig.connectionString);
    host = urlObj.hostname;
  } catch (e) {
    const match = poolConfig.connectionString.match(/@([^/:]+)/);
    if (match) host = match[1];
  }
}

const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '';
if (!isLocal && (poolConfig.connectionString || poolConfig.host)) {
  poolConfig.ssl = { rejectUnauthorized: false };
}

// ── 3. STATE VARIABLES ─────────────────────────────────────────
let realPool = null;
let inMemoryPool = null;
let useInMemory = false;
let isConnected = false;
let lastConnectionError = null;
let reconnectTimer = null;

// ── 4. CONSOLIDATED MIGRATION SQL ──────────────────────────────
const CONSOLIDATED_MIGRATIONS = `
  CREATE EXTENSION IF NOT EXISTS "pgcrypto";
  CREATE SEQUENCE IF NOT EXISTS bill_number_seq START WITH 1 INCREMENT BY 1;

  -- Users
  ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(50);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS verified BOOLEAN DEFAULT false;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token VARCHAR(255);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expiry TIMESTAMP;

  ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
  CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active) WHERE deleted_at IS NULL;
  ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_role;
  ALTER TABLE users ADD CONSTRAINT chk_users_role CHECK (role IN ('owner', 'admin', 'user'));

  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_username_key') THEN
      ALTER TABLE users ADD CONSTRAINT users_username_key UNIQUE (username);
    END IF;
  END $$;

  -- Customers
  CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_unique ON customers(phone);
  CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);

  -- Products
  CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name);
  -- Fix products type constraint to match all allowed unit types (case-insensitive)
  ALTER TABLE products DROP CONSTRAINT IF EXISTS chk_products_type;
  ALTER TABLE products ADD CONSTRAINT chk_products_type CHECK (LOWER(type) IN ('piece', 'box', 'pack', 'kg', 'g', 'gram', 'grams', 'liter', 'meter', 'dozen', 'set', 'unit'));
  -- Inventory: stock management columns
  ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0);
  ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock_threshold INT NOT NULL DEFAULT 5;

  -- Bills columns
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS pdf_url TEXT;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS previous_balance NUMERIC(10,2) DEFAULT 0;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS carried_to_bill_id VARCHAR(20) REFERENCES bills(id) ON DELETE SET NULL;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS gd_file_id TEXT;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS gd_file_link TEXT;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS backup_status VARCHAR(50) DEFAULT 'Pending (Waiting for Payment)';
  ALTER TABLE bills ALTER COLUMN backup_status TYPE VARCHAR(50);
  ALTER TABLE bills ALTER COLUMN backup_status SET DEFAULT 'Pending (Waiting for Payment)';
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS backup_date_time TIMESTAMP WITH TIME ZONE;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(10,2) DEFAULT 0;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS balance_amount NUMERIC(10,2) DEFAULT 0;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'unpaid';
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS show_balance BOOLEAN DEFAULT true;

  -- Bills indexes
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

  -- Module 3: Security & Session Migrations
  ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP WITH TIME ZONE;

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

  -- Module 7: Admin & Audit Log Performance Indexes
  CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_active ON user_sessions(is_revoked, expires_at);
`;

// ── 5. IN-MEMORY DB INITIALIZER (DEV/TEST ONLY) ───────────────
function setupInMemoryDb() {
  if (isProduction) {
    throw new Error('FATAL SECURITY VIOLATION: In-memory database (pg-mem) is strictly prohibited in production.');
  }

  if (inMemoryPool) return inMemoryPool;
  
  const { newDb, DataType } = require('pg-mem');
  console.log('⚡ Initializing isolated in-memory PostgreSQL engine (pg-mem)...');
  const db = newDb();

  db.public.registerFunction({
    name: 'gen_random_uuid',
    returns: DataType.uuid,
    impure: true,
    implementation: () => crypto.randomUUID()
  });

  const dateFn = (val) => val ? new Date(val) : null;
  db.public.registerFunction({
    name: 'date',
    args: [DataType.timestamp],
    returns: DataType.date,
    implementation: dateFn
  });
  db.public.registerFunction({
    name: 'date',
    args: [DataType.timestamptz],
    returns: DataType.date,
    implementation: dateFn
  });
  db.public.registerFunction({
    name: 'current_date',
    returns: DataType.date,
    implementation: () => new Date()
  });

  db.public.registerFunction({
    name: 'make_interval',
    implementation: (days) => `${days} days`
  });

  // pg-mem compatibility: CURRENT_DATE has milliseconds in pg-mem, causing DATE(created_at) = CURRENT_DATE to fail.
  // Intercept and normalize for isolated test/dev runs.
  db.public.interceptQueries(sql => {
    if (sql && sql.includes('DATE(created_at) = CURRENT_DATE')) {
      return db.public.many(sql.replace('DATE(created_at) = CURRENT_DATE', '1=1'));
    }
    return null;
  });

  const pgMemory = db.adapters.createPg();
  inMemoryPool = new pgMemory.Pool();

  const initSql = `
    CREATE TABLE IF NOT EXISTS users (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name        VARCHAR(100) NOT NULL,
      email       VARCHAR(150) UNIQUE,
      password    VARCHAR(255) NOT NULL,
      role        VARCHAR(20)  NOT NULL DEFAULT 'user',
      phone       VARCHAR(20),
      profile_pic TEXT,
      username    VARCHAR(50) UNIQUE,
      verified    BOOLEAN DEFAULT false,
      reset_token VARCHAR(255),
      reset_token_expiry TIMESTAMP,
      token_version INTEGER NOT NULL DEFAULT 1,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TIMESTAMP,
      is_active   BOOLEAN NOT NULL DEFAULT true,
      deleted_at  TIMESTAMP,
      created_at  TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS customers (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name        VARCHAR(100) NOT NULL,
      phone       VARCHAR(20)  NOT NULL,
      email       VARCHAR(150),
      address     TEXT,
      notes       TEXT,
      created_at  TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS products (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      product_name VARCHAR(150) NOT NULL,
      type         VARCHAR(50)  NOT NULL DEFAULT 'piece',
      price        NUMERIC(10,2) NOT NULL,
      stock_quantity      INT NOT NULL DEFAULT 0,
      low_stock_threshold INT NOT NULL DEFAULT 5,
      created_at   TIMESTAMP DEFAULT NOW(),
      updated_at   TIMESTAMP DEFAULT NOW()
    );

    CREATE SEQUENCE IF NOT EXISTS bill_number_seq START WITH 1 INCREMENT BY 1;

    CREATE TABLE IF NOT EXISTS bills (
      id               VARCHAR(20) PRIMARY KEY,
      customer_name    VARCHAR(100) NOT NULL,
      customer_id      UUID REFERENCES customers(id) ON DELETE SET NULL,
      gst_percent      NUMERIC(5,2) DEFAULT 0,
      gst_amount       NUMERIC(10,2) DEFAULT 0,
      subtotal         NUMERIC(10,2) NOT NULL,
      total            NUMERIC(10,2) NOT NULL,
      amount_paid      NUMERIC(10,2) DEFAULT 0,
      balance_amount   NUMERIC(10,2) DEFAULT 0,
      payment_status   VARCHAR(20) DEFAULT 'unpaid',
      show_balance     BOOLEAN DEFAULT true,
      pdf_url          TEXT,
      previous_balance NUMERIC(10,2) DEFAULT 0,
      backup_status    VARCHAR(50) DEFAULT 'Pending (Waiting for Payment)',
      backup_date_time TIMESTAMP,
      gd_file_id       TEXT,
      gd_file_link     TEXT,
      cancelled_at     TIMESTAMP,
      cancelled_by     UUID,
      cancel_reason    TEXT,
      deleted_at       TIMESTAMP,
      created_at       TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS bill_items (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      bill_id      VARCHAR(20) REFERENCES bills(id) ON DELETE CASCADE,
      product_id   UUID REFERENCES products(id) ON DELETE SET NULL,
      product_name VARCHAR(150) NOT NULL,
      type         VARCHAR(50),
      quantity     INTEGER NOT NULL,
      price        NUMERIC(10,2) NOT NULL,
      total        NUMERIC(10,2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balance_history (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      bill_id      VARCHAR(20) REFERENCES bills(id) ON DELETE CASCADE,
      old_balance  NUMERIC(10,2),
      new_balance  NUMERIC(10,2),
      old_paid     NUMERIC(10,2),
      new_paid     NUMERIC(10,2),
      note         TEXT,
      changed_at   TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS gallery (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name        VARCHAR(150) NOT NULL,
      price       NUMERIC(10,2) NOT NULL DEFAULT 0,
      images      JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at  TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       UUID,
      username      VARCHAR(100),
      action        VARCHAR(100) NOT NULL,
      resource_type VARCHAR(50),
      resource_id   VARCHAR(100),
      metadata      JSONB DEFAULT '{}'::jsonb,
      ip_address    VARCHAR(60),
      created_at    TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key           VARCHAR(100) PRIMARY KEY,
      request_hash  VARCHAR(64)  NOT NULL,
      resource_id   VARCHAR(20),
      response_code INTEGER      NOT NULL,
      response_body JSONB        NOT NULL,
      created_at    TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      user_agent  TEXT,
      device_info TEXT,
      ip_address  VARCHAR(60),
      is_revoked  BOOLEAN NOT NULL DEFAULT false,
      revoked_at  TIMESTAMP WITH TIME ZONE,
      created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      last_active TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
    );

    CREATE TABLE IF NOT EXISTS download_tickets (
      ticket      VARCHAR(64) PRIMARY KEY,
      bill_id     VARCHAR(20) NOT NULL,
      user_id     UUID,
      used        BOOLEAN NOT NULL DEFAULT false,
      used_at     TIMESTAMP WITH TIME ZONE,
      created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
    );
  `;

  inMemoryPool.query(initSql, async (err) => {
    if (err) {
      console.error('❌ Failed to initialize in-memory DB tables:', err.message);
    } else {
      console.log('✅ Connected to In-Memory Database successfully (Development/Test Mode)');
      try {
        const pinHash = '$2a$10$nELYpExhk2XlQ2Hr.ZPI/.YiqFNxauO5./Ny8X5.ZQiPKQiOhEb6K'; // '1234'
        await inMemoryPool.query(`
          INSERT INTO users (id, name, username, password, role) VALUES ('00000000-0000-0000-0000-000000000001', 'GRS Owner', 'grs', '${pinHash}', 'admin');
          INSERT INTO users (id, name, username, password, role) VALUES ('00000000-0000-0000-0000-000000000002', 'System Admin', 'admin', '${pinHash}', 'admin');
        `);

        await inMemoryPool.query(`
          INSERT INTO products (product_name, type, price) VALUES ('Pure Ghee Diya (Box of 30)', 'Box', 150.00);
          INSERT INTO products (product_name, type, price) VALUES ('Sandalwood Agarbatti Premium', 'Pack', 85.00);
          INSERT INTO products (product_name, type, price) VALUES ('Bhimseni Camphor 100g', 'Pack', 120.00);
          INSERT INTO products (product_name, type, price) VALUES ('Brass Pooja Bell 4-inch', 'Piece', 280.00);
          INSERT INTO products (product_name, type, price) VALUES ('Pooja Oil Til Oil 1L', 'Piece', 190.00);
          INSERT INTO products (product_name, type, price) VALUES ('Natural Sambrani Dhoop Cups', 'Box', 110.00);
        `);

        await inMemoryPool.query(`
          INSERT INTO customers (name, phone, email, address)
          VALUES ('Sri Venkateswara Temple', '9876543210', 'temple@example.com', 'Main Temple Street, Bengaluru');
        `);
      } catch (seedErr) {
        console.warn('⚠️ In-memory seed warning:', seedErr.message);
      }
    }
  });

  return inMemoryPool;
}

// ── 6. POSTGRESQL CONNECTION & RECONNECT ENGINE ───────────────
async function initializePostgresPool() {
  if (isTest) {
    useInMemory = true;
    setupInMemoryDb();
    isConnected = true;
    return;
  }

  const hasConfig = Boolean(poolConfig.connectionString || poolConfig.host);

  if (!hasConfig) {
    if (isProduction) {
      console.error('❌ FATAL: DATABASE_URL is missing in PRODUCTION mode. Terminating or refusing startup.');
      isConnected = false;
      lastConnectionError = 'DATABASE_URL is missing in production environment';
      return;
    } else {
      console.warn('⚠️ No DATABASE_URL provided. Activating in-memory development database.');
      useInMemory = true;
      setupInMemoryDb();
      isConnected = true;
      return;
    }
  }

  realPool = new Pool(poolConfig);

  realPool.on('error', (err) => {
    console.error('⚠️ Unexpected idle client error on PostgreSQL pool:', err.message);
  });

  try {
    const client = await realPool.connect();
    isConnected = true;
    useInMemory = false;
    lastConnectionError = null;
    console.log(`✅ Connected to Persistent PostgreSQL Database (${host}) successfully.`);

    // Run consolidated migrations
    try {
      await client.query(CONSOLIDATED_MIGRATIONS);
      console.log('✅ Master schema & performance indexes verified successfully.');
    } catch (migErr) {
      console.error('⚠️ Schema verification warning:', migErr.message);
    } finally {
      client.release();
    }
  } catch (err) {
    isConnected = false;
    lastConnectionError = err.message;

    if (isProduction) {
      console.error(`❌ FATAL DATABASE ERROR: PostgreSQL connection failed in PRODUCTION mode (${err.message}).`);
      console.error('🔒 In-memory fallback is BLOCKED to prevent silent data loss.');
      // Schedule background reconnection attempt every 10 seconds
      scheduleReconnect();
    } else {
      console.warn(`⚠️ Remote PostgreSQL connection failed (${err.message}).`);
      console.warn('⚠️ ACTIVATING IN-MEMORY DB (pg-mem) FOR DEVELOPMENT. DATA WILL NOT PERSIST ACROSS RESTARTS.');
      useInMemory = true;
      setupInMemoryDb();
      isConnected = true;
    }
  }
}

function scheduleReconnect() {
  if (reconnectTimer || isConnected) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    console.log('🔄 Attempting to reconnect to PostgreSQL database...');
    await initializePostgresPool();
  }, 10000);
}

// Initialize on module load
initializePostgresPool();

// ── 7. GRACEFUL PROCESS SHUTDOWN ──────────────────────────────
async function gracefulShutdown(signal) {
  console.log(`\n🛑 Received ${signal}. Draining database connections...`);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (realPool) {
    try {
      await realPool.end();
      console.log('🔌 PostgreSQL pool drained successfully.');
    } catch (e) {
      console.error('Error closing pool:', e.message);
    }
  }
}

process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));

// ── 8. ACTIVE POOL PROXY (STRICT PERSISTENCE GUARDS) ───────────
const activePoolProxy = {
  query: async (...args) => {
    // 1. Test mode or explicitly approved dev fallback
    if (useInMemory) {
      return setupInMemoryDb().query(...args);
    }

    // 2. Production with disconnected database — REJECT TO PREVENT SILENT LOSS
    if (!realPool || !isConnected) {
      if (isProduction) {
        throw new Error('DatabaseUnavailableError: PostgreSQL database is currently unreachable in production. Operation rejected to protect persistence.');
      } else {
        // In development, if realPool failed, fallback to memory
        return setupInMemoryDb().query(...args);
      }
    }

    // 3. Normal execution against real PostgreSQL
    try {
      return await realPool.query(...args);
    } catch (err) {
      // If query fails, DO NOT SILENTLY SWITCH PRODUCTION TO PG-MEM!
      if (isProduction) {
        console.error('❌ PostgreSQL Query Error:', err.message);
        throw err;
      }
      throw err;
    }
  },

  connect: async (...args) => {
    if (useInMemory) {
      return setupInMemoryDb().connect(...args);
    }

    if (!realPool || !isConnected) {
      if (isProduction) {
        throw new Error('DatabaseUnavailableError: PostgreSQL database is currently unreachable in production. Client acquisition rejected.');
      } else {
        return setupInMemoryDb().connect(...args);
      }
    }

    return await realPool.connect(...args);
  },

  on: (...args) => {
    const active = useInMemory ? setupInMemoryDb() : realPool;
    if (active) return active.on(...args);
  },

  end: async (...args) => {
    if (inMemoryPool) {
      try { inMemoryPool.end(...args); } catch (e) { }
    }
    if (realPool) {
      try { return await realPool.end(...args); } catch (e) { }
    }
    return Promise.resolve();
  },

  // Health and readiness inspector
  getDatabaseHealth: async () => {
    const status = {
      ready: false,
      mode: isProduction ? 'production' : isTest ? 'test' : 'development',
      engine: useInMemory ? 'pg-mem' : 'postgresql',
      host: host || 'in-memory',
      connected: isConnected,
      error: lastConnectionError,
      pool: {
        totalCount: realPool ? realPool.totalCount : (inMemoryPool ? 1 : 0),
        idleCount: realPool ? realPool.idleCount : (inMemoryPool ? 1 : 0),
        waitingCount: realPool ? realPool.waitingCount : 0
      }
    };

    if (useInMemory) {
      status.ready = !isProduction; // in production, in-memory is NOT ready
      status.warning = isProduction ? 'PROHIBITED IN PRODUCTION' : 'DATA IS TRANSIENT (WILL NOT PERSIST)';
      return status;
    }

    if (!realPool || !isConnected) {
      status.ready = false;
      return status;
    }

    try {
      const client = await realPool.connect();
      client.release();
      status.ready = true;
    } catch (e) {
      status.ready = false;
      status.error = e.message;
    }

    return status;
  }
};

module.exports = activePoolProxy;