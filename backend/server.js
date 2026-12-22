const express     = require('express');
const cors        = require('cors');
const helmet      = require('helmet');
const rateLimit   = require('express-rate-limit');
const path        = require('path');
require('dotenv').config();

// ── ENVIRONMENT VARIABLE VALIDATION (Security) ─────
// CRITICAL: Never run with a missing or default JWT secret.
// Set JWT_SECRET in your .env or Render environment variables.
if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Server cannot start securely.');
  process.exit(1);
}
const recommendedEnv = ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY'];
const missingEnv = recommendedEnv.filter(key => !process.env[key]);
if (missingEnv.length > 0) {
  console.warn(`⚠️ Warning: Some environment variables are not set:\n   ${missingEnv.join('\n   ')}\nFalling back to local in-memory database / offline mode.`);
}

const app = express();

// ── SECURITY: Trust first proxy (required for Render / nginx) ──
// Enables correct client IP detection for rate limiting behind a reverse proxy.
app.set('trust proxy', 1);

// ── Observability: Request Correlation ID ──────────
const requestId = require('./middleware/requestId');
app.use(requestId);

// ── SECURITY: Helmet (secure HTTP headers) ─────────
// CSP uses 'unsafe-inline'/'unsafe-eval' and scriptSrcAttr 'unsafe-inline' because
// the monolithic frontend embeds inline scripts and inline event attributes
// (e.g., onfocus/onclick). Tighten these once migrated to external event listeners.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:    ["'self'"],
      scriptSrc:     ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://fonts.googleapis.com'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc:      ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc:       ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc:        ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc:    ["'self'", 'http://localhost:*', 'http://127.0.0.1:*', 'https://grb-billing.onrender.com', 'https://*.supabase.co'],
      frameSrc:      ["'none'"],
      objectSrc:     ["'none'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  },
  hsts: process.env.NODE_ENV === 'production',
  crossOriginEmbedderPolicy: false
}));

// ── SECURITY: CORS ─────────────────────────────────
const allowedOrigins = [
  'https://grb-billing.onrender.com',
  'https://grsumanth.github.io',
  'http://localhost:5000'
];

const isLocalOrigin = (origin) => {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (/^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/.test(origin)) return true;
  return false;
};

app.use(cors({
  origin: function(origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || isLocalOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));

// ── Observability: Structured Logging with Correlation ID ─
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const rawUrl = req.originalUrl || req.url;
    const safeUrl = rawUrl.replace(/([?&](?:token|ticket|pin|password)=)[^&]*/gi, '$1[REDACTED]');
    const logData = {
      timestamp: new Date().toISOString(),
      requestId: req.id,
      method: req.method,
      url: safeUrl,
      status: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress
    };
    console.log(JSON.stringify(logData));
  });
  next();
});

// ── SECURITY: Rate Limiting (general API) ──────────
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 600, // 600 requests per 15 min (calibrated for active in-store billing terminals)
  message: { success: false, error: 'Too many requests. Please try again later.', code: 'RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test'
});
app.use('/api', generalLimiter);

// ── SECURITY: Auth Rate Limiting (strict) ──────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15, // max 15 attempts per 15 min
  message: { success: false, error: 'Too many login attempts. Please wait 15 minutes.', code: 'RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test'
});

// ── SECURITY: Ticket / Public PDF Rate Limiting ────
const ticketLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, error: 'Too many ticket requests. Please wait.', code: 'RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test'
});

