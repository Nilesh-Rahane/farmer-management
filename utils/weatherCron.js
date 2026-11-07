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

/**
 * Batch Weather Evaluation Engine
 * Evaluates real-time weather forecasts across all registered farmers in the background.
 * Optimized with coordinate clustering to avoid repeated external API requests.
 * Automatically dispatches Web Push notifications to subscribed devices.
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
  const weatherDataCacheByCoord = new Map();

  for (const farmer of farmers) {
    try {
      // 2. Resolve farmer's primary or default farm location
      let loc = await FarmLocation.findOne({ farmer: farmer._id, isDefault: true });
      if (!loc) {
        loc = await FarmLocation.findOne({ farmer: farmer._id }).sort({ createdAt: -1 });
      }

      // If no location recorded yet in FarmLocation collection, resolve from profile
      if (!loc) {
        let lat = 19.9267; // Default: Vaijapur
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

        loc = await FarmLocation.create({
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

      // 3. Cluster by coordinate centroid (lat.toFixed(2)_lon.toFixed(2))
      const coordKey = `${Number(loc.latitude).toFixed(2)}_${Number(loc.longitude).toFixed(2)}`;
      let weatherData;

      if (weatherDataCacheByCoord.has(coordKey)) {
        weatherData = weatherDataCacheByCoord.get(coordKey);
      } else {
        weatherData = await fetchWeatherData(loc.latitude, loc.longitude, false);
        weatherDataCacheByCoord.set(coordKey, weatherData);
        uniquePlotsEvaluated++;
      }

      // 4. Generate and persist alerts for this farmer
      const generated = await generateSmartAlerts(weatherData, farmer._id, loc._id);
      totalAlertsGenerated += (generated?.length || 0);

      // 5. Generate and check crop advisories for active crops
      const crops = await Crop.find({ farmer: farmer._id }).sort({ status: 1 });
      if (crops.length > 0) {
        generateCropAdvisories(weatherData, crops, loc);
      }

      // 6. Check if farmer has active browser push subscriptions & preferences enabled
      const pref = await WeatherPreference.findOne({ farmer: farmer._id });
      const browserEnabled = !pref || pref.browserNotifications !== false;

      if (browserEnabled && generated && generated.length > 0) {
        const hasSubscriptions = await PushSubscription.countDocuments({
          farmer: farmer._id,
          isActive: true,
        });

        if (hasSubscriptions > 0) {
          // Send push for qualifying alerts (rain, heavy rain, strong wind, severe storm)
          for (const alert of generated) {
            try {
              const pushResult = await sendWeatherAlertPush(farmer._id, alert, loc);
              pushNotificationsSent += (pushResult.sentCount || 0);
            } catch (pushErr) {
              console.warn(`[WeatherCron] Push dispatch warning for farmer ${farmer._id}:`, pushErr.message);
            }
          }
        }
      }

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
  });

  return {
    success: true,
    totalFarmers: farmers.length,
    totalEvaluated,
    uniquePlotsEvaluated,
    totalAlertsGenerated,
    pushNotificationsSent,
    durationMs,
    executedAt: new Date().toISOString(),
  };
}

module.exports = {
  runWeatherAlertsCron,
};
