const User = require('../models/User');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const WeatherAlert = require('../models/WeatherAlert');
const PushSubscription = require('../models/PushSubscription');
const Crop = require('../models/Crop');
const {
  fetchWeatherData,
  generateSmartAlerts,
  generateCropAdvisories,
  MAHARASHTRA_DISTRICTS,
} = require('./weatherService');
const { sendWeatherAlertPush } = require('./pushService');
const { sendWeatherAlertEmail } = require('./emailService');
const { sendWeatherAlertSms } = require('./smsService');

/**
 * Advanced Dual Location-Based Weather Evaluation Engine
 * Evaluates real-time weather forecasts across all registered farmers in the background.
 * Supports:
 *  1. Farm Location Only
 *  2. Current Device Location Only
 *  3. Both Locations independently with separate custom thresholds
 * Dispatches via Browser Push, Email, and SMS (for severe weather).
 * Prevents duplicate alerts and maintains location-specific attribution.
 */
async function runWeatherAlertsCron() {
  const startTime = Date.now();
  console.log('[WeatherCron] Starting automated background weather alert evaluation...');

  // 1. Fetch all active farmers
  const farmers = await User.find({
    role: 'farmer',
    status: { $ne: 'inactive' },
    isArchived: { $ne: true },
  }).select('_id name email farmName farmLocation phone');

  console.log(`[WeatherCron] Found ${farmers.length} active farmers to evaluate.`);

  let totalEvaluated = 0;
  let totalAlertsGenerated = 0;
  let uniquePlotsEvaluated = 0;
  let pushNotificationsSent = 0;
  let emailNotificationsSent = 0;
  let smsNotificationsSent = 0;
  const weatherDataCacheByCoord = new Map();

  for (const farmer of farmers) {
    try {
      // 2. Fetch or initialize farmer's preferences
      let pref = await WeatherPreference.findOne({ farmer: farmer._id });
      if (!pref) {
        pref = await WeatherPreference.create({ farmer: farmer._id });
      }

      const mode = pref.alertLocationMode || 'farm';
      const isMr = pref.preferredLanguage !== 'en';
      const evalFarm = mode === 'farm' || mode === 'both';
      const evalCurrent = mode === 'current' || mode === 'both';

      const newlyGeneratedAlerts = [];

      // =========================================================================
      // A. Farm Location Weather Evaluation
      // =========================================================================
      let farmLoc = null;
      if (evalFarm) {
        farmLoc = await FarmLocation.findOne({ farmer: farmer._id, isDefault: true });
        if (!farmLoc) {
          farmLoc = await FarmLocation.findOne({ farmer: farmer._id }).sort({ createdAt: -1 });
        }

        // If no farm location saved, initialize from farmer profile
        if (!farmLoc) {
          let lat = 19.9267;
          let lon = 74.7275;
          let district = 'Chhatrapati Sambhajinagar';
          let state = 'Maharashtra';
          let taluka = 'Vaijapur';

          if (farmer.farmLocation) {
            const lower = farmer.farmLocation.toLowerCase();
            for (const d of MAHARASHTRA_DISTRICTS) {
              if (lower.includes(d.name.toLowerCase())) {
                district = d.name;
                state = d.name.includes('Haryana') ? 'Haryana' : 'Maharashtra';
                lat = d.lat;
                lon = d.lon;
                for (const t of d.talukas) {
                  if (lower.includes(t.name.toLowerCase())) {
                    taluka = t.name;
                    lat = t.lat;
                    lon = t.lon;
                    break;
                  }
                }
                break;
              }
            }
          }

          farmLoc = await FarmLocation.create({
            farmer: farmer._id,
            farmName: farmer.farmName || 'Main Farm',
            state,
            district,
            taluka,
            village: taluka,
            latitude: lat,
            longitude: lon,
            source: 'geocoded',
            isDefault: true,
          });
        }

        // Fetch farm weather (cached by 2-decimal coordinate cluster)
        const farmCoordKey = `${Number(farmLoc.latitude).toFixed(2)}_${Number(farmLoc.longitude).toFixed(2)}`;
        let farmWeather;
        if (weatherDataCacheByCoord.has(farmCoordKey)) {
          farmWeather = weatherDataCacheByCoord.get(farmCoordKey);
        } else {
          farmWeather = await fetchWeatherData(farmLoc.latitude, farmLoc.longitude, false);
          weatherDataCacheByCoord.set(farmCoordKey, farmWeather);
          uniquePlotsEvaluated++;
        }

        // Generate alerts using Farm Location thresholds
        const farmAlerts = await generateSmartAlerts(
          farmWeather,
          farmer._id,
          farmLoc._id,
          'farm',
          farmLoc.village || farmLoc.farmName || 'शेत',
          pref.farmThresholds
        );

        if (farmAlerts && farmAlerts.length > 0) {
          newlyGeneratedAlerts.push(...farmAlerts);
        }

        // Check crop advisories for active crops on farm
        const crops = await Crop.find({ farmer: farmer._id }).sort({ status: 1 });
        if (crops.length > 0) {
          generateCropAdvisories(farmWeather, crops, farmLoc);
        }

        pref.lastFarmWeatherCheck = new Date();
      }

      // =========================================================================
      // B. Current Location Weather Evaluation
      // =========================================================================
      if (evalCurrent && pref.currentLocation && pref.currentLocation.latitude && pref.currentLocation.longitude) {
        const currLat = pref.currentLocation.latitude;
        const currLon = pref.currentLocation.longitude;
        const currName = pref.currentLocation.name || 'Current Location';

        const currCoordKey = `${Number(currLat).toFixed(2)}_${Number(currLon).toFixed(2)}`;
        let currWeather;
        if (weatherDataCacheByCoord.has(currCoordKey)) {
          currWeather = weatherDataCacheByCoord.get(currCoordKey);
        } else {
          currWeather = await fetchWeatherData(currLat, currLon, false);
          weatherDataCacheByCoord.set(currCoordKey, currWeather);
          uniquePlotsEvaluated++;
        }

        // Generate alerts using Current Location thresholds
        const currentAlerts = await generateSmartAlerts(
          currWeather,
          farmer._id,
          null,
          'current',
          currName,
          pref.currentThresholds
        );

        if (currentAlerts && currentAlerts.length > 0) {
          newlyGeneratedAlerts.push(...currentAlerts);
        }

        pref.lastCurrentWeatherCheck = new Date();
      }

      totalAlertsGenerated += newlyGeneratedAlerts.length;

      // =========================================================================
      // C. Multi-Channel Notification Dispatch
      // =========================================================================
      if (newlyGeneratedAlerts.length > 0) {
        const browserEnabled = pref.browserNotifications !== false;
        const emailEnabled = pref.emailNotifications !== false;
        const smsEnabled = pref.smsNotifications !== false;

        const hasPushSubs = browserEnabled
          ? await PushSubscription.countDocuments({ farmer: farmer._id, isActive: true })
          : 0;

        for (const alert of newlyGeneratedAlerts) {
          // Prevent duplicate dispatch for the same weather alert on the same day
          if (alert.channelStatus && alert.channelStatus.dispatchedAt) {
            continue;
          }

          const locForPush = alert.locationType === 'farm' ? farmLoc : null;
          const locLabel = alert.locationName || (alert.locationType === 'farm' ? 'Farm Location' : 'Current Location');
          const isSevere = alert.severity === 'severe';

          // 1. Browser Push Notification
          let pushSent = false;
          if (browserEnabled && hasPushSubs > 0) {
            try {
              const pushResult = await sendWeatherAlertPush(farmer._id, alert, locForPush);
              if (pushResult && pushResult.sentCount > 0) {
                pushSent = true;
                pushNotificationsSent += pushResult.sentCount;
              }
            } catch (pErr) {
              console.warn(`[WeatherCron] Push warning for ${farmer._id}:`, pErr.message);
            }
          }

          // 2. Email Notification
          let emailSent = false;
          if (emailEnabled && farmer.email) {
            try {
              const emailResult = await sendWeatherAlertEmail(farmer, alert, locLabel, isMr);
              if (emailResult && emailResult.success) {
                emailSent = true;
                emailNotificationsSent++;
              }
            } catch (eErr) {
              console.warn(`[WeatherCron] Email warning for ${farmer._id}:`, eErr.message);
            }
          }

          // 3. SMS Notification (for Severe Alerts)
          let smsSent = false;
          if (smsEnabled && isSevere && farmer.phone) {
            try {
              const smsResult = await sendWeatherAlertSms(farmer, alert, locLabel, isMr);
              if (smsResult && smsResult.success) {
                smsSent = true;
                smsNotificationsSent++;
              }
            } catch (sErr) {
              console.warn(`[WeatherCron] SMS warning for ${farmer._id}:`, sErr.message);
            }
          }

          // Record channel dispatch status on the alert
          if (alert._id) {
            await WeatherAlert.findByIdAndUpdate(alert._id, {
              channelStatus: {
                pushSent,
                emailSent,
                smsSent,
                dispatchedAt: new Date(),
              },
            });
          }
        }
      }

      pref.lastWeatherCheck = new Date();
      await pref.save();

      totalEvaluated++;
    } catch (farmerErr) {
      console.warn(`[WeatherCron] Warning evaluating farmer ${farmer._id} (${farmer.name}):`, farmerErr.message);
    }
  }

  const durationMs = Date.now() - startTime;
  console.log(`[WeatherCron] Completed evaluation in ${durationMs}ms:`, {
    totalFarmers: farmers.length,
    totalEvaluated,
    uniquePlotsEvaluated,
    totalAlertsGenerated,
    pushNotificationsSent,
    emailNotificationsSent,
    smsNotificationsSent,
  });

  return {
    success: true,
    totalFarmers: farmers.length,
    totalEvaluated,
    uniquePlotsEvaluated,
    totalAlertsGenerated,
    pushNotificationsSent,
    emailNotificationsSent,
    smsNotificationsSent,
    durationMs,
    executedAt: new Date().toISOString(),
  };
}

module.exports = {
  runWeatherAlertsCron,
};
