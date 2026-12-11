const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const CorrectionRequest = require('../models/CorrectionRequest');
const WorkerConnection = require('../models/WorkerConnection');
const { syncLegacyConnections } = require('../utils/connectionHelper');
const { protect } = require('../middleware/auth');
const { requireWorker } = require('../middleware/roles');

// Apply protection & Worker role check to all routes in this router
router.use(protect, requireWorker);

const isValidObjectId = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(id));

const sendWorkerRouteError = (res, error, fallbackMsg) => {
  if (error && (error.name === 'ValidationError' || error.name === 'CastError')) {
    return res.status(400).json({
      success: false,
      message: error.name === 'CastError' ? `Invalid identifier: ${error.value}` : error.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: (error && error.message) || fallbackMsg,
  });
};

/**
 * Format approved connection for client consumption
 */
const formatApprovedFarmer = (c) => ({
  farmerId: c.farmer._id,
  farmerName: c.farmer.name,
  farmName: c.farmer.farmName || 'Farm Ledger',
  farmLocation: c.farmer.farmLocation || 'Farm Location',
  farmerPhone: c.farmer.phone || '',
  farmerEmail: c.farmer.email || '',
  dailyWageRate: c.dailyWageRate !== undefined ? c.dailyWageRate : 500,
  specialization: c.specialization || 'General Labor',
  connectedSince: c.createdAt,
  connectionId: c._id,
  farmer: c.farmer,
});

/**
 * Resolves the target farmer for the current request and strictly verifies
 * that the worker has an approved and active connection with that farmer.
 */
const resolveWorkerFarmer = async (req) => {
  const workerId = req.user._id;
  await syncLegacyConnections();

  // 1. Fetch all approved and unarchived connections for this worker
  const approvedConnections = await WorkerConnection.find({
    worker: workerId,
    status: 'approved',
    isArchived: { $ne: true },
  })
    .populate('farmer', 'name farmName farmLocation phone email status')
    .sort({ createdAt: 1 })
    .lean();

  // Filter out any where farmer is null or deactivated
  const validConnections = approvedConnections.filter(
    (c) => c.farmer && c.farmer.status !== 'inactive'
  );

  // If worker has no connections yet, check legacy fallback
  if (validConnections.length === 0 && req.user.farmerId) {
    const legacyFarmer = await User.findOne({
      _id: req.user.farmerId,
      $or: [{ role: 'farmer' }, { roles: 'farmer' }],
      status: { $ne: 'inactive' },
    }).lean();

    if (legacyFarmer) {
      const newConn = await WorkerConnection.findOneAndUpdate(
        { farmer: legacyFarmer._id, worker: workerId },
        {
          $setOnInsert: {
            farmer: legacyFarmer._id,
            worker: workerId,
            status: 'approved',
            dailyWageRate: req.user.dailyWageRate || 500,
            specialization: req.user.specialization || 'General Labor',
            initiatedBy: 'farmer',
          },
        },
        { upsert: true, new: true }
      ).populate('farmer', 'name farmName farmLocation phone email status').lean();

      validConnections.push(newConn);
    }
  }

  // Requested farmerId from query param or header
  const requestedFarmerId = req.query.farmerId || req.headers['x-farmer-id'] || req.body?.farmerId;

  // If specific farmer requested:
  if (requestedFarmerId) {
    const matched = validConnections.find(
      (c) => c.farmer && c.farmer._id && c.farmer._id.toString() === requestedFarmerId.toString()
    );

    if (!matched) {
      return {
        targetFarmerId: null,
        activeConnection: null,
        approvedFarmers: validConnections.map(formatApprovedFarmer),
        errorResponse: {
          status: 403,
          message: 'Access denied: You do not have an approved connection with this farm.',
        },
      };
    }

    return {
      targetFarmerId: matched.farmer._id,
      activeConnection: matched,
      approvedFarmers: validConnections.map(formatApprovedFarmer),
      errorResponse: null,
    };
  }

  // If worker is not connected to ANY approved farmer:
  if (validConnections.length === 0) {
    return {
      targetFarmerId: null,
      activeConnection: null,
      approvedFarmers: [],
      errorResponse: null,
    };
  }

  // If no specific farmer requested, default to the first approved farmer
  const defaultConn = validConnections[0];
  return {
    targetFarmerId: defaultConn.farmer._id,
    activeConnection: defaultConn,
    approvedFarmers: validConnections.map(formatApprovedFarmer),
    errorResponse: null,
  };
};

// ==========================================
// 1. WORKER FARMER CONNECTIONS & LIST
// ==========================================

// GET /api/worker/farmers - List all approved farmers for the worker, pending requests, and available farms
router.get('/farmers', async (req, res) => {
  try {
    const workerId = req.user._id;
    await syncLegacyConnections();

    const [approvedConnections, pendingRequests] = await Promise.all([
      WorkerConnection.find({
        worker: workerId,
        status: 'approved',
        isArchived: { $ne: true },
      })
        .populate('farmer', 'name farmName farmLocation phone email status')
        .sort({ createdAt: -1 })
        .lean(),
      WorkerConnection.find({
        worker: workerId,
        status: 'pending',
      })
        .populate('farmer', 'name farmName farmLocation phone email')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const approvedFarmers = approvedConnections
      .filter((c) => c.farmer && c.farmer.status !== 'inactive')
      .map(formatApprovedFarmer);

    // List all registered active farms in the system not yet approved for this worker
    const approvedFarmerIds = approvedFarmers.map((f) => f.farmerId.toString());
    const availableFarms = await User.find({
      $or: [{ role: 'farmer' }, { roles: 'farmer' }],
      status: 'active',
      _id: { $nin: [...approvedFarmerIds, workerId] },
    })
      .select('name farmName farmLocation phone email')
      .sort({ farmName: 1 })
      .lean();

    const requestedFarmerId = req.query.farmerId || req.headers['x-farmer-id'];
    let activeFarmerId = null;
    if (requestedFarmerId && approvedFarmerIds.includes(requestedFarmerId.toString())) {
      activeFarmerId = requestedFarmerId;
    } else if (approvedFarmers.length > 0) {
      activeFarmerId = approvedFarmers[0].farmerId;
    }

    const pendingFarmsFormatted = pendingRequests.map((p) => ({
      connectionId: p._id,
      farmerId: p.farmer?._id,
      farmerName: p.farmer?.name,
      farmName: p.farmer?.farmName || 'Farm Ledger',
      farmLocation: p.farmer?.farmLocation,
      status: p.status,
      initiatedBy: p.initiatedBy,
      requestedAt: p.createdAt,
      farmer: p.farmer,
    }));

    res.json({
      success: true,
      count: approvedFarmers.length,
      activeFarmerId,
      approvedFarmers,
      approvedFarms: approvedFarmers,
      connections: approvedFarmers,
      pendingRequests: pendingFarmsFormatted,
      pendingFarms: pendingFarmsFormatted,
      availableFarms,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching connected farmers',
    });
  }
});

// POST /api/worker/farmers/request - Worker requests connection to a registered farm
router.post('/farmers/request', async (req, res) => {
  try {
    const workerId = req.user._id;
    const { farmerId, notes } = req.body;

    if (!farmerId || !mongoose.Types.ObjectId.isValid(farmerId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid farmer ID is required',
      });
    }

    const farmer = await User.findOne({
      _id: farmerId,
      $or: [{ role: 'farmer' }, { roles: 'farmer' }],
      status: 'active',
    });
    if (!farmer) {
      return res.status(404).json({
        success: false,
        message: 'Farm owner not found or is currently inactive',
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: farmer._id,
      worker: workerId,
    });

    if (connection) {
      if (connection.status === 'approved' && !connection.isArchived) {
        return res.status(400).json({
          success: false,
          message: `You already have an approved active connection with "${farmer.farmName}".`,
        });
      }
      if (connection.status === 'pending') {
        return res.status(400).json({
          success: false,
          message: `A connection request to "${farmer.farmName}" is already pending approval from the farmer.`,
        });
      }

      // Re-request if previously rejected or revoked
      connection.status = 'pending';
      connection.isArchived = false;
      connection.initiatedBy = 'worker';
      if (notes) connection.notes = notes.trim();
      await connection.save();
    } else {
      connection = await WorkerConnection.create({
        farmer: farmer._id,
        worker: workerId,
        status: 'pending',
        initiatedBy: 'worker',
        dailyWageRate: req.user.dailyWageRate || 500,
        specialization: req.user.specialization || 'General Labor',
        notes: notes ? notes.trim() : '',
      });
    }

    res.status(201).json({
      success: true,
      message: `Connection request sent to "${farmer.farmName}" (${farmer.name}). The farm owner will review and approve your request.`,
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error requesting farm connection',
    });
  }
});

// GET /api/worker/invitations - List all pending invitations sent by farmers to this worker
router.get('/invitations', async (req, res) => {
  try {
    const workerId = req.user._id;
    const invitations = await WorkerConnection.find({
      worker: workerId,
      status: 'pending',
      initiatedBy: 'farmer',
      isArchived: { $ne: true },
    })
      .populate('farmer', 'name farmName farmLocation phone email status')
      .sort({ createdAt: -1 })
      .lean();

    const validInvitations = invitations.filter((inv) => inv.farmer && inv.farmer.status !== 'inactive');

    res.json({
      success: true,
      count: validInvitations.length,
      invitations: validInvitations.map((inv) => ({
        connectionId: inv._id,
        farmerId: inv.farmer._id,
        farmerName: inv.farmer.name,
        farmName: inv.farmer.farmName || 'Farm Ledger',
        farmLocation: inv.farmer.farmLocation || 'Farm Location',
        farmerPhone: inv.farmer.phone || '',
        farmerEmail: inv.farmer.email || '',
        dailyWageRate: inv.dailyWageRate || 500,
        specialization: inv.specialization || 'General Labor',
        notes: inv.notes || '',
        invitedAt: inv.createdAt,
      })),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching invitations',
    });
  }
});

// POST /api/worker/invitations/:id/accept - Worker accepts farmer invitation
router.post('/invitations/:id/accept', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: `Invalid invitation ID: ${req.params.id}`,
      });
    }

    const workerId = req.user._id;
    const connection = await WorkerConnection.findOne({
      _id: req.params.id,
      worker: workerId,
      status: 'pending',
    }).populate('farmer', 'name farmName');

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Pending invitation not found or already accepted/rejected',
      });
    }

    connection.status = 'approved';
    connection.isArchived = false;
    await connection.save();

    res.json({
      success: true,
      message: `Invitation accepted! You are now connected to "${connection.farmer?.farmName || 'Farm'}".`,
      connection,
    });
  } catch (error) {
    return sendWorkerRouteError(res, error, 'Error accepting invitation');
  }
});

