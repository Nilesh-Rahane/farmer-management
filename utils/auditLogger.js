const AuditLog = require('../models/AuditLog');
const { getClientIp } = require('../middleware/security');

const SENSITIVE_DETAIL_KEYS = new Set([
  'password',
  'newPassword',
  'confirmPassword',
  'token',
  'resetToken',
  'otp',
  'otpHash',
  'secret',
  'credential',
]);

function scrubDetails(details) {
  if (!details || typeof details !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE_DETAIL_KEYS.has(k)) continue;
    if (typeof v === 'string') {
      clean[k] = v.slice(0, 200);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    }
  }
  return clean;
}

/**
 * Records a security/activity audit event in MongoDB asynchronously without interrupting requests.
 */
async function logAuditEvent(req, { userId = null, email = '', role = '', action, status = 'success', resource = '', details = {} }) {
  try {
    if (!action) return;
    await AuditLog.create({
      userId: userId || req?.user?._id || null,
      email: email || req?.user?.email || '',
      role: role || req?.activeRole || req?.user?.role || '',
      action,
      status,
      ip: req ? getClientIp(req) : '',
      userAgent: req && req.headers ? String(req.headers['user-agent'] || '').slice(0, 200) : '',
      resource: resource || (req ? req.originalUrl?.split('?')[0] : ''),
      details: scrubDetails(details),
    });
  } catch (err) {
    console.warn('[AuditLog] Failed to record audit event:', err.message);
  }
}

module.exports = { logAuditEvent };