// ── Body Parser ────────────────────────────────────
app.use(express.json({ limit: '5mb' })); // increased for profile pic base64
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// ── Serve Frontend with Cache Control (PWA & Scalability) ──
app.use(express.static(path.join(__dirname, '../frontend'), {
  maxAge: '1d', // Default cache for versioned assets
  setHeaders: (res, filePath) => {
    const normalized = filePath.replace(/\\/g, '/');
    if (normalized.endsWith('/sw.js') || normalized.endsWith('sw.js')) {
      // Service worker must never be cached to ensure instant update discovery
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
    } else if (normalized.endsWith('manifest.json') || normalized.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (normalized.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache'); // HTML files revalidate
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400'); // CSS, JS, images, icons
    }
  }
}));

// ── Auth Routes (public + rate limited) ────────────
app.use('/api/auth/login',   authLimiter);
app.use('/api/auth/signup',  authLimiter);
app.use('/api/auth/refresh', authLimiter);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/v1/auth/login',   authLimiter);
app.use('/api/v1/auth/signup',  authLimiter);
app.use('/api/v1/auth/refresh', authLimiter);
app.use('/api/v1/auth', require('./routes/auth'));

// ── PDF Route (public) ─────────────────────────────
app.use('/api/bills/ticket', ticketLimiter);
app.use('/api/bills', require('./routes/pdf'));
app.use('/api/v1/bills/ticket', ticketLimiter);
app.use('/api/v1/bills', require('./routes/pdf'));

// ── Protected API Routes ───────────────────────────
const auth = require('./middleware/auth');
app.use('/api/bills',     auth, require('./routes/bills'));
app.use('/api/customers', auth, require('./routes/customers'));
app.use('/api/products',  auth, require('./routes/products'));
app.use('/api/reports',   auth, require('./routes/reports'));
app.use('/api/profile',   auth, require('./routes/profile'));
app.use('/api/gallery',   auth, require('./routes/gallery'));

// ── API Version 1 Aliases (Mobile & Ecosystem Readiness) ─
app.use('/api/v1/bills',     auth, require('./routes/bills'));
app.use('/api/v1/customers', auth, require('./routes/customers'));
app.use('/api/v1/products',  auth, require('./routes/products'));
app.use('/api/v1/reports',   auth, require('./routes/reports'));
app.use('/api/v1/profile',   auth, require('./routes/profile'));
app.use('/api/v1/gallery',   auth, require('./routes/gallery'));

// ── Module 7: Admin-only management API ────────────────────────────────
const adminOnly = require('./middleware/adminOnly');
app.use('/api/admin',    auth, adminOnly, require('./routes/admin'));
app.use('/api/v1/admin', auth, adminOnly, require('./routes/admin'));

// ── Health Check — Liveliness Probe (public) ────────
app.get('/api/health', async (req, res) => {
  const start = Date.now();
  const dbModule = require('./db');
  let dbInfo = { status: 'unhealthy', latency: null, engine: 'unknown' };

  try {
    const dbStart = Date.now();
    const healthData = await dbModule.getDatabaseHealth();
    dbInfo.latency = `${Date.now() - dbStart}ms`;
    dbInfo.engine = healthData.engine;
    dbInfo.mode = healthData.mode;
    dbInfo.status = healthData.ready ? 'healthy' : 'unhealthy';
    if (healthData.warning) dbInfo.warning = healthData.warning;
    if (healthData.error) dbInfo.error = healthData.error;
  } catch (err) {
    dbInfo.status = `unhealthy: ${err.message}`;
  }

  const memory = process.memoryUsage();
  res.json({
    status: dbInfo.status === 'healthy' ? 'ok' : 'degraded',
    app: 'GRB Billing',
    timestamp: new Date().toISOString(),
    uptime: `${Math.floor(process.uptime())}s`,
    database: dbInfo,
    system: {
      memory: {
        rss: `${Math.round(memory.rss / 1024 / 1024 * 100) / 100} MB`,
        heapTotal: `${Math.round(memory.heapTotal / 1024 / 1024 * 100) / 100} MB`,
        heapUsed: `${Math.round(memory.heapUsed / 1024 / 1024 * 100) / 100} MB`
      },
      nodeVersion: process.version,
      platform: process.platform
    },
    responseTime: `${Date.now() - start}ms`
  });
});

// ── Database Readiness Probe (public) ─────────────────
// Returns HTTP 200 if database is fully ready for reads/writes.
// Returns HTTP 503 if database is disconnected or running in-memory in production.
const readinessHandler = async (req, res) => {
  const start = Date.now();
  const dbModule = require('./db');
  
  try {
    const health = await dbModule.getDatabaseHealth();
    if (!health.ready) {
      return res.status(503).json({
        ready: false,
        error: process.env.NODE_ENV === 'production' ? 'Database service unavailable' : (health.error || 'Database unavailable or prohibited engine in production'),
        engine: health.engine,
        mode: health.mode,
        pool: health.pool,
        responseTime: `${Date.now() - start}ms`
      });
    }

    return res.status(200).json({
      ready: true,
      engine: health.engine,
      mode: health.mode,
      pool: health.pool,
      host: process.env.NODE_ENV === 'production' ? '[redacted]' : health.host,
      warning: health.warning || null,
      responseTime: `${Date.now() - start}ms`
    });
  } catch (err) {
    return res.status(503).json({
      ready: false,
      error: process.env.NODE_ENV === 'production' ? 'Database readiness check failed' : err.message,
      responseTime: `${Date.now() - start}ms`
    });
  }
};

app.get('/api/health/ready', readinessHandler);
app.get('/api/ready', readinessHandler);
app.get('/api/v1/health', (req, res) => res.redirect(307, '/api/health'));
app.get('/api/v1/ready', readinessHandler);
app.get('/api/v1/health/ready', readinessHandler);

// ── Serve Admin Dashboard with SPA Fallback (Production Build) ──
const adminDistPath = path.join(__dirname, '../admin-dashboard/dist');
const fs = require('fs');
if (fs.existsSync(adminDistPath)) {
  app.use('/admin', express.static(adminDistPath));
  app.get('/admin', (req, res) => {
    res.sendFile(path.join(adminDistPath, 'index.html'));
  });
  app.get('/admin/*', (req, res) => {
    res.sendFile(path.join(adminDistPath, 'index.html'));
  });
}

// ── 404 Handler for API ────────────────────────────
app.use(['/api/*', '/api/v1/*'], (req, res) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found.',
    code: 'NOT_FOUND',
    requestId: req.id
  });
});

// ── Global Error Handler (must be last) ────────────
const errorHandler = require('./middleware/errorHandler');
app.use(errorHandler);

// ── Fallback → serve login page ────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// ── Start Server ───────────────────────────────────
if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, () => {
    console.log(`🚀  GRB Billing running at http://localhost:${PORT}`);
  });

  // Start background Google Drive backup worker
  const { initBackupWorker } = require('./googleDriveHelper');
  initBackupWorker();


  // ── Graceful shutdown ──────────────────────────────
  const handleShutdown = (signal) => {
    console.log(`\n${signal} received. Shutting down server gracefully...`);
    server.close(() => {
      console.log('Server closed.');
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err.message);
    // Don't crash on transient network errors or database timeouts/connection issues
    if (['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNABORTED'].includes(err.code) || 
        err.message.toLowerCase().includes('timeout') || 
        err.message.toLowerCase().includes('connection')) {
      console.warn('⚠️ Transient network/database error caught, server continues running.');
      return;
    }
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Rejection:', reason instanceof Error ? reason.message : String(reason));
    // Don't crash on transient network rejections or database timeouts/connection issues
    if (reason instanceof Error && 
        (['ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(reason.code) || 
         reason.message.toLowerCase().includes('timeout') || 
         reason.message.toLowerCase().includes('connection'))) {
      console.warn('⚠️ Transient database rejection caught, server continues running.');
      return;
    }
    process.exit(1);
  });
}

module.exports = app;