const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const CropExpense = require('../models/CropExpense');
const CropSale = require('../models/CropSale');
const Crop = require('../models/Crop');
const CorrectionRequest = require('../models/CorrectionRequest');
const WorkerConnection = require('../models/WorkerConnection');
const { syncLegacyConnections, isWorkerConnected } = require('../utils/connectionHelper');
const { extractReceiptData } = require('../utils/receiptOcr');
const {
  uploadReceiptToGridFS,
  findReceiptFile,
  openDownloadStream,
  deleteReceiptFile,
  BUCKET_NAME,
} = require('../utils/gridfs');
const { protect } = require('../middleware/auth');
const { requireFarmer } = require('../middleware/roles');

// Backward compatibility: ensure legacy local upload directory exists
const uploadDir = path.join(__dirname, '..', 'uploads', 'receipts');
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  // Gracefully ignored on read-only serverless environments (e.g. Vercel) where MongoDB GridFS is used
}

// Multer memory storage for MongoDB GridFS receipts (validates MIME and 15MB limit)
const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
  fileFilter: (req, file, cb) => {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Please upload a receipt photo (JPG, PNG, WebP) or PDF document.'));
    }
  },
});

// Apply protection & Farmer role check to all routes in this router
router.use(protect, requireFarmer);

// ==========================================
// 1. DASHBOARD SUMMARY & ANALYTICS
// ==========================================
router.get('/dashboard-summary', async (req, res) => {
  try {
    const farmerId = req.user._id;

    // 1. Crop Sales Revenue
    const salesAgg = await CropSale.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$totalRevenue' },
          totalReceived: { $sum: '$amountReceived' },
          count: { $sum: 1 },
        },
      },
    ]);
    const totalRevenue = salesAgg[0]?.totalRevenue || 0;
    const totalRevenueReceived = salesAgg[0]?.totalReceived || 0;

    // 2. Crop Expenses (Inputs, fuel, etc.)
    const expensesAgg = await CropExpense.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]);
    const totalCropExpenses = expensesAgg[0]?.totalAmount || 0;

    // 3. Worker Wages Incurred (Earned via Attendance)
    const attendanceAgg = await Attendance.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: null,
          totalWagesEarned: { $sum: '$dailyWage' },
          totalDaysWorked: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } },
        },
      },
    ]);
    const totalWagesIncurred = attendanceAgg[0]?.totalWagesEarned || 0;

    // 4. Worker Wages Actually Paid
    const paymentsAgg = await Payment.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: null,
          totalPaid: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]);
    const totalWagesPaid = paymentsAgg[0]?.totalPaid || 0;

    // 5. Worker Pending Balance
    const pendingWorkerDues = Math.max(0, totalWagesIncurred - totalWagesPaid);

    // 6. Net Profit/Loss (Total Revenue - (Crop Expenses + Wages Incurred))
    const totalOperationalExpenses = totalCropExpenses + totalWagesIncurred;
    const netProfitLoss = totalRevenue - totalOperationalExpenses;
    const profitMargin = totalRevenue > 0 ? ((netProfitLoss / totalRevenue) * 100).toFixed(1) : 0;

    // 7. Active Worker Count (only unarchived active workers)
    await syncLegacyConnections(farmerId);
    const activeWorkersCount = await WorkerConnection.countDocuments({
      farmer: farmerId,
      status: 'approved',
      isArchived: { $ne: true },
    });

    // 8. Expense Breakdown by Category
    const categoryBreakdown = await CropExpense.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: '$category',
          total: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { total: -1 } },
    ]);

    // Add Wages as an expense category for comprehensive picture
    const fullExpenseCategories = [
      ...categoryBreakdown.map((item) => ({
        category: item._id,
        total: item.total,
        count: item.count,
      })),
      {
        category: 'worker_wages',
        total: totalWagesIncurred,
        count: attendanceAgg[0]?.totalDaysWorked || 0,
      },
    ];

    // 9. Crop Sales Breakdown by Crop Name
    const cropSalesBreakdown = await CropSale.aggregate([
      { $match: { farmer: farmerId } },
      {
        $group: {
          _id: '$cropName',
          totalRevenue: { $sum: '$totalRevenue' },
          totalQuantity: { $sum: '$quantity' },
          unit: { $first: '$unit' },
        },
      },
      { $sort: { totalRevenue: -1 } },
    ]);

    // 10. Monthly Financial Trend (Last 6 Months)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const monthlySales = await CropSale.aggregate([
      { $match: { farmer: farmerId, saleDate: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$saleDate' } },
          revenue: { $sum: '$totalRevenue' },
        },
      },
    ]);

    const monthlyExpenses = await CropExpense.aggregate([
      { $match: { farmer: farmerId, date: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$date' } },
          expense: { $sum: '$amount' },
        },
      },
    ]);

    const monthlyWages = await Attendance.aggregate([
      { $match: { farmer: farmerId, date: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$date' } },
          wages: { $sum: '$dailyWage' },
        },
      },
    ]);

    // Generate month keys
    const monthsMap = {};
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const key = d.toISOString().slice(0, 7); // YYYY-MM
      const label = d.toLocaleString('default', { month: 'short', year: '2-digit' });
      monthsMap[key] = { key, label, revenue: 0, expenses: 0, profit: 0 };
    }

    monthlySales.forEach((item) => {
      if (monthsMap[item._id]) monthsMap[item._id].revenue = item.revenue;
    });

    monthlyExpenses.forEach((item) => {
      if (monthsMap[item._id]) monthsMap[item._id].expenses += item.expense;
    });

    monthlyWages.forEach((item) => {
      if (monthsMap[item._id]) monthsMap[item._id].expenses += item.wages;
    });

    const monthlyTrends = Object.values(monthsMap).map((m) => ({
      ...m,
      profit: m.revenue - m.expenses,
    }));

    // 11. Recent Activity Feed (Latest 6 items across sales, expenses, payments)
    const recentSales = await CropSale.find({ farmer: farmerId })
      .sort({ saleDate: -1 })
      .limit(4)
      .lean();
    const recentExpenses = await CropExpense.find({ farmer: farmerId })
      .sort({ date: -1 })
      .limit(4)
      .lean();
    const recentPayments = await Payment.find({ farmer: farmerId })
      .populate('worker', 'name')
      .sort({ date: -1 })
      .limit(4)
      .lean();

    const recentActivity = [
      ...recentSales.map((s) => ({
        type: 'sale',
        title: `Crop Sale: ${s.cropName}`,
        amount: s.totalRevenue,
        date: s.saleDate,
        details: `${s.quantity} ${s.unit} to ${s.buyerName || 'Buyer'}`,
        isPositive: true,
      })),
      ...recentExpenses.map((e) => ({
        type: 'expense',
        title: `Expense: ${e.category.toUpperCase()}`,
        amount: e.amount,
        date: e.date,
        details: `${e.cropName} - ${e.description || e.vendor || 'Farm input'}`,
        isPositive: false,
      })),
      ...recentPayments.map((p) => ({
        type: 'payment',
        title: `Wage Payout: ${p.worker ? p.worker.name : 'Worker'}`,
        amount: p.amount,
        date: p.date,
        details: `Paid via ${p.paymentMode.toUpperCase()}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}`,
        isPositive: false,
      })),
    ]
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 8);

    // Pending worker attendance/salary correction requests
    const pendingCorrectionsCount = await CorrectionRequest.countDocuments({
      farmer: farmerId,
      status: 'pending',
    });

    res.json({
      success: true,
      summary: {
        totalRevenue,
        totalRevenueReceived,
        totalCropExpenses,
        totalWagesIncurred,
        totalWagesPaid,
        totalOperationalExpenses,
        netProfitLoss,
        profitMargin,
        pendingWorkerDues,
        activeWorkersCount,
        pendingCorrectionsCount,
      },
      charts: {
        monthlyTrends,
        categoryBreakdown: fullExpenseCategories,
        cropSalesBreakdown,
      },
      recentActivity,
    });
  } catch (error) {
    console.error('Farmer dashboard summary error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error generating dashboard summary',
    });
  }
});

// ==========================================
// 2. WORKER MANAGEMENT & ARCHIVE
// ==========================================

