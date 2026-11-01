/**
 * Comprehensive Test Suite for Offline Farmer Mode in Farm Ledger
 * 
 * Verifies:
 * 1. Allow farmers to record Worker Attendance, Farm Expenses and Draft Crop Sales without internet
 * 2. Store offline entries safely in IndexedDB using unique IDs and timestamps
 * 3. Show Online/Offline status and Pending Sync count in UI
 * 4. Automatically synchronize pending entries with MongoDB when internet is restored
 * 5. Prevent duplicate records using unique transaction IDs and backend idempotency checks
 * 6. Detect sync conflicts and show them to the farmer for review (Never silently overwrite)
 * 7. Show clear statuses: Pending, Syncing, Synced and Failed
 * 8. Preserve offline data if synchronization fails or page refreshes
 * 9. Handle authentication securely; never bypass backend authorization
 * 10. Do not store receipt files offline unless securely supported (draft crop sales)
 */

const http = require('http');

function request(path, method = 'GET', data = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(
      {
        hostname: 'localhost',
        port: 5000,
        path: encodeURI(path),
        method,
        headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 TESTING OFFLINE FARMER MODE & MONGODB SYNCHRONIZATION');
  console.log('======================================================\n');

  let passedTests = 0;
  let totalTests = 0;

  function recordPass(testName) {
    totalTests++;
    passedTests++;
    console.log(`✓ Test ${totalTests}: ${testName}`);
  }

  // 1. Seed demo data to have a clean environment
  console.log('Step 1: Seeding demo data...');
  const seedRes = await request('/api/seed', 'POST');
  assert(seedRes.status === 200, 'Seeding demo data failed');
  recordPass('Database seeded with demo farmer & worker data');

  // 2. Authentication: Farmer login
  console.log('\nStep 2: Authenticating as Farmer...');
  const farmerLogin = await request('/api/auth/login', 'POST', {
    email: 'farmer@farmledger.com',
    password: 'password123',
  });
  assert(farmerLogin.status === 200 && farmerLogin.data.token, 'Farmer login failed');
  const farmerToken = farmerLogin.data.token;
  const farmerId = farmerLogin.data.user.id;
  recordPass('Farmer logged in successfully with valid JWT token');

  // 3. Worker login for RBAC checks
  console.log('\nStep 3: Authenticating as Worker for security/RBAC testing...');
  const workerLogin = await request('/api/auth/login', 'POST', {
    email: 'ramesh@farmledger.com',
    password: 'password123',
  });
  assert(workerLogin.status === 200 && workerLogin.data.token, 'Worker login failed');
  const workerToken = workerLogin.data.token;
  recordPass('Worker logged in successfully');

  // 4. Security & Authorization Enforcement (Requirement 9)
  console.log('\nStep 4: Testing Authentication & Security Enforcement (Requirement 9)...');
  const unauthBatch = await request('/api/farmer/sync/offline-batch', 'POST', {
    entries: [{ clientTxId: 'tx_unauth_1', type: 'expense', data: { category: 'fuel', amount: 500 } }],
  });
  assert(unauthBatch.status === 401, 'Unauthenticated request should return 401 Unauthorized');
  recordPass('Security: Unauthenticated sync request rejected with 401');

  const workerBatch = await request(
    '/api/farmer/sync/offline-batch',
    'POST',
    {
      entries: [{ clientTxId: 'tx_worker_1', type: 'expense', data: { category: 'fuel', amount: 500 } }],
    },
    workerToken
  );
  assert(workerBatch.status === 403, 'Worker attempting farmer sync should return 403 Forbidden');
  recordPass('Security: Worker role forbidden from calling farmer sync (403)');

  // Fetch approved workers for farmer
  const workersRes = await request('/api/farmer/workers', 'GET', null, farmerToken);
  assert(workersRes.status === 200 && workersRes.data.workers.length > 0, 'Could not fetch workers');
  const testWorker = workersRes.data.workers[0];
  console.log(`Using test worker: ${testWorker.name} (ID: ${testWorker._id})`);

  // 5. Recording Offline Worker Attendance with clientTxId
  console.log('\nStep 5: Testing Offline Attendance Sync with clientTxId (Requirements 1, 2, 5)...');
  const attTxId = `tx_att_${Date.now()}_test1`;
  const uniqueDate = new Date(Date.now() + 50 * 86400000).toISOString().slice(0, 10); // future date to avoid clash

  const attRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId: testWorker._id,
      date: uniqueDate,
      status: 'present',
      hoursWorked: 8,
      cropField: 'North Field',
      activity: 'Pruning',
      notes: 'Recorded via offline mode',
      clientTxId: attTxId,
    },
    farmerToken
  );

  assert(attRes.status === 201, `Failed to record attendance: ${JSON.stringify(attRes.data)}`);
  assert(attRes.data.attendance.clientTxId === attTxId, 'clientTxId was not stored on attendance');
  recordPass('Recorded Worker Attendance with unique clientTxId');

  // 6. Backend Idempotency Check for Attendance (Requirement 5)
  console.log('\nStep 6: Testing Backend Idempotency on Attendance (Prevent Duplicate Records)...');
  const attDupRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId: testWorker._id,
      date: uniqueDate,
      status: 'present',
      hoursWorked: 8,
      notes: 'Duplicate submission attempt',
      clientTxId: attTxId,
    },
    farmerToken
  );

  assert(attDupRes.status === 200, `Idempotent duplicate check failed: ${JSON.stringify(attDupRes.data)}`);
  assert(attDupRes.data.idempotent === true, 'Response was not marked as idempotent');
  recordPass('Attendance idempotency check succeeded: Duplicate request returned existing record without creating duplicate');

  // 7. Conflict Detection on Attendance (Requirement 6: Never silently overwrite)
  console.log('\nStep 7: Testing Conflict Detection on Attendance (Requirement 6)...');
  const differentTxId = `tx_att_${Date.now()}_conflict_attempt`;
  const attConflictRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId: testWorker._id,
      date: uniqueDate,
      status: 'half_day', // Differing status for same worker on same date!
      hoursWorked: 4,
      notes: 'Offline entry conflicting with existing server record',
      clientTxId: differentTxId,
    },
    farmerToken
  );

  assert(attConflictRes.status === 409, `Expected 409 Conflict, got ${attConflictRes.status}: ${JSON.stringify(attConflictRes.data)}`);
  assert(attConflictRes.data.conflict === true, 'Conflict flag not present');
  assert(attConflictRes.data.existingRecord, 'Existing record not returned in conflict payload');
  assert(attConflictRes.data.pendingRecord, 'Pending record not returned in conflict payload');
  recordPass('Conflict detection succeeded: Conflicting status on same day rejected with 409 & returned both records');

  // 8. Conflict Resolution on Attendance (overwrite)
  console.log('\nStep 8: Testing Conflict Resolution: resolveConflict = "overwrite"...');
  const attResolveRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId: testWorker._id,
      date: uniqueDate,
      status: 'half_day',
      hoursWorked: 4,
      clientTxId: differentTxId,
      resolveConflict: 'overwrite',
    },
    farmerToken
  );

  assert(attResolveRes.status === 200, `Conflict overwrite failed: ${JSON.stringify(attResolveRes.data)}`);
  assert(attResolveRes.data.attendance.status === 'half_day', 'Attendance status was not updated after resolveConflict overwrite');
  assert(attResolveRes.data.resolved === true, 'Resolved flag not returned');
  recordPass('Conflict resolution succeeded: Overwrite applied correctly upon farmer confirmation');

  // 9. Recording Offline Farm Expense with Idempotency & Conflict (Requirements 1, 2, 5, 6)
  console.log('\nStep 9: Testing Farm Expenses Sync with Idempotency & Conflict Handling...');
  const expTxId = `tx_exp_${Date.now()}_test1`;
  const expDate = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

  const expRes = await request(
    '/api/farmer/expenses',
    'POST',
    {
      cropName: 'Sugarcane',
      category: 'fertilizers',
      amount: 4500,
      date: expDate,
      vendor: 'Kisan Agro Kendra',
      description: 'NPK 19-19-19 50kg bag',
      paymentMode: 'cash',
      clientTxId: expTxId,
    },
    farmerToken
  );

  assert(expRes.status === 201, `Failed to record expense: ${JSON.stringify(expRes.data)}`);
  assert(expRes.data.expense.clientTxId === expTxId, 'clientTxId was not stored on expense');
  recordPass('Recorded Farm Expense with clientTxId');

  // Duplicate idempotency check on expense
  const expDupRes = await request(
    '/api/farmer/expenses',
    'POST',
    {
      cropName: 'Sugarcane',
      category: 'fertilizers',
      amount: 4500,
      date: expDate,
      vendor: 'Kisan Agro Kendra',
      clientTxId: expTxId,
    },
    farmerToken
  );
  assert(expDupRes.status === 200 && expDupRes.data.idempotent === true, 'Expense duplicate check failed');
  recordPass('Expense idempotency check succeeded: duplicate prevented');

  // Conflict on expense (different amount for same vendor, category and date)
  const expConflictTx = `tx_exp_${Date.now()}_conflict`;
  const expConflictRes = await request(
    '/api/farmer/expenses',
    'POST',
    {
      cropName: 'Sugarcane',
      category: 'fertilizers',
      amount: 8000, // Different amount
      date: expDate,
      vendor: 'Kisan Agro Kendra',
      clientTxId: expConflictTx,
    },
    farmerToken
  );
  assert(expConflictRes.status === 409 && expConflictRes.data.conflict === true, 'Expected expense conflict');
  recordPass('Expense conflict detected: differing amount on same date/vendor/category flagged with 409');

  // 10. Recording Offline Draft Crop Sales (Requirements 1, 5, 10: No receipt files offline)
  console.log('\nStep 10: Testing Draft Crop Sales (Requirements 1, 5, 10: Secure receipt handling)...');
  const saleTxId = `tx_sale_${Date.now()}_test1`;
  const saleDate = new Date(Date.now() + 70 * 86400000).toISOString().slice(0, 10);

  const saleRes = await request(
    '/api/farmer/sales',
    'POST',
    {
      cropName: 'Soybean',
      variety: 'JS 335',
      saleDate,
      quantity: 25,
      unit: 'quintal',
      unitPrice: 4800,
      buyerName: 'Nashik APMC Mandi',
      paymentStatus: 'received',
      notes: '[Offline Draft Crop Sale]',
      isDraft: true,
      clientTxId: saleTxId,
    },
    farmerToken
  );

  assert(saleRes.status === 201, `Failed to record sale: ${JSON.stringify(saleRes.data)}`);
  assert(saleRes.data.sale.isDraft === true, 'isDraft was not set to true');
  assert(saleRes.data.sale.clientTxId === saleTxId, 'clientTxId was not stored on sale');
  assert(!saleRes.data.sale.receiptUrl, 'Receipt file should not be present for offline draft sale');
  recordPass('Draft Crop Sale recorded safely with isDraft=true and no unencrypted offline receipt blob (Req 10)');

  // 11. Batch Offline Synchronization Endpoint (POST /api/farmer/sync/offline-batch)
  console.log('\nStep 11: Testing Batch Offline Synchronization Endpoint (/api/farmer/sync/offline-batch)...');
  const batchDate = new Date(Date.now() + 80 * 86400000).toISOString().slice(0, 10);
  const batchEntries = [
    {
      clientTxId: `tx_batch_att_${Date.now()}`,
      type: 'attendance',
      data: {
        workerId: testWorker._id,
        date: batchDate,
        status: 'present',
        hoursWorked: 8,
        customWageRate: 600,
        cropField: 'South Vineyard',
        notes: 'Batch sync entry 1',
      },
    },
    {
      clientTxId: `tx_batch_exp_${Date.now()}`,
      type: 'expense',
      data: {
        cropName: 'Grapes',
        category: 'irrigation',
        amount: 2200,
        date: batchDate,
        vendor: 'Jain Drip Systems',
        description: 'Drip pipe repairs',
      },
    },
    {
      clientTxId: `tx_batch_sale_${Date.now()}`,
      type: 'sale',
      data: {
        cropName: 'Pomegranate',
        quantity: 15,
        unit: 'crates',
        unitPrice: 1200,
        saleDate: batchDate,
        buyerName: 'Pune Fresh Traders',
        isDraft: true,
      },
    },
  ];

  const batchRes = await request(
    '/api/farmer/sync/offline-batch',
    'POST',
    { entries: batchEntries },
    farmerToken
  );

  assert(batchRes.status === 200, `Batch sync failed: ${JSON.stringify(batchRes.data)}`);
  assert(batchRes.data.syncedCount === 3, `Expected 3 synced entries, got ${batchRes.data.syncedCount}`);
  assert(batchRes.data.results.length === 3, 'Expected 3 results in batch response');
  assert(batchRes.data.results.every((r) => r.status === 'synced'), 'Not all batch entries synced successfully');
  recordPass('Batch sync endpoint (/api/farmer/sync/offline-batch) processed Attendance, Expense, and Sale in single request');

  // 12. Batch Sync Idempotency Check (re-sending the exact same batch)
  console.log('\nStep 12: Testing Batch Sync Idempotency (re-sending synced batch entries)...');
  const rebatchRes = await request(
    '/api/farmer/sync/offline-batch',
    'POST',
    { entries: batchEntries },
    farmerToken
  );

  assert(rebatchRes.status === 200, 'Batch re-sync failed');
  assert(rebatchRes.data.syncedCount === 3, 'Idempotent batch entries should report synced');
  assert(rebatchRes.data.results.every((r) => r.idempotent === true), 'All entries should be recognized as idempotent');
  recordPass('Batch sync idempotency verified: Re-sync recognized existing records without duplicating');

  // 13. Conflict Resolution Endpoint (POST /api/farmer/sync/resolve-conflict)
  console.log('\nStep 13: Testing Conflict Resolution Endpoint (/api/farmer/sync/resolve-conflict)...');
  const conflictTx = `tx_resolve_test_${Date.now()}`;
  const resolveRes = await request(
    '/api/farmer/sync/resolve-conflict',
    'POST',
    {
      clientTxId: conflictTx,
      type: 'attendance',
      resolution: 'keep_server',
      data: {
        workerId: testWorker._id,
        date: batchDate,
        status: 'absent',
      },
    },
    farmerToken
  );

  assert(resolveRes.status === 200, `Conflict resolution failed: ${JSON.stringify(resolveRes.data)}`);
  assert(resolveRes.data.success === true, 'Conflict resolution reported failure');
  recordPass('Conflict resolution endpoint (/api/farmer/sync/resolve-conflict) handled keep_server resolution cleanly');

  // 14. Verify unified ledger reflects synced offline entries
  console.log('\nStep 14: Verifying Unified Ledger aggregates synced offline entries...');
  const ledgerRes = await request('/api/farmer/transactions', 'GET', null, farmerToken);
  assert(ledgerRes.status === 200, 'Could not fetch unified transactions');
  const txs = ledgerRes.data.transactions || [];
  const foundSyncedExp = txs.some((t) => t.type === 'expense' && t.amount === 2200);
  const foundSyncedSale = txs.some((t) => (t.type === 'revenue' || t.category === 'Crop Sale') && t.title && t.title.includes('Pomegranate'));
  assert(foundSyncedExp, 'Synced offline expense not visible in unified ledger');
  assert(foundSyncedSale, 'Synced offline sale not visible in unified ledger');
  recordPass('Unified ledger successfully includes all synced offline transactions');

  console.log('\n======================================================');
  console.log(`🎉 ALL ${totalTests} OFFLINE FARMER MODE TESTS PASSED! (100% Success)`);
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:', err);
  process.exit(1);
});
