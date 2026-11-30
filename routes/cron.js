const express = require('express');
const router = express.Router();
const { runWeatherAlertsCron } = require('../utils/weatherCron');

/**
 * GET /api/cron/weather-alerts
 * Invoked by Vercel Cron, external monitoring scheduler, or automated background worker.
 * Secures requests with CRON_SECRET or Vercel platform headers.
 */
router.get('/weather-alerts', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.authorization;
  const querySecret = req.query.secret;
  const isVercelCron = req.headers['x-vercel-cron'] === '1' || req.headers['x-vercel-cron'] === true;

  // Secure endpoint against unauthorized public triggers (fail closed in production)
  const isProd = process.env.NODE_ENV === 'production';
  if (cronSecret || isProd) {
    const isBearer = Boolean(cronSecret && (authHeader === `Bearer ${cronSecret}` || authHeader === cronSecret));
    const isQuery = Boolean(cronSecret && querySecret === cronSecret);
    const isAuthorized = isBearer || isQuery || isVercelCron;

    if (!isAuthorized) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized cron invocation: missing or invalid CRON_SECRET',
      });
    }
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
    console.error('[Cron Route /weather-alerts] Error:', err);
    return res.status(500).json({
      status: 'error',
      message: err.message || 'Background weather alert evaluation failed',
    });
  }
});

module.exports = router;

