const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const PasswordResetOtp = require('../models/PasswordResetOtp');
const AuthRateLimit = require('../models/AuthRateLimit');
const { protect } = require('../middleware/auth');
const { getClientIp } = require('../middleware/security');
const { logAuditEvent } = require('../utils/auditLogger');
const {
  sendWelcomeEmail,
  resendWelcomeEmail,
  sendPasswordResetOtpEmail,
  verifyTransporter,
  getSmtpStatus,
  isValidEmailFormat,
  isNonDeliverableDomain,
} = require('../utils/emailService');

/**
 * Safely dispatches welcome email with a 6-second timeout race.
 * Ensures serverless environments (like Vercel) complete SMTP delivery before function freeze,
 * while guaranteeing user registration is never blocked or failed if SMTP is slow.
 */
const dispatchWelcomeEmailSafely = async (user, options = {}) => {
  try {
    const emailPromise = sendWelcomeEmail(user, options);
    const timeoutPromise = new Promise((resolve) =>
      setTimeout(() => resolve({ timeout: true }), 6000)
    );
    const result = await Promise.race([emailPromise, timeoutPromise]);
    if (result && result.timeout) {
      console.warn(`[WelcomeEmail] Delivery for ${user.email} taking longer than 6s, proceeding.`);
    }
  } catch (err) {
    console.error(`[WelcomeEmail] Registration email error for ${user.email}:`, err.message);
  }
};

const getJwtSecret = () => {
  if (process.env.JWT_SECRET) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL SECURITY CONFIG: JWT_SECRET environment variable must be set in production.');
  }
  return 'super_secret_farm_ledger_jwt_key_2026_dev';
};

// Generate JWT Token embedding user ID, authoritative role, roles list, and tokenVersion
const generateToken = (userOrId, roleOverride, extraPayload = {}) => {
  const id = typeof userOrId === 'object' && userOrId !== null ? userOrId._id : userOrId;
  const roles =
    typeof userOrId === 'object' && userOrId !== null && typeof userOrId.getEffectiveRoles === 'function'
      ? userOrId.getEffectiveRoles()
      : undefined;
  const tv =
    typeof userOrId === 'object' && userOrId !== null && typeof userOrId.tokenVersion === 'number'
      ? userOrId.tokenVersion
      : 0;
  const role =
    roleOverride !== undefined
      ? roleOverride
      : (typeof userOrId === 'object' && userOrId !== null ? userOrId.role : undefined);
  const payload = { id, tv, ...extraPayload };
  if (role) payload.role = role;
  if (roles && roles.length > 0) payload.roles = roles;
  return jwt.sign(
    payload,
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    }
  );
};

// Strictly resolve dashboard route without defaulting unknown roles to Farmer Dashboard
const getDashboardRouteForRole = (role) => {
  if (role === 'farmer') return '/#/farmer-dashboard';
  if (role === 'worker') return '/#/worker-dashboard';
  return '/#/login';
};

// @route   GET /api/auth/google/config
// @desc    Get Google OAuth Client ID for frontend GIS initialization
// @access  Public
router.get('/google/config', (req, res) => {
  res.json({
    success: true,
    clientId: process.env.GOOGLE_CLIENT_ID || '',
  });
});

