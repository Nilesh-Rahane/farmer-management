require('dotenv').config();
const PushSubscription = require('../models/PushSubscription');
const WeatherPreference = require('../models/WeatherPreference');

// Lazy-loaded web-push module cache to support ESM in CommonJS (Node 18/20/22 on Vercel Serverless)
let webpushModule = null;
let webpushPromise = null;
let vapidConfigured = false;

/**
 * Dynamically import web-push (ES Module) and configure VAPID credentials
 * Prevents ERR_REQUIRE_ESM on Vercel while preserving CommonJS architecture.
 * Promise-cached to prevent repeated/concurrent module initializations.
 */
async function getWebPush() {
  if (webpushModule && vapidConfigured) {
    return webpushModule;
  }

  if (!webpushPromise) {
    webpushPromise = (async () => {
      // Dynamic import to handle ES Module in CommonJS runtime
      const imported = await import('web-push');

      // Normalize default export vs named exports
      const wp = imported.default && typeof imported.default.sendNotification === 'function'
        ? imported.default
        : imported;

      const publicKey = process.env.VAPID_PUBLIC_KEY;
      const privateKey = process.env.VAPID_PRIVATE_KEY;
      const subject = process.env.VAPID_SUBJECT || 'mailto:support@farmledger.com';

      if (publicKey && privateKey) {
        try {
          wp.setVapidDetails(subject, publicKey, privateKey);
          vapidConfigured = true;
        } catch (err) {
          console.warn('[PushService] VAPID configuration warning:', err.message);
        }
      } else {
        console.warn('[PushService] VAPID keys not configured in environment.');
      }

      webpushModule = wp;
      return wp;
    })();
  }

  return await webpushPromise;
}

// Background pre-warm without blocking module loading
getWebPush().catch((err) => {
  console.warn('[PushService] Background web-push pre-warm notice:', err.message);
});

/**
 * Initialize or verify Web Push VAPID configuration
 */
async function initVapid() {
  try {
    await getWebPush();
    return vapidConfigured;
  } catch (err) {
    console.warn('[PushService] initVapid error:', err.message);
    return false;
  }
}

/**
 * Returns the public VAPID key for client-side subscription
 */
function getVapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY || '';
}

/**
 * Save or update a browser push subscription for a farmer
 */
async function saveSubscription(farmerId, subscriptionData, userAgent = '') {
  if (!subscriptionData || !subscriptionData.endpoint || !subscriptionData.keys) {
    throw new Error('Invalid subscription object: missing endpoint or cryptographic keys');
  }

  const { endpoint, keys } = subscriptionData;
  if (!keys.p256dh || !keys.auth) {
    throw new Error('Invalid subscription keys: both p256dh and auth are required');
  }

  // Detect simple device category from User-Agent
  let deviceType = 'desktop';
  const ua = (userAgent || '').toLowerCase();
  if (/mobi|android|touch|mini/.test(ua)) {
    deviceType = 'mobile';
  } else if (/tablet|ipad/.test(ua)) {
    deviceType = 'tablet';
  }

  // Upsert subscription tied to this authenticated farmer
  const subscription = await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      farmer: farmerId,
      endpoint,
      keys: {
        p256dh: keys.p256dh,
        auth: keys.auth,
      },
      userAgent: (userAgent || '').slice(0, 300),
      deviceType,
      isActive: true,
      failureCount: 0,
    },
    { upsert: true, returnDocument: 'after' }
  );

  // Also enable browserNotifications in farmer's WeatherPreference
  await WeatherPreference.findOneAndUpdate(
    { farmer: farmerId },
    { farmer: farmerId, browserNotifications: true },
    { upsert: true }
  );

  return subscription;
}

/**
 * Remove or unsubscribe an endpoint for a farmer
 */
async function removeSubscription(farmerId, endpoint) {
  if (!endpoint) return false;
  const result = await PushSubscription.deleteOne({ farmer: farmerId, endpoint });
  
  // If farmer has no active subscriptions remaining, update preference
  const remainingCount = await PushSubscription.countDocuments({ farmer: farmerId, isActive: true });
  if (remainingCount === 0) {
    await WeatherPreference.findOneAndUpdate(
      { farmer: farmerId },
      { browserNotifications: false }
    );
  }

  return result.deletedCount > 0;
}

/**
 * Check farmer's push subscription count and status
 */
async function getFarmerSubscriptionStatus(farmerId) {
  const count = await PushSubscription.countDocuments({ farmer: farmerId, isActive: true });
  const pref = await WeatherPreference.findOne({ farmer: farmerId });
  return {
    isSubscribed: count > 0,
    activeDevicesCount: count,
    browserNotificationsEnabled: pref ? pref.browserNotifications : false,
    preferredLanguage: pref ? pref.preferredLanguage : 'mr',
  };
}

/**
 * Dispatch Push Notification to all active devices of a farmer
 */