// POST /api/worker/invitations/:id/reject - Worker rejects farmer invitation
router.post('/invitations/:id/reject', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: `Invalid invitation ID: ${req.params.id}`,
      });
    }

    const workerId = req.user._id;
    const connection = await WorkerConnection.findOne({
      _id: req.params.id,
      worker: workerId,
      status: 'pending',
    }).populate('farmer', 'name farmName');

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Pending invitation not found or already processed',
      });
    }

    connection.status = 'rejected';
    await connection.save();

    res.json({
      success: true,
      message: `Invitation from "${connection.farmer?.farmName || 'Farm'}" was rejected.`,
      connection,
    });
  } catch (error) {
    return sendWorkerRouteError(res, error, 'Error rejecting invitation');
  }
});

// ==========================================
// 2. WORKER DASHBOARD SUMMARY (Strictly Isolated by Farmer)
// ==========================================
router.get('/dashboard-summary', async (req, res) => {
  try {
    const workerId = req.user._id;
    const { targetFarmerId, activeConnection, approvedFarmers, errorResponse } =
      await resolveWorkerFarmer(req);

    if (errorResponse) {
      return res.status(errorResponse.status).json({
        success: false,
        message: errorResponse.message,
      });
    }

    // If worker has no approved connections:
    if (!targetFarmerId || !activeConnection) {
      return res.json({
        success: true,
        worker: {
          id: req.user._id,
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone,
          specialization: req.user.specialization || 'Farm Worker',
          dailyWageRate: req.user.dailyWageRate || 500,
        },
        farmInfo: null,
        approvedFarmers: [],
        activeFarmerId: null,
        metrics: {
          totalEarned: 0,
          totalReceived: 0,
          pendingWages: 0,
          totalWorkdays: 0,
          presentDays: 0,
          halfDays: 0,
          overtimeDays: 0,
          absentDays: 0,
          totalHours: 0,
          paymentCount: 0,
          lastPaymentDate: null,
        },
        recentAttendance: [],
        recentPayments: [],
        monthlyTrends: [],
        message: 'No farm connections yet. Connect with a registered farm owner using your email.',
      });
    }

    // Get Farmer/Farm info for THIS active selected farmer
    const farmer = activeConnection.farmer;
    const farmInfo = {
      farmerId: farmer._id,
      farmerName: farmer.name,
      farmName: farmer.farmName || 'Farm Ledger',
      farmLocation: farmer.farmLocation || 'Farm Location',
      farmerPhone: farmer.phone || '',
      farmerEmail: farmer.email || '',
    };

    // 1. Worker's Attendance & Earnings Calculation strictly for THIS farmer!
    const attendanceAgg = await Attendance.aggregate([
      { $match: { worker: workerId, farmer: targetFarmerId } },
      {
        $group: {
          _id: null,
          totalEarned: { $sum: '$dailyWage' },
          totalWorkdays: {
            $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] },
          },
          presentDays: {
            $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] },
          },
          halfDays: {
            $sum: { $cond: [{ $eq: ['$status', 'half_day'] }, 1, 0] },
          },
          overtimeDays: {
            $sum: { $cond: [{ $eq: ['$status', 'overtime'] }, 1, 0] },
          },
          absentDays: {
            $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] },
          },
          totalHours: { $sum: '$hoursWorked' },
        },
      },
    ]);

    const totalEarned = attendanceAgg[0]?.totalEarned || 0;
    const totalWorkdays = attendanceAgg[0]?.totalWorkdays || 0;
    const presentDays = attendanceAgg[0]?.presentDays || 0;
    const halfDays = attendanceAgg[0]?.halfDays || 0;
    const overtimeDays = attendanceAgg[0]?.overtimeDays || 0;
    const absentDays = attendanceAgg[0]?.absentDays || 0;
    const totalHours = attendanceAgg[0]?.totalHours || 0;

    // 2. Worker's Payment Receipts Calculation strictly for THIS farmer!
    const paymentsAgg = await Payment.aggregate([
      { $match: { worker: workerId, farmer: targetFarmerId } },
      {
        $group: {
          _id: null,
          totalReceived: { $sum: '$amount' },
          paymentCount: { $sum: 1 },
          lastPaymentDate: { $max: '$date' },
        },
      },
    ]);

    const totalReceived = paymentsAgg[0]?.totalReceived || 0;
    const paymentCount = paymentsAgg[0]?.paymentCount || 0;
    const lastPaymentDate = paymentsAgg[0]?.lastPaymentDate || null;

    // 3. Outstanding / Pending Balance with THIS farmer
    const pendingWages = Math.max(0, totalEarned - totalReceived);

    // 4. Recent Attendance records for THIS farmer (Last 7)
    const recentAttendance = await Attendance.find({ worker: workerId, farmer: targetFarmerId })
      .sort({ date: -1 })
      .limit(7)
      .lean();

    // 5. Recent Payments received from THIS farmer (Last 5)
    const recentPayments = await Payment.find({ worker: workerId, farmer: targetFarmerId })
      .sort({ date: -1 })
      .limit(5)
      .lean();

    // 6. Monthly earnings trend for this worker with THIS farmer (Past 6 months)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const monthlyEarnings = await Attendance.aggregate([
      { $match: { worker: workerId, farmer: targetFarmerId, date: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$date' } },
          earned: { $sum: '$dailyWage' },
          days: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } },
        },
      },
    ]);

    const monthlyPayments = await Payment.aggregate([
      { $match: { worker: workerId, farmer: targetFarmerId, date: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$date' } },
          paid: { $sum: '$amount' },
        },
      },
    ]);

    const monthsMap = {};
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const key = d.toISOString().slice(0, 7);
      const label = d.toLocaleString('default', { month: 'short', year: '2-digit' });
      monthsMap[key] = { key, label, earned: 0, received: 0, days: 0 };
    }

    monthlyEarnings.forEach((item) => {
      if (monthsMap[item._id]) {
        monthsMap[item._id].earned = item.earned;
        monthsMap[item._id].days = item.days;
      }
    });

    monthlyPayments.forEach((item) => {
      if (monthsMap[item._id]) {
        monthsMap[item._id].received = item.paid;
      }
    });

    res.json({
      success: true,
      worker: {
        id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        phone: req.user.phone,
        specialization: activeConnection.specialization || req.user.specialization || 'Farm Worker',
        dailyWageRate: activeConnection.dailyWageRate !== undefined ? activeConnection.dailyWageRate : (req.user.dailyWageRate || 500),
      },
      farmInfo,
      activeFarmerId: targetFarmerId,
      approvedFarmers,
      metrics: {
        totalEarned,
        totalReceived,
        pendingWages,
        totalWorkdays,
        presentDays,
        halfDays,
        overtimeDays,
        absentDays,
        totalHours,
        paymentCount,
        lastPaymentDate,
      },
      recentAttendance,
      recentPayments,
      monthlyTrends: Object.values(monthsMap),
    });
  } catch (error) {
    console.error('Worker dashboard summary error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching worker dashboard summary',
    });
  }
});