// GET /api/farmer/workers - List active/unarchived workers for this farmer with financial balance
router.get('/workers', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { status, search } = req.query;

    await syncLegacyConnections(farmerId);

    const connQuery = {
      farmer: farmerId,
      status: 'approved',
      isArchived: { $ne: true },
    };

    const connections = await WorkerConnection.find(connQuery)
      .populate('worker')
      .sort({ createdAt: -1 })
      .lean();

    // Filter valid worker accounts
    let validConnections = connections.filter((c) => c.worker && c.worker.role === 'worker');

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      validConnections = validConnections.filter(
        (c) =>
          searchRegex.test(c.worker.name) ||
          searchRegex.test(c.worker.phone || '') ||
          searchRegex.test(c.specialization || c.worker.specialization || '') ||
          searchRegex.test(c.worker.email)
      );
    }

    if (status && ['active', 'inactive', 'settled'].includes(status)) {
      validConnections = validConnections.filter(
        (c) => (c.worker.status || 'active') === status
      );
    }

    // Calculate balances for each worker STRICTLY ISOLATED to this farmer!
    const workerStats = await Promise.all(
      validConnections.map(async (conn) => {
        const worker = conn.worker;

        // Total attendance days & earned wages for THIS farmer
        const attendanceData = await Attendance.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          {
            $group: {
              _id: null,
              totalEarned: { $sum: '$dailyWage' },
              totalDaysWorked: {
                $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] },
              },
              overtimeCount: {
                $sum: { $cond: [{ $eq: ['$status', 'overtime'] }, 1, 0] },
              },
            },
          },
        ]);

        // Total payments received from THIS farmer
        const paymentData = await Payment.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          {
            $group: {
              _id: null,
              totalPaid: { $sum: '$amount' },
              lastPaymentDate: { $max: '$date' },
            },
          },
        ]);

        const pendingCorrections = await CorrectionRequest.countDocuments({
          worker: worker._id,
          farmer: farmerId,
          status: 'pending',
        });

        const totalEarned = attendanceData[0]?.totalEarned || 0;
        const totalPaid = paymentData[0]?.totalPaid || 0;
        const pendingWages = totalEarned - totalPaid;

        return {
          ...worker,
          dailyWageRate: conn.dailyWageRate !== undefined ? conn.dailyWageRate : (worker.dailyWageRate || 500),
          specialization: conn.specialization || worker.specialization || 'General Labor',
          connectionId: conn._id,
          connectionStatus: conn.status,
          totalEarned,
          totalPaid,
          pendingWages,
          daysWorked: attendanceData[0]?.totalDaysWorked || 0,
          overtimeDays: attendanceData[0]?.overtimeCount || 0,
          lastPaymentDate: paymentData[0]?.lastPaymentDate || null,
          pendingCorrections,
          isSettled: Math.abs(pendingWages) < 0.01 && pendingCorrections === 0,
        };
      })
    );

    const workforceSummary = workerStats.reduce(
      (acc, w) => {
        acc.totalAttendance += w.daysWorked || 0;
        acc.totalSalaryEarned += w.totalEarned || 0;
        acc.totalAmountPaid += w.totalPaid || 0;
        acc.totalPendingSalary += w.pendingWages || 0;
        return acc;
      },
      {
        totalAttendance: 0,
        totalSalaryEarned: 0,
        totalAmountPaid: 0,
        totalPendingSalary: 0,
      }
    );

    // Farm-wide worker metadata counts
    const [activeCount, inactiveCount, settledCount, archivedCount] = await Promise.all([
      WorkerConnection.countDocuments({ farmer: farmerId, status: 'approved', isArchived: { $ne: true } }),
      WorkerConnection.countDocuments({ farmer: farmerId, status: 'revoked' }),
      WorkerConnection.countDocuments({ farmer: farmerId, isArchived: true, status: 'settled' }),
      WorkerConnection.countDocuments({ farmer: farmerId, isArchived: true }),
    ]);

    res.json({
      success: true,
      count: workerStats.length,
      workforceSummary,
      workers: workerStats,
      meta: {
        totalUnarchived: workerStats.length,
        activeCount,
        inactiveCount,
        settledCount,
        archivedCount,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching workers',
    });
  }
});

// GET /api/farmer/workers/archived - List archived workers with search & lifetime historical totals
router.get('/workers/archived', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { status, search } = req.query;

    await syncLegacyConnections(farmerId);

    const connections = await WorkerConnection.find({
      farmer: farmerId,
      isArchived: true,
    })
      .populate('worker')
      .sort({ archivedAt: -1, updatedAt: -1 })
      .lean();

    let validConnections = connections.filter((c) => c.worker && c.worker.role === 'worker');

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      validConnections = validConnections.filter(
        (c) =>
          searchRegex.test(c.worker.name) ||
          searchRegex.test(c.worker.phone || '') ||
          searchRegex.test(c.specialization || c.worker.specialization || '') ||
          searchRegex.test(c.worker.email)
      );
    }

    if (status && ['active', 'inactive', 'settled'].includes(status)) {
      validConnections = validConnections.filter(
        (c) => (c.worker.status || 'settled') === status
      );
    }

    const workerStats = await Promise.all(
      validConnections.map(async (conn) => {
        const worker = conn.worker;
        const attendanceData = await Attendance.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          {
            $group: {
              _id: null,
              totalEarned: { $sum: '$dailyWage' },
              totalDaysWorked: {
                $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] },
              },
              overtimeCount: {
                $sum: { $cond: [{ $eq: ['$status', 'overtime'] }, 1, 0] },
              },
            },
          },
        ]);

        const paymentData = await Payment.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          {
            $group: {
              _id: null,
              totalPaid: { $sum: '$amount' },
              lastPaymentDate: { $max: '$date' },
            },
          },
        ]);

        const totalEarned = attendanceData[0]?.totalEarned || 0;
        const totalPaid = paymentData[0]?.totalPaid || 0;
        const pendingWages = totalEarned - totalPaid;

        return {
          ...worker,
          isArchived: true,
          archivedAt: conn.archivedAt,
          archiveReason: conn.archiveReason,
          dailyWageRate: conn.dailyWageRate || worker.dailyWageRate || 500,
          specialization: conn.specialization || worker.specialization || 'General Labor',
          totalEarned,
          totalPaid,
          pendingWages,
          daysWorked: attendanceData[0]?.totalDaysWorked || 0,
          overtimeDays: attendanceData[0]?.overtimeCount || 0,
          lastPaymentDate: paymentData[0]?.lastPaymentDate || null,
          isSettled: Math.abs(pendingWages) < 0.01,
        };
      })
    );

    const summary = workerStats.reduce(
      (acc, w) => {
        acc.totalArchivedWorkers += 1;
        acc.totalAttendance += w.daysWorked || 0;
        acc.totalLifetimeEarned += w.totalEarned || 0;
        acc.totalLifetimePaid += w.totalPaid || 0;
        return acc;
      },
      {
        totalArchivedWorkers: 0,
        totalAttendance: 0,
        totalLifetimeEarned: 0,
        totalLifetimePaid: 0,
      }
    );

    res.json({
      success: true,
      count: workerStats.length,
      summary,
      workers: workerStats,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching archived workers',
    });
  }
});

// GET /api/farmer/workers/connections - List all connection requests, active connections & revocations
router.get('/workers/connections', async (req, res) => {
  try {
    const farmerId = req.user._id;
    await syncLegacyConnections(farmerId);

    const [pending, approved, revoked] = await Promise.all([
      WorkerConnection.find({ farmer: farmerId, status: 'pending' })
        .populate('worker', 'name email phone specialization dailyWageRate')
        .sort({ createdAt: -1 })
        .lean(),
      WorkerConnection.find({ farmer: farmerId, status: 'approved', isArchived: { $ne: true } })
        .populate('worker', 'name email phone specialization dailyWageRate')
        .sort({ createdAt: -1 })
        .lean(),
      WorkerConnection.find({ farmer: farmerId, status: 'revoked' })
        .populate('worker', 'name email phone specialization dailyWageRate')
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    res.json({
      success: true,
      counts: {
        pending: pending.length,
        approved: approved.length,
        revoked: revoked.length,
      },
      pending,
      approved,
      revoked,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching worker connections',
    });
  }
});

// GET /api/farmer/workers/search - Farmer searches for registered workers by Name or Email
router.get('/workers/search', async (req, res) => {
  try {
    const rawQuery = (req.query.query || req.query.search || req.query.email || req.query.q || '').trim();
    if (!rawQuery) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a worker name or email address to search',
      });
    }

    const escaped = rawQuery.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const searchRegex = new RegExp(escaped, 'i');

    const workers = await User.find({
      role: 'worker',
      $or: [
        { name: searchRegex },
        { email: searchRegex },
      ],
    })
      .select('_id name email phone specialization status dailyWageRate')
      .limit(20)
      .lean();

    if (!workers || workers.length === 0) {
      return res.status(404).json({
        success: false,
        message: `No registered worker found matching "${rawQuery}". Workers must register their own account first on Farm Ledger.`,
        workers: [],
      });
    }

    // Check existing connections with this farmer for all matched workers
    const workerIds = workers.map(w => w._id);
    const connections = await WorkerConnection.find({
      farmer: req.user._id,
      worker: { $in: workerIds },
    }).lean();

    const connectionMap = new Map();
    connections.forEach(conn => {
      connectionMap.set(conn.worker.toString(), conn);
    });

    const enrichedWorkers = workers.map(worker => {
      const conn = connectionMap.get(worker._id.toString());
      return {
        ...worker,
        connectionStatus: conn ? conn.status : 'not_connected',
        connection: conn || null,
      };
    });

    res.json({
      success: true,
      count: enrichedWorkers.length,
      workers: enrichedWorkers,
      // Backward compatibility for existing code/tests expecting single worker response:
      worker: enrichedWorkers[0] || null,
      connectionStatus: enrichedWorkers[0] ? enrichedWorkers[0].connectionStatus : 'not_connected',
      connection: enrichedWorkers[0] ? enrichedWorkers[0].connection : null,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error searching for worker',
    });
  }
});

// POST /api/farmer/workers/invite - Farmer sends invitation to a registered worker by email or workerId
router.post('/workers/invite', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { email, workerId, dailyWageRate, specialization, notes } = req.body;

    if ((!email || !email.trim()) && !workerId) {
      return res.status(400).json({
        success: false,
        message: 'Please provide the worker email address or ID to invite',
      });
    }

    let worker = null;
    if (workerId) {
      worker = await User.findById(workerId);
    } else if (email) {
      const cleanEmail = email.toLowerCase().trim();
      worker = await User.findOne({ email: cleanEmail });
    }

    if (!worker) {
      const searchTarget = email ? email.trim() : workerId;
      return res.status(404).json({
        success: false,
        message: `No worker found with "${searchTarget}". Ask the worker to register their account first on Farm Ledger using their name, email, and password.`,
      });
    }

    if (worker.role !== 'worker') {
      return res.status(400).json({
        success: false,
        message: `The user "${worker.name}" (${worker.email}) is not a Worker account. Only worker accounts can be invited.`,
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: worker._id,
    });

    if (connection && connection.status === 'approved' && !connection.isArchived) {
      return res.status(400).json({
        success: false,
        message: `Worker "${worker.name}" (${worker.email}) is already connected and active on your farm.`,
      });
    }

    if (connection && connection.status === 'pending') {
      return res.status(400).json({
        success: false,
        message: `An invitation is already pending for worker "${worker.name}" (${worker.email}). Waiting for their acceptance.`,
      });
    }

    const wageRate = dailyWageRate ? Number(dailyWageRate) : (worker.dailyWageRate || 500);
    const spec = specialization ? specialization.trim() : (worker.specialization || 'General Labor');

    if (connection) {
      connection.status = 'pending';
      connection.initiatedBy = 'farmer';
      connection.isArchived = false;
      connection.archivedAt = null;
      connection.archiveReason = '';
      connection.dailyWageRate = wageRate;
      connection.specialization = spec;
      if (notes) connection.notes = notes.trim();
      await connection.save();
    } else {
      connection = await WorkerConnection.create({
        farmer: farmerId,
        worker: worker._id,
        status: 'pending',
        initiatedBy: 'farmer',
        dailyWageRate: wageRate,
        specialization: spec,
        notes: notes ? notes.trim() : '',
      });
    }

    res.status(201).json({
      success: true,
      message: `Invitation sent to worker "${worker.name}" (${worker.email}) successfully! Waiting for worker to accept from their dashboard.`,
      worker: {
        _id: worker._id,
        name: worker.name,
        email: worker.email,
        phone: worker.phone,
        specialization: spec,
        dailyWageRate: wageRate,
      },
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error inviting worker',
    });
  }
});

