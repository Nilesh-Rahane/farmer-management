const mongoose = require('mongoose');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');
const express = require('express');
const http = require('http');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_key_change_in_production_998877';

async function runInvitationTests() {
  console.log('======================================================');
  console.log('🧪 TESTING WORKER INVITATION SYSTEM & MULTI-FARMER FLOW');
  console.log('======================================================\n');

  const connectDB = require('../config/db');
  await connectDB();

  // Start in-process express app
  const app = express();
  app.use(express.json());

  const authRouter = require('../routes/auth');
  const farmerRouter = require('../routes/farmer');
  const workerRouter = require('../routes/worker');

  app.use('/api/auth', authRouter);
  app.use('/api/farmer', farmerRouter);
  app.use('/api/worker', workerRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(` Test server listening on port ${port}`);

  try {
    // 0. Locate existing Farmers
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });
    if (!farmerA || !farmerB) {
      throw new Error('Farmers farmer@farmledger.com and sanjay@farmledger.com required. Run seeder first.');
    }

    const farmerAToken = jwt.sign({ id: farmerA._id, role: 'farmer', email: farmerA.email }, JWT_SECRET, { expiresIn: '1d' });
    const farmerBToken = jwt.sign({ id: farmerB._id, role: 'farmer', email: farmerB.email }, JWT_SECRET, { expiresIn: '1d' });

    // 1. Worker registers their own account independently
    console.log('\n1. Testing Worker independent self-registration...');
    const uniqueEmail = `vikram_${Date.now()}@farmledger.com`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Vikram Shinde',
        email: uniqueEmail,
        password: 'password123',
        role: 'worker',
        phone: '+91 99223 34455',
        specialization: 'Irrigation & Pump Operator',
      }),
    });
    const regData = await regRes.json();
    console.log(`   - Status: ${regRes.status}`);
    console.log(`   - Message: ${regData.message}`);
    if (regRes.status !== 201 || !regData.token) {
      throw new Error(`Independent worker registration failed: ${regData.message}`);
    }
    const workerId = regData.user.id;
    const workerToken = regData.token;
    console.log(`   ✅ Worker registered independently with ID: ${workerId}`);

    // Verify worker has NO farmer connections initially
    const initialFarmsRes = await fetch(`${baseUrl}/api/worker/farmers`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const initialFarms = await initialFarmsRes.json();
    console.log(`   - Worker connected farms count: ${initialFarms.approvedFarmers.length} (Expected 0)`);
    if (initialFarms.approvedFarmers.length !== 0) {
      throw new Error('New worker should not have any connected farms yet');
    }

    // 2. Farmer searches for worker by email
    console.log('\n2. Testing Farmer searching worker by email...');
    // Search non-existent email
    const nonExistRes = await fetch(`${baseUrl}/api/farmer/workers/search?email=doesnotexist@nowhere.com`, {
      headers: { Authorization: `Bearer ${farmerAToken}` },
    });
    console.log(`   - Non-existent search status: ${nonExistRes.status} (Expected 404)`);
    const nonExistData = await nonExistRes.json();
    console.log(`   - Message: "${nonExistData.message}"`);
    if (nonExistRes.status !== 404) {
      throw new Error(`Expected 404 for non-existent worker, got ${nonExistRes.status}`);
    }

    // Search valid registered worker
    const searchRes = await fetch(`${baseUrl}/api/farmer/workers/search?email=${encodeURIComponent(uniqueEmail)}`, {
      headers: { Authorization: `Bearer ${farmerAToken}` },
    });
    const searchData = await searchRes.json();
    console.log(`   - Registered worker search status: ${searchRes.status} (Expected 200)`);
    console.log(`   - Found worker: "${searchData.worker?.name}" (${searchData.worker?.email})`);
    console.log(`   - Current connection status: "${searchData.connectionStatus}"`);
    if (searchRes.status !== 200 || !searchData.worker) {
      throw new Error('Farmer should successfully find registered worker');
    }
    console.log(`   ✅ Farmer successfully searched and located worker`);

    // 3. Farmer A sends invitation to the worker
    console.log('\n3. Testing Farmer A sending invitation to Worker...');
    const inviteRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: uniqueEmail,
        dailyWageRate: 580,
        specialization: 'Field Irrigation Specialist',
        notes: 'Join our team for the kharif season',
      }),
    });
    const inviteData = await inviteRes.json();
    console.log(`   - Invitation status: ${inviteRes.status} (Expected 201)`);
    console.log(`   - Message: "${inviteData.message}"`);
    console.log(`   - Connection Status: "${inviteData.connection?.status}" (Expected: pending)`);
    if (inviteRes.status !== 201 || inviteData.connection?.status !== 'pending') {
      throw new Error('Invitation must be created with pending status');
    }
    const invitationId = inviteData.connection._id;
    console.log(`   ✅ Invitation created with pending status`);

    // 4. Verify worker CANNOT access Farmer A data while invitation is pending
    console.log('\n4. Testing strict access control: Worker accessing farm while invitation is pending...');
    const pendingAccessRes = await fetch(`${baseUrl}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    console.log(`   - Access status: ${pendingAccessRes.status} (Expected 403)`);
    const pendingAccessData = await pendingAccessRes.json();
    console.log(`   - Message: "${pendingAccessData.message}"`);
    if (pendingAccessRes.status !== 403) {
      throw new Error(`Expected 403 Forbidden while invitation is pending, got ${pendingAccessRes.status}`);
    }
    console.log(`   ✅ Worker blocked from accessing unapproved farmer data (403 Forbidden)`);

    // 5. Worker checks their pending invitations
    console.log('\n5. Testing Worker fetching pending invitations...');
    const workerInvitesRes = await fetch(`${baseUrl}/api/worker/invitations`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const workerInvitesData = await workerInvitesRes.json();
    console.log(`   - Worker invitations count: ${workerInvitesData.invitations?.length} (Expected 1)`);
    const inv = workerInvitesData.invitations?.[0];
    console.log(`   - Invited by farm: "${inv?.farmName}" (${inv?.farmerName})`);
    console.log(`   - Offered rate: ₹${inv?.dailyWageRate}/day, Specialization: "${inv?.specialization}"`);
    if (workerInvitesData.invitations?.length !== 1 || String(inv?.farmerId) !== String(farmerA._id)) {
      throw new Error('Worker should see exactly 1 pending invitation from Farmer A');
    }
    console.log(`   ✅ Worker correctly sees pending farm invitation`);

    // 6. Worker accepts invitation from Farmer A
    console.log('\n6. Testing Worker accepting invitation...');
    const acceptRes = await fetch(`${baseUrl}/api/worker/invitations/${invitationId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const acceptData = await acceptRes.json();
    console.log(`   - Accept status: ${acceptRes.status} (Expected 200)`);
    console.log(`   - Message: "${acceptData.message}"`);
    console.log(`   - Connection new status: "${acceptData.connection?.status}" (Expected: approved)`);
    if (acceptRes.status !== 200 || acceptData.connection?.status !== 'approved') {
      throw new Error('Accepting invitation should change status to approved');
    }
    console.log(`   ✅ Worker accepted invitation successfully`);

    // 7. Worker now accesses Farmer A dashboard
    console.log('\n7. Testing Worker accessing Farmer A dashboard after acceptance...');
    const approvedAccessRes = await fetch(`${baseUrl}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    console.log(`   - Access status: ${approvedAccessRes.status} (Expected 200)`);
    const approvedAccessData = await approvedAccessRes.json();
    console.log(`   - Farm Name: "${approvedAccessData.farmInfo?.farmName}"`);
    console.log(`   - Authorized Daily Wage: ₹${approvedAccessData.worker?.dailyWageRate}/day`);
    if (approvedAccessRes.status !== 200 || approvedAccessData.worker?.dailyWageRate !== 580) {
      throw new Error(`Expected 200 and daily wage rate 580, got ${approvedAccessData.worker?.dailyWageRate}`);
    }
    console.log(`   ✅ Worker successfully accessing authorized farm data`);

    // 8. Farmer B invites the SAME worker with a different wage rate
    console.log('\n8. Testing Farmer B inviting the SAME worker (Multi-Farmer)...');
    const inviteBRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerBToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: uniqueEmail,
        dailyWageRate: 640,
        specialization: 'Senior Drip System Tech',
        notes: 'Sunrise Organic would love to hire you',
      }),
    });
    const inviteBData = await inviteBRes.json();
    console.log(`   - Farmer B Invite status: ${inviteBRes.status} (Expected 201)`);
    const invBId = inviteBData.connection._id;

    // First test worker rejecting Farmer B invitation
    console.log('\n9. Testing Worker rejecting an invitation...');
    const rejectRes = await fetch(`${baseUrl}/api/worker/invitations/${invBId}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const rejectData = await rejectRes.json();
    console.log(`   - Reject status: ${rejectRes.status} (Expected 200)`);
    console.log(`   - Connection status: "${rejectData.connection?.status}" (Expected: rejected)`);

    // Worker still cannot access Farmer B (returns 403)
    const rejectAccessRes = await fetch(`${baseUrl}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerB._id),
      },
    });
    console.log(`   - Worker access to rejected Farmer B: ${rejectAccessRes.status} (Expected 403)`);
    if (rejectAccessRes.status !== 403) {
      throw new Error(`Rejected farm access should be 403, got ${rejectAccessRes.status}`);
    }

    // But Worker still has full access to Farmer A!
    const farmerAStillWorksRes = await fetch(`${baseUrl}/api/worker/dashboard-summary`, {
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'X-Farmer-Id': String(farmerA._id),
      },
    });
    console.log(`   - Worker access to Farmer A while Farmer B is rejected: ${farmerAStillWorksRes.status} (Expected 200)`);
    if (farmerAStillWorksRes.status !== 200) {
      throw new Error(`Farmer A should remain active 200, got ${farmerAStillWorksRes.status}`);
    }
    console.log(`   ✅ Rejection strictly blocks access without affecting other farms`);

    // 10. Farmer B re-invites, worker accepts -> Worker now connected to both!
    console.log('\n10. Testing Farmer B re-inviting and Worker accepting...');
    const reInviteB = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${farmerBToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: uniqueEmail,
        dailyWageRate: 650,
        specialization: 'Senior Drip Specialist',
      }),
    });
    const reInviteBData = await reInviteB.json();

    await fetch(`${baseUrl}/api/worker/invitations/${reInviteBData.connection._id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });

    // 11. Verify Worker now has BOTH approved farms
    const finalFarmsRes = await fetch(`${baseUrl}/api/worker/farmers`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const finalFarms = await finalFarmsRes.json();
    console.log(`   - Approved Farms count for Worker: ${finalFarms.approvedFarmers.length} (Expected 2)`);
    finalFarms.approvedFarmers.forEach((f) => {
      console.log(`     * Farm: "${f.farmName}", Daily Wage: ₹${f.dailyWageRate}/day`);
    });
    if (finalFarms.approvedFarmers.length !== 2) {
      throw new Error(`Expected exactly 2 approved farms, got ${finalFarms.approvedFarmers.length}`);
    }

    // Verify Worker User account is still strictly ONE unique account
    const accountsInDb = await User.find({ email: uniqueEmail });
    console.log(`   - Total accounts in User collection for ${uniqueEmail}: ${accountsInDb.length} (Expected 1)`);
    if (accountsInDb.length !== 1) {
      throw new Error(`Expected 1 account in DB, got ${accountsInDb.length}`);
    }
    console.log(`   ✅ Single unique worker account connected to multiple independent farms`);

    // Clean up test worker
    await User.deleteOne({ email: uniqueEmail });
    await WorkerConnection.deleteMany({ worker: workerId });

    server.close();
    await mongoose.disconnect();

    console.log('\n======================================================');
    console.log('🎉 ALL INVITATION SYSTEM & MULTI-FARMER TESTS PASSED! 100%');
    console.log('======================================================\n');
  } catch (err) {
    console.error('\n❌ TEST FAILED:', err);
    if (server) server.close();
    await mongoose.disconnect();
    process.exit(1);
  }
}

runInvitationTests();