// @route   POST /api/auth/google
// @desc    Authenticate existing user or register new user via verified Google ID token
// @access  Public
router.post('/google', async (req, res) => {
  try {
    const {
      credential,
      role = 'farmer',
      farmName,
      farmLocation,
      farmSizeAcres,
      phone,
    } = req.body;

    if (!credential) {
      return res.status(400).json({
        success: false,
        message: 'Google credential token is required',
      });
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      return res.status(500).json({
        success: false,
        message: 'Google OAuth is not configured on the server. Please set GOOGLE_CLIENT_ID in environment variables.',
      });
    }

    // Verify Google ID Token securely using official Google library
    const client = new OAuth2Client(clientId);
    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
    } catch (verifyError) {
      console.error('Google token verification failed:', verifyError.message);
      return res.status(401).json({
        success: false,
        message: 'Google authentication failed: Invalid or expired token.',
      });
    }

    const payload = ticket.getPayload();
    if (!payload || !payload.email) {
      return res.status(400).json({
        success: false,
        message: 'Unable to retrieve verified email from Google profile.',
      });
    }

    if (!payload.email_verified) {
      return res.status(400).json({
        success: false,
        message: 'Google email is not verified. Please verify your Google account first.',
      });
    }

    const email = payload.email.toLowerCase().trim();
    const name = (payload.name || payload.email.split('@')[0]).trim();
    const googleId = payload.sub;
    const avatar = payload.picture || '';

    // Check if user already exists (Never create duplicates for same verified email!)
    let user = await User.findOne({ email });

    if (user) {
      // Existing user: check if account is inactive
      if (user.status === 'inactive') {
        return res.status(403).json({
          success: false,
          message: 'This account has been deactivated. Contact your farm administrator.',
        });
      }

      // Link googleId and avatar if not already present
      let needsSave = false;
      if (!user.googleId) {
        user.googleId = googleId;
        needsSave = true;
      }
      if (!user.avatar && avatar) {
        user.avatar = avatar;
        needsSave = true;
      }
      if (needsSave) {
        await user.save();
      }

      const token = generateToken(user);

      return res.json({
        success: true,
        message: `Welcome back, ${user.name}!`,
        token,
        redirectTo: getDashboardRouteForRole(user.role),
        isNewUser: false,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          phone: user.phone,
          farmName: user.farmName,
          farmLocation: user.farmLocation,
          farmSizeAcres: user.farmSizeAcres,
          farmerId: user.farmerId,
          dailyWageRate: user.dailyWageRate,
          specialization: user.specialization,
          avatar: user.avatar,
        },
      });
    }

    // New user registration with chosen role (farmer or worker)
    const targetRole = role === 'worker' ? 'worker' : 'farmer';

    if (targetRole === 'worker') {
      user = await User.create({
        name,
        email,
        role: 'worker',
        googleId,
        avatar,
        authProvider: 'google',
        phone: phone ? phone.trim() : '',
        specialization: 'General Labor',
        dailyWageRate: 500,
        status: 'active',
      });
    } else {
      user = await User.create({
        name,
        email,
        role: 'farmer',
        googleId,
        avatar,
        authProvider: 'google',
        phone: phone ? phone.trim() : '',
        farmName: farmName ? farmName.trim() : `${name}'s Farm`,
        farmLocation: farmLocation ? farmLocation.trim() : '',
        farmSizeAcres: farmSizeAcres ? Number(farmSizeAcres) : 0,
        status: 'active',
      });
    }

    // Send personalized Welcome Email to newly registered Google user (awaited with 6s timeout for serverless reliability)
    await dispatchWelcomeEmailSafely(user, { lang: req.body.lang || 'en' });

    const token = generateToken(user);

    return res.status(201).json({
      success: true,
      message: `Account created successfully with Google! Welcome to Farm Ledger, ${user.name}.`,
      token,
      redirectTo: getDashboardRouteForRole(user.role),
      isNewUser: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        farmName: user.farmName,
        farmLocation: user.farmLocation,
        farmSizeAcres: user.farmSizeAcres,
        farmerId: user.farmerId,
        specialization: user.specialization,
        dailyWageRate: user.dailyWageRate,
        avatar: user.avatar,
      },
    });
  } catch (error) {
    console.error('Google auth error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during Google authentication',
    });
  }
});

// @route   GET /api/auth/farms
// @desc    Get list of registered farms for worker registration dropdown
// @access  Public
router.get('/farms', async (req, res) => {
  try {
    const farms = await User.find({
      $or: [{ role: 'farmer' }, { roles: 'farmer' }],
      status: 'active',
    })
      .select('_id name farmName farmLocation phone')
      .sort({ farmName: 1 });
    res.json({
      success: true,
      farms,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching farms list',
    });
  }
});

