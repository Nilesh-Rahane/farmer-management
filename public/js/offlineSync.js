/**
 * Farm Ledger - Offline Farmer Mode & IndexedDB Synchronization Engine
 * 
 * Provides:
 * 1. Safe offline storage in IndexedDB (Attendance, Expenses, Draft Crop Sales)
 * 2. Automatic synchronization when internet is restored
 * 3. Idempotent sync with unique transaction IDs to prevent duplicates
 * 4. Conflict detection & review interface (never silently overwrite)
 * 5. Visual statuses: Pending, Syncing, Synced, Failed, Conflict
 * 6. Resilient persistence across page refreshes and browser restarts
 * 7. Secure authentication enforcement
 */

const OfflineSync = (() => {
  const DB_NAME = 'FarmLedgerOfflineDB';
  const DB_VERSION = 1;
  const STORE_PENDING = 'pending_entries';
  const STORE_CACHE = 'metadata_cache';

  let db = null;
  let isSyncing = false;
  let simulatedOffline = false;

  // Initialize IndexedDB
  const initDB = () => {
    return new Promise((resolve, reject) => {
      if (db) return resolve(db);
      if (!window.indexedDB) {
        console.warn('IndexedDB is not supported in this browser. Offline mode unavailable.');
        return resolve(null);
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (e) => {
        const database = e.target.result;

        // Pending & synced transaction entries
        if (!database.objectStoreNames.contains(STORE_PENDING)) {
          const store = database.createObjectStore(STORE_PENDING, { keyPath: 'clientTxId' });
          store.createIndex('farmerId', 'farmerId', { unique: false });
          store.createIndex('type', 'type', { unique: false });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }

        // Cache for workers, crops, farm metadata
        if (!database.objectStoreNames.contains(STORE_CACHE)) {
          database.createObjectStore(STORE_CACHE, { keyPath: 'key' });
        }
      };

      request.onsuccess = (e) => {
        db = e.target.result;
        resolve(db);
      };

      request.onerror = (e) => {
        console.error('IndexedDB open error:', e.target.error);
        reject(e.target.error);
      };
    });
  };

  // Safe Transaction Helper
  const getStore = async (storeName, mode = 'readonly') => {
    const database = await initDB();
    if (!database) return null;
    const tx = database.transaction(storeName, mode);
    return tx.objectStore(storeName);
  };

  // Network State
  const isOnline = () => {
    if (simulatedOffline) return false;
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine;
    }
    return true;
  };

  const toggleSimulatedOffline = (forceState) => {
    simulatedOffline = typeof forceState === 'boolean' ? forceState : !simulatedOffline;
    updateUI();
    if (isOnline()) {
      autoSyncPending();
    }
    return simulatedOffline;
  };

  // Generate unique transaction ID
  const generateTxId = (type) => {
    const prefix = type ? `tx_${type.slice(0, 3)}` : 'tx';
    const rand = Math.random().toString(36).substring(2, 9);
    return `${prefix}_${Date.now()}_${rand}`;
  };

  // Current logged in farmer
  const getLoggedInFarmerId = () => {
    const user = API.getUser();
    return (user && user.role === 'farmer') ? user._id : null;
  };

  // ----------------------------------------------------
  // RECORDING OFFLINE ENTRIES
  // ----------------------------------------------------

  const recordEntry = async ({ type, data, displayTitle, displaySubtitle }) => {
    const farmerId = getLoggedInFarmerId();
    if (!farmerId) {
      throw new Error('You must be signed in as a farmer to record farm entries.');
    }

    const clientTxId = generateTxId(type);
    const entry = {
      clientTxId,
      type,
      data,
      farmerId,
      displayTitle: displayTitle || `${type.toUpperCase()} Record`,
      displaySubtitle: displaySubtitle || new Date().toLocaleDateString(),
      status: 'pending', // 'pending' | 'syncing' | 'synced' | 'failed' | 'conflict'
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      errorMessage: null,
      conflictDetails: null,
      existingRecord: null,
    };

    const store = await getStore(STORE_PENDING, 'readwrite');
    if (!store) {
      throw new Error('Offline storage is unavailable.');
    }

    await new Promise((resolve, reject) => {
      const req = store.put(entry);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    updateUI();

    // Trigger toast in App if available
    if (window.App && App.showToast) {
      App.showToast(
        `[Offline Mode] Saved ${entry.displayTitle} locally. Will sync when online.`,
        'info'
      );
    }

    return entry;
  };

  const recordOfflineAttendance = async (attendanceData, workerName) => {
    return recordEntry({
      type: 'attendance',
      data: attendanceData,
      displayTitle: `Worker Attendance: ${workerName || 'Worker'}`,
      displaySubtitle: `${attendanceData.date} | ${attendanceData.status.toUpperCase()} | ₹${attendanceData.customWageRate || 'Daily Wage'}`,
    });
  };

  const recordOfflineExpense = async (expenseData) => {
    return recordEntry({
      type: 'expense',
      data: expenseData,
      displayTitle: `Farm Expense: ${expenseData.category}`,
      displaySubtitle: `₹${expenseData.amount} | ${expenseData.cropName || 'General Farm'} | ${expenseData.date || 'Today'}`,
    });
  };

  const recordOfflineSale = async (saleData) => {
    // Note: Per requirement 10, receipt files are NOT stored offline unless securely supported.
    // Receipts are stripped, and the sale is recorded as a Draft Crop Sale.
    const sanitizedSaleData = {
      ...saleData,
      isDraft: true,
      receiptUrl: '',
      receiptFileId: null,
      receiptOriginalName: '',
      receiptMimeType: '',
      receiptSize: 0,
      notes: (saleData.notes ? saleData.notes + ' ' : '') + '[Draft Created Offline]',
    };

    return recordEntry({
      type: 'sale',
      data: sanitizedSaleData,
      displayTitle: `Draft Crop Sale: ${sanitizedSaleData.cropName}`,
      displaySubtitle: `${sanitizedSaleData.quantity} ${sanitizedSaleData.unit || 'quintal'} @ ₹${sanitizedSaleData.unitPrice} (Draft)`,
    });
  };

  // ----------------------------------------------------
  // QUERYING & STATUS
  // ----------------------------------------------------

  const getAllEntries = async () => {
    const farmerId = getLoggedInFarmerId();
    if (!farmerId) return [];

    const store = await getStore(STORE_PENDING, 'readonly');
    if (!store) return [];

    return new Promise((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => {
        const all = req.result || [];
        // Filter by current farmer to ensure strict user privacy
        const filtered = all.filter((item) => item.farmerId === farmerId);
        // Sort descending by created date
        filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        resolve(filtered);
      };
      req.onerror = () => resolve([]);
    });
  };

  const getPendingEntries = async () => {
    const all = await getAllEntries();
    return all.filter((item) => item.status === 'pending' || item.status === 'failed');
  };

  const getConflictEntries = async () => {
    const all = await getAllEntries();
    return all.filter((item) => item.status === 'conflict');
  };

  const updateEntryStatus = async (clientTxId, updates) => {
    const store = await getStore(STORE_PENDING, 'readwrite');
    if (!store) return;

    return new Promise((resolve, reject) => {
      const getReq = store.get(clientTxId);
      getReq.onsuccess = () => {
        const item = getReq.result;
        if (!item) return resolve();
        const updated = {
          ...item,
          ...updates,
          updatedAt: new Date().toISOString(),
        };
        const putReq = store.put(updated);
        putReq.onsuccess = () => resolve(updated);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  };

  const deleteEntry = async (clientTxId) => {
    const store = await getStore(STORE_PENDING, 'readwrite');
    if (!store) return;

    return new Promise((resolve, reject) => {
      const req = store.delete(clientTxId);
      req.onsuccess = () => {
        updateUI();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
  };

  const clearSyncedEntries = async () => {
    const all = await getAllEntries();
    const synced = all.filter((i) => i.status === 'synced');
    for (const item of synced) {
      await deleteEntry(item.clientTxId);
    }
    updateUI();
  };

  // ----------------------------------------------------
  // METADATA CACHE (WORKERS & CROPS)
  // ----------------------------------------------------

  const cacheMetadata = async (key, data) => {
    const farmerId = getLoggedInFarmerId();
    if (!farmerId) return;

    const fullKey = `${farmerId}_${key}`;
    const store = await getStore(STORE_CACHE, 'readwrite');
    if (!store) return;

    return new Promise((resolve) => {
      const req = store.put({ key: fullKey, data, cachedAt: new Date().toISOString() });
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
  };

  const getCachedMetadata = async (key) => {
    const farmerId = getLoggedInFarmerId();
    if (!farmerId) return null;

    const fullKey = `${farmerId}_${key}`;
    const store = await getStore(STORE_CACHE, 'readonly');
    if (!store) return null;

    return new Promise((resolve) => {
      const req = store.get(fullKey);
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => resolve(null);
    });
  };

  // ----------------------------------------------------
  // SYNCHRONIZATION ENGINE
  // ----------------------------------------------------

  const syncPendingEntries = async () => {
    if (isSyncing) return { success: false, message: 'Sync already in progress' };
    if (!isOnline()) return { success: false, message: 'Internet offline. Cannot sync.' };

    const farmerId = getLoggedInFarmerId();
    if (!farmerId || !API.getToken()) {
      return { success: false, message: 'Authentication required to sync records.' };
    }

    const pending = await getPendingEntries();
    if (pending.length === 0) {
      updateUI();
      return { success: true, count: 0, message: 'All offline records are already synchronized.' };
    }

    isSyncing = true;
    updateUI();

    // Mark items as 'syncing'
    for (const item of pending) {
      await updateEntryStatus(item.clientTxId, { status: 'syncing' });
    }
    updateUI();

    try {
      // Send batch to backend
      const payload = pending.map((item) => ({
        clientTxId: item.clientTxId,
        type: item.type,
        data: item.data,
      }));

      const response = await API.farmer.syncOfflineBatch(payload);
      const results = response.results || [];

      let syncedCount = 0;
      let conflictCount = 0;
      let failedCount = 0;

      for (const res of results) {
        if (res.status === 'synced') {
          syncedCount++;
          await updateEntryStatus(res.clientTxId, {
            status: 'synced',
            syncedAt: new Date().toISOString(),
            record: res.record,
            errorMessage: null,
          });
        } else if (res.status === 'conflict') {
          conflictCount++;
          await updateEntryStatus(res.clientTxId, {
            status: 'conflict',
            conflictType: res.conflictType,
            conflictDetails: res.message,
            existingRecord: res.existingRecord,
            pendingRecord: res.pendingRecord,
          });
        } else {
          failedCount++;
          await updateEntryStatus(res.clientTxId, {
            status: 'failed',
            errorMessage: res.message || 'Synchronization failed',
          });
        }
      }

      if (window.App && App.showToast) {
        if (conflictCount > 0) {
          App.showToast(
            `Sync finished: ${syncedCount} synced, ${conflictCount} conflicts detected! Click "Review Conflicts" to resolve.`,
            'warning'
          );
        } else if (syncedCount > 0) {
          App.showToast(`Successfully synchronized ${syncedCount} offline record(s) with MongoDB!`, 'success');
        } else if (failedCount > 0) {
          App.showToast(`Sync failed for ${failedCount} record(s). Records preserved offline.`, 'error');
        }
      }

      // Refresh farmer dashboard and tables if farmer is currently active
      if (window.Farmer && typeof Farmer.refreshCurrentView === 'function') {
        Farmer.refreshCurrentView();
      }

      return {
        success: true,
        syncedCount,
        conflictCount,
        failedCount,
        results,
      };
    } catch (err) {
      console.error('Batch sync failure:', err);
      // Revert items to failed status so they are safely preserved
      for (const item of pending) {
        await updateEntryStatus(item.clientTxId, {
          status: 'failed',
          errorMessage: err.message || 'Network connection lost during sync',
        });
      }
      if (window.App && App.showToast) {
        App.showToast(`Offline synchronization error: ${err.message}. Data preserved.`, 'error');
      }
      return { success: false, message: err.message };
    } finally {
      isSyncing = false;
      updateUI();
    }
  };

  // Conflict Resolution
  const resolveConflict = async (clientTxId, resolution) => {
    // resolution: 'overwrite' | 'keep_server' | 'save_copy'
    if (!isOnline()) {
      if (window.App && App.showToast) {
        App.showToast('Internet connection is required to resolve conflicts with MongoDB.', 'warning');
      }
      return;
    }

    const store = await getStore(STORE_PENDING, 'readonly');
    if (!store) return;

    const entry = await new Promise((resolve) => {
      const req = store.get(clientTxId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });

    if (!entry) return;

    try {
      const res = await API.farmer.resolveConflict({
        clientTxId,
        type: entry.type,
        resolution,
        data: entry.data,
      });

      if (res.success) {
        if (resolution === 'keep_server') {
          // Discard local offline entry
          await deleteEntry(clientTxId);
        } else {
          // Mark resolved & synced
          await updateEntryStatus(clientTxId, {
            status: 'synced',
            syncedAt: new Date().toISOString(),
            conflictDetails: null,
            existingRecord: null,
          });
        }

        if (window.App && App.showToast) {
          App.showToast(`Conflict resolved: ${resolution.replace('_', ' ')} applied.`, 'success');
        }

        // Close conflict modal
        if (window.App && App.closeModal) {
          App.closeModal('modal-sync-conflict-review');
        }

        // Refresh views
        if (window.Farmer && typeof Farmer.refreshCurrentView === 'function') {
          Farmer.refreshCurrentView();
        }

        updateUI();
      }
    } catch (err) {
      if (window.App && App.showToast) {
        App.showToast(`Conflict resolution failed: ${err.message}`, 'error');
      }
    }
  };

  // Auto-sync when network is restored
  const autoSyncPending = async () => {
    if (!isOnline()) return;
    const pending = await getPendingEntries();
    if (pending.length > 0) {
      console.log(`[OfflineSync] Network restored. Synchronizing ${pending.length} pending record(s)...`);
      await syncPendingEntries();
    }
  };

  // ----------------------------------------------------
  // UI PRESENTATION & WIDGET UPDATES
  // ----------------------------------------------------

  const updateUI = async () => {
    const pill = document.getElementById('offline-status-pill');
    const textEl = document.getElementById('network-status-text');
    const badgeEl = document.getElementById('offline-pending-badge');
    const dotEl = pill ? pill.querySelector('.status-indicator-dot') : null;

    const online = isOnline();
    const entries = await getAllEntries();
    const pendingCount = entries.filter((i) => i.status === 'pending' || i.status === 'failed').length;
    const conflictCount = entries.filter((i) => i.status === 'conflict').length;

    if (pill) {
      pill.classList.remove('online', 'offline', 'syncing', 'has-conflicts');

      if (isSyncing) {
        pill.classList.add('syncing');
        if (textEl) textEl.textContent = 'Syncing...';
      } else if (!online) {
        pill.classList.add('offline');
        if (textEl) textEl.textContent = simulatedOffline ? 'Offline (Test)' : 'Offline';
      } else if (conflictCount > 0) {
        pill.classList.add('has-conflicts');
        if (textEl) textEl.textContent = 'Conflict';
      } else {
        pill.classList.add('online');
        if (textEl) textEl.textContent = 'Online';
      }
    }

    if (badgeEl) {
      if (conflictCount > 0) {
        badgeEl.style.display = 'inline-block';
        badgeEl.className = 'sync-count-badge badge-conflict';
        badgeEl.textContent = `${conflictCount} conflict${conflictCount > 1 ? 's' : ''}`;
      } else if (pendingCount > 0) {
        badgeEl.style.display = 'inline-block';
        badgeEl.className = 'sync-count-badge badge-pending';
        badgeEl.textContent = `${pendingCount} pending`;
      } else {
        badgeEl.style.display = 'none';
      }
    }

    // Refresh Sync Center table if modal is open
    renderSyncCenterModal();
  };

  const renderSyncCenterModal = async () => {
    const listContainer = document.getElementById('offline-sync-entries-list');
    if (!listContainer) return;

    const entries = await getAllEntries();
    const online = isOnline();

    const countPending = entries.filter((e) => e.status === 'pending').length;
    const countSyncing = entries.filter((e) => e.status === 'syncing').length;
    const countSynced = entries.filter((e) => e.status === 'synced').length;
    const countFailed = entries.filter((e) => e.status === 'failed').length;
    const countConflict = entries.filter((e) => e.status === 'conflict').length;

    // Update KPI counters
    const kpiPending = document.getElementById('sync-kpi-pending');
    const kpiConflict = document.getElementById('sync-kpi-conflict');
    const kpiSynced = document.getElementById('sync-kpi-synced');
    const kpiFailed = document.getElementById('sync-kpi-failed');

    if (kpiPending) kpiPending.textContent = countPending + countSyncing;
    if (kpiConflict) kpiConflict.textContent = countConflict;
    if (kpiSynced) kpiSynced.textContent = countSynced;
    if (kpiFailed) kpiFailed.textContent = countFailed;

    const toggleBtn = document.getElementById('btn-toggle-offline-mode');
    if (toggleBtn) {
      toggleBtn.innerHTML = simulatedOffline
        ? '<i class="fas fa-toggle-on text-danger"></i> Disable Offline Simulation'
        : '<i class="fas fa-toggle-off text-muted"></i> Simulate Offline Mode';
    }

    const syncAllBtn = document.getElementById('btn-sync-all-now');
    if (syncAllBtn) {
      syncAllBtn.disabled = !online || isSyncing || (countPending === 0 && countFailed === 0);
      syncAllBtn.innerHTML = isSyncing
        ? '<i class="fas fa-spinner fa-spin"></i> Syncing with MongoDB...'
        : '<i class="fas fa-cloud-arrow-up"></i> Sync All Pending';
    }

    if (entries.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state py-5 text-center">
          <i class="fas fa-cloud-check text-success fa-3x mb-3"></i>
          <h4>All Farm Records Synchronized</h4>
          <p class="text-muted">No pending offline entries in IndexedDB. New records created without internet will appear here.</p>
        </div>
      `;
      return;
    }

    let html = `
      <div class="table-responsive">
        <table class="table table-hover sync-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Type</th>
              <th>Record Details</th>
              <th>Recorded At</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
    `;

    entries.forEach((item) => {
      let statusBadge = '';
      if (item.status === 'pending') {
        statusBadge = '<span class="status-pill-badge badge-pending"><i class="fas fa-clock"></i> Pending</span>';
      } else if (item.status === 'syncing') {
        statusBadge = '<span class="status-pill-badge badge-syncing"><i class="fas fa-spinner fa-spin"></i> Syncing</span>';
      } else if (item.status === 'synced') {
        statusBadge = '<span class="status-pill-badge badge-synced"><i class="fas fa-check-circle"></i> Synced</span>';
      } else if (item.status === 'conflict') {
        statusBadge = '<span class="status-pill-badge badge-conflict"><i class="fas fa-triangle-exclamation"></i> Conflict</span>';
      } else {
        statusBadge = '<span class="status-pill-badge badge-failed"><i class="fas fa-circle-xmark"></i> Failed</span>';
      }

      const typeIcon = item.type === 'attendance' ? 'fa-clipboard-user text-primary' : item.type === 'expense' ? 'fa-receipt text-danger' : 'fa-wheat-awn text-success';

      html += `
        <tr>
          <td>${statusBadge}</td>
          <td><i class="fas ${typeIcon}"></i> <strong>${item.type.toUpperCase()}</strong></td>
          <td>
            <div class="sync-item-title">${item.displayTitle}</div>
            <div class="sync-item-sub text-muted">${item.displaySubtitle}</div>
            ${item.errorMessage ? `<div class="text-danger small mt-1"><i class="fas fa-info-circle"></i> ${item.errorMessage}</div>` : ''}
          </td>
          <td class="small text-muted">${new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}<br>${new Date(item.createdAt).toLocaleDateString()}</td>
          <td>
            <div class="btn-group btn-group-sm">
              ${item.status === 'conflict' ? `
                <button type="button" class="btn btn-warning btn-sm" onclick="OfflineSync.openConflictModal('${item.clientTxId}')">
                  <i class="fas fa-code-compare"></i> Review Conflict
                </button>
              ` : ''}
              ${(item.status === 'failed' || item.status === 'pending') && online ? `
                <button type="button" class="btn btn-primary btn-sm" onclick="OfflineSync.syncSingleEntry('${item.clientTxId}')">
                  <i class="fas fa-rotate"></i> Retry
                </button>
              ` : ''}
              ${item.status === 'synced' ? `
                <button type="button" class="btn btn-outline-secondary btn-sm" onclick="OfflineSync.deleteEntry('${item.clientTxId}')" title="Remove from offline log">
                  <i class="fas fa-trash-can"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    });

    html += `
          </tbody>
        </table>
      </div>
    `;

    listContainer.innerHTML = html;
  };

  const syncSingleEntry = async (clientTxId) => {
    if (!isOnline()) {
      if (window.App && App.showToast) App.showToast('Cannot sync while offline.', 'warning');
      return;
    }
    const store = await getStore(STORE_PENDING, 'readonly');
    if (!store) return;

    const entry = await new Promise((resolve) => {
      const req = store.get(clientTxId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });

    if (!entry) return;

    await updateEntryStatus(clientTxId, { status: 'syncing' });
    updateUI();

    try {
      const response = await API.farmer.syncOfflineBatch([
        { clientTxId: entry.clientTxId, type: entry.type, data: entry.data },
      ]);
      const res = (response.results && response.results[0]) || {};

      if (res.status === 'synced') {
        await updateEntryStatus(clientTxId, {
          status: 'synced',
          syncedAt: new Date().toISOString(),
          record: res.record,
          errorMessage: null,
        });
        if (window.App && App.showToast) App.showToast('Record successfully synchronized with MongoDB!', 'success');
      } else if (res.status === 'conflict') {
        await updateEntryStatus(clientTxId, {
          status: 'conflict',
          conflictType: res.conflictType,
          conflictDetails: res.message,
          existingRecord: res.existingRecord,
          pendingRecord: res.pendingRecord,
        });
        if (window.App && App.showToast) App.showToast('Conflict detected. Please review and resolve.', 'warning');
      } else {
        await updateEntryStatus(clientTxId, {
          status: 'failed',
          errorMessage: res.message || 'Sync failed',
        });
        if (window.App && App.showToast) App.showToast(`Sync failed: ${res.message}`, 'error');
      }
    } catch (err) {
      await updateEntryStatus(clientTxId, {
        status: 'failed',
        errorMessage: err.message,
      });
      if (window.App && App.showToast) App.showToast(`Sync error: ${err.message}`, 'error');
    } finally {
      updateUI();
    }
  };

  const openConflictModal = async (clientTxId) => {
    const store = await getStore(STORE_PENDING, 'readonly');
    if (!store) return;

    const entry = await new Promise((resolve) => {
      const req = store.get(clientTxId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });

    if (!entry || !entry.existingRecord) {
      if (window.App && App.showToast) App.showToast('Conflict details not available.', 'error');
      return;
    }

    const modal = document.getElementById('modal-sync-conflict-review');
    const container = document.getElementById('conflict-comparison-content');
    if (!modal || !container) return;

    const existing = entry.existingRecord;
    const pending = entry.pendingRecord || entry.data;

    let serverHtml = '';
    let offlineHtml = '';

    if (entry.type === 'attendance') {
      serverHtml = `
        <div class="diff-card server-version">
          <h5><i class="fas fa-database text-primary"></i> MongoDB Server Record</h5>
          <div class="diff-row"><span class="diff-label">Status:</span> <span class="badge bg-secondary">${existing.status}</span></div>
          <div class="diff-row"><span class="diff-label">Hours:</span> <strong>${existing.hoursWorked} hrs</strong></div>
          <div class="diff-row"><span class="diff-label">Daily Wage:</span> <strong class="text-success">₹${existing.dailyWage}</strong></div>
          <div class="diff-row"><span class="diff-label">Field:</span> ${existing.cropField || 'General'}</div>
          <div class="diff-row"><span class="diff-label">Activity:</span> ${existing.activity || 'Labor'}</div>
          <div class="diff-row"><span class="diff-label">Notes:</span> <em>${existing.notes || 'None'}</em></div>
          <div class="diff-row text-muted small mt-2">Saved: ${new Date(existing.updatedAt || existing.createdAt).toLocaleString()}</div>
        </div>
      `;
      offlineHtml = `
        <div class="diff-card offline-version">
          <h5><i class="fas fa-mobile-screen-button text-warning"></i> Offline Device Record</h5>
          <div class="diff-row"><span class="diff-label">Status:</span> <span class="badge bg-warning text-dark">${pending.status}</span></div>
          <div class="diff-row"><span class="diff-label">Hours:</span> <strong>${pending.hoursWorked || 8} hrs</strong></div>
          <div class="diff-row"><span class="diff-label">Daily Wage:</span> <strong class="text-success">₹${pending.dailyWage || pending.customWageRate || 'Auto'}</strong></div>
          <div class="diff-row"><span class="diff-label">Field:</span> ${pending.cropField || 'General'}</div>
          <div class="diff-row"><span class="diff-label">Activity:</span> ${pending.activity || 'Labor'}</div>
          <div class="diff-row"><span class="diff-label">Notes:</span> <em>${pending.notes || 'None'}</em></div>
          <div class="diff-row text-muted small mt-2">Captured: ${new Date(entry.createdAt).toLocaleString()}</div>
        </div>
      `;
    } else if (entry.type === 'expense') {
      serverHtml = `
        <div class="diff-card server-version">
          <h5><i class="fas fa-database text-primary"></i> MongoDB Server Record</h5>
          <div class="diff-row"><span class="diff-label">Category:</span> <strong>${existing.category}</strong></div>
          <div class="diff-row"><span class="diff-label">Amount:</span> <strong class="text-danger">₹${existing.amount}</strong></div>
          <div class="diff-row"><span class="diff-label">Crop:</span> ${existing.cropName}</div>
          <div class="diff-row"><span class="diff-label">Vendor:</span> ${existing.vendor || 'None'}</div>
          <div class="diff-row"><span class="diff-label">Payment Mode:</span> ${existing.paymentMode}</div>
          <div class="diff-row"><span class="diff-label">Desc:</span> ${existing.description || 'None'}</div>
        </div>
      `;
      offlineHtml = `
        <div class="diff-card offline-version">
          <h5><i class="fas fa-mobile-screen-button text-warning"></i> Offline Device Record</h5>
          <div class="diff-row"><span class="diff-label">Category:</span> <strong>${pending.category}</strong></div>
          <div class="diff-row"><span class="diff-label">Amount:</span> <strong class="text-danger">₹${pending.amount}</strong></div>
          <div class="diff-row"><span class="diff-label">Crop:</span> ${pending.cropName}</div>
          <div class="diff-row"><span class="diff-label">Vendor:</span> ${pending.vendor || 'None'}</div>
          <div class="diff-row"><span class="diff-label">Payment Mode:</span> ${pending.paymentMode}</div>
          <div class="diff-row"><span class="diff-label">Desc:</span> ${pending.description || 'None'}</div>
        </div>
      `;
    } else if (entry.type === 'sale') {
      serverHtml = `
        <div class="diff-card server-version">
          <h5><i class="fas fa-database text-primary"></i> MongoDB Server Record</h5>
          <div class="diff-row"><span class="diff-label">Crop:</span> <strong>${existing.cropName}</strong></div>
          <div class="diff-row"><span class="diff-label">Quantity:</span> <strong>${existing.quantity} ${existing.unit}</strong></div>
          <div class="diff-row"><span class="diff-label">Unit Price:</span> ₹${existing.unitPrice}</div>
          <div class="diff-row"><span class="diff-label">Total Revenue:</span> <strong class="text-success">₹${existing.totalRevenue}</strong></div>
          <div class="diff-row"><span class="diff-label">Buyer:</span> ${existing.buyerName || 'Mandi'}</div>
          <div class="diff-row"><span class="diff-label">Status:</span> ${existing.paymentStatus}</div>
        </div>
      `;
      offlineHtml = `
        <div class="diff-card offline-version">
          <h5><i class="fas fa-mobile-screen-button text-warning"></i> Offline Device Record</h5>
          <div class="diff-row"><span class="diff-label">Crop:</span> <strong>${pending.cropName}</strong></div>
          <div class="diff-row"><span class="diff-label">Quantity:</span> <strong>${pending.quantity} ${pending.unit}</strong></div>
          <div class="diff-row"><span class="diff-label">Unit Price:</span> ₹${pending.unitPrice}</div>
          <div class="diff-row"><span class="diff-label">Total Revenue:</span> <strong class="text-success">₹${pending.totalRevenue}</strong></div>
          <div class="diff-row"><span class="diff-label">Buyer:</span> ${pending.buyerName || 'Mandi'}</div>
          <div class="diff-row"><span class="diff-label">Status:</span> ${pending.paymentStatus}</div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="alert alert-warning mb-3">
        <i class="fas fa-triangle-exclamation"></i> <strong>Conflict Notice:</strong> ${entry.conflictDetails || 'A record already exists in MongoDB with different values. Select how you would like to resolve this.'}
      </div>
      <div class="conflict-diff-grid">
        ${serverHtml}
        ${offlineHtml}
      </div>
      <div class="conflict-actions-bar mt-4 d-flex justify-content-end gap-2">
        <button type="button" class="btn btn-outline-danger" onclick="OfflineSync.resolveConflict('${clientTxId}', 'keep_server')">
          <i class="fas fa-xmark"></i> Discard Offline (Keep Server)
        </button>
        <button type="button" class="btn btn-outline-secondary" onclick="OfflineSync.resolveConflict('${clientTxId}', 'save_copy')">
          <i class="fas fa-copy"></i> Keep Both (Save as New Record)
        </button>
        <button type="button" class="btn btn-success" onclick="OfflineSync.resolveConflict('${clientTxId}', 'overwrite')">
          <i class="fas fa-check"></i> Overwrite Server with Offline
        </button>
      </div>
    `;

    if (window.App && App.openModal) {
      App.openModal('modal-sync-conflict-review');
    }
  };

  // ----------------------------------------------------
  // INITIALIZATION & EVENT LISTENERS
  // ----------------------------------------------------

  const init = async () => {
    try {
      await initDB();
    } catch (e) {
      console.error('Failed to init Offline IndexedDB:', e);
    }

    // Window online/offline events
    window.addEventListener('online', () => {
      console.log('[OfflineSync] Network status changed: ONLINE');
      updateUI();
      if (window.App && App.showToast) {
        App.showToast('Internet connection restored. Synchronizing offline entries...', 'info');
      }
      autoSyncPending();
    });

    window.addEventListener('offline', () => {
      console.log('[OfflineSync] Network status changed: OFFLINE');
      updateUI();
      if (window.App && App.showToast) {
        App.showToast('You are working offline. Entries will be stored safely in IndexedDB.', 'warning');
      }
    });

    // Periodic heartbeat sync check every 45s
    setInterval(() => {
      if (isOnline()) {
        autoSyncPending();
      }
    }, 45000);

    // Initial UI update and sync check
    updateUI();
    if (isOnline()) {
      autoSyncPending();
    }
  };

  return {
    init,
    isOnline,
    toggleSimulatedOffline,
    recordOfflineAttendance,
    recordOfflineExpense,
    recordOfflineSale,
    getAllEntries,
    getPendingEntries,
    getConflictEntries,
    syncPendingEntries,
    syncSingleEntry,
    resolveConflict,
    openConflictModal,
    cacheMetadata,
    getCachedMetadata,
    updateUI,
    deleteEntry,
    clearSyncedEntries,
  };
})();

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  OfflineSync.init();
});