// POST /api/farmer/workers/connections/:id/approve - Approve pending worker connection request
router.post('/workers/connections/:id/approve', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const connection = await WorkerConnection.findOne({
      _id: req.params.id,
      farmer: farmerId,
    }).populate('worker', 'name email phone');

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Connection request not found',
      });
    }

    connection.status = 'approved';
    connection.isArchived = false;
    await connection.save();

    res.json({
      success: true,
      message: `Connection request from worker "${connection.worker?.name || 'Worker'}" approved successfully!`,
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error approving connection request',
    });
  }
});

// POST /api/farmer/workers/connections/:id/reject - Reject pending worker connection request
router.post('/workers/connections/:id/reject', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const connection = await WorkerConnection.findOne({
      _id: req.params.id,
      farmer: farmerId,
    }).populate('worker', 'name email phone');

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Connection request not found',
      });
    }

    connection.status = 'rejected';
    await connection.save();

    res.json({
      success: true,
      message: `Connection request rejected`,
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error rejecting connection request',
    });
  }
});

// POST /api/farmer/workers/:id/revoke - Farmers can revoke worker access at any time
router.post('/workers/:id/revoke', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    let connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    if (!connection) {
      const worker = await User.findById(workerId);
      if (!worker) {
        return res.status(404).json({ success: false, message: 'Worker not found' });
      }
      connection = await WorkerConnection.create({
        farmer: farmerId,
        worker: workerId,
        status: 'revoked',
        initiatedBy: 'farmer',
      });
    } else {
      connection.status = 'revoked';
      await connection.save();
    }

    res.json({
      success: true,
      message: 'Worker access to your farm has been revoked. The worker can no longer view or access your farm records.',
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error revoking worker access',
    });
  }
});

// POST /api/farmer/workers/:id/reconnect - Restore access for a revoked worker
router.post('/workers/:id/reconnect', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    if (!connection) {
      return res.status(404).json({ success: false, message: 'Connection record not found' });
    }

    connection.status = 'approved';
    connection.isArchived = false;
    await connection.save();

    res.json({
      success: true,
      message: 'Worker access restored successfully!',
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error reconnecting worker',
    });
  }
});

// GET /api/farmer/workers/:id/history - Comprehensive historical audit trail for worker on THIS farm
router.get('/workers/:id/history', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId).lean();
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    const isConnected = await isWorkerConnected(farmerId, workerId);
    const connection = await WorkerConnection.findOne({ farmer: farmerId, worker: workerId }).lean();

    if (!isConnected && !connection) {
      return res.status(404).json({
        success: false,
        message: 'Worker is not connected to your farm',
      });
    }

    // Historical Attendance Records strictly isolated to this farmer
    const attendance = await Attendance.find({ worker: worker._id, farmer: farmerId })
      .sort({ date: -1, createdAt: -1 })
      .lean();

    // Historical Payments Records strictly isolated to this farmer
    const payments = await Payment.find({ worker: worker._id, farmer: farmerId })
      .sort({ date: -1, createdAt: -1 })
      .lean();

    // Historical Correction Requests strictly isolated to this farmer
    const corrections = await CorrectionRequest.find({ worker: worker._id, farmer: farmerId })
      .sort({ createdAt: -1 })
      .lean();

    // Cumulative stats
    const totalEarned = attendance.reduce((sum, a) => sum + (a.dailyWage || 0), 0);
    const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const pendingWages = totalEarned - totalPaid;

    const totalWorkdays = attendance.filter((a) => a.status !== 'absent').length;
    const presentDays = attendance.filter((a) => a.status === 'present').length;
    const halfDays = attendance.filter((a) => a.status === 'half_day').length;
    const overtimeDays = attendance.filter((a) => a.status === 'overtime').length;
    const absentDays = attendance.filter((a) => a.status === 'absent').length;
    const totalHours = attendance.reduce((sum, a) => sum + (a.hoursWorked || 0), 0);

    const summary = {
      totalEarned,
      totalPaid,
      pendingWages,
      totalWorkdays,
      presentDays,
      halfDays,
      overtimeDays,
      absentDays,
      totalHours,
      totalAttendanceLogs: attendance.length,
      totalPaymentLogs: payments.length,
      totalCorrections: corrections.length,
      isSettled: Math.abs(pendingWages) < 0.01,
    };

    res.json({
      success: true,
      worker: {
        ...worker,
        dailyWageRate: connection?.dailyWageRate || worker.dailyWageRate || 500,
        specialization: connection?.specialization || worker.specialization || 'General Labor',
        connectionStatus: connection?.status || 'approved',
      },
      summary,
      attendance,
      payments,
      corrections,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching worker history',
    });
  }
});

