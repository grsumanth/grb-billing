/**
 * GRB Pooja Items & Billing — Progressive Web App Offline Queue & Sync Engine
 * Module 6: IndexedDB, Client Operation IDs, Idempotency & Network Coordinator
 */

const GRB_DB_NAME = 'GRB_OFFLINE_DB';
const GRB_DB_VERSION = 1;

// ── Crypto UUID fallback for environments where crypto.randomUUID may not exist ──
function grbUUID() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

class GrbOfflineStore {
  constructor() {
    this.db = null;
    this.initPromise = this._init();
  }

  async _init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(GRB_DB_NAME, GRB_DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        // Offline bill operations queue
        if (!db.objectStoreNames.contains('offline_operations')) {
          const opStore = db.createObjectStore('offline_operations', { keyPath: 'operationId' });
          opStore.createIndex('status', 'status', { unique: false });
          opStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        // Draft bill auto-save
        if (!db.objectStoreNames.contains('draft_bills')) {
          db.createObjectStore('draft_bills', { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        this.db = event.target.result;
        resolve(this.db);
      };

      request.onerror = (event) => {
        console.error('[GrbOfflineStore] IndexedDB open error:', event.target.error);
        reject(event.target.error);
      };
    });
  }

  async getDB() {
    if (!this.db) await this.initPromise;
    return this.db;
  }

  // ── OPERATIONS QUEUE ──

  async enqueueOperation(op) {
    const db = await this.getDB();
    const opId = op.operationId || grbUUID();
    const operation = {
      operationId: opId,
      type: op.type || 'CREATE_BILL',
      clientOperationId: op.clientOperationId || opId,
      idempotencyKey: op.idempotencyKey || ('offline-bill-' + opId),
      path: op.path || '/bills',
      method: op.method || 'POST',
      payload: op.payload || {},
      createdAt: op.createdAt || new Date().toISOString(),
      status: 'PENDING',
      retryCount: 0,
      lastError: null,
      lastAttempt: null,
      serverBillId: null
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['offline_operations'], 'readwrite');
      const store = tx.objectStore('offline_operations');
      const req = store.put(operation);
      req.onsuccess = () => resolve(operation);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async getPendingOperations() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['offline_operations'], 'readonly');
      const store = tx.objectStore('offline_operations');
      const index = store.index('status');
      const req = index.getAll('PENDING');
      req.onsuccess = () => {
        const sorted = (req.result || []).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        resolve(sorted);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async getAllOperations() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['offline_operations'], 'readonly');
      const store = tx.objectStore('offline_operations');
      const req = store.getAll();
      req.onsuccess = () => {
        const sorted = (req.result || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        resolve(sorted);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async updateOperation(operationId, updates) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['offline_operations'], 'readwrite');
      const store = tx.objectStore('offline_operations');
      const getReq = store.get(operationId);
      getReq.onsuccess = () => {
        if (!getReq.result) return resolve(null);
        const updated = Object.assign({}, getReq.result, updates);
        const putReq = store.put(updated);
        putReq.onsuccess = () => resolve(updated);
        putReq.onerror = (e) => reject(e.target.error);
      };
      getReq.onerror = (e) => reject(e.target.error);
    });
  }

  async deleteOperation(operationId) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['offline_operations'], 'readwrite');
      const store = tx.objectStore('offline_operations');
      const req = store.delete(operationId);
      req.onsuccess = () => resolve(true);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async countPending() {
    const pending = await this.getPendingOperations();
    return pending.length;
  }

  // ── DRAFT BILL PROTECTION ──

  async saveDraft(draftData) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['draft_bills'], 'readwrite');
      const store = tx.objectStore('draft_bills');
      const req = store.put({
        id: 'active_cashier_draft',
        data: draftData,
        updatedAt: new Date().toISOString()
      });
      req.onsuccess = () => resolve(true);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async getDraft() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['draft_bills'], 'readonly');
      const store = tx.objectStore('draft_bills');
      const req = store.get('active_cashier_draft');
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async clearDraft() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['draft_bills'], 'readwrite');
      const store = tx.objectStore('draft_bills');
      const req = store.delete('active_cashier_draft');
      req.onsuccess = () => resolve(true);
      req.onerror = (e) => reject(e.target.error);
    });
  }
}

// ── NETWORK COORDINATOR ──

class GrbNetworkCoordinator {
  constructor(apiBase, onStatusChange) {
    this.apiBase = apiBase || '';
    this.onStatusChange = onStatusChange || (() => {});
    this.status = 'ONLINE';
    this.checkTimer = null;
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('grb_pwa_channel') : null;

    if (this.channel) {
      this.channel.onmessage = (msg) => {
        if (msg.data && msg.data.type === 'NETWORK_STATUS') {
          this._setStatus(msg.data.status, false);
        }
      };
    }

    window.addEventListener('online', () => this.checkConnectivity(true));
    window.addEventListener('offline', () => this._setStatus('OFFLINE', true));

    this.checkConnectivity(false);
    this._startHeartbeat();
  }

  _setStatus(newStatus, broadcast = true) {
    if (this.status !== newStatus) {
      const oldStatus = this.status;
      this.status = newStatus;
      console.log(`[GrbNetwork] Status: ${oldStatus} -> ${newStatus}`);
      this.onStatusChange(this.status, oldStatus);
      if (broadcast && this.channel) {
        this.channel.postMessage({ type: 'NETWORK_STATUS', status: this.status });
      }
    }
  }

  async checkConnectivity(triggeredByEvent = false) {
    if (!navigator.onLine) {
      this._setStatus('OFFLINE');
      return false;
    }

    if (triggeredByEvent && this.status !== 'SYNCING') {
      this._setStatus('CONNECTING');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    try {
      const targetUrl = (this.apiBase ? this.apiBase : '') + '/api/ready';
      const res = await fetch(targetUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        if (this.status !== 'SYNCING') this._setStatus('ONLINE');
        return true;
      } else {
        if (this.status !== 'SYNCING') this._setStatus('SERVER_UNAVAILABLE');
        return false;
      }
    } catch (e) {
      clearTimeout(timeoutId);
      if (this.status !== 'SYNCING') {
        this._setStatus(navigator.onLine ? 'SERVER_UNAVAILABLE' : 'OFFLINE');
      }
      return false;
    }
  }

  _startHeartbeat() {
    if (this.checkTimer) clearInterval(this.checkTimer);
    this.checkTimer = setInterval(() => {
      this.checkConnectivity(false);
    }, 25000);
  }

  destroy() {
    if (this.checkTimer) clearInterval(this.checkTimer);
    if (this.channel) this.channel.close();
  }
}

window.GrbOfflineStore = GrbOfflineStore;
window.GrbNetworkCoordinator = GrbNetworkCoordinator;
window.grbUUID = grbUUID;
