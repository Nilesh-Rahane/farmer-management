/**
 * Automated Test Suite: Google OAuth 2.0 / Google Identity Services Authentication
 * Covers:
 * 1. GET /api/auth/google/config endpoint
 * 2. Missing credential token rejection (400)
 * 3. Invalid Google ID token rejection (401)
 * 4. New User Registration as Farmer via Google Token
 * 5. New User Registration as Worker via Google Token
 * 6. Duplicate Email Prevention & Seamless Login for Existing Users
 * 7. Inactive / Deactivated User Rejection (403)
 * 8. Regular Password Login & Google Account without Password Notification
 */

require('dotenv').config();
const http = require('http');
const mongoose = require('mongoose');
const { OAuth2Client } = require('google-auth-library');
const app = require('../server');
const User = require('../models/User');

const TEST_PORT = 5098;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

let server;
const originalVerifyIdToken = OAuth2Client.prototype.verifyIdToken;

async function startServer() {
  return new Promise((resolve, reject) => {
    server = app.listen(TEST_PORT, (err) => {
      if (err) return reject(err);
      console.log(`Test server running on ${BASE_URL}`);
      resolve();
    });
  });
}

async function stopServer() {
  OAuth2Client.prototype.verifyIdToken = originalVerifyIdToken;
  if (server) {
    await new Promise((res) => server.close(res));
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}

async function runTests() {
  console.log('====================================================');
  console.log('🚀 STARTING GOOGLE OAUTH 2.0 TEST SUITE');
  console.log('====================================================\n');

  await startServer();

  // Test 1: Config endpoint
  console.log('TEST 1: Verifying GET /api/auth/google/config...');
  const configRes = await fetch(`${BASE_URL}/api/auth/google/config`);
  const configData = await configRes.json();
  if (!configRes.ok || !configData.success) {
    throw new Error(`Config endpoint failed: ${JSON.stringify(configData)}`);
  }
  if (!configData.clientId) {
    throw new Error('Expected clientId to be returned from config endpoint');
  }
  console.log(` Config endpoint returned Client ID: ${configData.clientId.slice(0, 15)}...`);

  // Test 2: Missing credential token
  console.log('\nTEST 2: Verifying missing credential rejection (400)...');
  const missingRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const missingData = await missingRes.json();
  if (missingRes.status !== 400 || missingData.success !== false) {
    throw new Error(`Expected 400 for missing token, got ${missingRes.status}: ${JSON.stringify(missingData)}`);
  }
  console.log(' Missing credential correctly rejected with 400:', missingData.message);

  // Test 3: Invalid token rejection
  console.log('\nTEST 3: Verifying invalid Google token rejection (401)...');
  const invalidRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: 'this.is.a.completely.bogus.token' }),
  });
  const invalidData = await invalidRes.json();
  if (invalidRes.status !== 401 || invalidData.success !== false) {
    throw new Error(`Expected 401 for invalid token, got ${invalidRes.status}: ${JSON.stringify(invalidData)}`);
  }
  console.log(' Invalid token correctly rejected with 401:', invalidData.message);

  // Mock verifyIdToken for simulating verified Google tokens in subsequent tests
  let mockPayload = null;
  OAuth2Client.prototype.verifyIdToken = async function ({ idToken }) {
    if (idToken === 'bogus') {
      throw new Error('Invalid signature');
    }
    return {
      getPayload: () => mockPayload,
    };
  };

  // Test 4: New User Registration as Farmer via Google
  const farmerGoogleEmail = `google_farmer_${Date.now()}@gmail.com`;
  mockPayload = {
    email: farmerGoogleEmail,
    email_verified: true,
    name: 'Ramesh Patil',
    sub: `google_sub_${Date.now()}_1`,
    picture: 'https://lh3.googleusercontent.com/test-farmer.jpg',
  };

  console.log(`\nTEST 4: New Farmer Registration via Google (${farmerGoogleEmail})...`);
  const farmerRegRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      credential: 'valid_mock_token_farmer',
      role: 'farmer',
      farmName: 'Patil Organic Farms',
      farmLocation: 'Nashik, Maharashtra',
      farmSizeAcres: 25,
      phone: '+91 98221 11111',
    }),
  });
  const farmerRegData = await farmerRegRes.json();
  if (farmerRegRes.status !== 201 || !farmerRegData.token) {
    throw new Error(`Farmer registration failed: ${JSON.stringify(farmerRegData)}`);
  }
  if (farmerRegData.user.role !== 'farmer' || farmerRegData.isNewUser !== true) {
    throw new Error(`Expected role farmer and isNewUser true, got: ${JSON.stringify(farmerRegData.user)}`);
  }
  console.log(' Farmer registered with Google ID:', farmerRegData.user.id);
  console.log(' Farm Name:', farmerRegData.user.farmName);
  console.log(' JWT Token generated:', farmerRegData.token.slice(0, 20) + '...');

  // Test 5: Verify authenticated request using the issued JWT
  console.log('\nTEST 5: Testing GET /api/auth/me with Google user token...');
  const meRes = await fetch(`${BASE_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${farmerRegData.token}` },
  });
  const meData = await meRes.json();
  if (!meRes.ok || meData.user.email !== farmerGoogleEmail) {
    throw new Error(`GET /api/auth/me failed for Google user: ${JSON.stringify(meData)}`);
  }
  console.log(' User identity verified from JWT token:', meData.user.name, `(${meData.user.role})`);

  // Test 6: New User Registration as Worker via Google
  const workerGoogleEmail = `google_worker_${Date.now()}@gmail.com`;
  mockPayload = {
    email: workerGoogleEmail,
    email_verified: true,
    name: 'Suresh More',
    sub: `google_sub_${Date.now()}_2`,
    picture: 'https://lh3.googleusercontent.com/test-worker.jpg',
  };

  console.log(`\nTEST 6: New Worker Registration via Google (${workerGoogleEmail})...`);
  const workerRegRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      credential: 'valid_mock_token_worker',
      role: 'worker',
      phone: '+91 98222 22222',
    }),
  });
  const workerRegData = await workerRegRes.json();
  if (workerRegRes.status !== 201 || !workerRegData.token) {
    throw new Error(`Worker registration failed: ${JSON.stringify(workerRegData)}`);
  }
  if (workerRegData.user.role !== 'worker' || workerRegData.isNewUser !== true) {
    throw new Error(`Expected role worker and isNewUser true, got: ${JSON.stringify(workerRegData.user)}`);
  }
  console.log(' Worker registered with Google ID:', workerRegData.user.id);
  console.log(' Role:', workerRegData.user.role);

  // Test 7: Duplicate Email Prevention & Seamless Login for Existing Users
  console.log('\nTEST 7: Logging in again with existing Google email (No duplicates)...');
  mockPayload = {
    email: farmerGoogleEmail,
    email_verified: true,
    name: 'Ramesh Patil',
    sub: `google_sub_farmer`,
    picture: 'https://lh3.googleusercontent.com/test-farmer.jpg',
  };
  const existingCountBefore = await User.countDocuments({ email: farmerGoogleEmail });
  const loginAgainRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      credential: 'valid_mock_token_farmer',
      role: 'worker', // Even if requested role is worker, existing user's farmer role is preserved!
    }),
  });
  const loginAgainData = await loginAgainRes.json();
  const existingCountAfter = await User.countDocuments({ email: farmerGoogleEmail });

  if (loginAgainRes.status !== 200 || !loginAgainData.token) {
    throw new Error(`Login again failed: ${JSON.stringify(loginAgainData)}`);
  }
  if (existingCountAfter !== existingCountBefore || existingCountAfter !== 1) {
    throw new Error(`Duplicate account created! Found ${existingCountAfter} accounts for ${farmerGoogleEmail}`);
  }
  if (loginAgainData.user.role !== 'farmer' || loginAgainData.isNewUser !== false) {
    throw new Error(`Expected existing farmer role to be preserved: ${JSON.stringify(loginAgainData)}`);
  }
  console.log(' Seamless login succeeded for existing account. Duplicate count: 0 (Strict 1 account).');
  console.log(' Role preserved:', loginAgainData.user.role);

  // Test 8: Inactive / Deactivated User Rejection (403)
  console.log('\nTEST 8: Deactivated user Google login rejection (403)...');
  await User.updateOne({ email: farmerGoogleEmail }, { status: 'inactive' });
  const inactiveRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: 'valid_mock_token_farmer' }),
  });
  const inactiveData = await inactiveRes.json();
  if (inactiveRes.status !== 403 || inactiveData.success !== false) {
    throw new Error(`Expected 403 for inactive user, got ${inactiveRes.status}`);
  }
  console.log(' Deactivated user correctly blocked with 403:', inactiveData.message);

  // Restore user to active
  await User.updateOne({ email: farmerGoogleEmail }, { status: 'active' });

  // Test 9: Trying to login with password on account created via Google
  console.log('\nTEST 9: Attempting email/password login on Google account without password...');
  const passRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: farmerGoogleEmail, password: 'random_password_123' }),
  });
  const passData = await passRes.json();
  if (passRes.status !== 400 || !passData.message.includes('Google Sign-In')) {
    throw new Error(`Expected notice about Google Sign-In, got: ${JSON.stringify(passData)}`);
  }
  console.log(' Helpful Google notice received:', passData.message);

  // Test 10: Existing regular user logging in with Google
  console.log('\nTEST 10: Existing password user logging in with matching Google email...');
  const regularEmail = `regular_user_${Date.now()}@farmledger.com`;
  const regUserRes = await fetch(`${BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Anand Kumar',
      email: regularEmail,
      password: 'password123',
      role: 'farmer',
      farmName: 'Kumar Farm',
    }),
  });
  const regUserData = await regUserRes.json();
  if (!regUserRes.ok) {
    throw new Error(`Failed to create regular user: ${JSON.stringify(regUserData)}`);
  }
  console.log(' Regular user created with email/password');

  // Now login with Google using that same email
  mockPayload = {
    email: regularEmail,
    email_verified: true,
    name: 'Anand Kumar Google',
    sub: `google_sub_${Date.now()}_3`,
    picture: 'https://lh3.googleusercontent.com/test-kumar.jpg',
  };
  const linkGoogleRes = await fetch(`${BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: 'valid_mock_token_anand' }),
  });
  const linkGoogleData = await linkGoogleRes.json();
  if (!linkGoogleRes.ok || linkGoogleData.user.email !== regularEmail) {
    throw new Error(`Google login for regular user failed: ${JSON.stringify(linkGoogleData)}`);
  }
  // Verify regular password login still works too!
  const regularLoginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: regularEmail, password: 'password123' }),
  });
  const regularLoginData = await regularLoginRes.json();
  if (!regularLoginRes.ok || !regularLoginData.token) {
    throw new Error(`Regular password login failed after Google link: ${JSON.stringify(regularLoginData)}`);
  }
  console.log(' Existing user can log in with BOTH Google and password seamlessly!');

  // Cleanup test users
  await User.deleteMany({
    email: { $in: [farmerGoogleEmail, workerGoogleEmail, regularEmail] },
  });
  console.log('\n Cleaned up temporary test users.');

  console.log('\n====================================================');
  console.log('🎉 ALL 10 GOOGLE OAUTH & AUTH INTEGRATION TESTS PASSED!');
  console.log('====================================================\n');
}

runTests()
  .catch((err) => {
    console.error('\n❌ Test suite failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopServer();
  });