// POST /api/farmer/workers/:id/archive - Archive worker on THIS farm when all financial balances are settled
router.post('/workers/:id/archive', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId);
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    if (!connection) {
      if (worker.farmerId && worker.farmerId.equals(farmerId)) {
        connection = await WorkerConnection.create({
          farmer: farmerId,
          worker: workerId,
          status: 'approved',
          dailyWageRate: worker.dailyWageRate,
          specialization: worker.specialization,
        });
      } else {
        return res.status(404).json({
          success: false,
          message: 'Worker not connected to your farm',
        });
      }
    }

    if (connection.isArchived) {
      return res.status(400).json({
        success: false,
        message: `Worker "${worker.name}" is already archived for your farm`,
      });
    }

    // 1. Calculate financial settlement for THIS farm
    const attendanceData = await Attendance.aggregate([
      { $match: { worker: worker._id, farmer: farmerId } },
      { $group: { _id: null, totalEarned: { $sum: '$dailyWage' } } },
    ]);

    const paymentData = await Payment.aggregate([
      { $match: { worker: worker._id, farmer: farmerId } },
      { $group: { _id: null, totalPaid: { $sum: '$amount' } } },
    ]);

    const totalEarned = attendanceData[0]?.totalEarned || 0;
    const totalPaid = paymentData[0]?.totalPaid || 0;
    const pendingWages = totalEarned - totalPaid;

    if (Math.abs(pendingWages) > 0.01) {
      return res.status(400).json({
        success: false,
        message: `Cannot archive worker "${worker.name}". Outstanding financial balance for your farm is ₹${pendingWages.toLocaleString('en-IN')}. All wages and transactions must be settled before archiving.`,
        pendingWages,
        totalEarned,
        totalPaid,
      });
    }

    // 2. Check for open correction requests for THIS farm
    const pendingCorrections = await CorrectionRequest.countDocuments({
      worker: worker._id,
      farmer: farmerId,
      status: 'pending',
    });

    if (pendingCorrections > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot archive worker "${worker.name}". There are ${pendingCorrections} unresolved attendance/salary correction requests for your farm. Please review and resolve them before archiving.`,
        pendingCorrections,
      });
    }

    // 3. Mark connection as archived
    const { reason, status } = req.body;
    connection.isArchived = true;
    connection.archivedAt = new Date();
    connection.status = status && ['settled', 'inactive'].includes(status) ? status : 'settled';
    connection.archiveReason = reason ? reason.trim() : 'Accounts fully settled and worker archived';
    await connection.save();

    // If legacy primary worker, maintain flag on User model as well
    if (worker.farmerId && worker.farmerId.equals(farmerId)) {
      worker.isArchived = true;
      worker.archivedAt = connection.archivedAt;
      worker.archiveReason = connection.archiveReason;
      worker.status = connection.status;
      await worker.save();
    }

    res.json({
      success: true,
      message: `Worker "${worker.name}" has been successfully archived with settled status.`,
      worker: {
        ...worker.toJSON(),
        isArchived: true,
        archivedAt: connection.archivedAt,
        archiveReason: connection.archiveReason,
        status: connection.status,
      },
      connection,
    });
  } catch (error) {
    console.error('Error archiving worker:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error archiving worker',
    });
  }
});

// POST /api/farmer/workers/:id/reactivate - Reactivate an archived worker on THIS farm
router.post('/workers/:id/reactivate', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId);
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    if (!connection && worker.farmerId && worker.farmerId.equals(farmerId)) {
      connection = await WorkerConnection.create({
        farmer: farmerId,
        worker: workerId,
        status: 'approved',
        isArchived: worker.isArchived,
      });
    }

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Worker not connected to your farm',
      });
    }

    if (!connection.isArchived) {
      return res.status(400).json({
        success: false,
        message: `Worker "${worker.name}" is already active and not archived`,
      });
    }

    const { dailyWageRate } = req.body;

    connection.isArchived = false;
    connection.status = 'approved';
    connection.archivedAt = null;
    connection.archiveReason = '';
    if (dailyWageRate !== undefined && !isNaN(dailyWageRate)) {
      connection.dailyWageRate = Math.max(0, Number(dailyWageRate));
    }
    await connection.save();

    if (worker.farmerId && worker.farmerId.equals(farmerId)) {
      worker.isArchived = false;
      worker.status = 'active';
      worker.archivedAt = null;
      worker.archiveReason = '';
      if (dailyWageRate !== undefined && !isNaN(dailyWageRate)) {
        worker.dailyWageRate = Math.max(0, Number(dailyWageRate));
      }
      await worker.save();
    }

    res.json({
      success: true,
      message: `Worker "${worker.name}" reactivated successfully and returned to Active Workers list`,
      worker: {
        ...worker.toJSON(),
        isArchived: false,
        status: 'active',
        dailyWageRate: connection.dailyWageRate,
      },
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error reactivating worker',
    });
  }
});

// POST /api/farmer/workers - Send invitation to registered worker by email
router.post('/workers', async (req, res) => {
  try {
    const { email, dailyWageRate, specialization, notes } = req.body;

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Worker email address is required',
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const existingUser = await User.findOne({ email: cleanEmail });

    if (!existingUser) {
      return res.status(400).json({
        success: false,
        message: `No registered worker found with email "${cleanEmail}". Workers must register their own account independently before they can be added or invited to your farm.`,
      });
    }

    if (existingUser.role !== 'worker') {
      return res.status(400).json({
        success: false,
        message: `The account with email ${cleanEmail} is a registered farmer, not a worker.`,
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: req.user._id,
      worker: existingUser._id,
    });

    if (connection && connection.status === 'approved' && !connection.isArchived) {
      return res.status(400).json({
        success: false,
        message: `Worker "${existingUser.name}" (${existingUser.email}) is already connected to your farm.`,
      });
    }

    if (connection && connection.status === 'pending') {
      return res.status(400).json({
        success: false,
        message: `An invitation is already pending for worker "${existingUser.name}". Waiting for worker acceptance.`,
      });
    }

    const wageRate = dailyWageRate ? Number(dailyWageRate) : (existingUser.dailyWageRate || 500);
    const spec = specialization ? specialization.trim() : (existingUser.specialization || 'General Labor');

    if (connection) {
      connection.status = 'pending';
      connection.initiatedBy = 'farmer';
      connection.isArchived = false;
      connection.archivedAt = null;
      connection.archiveReason = '';
      connection.dailyWageRate = wageRate;
      connection.specialization = spec;
      if (notes) connection.notes = notes.trim();
      await connection.save();
    } else {
      connection = await WorkerConnection.create({
        farmer: req.user._id,
        worker: existingUser._id,
        status: 'pending',
        dailyWageRate: wageRate,
        specialization: spec,
        initiatedBy: 'farmer',
        notes: notes ? notes.trim() : '',
      });
    }

    return res.status(201).json({
      success: true,
      message: `Invitation sent to "${existingUser.name}" (${existingUser.email}) successfully! Waiting for worker acceptance.`,
      worker: {
        ...existingUser.toJSON(),
        dailyWageRate: connection.dailyWageRate,
        specialization: connection.specialization,
      },
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error processing worker invitation',
    });
  }
});

// PUT /api/farmer/workers/:id - Update worker and connection details
router.put('/workers/:id', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId);
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    let connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    if (!connection && worker.farmerId && worker.farmerId.equals(farmerId)) {
      connection = await WorkerConnection.create({
        farmer: farmerId,
        worker: workerId,
        status: 'approved',
        dailyWageRate: worker.dailyWageRate,
        specialization: worker.specialization,
      });
    }

    if (!connection) {
      return res.status(404).json({
        success: false,
        message: 'Worker is not connected to your farm',
      });
    }

    const { name, phone, dailyWageRate, specialization, status, password } = req.body;

    if (name) worker.name = name.trim();
    if (phone !== undefined) worker.phone = phone.trim();
    if (password && password.trim().length >= 6) {
      worker.password = password.trim();
    }
    await worker.save();

    if (dailyWageRate !== undefined) connection.dailyWageRate = Number(dailyWageRate);
    if (specialization) connection.specialization = specialization.trim();
    if (status && ['active', 'inactive', 'settled'].includes(status)) {
      connection.status = status === 'inactive' ? 'revoked' : 'approved';
      if (worker.farmerId && worker.farmerId.equals(farmerId)) {
        worker.status = status;
        await worker.save();
      }
    }
    await connection.save();

    res.json({
      success: true,
      message: 'Worker details updated successfully',
      worker: {
        ...worker.toJSON(),
        dailyWageRate: connection.dailyWageRate,
        specialization: connection.specialization,
      },
      connection,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating worker',
    });
  }
});

// DELETE /api/farmer/workers/:id - Remove or revoke worker connection
router.delete('/workers/:id', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId);
    if (!worker) {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    const connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
    });

    // Check if worker has existing attendance or payment records on THIS farm
    const attendanceCount = await Attendance.countDocuments({ worker: worker._id, farmer: farmerId });
    const paymentCount = await Payment.countDocuments({ worker: worker._id, farmer: farmerId });

    // Enforce "Never permanently delete historical financial records"
    if (attendanceCount > 0 || paymentCount > 0 || (connection && connection.isArchived)) {
      if (connection) {
        connection.status = 'revoked';
        await connection.save();
      }
      return res.json({
        success: true,
        message: 'Worker historical financial and attendance records for your farm are permanently preserved. Worker access revoked.',
        deactivated: true,
      });
    }

    if (connection) {
      await WorkerConnection.findByIdAndDelete(connection._id);
    }

    res.json({
      success: true,
      message: 'Worker connection removed successfully',
      deleted: true,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting worker',
    });
  }
});

// ==========================================
// 2.5 CROP MANAGEMENT (Crop Records with Date)
// ==========================================

// GET /api/farmer/crops - List all crop records with date filtering & summaries
router.get('/crops', async (req, res) => {
  try {
    const { status, season, search, startDate, endDate } = req.query;
    const query = { farmer: req.user._id };

    if (status) {
      query.status = status;
    }
    if (season) {
      query.season = season;
    }
    if (search) {
      query.$or = [
        { cropName: new RegExp(search, 'i') },
        { variety: new RegExp(search, 'i') },
        { fieldLocation: new RegExp(search, 'i') },
        { notes: new RegExp(search, 'i') },
      ];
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

    const crops = await Crop.find(query).sort({ date: -1, createdAt: -1 });

    const totalArea = crops.reduce((sum, c) => sum + (c.areaAcres || 0), 0);
    const activeCrops = crops.filter((c) =>
      ['planned', 'sown', 'growing', 'harvesting'].includes(c.status)
    ).length;

    res.json({
      success: true,
      count: crops.length,
      summary: {
        totalCrops: crops.length,
        activeCrops,
        totalAreaAcres: Math.round(totalArea * 10) / 10,
      },
      crops,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching crop records',
    });
  }
});

// POST /api/farmer/crops - Create crop record with date field saved in MongoDB
router.post('/crops', async (req, res) => {
  try {
    const {
      cropName,
      variety,
      season,
      areaAcres,
      date,
      sowingDate,
      expectedHarvestDate,
      actualHarvestDate,
      status,
      estimatedYieldQuintals,
      fieldLocation,
      notes,
    } = req.body;

    if (!cropName || !cropName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Crop name is required (e.g. Wheat, Sugarcane, Cotton)',
      });
    }

    const cropRecordDate = date ? new Date(date) : (sowingDate ? new Date(sowingDate) : new Date());

    const crop = await Crop.create({
      farmer: req.user._id,
      cropName: cropName.trim(),
      variety: variety ? variety.trim() : '',
      season: season || 'kharif',
      areaAcres: Number(areaAcres) >= 0 ? Number(areaAcres) : 1,
      date: cropRecordDate,
      sowingDate: cropRecordDate,
      expectedHarvestDate: expectedHarvestDate ? new Date(expectedHarvestDate) : null,
      actualHarvestDate: actualHarvestDate ? new Date(actualHarvestDate) : null,
      status: status || 'growing',
      estimatedYieldQuintals: Number(estimatedYieldQuintals) || 0,
      fieldLocation: fieldLocation ? fieldLocation.trim() : 'Main Field',
      notes: notes ? notes.trim() : '',
    });

    res.status(201).json({
      success: true,
      message: 'Crop record added successfully to MongoDB with date field',
      crop,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error creating crop record',
    });
  }
});

// PUT /api/farmer/crops/:id - Update crop record
router.put('/crops/:id', async (req, res) => {
  try {
    const crop = await Crop.findOne({ _id: req.params.id, farmer: req.user._id });
    if (!crop) {
      return res.status(404).json({
        success: false,
        message: 'Crop record not found or does not belong to your farm',
      });
    }

    const {
      cropName,
      variety,
      season,
      areaAcres,
      date,
      sowingDate,
      expectedHarvestDate,
      actualHarvestDate,
      status,
      estimatedYieldQuintals,
      fieldLocation,
      notes,
    } = req.body;

    if (cropName) crop.cropName = cropName.trim();
    if (variety !== undefined) crop.variety = variety.trim();
    if (season) crop.season = season;
    if (areaAcres !== undefined) crop.areaAcres = Number(areaAcres);
    if (date) {
      crop.date = new Date(date);
      crop.sowingDate = new Date(date);
    } else if (sowingDate) {
      crop.date = new Date(sowingDate);
      crop.sowingDate = new Date(sowingDate);
    }
    if (expectedHarvestDate !== undefined) {
      crop.expectedHarvestDate = expectedHarvestDate ? new Date(expectedHarvestDate) : null;
    }
    if (actualHarvestDate !== undefined) {
      crop.actualHarvestDate = actualHarvestDate ? new Date(actualHarvestDate) : null;
    }
    if (status) crop.status = status;
    if (estimatedYieldQuintals !== undefined) crop.estimatedYieldQuintals = Number(estimatedYieldQuintals);
    if (fieldLocation !== undefined) crop.fieldLocation = fieldLocation.trim();
    if (notes !== undefined) crop.notes = notes.trim();

    await crop.save();

    res.json({
      success: true,
      message: 'Crop record updated successfully',
      crop,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating crop record',
    });
  }
});

// DELETE /api/farmer/crops/:id - Remove crop record
router.delete('/crops/:id', async (req, res) => {
  try {
    const crop = await Crop.findOneAndDelete({ _id: req.params.id, farmer: req.user._id });
    if (!crop) {
      return res.status(404).json({
        success: false,
        message: 'Crop record not found',
      });
    }

    res.json({
      success: true,
      message: 'Crop record deleted successfully',
      crop,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting crop record',
    });
  }
});

// ==========================================
// 3. ATTENDANCE & WORKDAYS
// ==========================================

// GET /api/farmer/attendance - List attendance records with filters
router.get('/attendance', async (req, res) => {
  try {
    const { workerId, startDate, endDate, status } = req.query;
    const query = { farmer: req.user._id };

    if (workerId && mongoose.Types.ObjectId.isValid(workerId)) {
      query.worker = workerId;
    }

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

    const attendanceRecords = await Attendance.find(query)
      .populate('worker', 'name email phone dailyWageRate specialization')
      .sort({ date: -1, createdAt: -1 });

    res.json({
      success: true,
      count: attendanceRecords.length,
      attendance: attendanceRecords,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching attendance',
    });
  }
});

// POST /api/farmer/attendance - Mark attendance (Single or Batch)
router.post('/attendance', async (req, res) => {
  try {
    const { workerId, date, status, hoursWorked, customWageRate, cropField, activity, notes } = req.body;

    if (!workerId || !date || !status) {
      return res.status(400).json({
        success: false,
        message: 'Worker, date, and attendance status are required',
      });
    }

    // Verify worker belongs to this farmer via approved connection or legacy assignment
    const worker = await User.findById(workerId);
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    const connection = await WorkerConnection.findOne({
      farmer: req.user._id,
      worker: workerId,
      status: 'approved',
    });

    const isLegacy = worker.farmerId && worker.farmerId.equals(req.user._id);

    if (!connection && !isLegacy) {
      return res.status(404).json({
        success: false,
        message: 'Worker not found or not assigned to your farm',
      });
    }

    if ((connection && connection.isArchived) || (!connection && worker.isArchived)) {
      return res.status(400).json({
        success: false,
        message: `Cannot record attendance for archived worker "${worker.name}". Please reactivate the worker first if they have returned for work.`,
      });
    }

    const wageRate = customWageRate !== undefined && customWageRate !== ''
      ? Number(customWageRate)
      : (connection?.dailyWageRate || worker.dailyWageRate || 500);

    // Calculate dailyWage based on status
    let calculatedWage = 0;
    let actualHours = hoursWorked !== undefined ? Number(hoursWorked) : 8;

    if (status === 'present') {
      calculatedWage = wageRate;
      actualHours = actualHours || 8;
    } else if (status === 'half_day') {
      calculatedWage = Math.round((wageRate * 0.5) * 100) / 100;
      actualHours = 4;
    } else if (status === 'overtime') {
      // Overtime: default 1.5x wage or wageRate + extra hours
      const overtimeHours = actualHours > 8 ? actualHours - 8 : 2;
      const hourlyRate = wageRate / 8;
      calculatedWage = Math.round((wageRate + overtimeHours * hourlyRate * 1.5) * 100) / 100;
      actualHours = actualHours || 10;
    } else if (status === 'absent') {
      calculatedWage = 0;
      actualHours = 0;
    }

    // Format date to normalize time
    const attendanceDate = new Date(date);

    // Create record
    const attendance = await Attendance.create({
      worker: worker._id,
      farmer: req.user._id,
      date: attendanceDate,
      status,
      hoursWorked: actualHours,
      wageRate,
      dailyWage: calculatedWage,
      cropField: cropField ? cropField.trim() : 'General Farm',
      activity: activity ? activity.trim() : 'Farm Labor',
      notes: notes ? notes.trim() : '',
    });

    const populated = await Attendance.findById(attendance._id).populate(
      'worker',
      'name email phone specialization dailyWageRate'
    );

    res.status(201).json({
      success: true,
      message: `Attendance marked for ${worker.name}`,
      attendance: populated,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error recording attendance',
    });
  }
});

// PUT /api/farmer/attendance/:id - Update attendance record
router.put('/attendance/:id', async (req, res) => {
  try {
    const attendance = await Attendance.findOne({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!attendance) {
      return res.status(404).json({
        success: false,
        message: 'Attendance record not found',
      });
    }

    const { status, hoursWorked, wageRate, cropField, activity, notes, date } = req.body;

    if (date) attendance.date = new Date(date);
    if (status) attendance.status = status;
    if (cropField !== undefined) attendance.cropField = cropField.trim();
    if (activity !== undefined) attendance.activity = activity.trim();
    if (notes !== undefined) attendance.notes = notes.trim();

    const rate = wageRate !== undefined ? Number(wageRate) : attendance.wageRate;
    attendance.wageRate = rate;

    const actualStatus = status || attendance.status;
    let hours = hoursWorked !== undefined ? Number(hoursWorked) : attendance.hoursWorked;

    if (actualStatus === 'present') {
      attendance.dailyWage = rate;
      attendance.hoursWorked = hours || 8;
    } else if (actualStatus === 'half_day') {
      attendance.dailyWage = Math.round(rate * 0.5 * 100) / 100;
      attendance.hoursWorked = 4;
    } else if (actualStatus === 'overtime') {
      const extra = hours > 8 ? hours - 8 : 2;
      attendance.dailyWage = Math.round((rate + extra * (rate / 8) * 1.5) * 100) / 100;
      attendance.hoursWorked = hours || 10;
    } else if (actualStatus === 'absent') {
      attendance.dailyWage = 0;
      attendance.hoursWorked = 0;
    }

    await attendance.save();

    const updated = await Attendance.findById(attendance._id).populate(
      'worker',
      'name email phone specialization'
    );

    res.json({
      success: true,
      message: 'Attendance record updated successfully',
      attendance: updated,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating attendance record',
    });
  }
});

// DELETE /api/farmer/attendance/:id
router.delete('/attendance/:id', async (req, res) => {
  try {
    const attendance = await Attendance.findOneAndDelete({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!attendance) {
      return res.status(404).json({
        success: false,
        message: 'Attendance record not found',
      });
    }

    res.json({
      success: true,
      message: 'Attendance record deleted',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting attendance record',
    });
  }
});

// ==========================================
// 4. WAGE PAYMENTS & DISBURSEMENTS
// ==========================================

// GET /api/farmer/payments - List payments
router.get('/payments', async (req, res) => {
  try {
    const { workerId, startDate, endDate, paymentMode } = req.query;
    const query = { farmer: req.user._id };

    if (workerId && mongoose.Types.ObjectId.isValid(workerId)) {
      query.worker = workerId;
    }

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

    const payments = await Payment.find(query)
      .populate('worker', 'name email phone dailyWageRate specialization')
      .sort({ date: -1, createdAt: -1 });

    res.json({
      success: true,
      count: payments.length,
      payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching payment records',
    });
  }
});

// POST /api/farmer/payments - Record new payment disbursement
router.post('/payments', async (req, res) => {
  try {
    const { workerId, amount, date, paymentMode, referenceNumber, notes } = req.body;

    if (!workerId || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Worker and amount are required',
      });
    }

    if (Number(amount) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Payment amount must be greater than zero',
      });
    }

    const worker = await User.findById(workerId);
    if (!worker || worker.role !== 'worker') {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    const connection = await WorkerConnection.findOne({
      farmer: req.user._id,
      worker: workerId,
      status: 'approved',
    });

    const isLegacy = worker.farmerId && worker.farmerId.equals(req.user._id);

    if (!connection && !isLegacy) {
      return res.status(404).json({
        success: false,
        message: 'Worker not found or not assigned to your farm',
      });
    }

    const payment = await Payment.create({
      worker: worker._id,
      farmer: req.user._id,
      amount: Number(amount),
      date: date ? new Date(date) : new Date(),
      paymentMode: paymentMode || 'cash',
      referenceNumber: referenceNumber ? referenceNumber.trim() : '',
      notes: notes ? notes.trim() : '',
    });

    const populated = await Payment.findById(payment._id).populate(
      'worker',
      'name email phone specialization'
    );

    res.status(201).json({
      success: true,
      message: `Payment of ₹${amount} recorded for ${worker.name}`,
      payment: populated,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error recording payment',
    });
  }
});

// DELETE /api/farmer/payments/:id
router.delete('/payments/:id', async (req, res) => {
  try {
    const payment = await Payment.findOneAndDelete({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment record not found',
      });
    }

    res.json({
      success: true,
      message: 'Payment record deleted',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting payment record',
    });
  }
});

// ==========================================
// 5. CROP EXPENSES
// ==========================================

// GET /api/farmer/expenses - List crop expenses
router.get('/expenses', async (req, res) => {
  try {
    const { category, cropName, startDate, endDate, search } = req.query;
    const query = { farmer: req.user._id };

    if (category) {
      query.category = category;
    }

    if (cropName) {
      query.cropName = new RegExp(cropName, 'i');
    }

    if (search) {
      query.$or = [
        { cropName: new RegExp(search, 'i') },
        { vendor: new RegExp(search, 'i') },
        { description: new RegExp(search, 'i') },
      ];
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

    const expenses = await CropExpense.find(query).sort({ date: -1, createdAt: -1 });

    const totalAgg = await CropExpense.aggregate([
      { $match: query },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);

    res.json({
      success: true,
      count: expenses.length,
      totalAmount: totalAgg[0]?.total || 0,
      expenses,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching expenses',
    });
  }
});

// POST /api/farmer/expenses - Create crop expense
router.post('/expenses', async (req, res) => {
  try {
    const { cropName, category, amount, date, vendor, description, paymentMode } = req.body;

    if (!category || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Category and amount are required',
      });
    }

    if (Number(amount) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Expense amount must be greater than zero',
      });
    }

    const expense = await CropExpense.create({
      farmer: req.user._id,
      cropName: cropName ? cropName.trim() : 'General Farm',
      category,
      amount: Number(amount),
      date: date ? new Date(date) : new Date(),
      vendor: vendor ? vendor.trim() : '',
      description: description ? description.trim() : '',
      paymentMode: paymentMode || 'cash',
    });

    res.status(201).json({
      success: true,
      message: `Expense of ₹${amount} recorded for ${expense.category}`,
      expense,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error creating expense record',
    });
  }
});

// PUT /api/farmer/expenses/:id
router.put('/expenses/:id', async (req, res) => {
  try {
    const expense = await CropExpense.findOne({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found',
      });
    }

    const { cropName, category, amount, date, vendor, description, paymentMode } = req.body;

    if (cropName !== undefined) expense.cropName = cropName.trim();
    if (category) expense.category = category;
    if (amount !== undefined) expense.amount = Number(amount);
    if (date) expense.date = new Date(date);
    if (vendor !== undefined) expense.vendor = vendor.trim();
    if (description !== undefined) expense.description = description.trim();
    if (paymentMode) expense.paymentMode = paymentMode;

    await expense.save();

    res.json({
      success: true,
      message: 'Expense record updated successfully',
      expense,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating expense record',
    });
  }
});

// DELETE /api/farmer/expenses/:id
router.delete('/expenses/:id', async (req, res) => {
  try {
    const expense = await CropExpense.findOneAndDelete({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense record not found',
      });
    }

    res.json({
      success: true,
      message: 'Expense record deleted',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting expense record',
    });
  }
});

// ==========================================
// 6. CROP SALES & REVENUE
// ==========================================

// GET /api/farmer/sales - List crop sales with date range, crop, buyer, search & status filters
router.get('/sales', async (req, res) => {
  try {
    const { cropName, buyerName, paymentStatus, startDate, endDate, search } = req.query;
    const query = { farmer: req.user._id };

    if (cropName && cropName.trim()) {
      query.cropName = new RegExp(cropName.trim(), 'i');
    }

    if (buyerName && buyerName.trim()) {
      query.buyerName = new RegExp(buyerName.trim(), 'i');
    }

    if (paymentStatus && paymentStatus.trim()) {
      query.paymentStatus = paymentStatus.trim();
    }

    if (search && search.trim()) {
      const s = search.trim();
      query.$or = [
        { cropName: new RegExp(s, 'i') },
        { variety: new RegExp(s, 'i') },
        { buyerName: new RegExp(s, 'i') },
        { notes: new RegExp(s, 'i') },
      ];
    }

    if (startDate || endDate) {
      query.saleDate = {};
      if (startDate) query.saleDate.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.saleDate.$lte = end;
      }
    }

    const sales = await CropSale.find(query).sort({ saleDate: -1, createdAt: -1 });

    const revenueAgg = await CropSale.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$totalRevenue' },
          totalReceived: { $sum: '$amountReceived' },
        },
      },
    ]);

    // Retrieve unique crops and buyers for populating filter dropdowns
    const allFarmerSales = await CropSale.find({ farmer: req.user._id })
      .select('cropName buyerName')
      .lean();
    const uniqueCrops = [
      ...new Set(allFarmerSales.map((s) => s.cropName).filter(Boolean)),
    ].sort();
    const uniqueBuyers = [
      ...new Set(allFarmerSales.map((s) => s.buyerName).filter(Boolean)),
    ].sort();

    res.json({
      success: true,
      count: sales.length,
      totalRevenue: revenueAgg[0]?.totalRevenue || 0,
      totalReceived: revenueAgg[0]?.totalReceived || 0,
      uniqueCrops,
      uniqueBuyers,
      sales,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching crop sales',
    });
  }
});

// POST /api/farmer/sales/scan-receipt - Upload and extract crop sale receipt details using GridFS and OCR
router.post('/sales/scan-receipt', (req, res) => {
  receiptUpload.single('receipt')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'File upload failed',
      });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a receipt image or PDF file to scan',
      });
    }

    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const cleanBase = path.basename(req.file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 30);
      const uniqueName = `receipt_${req.user._id}_${Date.now()}_${cleanBase}${ext}`;

      // 1. Store in MongoDB GridFS bucket 'receipts'
      const gridfsDoc = await uploadReceiptToGridFS({
        buffer: req.file.buffer,
        filename: uniqueName,
        mimetype: req.file.mimetype,
        farmerId: req.user._id,
        originalName: req.file.originalname,
        size: req.file.size,
      });

      // 2. Extract OCR data using buffer directly
      const extracted = await extractReceiptData(req.file.buffer, req.file.mimetype, req.file.originalname);

      const receiptUrl = `/api/farmer/sales/receipts/${gridfsDoc._id}`;

      res.json({
        success: true,
        message: 'Receipt scanned and data extracted successfully!',
        receipt: {
          fileId: gridfsDoc._id,
          receiptFileId: gridfsDoc._id,
          url: receiptUrl,
          filename: gridfsDoc.filename,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          size: req.file.size,
        },
        extracted,
      });
    } catch (ocrErr) {
      console.error('[CropSale OCR Scan Error]', ocrErr);
      res.status(500).json({
        success: false,
        message: 'Failed to process receipt OCR: ' + (ocrErr.message || 'Unknown error'),
      });
    }
  });
});

// GET /api/farmer/sales/receipts/:filename - Securely stream receipt from GridFS (or legacy disk fallback) with farmer isolation
router.get('/sales/receipts/:filename', async (req, res) => {
  try {
    const rawIdentifier = req.params.filename;
    const farmerIdStr = req.user._id.toString();

    // 1. Check MongoDB GridFS bucket 'receipts' first
    const gridFile = await findReceiptFile(rawIdentifier);
    if (gridFile) {
      const ownerFarmerId = gridFile.metadata?.farmerId ? gridFile.metadata.farmerId.toString() : null;
      let isAuthorized = (ownerFarmerId === farmerIdStr);

      if (!isAuthorized) {
        // Also check if any CropSale owned by this farmer links to this GridFS file
        const saleWithGridReceipt = await CropSale.findOne({
          farmer: req.user._id,
          $or: [
            { receiptFileId: gridFile._id },
            { receiptUrl: { $regex: gridFile._id.toString() } },
            { receiptUrl: { $regex: (gridFile.filename || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } },
          ],
        }).lean();
        if (saleWithGridReceipt) isAuthorized = true;
      }

      if (!isAuthorized) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You are not authorized to view this receipt document.',
        });
      }

      const contentType = gridFile.contentType || gridFile.metadata?.mimeType || 'application/octet-stream';
      const originalName = (gridFile.metadata?.originalName || gridFile.filename || 'receipt').replace(/[^\w.-]/g, '_');

      res.setHeader('Content-Type', contentType);
      if (gridFile.length) {
        res.setHeader('Content-Length', gridFile.length);
      }

      if (req.query.download === '1' || req.query.download === 'true') {
        res.setHeader('Content-Disposition', `attachment; filename="${originalName}"`);
      } else {
        res.setHeader('Content-Disposition', `inline; filename="${originalName}"`);
      }

      const downloadStream = openDownloadStream(gridFile._id);
      downloadStream.on('error', (streamErr) => {
        console.error('[GridFS Download Stream Error]', streamErr);
        if (!res.headersSent) {
          res.status(500).json({ success: false, message: 'Stream error: ' + streamErr.message });
        }
      });

      return downloadStream.pipe(res);
    }

    // 2. Backward Compatibility: Check legacy local file on server disk
    const rawFilename = path.basename(rawIdentifier);
    const fullPath = path.join(uploadDir, rawFilename);

    // Check if filename was created for this farmer OR belongs to a CropSale for this farmer
    const isOwnerByPrefix = rawFilename.includes(`_${farmerIdStr}_`);
    const safeRegex = rawFilename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const saleWithReceipt = await CropSale.findOne({
      farmer: req.user._id,
      receiptUrl: { $regex: safeRegex },
    }).lean();

    if (!isOwnerByPrefix && !saleWithReceipt) {
      // Check if file belongs to another farmer -> 403 Forbidden
      const otherFarmerSale = await CropSale.findOne({
        receiptUrl: { $regex: safeRegex },
      }).lean();
      if (otherFarmerSale || fs.existsSync(fullPath)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: You are not authorized to view this receipt document.',
        });
      }

      return res.status(404).json({
        success: false,
        message: 'Receipt file not found on server or GridFS.',
      });
    }

    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({
        success: false,
        message: 'Receipt file not found on server or GridFS.',
      });
    }

    const ext = path.extname(rawFilename).toLowerCase();
    const mimeTypes = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.pdf': 'application/pdf',
    };
    const contentType = saleWithReceipt?.receiptMimeType || mimeTypes[ext] || 'application/octet-stream';
    const originalName = (saleWithReceipt?.receiptOriginalName || rawFilename).replace(/[^\w.-]/g, '_');

    if (req.query.download === '1' || req.query.download === 'true') {
      return res.download(fullPath, originalName, (err) => {
        if (err && !res.headersSent) {
          console.error('[Receipt Download Error]', err);
          res.status(500).json({
            success: false,
            message: 'Download failed: ' + err.message,
          });
        }
      });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${originalName}"`);
    return res.sendFile(fullPath);
  } catch (error) {
    console.error('[Receipt Retrieval Error]', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching receipt: ' + error.message,
    });
  }
});

