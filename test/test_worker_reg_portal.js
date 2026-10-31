const mongoose = require('mongoose');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');
const express = require('express');
const http = require('http');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_key_change_in_production_998877';

async function testWorkerRegistrationFlow() {
  console.log('======================================================');
  console.log('🧪 TESTING WORKER REGISTRATION PORTAL & INVITATION FLOW');
  console.log('======================================================\n');

  const connectDB = require('../config/db');
  await connectDB();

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
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });
    if (!farmerA || !farmerB) {
      throw new Error('Farmers required. Run seeder first.');
    }

    const farmerAToken = jwt.sign({ id: farmerA._id, role: 'farmer', email: farmerA.email }, JWT_SECRET, { expiresIn: '1d' });
    const farmerBToken = jwt.sign({ id: farmerB._id, role: 'farmer', email: farmerB.email }, JWT_SECRET, { expiresIn: '1d' });

    // 1. Password mismatch validation test
    console.log('\n1. Testing Confirm Password validation...');
    const testEmail = `anita_${Date.now()}@farmledger.com`;
    const mismatchRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Anita Jadhav',
        email: testEmail,
        password: 'securePassword123',
        confirmPassword: 'differentPassword456',
        role: 'worker',
      }),
    });
    const mismatchData = await mismatchRes.json();
    console.log(`   - Mismatched password status: ${mismatchRes.status} (Expected 400)`);
    console.log(`   - Error message: "${mismatchData.message}"`);
    if (mismatchRes.status !== 400) {
      throw new Error('Expected 400 for mismatched confirmPassword');
    }

    // 2. Successful independent worker registration with Confirm Password
    console.log('\n2. Testing successful Worker self-registration...');
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Anita Jadhav',
        email: testEmail,
        password: 'securePassword123',
        confirmPassword: 'securePassword123',
        role: 'worker',
        phone: '+91 98888 77777',
      }),
    });
    const regData = await regRes.json();
    console.log(`   - Registration status: ${regRes.status} (Expected 201)`);
    console.log(`   - Registration message: "${regData.message}"`);
    if (regRes.status !== 201 || !regData.token) {
      throw new Error(`Worker registration failed: ${regData.message}`);
    }
    const workerId = regData.user.id;
    console.log(`   ✅ Worker registered with unique account ID: ${workerId}`);

    // 3. Worker Login using independent credentials
    console.log('\n3. Testing Worker login using newly created credentials...');
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        password: 'securePassword123',
      }),
    });
    const loginData = await loginRes.json();
    console.log(`   - Login status: ${loginRes.status} (Expected 200)`);
    console.log(`   - Logged-in user role: ${loginData.user.role} (Expected worker)`);
    if (loginRes.status !== 200 || loginData.user.role !== 'worker') {
      throw new Error('Worker login with independent credentials failed');
    }
    const workerToken = loginData.token;
    console.log(`   ✅ Worker successfully authenticated with their own credentials!`);

    // 4. Farmer searches registered worker by email
    console.log('\n4. Testing Farmer searching registered worker by email...');
    const searchRes = await fetch(`${baseUrl}/api/farmer/workers/search?email=${encodeURIComponent(testEmail)}`, {
      headers: { Authorization: `Bearer ${farmerAToken}` },
    });
    const searchData = await searchRes.json();
    console.log(`   - Search status: ${searchRes.status} (Expected 200)`);
    console.log(`   - Found worker: "${searchData.worker.name}" (${searchData.worker.email})`);
    console.log(`   - Current connection status: "${searchData.connectionStatus}"`);
    if (searchRes.status !== 200 || !searchData.worker) {
      throw new Error('Worker search failed');
    }

    // 5. Farmer sends invitation
    console.log('\n5. Testing Farmer sending invitation...');
    const inviteRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerAToken}`,
      },
      body: JSON.stringify({
        email: testEmail,
        dailyWageRate: 550,
        specialization: 'Crop Harvesting & Sorting',
        notes: 'Looking forward to working with you at Green Acres!',
      }),
    });
    const inviteData = await inviteRes.json();
    console.log(`   - Invite status: ${inviteRes.status} (Expected 201)`);
    console.log(`   - Message: "${inviteData.message}"`);
    if (inviteRes.status !== 201) {
      throw new Error(`Sending invitation failed: ${inviteData.message}`);
    }

    // 6. Worker views invitation
    console.log('\n6. Testing Worker viewing pending invitations...');
    const invRes = await fetch(`${baseUrl}/api/worker/invitations`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const invData = await invRes.json();
    console.log(`   - Invitations count: ${invData.invitations.length} (Expected 1)`);
    console.log(`   - From farm: "${invData.invitations[0].farmName}" at rate ₹${invData.invitations[0].dailyWageRate}/day`);
    if (invData.invitations.length !== 1) {
      throw new Error('Worker invitation not received');
    }
    const connectionId = invData.invitations[0].connectionId;

    // 7. Worker accepts invitation
    console.log('\n7. Testing Worker accepting invitation...');
    const acceptRes = await fetch(`${baseUrl}/api/worker/invitations/${connectionId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const acceptData = await acceptRes.json();
    console.log(`   - Accept status: ${acceptRes.status} (Expected 200)`);
    console.log(`   - Accept message: "${acceptData.message}"`);
    if (acceptRes.status !== 200) {
      throw new Error('Accepting invitation failed');
    }

    // 8. Farmer verifies worker appears in their Worker section
    console.log('\n8. Verifying Worker appears in Farmer A Worker section...');
    const workersListRes = await fetch(`${baseUrl}/api/farmer/workers`, {
      headers: { Authorization: `Bearer ${farmerAToken}` },
    });
    const workersList = await workersListRes.json();
    const foundInFarmerA = workersList.workers.find((w) => w._id.toString() === workerId.toString());
    console.log(`   - Found worker in Farmer A worker directory: ${!!foundInFarmerA}`);
    console.log(`   - Daily Wage Rate for this farm: ₹${foundInFarmerA?.dailyWageRate}/day (Expected 550)`);
    if (!foundInFarmerA || foundInFarmerA.dailyWageRate !== 550) {
      throw new Error('Worker not found in Farmer A Worker section with correct dailyWageRate');
    }

    // 9. Second Farmer invites the SAME worker (Multi-Farmer)
    console.log('\n9. Testing Second Farmer (Farmer B) inviting the same worker...');
    const inviteBRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerBToken}`,
      },
      body: JSON.stringify({
        email: testEmail,
        dailyWageRate: 620,
        specialization: 'Greenhouse Automation',
        notes: 'Join Sunrise Organic team!',
      }),
    });
    const inviteBData = await inviteBRes.json();
    console.log(`   - Farmer B invite status: ${inviteBRes.status} (Expected 201)`);

    // Worker accepts Farmer B invitation
    const invBRes = await fetch(`${baseUrl}/api/worker/invitations`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const invBData = await invBRes.json();
    const connBId = invBData.invitations[0].connectionId;
    await fetch(`${baseUrl}/api/worker/invitations/${connBId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });

    // Verify Worker appears in Farmer B list with separate wage rate
    const workersBRes = await fetch(`${baseUrl}/api/farmer/workers`, {
      headers: { Authorization: `Bearer ${farmerBToken}` },
    });
    const workersBList = await workersBRes.json();
    const foundInFarmerB = workersBList.workers.find((w) => w._id.toString() === workerId.toString());
    console.log(`   - Found worker in Farmer B directory: ${!!foundInFarmerB}`);
    console.log(`   - Daily Wage Rate for Farmer B: ₹${foundInFarmerB?.dailyWageRate}/day (Expected 620)`);
    if (!foundInFarmerB || foundInFarmerB.dailyWageRate !== 620) {
      throw new Error('Worker not found in Farmer B Worker section with correct dailyWageRate');
    }

    // 10. Verify single User document exists in database
    const userCount = await User.countDocuments({ email: testEmail });
    console.log(`\n10. Database Account Check:`);
    console.log(`    - Total User accounts for ${testEmail}: ${userCount} (Expected 1)`);
    if (userCount !== 1) {
      throw new Error(`Expected exactly 1 user account, found ${userCount}`);
    }

    // Cleanup
    await User.deleteOne({ _id: workerId });
    await WorkerConnection.deleteMany({ worker: workerId });

    server.close();
    await mongoose.disconnect();

    console.log('\n======================================================');
    console.log('🎉 ALL WORKER REGISTRATION & INVITATION TESTS PASSED! 100%');
    console.log('======================================================\n');
  } catch (err) {
    console.error('\n❌ TEST FAILED:', err);
    if (server) server.close();
    await mongoose.disconnect();
    process.exit(1);
  }
}

testWorkerRegistrationFlow();
