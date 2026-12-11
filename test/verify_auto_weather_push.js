/**
 * Comprehensive Automated Verification Suite for:
 * 1. Scheduled Weather Checker (Vercel Cron / Server Runner)
 * 2. Real Web Push Notifications (VAPID + PushSubscription + Dead Endpoint Handling)
 * 3. Bilingual Marathi & English Localization
 * 4. Strict Farmer Data Isolation & Anti-Duplication
 */
require('dotenv').config();
const http = require('http');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const app = require('../server');
const User = require('../models/User');
const PushSubscription = require('../models/PushSubscription');
const WeatherAlert = require('../models/WeatherAlert');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const pushService = require('../utils/pushService');
const weatherCron = require('../utils/weatherCron');

let server;
let baseUrl;

async function apiRequest(path, options = {}) {
  const url = `${baseUrl}${path}`;
  const response = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = { rawText: text };
  }
  return { status: response.status, data: json, headers: response.headers };
}

async function runAutoWeatherPushVerification() {
  console.log('===============================================================');
  console.log('FARM LEDGER - AUTOMATIC WEATHER CRON & WEB PUSH VERIFICATION');
  console.log('===============================================================\n');

  // Start temporary server
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      console.log(`✓ Test server running at ${baseUrl}`);
      resolve();
    });
  });

  // Ensure DB connected
  const connectDB = require('../config/db');
  await connectDB();
  console.log('✓ Connected to MongoDB\n');

  try {
    // 0. Locate two test farmers and one worker
    const farmer1 = await User.findOne({ role: 'farmer' });
    const farmer2 = await User.findOne({ role: 'farmer', _id: { $ne: farmer1._id } });
    const worker = await User.findOne({ role: 'worker' });

    if (!farmer1 || !farmer2) {
      throw new Error('Verification requires at least 2 farmer accounts in the test database.');
    }

    const tokenFarmer1 = jwt.sign(
      { id: farmer1._id.toString(), role: farmer1.role, name: farmer1.name },
      process.env.JWT_SECRET || 'jwt_secret',
      { expiresIn: '1h' }
    );
    const tokenFarmer2 = jwt.sign(
      { id: farmer2._id.toString(), role: farmer2.role, name: farmer2.name },
      process.env.JWT_SECRET || 'jwt_secret',
      { expiresIn: '1h' }
    );
    const tokenWorker = worker
      ? jwt.sign(
          { id: worker._id.toString(), role: worker.role, name: worker.name },
          process.env.JWT_SECRET || 'jwt_secret',
          { expiresIn: '1h' }
        )
      : null;

    console.log(`Test Farmers: Farmer 1 [${farmer1.name}] (${farmer1._id}), Farmer 2 [${farmer2.name}] (${farmer2._id})\n`);

    // =========================================================================
    // SCENARIO 1: Farmer fetches VAPID Public Key (Safe, no private key exposure)
    // =========================================================================
    console.log('--- SCENARIO 1: VAPID Key API & Security ---');
    const vapidRes = await apiRequest('/api/farmer/weather/vapid-public-key', {
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
    });
    console.log('1.1 GET /api/farmer/weather/vapid-public-key status:', vapidRes.status);
    if (vapidRes.status !== 200 || !vapidRes.data.publicKey) {
      throw new Error(`Failed to retrieve VAPID public key: ${JSON.stringify(vapidRes.data)}`);
    }
    if (vapidRes.data.privateKey || JSON.stringify(vapidRes.data).includes(process.env.VAPID_PRIVATE_KEY)) {
      throw new Error('SECURITY VIOLATION: VAPID Private key was exposed in API response!');
    }
    console.log('✓ VAPID public key returned securely (private key safely isolated)');

    // Worker access blocked
    if (tokenWorker) {
      const workerVapid = await apiRequest('/api/farmer/weather/vapid-public-key', {
        headers: { Authorization: `Bearer ${tokenWorker}` },
      });
      console.log('1.2 Worker attempted to access VAPID key:', workerVapid.status);
      if (workerVapid.status !== 403) throw new Error('Worker was not blocked from VAPID key!');
      console.log('✓ Worker access strictly blocked (403)');
    }

    // =========================================================================
    // SCENARIO 2: Push Subscription Creation & MongoDB Persistence
    // =========================================================================
    console.log('\n--- SCENARIO 2: Push Subscription Storage & Multi-Device Support ---');
    const mockEndpoint1 = `https://fcm.googleapis.com/fcm/send/test-token-farmer1-${Date.now()}`;
    const mockEndpoint2 = `https://fcm.googleapis.com/fcm/send/test-token-farmer1-device2-${Date.now()}`;
    const mockEndpointF2 = `https://fcm.googleapis.com/fcm/send/test-token-farmer2-${Date.now()}`;

    // Clean up previous test subscriptions
    await PushSubscription.deleteMany({
      endpoint: { $in: [mockEndpoint1, mockEndpoint2, mockEndpointF2] },
    });

    const subPayload1 = {
      subscription: {
        endpoint: mockEndpoint1,
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISx',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      },
    };

    const subRes1 = await apiRequest('/api/farmer/weather/push-subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
      body: subPayload1,
    });
    console.log('2.1 Push subscribe Device 1 response status:', subRes1.status);
    if (![200, 201].includes(subRes1.status) || !subRes1.data.success) {
      throw new Error(`Push subscription failed: ${JSON.stringify(subRes1.data)}`);
    }

    // Verify in MongoDB
    const dbSub1 = await PushSubscription.findOne({ endpoint: mockEndpoint1 });
    if (!dbSub1 || dbSub1.farmer.toString() !== farmer1._id.toString() || !dbSub1.isActive) {
      throw new Error('PushSubscription not correctly saved in MongoDB for Farmer 1');
    }
    console.log('✓ Subscription 1 securely recorded in MongoDB tied to Farmer 1 ID');

    // Subscribe Device 2 for Farmer 1 (Multi-Device Test)
    await apiRequest('/api/farmer/weather/push-subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
      body: {
        subscription: {
          endpoint: mockEndpoint2,
          keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISx2', auth: 'tBHItJI5svbpez7KI4CCXg2' },
        },
      },
    });

    const farmer1Devices = await PushSubscription.countDocuments({ farmer: farmer1._id, isActive: true });
    console.log(`2.2 Total active devices for Farmer 1: ${farmer1Devices}`);
    if (farmer1Devices < 2) throw new Error('Multi-device subscription failed for Farmer 1');
    console.log('✓ Multi-device subscription verified');

    // Subscribe Farmer 2
    await apiRequest('/api/farmer/weather/push-subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer2}` },
      body: {
        subscription: {
          endpoint: mockEndpointF2,
          keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISxF2', auth: 'tBHItJI5svbpez7KI4CCXgF2' },
        },
      },
    });

    // Check status API for Farmer 1
    const statusRes = await apiRequest('/api/farmer/weather/push-status', {
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
    });
    console.log('2.3 Push status API response:', statusRes.data);
    if (!statusRes.data.isSubscribed || statusRes.data.devicesCount < 2) {
      throw new Error('Push status API did not report correct subscribed devices count');
    }
    console.log('✓ Push status API reports correct active subscription and device count');

    // =========================================================================
    // SCENARIO 3: Scheduled Weather Cron Authorization & Security (CRON_SECRET)
    // =========================================================================
    console.log('\n--- SCENARIO 3: Scheduled Weather Cron Security & Secret Enforcement ---');
    const cronNoAuth = await apiRequest('/api/cron/weather-alerts');
    console.log('3.1 Request with no CRON_SECRET or auth header:', cronNoAuth.status);
    if (cronNoAuth.status !== 401) throw new Error(`Scheduled cron allowed unauthorized call! Got ${cronNoAuth.status}`);
    console.log('✓ Unauthorized cron call rejected with 401');

    const cronBadSecret = await apiRequest('/api/cron/weather-alerts?secret=invalid_cron_secret_random');
    console.log('3.2 Request with invalid secret query param:', cronBadSecret.status);
    if (cronBadSecret.status !== 401) throw new Error(`Scheduled cron allowed invalid secret! Got ${cronBadSecret.status}`);
    console.log('✓ Invalid secret rejected with 401');

    // Query-string secret & spoofed x-vercel-cron header must also be rejected (HTTP 401)
    const validCronSecret = process.env.CRON_SECRET || 'farm_ledger_cron_secret_2026_secure';
    const cronQueryRejected = await apiRequest(`/api/cron/weather-alerts?secret=${validCronSecret}`);
    console.log('3.3 Request with query-string secret (deprecated):', cronQueryRejected.status);
    if (cronQueryRejected.status !== 401) {
      throw new Error(`Scheduled cron allowed deprecated query-string secret! Got ${cronQueryRejected.status}`);
    }
    const cronHeaderSpoof = await apiRequest('/api/cron/weather-alerts', {
      headers: { 'x-vercel-cron': '1' },
    });
    if (cronHeaderSpoof.status !== 401) {
      throw new Error(`Scheduled cron allowed unauthenticated x-vercel-cron header! Got ${cronHeaderSpoof.status}`);
    }
    console.log('✓ Query-string secret and spoofed x-vercel-cron header rejected with 401');

    // Test Vercel Bearer authentication: Authorization: Bearer <CRON_SECRET>
    const cronHeaderAuth = await apiRequest('/api/cron/weather-alerts', {
      headers: { Authorization: `Bearer ${validCronSecret}` },
    });
    console.log('3.4 Request with Bearer token header:', cronHeaderAuth.status, cronHeaderAuth.data?.summary);
    if (cronHeaderAuth.status !== 200 || !cronHeaderAuth.data?.success) {
      throw new Error(`Bearer header auth failed: ${JSON.stringify(cronHeaderAuth.data)}`);
    }
    console.log('✓ Strict Bearer token header auth verified');

    // =========================================================================
    // SCENARIO 4: Qualifying Weather Forecast & Alert Generation
    // =========================================================================
    console.log('\n--- SCENARIO 4: Weather Evaluation & Automated Alert Generation ---');
    // Ensure Farmer 1 has an active farm location (e.g. Niphad, Nashik)
    let f1Loc = await FarmLocation.findOne({ farmer: farmer1._id, isDefault: true });
    if (!f1Loc) {
      f1Loc = await FarmLocation.create({
        farmer: farmer1._id,
        farmName: 'Main Vineyard & Wheat Plot',
        state: 'Maharashtra',
        district: 'Nashik',
        taluka: 'Niphad',
        village: 'Niphad',
        latitude: 20.0753,
        longitude: 74.1086,
        isDefault: true,
      });
    }

    // Set farmer preferences to guarantee alert trigger (e.g. rain threshold low, or test thresholds)
    await WeatherPreference.findOneAndUpdate(
      { farmer: farmer1._id },
      {
        preferredLanguage: 'mr',
        rainAlert: true,
        rainProbThreshold: 1, // trigger easily for test
        rainThresholdMm: 0.1,
        windAlert: true,
        windThresholdKmh: 10,
        tempHighAlert: true,
        tempHighThresholdC: 25,
        tempLowAlert: true,
        tempLowThresholdC: 15,
        browserNotifications: true,
      },
      { upsert: true, new: true }
    );

    // Run the scheduler directly
    const cronResult = await weatherCron.runWeatherAlertsCron();
    console.log('4.1 Scheduler execution result:', {
      totalFarmers: cronResult.totalFarmers,
      totalPlots: cronResult.uniquePlotsEvaluated,
      newAlertsGenerated: cronResult.totalAlertsGenerated,
      pushesDispatched: cronResult.pushNotificationsSent,
    });
    if (cronResult.totalFarmers < 1) throw new Error('No farmers evaluated in cron execution');
    console.log('✓ Scheduled weather checker evaluated real farm locations');

    // =========================================================================
    // SCENARIO 5: Stored in MongoDB WeatherAlert for Specific Farmer
    // =========================================================================
    console.log('\n--- SCENARIO 5: MongoDB WeatherAlert Record Verification ---');
    const alertsF1 = await WeatherAlert.find({ farmer: farmer1._id }).sort({ createdAt: -1 }).limit(3);
    console.log(`5.1 Stored alerts for Farmer 1: ${alertsF1.length}`);
    if (alertsF1.length === 0) {
      throw new Error('No WeatherAlert records generated in MongoDB for Farmer 1');
    }
    const sampleAlert = alertsF1[0];
    console.log('Sample Alert Details:');
    console.log(`- Type: ${sampleAlert.alertType}, Severity: ${sampleAlert.severity}`);
    console.log(`- Title (EN): ${sampleAlert.titleEn}`);
    console.log(`- Title (MR): ${sampleAlert.titleMr}`);
    console.log(`- Measurements:`, sampleAlert.measurements);
    console.log(`- Expected Period (EN): ${sampleAlert.expectedPeriodEn}`);
    console.log(`- Expected Period (MR): ${sampleAlert.expectedPeriodMr}`);
    console.log(`- Precaution (MR): ${sampleAlert.precautionMr}`);
    if (!sampleAlert.titleMr || !sampleAlert.precautionMr || !sampleAlert.measurements) {
      throw new Error('WeatherAlert missing required bilingual fields or measurement proof');
    }
    console.log('✓ WeatherAlert record contains full measurements, precautions, and bilingual text');

    // =========================================================================
    // SCENARIO 6: Anti-Duplication & Cooldown Mechanism
    // =========================================================================
    console.log('\n--- SCENARIO 6: Anti-Duplication & Cooldown Mechanism ---');
    const countBefore = await WeatherAlert.countDocuments({ farmer: farmer1._id });
    // Re-run the cron immediately with the same forecast
    const cronPass2 = await weatherCron.runWeatherAlertsCron();
    const countAfter = await WeatherAlert.countDocuments({ farmer: farmer1._id });
    console.log(`6.1 Alerts count before pass 2: ${countBefore}, after pass 2: ${countAfter}`);
    if (countAfter > countBefore) {
      throw new Error(`Deduplication failed! Created duplicate alerts: ${countAfter - countBefore}`);
    }
    console.log('✓ Deduplication verified: no duplicate alerts generated for the same forecast event within cooldown');

    // =========================================================================
    // SCENARIO 7: In-App Notifications & Unread / Read Lifecycle
    // =========================================================================
    console.log('\n--- SCENARIO 7: In-App Notification Center & Bell Status ---');
    const notifsRes = await apiRequest('/api/farmer/weather/notifications', {
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
    });
    console.log('7.1 GET /api/farmer/weather/notifications status:', notifsRes.status);
    console.log(`Notifications count: ${notifsRes.data.notifications?.length}, unreadCount: ${notifsRes.data.unreadCount}`);
    if (notifsRes.status !== 200 || !Array.isArray(notifsRes.data.notifications)) {
      throw new Error('Failed to retrieve in-app weather notifications');
    }

    // Mark single notification read
    if (notifsRes.data.notifications.length > 0) {
      const firstId = notifsRes.data.notifications[0]._id;
      const markSingle = await apiRequest(`/api/farmer/weather/notifications/${firstId}/read`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tokenFarmer1}` },
      });
      console.log('7.2 Mark single read status:', markSingle.status, markSingle.data.alert?.isRead);
      if (markSingle.status !== 200 || !markSingle.data.alert?.isRead) {
        throw new Error('Mark single notification read failed');
      }
    }

    // Mark all read
    const markAll = await apiRequest('/api/farmer/weather/notifications/read-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
    });
    console.log('7.3 Mark all read response unreadCount:', markAll.data.unreadCount);
    if (markAll.status !== 200 || markAll.data.unreadCount !== 0) {
      throw new Error('Mark all read failed to clear unread count');
    }
    console.log('✓ In-app notifications and read/unread badge operations verified');

    // =========================================================================
    // SCENARIO 8: Strict Multi-Tenant Isolation
    // =========================================================================
    console.log('\n--- SCENARIO 8: Strict Farmer Multi-Tenant Data Isolation ---');
    // Farmer 2 attempts to mark Farmer 1's notification read
    const f1Alert = await WeatherAlert.findOne({ farmer: farmer1._id });
    if (f1Alert) {
      const crossTenantRead = await apiRequest(`/api/farmer/weather/notifications/${f1Alert._id}/read`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tokenFarmer2}` },
      });
      console.log('8.1 Farmer 2 attempting to modify Farmer 1 notification:', crossTenantRead.status);
      if (crossTenantRead.status !== 404) {
        throw new Error(`Cross-tenant security violation: expected 404, got ${crossTenantRead.status}`);
      }
      console.log('✓ Cross-tenant notification access strictly prevented (404)');
    }

    // Farmer 2 attempts to unsubscribe Farmer 1's endpoint
    const isolateF1Endpoint = `https://fcm.googleapis.com/fcm/send/isolate-token-f1-${Date.now()}`;
    await PushSubscription.create({
      farmer: farmer1._id,
      endpoint: isolateF1Endpoint,
      keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISx', auth: 'tBHItJI5svbpez7KI4CCXg' },
      isActive: true,
      failureCount: 0,
    });

    const crossTenantUnsub = await apiRequest('/api/farmer/weather/push-unsubscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer2}` },
      body: { endpoint: isolateF1Endpoint },
    });
    console.log('8.2 Farmer 2 attempting to unsubscribe Farmer 1 device:', crossTenantUnsub.status);
    if (crossTenantUnsub.status !== 404) {
      throw new Error(`Expected 404 when unsubscribing another farmer's device, got ${crossTenantUnsub.status}`);
    }
    const stillActiveF1 = await PushSubscription.findOne({ endpoint: isolateF1Endpoint });
    if (!stillActiveF1 || !stillActiveF1.isActive) {
      throw new Error('Cross-tenant unsub breached! Farmer 1 subscription was touched by Farmer 2');
    }
    console.log('✓ Cross-tenant push subscription tamper prevented: Farmer 1 subscription remains intact');
    await PushSubscription.deleteOne({ endpoint: isolateF1Endpoint });

    // =========================================================================
    // SCENARIO 9: Test Push API (Simulated Web Push Delivery)
    // =========================================================================
    console.log('\n--- SCENARIO 9: Test Push Delivery API ---');
    const testPushEndpoint = `https://fcm.googleapis.com/fcm/send/test-push-token-${Date.now()}`;
    await PushSubscription.create({
      farmer: farmer1._id,
      endpoint: testPushEndpoint,
      keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISx', auth: 'tBHItJI5svbpez7KI4CCXg' },
      isActive: true,
      failureCount: 0,
    });

    const testPushRes = await apiRequest('/api/farmer/weather/send-test-push', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
    });
    console.log('9.1 POST /api/farmer/weather/send-test-push response:', testPushRes.status, testPushRes.data);
    if (testPushRes.status !== 200 || !testPushRes.data.success) {
      throw new Error('Test push notification endpoint failed');
    }
    console.log('✓ Test Push API executed without errors');
    await PushSubscription.deleteOne({ endpoint: testPushEndpoint });

    // =========================================================================
    // SCENARIO 10: Automatic Dead / Expired Subscription Cleanup (410 / 404)
    // =========================================================================
    console.log('\n--- SCENARIO 10: Dead / Expired Subscription Handling (HTTP 410 / 404) ---');
    const deadEndpoint = `https://fcm.googleapis.com/fcm/send/dead-endpoint-${Date.now()}`;
    await PushSubscription.create({
      farmer: farmer1._id,
      endpoint: deadEndpoint,
      keys: { p256dh: 'invalid_test_p256dh', auth: 'invalid_test_auth' },
      isActive: true,
      failureCount: 0,
    });

    console.log('10.1 Created dummy dead subscription:', deadEndpoint);
    // Simulate push dispatch failure with 410 Gone error
    const simulatedError410 = { statusCode: 410, message: 'Push subscription has expired or is no longer valid' };
    await pushService.handlePushDeliveryError(deadEndpoint, simulatedError410);

    const checkDead = await PushSubscription.findOne({ endpoint: deadEndpoint });
    console.log('10.2 Dead subscription after 410 error:', checkDead ? `isActive=${checkDead.isActive}` : 'Deleted');
    if (checkDead && checkDead.isActive) {
      throw new Error('Dead subscription was not deactivated upon 410 Gone error!');
    }
    console.log('✓ Expired/dead endpoint safely handled and deactivated');

    // Clean up dummy
    await PushSubscription.deleteOne({ endpoint: deadEndpoint });

    // =========================================================================
    // SCENARIO 11: Farmer Unsubscribes Push
    // =========================================================================
    console.log('\n--- SCENARIO 11: Push Unsubscribe Flow ---');
    await PushSubscription.findOneAndUpdate(
      { endpoint: mockEndpoint1 },
      { farmer: farmer1._id, keys: { p256dh: 'test', auth: 'test' }, isActive: true, failureCount: 0 },
      { upsert: true }
    );
    const unsubRes = await apiRequest('/api/farmer/weather/push-unsubscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmer1}` },
      body: { endpoint: mockEndpoint1 },
    });
    console.log('11.1 Push unsubscribe response status:', unsubRes.status, unsubRes.data);
    if (unsubRes.status !== 200 || !unsubRes.data.success) {
      throw new Error('Push unsubscribe request failed');
    }

    const unsubDoc = await PushSubscription.findOne({ endpoint: mockEndpoint1 });
    if (unsubDoc && unsubDoc.isActive) {
      throw new Error('PushSubscription document still marked active after unsubscribe');
    }
    console.log('✓ Unsubscribed device successfully marked inactive in MongoDB');

    // Clean up remaining test subscriptions
    await PushSubscription.deleteMany({
      endpoint: { $in: [mockEndpoint1, mockEndpoint2, mockEndpointF2] },
    });

    // =========================================================================
    // SCENARIO 12: Vercel Cron Configuration Validation
    // =========================================================================
    console.log('\n--- SCENARIO 12: Vercel Cron & Infrastructure Configuration ---');
    const fs = require('fs');
    const path = require('path');
    const vercelConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
    console.log('12.1 vercel.json crons configuration:', vercelConfig.crons);
    if (!Array.isArray(vercelConfig.crons) || vercelConfig.crons.length === 0) {
      throw new Error('vercel.json is missing crons array configuration!');
    }
    const weatherCronEntry = vercelConfig.crons.find((c) => c.path === '/api/cron/weather-alerts');
    if (!weatherCronEntry || !weatherCronEntry.schedule) {
      throw new Error('vercel.json is missing /api/cron/weather-alerts cron entry!');
    }
    console.log(`✓ Vercel Cron verified: path "${weatherCronEntry.path}", schedule "${weatherCronEntry.schedule}"`);

    // Verify service worker exists and is syntactically sound
    const swPath = path.join(__dirname, '../public/sw.js');
    if (!fs.existsSync(swPath)) throw new Error('public/sw.js missing!');
    const swContent = fs.readFileSync(swPath, 'utf8');
    if (!swContent.includes('push') || !swContent.includes('notificationclick')) {
      throw new Error('public/sw.js missing push or notificationclick event listeners');
    }
    console.log('✓ Service Worker (public/sw.js) contains standard Web Push event handlers');

    // =========================================================================
    // SCENARIO 13: Bilingual Language Integrity Check
    // =========================================================================
    console.log('\n--- SCENARIO 13: Bilingual Marathi & English Notification Integrity ---');
    const latestAlerts = await WeatherAlert.find({ farmer: farmer1._id }).limit(2);
    for (const alert of latestAlerts) {
      console.log(`Checking Alert [${alert.alertType}]:`);
      console.log(`  EN: "${alert.titleEn}" -> "${alert.messageEn.substring(0, 60)}..."`);
      console.log(`  MR: "${alert.titleMr}" -> "${alert.messageMr.substring(0, 60)}..."`);
      if (!/[\u0900-\u097F]/.test(alert.titleMr)) {
        throw new Error(`Marathi title does not contain valid Devanagari script: ${alert.titleMr}`);
      }
      if (!/[\u0900-\u097F]/.test(alert.messageMr)) {
        throw new Error(`Marathi message does not contain valid Devanagari script: ${alert.messageMr}`);
      }
    }
    console.log('✓ All alerts contain authentic Devanagari Marathi text and English equivalents');

    console.log('\n===============================================================');
    console.log('🎉 ALL 13 AUTO WEATHER & PUSH NOTIFICATION SCENARIOS PASSED 100%!');
    console.log('===============================================================\n');
  } finally {
    if (server) {
      await new Promise((r) => server.close(r));
    }
    await mongoose.connection.close();
  }
}

runAutoWeatherPushVerification().catch((err) => {
  console.error('\n❌ Verification Failed:', err);
  process.exit(1);
});