// POST /api/farmer/sales - Record crop sale (manual or OCR confirmed)
router.post('/sales', async (req, res) => {
  try {
    const {
      cropName,
      variety,
      harvestDate,
      saleDate,
      quantity,
      unit,
      unitPrice,
      buyerName,
      buyerContact,
      paymentStatus,
      amountReceived,
      notes,
      receiptUrl,
      receiptFileId,
      receiptOriginalName,
      receiptMimeType,
      receiptSize,
      ocrExtracted,
      ocrData,
    } = req.body;

    if (!cropName || !quantity || !unitPrice) {
      return res.status(400).json({
        success: false,
        message: 'Crop name, quantity, and unit price are required',
      });
    }

    const qty = Number(quantity);
    const price = Number(unitPrice);
    const calculatedRevenue = Math.round(qty * price * 100) / 100;
    const finalRevenue = (req.body.totalRevenue !== undefined && req.body.totalRevenue !== null && !isNaN(Number(req.body.totalRevenue)) && Number(req.body.totalRevenue) > 0)
      ? Number(req.body.totalRevenue)
      : calculatedRevenue;

    let received = amountReceived !== undefined ? Number(amountReceived) : 0;
    if (paymentStatus === 'received' && received === 0) {
      received = finalRevenue;
    }

    let finalReceiptFileId = receiptFileId || null;
    if (!finalReceiptFileId && receiptUrl) {
      const match = String(receiptUrl).match(/\/receipts\/([a-f\d]{24})/i);
      if (match) finalReceiptFileId = match[1];
    }

    const sale = await CropSale.create({
      farmer: req.user._id,
      cropName: cropName.trim(),
      variety: variety ? variety.trim() : '',
      harvestDate: harvestDate ? new Date(harvestDate) : null,
      saleDate: saleDate ? new Date(saleDate) : new Date(),
      quantity: qty,
      unit: unit || 'quintal',
      unitPrice: price,
      totalRevenue: finalRevenue,
      buyerName: buyerName ? buyerName.trim() : '',
      buyerContact: buyerContact ? buyerContact.trim() : '',
      paymentStatus: paymentStatus || 'received',
      amountReceived: received,
      notes: notes ? notes.trim() : '',
      receiptUrl: receiptUrl ? receiptUrl.trim() : '',
      receiptFileId: finalReceiptFileId,
      receiptOriginalName: receiptOriginalName ? receiptOriginalName.trim() : '',
      receiptMimeType: receiptMimeType ? receiptMimeType.trim() : '',
      receiptSize: receiptSize ? Number(receiptSize) : 0,
      ocrExtracted: Boolean(ocrExtracted),
      ocrData: ocrData || null,
    });

    res.status(201).json({
      success: true,
      message: `Sale of ${cropName} recorded (Revenue: ₹${sale.totalRevenue})`,
      sale,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error recording crop sale',
    });
  }
});