// ==========================================
// 3. WORKER ATTENDANCE HISTORY (Strictly Isolated by Farmer)
// ==========================================
router.get('/attendance', async (req, res) => {
  try {
    const { startDate, endDate, status } = req.query;
    const { targetFarmerId, errorResponse } = await resolveWorkerFarmer(req);

    if (errorResponse) {
      return res.status(errorResponse.status).json({
        success: false,
        message: errorResponse.message,
      });
    }

    if (!targetFarmerId) {
      return res.json({
        success: true,
        count: 0,
        daysWorked: 0,
        totalEarned: 0,
        attendance: [],
      });
    }

    // Strictly isolate to current worker AND selected approved farmer
    const query = { worker: req.user._id, farmer: targetFarmerId };

    if (status && ['present', 'half_day', 'absent', 'overtime'].includes(status)) {
      query.status = status;
    }

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.date.$lte = end;
      }
    }

    const attendanceRecords = await Attendance.find(query).sort({ date: -1, createdAt: -1 });

    const totalEarnedInFilter = attendanceRecords.reduce((sum, a) => sum + a.dailyWage, 0);
    const daysWorkedInFilter = attendanceRecords.filter((a) => a.status !== 'absent').length;

    res.json({
      success: true,
      count: attendanceRecords.length,
      daysWorked: daysWorkedInFilter,
      totalEarned: totalEarnedInFilter,
      attendance: attendanceRecords,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching attendance records',
    });
  }
});

