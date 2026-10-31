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

async function testNameEmailSearchAndInvite() {
  console.log('================================================================');
  console.log('🧪 TESTING SEARCH & INVITE WORKER BY FULL NAME & EMAIL (CASE-INSENSITIVE)');
  console.log('================================================================\n');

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
  console.log(`Test server running on port ${port}`);

  try {
    const farmer = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    if (!farmer) throw new Error('Farmer farmer@farmledger.com not found');
    const farmerToken = jwt.sign({ id: farmer._id, role: 'farmer', email: farmer.email }, JWT_SECRET, { expiresIn: '1d' });

    // Create unique test workers to test search: e.g. "Rahul Sharma" and "Rahul Deshmukh"
    const ts = Date.now();
    const worker1Email = `rahul_${ts}@farmledger.com`;
    const worker2Email = `rahul_deshmukh_${ts}@farmledger.com`;
    const worker3Email = `priya_patil_${ts}@farmledger.com`;

    const w1 = await User.create({
      name: 'Rahul Sharma',
      email: worker1Email,
      password: 'password123',
      role: 'worker',
      phone: '9822001122',
      specialization: 'Tractor Driver',
      dailyWageRate: 600,
    });

    const w2 = await User.create({
      name: 'Rahul Deshmukh',
      email: worker2Email,
      password: 'password123',
      role: 'worker',
      phone: '9822003344',
      specialization: 'Harvester',
      dailyWageRate: 550,
    });

    const w3 = await User.create({
      name: 'Priya Patil',
      email: worker3Email,
      password: 'password123',
      role: 'worker',
      phone: '9822005566',
      specialization: 'Organic Farming',
      dailyWageRate: 500,
    });

    const w1Token = jwt.sign({ id: w1._id, role: 'worker', email: w1.email }, JWT_SECRET, { expiresIn: '1d' });

    // Clean up any pre-existing connection for test workers with this farmer
    await WorkerConnection.deleteMany({ worker: { $in: [w1._id, w2._id, w3._id] } });

    console.log('\n--- 1. Search by Partial Name "Rah" (Case-Insensitive) ---');
    const searchRes1 = await fetch(`${baseUrl}/api/farmer/workers/search?query=Rah`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const searchData1 = await searchRes1.json();
    console.log('Status:', searchRes1.status);
    console.log('Results count:', searchData1.count);
    console.log('Matched workers:', searchData1.workers?.map((w) => `${w.name} (${w.email}) - [${w.connectionStatus}]`));

    if (searchRes1.status !== 200 || searchData1.count < 2) {
      throw new Error(`Expected at least 2 workers matching "Rah", got ${searchData1.count}`);
    }
    const foundW1 = searchData1.workers.find((w) => w.email === worker1Email);
    const foundW2 = searchData1.workers.find((w) => w.email === worker2Email);
    if (!foundW1 || !foundW2) throw new Error('Both Rahul workers should be found');
    if (foundW1.connectionStatus !== 'not_connected') throw new Error('Status should be not_connected');
    console.log(' Partial name search passed');

    console.log('\n--- 2. Search Case-Insensitive "rAhUl shARmA" ---');
    const searchRes2 = await fetch(`${baseUrl}/api/farmer/workers/search?query=rAhUl%20shARmA`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const searchData2 = await searchRes2.json();
    console.log('Status:', searchRes2.status);
    if (searchRes2.status !== 200 || !searchData2.workers.some((w) => w.email === worker1Email)) {
      throw new Error('Case-insensitive full name search failed');
    }
    console.log(' Case-insensitive name search passed');

    console.log('\n--- 3. Search by Exact Email ---');
    const searchRes3 = await fetch(`${baseUrl}/api/farmer/workers/search?query=${encodeURIComponent(worker3Email)}`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const searchData3 = await searchRes3.json();
    console.log('Status:', searchRes3.status);
    console.log('Found worker:', searchData3.worker?.name, searchData3.worker?.email);
    if (searchRes3.status !== 200 || searchData3.worker?.email !== worker3Email) {
      throw new Error('Email search failed');
    }
    console.log(' Email search passed');

    console.log('\n--- 4. Invite Worker by ID or Email ---');
    const inviteRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        workerId: w1._id.toString(),
        email: w1.email,
        dailyWageRate: 650,
        specialization: 'Lead Tractor Driver',
        notes: 'Welcome to the team for harvest 2026',
      }),
    });
    const inviteData = await inviteRes.json();
    console.log('Invite Status:', inviteRes.status);
    console.log('Message:', inviteData.message);
    if (inviteRes.status !== 201 || inviteData.connection?.status !== 'pending') {
      throw new Error('Failed to send invitation');
    }
    console.log(' Worker invitation sent successfully');

    console.log('\n--- 5. Verify Search Status Changes to "pending" ---');
    const searchRes4 = await fetch(`${baseUrl}/api/farmer/workers/search?query=${encodeURIComponent(worker1Email)}`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const searchData4 = await searchRes4.json();
    console.log('Connection status after invite:', searchData4.worker?.connectionStatus);
    if (searchData4.worker?.connectionStatus !== 'pending') {
      throw new Error(`Expected pending, got ${searchData4.worker?.connectionStatus}`);
    }
    console.log(' Search reflects pending status');

    console.log('\n--- 6. Prevent Duplicate Invitation While Pending ---');
    const dupInviteRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        email: w1.email,
        dailyWageRate: 650,
      }),
    });
    const dupInviteData = await dupInviteRes.json();
    console.log('Duplicate Invite Status:', dupInviteRes.status, 'Message:', dupInviteData.message);
    if (dupInviteRes.status !== 400 || !dupInviteData.message.includes('already pending')) {
      throw new Error('Duplicate invite should be blocked with 400');
    }
    console.log(' Duplicate invitation blocked correctly');

    console.log('\n--- 7. Worker Accepts Invitation ---');
    const acceptRes = await fetch(`${baseUrl}/api/worker/invitations/${inviteData.connection._id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${w1Token}` },
    });
    const acceptData = await acceptRes.json();
    console.log('Accept Status:', acceptRes.status, 'Message:', acceptData.message);
    if (acceptRes.status !== 200) throw new Error('Worker accept failed');
    console.log(' Worker accepted invitation');

    console.log('\n--- 8. Verify Search Status Changes to "approved" (Already Connected) ---');
    const searchRes5 = await fetch(`${baseUrl}/api/farmer/workers/search?query=Sharma`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const searchData5 = await searchRes5.json();
    const w1AfterAccept = searchData5.workers.find((w) => w.email === worker1Email);
    console.log('Status on search:', w1AfterAccept?.connectionStatus);
    if (w1AfterAccept?.connectionStatus !== 'approved') {
      throw new Error(`Expected approved, got ${w1AfterAccept?.connectionStatus}`);
    }
    console.log(' Search reflects already connected/approved status');

    console.log('\n--- 9. Prevent Duplicate Connection While Active/Approved ---');
    const dupConnectedRes = await fetch(`${baseUrl}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        email: w1.email,
        dailyWageRate: 650,
      }),
    });
    const dupConnectedData = await dupConnectedRes.json();
    console.log('Duplicate Connection Status:', dupConnectedRes.status, 'Message:', dupConnectedData.message);
    if (dupConnectedRes.status !== 400 || !dupConnectedData.message.includes('already connected')) {
      throw new Error('Duplicate connection should be blocked with 400');
    }
    console.log(' Duplicate connection blocked correctly');

    console.log('\n--- 10. Verify Worker Appears in Farmer Worker Section (/api/farmer/workers) ---');
    const farmerWorkersRes = await fetch(`${baseUrl}/api/farmer/workers`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const farmerWorkersData = await farmerWorkersRes.json();
    const foundInActiveList = farmerWorkersData.workers.find((w) => w._id.toString() === w1._id.toString() || w.email === w1.email);
    console.log('Found in Farmer Active Workers list:', !!foundInActiveList, foundInActiveList?.name);
    if (!foundInActiveList) {
      throw new Error('Worker should appear in farmer worker section after accepting invitation');
    }
    console.log(' Worker appears in farmer worker list');

    // Clean up test users
    await User.deleteMany({ _id: { $in: [w1._id, w2._id, w3._id] } });
    await WorkerConnection.deleteMany({ worker: { $in: [w1._id, w2._id, w3._id] } });

    console.log('\n🎉 ALL 10 TESTS PASSED SUCCESSFULLY! 100% VERIFIED!\n');
  } finally {
    server.close();
    await mongoose.connection.close();
  }
}

testNameEmailSearchAndInvite().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