// PUT /api/farmer/sales/:id
router.put('/sales/:id', async (req, res) => {
  try {
    const sale = await CropSale.findOne({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!sale) {
      return res.status(404).json({
        success: false,
        message: 'Sale record not found',
      });
    }

    const {
      cropName,
      variety,
      harvestDate,
      saleDate,
      quantity,
      unit,
      unitPrice,
      buyerName,
      buyerContact,
      paymentStatus,
      amountReceived,
      notes,
      receiptUrl,
      receiptOriginalName,
      receiptMimeType,
      receiptSize,
      ocrExtracted,
      ocrData,
    } = req.body;

    if (cropName) sale.cropName = cropName.trim();
    if (variety !== undefined) sale.variety = variety.trim();
    if (harvestDate !== undefined) sale.harvestDate = harvestDate ? new Date(harvestDate) : null;
    if (saleDate) sale.saleDate = new Date(saleDate);
    if (quantity !== undefined) sale.quantity = Number(quantity);
    if (unit) sale.unit = unit;
    if (unitPrice !== undefined) sale.unitPrice = Number(unitPrice);
    if (buyerName !== undefined) sale.buyerName = buyerName.trim();
    if (buyerContact !== undefined) sale.buyerContact = buyerContact.trim();
    if (paymentStatus) sale.paymentStatus = paymentStatus;
    if (notes !== undefined) sale.notes = notes.trim();
    if (receiptUrl !== undefined) sale.receiptUrl = receiptUrl.trim();
    if (req.body.receiptFileId !== undefined) {
      sale.receiptFileId = req.body.receiptFileId || null;
    } else if (receiptUrl !== undefined && receiptUrl) {
      const match = String(receiptUrl).match(/\/receipts\/([a-f\d]{24})/i);
      if (match) sale.receiptFileId = match[1];
    }
    if (receiptOriginalName !== undefined) sale.receiptOriginalName = receiptOriginalName.trim();
    if (receiptMimeType !== undefined) sale.receiptMimeType = receiptMimeType.trim();
    if (receiptSize !== undefined) sale.receiptSize = Number(receiptSize);
    if (ocrExtracted !== undefined) sale.ocrExtracted = Boolean(ocrExtracted);
    if (ocrData !== undefined) sale.ocrData = ocrData;

    sale.totalRevenue = Math.round(sale.quantity * sale.unitPrice * 100) / 100;
    if (amountReceived !== undefined) {
      sale.amountReceived = Number(amountReceived);
    } else if (sale.paymentStatus === 'received') {
      sale.amountReceived = sale.totalRevenue;
    }

    await sale.save();

    res.json({
      success: true,
      message: 'Sale record updated successfully',
      sale,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating crop sale',
    });
  }
});

// DELETE /api/farmer/sales/:id
router.delete('/sales/:id', async (req, res) => {
  try {
    const sale = await CropSale.findOneAndDelete({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!sale) {
      return res.status(404).json({
        success: false,
        message: 'Sale record not found',
      });
    }

    res.json({
      success: true,
      message: 'Sale record deleted',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting sale record',
    });
  }
});

// ==========================================
// 7. UNIFIED TRANSACTION HISTORY / LEDGER
// ==========================================
router.get('/transactions', async (req, res) => {
  try {
    const { type, startDate, endDate, search } = req.query;
    const farmerId = req.user._id;

    const dateFilter = {};
    if (startDate) dateFilter.$gte = new Date(startDate);
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      dateFilter.$lte = end;
    }

    let allTransactions = [];

    // 1. Sales (Credit / Revenue)
    if (!type || type === 'all' || type === 'revenue' || type === 'sale') {
      const salesQuery = { farmer: farmerId };
      if (startDate || endDate) salesQuery.saleDate = dateFilter;

      const sales = await CropSale.find(salesQuery).lean();
      sales.forEach((s) => {
        allTransactions.push({
          id: s._id,
          date: s.saleDate,
          type: 'revenue',
          category: 'Crop Sale',
          title: `${s.cropName} Sale`,
          party: s.buyerName || 'Buyer',
          description: `${s.quantity} ${s.unit} @ ₹${s.unitPrice}/${s.unit}`,
          amount: s.totalRevenue,
          status: s.paymentStatus,
          isCredit: true,
          badgeColor: 'success',
        });
      });
    }

    // 2. Crop Expenses (Debit)
    if (!type || type === 'all' || type === 'expense') {
      const expenseQuery = { farmer: farmerId };
      if (startDate || endDate) expenseQuery.date = dateFilter;

      const expenses = await CropExpense.find(expenseQuery).lean();
      expenses.forEach((e) => {
        allTransactions.push({
          id: e._id,
          date: e.date,
          type: 'expense',
          category: e.category.charAt(0).toUpperCase() + e.category.slice(1),
          title: `Crop Expense: ${e.category}`,
          party: e.vendor || e.cropName,
          description: `${e.cropName}${e.description ? ` - ${e.description}` : ''}`,
          amount: e.amount,
          status: 'paid',
          isCredit: false,
          badgeColor: 'danger',
        });
      });
    }

    // 3. Wage Disbursements (Debit)
    if (!type || type === 'all' || type === 'wage' || type === 'payment') {
      const paymentQuery = { farmer: farmerId };
      if (startDate || endDate) paymentQuery.date = dateFilter;

      const payments = await Payment.find(paymentQuery)
        .populate('worker', 'name')
        .lean();
      payments.forEach((p) => {
        allTransactions.push({
          id: p._id,
          date: p.date,
          type: 'wage_payout',
          category: 'Worker Wage',
          title: `Wage Payout`,
          party: p.worker ? p.worker.name : 'Worker',
          description: `Disbursed via ${p.paymentMode.toUpperCase()}${p.referenceNumber ? ` (Ref: ${p.referenceNumber})` : ''}`,
          amount: p.amount,
          status: 'completed',
          isCredit: false,
          badgeColor: 'warning',
        });
      });
    }

    // Filter by text search if present
    if (search) {
      const sLower = search.toLowerCase();
      allTransactions = allTransactions.filter(
        (t) =>
          t.title.toLowerCase().includes(sLower) ||
          t.party.toLowerCase().includes(sLower) ||
          t.category.toLowerCase().includes(sLower) ||
          t.description.toLowerCase().includes(sLower)
      );
    }

    // Sort chronologically descending
    allTransactions.sort((a, b) => new Date(b.date) - new Date(a.date));

    // Calculate totals for the filtered set
    let totalCredits = 0;
    let totalDebits = 0;
    allTransactions.forEach((t) => {
      if (t.isCredit) totalCredits += t.amount;
      else totalDebits += t.amount;
    });

    res.json({
      success: true,
      count: allTransactions.length,
      totalCredits,
      totalDebits,
      netCashFlow: totalCredits - totalDebits,
      transactions: allTransactions,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching transactions',
    });
  }
});

// ==========================================
// 8. FINANCIAL & PRODUCTION REPORTS
// ==========================================
router.get('/reports', async (req, res) => {
  try {
    const { period, startDate, endDate } = req.query;
    const farmerId = req.user._id;

    let rangeStart = new Date(2020, 0, 1);
    let rangeEnd = new Date(2099, 11, 31);

    if (startDate || endDate) {
      if (startDate) rangeStart = new Date(startDate);
      if (endDate) {
        rangeEnd = new Date(endDate);
        rangeEnd.setHours(23, 59, 59, 999);
      }
    } else if (period === '7days') {
      rangeStart = new Date();
      rangeStart.setDate(rangeStart.getDate() - 7);
      rangeEnd = new Date();
      rangeEnd.setHours(23, 59, 59, 999);
    } else if (period === '30days') {
      rangeStart = new Date();
      rangeStart.setDate(rangeStart.getDate() - 30);
      rangeEnd = new Date();
      rangeEnd.setHours(23, 59, 59, 999);
    } else if (period === 'season' || period === 'quarter') {
      rangeStart = new Date();
      rangeStart.setMonth(rangeStart.getMonth() - 4);
      rangeEnd = new Date();
      rangeEnd.setHours(23, 59, 59, 999);
    } else if (period === 'year') {
      rangeStart = new Date();
      rangeStart.setFullYear(rangeStart.getFullYear() - 1);
      rangeEnd = new Date();
      rangeEnd.setHours(23, 59, 59, 999);
    } else {
      // Default: All time including future projected/advance records
      rangeStart = new Date(2020, 0, 1);
      rangeEnd = new Date(2099, 11, 31);
    }

    const dateQuery = { $gte: rangeStart, $lte: rangeEnd };

    // 1. Sales in period
    const sales = await CropSale.find({ farmer: farmerId, saleDate: dateQuery }).sort({
      saleDate: 1,
    });
    const totalSalesRevenue = sales.reduce((sum, s) => sum + s.totalRevenue, 0);

    // 2. Crop Expenses in period
    const expenses = await CropExpense.find({ farmer: farmerId, date: dateQuery }).sort({
      date: 1,
    });
    const totalCropExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);

    // 3. Worker Attendance in period (Wages earned)
    const attendance = await Attendance.find({ farmer: farmerId, date: dateQuery }).populate(
      'worker',
      'name specialization'
    );
    const totalWagesIncurred = attendance.reduce((sum, a) => sum + a.dailyWage, 0);

    // 4. Payments disbursed in period
    const payments = await Payment.find({ farmer: farmerId, date: dateQuery }).populate(
      'worker',
      'name'
    );
    const totalWagesPaid = payments.reduce((sum, p) => sum + p.amount, 0);

    // 5. Net Profit
    const netProfit = totalSalesRevenue - (totalCropExpenses + totalWagesIncurred);

    // 6. Summary breakdown by crops
    const cropSummary = {};
    sales.forEach((s) => {
      if (!cropSummary[s.cropName]) {
        cropSummary[s.cropName] = { cropName: s.cropName, revenue: 0, quantity: 0, unit: s.unit };
      }
      cropSummary[s.cropName].revenue += s.totalRevenue;
      cropSummary[s.cropName].quantity += s.quantity;
    });

    // 7. Expense breakdown by category
    const expenseSummary = {};
    expenses.forEach((e) => {
      if (!expenseSummary[e.category]) expenseSummary[e.category] = 0;
      expenseSummary[e.category] += e.amount;
    });

    res.json({
      success: true,
      period: period || 'custom',
      dateRange: { start: rangeStart, end: rangeEnd },
      metrics: {
        totalSalesRevenue,
        totalCropExpenses,
        totalWagesIncurred,
        totalWagesPaid,
        totalCost: totalCropExpenses + totalWagesIncurred,
        netProfit,
        profitMargin: totalSalesRevenue > 0 ? ((netProfit / totalSalesRevenue) * 100).toFixed(1) : 0,
        salesCount: sales.length,
        expenseCount: expenses.length,
        workdaysCount: attendance.length,
      },
      cropSummary: Object.values(cropSummary),
      expenseSummary,
      sales,
      expenses,
      payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error generating reports',
    });
  }
});

