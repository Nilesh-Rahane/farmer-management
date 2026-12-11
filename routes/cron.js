const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { runWeatherAlertsCron } = require('../utils/weatherCron');

/**
 * Constant-time validation for `Authorization: Bearer <CRON_SECRET>`.
 * Fails closed when server secret is unconfigured or header is missing/malformed.
 */
function isValidCronAuthorization(authHeader, expectedSecret) {
  if (typeof expectedSecret !== 'string' || !expectedSecret.trim()) {
    return false;
  }
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const suppliedSecret = authHeader.slice(7);
  if (!suppliedSecret) {
    return false;
  }
  const expectedDigest = crypto.createHash('sha256').update(expectedSecret, 'utf8').digest();
  const suppliedDigest = crypto.createHash('sha256').update(suppliedSecret, 'utf8').digest();
  return crypto.timingSafeEqual(suppliedDigest, expectedDigest);
}

/**
 * GET /api/cron/weather-alerts
 * Invoked by Vercel Cron (`Authorization: Bearer <CRON_SECRET>`) or authorized scheduler.
 * Strictly rejects query-string secrets, unverified platform headers, and missing config.
 */
router.get('/weather-alerts', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.authorization;

  if (!isValidCronAuthorization(authHeader, cronSecret)) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized cron invocation',
    });
  }

  try {
    const summary = await runWeatherAlertsCron();
    return res.json({
      success: true,
      status: 'success',
      message: 'Automated background weather alerts evaluated successfully across all active farms',
      summary,
    });
  } catch (err) {
    console.error('[Cron Route /weather-alerts] Error:', err?.message || 'Cron execution failed');
    return res.status(500).json({
      status: 'error',
      message: err.message || 'Background weather alert evaluation failed',
    });
  }
});

module.exports = router;

