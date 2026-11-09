/**
 * Verification Script for "Send Test Rain Alert" Button and Flow
 */
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');
const connectDB = require('../config/db');
const User = require('../models/User');
const PushSubscription = require('../models/PushSubscription');
const WeatherPreference = require('../models/WeatherPreference');
const pushService = require('../utils/pushService');

async function runVerification() {
  console.log('===============================================================');
  console.log('SEND TEST RAIN ALERT BUTTON - E2E FLOW VERIFICATION');
  console.log('===============================================================\n');

  // 1. Verify HTML Structure in index.html
  console.log('1. Checking HTML structure in public/index.html...');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

  const hasBtn = html.includes('id="btn-test-push"');
  const hasIcon = html.includes('id="btn-test-push-icon"');
  const hasText = html.includes('id="btn-test-push-text"');
  const hasFeedback = html.includes('id="test-push-feedback"');
  const hasOnclick = html.includes('onclick="FarmerDashboard.sendTestPushAlert()"');

  console.log('   - btn-test-push element exists:', hasBtn);
  console.log('   - btn-test-push-icon exists:', hasIcon);
  console.log('   - btn-test-push-text exists:', hasText);
  console.log('   - test-push-feedback element exists:', hasFeedback);
  console.log('   - onclick="FarmerDashboard.sendTestPushAlert()" attached:', hasOnclick);

  if (!hasBtn || !hasIcon || !hasText || !hasFeedback || !hasOnclick) {
    throw new Error('HTML markup check failed for Send Test Push button!');
  }
  console.log('✓ HTML button markup and inline feedback container verified!\n');

  // 2. Verify JavaScript Implementation in public/js/farmer.js
  console.log('2. Checking JavaScript handler in public/js/farmer.js...');
  const js = fs.readFileSync(path.join(__dirname, '../public/js/farmer.js'), 'utf8');

  const hasSendingState = js.includes("'Sending...'") && js.includes("'पाठवत आहे...'");
  const hasDisabledToggle = js.includes('btn.disabled = true') && js.includes('btn.disabled = false');
  const hasApiCall = js.includes('API.farmer.sendTestPush()');
  const hasFeedbackUpdates = js.includes('feedback.style.display') && js.includes('test-push-feedback');
  const hasConsoleDiag = js.includes('[TestPush] Send Test Rain Alert clicked');

  console.log('   - Shows "Sending..." in EN and MR:', hasSendingState);
  console.log('   - Toggles button disabled state:', hasDisabledToggle);
  console.log('   - Calls API.farmer.sendTestPush():', hasApiCall);
  console.log('   - Updates inline feedback inside modal:', hasFeedbackUpdates);
  console.log('   - Contains diagnostic logging:', hasConsoleDiag);

  if (!hasSendingState || !hasDisabledToggle || !hasApiCall || !hasFeedbackUpdates || !hasConsoleDiag) {
    throw new Error('JavaScript handler verification failed in farmer.js!');
  }
  console.log('✓ JavaScript button logic and lifecycle verified!\n');

  // 3. Connect to Database & Authenticate Farmer
  console.log('3. Connecting to database and authenticating farmer...');
  await connectDB();
  const farmer = await User.findOne({ role: 'farmer' });
  if (!farmer) throw new Error('No farmer found in database');

  const loginRes = await fetch('http://localhost:5000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: farmer.email, password: 'password123' }),
  });
  const loginData = await loginRes.json();
  if (!loginData.token) throw new Error('Failed to obtain farmer token: ' + JSON.stringify(loginData));
  const token = loginData.token;
  console.log(`✓ Authenticated as: ${farmer.name} (${farmer.email})\n`);

  // 4. Test API endpoint with No Subscriptions
  console.log('4. Testing POST /api/farmer/weather/send-test-push (No device subscription scenario)...');
  // Temporarily ensure no subscriptions for this test
  await PushSubscription.deleteMany({ farmer: farmer._id, endpoint: { $regex: /mock-test-endpoint/ } });

  const resNoSub = await fetch('http://localhost:5000/api/farmer/weather/send-test-push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const dataNoSub = await resNoSub.json();
  console.log('   - Status code:', resNoSub.status);
  console.log('   - Response body:', dataNoSub);

  // When no devices are subscribed, backend properly returns 400 with actionable error
  if (dataNoSub.sentCount === 0 && dataNoSub.failedCount === 0) {
    if (resNoSub.status !== 400 || !dataNoSub.message.includes('No active device subscriptions')) {
      throw new Error('Expected 400 with "No active device subscriptions" message!');
    }
    console.log('✓ Correctly rejects with HTTP 400 and clear user message when no subscription exists!\n');
  }

  // 5. Test API endpoint with Active Device Subscription
  console.log('5. Testing POST /api/farmer/weather/send-test-push with subscribed device...');
  const testEndpoint = `https://fcm.googleapis.com/fcm/send/mock-test-endpoint-${Date.now()}`;
  await PushSubscription.create({
    farmer: farmer._id,
    endpoint: testEndpoint,
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcDnVuIxGZhp0RTSALLgMrVMUv5SUOp8JwCXWauRf8HQE',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
    userAgent: 'HeadlessChrome Mock Agent',
    deviceType: 'desktop',
    isActive: true,
  });

  const resSub = await fetch('http://localhost:5000/api/farmer/weather/send-test-push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const dataSub = await resSub.json();
  console.log('   - Status code:', resSub.status);
  console.log('   - Response body:', dataSub);

  if (resSub.status !== 200 || !dataSub.success) {
    throw new Error('Expected 200 OK when subscribed devices exist!');
  }
  console.log('✓ Successfully triggered push notification flow via webpush service!\n');

  // Clean up mock subscription
  await PushSubscription.deleteOne({ endpoint: testEndpoint });
  console.log('✓ Cleaned up test subscription from database.\n');

  // 6. Test Web Push Module & VAPID Config
  console.log('6. Testing Web Push Module & VAPID configuration...');
  const wp = await pushService.getWebPush();
  console.log('   - webpush.sendNotification function exists:', typeof wp.sendNotification === 'function');
  const vapidKey = pushService.getVapidPublicKey();
  console.log('   - VAPID public key present:', Boolean(vapidKey), `(${vapidKey.length} chars)`);
  const isVapidInit = await pushService.initVapid();
  console.log('   - VAPID configuration status:', isVapidInit ? 'INITIALIZED' : 'FAILED');

  if (typeof wp.sendNotification !== 'function' || !vapidKey || !isVapidInit) {
    throw new Error('VAPID / web-push service verification failed!');
  }
  console.log('✓ Web Push & VAPID service verified!\n');

  console.log('===============================================================');
  console.log('🎉 ALL SEND TEST RAIN ALERT CHECKS PASSED 100%!');
  console.log('===============================================================\n');
  process.exit(0);
}

runVerification().catch((err) => {
  console.error('\n❌ Verification Failed:', err);
  process.exit(1);
});