// ==========================================
// 8. WORKER CORRECTION REQUESTS MANAGEMENT
// ==========================================

// GET /api/farmer/corrections - List all worker correction requests
router.get('/corrections', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { status, workerId, requestType } = req.query;

    const query = { farmer: farmerId };

    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      query.status = status;
    }

    if (workerId) {
      query.worker = workerId;
    }

    if (requestType && ['attendance', 'salary'].includes(requestType)) {
      query.requestType = requestType;
    }

    const corrections = await CorrectionRequest.find(query)
      .populate('worker', 'name email phone specialization dailyWageRate')
      .populate('attendanceId', 'date status hoursWorked dailyWage cropField activity')
      .sort({ createdAt: -1 });

    const [total, pending, approved, rejected] = await Promise.all([
      CorrectionRequest.countDocuments({ farmer: farmerId }),
      CorrectionRequest.countDocuments({ farmer: farmerId, status: 'pending' }),
      CorrectionRequest.countDocuments({ farmer: farmerId, status: 'approved' }),
      CorrectionRequest.countDocuments({ farmer: farmerId, status: 'rejected' }),
    ]);

    res.json({
      success: true,
      counts: { total, pending, approved, rejected },
      corrections,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching worker correction requests',
    });
  }
});

// PUT /api/farmer/corrections/:id - Approve or Reject correction request
router.put('/corrections/:id', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { status, farmerRemarks } = req.body;

    if (!status || !['approved', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be either "approved" or "rejected"',
      });
    }

    const correction = await CorrectionRequest.findOne({
      _id: req.params.id,
      farmer: farmerId,
    });

    if (!correction) {
      return res.status(404).json({
        success: false,
        message: 'Correction request not found',
      });
    }

    if (correction.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `This correction request has already been ${correction.status}`,
      });
    }

    // Process approval logic
    if (status === 'approved') {
      const worker = await User.findById(correction.worker);
      const wageRate = worker?.dailyWageRate || 500;

      if (correction.requestType === 'attendance') {
        const reqStatus = correction.requestedStatus || 'present';
        const reqHours = Number(correction.requestedHours) || 8;

        let calculatedWage = wageRate;
        let actualHours = reqHours;

        if (reqStatus === 'present') {
          calculatedWage = wageRate;
          actualHours = reqHours || 8;
        } else if (reqStatus === 'half_day') {
          calculatedWage = Math.round(wageRate * 0.5 * 100) / 100;
          actualHours = 4;
        } else if (reqStatus === 'overtime') {
          const overtimeHours = reqHours > 8 ? reqHours - 8 : 2;
          const hourlyRate = wageRate / 8;
          calculatedWage = Math.round((wageRate + overtimeHours * hourlyRate * 1.5) * 100) / 100;
          actualHours = reqHours || 10;
        } else if (reqStatus === 'absent') {
          calculatedWage = 0;
          actualHours = 0;
        }

        if (correction.attendanceId) {
          await Attendance.findByIdAndUpdate(correction.attendanceId, {
            status: reqStatus,
            hoursWorked: actualHours,
            dailyWage: calculatedWage,
            notes: `Updated via approved correction request: ${correction.reason}`,
          });
        } else {
          // Check if an attendance record already exists for that date
          const startOfDay = new Date(correction.targetDate);
          startOfDay.setHours(0, 0, 0, 0);
          const endOfDay = new Date(correction.targetDate);
          endOfDay.setHours(23, 59, 59, 999);

          const existingAtt = await Attendance.findOne({
            worker: correction.worker,
            farmer: farmerId,
            date: { $gte: startOfDay, $lte: endOfDay },
          });

          if (existingAtt) {
            existingAtt.status = reqStatus;
            existingAtt.hoursWorked = actualHours;
            existingAtt.dailyWage = calculatedWage;
            existingAtt.notes = `Updated via approved correction: ${correction.reason}`;
            await existingAtt.save();
            correction.attendanceId = existingAtt._id;
          } else {
            const newAtt = await Attendance.create({
              worker: correction.worker,
              farmer: farmerId,
              date: correction.targetDate,
              status: reqStatus,
              hoursWorked: actualHours,
              wageRate,
              dailyWage: calculatedWage,
              cropField: 'General Farm',
              activity: 'Field Labor (Correction Approved)',
              notes: `Created via approved correction: ${correction.reason}`,
            });
            correction.attendanceId = newAtt._id;
          }
        }
      } else if (correction.requestType === 'salary') {
        // Discrepancy resolution: if requested amount exceeds recorded, create a payment record
        const diff = Number(correction.requestedAmount) - Number(correction.currentAmount);
        if (diff > 0) {
          await Payment.create({
            worker: correction.worker,
            farmer: farmerId,
            amount: diff,
            date: new Date(),
            paymentMode: 'cash',
            notes: `Correction settlement: ${correction.reason}`,
          });
        }
      }
    }

    correction.status = status;
    correction.farmerRemarks = farmerRemarks ? farmerRemarks.trim() : '';
    correction.reviewedAt = new Date();
    await correction.save();

    const populated = await CorrectionRequest.findById(correction._id)
      .populate('worker', 'name email phone specialization dailyWageRate')
      .populate('attendanceId');

    res.json({
      success: true,
      message: `Correction request has been ${status} successfully`,
      correction: populated,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error reviewing correction request',
    });
  }
});