// @route   POST /api/auth/register
// @desc    Register a new Farmer or Worker account
// @access  Public
router.post('/register', async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const regLimit = await checkIpRateLimit(`register:ip:${clientIp}`, 20, 15 * 60 * 1000);
    if (!regLimit.allowed) {
      return res.status(429).json({
        success: false,
        retryAfterSeconds: regLimit.retryAfterSeconds,
        message: `Too many registration attempts. Please try again in ${regLimit.retryAfterSeconds} seconds.`,
      });
    }

    const {
      name,
      email,
      password,
      role = 'farmer',
      phone,
      // Farmer-specific
      farmName,
      farmLocation,
      farmSizeAcres,
      // Worker-specific
      farmerId,
      specialization,
      dailyWageRate,
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, and password',
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long',
      });
    }

    if (req.body.confirmPassword && password !== req.body.confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match. Please verify your password.',
      });
    }

    const targetRole = role === 'worker' ? 'worker' : 'farmer';
    const cleanEmail = String(email).toLowerCase().trim();

    if (!isValidEmailFormat(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.',
      });
    }

    if (process.env.NODE_ENV === 'production' && isNonDeliverableDomain(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid personal or business email address. Test or placeholder email domains are not allowed.',
      });
    }

    // Check if user already exists; upgrade to Dual-Role ONLY when password verifies & new role isn't already held
    const existingUser = await User.findOne({ email: cleanEmail }).select('+password');
    if (existingUser) {
      const existingRoles =
        typeof existingUser.getEffectiveRoles === 'function'
          ? existingUser.getEffectiveRoles()
          : (existingUser.role ? [existingUser.role] : []);

      if (existingRoles.includes(targetRole)) {
        return res.status(400).json({
          success: false,
          message: 'An account with this email already exists',
        });
      }

      const passwordMatches = existingUser.password && (await existingUser.matchPassword(password));
      if (!passwordMatches) {
        return res.status(400).json({
          success: false,
          message: 'An account with this email already exists',
        });
      }

      const updatedRoles = [...new Set([...existingRoles, targetRole])];
      existingUser.roles = updatedRoles;
      if (targetRole === 'farmer') {
        if (!existingUser.farmName && farmName) existingUser.farmName = farmName.trim();
        if (!existingUser.farmLocation && farmLocation) existingUser.farmLocation = farmLocation.trim();
        if (!existingUser.farmSizeAcres && farmSizeAcres) existingUser.farmSizeAcres = Number(farmSizeAcres);
      } else if (targetRole === 'worker') {
        if (!existingUser.specialization && specialization) existingUser.specialization = specialization.trim();
        if (!existingUser.dailyWageRate && dailyWageRate) existingUser.dailyWageRate = Number(dailyWageRate);
      }
      await existingUser.save();

      const dualToken = generateToken(existingUser, null, { needsRoleSelection: true });
      return res.status(200).json({
        success: true,
        requiresRoleSelection: true,
        redirectTo: '/#/select-role',
        roles: updatedRoles,
        message: `${targetRole === 'worker' ? 'Worker' : 'Farmer'} access enabled on your existing account!`,
        token: dualToken,
        user: {
          id: existingUser._id,
          name: existingUser.name,
          email: existingUser.email,
          role: null,
          activeRole: null,
          roles: updatedRoles,
          requiresRoleSelection: true,
          phone: existingUser.phone,
          farmName: existingUser.farmName,
          farmLocation: existingUser.farmLocation,
          farmSizeAcres: existingUser.farmSizeAcres,
          farmerId: existingUser.farmerId,
          specialization: existingUser.specialization,
          dailyWageRate: existingUser.dailyWageRate,
        },
      });
    }

    let user;
    if (role === 'worker') {
      let validFarmerId = null;
      if (farmerId && mongoose.Types.ObjectId.isValid(farmerId)) {
        const farmerExists = await User.findOne({ _id: farmerId, role: 'farmer' });
        if (farmerExists) {
          validFarmerId = farmerExists._id;
        }
      }

      user = await User.create({
        name: name.trim(),
        email: cleanEmail,
        password,
        role: 'worker',
        phone: phone ? phone.trim() : '',
        farmerId: validFarmerId,
        specialization: specialization ? specialization.trim() : 'General Labor',
        dailyWageRate: dailyWageRate ? Number(dailyWageRate) : 500,
        status: 'active',
      });

      if (validFarmerId) {
        await WorkerConnection.create({
          farmer: validFarmerId,
          worker: user._id,
          status: 'approved',
          dailyWageRate: user.dailyWageRate,
          specialization: user.specialization,
          initiatedBy: 'worker',
        });
      }
    } else {
      user = await User.create({
        name: name.trim(),
        email: cleanEmail,
        password,
        role: 'farmer',
        phone: phone ? phone.trim() : '',
        farmName: farmName ? farmName.trim() : 'My Farm',
        farmLocation: farmLocation ? farmLocation.trim() : '',
        farmSizeAcres: farmSizeAcres ? Number(farmSizeAcres) : 0,
        status: 'active',
      });
    }

    // Send personalized Welcome Email to newly registered user (awaited with 6s timeout for serverless reliability)
    await dispatchWelcomeEmailSafely(user, { lang: req.body.lang || 'en' });

    const token = generateToken(user);

    res.status(201).json({
      success: true,
      message: `${role === 'worker' ? 'Worker' : 'Farmer'} account created successfully!`,
      token,
      redirectTo: getDashboardRouteForRole(user.role),
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        farmName: user.farmName,
        farmLocation: user.farmLocation,
        farmSizeAcres: user.farmSizeAcres,
        farmerId: user.farmerId,
        specialization: user.specialization,
        dailyWageRate: user.dailyWageRate,
        avatar: user.avatar || '',
        avatarPosition: user.avatarPosition || 'center',
      },
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error during registration',
    });
  }
});

