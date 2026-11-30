const jwt = require('jsonwebtoken');
const User = require('../models/User');

const getJwtSecret = () => {
  if (process.env.JWT_SECRET) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL SECURITY CONFIG: JWT_SECRET environment variable must be set in production.');
  }
  return 'super_secret_farm_ledger_jwt_key_2026_dev';
};

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  } else if (
    req.query &&
    req.query.token &&
    typeof req.originalUrl === 'string' &&
    req.originalUrl.includes('/sales/receipts/')
  ) {
    // Allow query token strictly for binary <img> / file download receipt preview URLs
    token = req.query.token;
  }

  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());

      req.user = await User.findById(decoded.id).select('-password');
      req.tokenRole = decoded.role || null;
      req.needsRoleSelection = Boolean(decoded.needsRoleSelection);

      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'User belonging to this token no longer exists',
        });
      }

      if (decoded.tv !== undefined && decoded.tv !== (req.user.tokenVersion || 0)) {
        return res.status(401).json({
          success: false,
          message: 'Session has been revoked or logged out. Please sign in again.',
        });
      }

      if (req.user.passwordChangedAt && decoded.iat) {
        const changedTimestampSec = Math.floor(req.user.passwordChangedAt.getTime() / 1000);
        if (decoded.iat + 1 < changedTimestampSec) {
          return res.status(401).json({
            success: false,
            message: 'Password was recently changed. Please sign in again.',
          });
        }
      }

      if (req.user.status === 'inactive') {
        return res.status(403).json({
          success: false,
          message: 'Your account is deactivated. Please contact your farm administrator.',
        });
      }

      const effectiveRoles =
        typeof req.user.getEffectiveRoles === 'function'
          ? req.user.getEffectiveRoles()
          : (req.user.role === 'farmer' || req.user.role === 'worker' ? [req.user.role] : []);

      req.userRoles = effectiveRoles;

      if (decoded.needsRoleSelection) {
        if (effectiveRoles.length <= 1 && effectiveRoles.length === 1) {
          req.activeRole = effectiveRoles[0];
          req.needsRoleSelection = false;
        } else {
          req.activeRole = null;
        }
        req.userRole = req.activeRole;
        return next();
      }

      if (decoded.role) {
        if (!effectiveRoles.includes(decoded.role)) {
          return res.status(401).json({
            success: false,
            message: 'Session role mismatch. Please sign in again.',
          });
        }
        req.activeRole = decoded.role;
      } else if (effectiveRoles.length === 1) {
        req.activeRole = effectiveRoles[0];
      } else {
        req.activeRole = null;
        req.needsRoleSelection = true;
      }

      req.userRole = req.activeRole;
      return next();
    } catch (error) {
      console.error('Auth verification error:', error.message);
      return res.status(401).json({
        success: false,
        message: 'Not authorized, token is invalid or expired',
      });
    }
  }

  return res.status(401).json({
    success: false,
    message: 'Not authorized, no token provided',
  });
};

module.exports = { protect };