// ==========================================
// 4. WORKER PAYMENT RECEIPTS & HISTORY (Strictly Isolated by Farmer)
// ==========================================
router.get('/payments', async (req, res) => {
  try {
    const { startDate, endDate, paymentMode } = req.query;
    const { targetFarmerId, errorResponse } = await resolveWorkerFarmer(req);

    if (errorResponse) {
      return res.status(errorResponse.status).json({
        success: false,
        message: errorResponse.message,
      });
    }

    if (!targetFarmerId) {
      return res.json({
        success: true,
        count: 0,
        totalPaid: 0,
        payments: [],
      });
    }

    // Strictly isolate to current worker AND selected approved farmer
    const query = { worker: req.user._id, farmer: targetFarmerId };

    if (paymentMode) {
      query.paymentMode = paymentMode;
    }

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.date.$lte = end;
      }
    }

    const payments = await Payment.find(query).sort({ date: -1, createdAt: -1 });

    const totalPaidInFilter = payments.reduce((sum, p) => sum + p.amount, 0);

    res.json({
      success: true,
      count: payments.length,
      totalPaid: totalPaidInFilter,
      payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching payment records',
    });
  }
});

// ==========================================
// 5. WORKER CORRECTION REQUESTS (Strictly Isolated by Farmer)
// ==========================================

