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
    console.error(`❌ FAILED: ${message}`);
    process.exit(1);
  } else {
    console.log(`✅ PASSED: ${message}`);
  }
}

async function run() {
  console.log('\n======================================================');
  console.log('🧪 TESTING WORKER ARCHIVE & INACTIVE MANAGEMENT');
  console.log('======================================================\n');

  // 1. Seed demo data
  console.log('1. Seeding fresh database...');
  const seedRes = await request('/api/seed', 'POST');
  assert(seedRes.status === 200, 'Database seeded successfully');

  // 2. Login as Farmer
  console.log('\n2. Authenticating as Farmer...');
  const farmerLogin = await request('/api/auth/login', 'POST', {
    email: 'farmer@farmledger.com',
    password: 'password123',
  });
  assert(farmerLogin.status === 200 && farmerLogin.data.token, 'Farmer logged in and token obtained');
  const token = farmerLogin.data.token;

  // 3. Create a brand new worker for archive test
  console.log('\n3. Creating a new worker for testing...');
  const testId = Date.now();
  const email = `testworker_${testId}@example.com`;
  const phone = '98' + Math.floor(10000000 + Math.random() * 90000000);
  const createWorkerRes = await request(
    '/api/farmer/workers',
    'POST',
    {
      name: 'Ramesh Patil Test',
      email: email,
      phone: phone,
      password: 'password123',
      dailyWageRate: 450,
      specialization: 'Harvesting',
      status: 'active',
    },
    token
  );
  assert(createWorkerRes.status === 201, 'Worker created successfully');
  const createdWorker = createWorkerRes.data.worker || createWorkerRes.data.data;
  const workerId = createdWorker._id;
  assert(workerId, 'Worker ID obtained');

  // 4. Test zero balance archive initially (should succeed since no attendance or payments)
  console.log('\n4. Testing archive with 0 pending balance...');
  const initialArchiveRes = await request(
    `/api/farmer/workers/${workerId}/archive`,
    'POST',
    { reason: 'Seasonal break' },
    token
  );
  assert(initialArchiveRes.status === 200, 'Worker archived with 0 balance');
  const initialArchivedObj = initialArchiveRes.data.worker || initialArchiveRes.data.data;
  assert(initialArchivedObj.isArchived === true, 'Worker isArchived flag is true');

  // 5. Test reactivation
  console.log('\n5. Testing worker reactivation...');
  const reactivateRes = await request(
    `/api/farmer/workers/${workerId}/reactivate`,
    'POST',
    { dailyWageRate: 500 },
    token
  );
  assert(reactivateRes.status === 200, 'Worker reactivated successfully');
  const reactivatedObj = reactivateRes.data.worker || reactivateRes.data.data;
  assert(reactivatedObj.isArchived === false, 'Worker isArchived flag is false');
  assert(reactivatedObj.status === 'active', 'Worker status is reset to active');
  assert(reactivatedObj.dailyWageRate === 500, 'Worker daily wage updated');

  // 6. Log attendance to create unpaid dues
  console.log('\n6. Logging attendance to generate pending dues...');
  const today = new Date().toISOString().slice(0, 10);
  const attRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId,
      date: today,
      status: 'present',
      hoursWorked: 8,
      notes: 'Cotton picking',
    },
    token
  );
  assert(attRes.status === 201, 'Attendance logged successfully');

  // Verify worker has pending dues now
  const workersListRes = await request('/api/farmer/workers', 'GET', null, token);
  assert(workersListRes.status === 200, 'Workers list retrieved');
  const activeWorkers1 = workersListRes.data.workers || workersListRes.data.data;
  const targetWorker = activeWorkers1.find((w) => w._id.toString() === workerId.toString());
  assert(targetWorker && targetWorker.pendingWages === 500, 'Worker has exactly 500 pending wages');
  assert(targetWorker.isSettled === false, 'Worker isSettled is false');

  // 7. Attempt to archive an unsettled worker (MUST FAIL)
  console.log('\n7. Attempting to archive worker with unsettled dues...');
  const failedArchiveRes = await request(
    `/api/farmer/workers/${workerId}/archive`,
    'POST',
    { reason: 'Trying to archive unsettled' },
    token
  );
  assert(failedArchiveRes.status === 400, 'Archiving unsettled worker rejected with 400');
  assert(
    failedArchiveRes.data.pendingWages === 500,
    'Rejection payload specifies pending wages correctly'
  );
  console.log('   Rejection message:', failedArchiveRes.data.message);

  // 8. Settle dues via payment
  console.log('\n8. Settling dues with Payment record...');
  const payRes = await request(
    '/api/farmer/payments',
    'POST',
    {
      workerId,
      amount: 500,
      paymentMethod: 'cash',
      paymentType: 'wage',
      notes: 'Final settlement payment before archiving',
    },
    token
  );
  assert(payRes.status === 201, 'Payment of 500 logged successfully');

  // Verify worker is settled now
  const workersListRes2 = await request('/api/farmer/workers', 'GET', null, token);
  const activeWorkers2 = workersListRes2.data.workers || workersListRes2.data.data;
  const targetWorkerSettled = activeWorkers2.find((w) => w._id.toString() === workerId.toString());
  assert(
    targetWorkerSettled && targetWorkerSettled.pendingWages === 0,
    'Worker pending wages is now 0'
  );
  assert(targetWorkerSettled.isSettled === true, 'Worker isSettled is now true');

  // 9. Now archive the settled worker
  console.log('\n9. Archiving the settled worker...');
  const archiveSuccessRes = await request(
    `/api/farmer/workers/${workerId}/archive`,
    'POST',
    { reason: 'Contract completed and fully settled' },
    token
  );
  assert(archiveSuccessRes.status === 200, 'Worker archived successfully');
  const finalArchivedObj = archiveSuccessRes.data.worker || archiveSuccessRes.data.data;
  assert(finalArchivedObj.isArchived === true, 'Worker isArchived set to true');

  // 10. Check that archived worker is excluded from Active Workers list
  console.log('\n10. Checking worker absence from active workers list...');
  const activeWorkersAfter = await request('/api/farmer/workers', 'GET', null, token);
  const activeWorkersList = activeWorkersAfter.data.workers || activeWorkersAfter.data.data;
  const foundInActive = activeWorkersList.find((w) => w._id.toString() === workerId.toString());
  assert(!foundInActive, 'Archived worker is NOT in active workers list');

  // 11. Check that archived worker appears in Archived Workers list
  console.log('\n11. Checking worker presence in archived workers list...');
  const archivedWorkersListRes = await request('/api/farmer/workers/archived', 'GET', null, token);
  assert(archivedWorkersListRes.status === 200, 'Archived workers API returned 200');
  const archivedWorkersList = archivedWorkersListRes.data.workers || archivedWorkersListRes.data.data;
  const foundInArchived = archivedWorkersList.find((w) => w._id.toString() === workerId.toString());
  assert(foundInArchived, 'Archived worker found in archived list');
  assert(foundInArchived.archiveReason === 'Contract completed and fully settled', 'Archive reason stored');
  assert(foundInArchived.totalPaid === 500, 'Archived worker historical totalPaid preserved');

  // 12. Check that attendance cannot be logged for an archived worker
  console.log('\n12. Verifying attendance logging on archived worker is rejected...');
  const blockedAttRes = await request(
    '/api/farmer/attendance',
    'POST',
    {
      workerId,
      date: today,
      status: 'present',
      hoursWorked: 8,
    },
    token
  );
  assert(blockedAttRes.status === 400, 'Attendance logging rejected for archived worker');
  console.log('   Rejection message:', blockedAttRes.data.message);

  // 13. Test Worker History Audit Trail
  console.log('\n13. Testing worker history audit trail...');
  const historyRes = await request(`/api/farmer/workers/${workerId}/history`, 'GET', null, token);
  assert(historyRes.status === 200, 'Worker history endpoint returned 200');
  const historyData = historyRes.data;
  assert(historyData.attendance.length === 1, 'Historical attendance records preserved');
  assert(historyData.payments.length === 1, 'Historical payment records preserved');
  assert(historyData.summary.totalEarned === 500, 'Summary totalEarned preserved');
  assert(historyData.summary.totalPaid === 500, 'Summary totalPaid preserved');
  assert(historyData.summary.pendingWages === 0, 'Summary pendingWages calculated as 0');

  // 14. Reactivate worker again and verify return to active list
  console.log('\n14. Reactivating worker and verifying return to active roster...');
  const reactivateRes2 = await request(
    `/api/farmer/workers/${workerId}/reactivate`,
    'POST',
    { dailyWageRate: 550 },
    token
  );
  assert(reactivateRes2.status === 200, 'Worker reactivated');
  const activeWorkersFinal = await request('/api/farmer/workers', 'GET', null, token);
  const activeWorkersFinalList = activeWorkersFinal.data.workers || activeWorkersFinal.data.data;
  const foundRestored = activeWorkersFinalList.find((w) => w._id.toString() === workerId.toString());
  assert(foundRestored, 'Reactivated worker is present in active workers roster');
  assert(foundRestored.status === 'active', 'Reactivated worker status is active');
  assert(foundRestored.dailyWageRate === 550, 'Reactivated worker wage updated');

  console.log('\n======================================================');
  console.log('🎉 ALL WORKER ARCHIVE & INACTIVE TESTS PASSED!');
  console.log('======================================================\n');
}

run().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
