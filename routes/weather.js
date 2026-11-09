const express = require('express');
const router = express.Router();
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const WeatherAlert = require('../models/WeatherAlert');
const Crop = require('../models/Crop');
const User = require('../models/User');
const PushSubscription = require('../models/PushSubscription');
const {
  fetchWeatherData,
  searchLocations,
  reverseGeocodeCoordinates,
  generateSmartAlerts,
  generateCropAdvisories,
  MAHARASHTRA_DISTRICTS,
  resolveFarmerLocation,
} = require('../utils/weatherService');
const {
  getVapidPublicKey,
  saveSubscription,
  removeSubscription,
  getFarmerSubscriptionStatus,
  sendTestPushToFarmer,
} = require('../utils/pushService');
const { protect } = require('../middleware/auth');
const { requireFarmer } = require('../middleware/roles');

// STRICT SECURITY: Apply JWT auth and Farmer role requirement to ALL weather endpoints
router.use(protect, requireFarmer);

/**
 * GET /api/farmer/weather
 * Returns live/cached weather, 7-day forecast, active alerts, and crop advisories
 */
router.get('/', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const forceRefresh = req.query.forceRefresh === 'true' || req.query.refresh === '1';
    const specificLocId = req.query.farmLocationId;

    // Resolve active farm location
    const farmLocation = await resolveFarmerLocation(req.user, specificLocId);

    // Fetch real weather data from Open-Meteo
    const weatherData = await fetchWeatherData(farmLocation.latitude, farmLocation.longitude, forceRefresh);

    // Fetch preferences
    let preferences = await WeatherPreference.findOne({ farmer: farmerId });
    if (!preferences) {
      preferences = await WeatherPreference.create({
        farmer: farmerId,
        preferredLocation: farmLocation._id,
        preferredLanguage: 'mr',
      });
    }

    const mode = preferences.alertLocationMode || 'farm';
    const evalFarm = mode === 'farm' || mode === 'both';
    const evalCurrent = mode === 'current' || mode === 'both';

    let allAlerts = [];
    if (evalFarm) {
      const farmAlerts = await generateSmartAlerts(
        weatherData,
        farmerId,
        farmLocation._id,
        'farm',
        farmLocation.village || farmLocation.farmName || 'शेत',
        preferences.farmThresholds
      );
      allAlerts.push(...farmAlerts);
    }

    if (evalCurrent && preferences.currentLocation && preferences.currentLocation.latitude && preferences.currentLocation.longitude) {
      try {
        const currWeatherData = await fetchWeatherData(
          preferences.currentLocation.latitude,
          preferences.currentLocation.longitude,
          forceRefresh
        );
        const currAlerts = await generateSmartAlerts(
          currWeatherData,
          farmerId,
          null,
          'current',
          preferences.currentLocation.name || 'Current Location',
          preferences.currentThresholds
        );
        allAlerts.push(...currAlerts);
      } catch (cErr) {
        console.warn('[Weather Route GET /] Current location weather evaluation warning:', cErr.message);
      }
    }

    // Count unread notifications
    const unreadCount = await WeatherAlert.countDocuments({ farmer: farmerId, isRead: false });

    // Fetch registered crops and generate agricultural advisories safely
    let crops = [];
    let cropAdvisories = [];
    try {
      crops = await Crop.find({ farmer: farmerId });
      cropAdvisories = generateCropAdvisories(crops, weatherData);
    } catch (cropErr) {
      console.warn('[Weather Route GET /] Crop advisories generation warning:', cropErr.message);
    }

    return res.json({
      success: true,
      farmLocation,
      weather: weatherData,
      alerts: allAlerts,
      cropAdvisories,
      cropsCount: crops.length,
      preferences,
      unreadCount,
    });
  } catch (err) {
    console.error('[Weather Route GET /] Error:', err);
    return res.status(500).json({
      success: false,
      message: err.message || 'Failed to retrieve weather data',
    });
  }
});

/**
 * GET /api/farmer/weather/locations
 * List all saved farm locations for the authenticated farmer
 */
