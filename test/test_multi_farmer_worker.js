const mongoose = require('mongoose');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const { syncLegacyConnections, isWorkerConnected } = require('../utils/connectionHelper');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_key_change_in_production_998877';

async function runTests() {
  console.log('--- STARTING ONE WORKER - MULTIPLE FARMERS VERIFICATION SUITE ---');

  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/farm_ledger';
  await mongoose.connect(mongoUri);
  console.log(' Connected to MongoDB:', mongoUri);

  try {
    // 1. Verify existence of 2 Farmers and 1 Worker
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });
    const workerRamesh = await User.findOne({ email: 'ramesh@farmledger.com', role: 'worker' });

    if (!farmerA || !farmerB || !workerRamesh) {
      throw new Error('Test prerequisites not found. Run "node utils/seeder.js" first.');
    }

    console.log(`\n1. Found Users:`);
    console.log(`   - Farmer A: ${farmerA.name} (${farmerA.farmName}) [${farmerA._id}]`);
    console.log(`   - Farmer B: ${farmerB.name} (${farmerB.farmName}) [${farmerB._id}]`);
    console.log(`   - Worker: ${workerRamesh.name} (${workerRamesh.email}) [${workerRamesh._id}]`);

    // Verify Worker has only ONE account
    const workerAccounts = await User.find({ email: 'ramesh@farmledger.com' });
    console.log(`   - Total accounts with ramesh@farmledger.com: ${workerAccounts.length}`);
    if (workerAccounts.length !== 1) {
      throw new Error(`Worker has ${workerAccounts.length} accounts! Expected exactly 1.`);
    }

    // 2. Verify dynamic sync and connections in WorkerConnection model
    await syncLegacyConnections(farmerA._id);
    await syncLegacyConnections(farmerB._id);

    const connA = await WorkerConnection.findOne({ farmer: farmerA._id, worker: workerRamesh._id });
    const connB = await WorkerConnection.findOne({ farmer: farmerB._id, worker: workerRamesh._id });

    if (!connA || !connB) {
      throw new Error('Worker connections to Farmer A or B missing!');
    }

    console.log(`\n2. Worker Connections:`);
    console.log(`   - Conn with Farmer A: Status=${connA.status}, WageRate=₹${connA.dailyWageRate}/day`);
    console.log(`   - Conn with Farmer B: Status=${connB.status}, WageRate=₹${connB.dailyWageRate}/day`);

    if (connA.dailyWageRate === connB.dailyWageRate) {
      console.warn('   Note: Wage rates are identical. Testing different rates:');
    }

    // Ensure distinct wage rates for clarity in tests
    connA.dailyWageRate = 450;
    connA.status = 'approved';
    await connA.save();

    connB.dailyWageRate = 500;
    connB.status = 'approved';
    await connB.save();

    console.log(`   - Verified Farmer A Rate: ₹${connA.dailyWageRate}, Farmer B Rate: ₹${connB.dailyWageRate}`);

    // 3. Test HTTP / API endpoints
    // Start mini express test server or simulate express request handler
    const express = require('express');
    const app = express();
    app.use(express.json());

    // Import actual application routes
    const workerRouter = require('../routes/worker');
    const farmerRouter = require('../routes/farmer');
    const authRouter = require('../routes/auth');

    app.use('/api/worker', workerRouter);
    app.use('/api/farmer', farmerRouter);
    app.use('/api/auth', authRouter);

    const http = require('http');
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;
    console.log(`\n3. Started in-process test server on port ${port}`);

    const workerToken = jwt.sign(
      { id: workerRamesh._id, role: 'worker', email: workerRamesh.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const farmerAToken = jwt.sign(
      { id: farmerA._id, role: 'farmer', email: farmerA.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const farmerBToken = jwt.sign(
      { id: farmerB._id, role: 'farmer', email: farmerB.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    // 4. Test GET /api/worker/farmers (Worker gets their approved & connected farms)
    const farmsRes = await fetch(`http://127.0.0.1:${port}/api/worker/farmers`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const farmsData = await farmsRes.json();

    console.log('\n4. Test Worker listing authorized farms:');
    console.log(`   - Success: ${farmsData.success}`);
    console.log(`   - Approved Farms: ${farmsData.approvedFarms.length}`);
    farmsData.approvedFarms.forEach((f) => {
      console.log(`     * Farm: "${f.farmer.farmName}", Rate: ₹${f.dailyWageRate}/day`);
    });

    if (farmsData.approvedFarms.length < 2) {
      throw new Error(`Expected at least 2 approved farms for Worker, got ${farmsData.approvedFarms.length}`);
    }

    // 5. Test multi-tenant dashboard isolation
    // Request data for Farmer A
    const dashARes = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    const dashA = await dashARes.json();
    console.log('\n5. Multi-Tenant Dashboard Isolation:');
    console.log(`   - View Farmer A context: Farm="${dashA.farmInfo.farmName}", Rate=₹${dashA.worker.dailyWageRate}/day`);
    if (dashA.worker.dailyWageRate !== 450) {
      throw new Error(`Expected Farmer A daily wage rate 450, got ${dashA.worker.dailyWageRate}`);
    }

    // Request data for Farmer B
    const dashBRes = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerB._id),
      },
    });
    const dashB = await dashBRes.json();
    console.log(`   - View Farmer B context: Farm="${dashB.farmInfo.farmName}", Rate=₹${dashB.worker.dailyWageRate}/day`);
    if (dashB.worker.dailyWageRate !== 500) {
      throw new Error(`Expected Farmer B daily wage rate 500, got ${dashB.worker.dailyWageRate}`);
    }

    // 6. Test Security - Worker accessing random/unauthorized farmer
    const fakeFarmerId = new mongoose.Types.ObjectId();
    const unauthorizedRes = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(fakeFarmerId),
      },
    });
    console.log('\n6. Security Enforcement (Unauthorized Farmer ID):');
    console.log(`   - HTTP Status: ${unauthorizedRes.status} (Expected 403)`);
    const unauthorizedData = await unauthorizedRes.json();
    console.log(`   - Message: "${unauthorizedData.message}"`);
    if (unauthorizedRes.status !== 403) {
      throw new Error(`Expected 403 Forbidden for unauthorized farm, got ${unauthorizedRes.status}`);
    }

    // 7. Test Farmer revoking access
    console.log('\n7. Test Farmer A revoking access for Worker:');
    const revokeRes = await fetch(`http://127.0.0.1:${port}/api/farmer/workers/${workerRamesh._id}/revoke`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerAToken}`,
      },
    });
    const revokeData = await revokeRes.json();
    console.log(`   - Revoke response: ${revokeData.message}`);

    // Worker now tries to query Farmer A -> must be 403 Forbidden!
    const postRevokeRes = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    console.log(`   - Worker access to Farmer A after revocation: Status=${postRevokeRes.status} (Expected 403)`);
    if (postRevokeRes.status !== 403) {
      throw new Error(`Expected 403 after revocation, got ${postRevokeRes.status}`);
    }

    // But Worker still has approved access to Farmer B!
    const farmerBStillWorks = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerB._id),
      },
    });
    console.log(`   - Worker access to Farmer B while Farmer A is revoked: Status=${farmerBStillWorks.status} (Expected 200)`);
    if (farmerBStillWorks.status !== 200) {
      throw new Error(`Farmer B access should remain active! Got ${farmerBStillWorks.status}`);
    }

    // 8. Test Farmer reconnecting worker
    console.log('\n8. Test Farmer A restoring/reconnecting worker access:');
    const reconnectRes = await fetch(`http://127.0.0.1:${port}/api/farmer/workers/${workerRamesh._id}/reconnect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerAToken}`,
      },
    });
    const reconnectData = await reconnectRes.json();
    console.log(`   - Reconnect response: ${reconnectData.message}`);

    const restoredRes = await fetch(`http://127.0.0.1:${port}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    console.log(`   - Worker access to Farmer A after restore: Status=${restoredRes.status} (Expected 200)`);
    if (restoredRes.status !== 200) {
      throw new Error(`Access should be restored to 200! Got ${restoredRes.status}`);
    }

    // 9. Test Farmer inviting another worker by email
    console.log('\n9. Test Farmer inviting worker by email:');
    // First: verify duplicate invitation prevention
    const dupInviteRes = await fetch(`http://127.0.0.1:${port}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'ramesh@farmledger.com',
        dailyWageRate: 460,
      }),
    });
    const dupInviteData = await dupInviteRes.json();
    console.log(`   - Duplicate invite check: "${dupInviteData.message}" (Status: ${dupInviteRes.status})`);
    if (dupInviteRes.status !== 400) {
      throw new Error(`Expected 400 for inviting already active worker, got ${dupInviteRes.status}`);
    }

    // Second: register a new worker account, then invite them by their registered email
    const newWorkerEmail = `worker_${Date.now()}@farmledger.com`;
    const registeredWorker = await User.create({
      name: 'Suresh Patil',
      email: newWorkerEmail,
      password: 'password123',
      role: 'worker',
      phone: '9876543299',
    });

    const inviteRes = await fetch(`http://127.0.0.1:${port}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: newWorkerEmail,
        dailyWageRate: 480,
        specialization: 'Crop Specialist',
        notes: 'Welcome to our farm team!',
      }),
    });
    const inviteData = await inviteRes.json();
    console.log(`   - New worker invite (${newWorkerEmail}): "${inviteData.message}"`);
    if (!inviteData.success) {
      throw new Error(`Invite failed: ${inviteData.message}`);
    }

    // Verify WorkerConnection was created as pending invitation
    const createdConn = await WorkerConnection.findOne({
      farmer: farmerA._id,
      worker: registeredWorker._id,
    });
    console.log(`   - WorkerConnection created: Status=${createdConn?.status}, DailyWage=₹${createdConn?.dailyWageRate}/day`);
    if (!createdConn || createdConn.status !== 'pending') {
      throw new Error(`Expected created connection to be pending, got ${createdConn?.status}`);
    }

    // Worker accepts invitation
    const regWorkerToken = jwt.sign(
      { id: registeredWorker._id, role: 'worker', email: registeredWorker.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const acceptRes = await fetch(`http://127.0.0.1:${port}/api/worker/invitations/${createdConn._id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regWorkerToken}` },
    });
    const acceptData = await acceptRes.json();
    console.log(`   - Worker accept response: "${acceptData.message}" (Status: ${acceptRes.status})`);
    if (acceptRes.status !== 200 || acceptData.connection?.status !== 'approved') {
      throw new Error('Worker acceptance failed');
    }

    // Clean up test invite
    await User.deleteOne({ _id: registeredWorker._id });
    await WorkerConnection.deleteMany({ worker: registeredWorker._id });

    // Close server and mongo
    server.close();
    await mongoose.disconnect();

    console.log('\n======================================================');
    console.log(' ALL ONE WORKER - MULTIPLE FARMERS TESTS PASSED! 100%');
    console.log('======================================================\n');
  } catch (err) {
    console.error('\n TEST FAILED:', err);
    process.exit(1);
  }
}

runTests();
