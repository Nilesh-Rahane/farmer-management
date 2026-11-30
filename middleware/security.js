/**
 * Farm Ledger - Centralized Security Middleware & Helpers
 * Covers CORS restriction, HTTP security headers, NoSQL operator sanitization,
 * ReDoS-safe regex escaping, and binary magic-byte upload verification.
 */

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively removes MongoDB query operators ($...) and prototype-pollution keys
 * from objects/arrays in-place (Express 5 compatible, where req.query is read-only getter).
 */
function sanitizeObjectInPlace(target, depth = 0) {
  if (!target || typeof target !== 'object' || depth > 12) return;

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) {
      sanitizeObjectInPlace(target[i], depth + 1);
    }
    return;
  }

  for (const key of Object.keys(target)) {
    if (DANGEROUS_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
      delete target[key];
      continue;
    }
    sanitizeObjectInPlace(target[key], depth + 1);
  }
}

/**
 * Express middleware to strip NoSQL injection operators ($ne, $gt, $where, etc.)
 * and prototype-pollution keys from req.body, req.query, and req.params.
 */
function sanitizeInputMiddleware(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    sanitizeObjectInPlace(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    sanitizeObjectInPlace(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    sanitizeObjectInPlace(req.params);
  }
  next();
}

/**
 * Escapes regex metacharacters and enforces length limit to prevent ReDoS attacks.
 */
function escapeRegex(value, maxLen = 100) {
  if (value === undefined || value === null) return '';
  const str = String(value).trim().slice(0, maxLen);
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Sets defensive HTTP response security headers on every response.
 */
function securityHeadersMiddleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(self)');
  // Preserve Google Identity Services OAuth popup compatibility
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-XSS-Protection', '0');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/**
 * Builds strict origin allow-list for CORS.
 */
function getAllowedOrigins() {
  const origins = new Set();

  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  envOrigins.forEach((o) => origins.add(o));

  if (process.env.APP_URL) {
    origins.add(process.env.APP_URL.trim().replace(/\/+$/, ''));
  }
  if (process.env.VERCEL_URL) {
    origins.add(`https://${process.env.VERCEL_URL.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`);
  }
  if (process.env.VERCEL_BRANCH_URL) {
    origins.add(`https://${process.env.VERCEL_BRANCH_URL.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    origins.add(
      `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
    );
  }

  return origins;
}

function getCorsOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  const hasExplicitOrigins = Boolean((process.env.ALLOWED_ORIGINS || '').trim());
  const allowedOrigins = getAllowedOrigins();

  return {
    origin(origin, callback) {
      // Allow same-origin / server-to-server / curl without Origin header
      if (!origin) return callback(null, true);

      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(normalized)) {
        return callback(null, true);
      }

      // Allow Vercel preview, branch, and production *.vercel.app domains unless ALLOWED_ORIGINS explicitly locks them down
      if ((process.env.VERCEL === '1' || !hasExplicitOrigins) && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(normalized)) {
        return callback(null, true);
      }

      // Allow localhost / 127.0.0.1 for local testing (unless running hosted Vercel with explicit ALLOWED_ORIGINS)
      if ((!isProd || (!hasExplicitOrigins && process.env.VERCEL !== '1')) && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) {
        return callback(null, true);
      }

      if (!isProd) {
        return callback(null, true);
      }

      return callback(new Error('CORS policy: Origin not allowed'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Farmer-Id', 'Accept'],
    credentials: true,
    maxAge: 86400,
  };
}

/**
 * Validates file binary magic bytes against allowed image/PDF formats
 * so spoofed Content-Type headers cannot bypass upload filters.
 */
function validateFileMagicBytes(buffer, declaredMime = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return { valid: false, reason: 'Empty or invalid file buffer' };
  }

  const mime = String(declaredMime || '').toLowerCase().trim();
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isGif =
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF89a');
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';

  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return isJpeg
      ? { valid: true, detectedType: 'image/jpeg' }
      : { valid: false, reason: 'File contents do not match JPEG image signature' };
  }
  if (mime === 'image/png') {
    return isPng
      ? { valid: true, detectedType: 'image/png' }
      : { valid: false, reason: 'File contents do not match PNG image signature' };
  }
  if (mime === 'image/webp') {
    return isWebp
      ? { valid: true, detectedType: 'image/webp' }
      : { valid: false, reason: 'File contents do not match WebP image signature' };
  }
  if (mime === 'image/gif') {
    return isGif
      ? { valid: true, detectedType: 'image/gif' }
      : { valid: false, reason: 'File contents do not match GIF image signature' };
  }
  if (mime === 'application/pdf') {
    return isPdf
      ? { valid: true, detectedType: 'application/pdf' }
      : { valid: false, reason: 'File contents do not match PDF document signature' };
  }

  return { valid: false, reason: `Unsupported file MIME type: ${mime || 'unknown'}` };
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.connection?.remoteAddress || 'unknown';
}

module.exports = {
  sanitizeObjectInPlace,
  sanitizeInputMiddleware,
  escapeRegex,
  securityHeadersMiddleware,
  getCorsOptions,
  validateFileMagicBytes,
  getClientIp,
};
