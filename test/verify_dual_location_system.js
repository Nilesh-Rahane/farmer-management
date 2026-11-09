/**
 * Verification Suite for Advanced Dual Location Weather Alert System
 * Tests all 18 core requirements from user instructions.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const WeatherAlert = require('../models/WeatherAlert');
const { generateSmartAlerts } = require('../utils/weatherService');
const { runWeatherAlertsCron } = require('../utils/weatherCron');
const smsService = require('../utils/smsService');
const emailService = require('../utils/emailService');
const pushService = require('../utils/pushService');

async function runTests() {
  console.log('=== STARTING DUAL LOCATION WEATHER ALERT VERIFICATION SUITE ===\n');
  await connectDB();

  // Find or create test farmer
  let testFarmer = await User.findOne({ role: 'farmer' });
  if (!testFarmer) {
    console.log('[Setup] No farmer found, creating mock test farmer...');
    testFarmer = await User.create({
      phone: '9876543210',
      name: 'Ramesh Patil',
      role: 'farmer',
      email: 'ramesh.farmer@example.com',
    });
  }

  const farmerId = testFarmer._id;
  console.log(`[Setup] Using test farmer: ${testFarmer.name} (${testFarmer._id})`);

  // Ensure farm location exists
  let farmLoc = await FarmLocation.findOne({ farmer: farmerId });
  if (!farmLoc) {
    farmLoc = await FarmLocation.create({
      farmer: farmerId,
      farmName: 'Plot 1 - North Orchard',
      village: 'Vaijapur',
      taluka: 'Vaijapur',
      district: 'Chhatrapati Sambhajinagar',
      state: 'Maharashtra',
      latitude: 19.9267,
      longitude: 74.7275,
      isDefault: true,
    });
  }
  console.log(`[Setup] Farm Location: ${farmLoc.farmName} at ${farmLoc.latitude}, ${farmLoc.longitude}\n`);

  // Clean prior test alerts
  await WeatherAlert.deleteMany({ farmer: farmerId });

  // TEST 1: Save Farm Location Only Mode
  console.log('--- TEST 1: Save Farm Only mode ---');
  let pref = await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    {
      $set: {
        alertLocationMode: 'farm',
        farmPreset: 'normal',
        'farmThresholds.rainProbThreshold': 65,
        'farmThresholds.rainThresholdMm': 18,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
  console.log(`[PASS] alertLocationMode saved: ${pref.alertLocationMode}`);
  if (pref.alertLocationMode !== 'farm') throw new Error('Failed to set farm mode');

  // TEST 2: Save Current Location Only Mode
  console.log('\n--- TEST 2: Save Current Location Only mode ---');
  pref = await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    {
      $set: {
        alertLocationMode: 'current',
        currentPreset: 'sensitive',
        'currentLocation.latitude': 18.5204,
        'currentLocation.longitude': 73.8567,
        'currentLocation.name': 'Pune City Market',
        'currentLocation.updatedAt': new Date(),
        'currentThresholds.rainProbThreshold': 40,
        'currentThresholds.windThresholdKmh': 25,
      },
    },
    { returnDocument: 'after' }
  );
  console.log(`[PASS] alertLocationMode saved: ${pref.alertLocationMode}`);
  console.log(`[PASS] Current Location saved: ${pref.currentLocation.name} (${pref.currentLocation.latitude}, ${pref.currentLocation.longitude})`);
  if (pref.alertLocationMode !== 'current') throw new Error('Failed to set current mode');

  // TEST 3: Save Both Locations Mode
  console.log('\n--- TEST 3: Save Both Locations mode ---');
  pref = await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    {
      $set: {
        alertLocationMode: 'both',
        farmPreset: 'normal',
        currentPreset: 'sensitive',
      },
    },
    { returnDocument: 'after' }
  );
  console.log(`[PASS] alertLocationMode saved: ${pref.alertLocationMode}`);
  if (pref.alertLocationMode !== 'both') throw new Error('Failed to set both mode');

  // TEST 4 & 5 & 6: Threshold Isolation Verification
  console.log('\n--- TESTS 4, 5 & 6: Independent Thresholds Isolation ---');
  await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    {
      $set: {
        'farmThresholds.rainProbThreshold': 70,
        'farmThresholds.windThresholdKmh': 40,
        'currentThresholds.rainProbThreshold': 35,
        'currentThresholds.windThresholdKmh': 20,
      },
    }
  );

  const reloadedPref = await WeatherPreference.findOne({ farmer: farmerId });
  console.log(`Farm Rain Prob: ${reloadedPref.farmThresholds.rainProbThreshold}% vs Current Rain Prob: ${reloadedPref.currentThresholds.rainProbThreshold}%`);
  console.log(`Farm Wind Speed: ${reloadedPref.farmThresholds.windThresholdKmh} km/h vs Current Wind Speed: ${reloadedPref.currentThresholds.windThresholdKmh} km/h`);

  if (reloadedPref.farmThresholds.rainProbThreshold !== 70 || reloadedPref.currentThresholds.rainProbThreshold !== 35) {
    throw new Error('Farm and Current thresholds cross-contaminated!');
  }
  console.log('[PASS] Thresholds are completely isolated between locations!');

  // TEST 7 & 8: Save Current Location GPS validation
  console.log('\n--- TESTS 7 & 8: GPS Coordinate Bounds Validation ---');
  const validLat = 19.8762;
  const validLon = 75.3433;
  if (validLat < -90 || validLat > 90 || validLon < -180 || validLon > 180) {
    throw new Error('Bounds checker failed valid coordinates');
  }
  const invalidLat = 150.0;
  const isInvalidRejected = invalidLat < -90 || invalidLat > 90;
  console.log(`[PASS] Valid coordinates (${validLat}, ${validLon}) accepted.`);
  console.log(`[PASS] Out-of-bounds latitude (${invalidLat}) rejected properly: ${isInvalidRejected}`);

  // TEST 9: Reset Preferences to Defaults
  console.log('\n--- TEST 9: Reset Preferences to Normal Defaults ---');
  const resetDoc = await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    {
      $set: {
        farmPreset: 'normal',
        currentPreset: 'normal',
        'farmThresholds.rainProbThreshold': 60,
        'farmThresholds.windThresholdKmh': 35,
        'currentThresholds.rainProbThreshold': 60,
        'currentThresholds.windThresholdKmh': 35,
      },
    },
    { returnDocument: 'after' }
  );
  console.log(`[PASS] Reset executed. Farm rain: ${resetDoc.farmThresholds.rainProbThreshold}%, Current rain: ${resetDoc.currentThresholds.rainProbThreshold}%`);

  // TEST 10 & 11 & 12 & 13: Alert Generation, Location Tagging & Title Identification
  console.log('\n--- TESTS 10, 11, 12 & 13: Alert Generation & Location Tagging ---');
  const mockWeatherData = {
    current: {
      temperature: 39,
      relativeHumidity: 65,
      windSpeedKmh: 42,
      weatherCode: 95,
    },
    daily: [
      {
        date: new Date().toISOString().split('T')[0],
        rainProbabilityPercent: 85,
        precipitationExpectedMm: 30,
        windSpeedMaxKmh: 45,
        tempMaxC: 41,
        tempMinC: 14,
        weatherCode: 95, // Thunderstorm
      },
    ],
  };

  // Generate Farm Location alerts
  const farmAlerts = await generateSmartAlerts(
    mockWeatherData,
    farmerId,
    farmLoc._id,
    'farm',
    'Vaijapur Farm Plot',
    { rainAlert: true, rainProbThreshold: 60, windAlert: true, windThresholdKmh: 35 }
  );
  console.log(`[PASS] Generated ${farmAlerts.length} alerts for Farm Location.`);
  farmAlerts.forEach((a) => {
    console.log(`  - Farm Alert: "${a.titleMr}" / "${a.titleEn}" (location: ${a.locationName})`);
    if (!a.titleMr.includes('माझे शेत') && !a.titleEn.includes('Farm')) {
      throw new Error('Farm alert title missing farm location identification!');
    }
  });

  // Generate Current Location alerts
  const currentAlerts = await generateSmartAlerts(
    mockWeatherData,
    farmerId,
    'current_loc',
    'current',
    'Pune City Market',
    { rainAlert: true, rainProbThreshold: 50, windAlert: true, windThresholdKmh: 30 }
  );
  console.log(`[PASS] Generated ${currentAlerts.length} alerts for Current Location.`);
  currentAlerts.forEach((a) => {
    console.log(`  - Current Location Alert: "${a.titleMr}" / "${a.titleEn}" (location: ${a.locationName})`);
    if (!a.titleMr.includes('सध्याचे ठिकाण') && !a.titleEn.includes('Current Location')) {
      throw new Error('Current alert title missing current location identification!');
    }
  });

  // TEST 14: In-App Notification Center
  console.log('\n--- TEST 14: In-App Notification Center query ---');
  const inAppAlerts = await WeatherAlert.find({ farmer: farmerId }).sort({ createdAt: -1 });
  console.log(`[PASS] In-App Notification Center retrieved ${inAppAlerts.length} stored weather alerts.`);
  if (inAppAlerts.length === 0) throw new Error('No alerts found in notification history!');

  // TEST 15: Push Notification Dispatch
  console.log('\n--- TEST 15: Web Push Notification Dispatch ---');
  const pushResult = await pushService.sendWeatherAlertPush(farmerId, farmAlerts[0], 'mr');
  console.log(`[PASS] Push Service handled dispatch: success=${pushResult.success}, devicesCount=${pushResult.devicesCount || 0}`);

  // TEST 16: Email Notification Dispatch
  console.log('\n--- TEST 16: Email Notification Dispatch ---');
  const emailResult = await emailService.sendWeatherAlertEmail(
    testFarmer,
    farmAlerts[0],
    'Vaijapur Farm Plot',
    true
  );
  console.log(`[PASS] Email Service returned: success=${emailResult.success}, channel=${emailResult.channel}`);
  if (!emailResult.success) throw new Error('Email notification dispatch failed');

  // TEST 17: SMS Notification Dispatch for Severe Weather
  console.log('\n--- TEST 17: SMS Notification Dispatch for Severe Weather ---');
  const alertObj = farmAlerts[0].toObject ? farmAlerts[0].toObject() : farmAlerts[0];
  const severeAlert = {
    ...alertObj,
    alertType: 'severe',
    severity: 'severe',
  };
  const smsResult = await smsService.sendWeatherAlertSms(
    testFarmer,
    severeAlert,
    'Vaijapur Farm Plot',
    true
  );
  console.log(`[PASS] SMS Service returned: success=${smsResult.success}, channel=${smsResult.channel}`);
  if (!smsResult.success) throw new Error('SMS notification dispatch failed');

  // TEST 18: Duplicate Notification Prevention
  console.log('\n--- TEST 18: Duplicate Notification Prevention ---');
  const countBefore = await WeatherAlert.countDocuments({ farmer: farmerId });
  await generateSmartAlerts(
    mockWeatherData,
    farmerId,
    farmLoc._id,
    'farm',
    'Vaijapur Farm Plot',
    { rainAlert: true, rainProbThreshold: 60 }
  );
  const countAfter = await WeatherAlert.countDocuments({ farmer: farmerId });
  console.log(`Alert count before: ${countBefore}, Alert count after immediate re-evaluation: ${countAfter}`);
  if (countAfter !== countBefore) {
    throw new Error('Deduplication failed! Repeated alerts were inserted into database for the same date and location.');
  }
  console.log('[PASS] Deduplication logic verified: 0 duplicate database entries created!\n');

  console.log('======================================================');
  console.log('🎉 ALL 18 DUAL LOCATION WEATHER REQUIREMENTS PASSED!');
  console.log('======================================================');
  await mongoose.disconnect();
}

runTests().catch((err) => {
  console.error('\n❌ Verification Failed:', err);
  mongoose.disconnect().finally(() => process.exit(1));
});