// Shared portal-aware login handler enforcing strict MongoDB role validation & brute-force rate limiting
const handlePortalLogin = async (req, res, portalRole = null) => {
  try {
    const { email, password } = req.body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password',
      });
    }

    const clientIp = getClientIp(req);
    const ipLimit = await checkIpRateLimit(`login:ip:${clientIp}`, 40, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      logAuditEvent(req, { email: email.trim().toLowerCase(), action: 'AUTH_LOGIN_RATE_LIMITED', status: 'denied' });
      return res.status(429).json({
        success: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: `Too many login requests. Please wait ${ipLimit.retryAfterSeconds} seconds.`,
      });
    }

    const loginIdentifier = email.trim();
    const failKey = `login:fail:${loginIdentifier.toLowerCase()}`;
    const existingFail = await AuthRateLimit.findOne({ key: failKey });
    if (
      existingFail &&
      Date.now() - existingFail.windowStart.getTime() < 15 * 60 * 1000 &&
      existingFail.count >= 10
    ) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existingFail.windowStart.getTime() + 15 * 60 * 1000 - Date.now()) / 1000)
      );
      logAuditEvent(req, { email: loginIdentifier.toLowerCase(), action: 'AUTH_LOGIN_LOCKED', status: 'denied' });
      return res.status(429).json({
        success: false,
        retryAfterSeconds,
        message: `Too many failed login attempts. Please try again in ${retryAfterSeconds} seconds or use Forgot Password.`,
      });
    }

    const candidates = await User.find({
      $or: [
        { email: loginIdentifier.toLowerCase() },
        { phone: loginIdentifier },
      ],
    }).select('+password');

    if (!candidates || candidates.length === 0) {
      await checkIpRateLimit(failKey, 10, 15 * 60 * 1000);
      logAuditEvent(req, { email: loginIdentifier.toLowerCase(), action: 'AUTH_LOGIN_FAILED', status: 'failure' });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    // Prioritize candidate that owns the requested portalRole (disambiguates shared phone numbers)
    if (portalRole === 'farmer' || portalRole === 'worker') {
      candidates.sort((a, b) => {
        const aHas = typeof a.getEffectiveRoles === 'function' ? a.getEffectiveRoles().includes(portalRole) : a.role === portalRole;
        const bHas = typeof b.getEffectiveRoles === 'function' ? b.getEffectiveRoles().includes(portalRole) : b.role === portalRole;
        if (aHas && !bHas) return -1;
        if (bHas && !aHas) return 1;
        return 0;
      });
    }

    let user = candidates[0];
    let isPasswordValid = false;
    let googleOnlyUser = null;
    let inactiveUser = null;

    for (const candidate of candidates) {
      if (candidate.status === 'inactive') {
        inactiveUser = candidate;
        continue;
      }
      if (!candidate.password) {
        googleOnlyUser = candidate;
        continue;
      }
      const matched = await candidate.matchPassword(password);
      if (matched) {
        user = candidate;
        isPasswordValid = true;
        break;
      }
    }

    if (!isPasswordValid) {
      await checkIpRateLimit(failKey, 10, 15 * 60 * 1000);
      logAuditEvent(req, {
        userId: user?._id || null,
        email: loginIdentifier.toLowerCase(),
        action: 'AUTH_LOGIN_FAILED',
        status: 'failure',
      });
      if (inactiveUser && candidates.length === 1) {
        return res.status(403).json({
          success: false,
          message: 'This account has been deactivated. Contact your farm administrator.',
        });
      }
      if (googleOnlyUser && candidates.length === 1) {
        return res.status(400).json({
          success: false,
          message: 'This account was registered using Google Sign-In. Please click "Continue with Google" to log in.',
        });
      }
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    // Read authoritative roles directly from MongoDB
    const effectiveRoles =
      typeof user.getEffectiveRoles === 'function'
        ? user.getEffectiveRoles()
        : (user.role === 'farmer' || user.role === 'worker' ? [user.role] : []);

    // Dual-role account -> route to Role Selection Page (never default straight to Farmer Dashboard)
    if (effectiveRoles.length > 1) {
      await AuthRateLimit.deleteOne({ key: failKey });
      const token = generateToken(user, null, { needsRoleSelection: true });
      logAuditEvent(req, {
        userId: user._id,
        email: user.email,
        role: 'dual',
        action: 'AUTH_DUAL_ROLE_LOGIN',
        status: 'success',
      });
      return res.json({
        success: true,
        message: `Welcome back, ${user.name}! Please select a portal to continue.`,
        token,
        requiresRoleSelection: true,
        redirectTo: '/#/select-role',
        roles: effectiveRoles,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: null,
          activeRole: null,
          roles: effectiveRoles,
          requiresRoleSelection: true,
          phone: user.phone,
          farmName: user.farmName,
          farmLocation: user.farmLocation,
          farmSizeAcres: user.farmSizeAcres,
          farmerId: user.farmerId,
          dailyWageRate: user.dailyWageRate,
          specialization: user.specialization,
        },
      });
    }

    const actualRole = effectiveRoles[0];
    if (!actualRole) {
      return res.status(403).json({
        success: false,
        message: 'Access Denied: Account has no valid assigned role.',
      });
    }

    // Strict portal role validation: reject Farmer-only accounts on Worker Login & Worker-only on Farmer Login
    if ((portalRole === 'worker' || portalRole === 'farmer') && actualRole !== portalRole) {
      logAuditEvent(req, {
        userId: user._id,
        email: user.email,
        role: actualRole,
        action: 'AUTH_PORTAL_DENIED',
        status: 'denied',
        details: { attemptedPortal: portalRole, actualRole },
      });
      return res.status(403).json({
        success: false,
        code: 'ROLE_ACCESS_DENIED',
        actualRole,
        message:
          portalRole === 'worker'
            ? 'Access Denied: This account is a Farmer-only account. Please switch to Farmer Portal to log in.'
            : 'Access Denied: This account is a Worker-only account. Please switch to Worker Portal to log in.',
      });
    }

    await AuthRateLimit.deleteOne({ key: failKey });
    const token = generateToken(user, actualRole);
    logAuditEvent(req, {
      userId: user._id,
      email: user.email,
      role: actualRole,
      action: 'AUTH_LOGIN_SUCCESS',
      status: 'success',
    });

    return res.json({
      success: true,
      message: `Welcome back, ${user.name}!`,
      token,
      redirectTo: getDashboardRouteForRole(actualRole),
      roles: effectiveRoles,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: actualRole,
        activeRole: actualRole,
        roles: effectiveRoles,
        phone: user.phone,
        farmName: user.farmName,
        farmLocation: user.farmLocation,
        farmSizeAcres: user.farmSizeAcres,
        farmerId: user.farmerId,
        dailyWageRate: user.dailyWageRate,
        specialization: user.specialization,
        avatar: user.avatar || '',
        avatarPosition: user.avatarPosition || 'center',
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during login',
    });
  }
};

