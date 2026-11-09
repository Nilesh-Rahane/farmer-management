/**
 * Comprehensive Verification Suite for Farm Ledger Weather Bug Fixes
 * Tests the 9 specific requirements in the user request.
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const connectDB = require('../config/db');
const User = require('../models/User');
const Crop = require('../models/Crop');
const WeatherPreference = require('../models/WeatherPreference');
const FarmLocation = require('../models/FarmLocation');

async function testAll() {
  console.log('===============================================================');
  console.log('VERIFYING WEATHER DASHBOARD BUG FIXES (API & DATABASE LAYER)');
  console.log('===============================================================\n');

  await connectDB();
  const farmer = await User.findOne({ role: 'farmer' });
  if (!farmer) throw new Error('No farmer found in database');

  console.log(`✓ Testing with Farmer: ${farmer.name} (${farmer._id})\n`);

  const token = jwt.sign(
    { id: farmer._id, role: farmer.role, name: farmer.name, phone: farmer.phone },
    process.env.JWT_SECRET || 'super_secret_farm_ledger_jwt_key_2026_dev',
    { expiresIn: '7d' }
  );

  const authHeader = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + token,
  };

  const results = [];

  // TEST 1: GET /api/farmer/weather returns HTTP 200
  console.log('[Test 1] Testing GET /api/farmer/weather...');
  const weatherRes = await fetch('http://localhost:5000/api/farmer/weather', {
    headers: authHeader,
  });
  const weatherData = await weatherRes.json();
  const t1Ok = weatherRes.status === 200 && weatherData.success === true;
  console.log(`Status: ${weatherRes.status}, Success: ${weatherData.success}`);
  results.push({
    name: '1. GET /api/farmer/weather returns HTTP 200',
    passed: t1Ok,
    detail: t1Ok ? `HTTP 200 OK, location: ${weatherData.farmLocation?.village || weatherData.farmLocation?.farmName}` : `Failed with HTTP ${weatherRes.status}: ${weatherData.message}`,
  });

  // TEST 2: Weather dashboard displays actual data
  console.log('\n[Test 2] Verifying Weather Data Contents...');
  const current = weatherData.weather?.current;
  const temp = current?.temperatureC ?? current?.temperature;
  const humidity = current?.humidityPercent ?? current?.relativeHumidity;
  const t2Ok = current && temp != null && weatherData.farmLocation?.latitude != null;
  console.log(`Current Temp: ${temp}°C, Humidity: ${humidity}%, Wind: ${current?.windSpeedKmh} km/h`);
  results.push({
    name: '2. Weather dashboard displays actual data',
    passed: t2Ok,
    detail: t2Ok ? `Actual metrics: ${temp}°C, ${current.weatherDescriptionMr || current.conditionMr || current.conditionEn}` : 'Weather data fields missing or null',
  });

  // TEST 3: Crop advisories display correctly
  console.log('\n[Test 3] Verifying Crop Advisories...');
  const advisories = weatherData.cropAdvisories;
  const cropsCount = weatherData.cropsCount;
  const t3Ok = Array.isArray(advisories) && typeof cropsCount === 'number';
  console.log(`Crops Count: ${cropsCount}, Advisories generated: ${advisories?.length || 0}`);
  if (advisories && advisories.length > 0) {
    console.log(`Sample Advisory: "${advisories[0].cropName}" -> ${advisories[0].advisoryMr?.substring(0, 80)}...`);
  }
  results.push({
    name: '3. Crop advisories generated & available',
    passed: t3Ok,
    detail: t3Ok ? `${advisories.length} advisory items for ${cropsCount} registered crops` : 'Crop advisories not an array',
  });

  // TEST 4: Farm plot dropdown options
  console.log('\n[Test 4] Testing GET /api/farmer/weather/locations...');
  const locRes = await fetch('http://localhost:5000/api/farmer/weather/locations', {
    headers: authHeader,
  });
  const locData = await locRes.json();
  const t4Ok = locRes.status === 200 && locData.success && Array.isArray(locData.locations);
  console.log(`Found ${locData.locations?.length || 0} saved farm locations`);
  results.push({
    name: '4. Farm plot dropdown loads options',
    passed: t4Ok,
    detail: t4Ok ? `${locData.locations.length} farm plot(s) found in database` : 'Failed to retrieve farm locations',
  });

  // TEST 5: Save Settings persists data in MongoDB
  console.log('\n[Test 5] Testing PUT /api/farmer/weather/preferences (Save Settings)...');
  const customPayload = {
    alertLocationMode: 'both',
    preferredLanguage: 'mr',
    farmPreset: 'custom',
    currentPreset: 'custom',
    farmThresholds: {
      rainAlert: true,
      rainProbThreshold: 72,
      rainThresholdMm: 22,
      windAlert: true,
      windThresholdKmh: 42,
      tempHighAlert: true,
      tempHighThresholdC: 41,
      tempLowAlert: true,
      tempLowThresholdC: 9,
      severeWeatherAlert: true,
      hailAlert: true,
    },
    currentThresholds: {
      rainAlert: true,
      rainProbThreshold: 53,
      rainThresholdMm: 17,
      windAlert: true,
      windThresholdKmh: 31,
      tempHighAlert: true,
      tempHighThresholdC: 37,
      tempLowAlert: true,
      tempLowThresholdC: 11,
      severeWeatherAlert: true,
      hailAlert: true,
    },
  };

  const saveRes = await fetch('http://localhost:5000/api/farmer/weather/preferences', {
    method: 'PUT',
    headers: authHeader,
    body: JSON.stringify(customPayload),
  });
  const saveData = await saveRes.json();
  const t5Ok = saveRes.status === 200 && saveData.success && saveData.preferences?.farmThresholds?.rainProbThreshold === 72;
  console.log(`Save status: ${saveRes.status}, Saved Rain Prob: ${saveData.preferences?.farmThresholds?.rainProbThreshold}%`);
  results.push({
    name: '5. Save Settings persists data in MongoDB',
    passed: t5Ok,
    detail: t5Ok ? 'Successfully persisted custom thresholds without next() error' : `Failed: ${saveData.message}`,
  });

  // TEST 6: Reset Defaults works
  console.log('\n[Test 6] Testing POST /api/farmer/weather/reset-preferences...');
  const resetRes = await fetch('http://localhost:5000/api/farmer/weather/reset-preferences', {
    method: 'POST',
    headers: authHeader,
  });
  const resetData = await resetRes.json();
  const t6Ok = resetRes.status === 200 && resetData.success && resetData.preferences?.farmThresholds?.rainProbThreshold === 60;
  console.log(`Reset status: ${resetRes.status}, Reset Rain Prob: ${resetData.preferences?.farmThresholds?.rainProbThreshold}%`);
  results.push({
    name: '6. Reset to Defaults API works',
    passed: t6Ok,
    detail: t6Ok ? 'Reset thresholds to standard defaults (Rain: 60%, Wind: 35 km/h)' : `Failed: ${resetData.message}`,
  });

  // TEST 7: Refresh Current Location saves GPS coordinates
  console.log('\n[Test 7] Testing POST /api/farmer/weather/current-location (Refresh Location)...');
  const gpsPayload = {
    latitude: 19.8762,
    longitude: 75.3433,
    name: 'Chhatrapati Sambhajinagar GPS Field',
  };
  const gpsRes = await fetch('http://localhost:5000/api/farmer/weather/current-location', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify(gpsPayload),
  });
  const gpsData = await gpsRes.json();
  const t7Ok = gpsRes.status === 200 && gpsData.success && gpsData.currentLocation?.latitude === 19.8762;
  console.log(`GPS status: ${gpsRes.status}, Saved: ${gpsData.currentLocation?.name}`);
  results.push({
    name: '7. Refresh Current Location saves GPS coordinates',
    passed: t7Ok,
    detail: t7Ok ? `Saved GPS (${gpsData.currentLocation?.latitude}, ${gpsData.currentLocation?.longitude})` : `Failed: ${gpsData.message}`,
  });

  // TEST 8: Saved settings remain after re-fetching from MongoDB (Page refresh equivalent)
  console.log('\n[Test 8] Re-saving specific thresholds and verifying retrieval after page refresh...');
  await fetch('http://localhost:5000/api/farmer/weather/preferences', {
    method: 'PUT',
    headers: authHeader,
    body: JSON.stringify(customPayload),
  });

  const getPrefRes = await fetch('http://localhost:5000/api/farmer/weather/preferences', {
    headers: authHeader,
  });
  const getPrefData = await getPrefRes.json();
  const fetchedPref = getPrefData.preferences;
  const t8Ok = fetchedPref &&
    fetchedPref.farmThresholds?.rainProbThreshold === 72 &&
    fetchedPref.currentThresholds?.rainProbThreshold === 53 &&
    fetchedPref.alertLocationMode === 'both';
  console.log(`Re-fetched Farm Rain: ${fetchedPref?.farmThresholds?.rainProbThreshold}%, Current Rain: ${fetchedPref?.currentThresholds?.rainProbThreshold}%`);
  results.push({
    name: '8. Saved settings remain after page refresh',
    passed: t8Ok,
    detail: t8Ok ? 'Retrieved exactly matching Farm & Current values from fresh database query' : 'Settings mismatch after re-fetch',
  });

  // TEST 9: Both Farm and Current Location thresholds remain independent
  console.log('\n[Test 9] Verifying Farm & Current Location thresholds independence...');
  const farmRain = fetchedPref.farmThresholds.rainProbThreshold; // 72
  const currentRain = fetchedPref.currentThresholds.rainProbThreshold; // 53
  const farmWind = fetchedPref.farmThresholds.windThresholdKmh; // 42
  const currentWind = fetchedPref.currentThresholds.windThresholdKmh; // 31
  const t9Ok = farmRain !== currentRain && farmWind !== currentWind;
  console.log(`Farm: [Rain=${farmRain}%, Wind=${farmWind} km/h] vs Current: [Rain=${currentRain}%, Wind=${currentWind} km/h]`);
  results.push({
    name: '9. Farm & Current Location thresholds are completely independent',
    passed: t9Ok,
    detail: t9Ok ? `Independent: Farm (${farmRain}%, ${farmWind} km/h) != Current (${currentRain}%, ${currentWind} km/h)` : 'Thresholds not independent',
  });

  console.log('\n===============================================================');
  console.log('SUMMARY OF API & DATABASE VERIFICATION');
  console.log('===============================================================\n');

  for (const r of results) {
    console.log(`${r.passed ? '✓ [YES]' : '✗ [NO]'} ${r.name}`);
    console.log(`        Detail: ${r.detail}`);
  }

  const allPassed = results.every(r => r.passed);
  if (!allPassed) {
    throw new Error('One or more tests failed');
  }

  console.log('\n✓ ALL 9 REQUIREMENTS VERIFIED SUCCESSFULLY IN BACKEND & DATABASE!');
}

testAll().then(() => process.exit(0)).catch((err) => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
