const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const { protect } = require('../middleware/auth');
const {
  sendWelcomeEmail,
  resendWelcomeEmail,
  verifyTransporter,
  getSmtpStatus,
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

// Generate JWT Token
const generateToken = (id) => {
  return jwt.sign(
    { id },
    process.env.JWT_SECRET || 'super_secret_farm_ledger_jwt_key_2026_dev',
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    }
  );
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

      const token = generateToken(user._id);

      return res.json({
        success: true,
        message: `Welcome back, ${user.name}!`,
        token,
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

    const token = generateToken(user._id);

    return res.status(201).json({
      success: true,
      message: `Account created successfully with Google! Welcome to Farm Ledger, ${user.name}.`,
      token,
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
    const farms = await User.find({ role: 'farmer', status: 'active' })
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

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email already exists',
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
        email: email.toLowerCase().trim(),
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
        email: email.toLowerCase().trim(),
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

    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: `${role === 'worker' ? 'Worker' : 'Farmer'} account created successfully!`,
      token,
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

// @route   POST /api/auth/login
// @desc    Authenticate Farmer or Worker & get token
// @access  Public
router.post('/login', async (req, res) => {
  try {
    const { email, password, expectedRole } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password',
      });
    }

    // Find user by email or phone and include password for verification
    const loginIdentifier = email.trim();
    const user = await User.findOne({
      $or: [
        { email: loginIdentifier.toLowerCase() },
        { phone: loginIdentifier }
      ]
    }).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Contact your farm administrator.',
      });
    }

    // If user registered with Google and has no local password
    if (!user.password) {
      return res.status(400).json({
        success: false,
        message: 'This account was registered using Google Sign-In. Please click "Continue with Google" to log in.',
      });
    }

    // Verify password
    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    const token = generateToken(user._id);

    res.json({
      success: true,
      message: `Welcome back, ${user.name}!`,
      token,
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
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error during login',
    });
  }
});

// @route   GET /api/auth/me
// @desc    Get current authenticated user info
// @access  Private
router.get('/me', protect, async (req, res) => {
  try {
    let populatedUser = req.user.toObject ? req.user.toObject() : req.user;
    if (req.user.role === 'worker') {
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

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found with this email' });
    }

    const result = await resendWelcomeEmail(user._id, { lang });
    if (!result.success) {
      return res.status(500).json({
        success: false,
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