router.get('/locations', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const locations = await FarmLocation.find({ farmer: farmerId }).sort({ isDefault: -1, createdAt: -1 });
    return res.json({ success: true, locations });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/locations
 * Create a new farm location for the authenticated farmer
 */
router.post('/locations', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const {
      farmName,
      state,
      district,
      taluka,
      village,
      latitude,
      longitude,
      elevation,
      source,
      isDefault,
    } = req.body;

    const lat = Number(latitude);
    const lon = Number(longitude);

    if (isNaN(lat) || lat < -90 || lat > 90) {
      return res.status(400).json({ success: false, message: 'Latitude must be between -90 and 90' });
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      return res.status(400).json({ success: false, message: 'Longitude must be between -180 and 180' });
    }

    // If marked default, remove isDefault from existing locations
    if (isDefault) {
      await FarmLocation.updateMany({ farmer: farmerId }, { isDefault: false });
    }

    const created = await FarmLocation.create({
      farmer: farmerId,
      farmName: (farmName || 'My Farm').trim(),
      state: (state || 'Maharashtra').trim(),
      district: (district || 'Unknown District').trim(),
      taluka: (taluka || '').trim(),
      village: (village || '').trim(),
      latitude: lat,
      longitude: lon,
      elevation: elevation ? Number(elevation) : null,
      source: source || 'manual',
      isDefault: isDefault === true,
    });

    return res.status(201).json({ success: true, location: created });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/farmer/weather/locations/:id
 * Update an existing farm location
 */
router.put('/locations/:id', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const locId = req.params.id;

    const existing = await FarmLocation.findOne({ _id: locId, farmer: farmerId });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Farm location not found' });
    }

    const { farmName, state, district, taluka, village, latitude, longitude, isDefault } = req.body;

    if (latitude !== undefined) {
      const lat = Number(latitude);
      if (isNaN(lat) || lat < -90 || lat > 90) {
        return res.status(400).json({ success: false, message: 'Latitude must be between -90 and 90' });
      }
      existing.latitude = lat;
    }

    if (longitude !== undefined) {
      const lon = Number(longitude);
      if (isNaN(lon) || lon < -180 || lon > 180) {
        return res.status(400).json({ success: false, message: 'Longitude must be between -180 and 180' });
      }
      existing.longitude = lon;
    }

    if (farmName) existing.farmName = farmName.trim();
    if (state) existing.state = state.trim();
    if (district) existing.district = district.trim();
    if (taluka !== undefined) existing.taluka = taluka.trim();
    if (village !== undefined) existing.village = village.trim();

    if (isDefault === true) {
      await FarmLocation.updateMany({ farmer: farmerId }, { isDefault: false });
      existing.isDefault = true;
    }

    await existing.save();

    return res.json({ success: true, location: existing });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/farmer/weather/locations/:id
 * Delete a farm location
 */
router.delete('/locations/:id', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const locId = req.params.id;

    const existing = await FarmLocation.findOne({ _id: locId, farmer: farmerId });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Farm location not found' });
    }

    const totalCount = await FarmLocation.countDocuments({ farmer: farmerId });
    if (totalCount <= 1) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete your only farm location. Please add another location first.',
      });
    }

    await FarmLocation.deleteOne({ _id: locId, farmer: farmerId });

    // If deleted location was default, set another location as default
    if (existing.isDefault) {
      const nextDefault = await FarmLocation.findOne({ farmer: farmerId }).sort({ createdAt: -1 });
      if (nextDefault) {
        nextDefault.isDefault = true;
        await nextDefault.save();
      }
    }

    return res.json({ success: true, message: 'Farm location removed successfully' });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/locations/:id/default
 * Set location as default
 */
