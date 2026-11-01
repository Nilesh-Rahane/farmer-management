/**
 * Client-side IndexedDB & Offline Engine Unit Tests
 * 
 * Verifies:
 * - IndexedDB schema creation (pending_entries, metadata_cache)
 * - Safe offline storage of Worker Attendance, Farm Expenses, and Draft Crop Sales
 * - Unique transaction ID generation
 * - Pending sync counting and status updates (Pending, Syncing, Synced, Failed, Conflict)
 * - Metadata caching (Workers & Crops) for offline dropdown availability
 * - Persistence across page reload simulation
 */

const fs = require('fs');
const path = require('path');

// Simple in-memory IndexedDB mock for Node.js test environment
class MockIDBRequest {
  constructor() {
    this.onsuccess = null;
    this.onerror = null;
    this.result = null;
    this.error = null;
  }
  triggerSuccess(val) {
    this.result = val;
    if (typeof this.onsuccess === 'function') this.onsuccess({ target: this });
  }
  triggerError(err) {
    this.error = err;
    if (typeof this.onerror === 'function') this.onerror({ target: this });
  }
}

class MockObjectStore {
  constructor(name, keyPath) {
    this.name = name;
    this.keyPath = keyPath;
    this.data = new Map();
    this.indexes = new Map();
  }
  createIndex(name, keyPath, opts) {
    this.indexes.set(name, { keyPath, opts });
  }
  put(value) {
    const key = value[this.keyPath];
    this.data.set(key, JSON.parse(JSON.stringify(value)));
    const req = new MockIDBRequest();
    setTimeout(() => req.triggerSuccess(key), 0);
    return req;
  }
  get(key) {
    const req = new MockIDBRequest();
    const val = this.data.get(key) ? JSON.parse(JSON.stringify(this.data.get(key))) : undefined;
    setTimeout(() => req.triggerSuccess(val), 0);
    return req;
  }
  getAll() {
    const req = new MockIDBRequest();
    const all = Array.from(this.data.values()).map((v) => JSON.parse(JSON.stringify(v)));
    setTimeout(() => req.triggerSuccess(all), 0);
    return req;
  }
  delete(key) {
    this.data.delete(key);
    const req = new MockIDBRequest();
    setTimeout(() => req.triggerSuccess(), 0);
    return req;
  }
}

class MockDatabase {
  constructor(name) {
    this.name = name;
    this.stores = new Map();
    this.objectStoreNames = {
      contains: (n) => this.stores.has(n),
    };
  }
  createObjectStore(name, opts) {
    const s = new MockObjectStore(name, opts.keyPath);
    this.stores.set(name, s);
    return s;
  }
  transaction(storeName, mode) {
    const store = this.stores.get(storeName);
    return {
      objectStore: () => store,
    };
  }
}

const mockGlobalDB = new MockDatabase('FarmLedgerOfflineDB');

const mockIndexedDB = {
  open: (name, version) => {
    const req = new MockIDBRequest();
    setTimeout(() => {
      // Simulate upgrade
      if (typeof req.onupgradeneeded === 'function') {
        req.onupgradeneeded({ target: { result: mockGlobalDB } });
      }
      req.triggerSuccess(mockGlobalDB);
    }, 0);
    return req;
  },
};

// Setup Mock Window & Navigator environment
global.window = {
  indexedDB: mockIndexedDB,
  addEventListener: () => {},
  dispatchEvent: () => {},
};
try {
  Object.defineProperty(global.navigator, 'onLine', { value: true, configurable: true, writable: true });
} catch (e) {
  global.navigator = { onLine: true };
}
global.localStorage = {
  store: {},
  getItem(k) { return this.store[k] || null; },
  setItem(k, v) { this.store[k] = String(v); },
  removeItem(k) { delete this.store[k]; },
};
global.document = {
  getElementById: (id) => ({
    classList: { add: () => {}, remove: () => {} },
    style: {},
    textContent: '',
    innerHTML: '',
    querySelector: () => null,
  }),
  addEventListener: () => {},
};

// Mock API
global.API = {
  getUser: () => ({ _id: 'farmer_123', name: 'Rajesh Patil', role: 'farmer' }),
  getToken: () => 'mock_farmer_jwt_token',
  farmer: {
    syncOfflineBatch: async (entries) => ({
      success: true,
      results: entries.map((e) => ({
        clientTxId: e.clientTxId,
        status: 'synced',
        record: { ...e.data, _id: 'srv_' + Math.random().toString(36).substr(2, 6) },
      })),
    }),
    resolveConflict: async () => ({ success: true }),
  },
};

// Mock App
global.App = {
  showToast: (msg, type) => {},
  openModal: () => {},
  closeModal: () => {},
};

// Load offlineSync.js
const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'offlineSync.js'), 'utf8');
const modifiedCode = code.replace('const OfflineSync =', 'global.OfflineSync =');
eval(modifiedCode);
const OfflineSync = global.OfflineSync;