// @route   POST /api/auth/farmer/login
// @desc    Authenticate strictly for Farmer Portal (rejects Worker-only accounts)
// @access  Public
router.post('/farmer/login', (req, res) => handlePortalLogin(req, res, 'farmer'));

// @route   POST /api/auth/worker/login
// @desc    Authenticate strictly for Worker Portal (rejects Farmer-only accounts)
// @access  Public
router.post('/worker/login', (req, res) => handlePortalLogin(req, res, 'worker'));

// @route   POST /api/auth/login
// @desc    Authenticate Farmer or Worker (enforces expectedRole if supplied)
// @access  Public
router.post('/login', (req, res) => {
  const portalRole =
    req.body.expectedRole === 'farmer' || req.body.expectedRole === 'worker'
      ? req.body.expectedRole
      : null;
  return handlePortalLogin(req, res, portalRole);
});

// @route   POST /api/auth/select-role & /api/auth/switch-role
// @desc    Select or switch active dashboard role for an authenticated Dual-Role account without re-login
// @access  Private
const handleRoleSwitch = async (req, res) => {
  try {
    const chosenRole = req.body.role;
    if (chosenRole !== 'farmer' && chosenRole !== 'worker') {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid role (farmer or worker).',
      });
    }

    const effectiveRoles =
      typeof req.user.getEffectiveRoles === 'function'
        ? req.user.getEffectiveRoles()
        : (req.user.role ? [req.user.role] : []);

    if (!effectiveRoles.includes(chosenRole)) {
      return res.status(403).json({
        success: false,
        code: 'ROLE_ACCESS_DENIED',
        message: `Access Denied: Your account does not have ${chosenRole} privileges.`,
      });
    }

    const scopedToken = generateToken(req.user, chosenRole);

    return res.json({
      success: true,
      message: `Switched to ${chosenRole === 'worker' ? 'Worker' : 'Farmer'} Dashboard.`,
      token: scopedToken,
      role: chosenRole,
      redirectTo: getDashboardRouteForRole(chosenRole),
      roles: effectiveRoles,
      user: {
        id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: chosenRole,
        activeRole: chosenRole,
        roles: effectiveRoles,
        phone: req.user.phone,
        farmName: req.user.farmName,
        farmLocation: req.user.farmLocation,
        farmSizeAcres: req.user.farmSizeAcres,
        farmerId: req.user.farmerId,
        dailyWageRate: req.user.dailyWageRate,
        specialization: req.user.specialization,
        avatar: req.user.avatar || '',
        avatarPosition: req.user.avatarPosition || 'center',
      },
    });
  } catch (error) {
    console.error('Select role error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error while selecting role',
    });
  }
};

router.post('/select-role', protect, handleRoleSwitch);
router.post('/switch-role', protect, handleRoleSwitch);

