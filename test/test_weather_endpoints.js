const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
require('dotenv').config();
const app = require('../server');
const User = require('../models/User');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const WeatherAlert = require('../models/WeatherAlert');

async function runTests() {
  console.log('=== WEATHER API & ACCESS CONTROL TEST SUITE ===');
  await mongoose.connect(process.env.MONGODB_URI);

  // 1. Find or create Farmer A, Farmer B, and a Worker
  let farmerA = await User.findOne({ role: 'farmer' });
  let worker = await User.findOne({ role: 'worker' });
  let farmerB = await User.findOne({ role: 'farmer', _id: { $ne: farmerA._id } });

  if (!farmerA) throw new Error('No farmer found in database');
  if (!worker) throw new Error('No worker found in database');
  if (!farmerB) {
    farmerB = await User.create({
      name: 'Test Farmer B',
      email: 'farmer_b_weather_test@farmledger.com',
      password: 'password123',
      role: 'farmer',
      farmName: 'Farm B',
      farmLocation: 'Nashik, Maharashtra',
    });
  }

  const jwtSecret = process.env.JWT_SECRET || 'super_secret_farm_ledger_jwt_key_2026_dev';
  const tokenFarmerA = jwt.sign({ id: farmerA._id }, jwtSecret, { expiresIn: '1h' });
  const tokenFarmerB = jwt.sign({ id: farmerB._id }, jwtSecret, { expiresIn: '1h' });
  const tokenWorker = jwt.sign({ id: worker._id }, jwtSecret, { expiresIn: '1h' });

  // Start temporary server for testing HTTP endpoints
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // TEST 1: Unauthenticated access blocked (HTTP 401)
    console.log('\n[Test 1] Testing unauthenticated access to /api/farmer/weather...');
    const resNoAuth = await fetch(`${baseUrl}/api/farmer/weather`);
    console.log('Status:', resNoAuth.status);
    if (resNoAuth.status !== 401) throw new Error(`Expected 401, got ${resNoAuth.status}`);
    console.log('PASS: Unauthenticated access blocked with 401');

    // TEST 2: Worker role access blocked (HTTP 403)
    console.log('\n[Test 2] Testing Worker access to /api/farmer/weather...');
    const resWorker = await fetch(`${baseUrl}/api/farmer/weather`, {
      headers: { Authorization: `Bearer ${tokenWorker}` },
    });
    console.log('Status:', resWorker.status);
    const workerBody = await resWorker.json();
    console.log('Worker response message:', workerBody.message);
    if (resWorker.status !== 403) throw new Error(`Expected 403, got ${resWorker.status}`);
    console.log('PASS: Worker access denied with 403');

    // TEST 3: Authenticated Farmer access granted (HTTP 200) with real weather data
    console.log('\n[Test 3] Testing Farmer A access to /api/farmer/weather...');
    const resFarmerA = await fetch(`${baseUrl}/api/farmer/weather`, {
      headers: { Authorization: `Bearer ${tokenFarmerA}` },
    });
    console.log('Status:', resFarmerA.status);
    const farmerABody = await resFarmerA.json();
    if (resFarmerA.status !== 200 || !farmerABody.success) {
      throw new Error(`Farmer A request failed: ${JSON.stringify(farmerABody)}`);
    }

    console.log('Weather data verification:');
    console.log('- Location:', farmerABody.farmLocation.district, farmerABody.farmLocation.state);
    console.log('- Coordinates:', farmerABody.farmLocation.latitude, farmerABody.farmLocation.longitude);
    console.log('- Temperature (°C):', farmerABody.weather.current.temperatureC);
    console.log('- Feels like (°C):', farmerABody.weather.current.feelsLikeC);
    console.log('- Condition (EN):', farmerABody.weather.current.conditionEn);
    console.log('- Condition (MR):', farmerABody.weather.current.conditionMr);
    console.log('- 7-Day Forecast Days:', farmerABody.weather.daily.length);
    console.log('- Crop Advisories Count:', farmerABody.cropAdvisories.length);
    console.log('- Data Source:', farmerABody.weather.source);

    if (typeof farmerABody.weather.current.temperatureC !== 'number') {
      throw new Error('Missing real temperature value');
    }
    if (farmerABody.weather.daily.length !== 7) {
      throw new Error(`Expected 7 forecast days, got ${farmerABody.weather.daily.length}`);
    }
    console.log('PASS: Authenticated Farmer receives real weather data and 7-day forecast');

    // TEST 4: Farmer A vs Farmer B Data Isolation
    console.log('\n[Test 4] Testing Farmer A vs Farmer B location & preferences isolation...');
    // Create custom location for Farmer A
    const resAddLocA = await fetch(`${baseUrl}/api/farmer/weather/locations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenFarmerA}`,
      },
      body: JSON.stringify({
        farmName: "Farmer A Private Plot",
        state: "Maharashtra",
        district: "Nashik",
        taluka: "Niphad",
        village: "Lasalgaon",
        latitude: 20.0753,
        longitude: 74.1086,
        isDefault: false,
      }),
    });
    const locA = (await resAddLocA.json()).location;
    console.log('Created Location for Farmer A:', locA._id);

    // Verify Farmer B CANNOT see Farmer A's location
    const resLocsB = await fetch(`${baseUrl}/api/farmer/weather/locations`, {
      headers: { Authorization: `Bearer ${tokenFarmerB}` },
    });
    const locsB = (await resLocsB.json()).locations;
    const leakFound = locsB.some((l) => l._id.toString() === locA._id.toString());
    if (leakFound) throw new Error('Security Breach: Farmer B can see Farmer A location!');
    console.log('PASS: Farmer B cannot see Farmer A private locations');

    // Verify Farmer B CANNOT delete or modify Farmer A's location (HTTP 404)
    const resDeleteByB = await fetch(`${baseUrl}/api/farmer/weather/locations/${locA._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenFarmerB}` },
    });
    if (resDeleteByB.status !== 404) {
      throw new Error(`Expected 404 when Farmer B attempts deleting Farmer A location, got ${resDeleteByB.status}`);
    }
    console.log('PASS: Farmer B cannot modify or delete Farmer A locations (404 Not Found)');

    // TEST 5: Location Search Endpoint
    console.log('\n[Test 5] Testing /api/farmer/weather/search-location?q=Vaijapur...');
    const resSearch = await fetch(`${baseUrl}/api/farmer/weather/search-location?q=Vaijapur`, {
      headers: { Authorization: `Bearer ${tokenFarmerA}` },
    });
    const searchBody = await resSearch.json();
    console.log('Search matches found:', searchBody.results.length);
    if (!searchBody.results || searchBody.results.length === 0) {
      throw new Error('Expected at least 1 search result for Vaijapur');
    }
    console.log('Top match:', searchBody.results[0].name, searchBody.results[0].latitude, searchBody.results[0].longitude);
    console.log('PASS: Location search working correctly');

    // TEST 6: Reverse Geocoding Endpoint
    console.log('\n[Test 6] Testing /api/farmer/weather/reverse-geocode?lat=19.9267&lon=74.7275...');
    const resRev = await fetch(`${baseUrl}/api/farmer/weather/reverse-geocode?lat=19.9267&lon=74.7275`, {
      headers: { Authorization: `Bearer ${tokenFarmerA}` },
    });
    const revBody = await resRev.json();
    console.log('Reverse geocode displayName:', revBody.displayName);
    if (!revBody.success || !revBody.displayName) {
      throw new Error('Reverse geocode failed');
    }
    console.log('PASS: Reverse geocoding working correctly');

    // TEST 7: Preferences Update & Persistence
    console.log('\n[Test 7] Testing preferences update...');
    const resPrefUpdate = await fetch(`${baseUrl}/api/farmer/weather/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenFarmerA}`,
      },
      body: JSON.stringify({
        rainProbThreshold: 75,
        windThresholdKmh: 42,
        tempHighThresholdC: 40,
        preferredLanguage: 'mr',
      }),
    });
    const prefBody = await resPrefUpdate.json();
    console.log('Updated preferences:', {
      rainProb: prefBody.preferences.rainProbThreshold,
      windKmh: prefBody.preferences.windThresholdKmh,
      tempHigh: prefBody.preferences.tempHighThresholdC,
    });
    if (prefBody.preferences.rainProbThreshold !== 75 || prefBody.preferences.windThresholdKmh !== 42) {
      throw new Error('Preferences did not update correctly');
    }
    console.log('PASS: Alert preferences persisted successfully');

    // TEST 8: Notifications read & read-all
    console.log('\n[Test 8] Testing notifications list and mark all as read...');
    const resNotifs = await fetch(`${baseUrl}/api/farmer/weather/notifications`, {
      headers: { Authorization: `Bearer ${tokenFarmerA}` },
    });
    const notifsBody = await resNotifs.json();
    console.log('Notifications count:', notifsBody.notifications.length, 'Unread count:', notifsBody.unreadCount);

    const resReadAll = await fetch(`${baseUrl}/api/farmer/weather/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFarmerA}` },
    });
    const readAllBody = await resReadAll.json();
    console.log('Mark all read response:', readAllBody);
    if (readAllBody.unreadCount !== 0) throw new Error('Unread count should be 0 after read-all');
    console.log('PASS: Weather notifications read/read-all endpoints verified');

    // Cleanup test location
    await FarmLocation.deleteOne({ _id: locA._id });

    console.log('\n=== ALL 8 BACKEND & SECURITY TESTS PASSED! ===');
  } finally {
    server.close();
    process.exit(0);
  }
}

runTests().catch((err) => {
  console.error('\nTEST SUITE FAILED:', err);
  process.exit(1);
});