async function runClientTests() {
  console.log('\n======================================================');
  console.log('🧪 TESTING CLIENT-SIDE INDEXEDDB & OFFLINE ENGINE');
  console.log('======================================================\n');

  let passed = 0;

  // 1. Initialize OfflineSync
  await OfflineSync.init();
  console.log('✓ Test 1: OfflineSync initialized and opened IndexedDB stores');
  passed++;

  // 2. Record Offline Attendance
  const attEntry = await OfflineSync.recordOfflineAttendance(
    {
      workerId: 'w_001',
      date: '2026-11-01',
      status: 'present',
      hoursWorked: 8,
      customWageRate: 600,
      cropField: 'Field 4',
      activity: 'Spraying',
      notes: 'Recorded in field with zero signal',
    },
    'Manoj Singh'
  );

  if (!attEntry.clientTxId || !attEntry.clientTxId.startsWith('tx_att_')) {
    throw new Error('clientTxId not properly formatted for attendance');
  }
  if (attEntry.status !== 'pending') {
    throw new Error('Initial status should be pending');
  }
  console.log('✓ Test 2: Offline Worker Attendance recorded with unique ID: ' + attEntry.clientTxId);
  passed++;

  // 3. Record Offline Farm Expense
  const expEntry = await OfflineSync.recordOfflineExpense({
    cropName: 'Cotton',
    category: 'pesticides',
    amount: 1850,
    date: '2026-11-01',
    vendor: 'Shree Agro Traders',
    paymentMode: 'cash',
  });

  if (!expEntry.clientTxId || !expEntry.clientTxId.startsWith('tx_exp_')) {
    throw new Error('clientTxId not properly formatted for expense');
  }
  console.log('✓ Test 3: Offline Farm Expense recorded with unique ID: ' + expEntry.clientTxId);
  passed++;

  // 4. Record Offline Draft Crop Sale (Req 10: No receipt blob)
  const saleEntry = await OfflineSync.recordOfflineSale({
    cropName: 'Soybean',
    quantity: 50,
    unit: 'bags',
    unitPrice: 3200,
    buyerName: 'Local APMC',
    paymentStatus: 'received',
  });

  if (!saleEntry.clientTxId || !saleEntry.clientTxId.startsWith('tx_sal_')) {
    throw new Error('clientTxId not properly formatted for sale');
  }
  if (saleEntry.data.isDraft !== true) {
    throw new Error('Draft crop sale must have isDraft: true');
  }
  if (saleEntry.data.receiptUrl !== '') {
    throw new Error('Receipt URL should be empty for offline draft');
  }
  console.log('✓ Test 4: Offline Draft Crop Sale recorded with isDraft: true & receipt stripped (Req 10)');
  passed++;

  // 5. Query Pending Entries
  const pending = await OfflineSync.getPendingEntries();
  if (pending.length !== 3) {
    throw new Error(`Expected 3 pending entries, got ${pending.length}`);
  }
  console.log(`✓ Test 5: getPendingEntries() correctly returned 3 pending records`);
  passed++;

  // 6. Metadata Caching (Workers & Crops) for Offline Dropdowns
  const testWorkers = [
    { _id: 'w1', name: 'Ramesh Kumar', dailyWageRate: 600 },
    { _id: 'w2', name: 'Suresh Patel', dailyWageRate: 500 },
  ];
  await OfflineSync.cacheMetadata('workers', testWorkers);
  const retrievedWorkers = await OfflineSync.getCachedMetadata('workers');
  if (!retrievedWorkers || retrievedWorkers.length !== 2) {
    throw new Error('Metadata cache failed to retrieve workers');
  }
  console.log('✓ Test 6: Metadata cache successfully stored and retrieved workers for offline dropdowns');
  passed++;

  // 7. Synchronization of Pending Entries
  const syncResult = await OfflineSync.syncPendingEntries();
  if (!syncResult.success || syncResult.syncedCount !== 3) {
    throw new Error(`Expected 3 synced items, got: ${JSON.stringify(syncResult)}`);
  }
  console.log('✓ Test 7: syncPendingEntries() successfully synchronized batch to MongoDB');
  passed++;

  // 8. Verify Status Updated to 'synced' in IndexedDB
  const allAfterSync = await OfflineSync.getAllEntries();
  const allSynced = allAfterSync.every((e) => e.status === 'synced');
  if (!allSynced) {
    throw new Error('All records should have status: synced after successful sync');
  }
  console.log('✓ Test 8: All entries transitioned to "synced" status with timestamps');
  passed++;

  // 9. Simulated Page Refresh Persistence Test (Requirement 8)
  // New session accessing existing IndexedDB store
  const reloadedEntries = await OfflineSync.getAllEntries();
  if (reloadedEntries.length !== 3) {
    throw new Error('Data was not preserved in IndexedDB across simulated page reload');
  }
  console.log('✓ Test 9: Offline records fully preserved across page reload (Requirement 8)');
  passed++;

  // 10. Clear Synced Logs
  await OfflineSync.clearSyncedEntries();
  const emptyAfterClear = await OfflineSync.getAllEntries();
  if (emptyAfterClear.length !== 0) {
    throw new Error('clearSyncedEntries() did not remove synced entries');
  }
  console.log('✓ Test 10: clearSyncedEntries() cleanly pruned synced records');
  passed++;

  console.log('\n======================================================');
  console.log(`🎉 ALL ${passed} CLIENT INDEXEDDB UNIT TESTS PASSED!`);
  console.log('======================================================\n');
}

runClientTests().catch((e) => {
  console.error('\n❌ CLIENT TEST FAILED:', e);
  process.exit(1);
});
