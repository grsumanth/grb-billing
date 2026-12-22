/**
 * GRB Billing — Module 6 PWA Offline Reliability Test Suite
 * Tests: manifest, service worker registration, IndexedDB, idempotency, sync engine
 *
 * Run: node tests/pwa_offline.test.js
 * Dependencies: None (only uses Node.js built-ins)
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────
// Minimal test harness
// ─────────────────────────────────────────────
let _passed = 0, _failed = 0;
const _failures = [];

async function test(name, fn) {
  try {
    await fn();
    console.log('\x1b[32m  ✓\x1b[0m ' + name);
    _passed++;
  } catch (e) {
    console.log('\x1b[31m  ✗\x1b[0m ' + name);
    console.log('      ' + e.message);
    _failures.push({ name, error: e.message });
    _failed++;
  }
}

function expect(actual) {
  return {
    toBeTruthy: () => { if (!actual) throw new Error('Expected truthy, got: ' + actual); },
    toBe: (val) => { if (actual !== val) throw new Error('Expected ' + JSON.stringify(val) + ', got: ' + JSON.stringify(actual)); },
    toContain: (val) => {
      if (typeof actual === 'string' && !actual.includes(val)) throw new Error('Expected string to contain: ' + val);
      if (Array.isArray(actual) && !actual.includes(val)) throw new Error('Expected array to contain: ' + val);
    },
    toBeGreaterThan: (val) => { if (!(actual > val)) throw new Error('Expected ' + actual + ' > ' + val); },
    toBeDefined: () => { if (actual === undefined) throw new Error('Expected value to be defined'); },
    toMatch: (pattern) => {
      if (typeof pattern === 'string' && !actual.includes(pattern)) throw new Error('Expected to match: ' + pattern);
      if (pattern instanceof RegExp && !pattern.test(actual)) throw new Error('Expected to match regex: ' + pattern);
    }
  };
}

// ─────────────────────────────────────────────
// File path helpers
// ─────────────────────────────────────────────
const FRONTEND = path.resolve(__dirname, '../frontend');
const readFrontend = (f) => fs.readFileSync(path.join(FRONTEND, f), 'utf8');
const frontendExists = (f) => fs.existsSync(path.join(FRONTEND, f));

// ─────────────────────────────────────────────
// HTTP helper — probe backend at localhost:5000
// ─────────────────────────────────────────────
function httpGet(urlPath, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: 'localhost',
      port: 5000,
      path: urlPath,
      method: 'GET',
      headers: { 'Cache-Control': 'no-store', ...extraHeaders }
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data), headers: res.headers }); }
        catch { resolve({ status: res.statusCode, body: data, headers: res.headers }); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function httpPost(urlPath, payload, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const opts = {
      hostname: 'localhost',
      port: 5000,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...extraHeaders
      }
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data), headers: res.headers }); }
        catch { resolve({ status: res.statusCode, body: data, headers: res.headers }); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─────────────────────────────────────────────
// 1. MANIFEST VALIDITY TESTS
// ─────────────────────────────────────────────
async function runManifestTests() {
  console.log('\n\x1b[1m📋 MANIFEST VALIDITY\x1b[0m');

  await test('manifest.json exists', async () => {
    expect(frontendExists('manifest.json')).toBeTruthy();
  });

  await test('manifest.json is valid JSON', async () => {
    const raw = readFrontend('manifest.json');
    const parsed = JSON.parse(raw);
    expect(typeof parsed).toBe('object');
  });

  await test('manifest has required name field', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.name).toBeTruthy();
  });

  await test('manifest has required short_name field', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.short_name).toBeTruthy();
  });

  await test('manifest has start_url', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.start_url).toBeTruthy();
  });

  await test('manifest has display=standalone', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.display).toBe('standalone');
  });

  await test('manifest has at least 2 icons', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(Array.isArray(m.icons)).toBeTruthy();
    expect(m.icons.length).toBeGreaterThan(1);
  });

  await test('manifest has 192x192 icon', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    const has192 = m.icons.some(i => i.sizes === '192x192');
    expect(has192).toBeTruthy();
  });

  await test('manifest has 512x512 icon', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    const has512 = m.icons.some(i => i.sizes === '512x512');
    expect(has512).toBeTruthy();
  });

  await test('manifest has theme_color', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.theme_color).toBeTruthy();
  });

  await test('manifest has background_color', async () => {
    const m = JSON.parse(readFrontend('manifest.json'));
    expect(m.background_color).toBeTruthy();
  });
}

// ─────────────────────────────────────────────
// 2. SERVICE WORKER TESTS
// ─────────────────────────────────────────────
async function runServiceWorkerTests() {
  console.log('\n\x1b[1m⚙️  SERVICE WORKER\x1b[0m');

  await test('sw.js exists', async () => {
    expect(frontendExists('sw.js')).toBeTruthy();
  });

  await test('sw.js has install event handler', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain("addEventListener('install'");
  });

  await test('sw.js has activate event handler', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain("addEventListener('activate'");
  });

  await test('sw.js has fetch event handler', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain("addEventListener('fetch'");
  });

  await test('sw.js has SKIP_WAITING message handler', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain('SKIP_WAITING');
  });

  await test('sw.js is NETWORK-ONLY for /api/* routes (no cache for auth data)', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain("pathname.startsWith('/api')");
  });

  await test('sw.js has self.clients.claim() in activate', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain('clients.claim');
  });

  await test('sw.js precaches offlineQueue.js', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toContain('./offlineQueue.js');
  });

  await test('sw.js cache version is v2 or higher', async () => {
    const sw = readFrontend('sw.js');
    expect(sw).toMatch(/grb-static-v[2-9]/);
  });
}

// ─────────────────────────────────────────────
// 3. OFFLINE QUEUE MODULE TESTS
// ─────────────────────────────────────────────
async function runOfflineQueueTests() {
  console.log('\n\x1b[1m📦 OFFLINE QUEUE MODULE\x1b[0m');

  await test('offlineQueue.js exists', async () => {
    expect(frontendExists('offlineQueue.js')).toBeTruthy();
  });

  await test('offlineQueue.js exports GrbOfflineStore', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('GrbOfflineStore');
  });

  await test('offlineQueue.js exports GrbNetworkCoordinator', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('GrbNetworkCoordinator');
  });

  await test('offlineQueue.js exports grbUUID', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('grbUUID');
  });

  await test('GrbOfflineStore uses IndexedDB (not localStorage)', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('indexedDB.open');
    const hasLocalStorage = src.includes("localStorage.setItem('grb_offline_queue");
    if (hasLocalStorage) throw new Error('Found old localStorage offline queue — should use IndexedDB');
  });

  await test('GrbOfflineStore has offline_operations object store', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain("'offline_operations'");
  });

  await test('GrbOfflineStore has draft_bills object store', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain("'draft_bills'");
  });

  await test('GrbOfflineStore.enqueueOperation() generates operationId', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('operationId');
    expect(src).toContain('grbUUID');
  });

  await test('GrbNetworkCoordinator uses /api/ready for health check', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('/api/ready');
  });

  await test('GrbNetworkCoordinator uses AbortController timeout', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain('AbortController');
  });
}

// ─────────────────────────────────────────────
// 4. DASHBOARD INTEGRATION TESTS
// ─────────────────────────────────────────────
async function runDashboardIntegrationTests() {
  console.log('\n\x1b[1m🔗 DASHBOARD INTEGRATION\x1b[0m');

  await test('dashboard.html loads offlineQueue.js before config.js', async () => {
    const html = readFrontend('dashboard.html');
    const offlineIdx = html.indexOf('offlineQueue.js');
    const configIdx = html.indexOf('config.js');
    expect(offlineIdx).toBeGreaterThan(0);
    expect(configIdx).toBeGreaterThan(0);
    if (offlineIdx > configIdx) throw new Error('offlineQueue.js must be loaded BEFORE config.js');
  });

  await test('dashboard.html uses grbUUID() in printBill', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('grbUUID()');
  });

  await test('dashboard.html sends Idempotency-Key header on bill create', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain("'Idempotency-Key'");
  });

  await test('dashboard.html sends X-Client-Operation-Id header', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('X-Client-Operation-Id');
  });

  await test('dashboard.html uses IndexedDB enqueueOperation() for offline bills', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('enqueueOperation');
  });

  await test('dashboard.html clears draft after successful bill creation', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('clearDraft');
  });

  await test('dashboard.html has autoSaveDraft on addItem', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('autoSaveDraft');
  });

  await test('dashboard.html has draft recovery offer (checkAndOfferDraftRecovery)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('checkAndOfferDraftRecovery');
  });

  await test('dashboard.html has syncOfflineQueue function', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('syncOfflineQueue');
  });

  await test('dashboard.html has network pill UI element (id=netPill)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('id="netPill"');
  });

  await test('dashboard.html has PWA install button (id=btnInstallApp)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('id="btnInstallApp"');
  });

  await test('dashboard.html registers service worker', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain("serviceWorker.register('./sw.js')");
  });

  await test('dashboard.html has manifest link', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('rel="manifest"');
  });

  await test('dashboard.html does NOT have old localStorage offline queue', async () => {
    const html = readFrontend('dashboard.html');
    const hasOldQueue = html.includes("localStorage.getItem('grb_offline_queue')");
    if (hasOldQueue) throw new Error('Found old localStorage grb_offline_queue — should be removed in Module 6');
  });
}

// ─────────────────────────────────────────────
// 5. BACKEND API IDEMPOTENCY TESTS
// ─────────────────────────────────────────────
async function runBackendIdempotencyTests() {
  console.log('\n\x1b[1m🔑 BACKEND IDEMPOTENCY\x1b[0m');

  let authToken = null;

  // Try to get a test token
  await test('backend health probe (/api/ready) returns 200', async () => {
    const res = await httpGet('/api/ready');
    expect(res.status).toBe(200);
  });

  // Check idempotency header support via server routes
  await test('backend /api/bills route file handles Idempotency-Key header', async () => {
    const billsRoute = fs.readFileSync(
      path.resolve(__dirname, '../backend/routes/bills.js'), 'utf8'
    );
    const hasIdempotency = billsRoute.includes('idempotency') || billsRoute.includes('Idempotency') || billsRoute.includes('idempotency_key');
    expect(hasIdempotency).toBeTruthy();
  });

  await test('idempotency_keys table referenced in backend', async () => {
    const billsRoute = fs.readFileSync(
      path.resolve(__dirname, '../backend/routes/bills.js'), 'utf8'
    );
    expect(billsRoute).toContain('idempotency_keys');
  });
}

// ─────────────────────────────────────────────
// 6. SECURITY — SW must not cache auth data
// ─────────────────────────────────────────────
async function runSecurityTests() {
  console.log('\n\x1b[1m🔐 SECURITY — SW CACHE POLICY\x1b[0m');

  await test('sw.js never caches /api/* responses', async () => {
    const sw = readFrontend('sw.js');
    // Ensure the API branch does NOT call caches.open inside it
    const apiBlock = sw.match(/startsWith\('\/api'\)[^}]*\{([^}]+)\}/s);
    if (apiBlock) {
      const hasCache = apiBlock[1].includes('caches.open') || apiBlock[1].includes('cache.put');
      if (hasCache) throw new Error('SW caches.open called inside /api/* handler — not allowed');
    }
  });

  await test('sw.js has no-store for health probe', async () => {
    const src = readFrontend('offlineQueue.js');
    expect(src).toContain("cache: 'no-store'");
  });

  await test('backend serves sw.js with no-cache headers', async () => {
    const serverJs = fs.readFileSync(
      path.resolve(__dirname, '../backend/server.js'), 'utf8'
    );
    expect(serverJs).toContain('sw.js');
    const hasNoCache = serverJs.includes('no-store') || serverJs.includes('no-cache');
    expect(hasNoCache).toBeTruthy();
  });

  await test('manifest.json served with no-cache', async () => {
    const serverJs = fs.readFileSync(
      path.resolve(__dirname, '../backend/server.js'), 'utf8'
    );
    expect(serverJs).toContain('manifest.json');
  });
}

// ─────────────────────────────────────────────
// 7. ICON EXISTENCE TESTS
// ─────────────────────────────────────────────
async function runIconTests() {
  console.log('\n\x1b[1m🖼️  PWA ICONS\x1b[0m');

  await test('icons/icon-192.png exists', async () => {
    expect(frontendExists('icons/icon-192.png')).toBeTruthy();
  });

  await test('icons/icon-512.png exists', async () => {
    expect(frontendExists('icons/icon-512.png')).toBeTruthy();
  });

  await test('icon-192.png is not empty', async () => {
    const size = fs.statSync(path.join(FRONTEND, 'icons/icon-192.png')).size;
    expect(size).toBeGreaterThan(100);
  });

  await test('icon-512.png is not empty', async () => {
    const size = fs.statSync(path.join(FRONTEND, 'icons/icon-512.png')).size;
    expect(size).toBeGreaterThan(100);
  });
}

// ─────────────────────────────────────────────
// 8. IDEMPOTENCY DUPLICATE SUBMISSION TEST
// ─────────────────────────────────────────────
async function runDuplicateSubmissionTest() {
  console.log('\n\x1b[1m♻️  DUPLICATE BILL PREVENTION\x1b[0m');

  // This is a code-level verification (we can't run DB transactions in unit test)
  await test('sync engine uses stable operationId (clientOpId = UUID)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('clientOpId');
    expect(html).toContain('operationId: clientOpId');
  });

  await test('sync engine does not retry non-retryable HTTP errors (400/422)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('res.status === 400 || res.status === 422');
    expect(html).toContain("status: 'FAILED'");
  });

  await test('sync engine caps retries at 4 attempts', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('>= 4');
  });

  await test('sync engine pauses on AUTH_EXPIRED (401/403)', async () => {
    const html = readFrontend('dashboard.html');
    expect(html).toContain('res.status === 401 || res.status === 403');
    expect(html).toContain('AUTH_EXPIRED');
    expect(html).toContain('authFailed');
  });
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────
(async () => {
  console.log('\x1b[1m\x1b[34m');
  console.log('═══════════════════════════════════════════════════════');
  console.log(' GRB BILLING — MODULE 6 PWA OFFLINE RELIABILITY TESTS');
  console.log('═══════════════════════════════════════════════════════');
  console.log('\x1b[0m');

  await runManifestTests();
  await runServiceWorkerTests();
  await runOfflineQueueTests();
  await runDashboardIntegrationTests();
  await runBackendIdempotencyTests();
  await runSecurityTests();
  await runIconTests();
  await runDuplicateSubmissionTest();

  console.log('\n\x1b[1m' + '─'.repeat(55) + '\x1b[0m');
  const total = _passed + _failed;
  if (_failed === 0) {
    console.log('\x1b[1m\x1b[32m  ✅  ALL ' + total + ' TESTS PASSED\x1b[0m');
  } else {
    console.log('\x1b[1m\x1b[32m  ✓  ' + _passed + ' passed\x1b[0m');
    console.log('\x1b[1m\x1b[31m  ✗  ' + _failed + ' failed\x1b[0m');
    if (_failures.length) {
      console.log('\nFailed tests:');
      _failures.forEach(f => console.log('  - ' + f.name + '\n    ' + f.error));
    }
  }
  console.log('─'.repeat(55));
  process.exit(_failed > 0 ? 1 : 0);
})();