async function sendPushNotificationToFarmer(farmerId, notificationPayload) {
  const webpush = await getWebPush();

  const subscriptions = await PushSubscription.find({
    farmer: farmerId,
    isActive: true,
  });

  if (!subscriptions || subscriptions.length === 0) {
    return { sentCount: 0, failedCount: 0, removedCount: 0 };
  }

  const payloadString = JSON.stringify(notificationPayload);
  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;

  for (const sub of subscriptions) {
    try {
      const pushConfig = {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
        },
      };

      await webpush.sendNotification(pushConfig, payloadString, {
        TTL: 24 * 60 * 60, // 24 hours
        urgency: notificationPayload.urgency || 'high',
      });

      sub.lastDeliveredAt = new Date();
      sub.failureCount = 0;
      await sub.save();
      sentCount++;
    } catch (err) {
      failedCount++;
      console.warn(`[PushService] Failed sending push to ${sub.endpoint.slice(0, 45)}... Status: ${err.statusCode}`);
      const result = await handlePushDeliveryError(sub, err);
      if (result.removed) removedCount++;
    }
  }

  return { sentCount, failedCount, removedCount };
}

/**
 * Handle push delivery failure: automatically cleans up dead endpoints (404/410)
 * and tracks consecutive failure counts for degraded endpoints.
 */
async function handlePushDeliveryError(subscriptionOrEndpoint, err) {
  const query = typeof subscriptionOrEndpoint === 'string'
    ? { endpoint: subscriptionOrEndpoint }
    : { _id: subscriptionOrEndpoint._id };

  const sub = typeof subscriptionOrEndpoint === 'string'
    ? await PushSubscription.findOne(query)
    : subscriptionOrEndpoint;

  if (!sub) return { removed: false, deactivated: false };

  if (err && (err.statusCode === 404 || err.statusCode === 410)) {
    console.log(`[PushService] Dead subscription detected (${err.statusCode}). Removing from DB:`, sub.endpoint);
    await PushSubscription.deleteOne({ _id: sub._id });
    return { removed: true, deactivated: false };
  } else {
    sub.failureCount = (sub.failureCount || 0) + 1;
    if (sub.failureCount >= 5) {
      sub.isActive = false;
    }
    await sub.save();
    return { removed: false, deactivated: !sub.isActive };
  }
}

/**
 * Send Weather Alert Push Notification
 * Formats Title and Message according to Farmer's preferred language.
 */
async function sendWeatherAlertPush(farmerId, alertData, farmLocation) {
  const pref = await WeatherPreference.findOne({ farmer: farmerId });
  const isMr = (pref && pref.preferredLanguage === 'en') ? false : true;

  const locName = farmLocation
    ? [farmLocation.village, farmLocation.taluka, farmLocation.district].filter(Boolean).join(', ')
    : 'आपले शेत';

  // Localized Notification Title
  const title = isMr
    ? `हवामान इशारा – फार्म लेजर (${locName})`
    : `Weather Alert – Farm Ledger (${locName})`;

  // Localized Notification Message Body
  let body = '';
  if (isMr) {
    body = alertData.messageMr || alertData.messageEn || 'तुमच्या परिसरात हवामान बदल होण्याची शक्यता आहे. शेतीची काळजी घ्या.';
    if (alertData.precautionMr) {
      body += `\nखबरदारी: ${alertData.precautionMr}`;
    }
  } else {
    body = alertData.messageEn || 'Weather alert issued for your farm area. Please take necessary precautions.';
    if (alertData.precautionEn) {
      body += `\nPrecaution: ${alertData.precautionEn}`;
    }
  }

  const payload = {
    title,
    body,
    icon: '/images/icons/icon-192.png',
    badge: '/images/icons/badge-72.png',
    tag: alertData.alertKey || `weather-alert-${Date.now()}`,
    data: {
      url: '/#weather',
      alertId: alertData._id,
      alertType: alertData.alertType,
      severity: alertData.severity,
      timestamp: Date.now(),
    },
    actions: [
      { action: 'view', title: isMr ? 'सल्ला पहा' : 'View Advisory' },
      { action: 'dismiss', title: isMr ? 'बंद करा' : 'Dismiss' },
    ],
  };

  return await sendPushNotificationToFarmer(farmerId, payload);
}

/**
 * Send an immediate Test Push Notification to verify farmer's browser setup
 */
async function sendTestPushToFarmer(farmerId) {
  const pref = await WeatherPreference.findOne({ farmer: farmerId });
  const isMr = (pref && pref.preferredLanguage === 'en') ? false : true;

  const title = isMr
    ? 'पावसाचा इशारा – फार्म लेजर (चाचणी)'
    : 'Rain Alert – Farm Ledger (Test)';

  const body = isMr
    ? 'उद्या तुमच्या परिसरात ८०% पावसाची शक्यता आहे (२५ मिमी). शेतीची कामे आणि सिंचनाचे नियोजन काळजीपूर्वक करा.'
    : 'Rain forecast for your farm: 80% probability (25 mm). Please review field drainage and protect harvested crops.';

  const payload = {
    title,
    body,
    icon: '/images/icons/icon-192.png',
    badge: '/images/icons/badge-72.png',
    tag: `test-push-${Date.now()}`,
    data: {
      url: '/#weather',
      test: true,
      timestamp: Date.now(),
    },
  };

  return await sendPushNotificationToFarmer(farmerId, payload);
}

module.exports = {
  getVapidPublicKey,
  saveSubscription,
  removeSubscription,
  getFarmerSubscriptionStatus,
  sendPushNotificationToFarmer,
  sendWeatherAlertPush,
  sendTestPushToFarmer,
  handlePushDeliveryError,
  initVapid,
  getWebPush,
};