// GET /api/worker/corrections - List all correction requests submitted by worker for THIS farmer
router.get('/corrections', async (req, res) => {
  try {
    const { status } = req.query;
    const { targetFarmerId, errorResponse } = await resolveWorkerFarmer(req);

    if (errorResponse) {
      return res.status(errorResponse.status).json({
        success: false,
        message: errorResponse.message,
      });
    }

    if (!targetFarmerId) {
      return res.json({
        success: true,
        count: 0,
        corrections: [],
      });
    }

    const query = { worker: req.user._id, farmer: targetFarmerId };
    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      query.status = status;
    }

    const corrections = await CorrectionRequest.find(query)
      .populate('attendanceId', 'date status hoursWorked dailyWage cropField activity')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: corrections.length,
      corrections,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching correction requests',
    });
  }
});

// POST /api/worker/corrections - Submit a new correction request for THIS farmer
router.post('/corrections', async (req, res) => {
  try {
    const { targetFarmerId, errorResponse } = await resolveWorkerFarmer(req);

    if (errorResponse) {
      return res.status(errorResponse.status).json({
        success: false,
        message: errorResponse.message,
      });
    }

    if (!targetFarmerId) {
      return res.status(400).json({
        success: false,
        message: 'You are not assigned to an approved farm owner yet. Cannot submit correction request.',
      });
    }

    const {
      requestType,
      targetDate,
      attendanceId,
      currentStatus,
      requestedStatus,
      currentHours,
      requestedHours,
      currentAmount,
      requestedAmount,
      reason,
    } = req.body;

    if (!requestType || !['attendance', 'salary'].includes(requestType)) {
      return res.status(400).json({
        success: false,
        message: 'Valid request type is required (attendance or salary)',
      });
    }

    if (!targetDate) {
      return res.status(400).json({
        success: false,
        message: 'Target date is required',
      });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a reason explaining the correction request',
      });
    }

    if (requestType === 'attendance' && !requestedStatus) {
      return res.status(400).json({
        success: false,
        message: 'Requested attendance status is required (present, half_day, overtime, absent)',
      });
    }

    if (attendanceId && !isValidObjectId(attendanceId)) {
      return res.status(400).json({
        success: false,
        message: `Invalid attendance ID: ${attendanceId}`,
      });
    }

    const parsedTargetDate = new Date(targetDate);
    if (isNaN(parsedTargetDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid target date format',
      });
    }

    const correction = await CorrectionRequest.create({
      worker: req.user._id,
      farmer: targetFarmerId,
      requestType,
      targetDate: parsedTargetDate,
      attendanceId: attendanceId || null,
      currentStatus: currentStatus || '',
      requestedStatus: requestedStatus || '',
      currentHours: currentHours !== undefined ? Number(currentHours) : 0,
      requestedHours: requestedHours !== undefined ? Number(requestedHours) : 8,
      currentAmount: currentAmount !== undefined ? Number(currentAmount) : 0,
      requestedAmount: requestedAmount !== undefined ? Number(requestedAmount) : 0,
      reason: reason.trim(),
      status: 'pending',
    });

    res.status(201).json({
      success: true,
      message: 'Correction request submitted successfully. Waiting for farm owner review.',
      correction,
    });
  } catch (error) {
    return sendWorkerRouteError(res, error, 'Error submitting correction request');
  }
});

module.exports = router;