// @route   POST /api/auth/logout
// @desc    Revoke current user's active JWT tokens by incrementing tokenVersion
// @access  Private
router.post('/logout', protect, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { $inc: { tokenVersion: 1 } });
    logAuditEvent(req, {
      userId: req.user._id,
      email: req.user.email,
      role: req.activeRole || req.user.role,
      action: 'AUTH_LOGOUT',
      status: 'success',
    });
    return res.json({
      success: true,
      message: 'Session revoked and logged out successfully.',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during logout',
    });
  }
});

// @route   GET /api/auth/me
// @desc    Get current authenticated user info with authoritative DB/JWT role
// @access  Private
router.get('/me', protect, async (req, res) => {
  try {
    const effectiveRoles =
      Array.isArray(req.userRoles) && req.userRoles.length > 0
        ? req.userRoles
        : (typeof req.user.getEffectiveRoles === 'function' ? req.user.getEffectiveRoles() : [req.user.role]);

    let populatedUser = req.user.toObject ? req.user.toObject() : req.user;
    populatedUser.roles = effectiveRoles;

    if (req.needsRoleSelection || (effectiveRoles.length > 1 && !req.activeRole)) {
      populatedUser.role = null;
      populatedUser.activeRole = null;
      populatedUser.requiresRoleSelection = true;
      return res.json({
        success: true,
        requiresRoleSelection: true,
        role: null,
        roles: effectiveRoles,
        redirectTo: '/#/select-role',
        user: populatedUser,
      });
    }

    const activeRole = req.activeRole || effectiveRoles[0] || null;
    if (!activeRole) {
      return res.status(403).json({
        success: false,
        message: 'Access Denied: Account has no valid role.',
      });
    }

    populatedUser.role = activeRole;
    populatedUser.activeRole = activeRole;

    if (activeRole === 'worker') {
      const connections = await WorkerConnection.find({
        worker: req.user._id,
        status: 'approved',
        isArchived: { $ne: true },
      })
        .populate('farmer', 'name farmName farmLocation phone')
        .lean();

      populatedUser.connectedFarmsCount = connections.length;
      populatedUser.connectedFarms = connections.map((c) => ({
        farmerId: c.farmer?._id,
        farmerName: c.farmer?.name,
        farmName: c.farmer?.farmName || 'Farm Ledger',
        farmLocation: c.farmer?.farmLocation,
        dailyWageRate: c.dailyWageRate,
        specialization: c.specialization,
      }));
    }

    res.json({
      success: true,
      role: activeRole,
      roles: effectiveRoles,
      redirectTo: getDashboardRouteForRole(activeRole),
      user: populatedUser,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Server error fetching user profile',
    });
  }
});

// @route   PUT /api/auth/profile
// @desc    Update profile details
// @access  Private
router.put('/profile', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const { name, phone, farmName, farmLocation, farmSizeAcres } = req.body;
    if (name) user.name = name.trim();
    if (phone !== undefined) user.phone = phone.trim();

    if (user.role === 'farmer') {
      if (farmName) user.farmName = farmName.trim();
      if (farmLocation !== undefined) user.farmLocation = farmLocation.trim();
      if (farmSizeAcres !== undefined) user.farmSizeAcres = Number(farmSizeAcres);
    }

    await user.save();

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Server error updating profile',
    });
  }
});

// @route   POST /api/auth/resend-welcome-email
// @desc    Retry sending welcome email for an existing user without creating duplicate accounts
// @access  Public
router.post('/resend-welcome-email', async (req, res) => {
  try {
    const { email, lang = 'en' } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Please provide user email' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    if (!isValidEmailFormat(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found with this email' });
    }

    const result = await resendWelcomeEmail(user._id, { lang });
    if (!result.success) {
      const statusCode = (result.code === 'INVALID_EMAIL_FORMAT' || result.code === 'NON_DELIVERABLE_DOMAIN' || result.code === 'UNDELIVERABLE_DOMAIN') ? 400 : 500;
      return res.status(statusCode).json({
        success: false,
        code: result.code || undefined,
        message: result.error || 'Failed to send welcome email',
      });
    }

    return res.json({
      success: true,
      message: 'Welcome email resent successfully!',
      messageId: result.messageId,
    });
  } catch (error) {
    console.error('Resend welcome email error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error resending welcome email',
    });
  }
});

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const OTP_MAX_REQUESTS_PER_WINDOW = 5;
const OTP_MAX_VERIFY_ATTEMPTS = 5;
const RESET_TOKEN_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes after OTP verification