router.post('/locations/:id/default', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const locId = req.params.id;

    const target = await FarmLocation.findOne({ _id: locId, farmer: farmerId });
    if (!target) {
      return res.status(404).json({ success: false, message: 'Farm location not found' });
    }

    await FarmLocation.updateMany({ farmer: farmerId }, { isDefault: false });
    target.isDefault = true;
    await target.save();

    return res.json({ success: true, location: target });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/search-location
 * Search location using Open-Meteo geocoding and local Maharashtra directory
 */
router.get('/search-location', async (req, res, next) => {
  try {
    const query = req.query.q || req.query.query || '';
    const results = await searchLocations(query);
    return res.json({ success: true, results });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/reverse-geocode
 * Reverse geocode device GPS coordinates
 */
router.get('/reverse-geocode', async (req, res, next) => {
  try {
    const { lat, lon } = req.query;
    if (!lat || !lon) {
      return res.status(400).json({ success: false, message: 'Both lat and lon parameters are required' });
    }
    const result = await reverseGeocodeCoordinates(lat, lon);
    return res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/preferences
 * Fetch farmer's alert preferences
 */
router.get('/preferences', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    let pref = await WeatherPreference.findOne({ farmer: farmerId });
    if (!pref) {
      pref = await WeatherPreference.create({ farmer: farmerId });
    }
    return res.json({ success: true, preferences: pref });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/farmer/weather/preferences
 * Update farmer's alert preferences with dual location, separate thresholds, and presets
 */
router.put('/preferences', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    let pref = await WeatherPreference.findOne({ farmer: farmerId });
    if (!pref) {
      pref = new WeatherPreference({ farmer: farmerId });
    }

    const {
      preferredLanguage,
      alertLocationMode,
      farmPreset,
      currentPreset,
      farmThresholds,
      currentThresholds,
      browserNotifications,
      emailNotifications,
      smsNotifications,
      // Legacy top-level parameter support
      rainAlert,
      rainProbThreshold,
      rainThresholdMm,
      windAlert,
      windThresholdKmh,
      tempHighAlert,
      tempHighThresholdC,
      tempLowAlert,
      tempLowThresholdC,
      severeWeatherAlert,
      hailAlert,
    } = req.body;

    if (preferredLanguage && ['mr', 'en'].includes(preferredLanguage)) {
      pref.preferredLanguage = preferredLanguage;
    }

    if (alertLocationMode && ['farm', 'current', 'both'].includes(alertLocationMode)) {
      pref.alertLocationMode = alertLocationMode;
    }

    if (farmPreset && ['normal', 'sensitive', 'custom'].includes(farmPreset)) {
      pref.farmPreset = farmPreset;
    }

    if (currentPreset && ['normal', 'sensitive', 'custom'].includes(currentPreset)) {
      pref.currentPreset = currentPreset;
    }

    if (browserNotifications !== undefined) pref.browserNotifications = !!browserNotifications;
    if (emailNotifications !== undefined) pref.emailNotifications = !!emailNotifications;
    if (smsNotifications !== undefined) pref.smsNotifications = !!smsNotifications;

    // Helper to validate and sanitize a threshold block
    const sanitizeThresholds = (input, current) => {
      const target = current ? (current.toObject ? current.toObject() : { ...current }) : {};
      if (!input || typeof input !== 'object') return target;

      if (input.rainAlert !== undefined) target.rainAlert = !!input.rainAlert;
      if (input.rainProbThreshold !== undefined) {
        target.rainProbThreshold = Math.max(10, Math.min(100, Number(input.rainProbThreshold) || 60));
      }
      if (input.rainThresholdMm !== undefined) {
        target.rainThresholdMm = Math.max(1, Math.min(200, Number(input.rainThresholdMm) || 15));
      }
      if (input.windAlert !== undefined) target.windAlert = !!input.windAlert;
      if (input.windThresholdKmh !== undefined) {
        target.windThresholdKmh = Math.max(10, Math.min(120, Number(input.windThresholdKmh) || 35));
      }
      if (input.tempHighAlert !== undefined) target.tempHighAlert = !!input.tempHighAlert;
      if (input.tempHighThresholdC !== undefined) {
        target.tempHighThresholdC = Math.max(25, Math.min(55, Number(input.tempHighThresholdC) || 38));
      }
      if (input.tempLowAlert !== undefined) target.tempLowAlert = !!input.tempLowAlert;
      if (input.tempLowThresholdC !== undefined) {
        target.tempLowThresholdC = Math.max(0, Math.min(25, Number(input.tempLowThresholdC) || 12));
      }
      if (input.severeWeatherAlert !== undefined) target.severeWeatherAlert = !!input.severeWeatherAlert;
      if (input.hailAlert !== undefined) target.hailAlert = !!input.hailAlert;

      return target;
    };

    if (farmThresholds) {
      pref.farmThresholds = sanitizeThresholds(farmThresholds, pref.farmThresholds);
    } else if (rainProbThreshold !== undefined || windThresholdKmh !== undefined) {
      pref.farmThresholds = sanitizeThresholds(req.body, pref.farmThresholds);
    }

    if (currentThresholds) {
      pref.currentThresholds = sanitizeThresholds(currentThresholds, pref.currentThresholds);
    }

    await pref.save();

    return res.json({ success: true, preferences: pref });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/current-location
 * Save or refresh the farmer's current GPS coordinates & location name
 */
router.post('/current-location', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const { latitude, longitude, name } = req.body;

    const lat = Number(latitude);
    const lon = Number(longitude);

    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GPS coordinates provided. Latitude must be between -90 and 90, Longitude between -180 and 180.',
      });
    }

    let locationName = name ? String(name).trim() : '';
    if (!locationName) {
      try {
        const geo = await reverseGeocodeCoordinates(lat, lon);
        locationName = [geo.village, geo.taluka, geo.district].filter(Boolean).join(', ');
      } catch (_) {
        locationName = `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
      }
    }

    let pref = await WeatherPreference.findOne({ farmer: farmerId });
    if (!pref) {
      pref = new WeatherPreference({ farmer: farmerId });
    }

    pref.currentLocation = {
      latitude: lat,
      longitude: lon,
      name: locationName,
      updatedAt: new Date(),
    };

    await pref.save();

    return res.json({
      success: true,
      message: 'Current device location saved successfully',
      currentLocation: pref.currentLocation,
      preferences: pref,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/reset-preferences
 * Reset alert thresholds and presets to sensible defaults
 */
router.post('/reset-preferences', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    let pref = await WeatherPreference.findOne({ farmer: farmerId });
    if (!pref) {
      pref = new WeatherPreference({ farmer: farmerId });
    }

    pref.alertLocationMode = 'farm';
    pref.farmPreset = 'normal';
    pref.currentPreset = 'normal';

    pref.farmThresholds = {
      rainAlert: true,
      rainProbThreshold: 60,
      rainThresholdMm: 15,
      windAlert: true,
      windThresholdKmh: 35,
      tempHighAlert: true,
      tempHighThresholdC: 38,
      tempLowAlert: true,
      tempLowThresholdC: 12,
      severeWeatherAlert: true,
      hailAlert: true,
    };

    pref.currentThresholds = {
      rainAlert: true,
      rainProbThreshold: 70,
      rainThresholdMm: 20,
      windAlert: true,
      windThresholdKmh: 40,
      tempHighAlert: true,
      tempHighThresholdC: 40,
      tempLowAlert: true,
      tempLowThresholdC: 10,
      severeWeatherAlert: true,
      hailAlert: true,
    };

    await pref.save();

    return res.json({
      success: true,
      message: 'Weather alert preferences reset to defaults successfully',
      preferences: pref,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/alerts
 * Get active alerts and crop advisories
 */
router.get('/alerts', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const now = new Date();

    const activeAlerts = await WeatherAlert.find({
      farmer: farmerId,
      expiryTime: { $gt: now },
    }).sort({ severity: 1, createdAt: -1 });

    return res.json({ success: true, alerts: activeAlerts });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/notifications
 * Get notification history (past 30 days)
 */
router.get('/notifications', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const notifications = await WeatherAlert.find({
      farmer: farmerId,
    })
      .sort({ createdAt: -1 })
      .limit(50);

    const unreadCount = await WeatherAlert.countDocuments({ farmer: farmerId, isRead: false });

    return res.json({ success: true, notifications, unreadCount });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/farmer/weather/notifications/:id/read
 * Mark a single notification as read
 */
router.put('/notifications/:id/read', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const notifId = req.params.id;

    const alert = await WeatherAlert.findOne({ _id: notifId, farmer: farmerId });
    if (!alert) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    alert.isRead = true;
    alert.readAt = new Date();
    await alert.save();

    const unreadCount = await WeatherAlert.countDocuments({ farmer: farmerId, isRead: false });

    return res.json({ success: true, alert, unreadCount });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/notifications/read-all
 * Mark all notifications as read for this farmer
 */
router.post('/notifications/read-all', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    await WeatherAlert.updateMany(
      { farmer: farmerId, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );

    return res.json({ success: true, message: 'All notifications marked as read', unreadCount: 0 });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/vapid-public-key
 * Get VAPID public key for browser push registration
 */
router.get('/vapid-public-key', (req, res) => {
  const publicKey = getVapidPublicKey();
  return res.json({ success: true, publicKey });
});

/**
 * POST /api/farmer/weather/push-subscribe
 * Register or update a browser push subscription for the authenticated farmer
 */
router.post('/push-subscribe', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const { subscription } = req.body;
    const userAgent = req.headers['user-agent'] || '';

    if (!subscription || !subscription.endpoint || !subscription.keys) {
      return res.status(400).json({
        success: false,
        message: 'Invalid subscription data: endpoint and keys are required',
      });
    }

    const saved = await saveSubscription(farmerId, subscription, userAgent);
    return res.status(201).json({
      success: true,
      message: 'Browser push notification subscription saved successfully',
      subscription: saved,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/push-unsubscribe
 * Unsubscribe a browser endpoint
 */
router.post('/push-unsubscribe', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const { endpoint } = req.body;

    if (!endpoint) {
      return res.status(400).json({ success: false, message: 'Endpoint is required to unsubscribe' });
    }

    const removed = await removeSubscription(farmerId, endpoint);
    if (!removed) {
      return res.status(404).json({ success: false, message: 'Subscription not found or already removed' });
    }
    return res.json({ success: true, message: 'Push subscription successfully removed' });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/farmer/weather/push-status
 * Get push notification status and active registered devices count
 */
router.get('/push-status', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const status = await getFarmerSubscriptionStatus(farmerId);
    return res.json({ success: true, ...status });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/farmer/weather/send-test-push
 * Send an immediate test rain alert notification to all active devices of the farmer
 */
router.post('/send-test-push', async (req, res, next) => {
  try {
    const farmerId = req.user._id;
    const result = await sendTestPushToFarmer(farmerId);

    if (result.sentCount === 0 && result.failedCount === 0) {
      return res.status(400).json({
        success: false,
        message: 'No active device subscriptions found. Please enable browser notifications on this device first.',
        ...result,
      });
    }

    return res.json({
      success: true,
      message: result.sentCount > 0
        ? 'Test rain push alert dispatched successfully!'
        : 'Test push notification attempted to registered devices.',
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