// ==========================================
// 10. MARATHI AI FARMER ASSISTANT (LLM with Tool Calling & Rule-based Fallback)
// ==========================================
const { processAssistantQuery } = require('../utils/llmAssistant');
const { getFarmerDatabaseContext } = require('../utils/marathiAssistant');

// POST /api/farmer/assistant/query - Process natural language Marathi voice/text question
router.post('/assistant/query', async (req, res) => {
  try {
    const { query } = req.body;
    const farmerId = req.user._id;

    if (!query || typeof query !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'कृपया आपला प्रश्न विचारणे आवश्यक आहे.',
      });
    }

    const result = await processAssistantQuery(farmerId, query, req.user);

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Marathi AI Assistant query error:', error);
    res.status(500).json({
      success: false,
      message: 'मदतनीस प्रक्रियेमध्ये त्रुटी आली. कृपया पुन्हा प्रयत्न करा.',
      error: error.message,
    });
  }
});

// GET /api/farmer/assistant/context - Retrieve fresh financial database context
router.get('/assistant/context', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const context = await getFarmerDatabaseContext(farmerId);
    res.json({
      success: true,
      data: context,
    });
  } catch (error) {
    console.error('Marathi AI Assistant context error:', error);
    res.status(500).json({
      success: false,
      message: 'डेटाबेस माहिती लोड करता आली नाही.',
      error: error.message,
    });
  }
});

module.exports = router;