const checkIpRateLimit = async (key, maxRequests, windowMs) => {
  const now = Date.now();
  const existing = await AuthRateLimit.findOne({ key });
  if (!existing || now - existing.windowStart.getTime() >= windowMs) {
    await AuthRateLimit.findOneAndUpdate(
      { key },
      {
        key,
        count: 1,
        windowStart: new Date(now),
        expiresAt: new Date(now + windowMs),
      },
      { upsert: true, returnDocument: 'after' }
    );
    return { allowed: true };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.windowStart.getTime() + windowMs - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds };
  }

  await AuthRateLimit.updateOne({ _id: existing._id }, { $inc: { count: 1 } });
  return { allowed: true };
};

// @route   POST /api/auth/forgot-password/send-otp (and alias /api/auth/forgot-password)
// @desc    Send a 6-digit password reset OTP (5-min expiry) to a registered Farmer or Worker email
// @access  Public
const handleSendResetOtp = async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const ipLimit = await checkIpRateLimit(`forgot:send:${clientIp}`, 20, OTP_WINDOW_MS);
    if (!ipLimit.allowed) {
      return res.status(429).json({
        success: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: `Too many requests from this network. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
    }

    const rawEmail = (req.body.email || '').toString().trim().toLowerCase();
    const lang = req.body.lang === 'mr' ? 'mr' : 'en';

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid registered email address.',
      });
    }

    const user = await User.findOne({ email: rawEmail });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No registered account found with this email address.',
      });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Contact your farm administrator.',
      });
    }

    const now = Date.now();
    const existingOtp = await PasswordResetOtp.findOne({ email: rawEmail });

    if (existingOtp) {
      if (existingOtp.lastSentAt && now - existingOtp.lastSentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
        const waitSec = Math.max(
          1,
          Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingOtp.lastSentAt.getTime())) / 1000)
        );
        return res.status(429).json({
          success: false,
          retryAfterSeconds: waitSec,
          message: `Please wait ${waitSec} seconds before requesting another OTP.`,
        });
      }

      if (
        existingOtp.windowStartedAt &&
        now - existingOtp.windowStartedAt.getTime() < OTP_WINDOW_MS &&
        existingOtp.requestCount >= OTP_MAX_REQUESTS_PER_WINDOW
      ) {
        const waitMin = Math.max(
          1,
          Math.ceil((OTP_WINDOW_MS - (now - existingOtp.windowStartedAt.getTime())) / 60000)
        );
        return res.status(429).json({
          success: false,
          retryAfterSeconds: waitMin * 60,
          message: `Maximum OTP requests reached. Please try again after ${waitMin} minute(s).`,
        });
      }
    }

    // Generate cryptographically secure 6-digit OTP (100000 - 999999)
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = await bcrypt.hash(otp, 10);

    // Dispatch real email via configured SMTP before committing cooldown/record
    const emailResult = await sendPasswordResetOtpEmail(user, otp, {
      lang,
      expiresMinutes: 5,
    });

    if (!emailResult.success) {
      return res.status(500).json({
        success: false,
        message: emailResult.error || 'Failed to dispatch OTP email. Please try again.',
      });
    }

    const withinWindow =
      existingOtp &&
      existingOtp.windowStartedAt &&
      now - existingOtp.windowStartedAt.getTime() < OTP_WINDOW_MS;

    await PasswordResetOtp.findOneAndUpdate(
      { email: rawEmail },
      {
        email: rawEmail,
        userId: user._id,
        role: user.role,
        otpHash,
        expiresAt: new Date(now + OTP_EXPIRY_MS),
        attempts: 0,
        verified: false,
        verifiedAt: null,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        used: false,
        usedAt: null,
        lastSentAt: new Date(now),
        windowStartedAt: withinWindow ? existingOtp.windowStartedAt : new Date(now),
        requestCount: withinWindow ? existingOtp.requestCount + 1 : 1,
        lastRequestIp: clientIp,
      },
      { upsert: true, returnDocument: 'after' }
    );

    return res.json({
      success: true,
      message: 'A 6-digit verification OTP has been sent to your registered email address.',
      role: user.role,
      expiresInSeconds: 300,
      resendCooldownSeconds: 60,
    });
  } catch (error) {
    console.error('Forgot password send-otp error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error while sending password reset OTP',
    });
  }
};

router.post('/forgot-password', handleSendResetOtp);
router.post('/forgot-password/send-otp', handleSendResetOtp);

// @route   POST /api/auth/forgot-password/verify-otp
// @desc    Verify 6-digit OTP securely and issue a short-lived one-time reset token
// @access  Public
router.post('/forgot-password/verify-otp', async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const ipLimit = await checkIpRateLimit(`forgot:verify:${clientIp}`, 25, OTP_WINDOW_MS);
    if (!ipLimit.allowed) {
      return res.status(429).json({
        success: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: `Too many verification attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.`,
      });
    }

    const rawEmail = (req.body.email || '').toString().trim().toLowerCase();
    const rawOtp = (req.body.otp || '').toString().trim();

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Valid email address is required.',
      });
    }

    if (!/^\d{6}$/.test(rawOtp)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid 6-digit numeric OTP.',
      });
    }

    const record = await PasswordResetOtp.findOne({ email: rawEmail });
    if (!record || record.used || !record.otpHash) {
      return res.status(400).json({
        success: false,
        message: 'No active OTP found for this email. Please request a new OTP.',
      });
    }

    if (!record.expiresAt || record.expiresAt.getTime() <= Date.now()) {
      return res.status(400).json({
        success: false,
        expired: true,
        message: 'OTP has expired after 5 minutes. Please request a new OTP.',
      });
    }

    if (record.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
      record.otpHash = null;
      await record.save();
      return res.status(429).json({
        success: false,
        message: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
      });
    }

    const isOtpValid = await bcrypt.compare(rawOtp, record.otpHash);
    if (!isOtpValid) {
      record.attempts += 1;
      if (record.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
        record.otpHash = null;
      }
      await record.save();

      const remaining = Math.max(0, OTP_MAX_VERIFY_ATTEMPTS - record.attempts);
      return res.status(remaining === 0 ? 429 : 400).json({
        success: false,
        attemptsRemaining: remaining,
        message:
          remaining > 0
            ? `Invalid OTP. ${remaining} attempt(s) remaining.`
            : 'Too many invalid OTP attempts. Please request a new OTP.',
      });
    }

    // OTP verified -> consume OTP and issue cryptographic one-time resetToken
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');

    record.verified = true;
    record.verifiedAt = new Date();
    record.otpHash = null; // Prevent OTP replay
    record.resetTokenHash = resetTokenHash;
    record.resetTokenExpiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_MS);
    await record.save();

    return res.json({
      success: true,
      message: 'OTP verified successfully. Please create your new password.',
      resetToken,
      role: record.role,
    });
  } catch (error) {
    console.error('Forgot password verify-otp error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error while verifying OTP',
    });
  }
});

// @route   POST /api/auth/forgot-password/reset-password
// @desc    Reset user password after OTP verification using existing bcryptjs hashing
// @access  Public
router.post('/forgot-password/reset-password', async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const ipLimit = await checkIpRateLimit(`forgot:reset:${clientIp}`, 20, OTP_WINDOW_MS);
    if (!ipLimit.allowed) {
      return res.status(429).json({
        success: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: `Too many reset requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
    }

    const rawEmail = (req.body.email || '').toString().trim().toLowerCase();
    const resetToken = (req.body.resetToken || '').toString().trim();
    const newPassword = req.body.newPassword;
    const confirmPassword = req.body.confirmPassword;

    if (!rawEmail || !resetToken) {
      return res.status(400).json({
        success: false,
        message: 'Verification session missing or invalid. Please restart Forgot Password.',
      });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long.',
      });
    }

    if (newPassword.length > 128) {
      return res.status(400).json({
        success: false,
        message: 'Password cannot exceed 128 characters.',
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match. Please verify your new password.',
      });
    }

    const record = await PasswordResetOtp.findOne({ email: rawEmail });
    if (
      !record ||
      !record.verified ||
      record.used ||
      !record.resetTokenHash ||
      !record.resetTokenExpiresAt ||
      record.resetTokenExpiresAt.getTime() <= Date.now()
    ) {
      return res.status(400).json({
        success: false,
        message: 'OTP verification has expired or already been used. Please request a new OTP.',
      });
    }

    const incomingHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const a = Buffer.from(incomingHash, 'hex');
    const b = Buffer.from(record.resetTokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid password reset verification token.',
      });
    }

    const user = await User.findById(record.userId).select('+password');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.',
      });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Contact your farm administrator.',
      });
    }

    // Assign new password & revoke any active JWT sessions via tokenVersion increment
    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    user.markModified('password');
    await user.save();

    // Mark reset record used so neither OTP nor resetToken can be reused
    record.used = true;
    record.usedAt = new Date();
    record.verified = false;
    record.otpHash = null;
    record.resetTokenHash = null;
    record.resetTokenExpiresAt = null;
    await record.save();

    return res.json({
      success: true,
      role: user.role,
      message: 'Password updated successfully! Please sign in with your new password.',
    });
  } catch (error) {
    console.error('Forgot password reset error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error while updating password',
    });
  }
});

// @route   GET /api/auth/email/status
// @desc    Diagnostic endpoint to check SMTP configuration and transporter status without exposing secrets
// @access  Public
router.get('/email/status', async (req, res) => {
  try {
    const status = getSmtpStatus();
    const verification = await verifyTransporter();
    res.json({
      success: true,
      status,
      verification,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

module.exports = router;
