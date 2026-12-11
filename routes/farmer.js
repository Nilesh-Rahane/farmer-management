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
const CropDiagnosis = require('../models/CropDiagnosis');
const CorrectionRequest = require('../models/CorrectionRequest');
const WorkerConnection = require('../models/WorkerConnection');
const FarmTask = require('../models/FarmTask');
const { generateReportPDFBuffer, generateMarathiReportCSV } = require('../utils/reportGenerator');
const { syncLegacyConnections, isWorkerConnected } = require('../utils/connectionHelper');
const { extractReceiptData, calculateFileHash } = require('../utils/receiptOcr');
const { diagnoseCropImage, translateDiagnosisContent } = require('../utils/cropDoctorAi');
const {
  uploadReceiptToGridFS,
  findReceiptFile,
  openDownloadStream,
  deleteReceiptFile,
  uploadProfilePhotoToGridFS,
  findProfilePhotoFile,
  openProfilePhotoStream,
  deleteProfilePhotoFile,
  BUCKET_NAME,
} = require('../utils/gridfs');
const { protect } = require('../middleware/auth');
const { requireFarmer } = require('../middleware/roles');
const { escapeRegex, validateFileMagicBytes } = require('../middleware/security');
const AuditLog = require('../models/AuditLog');
const { logAuditEvent } = require('../utils/auditLogger');
const { exportFarmerBackup } = require('../utils/backupDatabase');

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

const hasWorkerRole = (u) =>
  Boolean(u && ((Array.isArray(u.roles) && u.roles.includes('worker')) || u.role === 'worker'));

const sendRouteError = (res, error, fallbackMsg) => {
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

// ==========================================
// SMART WEATHER & CROP ADVISORY SUB-ROUTER
// ==========================================
router.use('/weather', require('./weather'));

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

    // 10. Monthly / Period Income vs Expense Trend (supports range=today|this_month|last_month|this_year)
    const allowedRanges = new Set(['today', 'this_month', 'last_month', 'this_year']);
    const activeRange = allowedRanges.has(String(req.query.range || '').trim())
      ? String(req.query.range).trim()
      : 'this_year';

    const MR_MONTHS = [
      'जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून',
      'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर',
    ];
    const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    const now = new Date();
    const curYear = now.getUTCFullYear();
    const curMonth = now.getUTCMonth();

    let rangeStart;
    let rangeEnd;
    const buckets = [];
    const bucketByKey = {};

    if (activeRange === 'today') {
      const todayKey = now.toISOString().slice(0, 10);
      rangeStart = new Date(`${todayKey}T00:00:00.000Z`);
      rangeEnd = new Date(`${todayKey}T23:59:59.999Z`);
      const entry = {
        key: todayKey,
        label: 'आज',
        labelMr: 'आज',
        labelEn: 'Today',
        revenue: 0,
        expenses: 0,
        profit: 0,
      };
      buckets.push(entry);
      bucketByKey[todayKey] = entry;
    } else if (activeRange === 'this_month' || activeRange === 'last_month') {
      const targetYear = activeRange === 'last_month' && curMonth === 0 ? curYear - 1 : curYear;
      const targetMonth = activeRange === 'last_month' ? (curMonth === 0 ? 11 : curMonth - 1) : curMonth;
      rangeStart = new Date(Date.UTC(targetYear, targetMonth, 1, 0, 0, 0, 0));
      rangeEnd = new Date(Date.UTC(targetYear, targetMonth + 1, 0, 23, 59, 59, 999));

      const weekLabelsMr = ['आठवडा १', 'आठवडा २', 'आठवडा ३', 'आठवडा ४'];
      const weekLabelsEn = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
      for (let w = 1; w <= 4; w++) {
        const key = `W${w}`;
        const entry = {
          key,
          label: weekLabelsMr[w - 1],
          labelMr: weekLabelsMr[w - 1],
          labelEn: weekLabelsEn[w - 1],
          revenue: 0,
          expenses: 0,
          profit: 0,
        };
        buckets.push(entry);
        bucketByKey[key] = entry;
      }
    } else {
      // 'this_year': Cover current calendar year up to current month (and guarantee at least trailing 6 months if early in year)
      const trailingStart = new Date(Date.UTC(curYear, curMonth - 5, 1, 0, 0, 0, 0));
      const janStart = new Date(Date.UTC(curYear, 0, 1, 0, 0, 0, 0));
      rangeStart = trailingStart < janStart ? trailingStart : janStart;
      rangeEnd = new Date(Date.UTC(curYear, curMonth + 1, 0, 23, 59, 59, 999));

      const iter = new Date(rangeStart);
      while (iter <= rangeEnd) {
        const y = iter.getUTCFullYear();
        const m = iter.getUTCMonth();
        const key = `${y}-${String(m + 1).padStart(2, '0')}`;
        const entry = {
          key,
          monthIndex: m,
          year: y,
          label: `${EN_MONTHS[m]} ${String(y).slice(-2)}`,
          labelMr: MR_MONTHS[m],
          labelEn: EN_MONTHS[m],
          revenue: 0,
          expenses: 0,
          profit: 0,
        };
        buckets.push(entry);
        bucketByKey[key] = entry;
        iter.setUTCMonth(m + 1, 1);
      }
    }

    const resolveBucketKey = (dateVal) => {
      if (!dateVal) return null;
      const d = new Date(dateVal);
      if (Number.isNaN(d.getTime())) return null;
      if (activeRange === 'today') {
        return d.toISOString().slice(0, 10);
      }
      if (activeRange === 'this_month' || activeRange === 'last_month') {
        const day = d.getUTCDate();
        const weekNum = Math.min(4, Math.floor((day - 1) / 7) + 1);
        return `W${weekNum}`;
      }
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };

    const [rangeSalesDocs, rangeExpenseDocs, rangeWageDocs] = await Promise.all([
      CropSale.find(
        { farmer: farmerId, saleDate: { $gte: rangeStart, $lte: rangeEnd } },
        { totalRevenue: 1, saleDate: 1 }
      ).lean(),
      CropExpense.find(
        { farmer: farmerId, date: { $gte: rangeStart, $lte: rangeEnd } },
        { amount: 1, date: 1 }
      ).lean(),
      Attendance.find(
        { farmer: farmerId, date: { $gte: rangeStart, $lte: rangeEnd } },
        { dailyWage: 1, date: 1 }
      ).lean(),
    ]);

    rangeSalesDocs.forEach((doc) => {
      const k = resolveBucketKey(doc.saleDate);
      if (k && bucketByKey[k]) bucketByKey[k].revenue += Number(doc.totalRevenue) || 0;
    });
    rangeExpenseDocs.forEach((doc) => {
      const k = resolveBucketKey(doc.date);
      if (k && bucketByKey[k]) bucketByKey[k].expenses += Number(doc.amount) || 0;
    });
    rangeWageDocs.forEach((doc) => {
      const k = resolveBucketKey(doc.date);
      if (k && bucketByKey[k]) bucketByKey[k].expenses += Number(doc.dailyWage) || 0;
    });

    let monthlyTrends = buckets.map((b) => ({
      ...b,
      profit: b.revenue - b.expenses,
    }));

    // For 'this_year', show all active months from first non-zero month onward (keeping at least trailing 6 months)
    if (activeRange === 'this_year' && monthlyTrends.length > 6) {
      const firstActiveIdx = monthlyTrends.findIndex((b) => b.revenue > 0 || b.expenses > 0);
      const minStartIdx = monthlyTrends.length - 6;
      const startIdx = firstActiveIdx === -1 ? minStartIdx : Math.min(firstActiveIdx, minStartIdx);
      monthlyTrends = monthlyTrends.slice(Math.max(0, startIdx));
    }

    // Compute accurate current vs previous month income delta for dashboard insight message
    const curMonthStart = new Date(Date.UTC(curYear, curMonth, 1, 0, 0, 0, 0));
    const curMonthEnd = new Date(Date.UTC(curYear, curMonth + 1, 0, 23, 59, 59, 999));
    const prevMonthStart = new Date(Date.UTC(curYear, curMonth - 1, 1, 0, 0, 0, 0));
    const prevMonthEnd = new Date(Date.UTC(curYear, curMonth, 0, 23, 59, 59, 999));

    const [curMonthIncomeAgg, prevMonthIncomeAgg] = await Promise.all([
      CropSale.aggregate([
        { $match: { farmer: farmerId, saleDate: { $gte: curMonthStart, $lte: curMonthEnd } } },
        { $group: { _id: null, total: { $sum: '$totalRevenue' } } },
      ]),
      CropSale.aggregate([
        { $match: { farmer: farmerId, saleDate: { $gte: prevMonthStart, $lte: prevMonthEnd } } },
        { $group: { _id: null, total: { $sum: '$totalRevenue' } } },
      ]),
    ]);

    const currentMonthIncome = curMonthIncomeAgg[0]?.total || 0;
    const previousMonthIncome = prevMonthIncomeAgg[0]?.total || 0;
    const rangeTotalIncome = monthlyTrends.reduce((sum, item) => sum + (item.revenue || 0), 0);
    const rangeTotalExpense = monthlyTrends.reduce((sum, item) => sum + (item.expenses || 0), 0);

    const chartMeta = {
      range: activeRange,
      totalIncome: rangeTotalIncome,
      totalExpense: rangeTotalExpense,
      currentMonthIncome,
      previousMonthIncome,
      incomeDelta: currentMonthIncome - previousMonthIncome,
    };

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
        cropName: s.cropName || '',
        quantity: s.quantity || 0,
        unit: s.unit || 'quintal',
        buyerName: s.buyerName || '',
        amount: s.totalRevenue,
        date: s.saleDate,
        details: `${s.quantity} ${s.unit} to ${s.buyerName || 'Buyer'}`,
        isPositive: true,
      })),
      ...recentExpenses.map((e) => ({
        type: 'expense',
        title: `Expense: ${e.category.toUpperCase()}`,
        category: e.category || 'other',
        cropName: e.cropName || '',
        description: e.description || e.vendor || '',
        amount: e.amount,
        date: e.date,
        details: `${e.cropName} - ${e.description || e.vendor || 'Farm input'}`,
        isPositive: false,
      })),
      ...recentPayments.map((p) => ({
        type: 'payment',
        title: `Wage Payout: ${p.worker ? p.worker.name : 'Worker'}`,
        workerName: p.worker ? p.worker.name : 'Worker',
        paymentMode: p.paymentMode || 'cash',
        referenceNumber: p.referenceNumber || '',
        amount: p.amount,
        date: p.date,
        details: `Paid via ${p.paymentMode.toUpperCase()}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}`,
        isPositive: false,
      })),
    ]
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 8);

    // 12. My Farm Compact Overview (strictly scoped to authenticated farmer)
    const farmerCrops = await Crop.find({ farmer: farmerId })
      .sort({ expectedHarvestDate: 1, date: -1 })
      .lean();

    const activeStatuses = new Set(['sown', 'growing', 'harvesting']);
    const activeCropRecords = farmerCrops.filter((c) => activeStatuses.has(c.status));
    const activeCropNames = [...new Set(activeCropRecords.map((c) => c.cropName).filter(Boolean))];
    const cropsAreaTotal = activeCropRecords.reduce((sum, c) => sum + (Number(c.areaAcres) || 0), 0);
    const profileArea = Number(req.user.farmSizeAcres) || 0;
    const farmSizeAcres =
      profileArea > 0
        ? Math.round(profileArea * 100) / 100
        : Math.round(cropsAreaTotal * 100) / 100;

    const todayStart = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const nextHarvestCrop = activeCropRecords
      .filter((c) => c.expectedHarvestDate && new Date(c.expectedHarvestDate) >= todayStart)
      .sort((a, b) => new Date(a.expectedHarvestDate) - new Date(b.expectedHarvestDate))[0];

    const nextPlannedCrop = farmerCrops
      .filter((c) => c.status === 'planned')
      .sort((a, b) => new Date(a.date || a.sowingDate) - new Date(b.date || b.sowingDate))[0];

    let upcomingTask = null;
    if (nextHarvestCrop) {
      upcomingTask = {
        kind: 'harvest',
        cropName: nextHarvestCrop.cropName,
        date: nextHarvestCrop.expectedHarvestDate,
      };
    } else if (nextPlannedCrop) {
      upcomingTask = {
        kind: 'sowing',
        cropName: nextPlannedCrop.cropName,
        date: nextPlannedCrop.date || nextPlannedCrop.sowingDate,
      };
    }

    const farmOverview = {
      farmName: req.user.farmName || '',
      farmSizeAcres,
      activeCrops: activeCropNames,
      activeCropsCount: activeCropRecords.length,
      totalSales: totalRevenue,
      upcomingTask,
    };

    // Pending worker attendance/salary correction requests
    const pendingCorrectionsCount = await CorrectionRequest.countDocuments({
      farmer: farmerId,
      status: 'pending',
    });

    res.setHeader('Cache-Control', 'private, no-store');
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
        chartMeta,
        categoryBreakdown: fullExpenseCategories,
        cropSalesBreakdown,
      },
      recentActivity,
      farmOverview,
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

    // Filter valid worker accounts (supports both Worker-only and Dual-role accounts)
    let validConnections = connections.filter((c) => hasWorkerRole(c.worker));

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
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

    let validConnections = connections.filter((c) => hasWorkerRole(c.worker));

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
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
      _id: { $ne: req.user._id },
      $or: [{ role: 'worker' }, { roles: 'worker' }],
      $and: [
        {
          $or: [
            { name: searchRegex },
            { email: searchRegex },
          ],
        },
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

    if (worker._id.equals(farmerId)) {
      return res.status(400).json({
        success: false,
        message: 'You cannot invite your own account as a worker on your own farm.',
      });
    }

    if (!hasWorkerRole(worker)) {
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
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid connection ID' });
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
    return sendRouteError(res, error, 'Error approving connection request');
  }
});

// POST /api/farmer/workers/connections/:id/reject - Reject pending worker connection request
router.post('/workers/connections/:id/reject', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid connection ID' });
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
    return sendRouteError(res, error, 'Error rejecting connection request');
  }
});

// POST /api/farmer/workers/:id/revoke - Farmers can revoke worker access at any time
router.post('/workers/:id/revoke', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid worker ID' });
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
    return sendRouteError(res, error, 'Error revoking worker access');
  }
});

// POST /api/farmer/workers/:id/reconnect - Restore access for a revoked worker
router.post('/workers/:id/reconnect', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid worker ID' });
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
    return sendRouteError(res, error, 'Error reconnecting worker');
  }
});

// GET /api/farmer/workers/:id/history - Comprehensive historical audit trail for worker on THIS farm
router.get('/workers/:id/history', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const workerId = req.params.id;

    const worker = await User.findById(workerId).lean();
    if (!hasWorkerRole(worker)) {
      return res.status(404).json({
        success: false,
        message: 'Worker not found',
      });
    }

    const isConnected = await isWorkerConnected(farmerId, workerId);
    const connection = await WorkerConnection.findOne({ farmer: farmerId, worker: workerId }).lean();
    const hasHistoryAccess = isConnected || (connection && ['approved', 'revoked'].includes(connection.status));

    if (!hasHistoryAccess) {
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
    if (!hasWorkerRole(worker)) {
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
    if (!hasWorkerRole(worker)) {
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

    if (!hasWorkerRole(existingUser)) {
      return res.status(400).json({
        success: false,
        message: `The account with email ${cleanEmail} is a registered farmer, not a worker.`,
      });
    }

    if (existingUser._id.equals(req.user._id)) {
      return res.status(400).json({
        success: false,
        message: 'You cannot add your own account as a worker on your own farm.',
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
    if (!hasWorkerRole(worker)) {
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
      const safeSearch = escapeRegex(search);
      query.$or = [
        { cropName: new RegExp(safeSearch, 'i') },
        { variety: new RegExp(safeSearch, 'i') },
        { fieldLocation: new RegExp(safeSearch, 'i') },
        { notes: new RegExp(safeSearch, 'i') },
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

    if (areaAcres !== undefined && areaAcres !== '' && (Number.isNaN(Number(areaAcres)) || Number(areaAcres) < 0)) {
      return res.status(400).json({
        success: false,
        message: 'Area in acres cannot be negative',
      });
    }

    if (
      estimatedYieldQuintals !== undefined &&
      estimatedYieldQuintals !== '' &&
      (Number.isNaN(Number(estimatedYieldQuintals)) || Number(estimatedYieldQuintals) < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Estimated yield cannot be negative',
      });
    }

    const cropRecordDate = date ? new Date(date) : (sowingDate ? new Date(sowingDate) : new Date());

    const crop = await Crop.create({
      farmer: req.user._id,
      cropName: cropName.trim(),
      variety: variety ? variety.trim() : '',
      season: season || 'kharif',
      areaAcres: areaAcres !== undefined && areaAcres !== '' ? Number(areaAcres) : 1,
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
    return sendRouteError(res, error, 'Error creating crop record');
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
    if (areaAcres !== undefined && areaAcres !== '') {
      const parsedArea = Number(areaAcres);
      if (Number.isNaN(parsedArea) || parsedArea < 0) {
        return res.status(400).json({ success: false, message: 'Area in acres cannot be negative' });
      }
      crop.areaAcres = parsedArea;
    }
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
    return sendRouteError(res, error, 'Error updating crop record');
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
    return sendRouteError(res, error, 'Error deleting crop record');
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
    const { workerId, date, status, hoursWorked, customWageRate, cropField, activity, notes, clientTxId, resolveConflict } = req.body;

    if (!workerId || !date || !status) {
      return res.status(400).json({
        success: false,
        message: 'Worker, date, and attendance status are required',
      });
    }
    if (!['present', 'half_day', 'absent', 'overtime'].includes(String(status))) {
      return res.status(400).json({
        success: false,
        message: `Invalid attendance status "${status}". Allowed: present, half_day, absent, overtime.`,
      });
    }

    // 1. Idempotency Check: if clientTxId exists and is already stored, return existing
    if (clientTxId) {
      const existingByTx = await Attendance.findOne({ farmer: req.user._id, clientTxId }).populate(
        'worker',
        'name email phone specialization dailyWageRate'
      );
      if (existingByTx) {
        return res.status(200).json({
          success: true,
          message: `Attendance already recorded (idempotent duplicate prevented)`,
          attendance: existingByTx,
          idempotent: true,
        });
      }
    }

    // Verify worker belongs to this farmer via approved connection or legacy assignment
    const worker = await User.findById(workerId);
    if (!hasWorkerRole(worker)) {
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

    // Format date consistently across IST Localhost and UTC Vercel serverless
    const rawDateStr = String(date).trim();
    let isoDay = null;
    let attendanceDate;
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDateStr)) {
      isoDay = rawDateStr;
      attendanceDate = new Date(`${isoDay}T09:00:00.000+05:30`);
    } else {
      attendanceDate = new Date(date);
      if (!Number.isNaN(attendanceDate.getTime())) {
        isoDay = new Date(attendanceDate.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
      }
    }
    if (!isoDay || Number.isNaN(attendanceDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid attendance date format' });
    }

    const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
    if (isoDay > todayIst) {
      return res.status(400).json({ success: false, message: 'Cannot record attendance for a future date' });
    }

    // 2. Conflict Detection: Check if attendance for this worker on this IST calendar day already exists
    const startOfDay = new Date(`${isoDay}T00:00:00.000+05:30`);
    const endOfDay = new Date(`${isoDay}T23:59:59.999+05:30`);

    const existingDateRecord = await Attendance.findOne({
      farmer: req.user._id,
      worker: worker._id,
      date: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingDateRecord) {
      if (resolveConflict === 'overwrite' || resolveConflict === 'update') {
        existingDateRecord.status = status;
        existingDateRecord.hoursWorked = actualHours;
        existingDateRecord.wageRate = wageRate;
        existingDateRecord.dailyWage = calculatedWage;
        if (cropField) existingDateRecord.cropField = cropField.trim();
        if (activity) existingDateRecord.activity = activity.trim();
        if (notes) existingDateRecord.notes = notes.trim();
        if (clientTxId) existingDateRecord.clientTxId = clientTxId;
        await existingDateRecord.save();

        const populated = await Attendance.findById(existingDateRecord._id).populate(
          'worker',
          'name email phone specialization dailyWageRate'
        );
        return res.status(200).json({
          success: true,
          message: `Attendance updated for ${worker.name} (conflict resolved: overwritten)`,
          attendance: populated,
          resolved: true,
        });
      } else if (resolveConflict === 'keep_server') {
        const populated = await Attendance.findById(existingDateRecord._id).populate(
          'worker',
          'name email phone specialization dailyWageRate'
        );
        return res.status(200).json({
          success: true,
          message: `Kept existing server attendance for ${worker.name}`,
          attendance: populated,
          resolved: true,
        });
      } else if (resolveConflict === 'save_copy') {
        // Proceed with creating new record below
      } else {
        // Check if values are identical
        const isIdentical =
          existingDateRecord.status === status &&
          existingDateRecord.dailyWage === calculatedWage &&
          existingDateRecord.hoursWorked === actualHours;

        if (isIdentical) {
          if (clientTxId && !existingDateRecord.clientTxId) {
            existingDateRecord.clientTxId = clientTxId;
            await existingDateRecord.save();
          }
          const populated = await Attendance.findById(existingDateRecord._id).populate(
            'worker',
            'name email phone specialization dailyWageRate'
          );
          return res.status(200).json({
            success: true,
            message: `Identical attendance already exists for ${worker.name}`,
            attendance: populated,
            idempotent: true,
          });
        }

        // Distinct conflict detected: do not overwrite silently!
        return res.status(409).json({
          success: false,
          conflict: true,
          conflictType: 'attendance_conflict',
          message: `Conflict: Attendance for "${worker.name}" on ${attendanceDate.toISOString().slice(0, 10)} already exists (${existingDateRecord.status.toUpperCase()}, ₹${existingDateRecord.dailyWage}).`,
          existingRecord: existingDateRecord,
          pendingRecord: {
            workerId: worker._id,
            workerName: worker.name,
            date,
            status,
            hoursWorked: actualHours,
            wageRate,
            dailyWage: calculatedWage,
            cropField: cropField ? cropField.trim() : 'General Farm',
            activity: activity ? activity.trim() : 'Farm Labor',
            notes: notes ? notes.trim() : '',
            clientTxId,
          },
        });
      }
    }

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
      clientTxId: clientTxId || undefined,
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
    console.error('[Farmer Attendance POST Error]', {
      farmerId: req.user?._id?.toString(),
      workerId: req.body?.workerId,
      date: req.body?.date,
      status: req.body?.status,
      message: error.message,
    });
    return sendRouteError(res, error, 'Error recording attendance');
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

    if (date) {
      const parsedDate = new Date(date);
      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid attendance date format' });
      }
      const editIsoDay = /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())
        ? String(date).trim()
        : new Date(parsedDate.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
      const todayIstEdit = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
      if (editIsoDay > todayIstEdit) {
        return res.status(400).json({ success: false, message: 'Cannot record attendance for a future date' });
      }
      attendance.date = parsedDate;
    }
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
    return sendRouteError(res, error, 'Error updating attendance record');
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
    return sendRouteError(res, error, 'Error deleting attendance record');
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
    const { workerId, amount, date, paymentMode, referenceNumber, notes, clientTxId } = req.body;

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

    // Idempotency Check: if clientTxId exists and is already stored, return existing record cleanly
    if (clientTxId && String(clientTxId).trim()) {
      const cleanTxId = String(clientTxId).trim();
      const existingByTx = await Payment.findOne({ farmer: req.user._id, clientTxId: cleanTxId }).populate(
        'worker',
        'name email phone specialization'
      );
      if (existingByTx) {
        return res.status(200).json({
          success: true,
          message: 'Payment already recorded (idempotent duplicate prevented)',
          payment: existingByTx,
          idempotent: true,
        });
      }
    }

    const worker = await User.findById(workerId);
    if (!hasWorkerRole(worker)) {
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
      clientTxId: clientTxId && String(clientTxId).trim() ? String(clientTxId).trim() : undefined,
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
      query.cropName = new RegExp(escapeRegex(cropName), 'i');
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      query.$or = [
        { cropName: new RegExp(safeSearch, 'i') },
        { vendor: new RegExp(safeSearch, 'i') },
        { description: new RegExp(safeSearch, 'i') },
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
    const { cropName, category, amount, date, vendor, description, paymentMode, clientTxId, resolveConflict } = req.body;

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

    // 1. Idempotency Check: if clientTxId exists and is already stored, return existing
    if (clientTxId) {
      const existingByTx = await CropExpense.findOne({ farmer: req.user._id, clientTxId });
      if (existingByTx) {
        return res.status(200).json({
          success: true,
          message: `Expense already recorded (idempotent duplicate prevented)`,
          expense: existingByTx,
          idempotent: true,
        });
      }
    }

    const expDate = date ? new Date(date) : new Date();

    // 2. Conflict Detection: Check if an expense with same date, category, cropName & vendor already exists
    const startOfDay = new Date(expDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(expDate);
    endOfDay.setHours(23, 59, 59, 999);

    const existingExpense = await CropExpense.findOne({
      farmer: req.user._id,
      cropName: cropName ? cropName.trim() : 'General Farm',
      category,
      vendor: vendor ? vendor.trim() : '',
      date: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingExpense) {
      if (resolveConflict === 'overwrite') {
        existingExpense.amount = Number(amount);
        if (description !== undefined) existingExpense.description = description.trim();
        if (paymentMode) existingExpense.paymentMode = paymentMode;
        if (clientTxId) existingExpense.clientTxId = clientTxId;
        await existingExpense.save();

        return res.status(200).json({
          success: true,
          message: `Expense updated (conflict resolved: overwritten)`,
          expense: existingExpense,
          resolved: true,
        });
      } else if (resolveConflict === 'keep_server') {
        return res.status(200).json({
          success: true,
          message: `Kept existing server expense`,
          expense: existingExpense,
          resolved: true,
        });
      } else if (resolveConflict === 'save_copy') {
        // Proceed to create new expense below
      } else {
        const isIdentical =
          existingExpense.amount === Number(amount) &&
          existingExpense.paymentMode === (paymentMode || 'cash');

        if (isIdentical) {
          if (clientTxId && !existingExpense.clientTxId) {
            existingExpense.clientTxId = clientTxId;
            await existingExpense.save();
          }
          return res.status(200).json({
            success: true,
            message: `Identical expense already exists`,
            expense: existingExpense,
            idempotent: true,
          });
        }

        // Conflict: Different amount or details for same vendor & category on same date!
        return res.status(409).json({
          success: false,
          conflict: true,
          conflictType: 'expense_conflict',
          message: `Conflict: Expense for "${category}" (${existingExpense.cropName || 'General Farm'}) on ${expDate.toISOString().slice(0, 10)} already exists with amount ₹${existingExpense.amount}.`,
          existingRecord: existingExpense,
          pendingRecord: {
            cropName: cropName ? cropName.trim() : 'General Farm',
            category,
            amount: Number(amount),
            date: expDate,
            vendor: vendor ? vendor.trim() : '',
            description: description ? description.trim() : '',
            paymentMode: paymentMode || 'cash',
            clientTxId,
          },
        });
      }
    }

    const expense = await CropExpense.create({
      farmer: req.user._id,
      cropName: cropName ? cropName.trim() : 'General Farm',
      category,
      amount: Number(amount),
      date: expDate,
      vendor: vendor ? vendor.trim() : '',
      description: description ? description.trim() : '',
      paymentMode: paymentMode || 'cash',
      clientTxId: clientTxId || undefined,
    });

    res.status(201).json({
      success: true,
      message: `Expense of ₹${amount} recorded for ${expense.category}`,
      expense,
    });
  } catch (error) {
    return sendRouteError(res, error, 'Error creating expense record');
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
    return sendRouteError(res, error, 'Error updating expense record');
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
    return sendRouteError(res, error, 'Error deleting expense record');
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
      query.cropName = new RegExp(escapeRegex(cropName.trim()), 'i');
    }

    if (buyerName && buyerName.trim()) {
      query.buyerName = new RegExp(escapeRegex(buyerName.trim()), 'i');
    }

    if (paymentStatus && paymentStatus.trim()) {
      query.paymentStatus = paymentStatus.trim();
    }

    if (search && search.trim()) {
      const s = escapeRegex(search.trim());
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

    const magicCheck = validateFileMagicBytes(req.file.buffer, req.file.mimetype);
    if (!magicCheck.valid) {
      return res.status(400).json({
        success: false,
        message: `Security validation failed: ${magicCheck.reason}`,
      });
    }

    try {
      const fileHash = calculateFileHash(req.file.buffer);

      // 1. Exact Duplicate Detection Check (by SHA-256 file hash for this farmer)
      let duplicateDetection = {
        isDuplicate: false,
        duplicateType: null,
        matchReason: '',
        message: '',
        existingReceipt: null,
      };

      if (fileHash) {
        const existingExact = await CropSale.findOne({
          farmer: req.user._id,
          receiptHash: fileHash,
        }).lean();

        if (existingExact) {
          duplicateDetection = {
            isDuplicate: true,
            duplicateType: 'exact',
            matchReason: 'Exact SHA-256 file hash match',
            message: `Exact duplicate receipt detected! This exact receipt file was already saved for "${existingExact.cropName}" on ${existingExact.saleDate ? new Date(existingExact.saleDate).toISOString().slice(0, 10) : 'earlier date'} (₹${existingExact.totalRevenue}).`,
            existingReceipt: {
              saleId: existingExact._id,
              cropName: existingExact.cropName,
              variety: existingExact.variety || '',
              saleDate: existingExact.saleDate ? new Date(existingExact.saleDate).toISOString().slice(0, 10) : '',
              quantity: existingExact.quantity,
              unit: existingExact.unit,
              unitPrice: existingExact.unitPrice,
              totalRevenue: existingExact.totalRevenue,
              buyerName: existingExact.buyerName,
              receiptNumber: existingExact.receiptNumber || '',
              receiptOriginalName: existingExact.receiptOriginalName || '',
              receiptUrl: existingExact.receiptUrl || '',
            },
          };
        }
      }

      const ext = path.extname(req.file.originalname).toLowerCase();
      const cleanBase = path.basename(req.file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 30);
      const uniqueName = `receipt_${req.user._id}_${Date.now()}_${cleanBase}${ext}`;

      // 2. Store in MongoDB GridFS bucket 'receipts'
      const gridfsDoc = await uploadReceiptToGridFS({
        buffer: req.file.buffer,
        filename: uniqueName,
        mimetype: req.file.mimetype,
        farmerId: req.user._id,
        originalName: req.file.originalname,
        size: req.file.size,
        fileHash,
      });

      // 3. Extract OCR data using buffer directly
      const extracted = await extractReceiptData(req.file.buffer, req.file.mimetype, req.file.originalname);

      // 4. Possible/Similar Duplicate Detection Check (if not already exact duplicate)
      if (!duplicateDetection.isDuplicate) {
        // A. Match by receiptNumber if extracted and non-empty
        if (extracted.receiptNumber && extracted.receiptNumber.trim()) {
          const existingByNum = await CropSale.findOne({
            farmer: req.user._id,
            receiptNumber: extracted.receiptNumber.trim(),
          }).lean();

          if (existingByNum) {
            duplicateDetection = {
              isDuplicate: true,
              duplicateType: 'similar',
              matchReason: `Matching Receipt #${extracted.receiptNumber.trim()}`,
              message: `Possible duplicate detected: Receipt #${extracted.receiptNumber.trim()} matches an existing record for "${existingByNum.cropName}" on ${existingByNum.saleDate ? new Date(existingByNum.saleDate).toISOString().slice(0, 10) : 'earlier date'} (₹${existingByNum.totalRevenue}).`,
              existingReceipt: {
                saleId: existingByNum._id,
                cropName: existingByNum.cropName,
                variety: existingByNum.variety || '',
                saleDate: existingByNum.saleDate ? new Date(existingByNum.saleDate).toISOString().slice(0, 10) : '',
                quantity: existingByNum.quantity,
                unit: existingByNum.unit,
                unitPrice: existingByNum.unitPrice,
                totalRevenue: existingByNum.totalRevenue,
                buyerName: existingByNum.buyerName,
                receiptNumber: existingByNum.receiptNumber || '',
                receiptOriginalName: existingByNum.receiptOriginalName || '',
                receiptUrl: existingByNum.receiptUrl || '',
              },
            };
          }
        }

        // B. Match by extracted details (same crop, saleDate, and buyer or amount)
        if (!duplicateDetection.isDuplicate && extracted.cropName && extracted.saleDate) {
          const sDate = new Date(extracted.saleDate);
          if (!isNaN(sDate.getTime())) {
            const startOfDay = new Date(sDate);
            startOfDay.setHours(0, 0, 0, 0);
            const endOfDay = new Date(sDate);
            endOfDay.setHours(23, 59, 59, 999);

            const queryOr = [];
            if (extracted.totalRevenue) queryOr.push({ totalRevenue: extracted.totalRevenue });
            if (extracted.buyerName) queryOr.push({ buyerName: extracted.buyerName });

            if (queryOr.length > 0) {
              const existingSimilar = await CropSale.findOne({
                farmer: req.user._id,
                cropName: extracted.cropName,
                saleDate: { $gte: startOfDay, $lte: endOfDay },
                $or: queryOr,
              }).lean();

              if (existingSimilar) {
                duplicateDetection = {
                  isDuplicate: true,
                  duplicateType: 'similar',
                  matchReason: 'Matching Crop, Sale Date, and Buyer/Amount',
                  message: `Possible duplicate detected: A sale for "${existingSimilar.cropName}" on ${extracted.saleDate} with matching details (₹${existingSimilar.totalRevenue}) already exists.`,
                  existingReceipt: {
                    saleId: existingSimilar._id,
                    cropName: existingSimilar.cropName,
                    variety: existingSimilar.variety || '',
                    saleDate: existingSimilar.saleDate ? new Date(existingSimilar.saleDate).toISOString().slice(0, 10) : '',
                    quantity: existingSimilar.quantity,
                    unit: existingSimilar.unit,
                    unitPrice: existingSimilar.unitPrice,
                    totalRevenue: existingSimilar.totalRevenue,
                    buyerName: existingSimilar.buyerName,
                    receiptNumber: existingSimilar.receiptNumber || '',
                    receiptOriginalName: existingSimilar.receiptOriginalName || '',
                    receiptUrl: existingSimilar.receiptUrl || '',
                  },
                };
              }
            }
          }
        }
      }

      const receiptUrl = `/api/farmer/sales/receipts/${gridfsDoc._id}`;

      res.json({
        success: true,
        message: duplicateDetection.isDuplicate
          ? (duplicateDetection.duplicateType === 'exact'
              ? 'Warning: Exact duplicate receipt detected!'
              : 'Warning: Possible duplicate receipt detected!')
          : 'Receipt scanned and data extracted successfully!',
        fileHash,
        receipt: {
          fileId: gridfsDoc._id,
          receiptFileId: gridfsDoc._id,
          url: receiptUrl,
          filename: gridfsDoc.filename,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          size: req.file.size,
          fileHash,
        },
        extracted,
        duplicateDetection,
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
      res.setHeader('X-Content-Type-Options', 'nosniff');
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
    res.setHeader('X-Content-Type-Options', 'nosniff');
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
      receiptHash,
      receiptNumber,
      confirmDuplicate,
      ocrExtracted,
      ocrData,
      clientTxId,
      isDraft,
      resolveConflict,
    } = req.body;

    if (!cropName || !quantity || !unitPrice) {
      return res.status(400).json({
        success: false,
        message: 'Crop name, quantity, and unit price are required',
      });
    }

    // 1. Idempotency Check: if clientTxId exists and is already stored, return existing
    if (clientTxId) {
      const existingByTx = await CropSale.findOne({ farmer: req.user._id, clientTxId });
      if (existingByTx) {
        return res.status(200).json({
          success: true,
          message: `Crop sale already recorded (idempotent duplicate prevented)`,
          sale: existingByTx,
          idempotent: true,
        });
      }
    }

    // 1b. Duplicate Receipt Pre-Save Checks (Never overwrite or silently discard receipts)
    const isConfirmDuplicate = (confirmDuplicate === true || confirmDuplicate === 'true');

    if (receiptHash && !isConfirmDuplicate) {
      const existingByHash = await CropSale.findOne({
        farmer: req.user._id,
        receiptHash: receiptHash.trim(),
      }).lean();

      if (existingByHash) {
        return res.status(409).json({
          success: false,
          conflict: true,
          isDuplicate: true,
          duplicateType: 'exact',
          message: `Duplicate Receipt: An identical receipt file was already saved for "${existingByHash.cropName}" on ${existingByHash.saleDate ? new Date(existingByHash.saleDate).toISOString().slice(0, 10) : 'earlier date'} (₹${existingByHash.totalRevenue}).`,
          existingRecord: existingByHash,
          existingReceipt: {
            saleId: existingByHash._id,
            cropName: existingByHash.cropName,
            variety: existingByHash.variety || '',
            saleDate: existingByHash.saleDate ? new Date(existingByHash.saleDate).toISOString().slice(0, 10) : '',
            quantity: existingByHash.quantity,
            unit: existingByHash.unit,
            unitPrice: existingByHash.unitPrice,
            totalRevenue: existingByHash.totalRevenue,
            buyerName: existingByHash.buyerName,
            receiptNumber: existingByHash.receiptNumber || '',
            receiptUrl: existingByHash.receiptUrl || '',
          },
        });
      }
    }

    if (receiptNumber && receiptNumber.trim() && !isConfirmDuplicate) {
      const existingByNum = await CropSale.findOne({
        farmer: req.user._id,
        receiptNumber: receiptNumber.trim(),
      }).lean();

      if (existingByNum) {
        return res.status(409).json({
          success: false,
          conflict: true,
          isDuplicate: true,
          duplicateType: 'similar',
          message: `Duplicate Receipt: Receipt #${receiptNumber.trim()} already exists for "${existingByNum.cropName}" on ${existingByNum.saleDate ? new Date(existingByNum.saleDate).toISOString().slice(0, 10) : 'earlier date'} (₹${existingByNum.totalRevenue}).`,
          existingRecord: existingByNum,
          existingReceipt: {
            saleId: existingByNum._id,
            cropName: existingByNum.cropName,
            variety: existingByNum.variety || '',
            saleDate: existingByNum.saleDate ? new Date(existingByNum.saleDate).toISOString().slice(0, 10) : '',
            quantity: existingByNum.quantity,
            unit: existingByNum.unit,
            unitPrice: existingByNum.unitPrice,
            totalRevenue: existingByNum.totalRevenue,
            buyerName: existingByNum.buyerName,
            receiptNumber: existingByNum.receiptNumber || '',
            receiptUrl: existingByNum.receiptUrl || '',
          },
        });
      }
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

    const sDate = saleDate ? new Date(saleDate) : new Date();

    // 2. Conflict Detection: Check if a sale on the same date with same crop and buyer exists
    const startOfDay = new Date(sDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(sDate);
    endOfDay.setHours(23, 59, 59, 999);

    const existingSale = await CropSale.findOne({
      farmer: req.user._id,
      cropName: cropName.trim(),
      buyerName: buyerName ? buyerName.trim() : '',
      saleDate: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingSale && !isConfirmDuplicate) {
      if (resolveConflict === 'overwrite') {
        existingSale.quantity = qty;
        existingSale.unit = unit || 'quintal';
        existingSale.unitPrice = price;
        existingSale.totalRevenue = finalRevenue;
        existingSale.paymentStatus = paymentStatus || 'received';
        existingSale.amountReceived = received;
        if (notes !== undefined) existingSale.notes = notes.trim();
        if (clientTxId) existingSale.clientTxId = clientTxId;
        if (isDraft !== undefined) existingSale.isDraft = Boolean(isDraft);
        await existingSale.save();

        return res.status(200).json({
          success: true,
          message: `Crop sale updated (conflict resolved: overwritten)`,
          sale: existingSale,
          resolved: true,
        });
      } else if (resolveConflict === 'keep_server') {
        return res.status(200).json({
          success: true,
          message: `Kept existing server crop sale`,
          sale: existingSale,
          resolved: true,
        });
      } else if (resolveConflict === 'save_copy') {
        // Proceed to create new sale below
      } else {
        const isIdentical =
          existingSale.quantity === qty &&
          existingSale.unitPrice === price &&
          existingSale.paymentStatus === (paymentStatus || 'received');

        if (isIdentical) {
          if (clientTxId && !existingSale.clientTxId) {
            existingSale.clientTxId = clientTxId;
            await existingSale.save();
          }
          return res.status(200).json({
            success: true,
            message: `Identical crop sale already exists`,
            sale: existingSale,
            idempotent: true,
          });
        }

        // Conflict: Different quantity, price or paymentStatus on same date!
        return res.status(409).json({
          success: false,
          conflict: true,
          conflictType: 'sale_conflict',
          message: `Conflict: Sale for "${cropName}" to "${buyerName || 'Mandi'}" on ${sDate.toISOString().slice(0, 10)} already exists with ${existingSale.quantity} ${existingSale.unit} at ₹${existingSale.unitPrice}.`,
          existingRecord: existingSale,
          pendingRecord: {
            cropName: cropName.trim(),
            variety: variety ? variety.trim() : '',
            saleDate: sDate,
            quantity: qty,
            unit: unit || 'quintal',
            unitPrice: price,
            totalRevenue: finalRevenue,
            buyerName: buyerName ? buyerName.trim() : '',
            paymentStatus: paymentStatus || 'received',
            amountReceived: received,
            notes: notes ? notes.trim() : '',
            clientTxId,
            isDraft: Boolean(isDraft),
          },
        });
      }
    }

    let finalReceiptFileId = receiptFileId || null;
    if (!finalReceiptFileId && receiptUrl) {
      const match = String(receiptUrl).match(/\/receipts\/([a-f\d]{24})/i);
      if (match) finalReceiptFileId = match[1];
    }

    // Strict ownership verification: prevent linking another farmer's GridFS receipt ID
    if (finalReceiptFileId) {
      const ownedGridFile = await findReceiptFile(finalReceiptFileId);
      if (ownedGridFile && ownedGridFile.metadata?.farmerId && ownedGridFile.metadata.farmerId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Cannot attach a receipt belonging to another farm.',
        });
      }
    }

    const sale = await CropSale.create({
      farmer: req.user._id,
      cropName: cropName.trim(),
      variety: variety ? variety.trim() : '',
      harvestDate: harvestDate ? new Date(harvestDate) : null,
      saleDate: sDate,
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
      receiptHash: receiptHash ? receiptHash.trim() : '',
      receiptNumber: receiptNumber ? receiptNumber.trim() : '',
      ocrExtracted: Boolean(ocrExtracted),
      ocrData: ocrData || null,
      clientTxId: clientTxId || undefined,
      isDraft: Boolean(isDraft),
    });

    res.status(201).json({
      success: true,
      message: `Sale of ${cropName} recorded (Revenue: ₹${sale.totalRevenue})`,
      sale,
    });
  } catch (error) {
    return sendRouteError(res, error, 'Error recording crop sale');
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
    let requestedReceiptFileId = req.body.receiptFileId;
    if (requestedReceiptFileId === undefined && receiptUrl !== undefined && receiptUrl) {
      const match = String(receiptUrl).match(/\/receipts\/([a-f\d]{24})/i);
      if (match) requestedReceiptFileId = match[1];
    }
    if (requestedReceiptFileId) {
      const ownedGridFile = await findReceiptFile(requestedReceiptFileId);
      if (ownedGridFile && ownedGridFile.metadata?.farmerId && ownedGridFile.metadata.farmerId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Cannot attach a receipt belonging to another farm.',
        });
      }
    }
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
    return sendRouteError(res, error, 'Error updating crop sale');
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
    return sendRouteError(res, error, 'Error deleting sale record');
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
const compileFarmerReport = async (farmerId, query) => {
  const { period, startDate, endDate } = query;

  let rangeStart = new Date(2020, 0, 1);
  let rangeEnd = new Date(2099, 11, 31, 23, 59, 59, 999);
  let resolvedPeriod = period || 'season';
  let periodLabel = 'Current Season';

  if (startDate || endDate) {
    resolvedPeriod = 'custom';
    periodLabel = 'Custom Range';
    if (startDate) {
      rangeStart = new Date(startDate);
      rangeStart.setHours(0, 0, 0, 0);
    }
    if (endDate) {
      rangeEnd = new Date(endDate);
      rangeEnd.setHours(23, 59, 59, 999);
    }
  } else if (period === 'daily' || period === 'today') {
    resolvedPeriod = 'daily';
    periodLabel = 'Daily (Today)';
    rangeStart = new Date();
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd = new Date();
    rangeEnd.setHours(23, 59, 59, 999);
  } else if (period === 'yesterday') {
    resolvedPeriod = 'yesterday';
    periodLabel = 'Yesterday';
    const d = new Date();
    d.setDate(d.getDate() - 1);
    rangeStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    rangeEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  } else if (period === 'this_week' || period === 'week') {
    resolvedPeriod = 'this_week';
    periodLabel = 'This Week';
    const now = new Date();
    const diffToMonday = (now.getDay() + 6) % 7;
    rangeStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday, 0, 0, 0, 0);
    rangeEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  } else if (period === 'last_week') {
    resolvedPeriod = 'last_week';
    periodLabel = 'Last Week';
    const now = new Date();
    const diffToMonday = (now.getDay() + 6) % 7;
    const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday, 0, 0, 0, 0);
    rangeStart = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7, 0, 0, 0, 0);
    rangeEnd = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 1, 23, 59, 59, 999);
  } else if (period === 'monthly' || period === 'month' || period === 'this_month') {
    resolvedPeriod = 'monthly';
    periodLabel = 'Monthly (This Month)';
    const now = new Date();
    rangeStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  } else if (period === 'last_month') {
    resolvedPeriod = 'last_month';
    periodLabel = 'Last Month';
    const now = new Date();
    rangeStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    rangeEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  } else if (period === 'yearly' || period === 'year' || period === 'this_year') {
    resolvedPeriod = 'yearly';
    periodLabel = 'Yearly (This Year)';
    const now = new Date();
    rangeStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    rangeEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  } else if (period === '7days') {
    resolvedPeriod = '7days';
    periodLabel = 'Last 7 Days';
    rangeStart = new Date();
    rangeStart.setDate(rangeStart.getDate() - 7);
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd = new Date();
    rangeEnd.setHours(23, 59, 59, 999);
  } else if (period === '30days') {
    resolvedPeriod = '30days';
    periodLabel = 'Last 30 Days';
    rangeStart = new Date();
    rangeStart.setDate(rangeStart.getDate() - 30);
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd = new Date();
    rangeEnd.setHours(23, 59, 59, 999);
  } else if (period === 'season' || period === 'quarter') {
    resolvedPeriod = 'season';
    periodLabel = 'Current Season';
    rangeStart = new Date();
    rangeStart.setMonth(rangeStart.getMonth() - 4);
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd = new Date();
    rangeEnd.setHours(23, 59, 59, 999);
  } else if (period === 'all') {
    resolvedPeriod = 'all';
    periodLabel = 'All Time';
    rangeStart = new Date(2020, 0, 1);
    rangeEnd = new Date(2099, 11, 31, 23, 59, 59, 999);
  } else {
    // Default: season
    resolvedPeriod = 'season';
    periodLabel = 'Current Season';
    rangeStart = new Date();
    rangeStart.setMonth(rangeStart.getMonth() - 4);
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd = new Date();
    rangeEnd.setHours(23, 59, 59, 999);
  }

  const dateQuery = { $gte: rangeStart, $lte: rangeEnd };

  // Strict Farmer Scoping
  const [farmer, sales, expenses, attendance, payments, registeredCrops] = await Promise.all([
    User.findById(farmerId).select('name email farmName farmLocation location phone farmSize'),
    CropSale.find({ farmer: farmerId, saleDate: dateQuery }).sort({ saleDate: 1 }),
    CropExpense.find({ farmer: farmerId, date: dateQuery }).sort({ date: 1 }),
    Attendance.find({ farmer: farmerId, date: dateQuery }).populate('worker', 'name specialization phone'),
    Payment.find({ farmer: farmerId, date: dateQuery }).populate('worker', 'name phone'),
    Crop.find({ farmer: farmerId }),
  ]);

  // Financial Totals
  const totalSalesRevenue = sales.reduce((sum, s) => sum + (s.totalRevenue || 0), 0);
  const totalCropExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const totalWagesIncurred = attendance.reduce((sum, a) => sum + (a.dailyWage || 0), 0);
  const totalWagesPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const totalWagesPending = Math.max(0, totalWagesIncurred - totalWagesPaid);
  const totalCost = totalCropExpenses + totalWagesIncurred;
  const netProfit = totalSalesRevenue - totalCost;
  const isProfit = netProfit >= 0;
  const profitMargin = totalSalesRevenue > 0
    ? Number(((netProfit / totalSalesRevenue) * 100).toFixed(1))
    : (totalCost > 0 ? -100 : 0);

  // Crop-Wise Performance aggregation
  const cropMap = new Map();

  // Add registered crops
  registeredCrops.forEach((c) => {
    cropMap.set(c.cropName, {
      cropName: c.cropName,
      variety: c.variety || '',
      areaAcres: c.areaAcres || 0,
      season: c.season || '',
      quantitySold: 0,
      unit: 'quintal',
      salesRevenue: 0,
      cropExpenses: 0,
      salesCount: 0,
      expenseCount: 0,
    });
  });

  // Aggregate Sales per crop
  sales.forEach((s) => {
    if (!cropMap.has(s.cropName)) {
      cropMap.set(s.cropName, {
        cropName: s.cropName,
        variety: s.variety || '',
        areaAcres: 0,
        season: '',
        quantitySold: 0,
        unit: s.unit || 'quintal',
        salesRevenue: 0,
        cropExpenses: 0,
        salesCount: 0,
        expenseCount: 0,
      });
    }
    const item = cropMap.get(s.cropName);
    item.salesRevenue += (s.totalRevenue || 0);
    item.quantitySold += (s.quantity || 0);
    if (s.unit) item.unit = s.unit;
    item.salesCount += 1;
  });

  // Aggregate Expenses per crop
  expenses.forEach((e) => {
    const cName = e.cropName && e.cropName.trim() ? e.cropName.trim() : 'General Farm';
    if (!cropMap.has(cName)) {
      cropMap.set(cName, {
        cropName: cName,
        variety: '',
        areaAcres: 0,
        season: '',
        quantitySold: 0,
        unit: 'quintal',
        salesRevenue: 0,
        cropExpenses: 0,
        salesCount: 0,
        expenseCount: 0,
      });
    }
    const item = cropMap.get(cName);
    item.cropExpenses += (e.amount || 0);
    item.expenseCount += 1;
  });

  const cropPerformance = Array.from(cropMap.values())
    .filter((c) => c.salesRevenue > 0 || c.cropExpenses > 0 || c.quantitySold > 0)
    .map((c) => {
      const cropProfit = c.salesRevenue - c.cropExpenses;
      const margin = c.salesRevenue > 0
        ? Number(((cropProfit / c.salesRevenue) * 100).toFixed(1))
        : (c.cropExpenses > 0 ? -100 : 0);
      let status = 'breakeven';
      if (cropProfit > 0) status = 'profitable';
      else if (cropProfit < 0) status = 'loss';

      return {
        ...c,
        netProfit: cropProfit,
        profitMargin: margin,
        status,
      };
    })
    .sort((a, b) => b.salesRevenue - a.salesRevenue);

  // Legacy cropSummary
  const cropSummary = cropPerformance
    .filter((c) => c.salesRevenue > 0 || c.quantitySold > 0)
    .map((c) => ({
      cropName: c.cropName,
      revenue: c.salesRevenue,
      quantity: c.quantitySold,
      unit: c.unit,
    }));

  // Expense summary by category
  const expenseSummary = {};
  expenses.forEach((e) => {
    if (!expenseSummary[e.category]) expenseSummary[e.category] = 0;
    expenseSummary[e.category] += (e.amount || 0);
  });

  return {
    farmer: {
      name: farmer?.name || 'Farmer',
      farmName: farmer?.farmName || 'My Farm',
      phone: farmer?.phone || '',
      location: farmer?.farmLocation || farmer?.location || '',
      farmSize: farmer?.farmSize || 0,
    },
    period: resolvedPeriod,
    periodLabel,
    dateRange: { start: rangeStart, end: rangeEnd },
    metrics: {
      totalSalesRevenue,
      totalCropExpenses,
      totalWagesIncurred,
      totalWagesPaid,
      totalWagesPending,
      totalCost,
      netProfit,
      isProfit,
      profitMargin,
      salesCount: sales.length,
      expenseCount: expenses.length,
      workdaysCount: attendance.length,
      paymentsCount: payments.length,
    },
    cropPerformance,
    cropSummary,
    expenseSummary,
    sales,
    expenses,
    attendance,
    payments,
  };
};

const generateReportCSV = (reportData) => {
  const { farmer, periodLabel, dateRange, metrics, cropPerformance, expenseSummary, sales, expenses, attendance, payments } = reportData;
  const lines = [];

  // Header / Metadata
  lines.push(`"FARM FINANCIAL & PRODUCTION REPORT - ONE-CLICK FARM REPORT"`);
  lines.push(`"Farm Name:","${(farmer.farmName || '').replace(/"/g, '""')}"`);
  lines.push(`"Farmer Name:","${(farmer.name || '').replace(/"/g, '""')}"`);
  lines.push(`"Report Period:","${periodLabel}"`);
  lines.push(`"Date Range:","${new Date(dateRange.start).toLocaleDateString()} to ${new Date(dateRange.end).toLocaleDateString()}"`);
  lines.push(`"Generated On:","${new Date().toLocaleString()}"`);
  lines.push('');

  // 1. Executive Summary
  lines.push(`"EXECUTIVE FINANCIAL SUMMARY"`);
  lines.push(`"Metric","Amount (INR)","Notes"`);
  lines.push(`"Total Crop Sales",${metrics.totalSalesRevenue},"${metrics.salesCount} sale records"`);
  lines.push(`"Total Farm Expenses",${metrics.totalCropExpenses},"${metrics.expenseCount} expense entries"`);
  lines.push(`"Total Worker Wages Incurred",${metrics.totalWagesIncurred},"${metrics.workdaysCount} workdays"`);
  lines.push(`"Total Worker Wages Disbursed",${metrics.totalWagesPaid},"${metrics.paymentsCount} payouts"`);
  lines.push(`"Pending Wage Dues",${metrics.totalWagesPending},"Outstanding wages"`);
  lines.push(`"Total Operating Cost",${metrics.totalCost},"Crop Inputs + Worker Wages"`);
  lines.push(`"Net Operating Profit / Loss",${metrics.netProfit},"${metrics.isProfit ? 'PROFIT' : 'LOSS'}"`);
  lines.push(`"Net Profit Margin (%)",${metrics.profitMargin}%,"Revenue conversion rate"`);
  lines.push('');

  // 2. Crop-Wise Performance
  lines.push(`"CROP-WISE PERFORMANCE BREAKDOWN"`);
  lines.push(`"Crop Name","Quantity Sold","Unit","Sales Revenue (INR)","Crop Expenses (INR)","Net Profit / Loss (INR)","Margin (%)","Status"`);
  cropPerformance.forEach((c) => {
    lines.push(`"${c.cropName.replace(/"/g, '""')}",${c.quantitySold},"${c.unit}",${c.salesRevenue},${c.cropExpenses},${c.netProfit},${c.profitMargin}%,"${c.status.toUpperCase()}"`);
  });
  lines.push('');

  // 3. Operating Expense Breakdown
  lines.push(`"OPERATING EXPENSE CATEGORY BREAKDOWN"`);
  lines.push(`"Category","Cost (INR)","Percentage (%)"`);
  Object.entries(expenseSummary).forEach(([cat, amt]) => {
    const pct = metrics.totalCost > 0 ? ((amt / metrics.totalCost) * 100).toFixed(1) : 0;
    lines.push(`"${cat.toUpperCase()}",${amt},${pct}%`);
  });
  if (metrics.totalWagesIncurred > 0) {
    const wagePct = metrics.totalCost > 0 ? ((metrics.totalWagesIncurred / metrics.totalCost) * 100).toFixed(1) : 0;
    lines.push(`"WORKER_WAGES",${metrics.totalWagesIncurred},${wagePct}%`);
  }
  lines.push('');

  // 4. Detailed Sales Transactions
  lines.push(`"DETAILED CROP SALES LOG"`);
  lines.push(`"Date","Crop Name","Buyer","Quantity","Unit","Unit Price","Total Revenue","Payment Status"`);
  sales.forEach((s) => {
    const d = new Date(s.saleDate).toISOString().slice(0, 10);
    lines.push(`"${d}","${(s.cropName || '').replace(/"/g, '""')}","${(s.buyerName || '').replace(/"/g, '""')}",${s.quantity},"${s.unit}",${s.unitPrice},${s.totalRevenue},"${s.paymentStatus || 'received'}"`);
  });
  lines.push('');

  // 5. Detailed Expenses Log
  lines.push(`"DETAILED FARM EXPENSES LOG"`);
  lines.push(`"Date","Crop / Field","Category","Vendor","Amount (INR)","Payment Mode"`);
  expenses.forEach((e) => {
    const d = new Date(e.date).toISOString().slice(0, 10);
    lines.push(`"${d}","${(e.cropName || 'General Farm').replace(/"/g, '""')}","${e.category}","${(e.vendor || '').replace(/"/g, '""')}",${e.amount},"${e.paymentMode || 'cash'}"`);
  });
  lines.push('');

  // 6. Detailed Wages / Attendance Log
  lines.push(`"DETAILED WORKER ATTENDANCE & WAGES LOG"`);
  lines.push(`"Date","Worker Name","Status","Hours Worked","Wage Rate","Daily Wage (INR)"`);
  attendance.forEach((a) => {
    const d = new Date(a.date).toISOString().slice(0, 10);
    const wName = a.worker ? a.worker.name : 'Unknown Worker';
    lines.push(`"${d}","${wName.replace(/"/g, '""')}","${a.status}",${a.hoursWorked},${a.wageRate},${a.dailyWage}`);
  });
  lines.push('');

  // 7. Detailed Payment Disbursements Log
  lines.push(`"DETAILED WAGE DISBURSEMENTS LOG"`);
  lines.push(`"Date","Worker Name","Amount (INR)","Payment Mode","Notes"`);
  payments.forEach((p) => {
    const d = new Date(p.date).toISOString().slice(0, 10);
    const wName = p.worker ? p.worker.name : 'Unknown Worker';
    lines.push(`"${d}","${wName.replace(/"/g, '""')}",${p.amount},"${p.paymentMode || 'cash'}","${(p.notes || '').replace(/"/g, '""')}"`);
  });

  return lines.join('\n');
};

// GET /api/farmer/reports - Full Farm Financial & Production Report (JSON, CSV/Excel, or PDF)
router.get('/reports', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const reportData = await compileFarmerReport(farmerId, req.query);
    const fmt = String(req.query.format || 'json').toLowerCase();

    if (fmt === 'pdf') {
      const pdfTitle = req.query.title ? String(req.query.title).slice(0, 100) : `Farm Ledger ${reportData.periodLabel} Report`;
      const pdfBuffer = generateReportPDFBuffer(reportData, pdfTitle);
      const filename = `farm_report_${reportData.period}_${new Date().toISOString().slice(0, 10)}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(pdfBuffer);
    }

    if (fmt === 'csv' || fmt === 'excel') {
      const filename = `farm_report_${reportData.period}_${new Date().toISOString().slice(0, 10)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (req.query.lang === 'mr' || req.query.reportType) {
        const mrCsv = generateMarathiReportCSV(reportData, req.query.reportType || 'financial');
        return res.send(mrCsv);
      }
      const csvContent = generateReportCSV(reportData);
      return res.send('\uFEFF' + csvContent);
    }

    res.json({
      success: true,
      ...reportData,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error generating reports',
    });
  }
});

// GET /api/farmer/reports/export - Direct download endpoint (CSV/Excel or PDF)
router.get('/reports/export', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const reportData = await compileFarmerReport(farmerId, req.query);
    const fmt = String(req.query.format || 'csv').toLowerCase();

    if (fmt === 'pdf') {
      const pdfTitle = req.query.title ? String(req.query.title).slice(0, 100) : `Farm Ledger ${reportData.periodLabel} Report`;
      const pdfBuffer = generateReportPDFBuffer(reportData, pdfTitle);
      const filename = `farm_report_${reportData.period}_${new Date().toISOString().slice(0, 10)}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(pdfBuffer);
    }

    const filename = `farm_report_${reportData.period}_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    if (req.query.lang === 'mr' || req.query.reportType) {
      const mrCsv = generateMarathiReportCSV(reportData, req.query.reportType || 'financial');
      return res.send(mrCsv);
    }
    const csvContent = generateReportCSV(reportData);
    return res.send('\uFEFF' + csvContent);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error exporting report',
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
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid correction request ID' });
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
          await Attendance.findOneAndUpdate(
            { _id: correction.attendanceId, farmer: farmerId },
            {
              status: reqStatus,
              hoursWorked: actualHours,
              dailyWage: calculatedWage,
              notes: `Updated via approved correction request: ${correction.reason}`,
            }
          );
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
    return sendRouteError(res, error, 'Error reviewing correction request');
  }
});

// ==========================================
// 10. UNIFIED SMART FARM AI ASSISTANT 2.0 (Text + Voice + Action Drafts + History)
// ==========================================
const AssistantConversation = require('../models/AssistantConversation');
const { processAssistantQuery } = require('../utils/llmAssistant');
const { getFarmerDatabaseContext } = require('../utils/marathiAssistant');
const { executeConfirmedOperation, TOOL_REGISTRY } = require('../utils/assistantTools');

async function getOrCreateActiveConversation(farmerId) {
  let conv = await AssistantConversation.findOne({ farmer: farmerId, isActive: true }).sort({ updatedAt: -1 });
  if (!conv) {
    conv = await AssistantConversation.create({
      farmer: farmerId,
      isActive: true,
      title: 'शेतकरी संवाद',
      messages: [],
    });
  }
  return conv;
}

// POST /api/farmer/assistant/query - Unified handler for Text & Voice queries, follow-ups, daily summary & action drafts
router.post('/assistant/query', async (req, res) => {
  try {
    const {
      query,
      locationId,
      alertLocationMode,
      inputMode,
      lang,
      clientDate,
      history,
      forceAction,
    } = req.body || {};
    const farmerId = req.user._id;

    if (!query || typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({
        success: false,
        message: 'कृपया आपला प्रश्न किंवा व्यवहार बोला अथवा टाइप करा.',
      });
    }

    const cleanQuery = query.trim().slice(0, 600);
    const conv = await getOrCreateActiveConversation(farmerId);
    const dbHistory = Array.isArray(conv.messages) ? conv.messages.slice(-10) : [];
    const conversationHistory =
      dbHistory.length > 0 ? dbHistory : Array.isArray(history) ? history.slice(-8) : [];

    const result = await processAssistantQuery(farmerId, cleanQuery, req.user, {
      locationId,
      alertLocationMode,
      inputMode: inputMode === 'voice' ? 'voice' : 'text',
      lang,
      clientDate,
      conversationHistory,
      previousContext: conv.lastContext || null,
      pendingAction: conv.pendingAction || null,
      forceAction: forceAction === true,
    });

    // Save sanitized conversation turn strictly scoped to authenticated farmerId (zero raw audio stored)
    const normalizedMode = inputMode === 'voice' ? 'voice' : 'text';
    conv.messages.push({
      role: 'user',
      text: cleanQuery,
      inputMode: normalizedMode,
      lang: result.lang || 'mr',
      intent: result.intent || 'query',
      contextMeta: result.contextMeta || {},
      createdAt: new Date(),
    });
    conv.messages.push({
      role: 'assistant',
      text: String(result.reply || '').slice(0, 5800),
      speechText: String(result.speechText || '').slice(0, 1800),
      inputMode: normalizedMode,
      lang: result.lang || 'mr',
      kind: result.kind || 'answer',
      intent: result.intent || 'answer',
      contextMeta: result.contextMeta || {},
      createdAt: new Date(),
    });
    if (conv.messages.length > 40) {
      conv.messages = conv.messages.slice(-40);
    }
    if (result.contextMeta && (result.contextMeta.topic || result.contextMeta.period)) {
      conv.lastContext = {
        topic: result.contextMeta.topic || conv.lastContext?.topic || null,
        period: result.contextMeta.period || conv.lastContext?.period || null,
        cropName: result.contextMeta.cropName || null,
        category: result.contextMeta.category || null,
        workerName: result.contextMeta.workerName || null,
      };
    }
    if (result.pendingActionToStore !== undefined) {
      conv.pendingAction = result.pendingActionToStore;
      conv.markModified('pendingAction');
    } else if (result.clearPendingAction) {
      conv.pendingAction = null;
      conv.markModified('pendingAction');
    }
    conv.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await conv.save();

    return res.json({
      success: true,
      conversationId: conv._id,
      data: result,
    });
  } catch (error) {
    console.error('[Unified AI Assistant query error]', {
      farmerId: req.user?._id?.toString(),
      message: error.message,
      stack: error.stack,
    });
    return res.status(500).json({
      success: false,
      code: 'ASSISTANT_QUERY_FAILED',
      message: 'माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.',
    });
  }
});

// GET /api/farmer/assistant/history - Load active unified conversation for authenticated farmer
router.get('/assistant/history', async (req, res) => {
  try {
    const conv = await getOrCreateActiveConversation(req.user._id);
    return res.json({
      success: true,
      conversationId: conv._id,
      messages: conv.messages || [],
      lastContext: conv.lastContext || null,
    });
  } catch (error) {
    console.error('[Assistant history error]', error.message);
    return res.status(500).json({
      success: false,
      message: 'संभाषण इतिहास लोड करता आला नाही.',
    });
  }
});

// POST /api/farmer/assistant/new - Start a fresh conversation for authenticated farmer
router.post('/assistant/new', async (req, res) => {
  try {
    await AssistantConversation.updateMany(
      { farmer: req.user._id, isActive: true },
      { $set: { isActive: false } }
    );
    const conv = await AssistantConversation.create({
      farmer: req.user._id,
      isActive: true,
      title: 'नवीन संवाद',
      messages: [],
    });
    return res.json({
      success: true,
      conversationId: conv._id,
      messages: [],
    });
  } catch (error) {
    console.error('[Assistant new conversation error]', error.message);
    return res.status(500).json({
      success: false,
      message: 'नवीन संवाद सुरू करता आला नाही.',
    });
  }
});

// POST /api/farmer/assistant/confirm - Execute confirmed write/update/delete operation(s) strictly scoped to req.user._id
router.post('/assistant/confirm', async (req, res) => {
  try {
    const farmerId = req.user._id;
    const { operation, payload, operations } = req.body || {};
    const ops = Array.isArray(operations) && operations.length > 0 ? operations : [{ operation, payload: payload || req.body }];
    const results = [];
    for (const item of ops) {
      if (!item || !item.operation) {
        results.push({ success: false, error: 'Missing operation type' });
      } else {
        const exec = await executeConfirmedOperation(farmerId, item);
        results.push(exec);
      }
    }
    const allOk = results.every((x) => x.success && x.verified);
    await AssistantConversation.updateMany({ farmer: farmerId, isActive: true }, { $set: { pendingAction: null } });
    logAuditEvent(req, { action: 'ASSISTANT_CONFIRMED_ACTION', status: allOk ? 'success' : 'failure', details: { count: results.length } });
    return res.status(allOk ? 200 : 207).json({
      success: allOk || results.some((x) => x.success),
      results,
      record: results[0]?.record || null,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || 'Confirmation execution failed' });
  }
});

// GET /api/farmer/assistant/tools - Inspect structured backend tool registry
router.get('/assistant/tools', (req, res) => {
  const list = Object.values(TOOL_REGISTRY).map((t) => ({
    name: t.name,
    intent: t.intent,
    purpose: t.purpose,
    category: t.category,
    requiresConfirmation: t.requiresConfirmation,
    farmerIsolated: t.farmerIsolated,
  }));
  res.json({ success: true, count: list.length, tools: list });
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

// ==========================================
// 11. VOICE-BASED FARM MANAGER (Routes through Shared Unified AI Engine - NO AUTO SAVE)
// ==========================================
router.post('/voice-manager/parse', async (req, res) => {
  try {
    const rawTranscript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    const lang = req.body?.lang === 'en' ? 'en' : 'mr';
    const clientDate = typeof req.body?.clientDate === 'string' ? req.body.clientDate.trim() : null;

    if (!rawTranscript) {
      return res.status(400).json({
        success: false,
        message: 'कृपया मराठीत व्यवहार बोला किंवा टाइप करा.',
      });
    }

    if (rawTranscript.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'मजकूर खूप मोठा आहे (कमाल 500 अक्षरे). कृपया थोडक्यात सांगा.',
      });
    }

    const unified = await processAssistantQuery(req.user._id, rawTranscript, req.user, {
      lang,
      clientDate,
      inputMode: 'voice',
      forceAction: true,
    });

    return res.json({
      success: true,
      extracted: unified.extracted,
      clientTxId: unified.clientTxId,
      aiMeta: unified.aiMeta,
    });
  } catch (error) {
    console.error('[Voice Farm Manager parse error]', {
      farmerId: req.user?._id?.toString(),
      message: error.message,
      stack: error.stack,
    });
    return res.status(500).json({
      success: false,
      code: 'VOICE_PARSE_FAILED',
      message: 'माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.',
    });
  }
});

// ==========================================
// 12. OFFLINE FARMER MODE SYNCHRONIZATION
// ==========================================

// Helper function to process single sync entry
async function processSyncEntry(farmerId, entry) {
  const { clientTxId, type, data, resolveConflict } = entry;

  if (!clientTxId) {
    return { clientTxId, status: 'failed', message: 'Client transaction ID (clientTxId) is required for offline sync' };
  }

  if (type === 'attendance') {
    const { workerId, date, status, hoursWorked, customWageRate, cropField, activity, notes } = data || {};
    if (!workerId || !date || !status) {
      return { clientTxId, status: 'failed', message: 'Worker, date, and attendance status are required' };
    }

    // 1. Idempotency check
    const existingByTx = await Attendance.findOne({ farmer: farmerId, clientTxId }).populate(
      'worker',
      'name email phone specialization dailyWageRate'
    );
    if (existingByTx) {
      return { clientTxId, status: 'synced', record: existingByTx, idempotent: true, message: 'Already synchronized (idempotent)' };
    }

    const worker = await User.findById(workerId);
    if (!hasWorkerRole(worker)) {
      return { clientTxId, status: 'failed', message: 'Worker not found' };
    }

    const connection = await WorkerConnection.findOne({
      farmer: farmerId,
      worker: workerId,
      status: 'approved',
    });
    const isLegacy = worker.farmerId && worker.farmerId.equals(farmerId);
    if (!connection && !isLegacy) {
      return { clientTxId, status: 'failed', message: 'Worker not assigned to your farm' };
    }

    const wageRate = customWageRate !== undefined && customWageRate !== ''
      ? Number(customWageRate)
      : (connection?.dailyWageRate || worker.dailyWageRate || 500);

    let calculatedWage = 0;
    let actualHours = hoursWorked !== undefined ? Number(hoursWorked) : 8;
    if (status === 'present') {
      calculatedWage = wageRate;
      actualHours = actualHours || 8;
    } else if (status === 'half_day') {
      calculatedWage = Math.round((wageRate * 0.5) * 100) / 100;
      actualHours = 4;
    } else if (status === 'overtime') {
      const overtimeHours = actualHours > 8 ? actualHours - 8 : 2;
      const hourlyRate = wageRate / 8;
      calculatedWage = Math.round((wageRate + overtimeHours * hourlyRate * 1.5) * 100) / 100;
      actualHours = actualHours || 10;
    } else if (status === 'absent') {
      calculatedWage = 0;
      actualHours = 0;
    }

    const attendanceDate = new Date(date);
    const startOfDay = new Date(attendanceDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(attendanceDate);
    endOfDay.setHours(23, 59, 59, 999);

    const existingDateRecord = await Attendance.findOne({
      farmer: farmerId,
      worker: worker._id,
      date: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingDateRecord) {
      if (resolveConflict === 'overwrite') {
        existingDateRecord.status = status;
        existingDateRecord.hoursWorked = actualHours;
        existingDateRecord.wageRate = wageRate;
        existingDateRecord.dailyWage = calculatedWage;
        if (cropField) existingDateRecord.cropField = cropField.trim();
        if (activity) existingDateRecord.activity = activity.trim();
        if (notes) existingDateRecord.notes = notes.trim();
        existingDateRecord.clientTxId = clientTxId;
        await existingDateRecord.save();
        const populated = await Attendance.findById(existingDateRecord._id).populate(
          'worker',
          'name email phone specialization dailyWageRate'
        );
        return { clientTxId, status: 'synced', record: populated, resolved: true, message: 'Conflict resolved (overwritten)' };
      } else if (resolveConflict === 'keep_server') {
        const populated = await Attendance.findById(existingDateRecord._id).populate(
          'worker',
          'name email phone specialization dailyWageRate'
        );
        return { clientTxId, status: 'synced', record: populated, resolved: true, message: 'Conflict resolved (kept server version)' };
      } else if (resolveConflict === 'save_copy') {
        // proceed to create
      } else {
        const isIdentical =
          existingDateRecord.status === status &&
          existingDateRecord.dailyWage === calculatedWage &&
          existingDateRecord.hoursWorked === actualHours;

        if (isIdentical) {
          if (!existingDateRecord.clientTxId) {
            existingDateRecord.clientTxId = clientTxId;
            await existingDateRecord.save();
          }
          const populated = await Attendance.findById(existingDateRecord._id).populate(
            'worker',
            'name email phone specialization dailyWageRate'
          );
          return { clientTxId, status: 'synced', record: populated, idempotent: true, message: 'Identical record already exists' };
        }

        return {
          clientTxId,
          status: 'conflict',
          conflictType: 'attendance_conflict',
          message: `Attendance for ${worker.name} on ${attendanceDate.toISOString().slice(0, 10)} already exists (${existingDateRecord.status.toUpperCase()}, ₹${existingDateRecord.dailyWage}).`,
          existingRecord: existingDateRecord,
          pendingRecord: {
            workerId: worker._id,
            workerName: worker.name,
            date,
            status,
            hoursWorked: actualHours,
            wageRate,
            dailyWage: calculatedWage,
            cropField,
            activity,
            notes,
            clientTxId,
          },
        };
      }
    }

    const attendance = await Attendance.create({
      worker: worker._id,
      farmer: farmerId,
      date: attendanceDate,
      status,
      hoursWorked: actualHours,
      wageRate,
      dailyWage: calculatedWage,
      cropField: cropField ? cropField.trim() : 'General Farm',
      activity: activity ? activity.trim() : 'Farm Labor',
      notes: notes ? notes.trim() : '',
      clientTxId,
    });
    const populated = await Attendance.findById(attendance._id).populate(
      'worker',
      'name email phone specialization dailyWageRate'
    );
    return { clientTxId, status: 'synced', record: populated, message: `Attendance marked for ${worker.name}` };

  } else if (type === 'expense') {
    const { cropName, category, amount, date, vendor, description, paymentMode } = data || {};
    if (!category || !amount) {
      return { clientTxId, status: 'failed', message: 'Category and amount are required' };
    }

    const existingByTx = await CropExpense.findOne({ farmer: farmerId, clientTxId });
    if (existingByTx) {
      return { clientTxId, status: 'synced', record: existingByTx, idempotent: true, message: 'Already synchronized (idempotent)' };
    }

    const expDate = date ? new Date(date) : new Date();
    const startOfDay = new Date(expDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(expDate);
    endOfDay.setHours(23, 59, 59, 999);

    const existingExpense = await CropExpense.findOne({
      farmer: farmerId,
      cropName: cropName ? cropName.trim() : 'General Farm',
      category,
      vendor: vendor ? vendor.trim() : '',
      date: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingExpense) {
      if (resolveConflict === 'overwrite') {
        existingExpense.amount = Number(amount);
        if (description !== undefined) existingExpense.description = description.trim();
        if (paymentMode) existingExpense.paymentMode = paymentMode;
        existingExpense.clientTxId = clientTxId;
        await existingExpense.save();
        return { clientTxId, status: 'synced', record: existingExpense, resolved: true, message: 'Conflict resolved (overwritten)' };
      } else if (resolveConflict === 'keep_server') {
        return { clientTxId, status: 'synced', record: existingExpense, resolved: true, message: 'Conflict resolved (kept server version)' };
      } else if (resolveConflict === 'save_copy') {
        // proceed to create
      } else {
        const isIdentical =
          existingExpense.amount === Number(amount) &&
          existingExpense.paymentMode === (paymentMode || 'cash');

        if (isIdentical) {
          if (!existingExpense.clientTxId) {
            existingExpense.clientTxId = clientTxId;
            await existingExpense.save();
          }
          return { clientTxId, status: 'synced', record: existingExpense, idempotent: true, message: 'Identical expense already exists' };
        }

        return {
          clientTxId,
          status: 'conflict',
          conflictType: 'expense_conflict',
          message: `Expense for ${category} on ${expDate.toISOString().slice(0, 10)} already exists with amount ₹${existingExpense.amount}.`,
          existingRecord: existingExpense,
          pendingRecord: { cropName, category, amount: Number(amount), date: expDate, vendor, description, paymentMode, clientTxId },
        };
      }
    }

    const expense = await CropExpense.create({
      farmer: farmerId,
      cropName: cropName ? cropName.trim() : 'General Farm',
      category,
      amount: Number(amount),
      date: expDate,
      vendor: vendor ? vendor.trim() : '',
      description: description ? description.trim() : '',
      paymentMode: paymentMode || 'cash',
      clientTxId,
    });
    return { clientTxId, status: 'synced', record: expense, message: `Expense of ₹${amount} recorded for ${category}` };

  } else if (type === 'sale') {
    const { cropName, variety, harvestDate, saleDate, quantity, unit, unitPrice, buyerName, buyerContact, paymentStatus, amountReceived, notes, isDraft } = data || {};
    if (!cropName || !quantity || !unitPrice) {
      return { clientTxId, status: 'failed', message: 'Crop name, quantity, and unit price are required' };
    }

    const existingByTx = await CropSale.findOne({ farmer: farmerId, clientTxId });
    if (existingByTx) {
      return { clientTxId, status: 'synced', record: existingByTx, idempotent: true, message: 'Already synchronized (idempotent)' };
    }

    const qty = Number(quantity);
    const price = Number(unitPrice);
    const calculatedRevenue = Math.round(qty * price * 100) / 100;
    const finalRevenue = (data.totalRevenue !== undefined && data.totalRevenue !== null && !isNaN(Number(data.totalRevenue)) && Number(data.totalRevenue) > 0)
      ? Number(data.totalRevenue)
      : calculatedRevenue;

    let received = amountReceived !== undefined ? Number(amountReceived) : 0;
    if (paymentStatus === 'received' && received === 0) {
      received = finalRevenue;
    }

    const sDate = saleDate ? new Date(saleDate) : new Date();
    const startOfDay = new Date(sDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(sDate);
    endOfDay.setHours(23, 59, 59, 999);

    const existingSale = await CropSale.findOne({
      farmer: farmerId,
      cropName: cropName.trim(),
      buyerName: buyerName ? buyerName.trim() : '',
      saleDate: { $gte: startOfDay, $lte: endOfDay },
    });

    if (existingSale) {
      if (resolveConflict === 'overwrite') {
        existingSale.quantity = qty;
        existingSale.unit = unit || 'quintal';
        existingSale.unitPrice = price;
        existingSale.totalRevenue = finalRevenue;
        existingSale.paymentStatus = paymentStatus || 'received';
        existingSale.amountReceived = received;
        if (notes !== undefined) existingSale.notes = notes.trim();
        existingSale.clientTxId = clientTxId;
        if (isDraft !== undefined) existingSale.isDraft = Boolean(isDraft);
        await existingSale.save();
        return { clientTxId, status: 'synced', record: existingSale, resolved: true, message: 'Conflict resolved (overwritten)' };
      } else if (resolveConflict === 'keep_server') {
        return { clientTxId, status: 'synced', record: existingSale, resolved: true, message: 'Conflict resolved (kept server version)' };
      } else if (resolveConflict === 'save_copy') {
        // proceed to create
      } else {
        const isIdentical =
          existingSale.quantity === qty &&
          existingSale.unitPrice === price &&
          existingSale.paymentStatus === (paymentStatus || 'received');

        if (isIdentical) {
          if (!existingSale.clientTxId) {
            existingSale.clientTxId = clientTxId;
            await existingSale.save();
          }
          return { clientTxId, status: 'synced', record: existingSale, idempotent: true, message: 'Identical sale already exists' };
        }

        return {
          clientTxId,
          status: 'conflict',
          conflictType: 'sale_conflict',
          message: `Sale for ${cropName} on ${sDate.toISOString().slice(0, 10)} already exists with ${existingSale.quantity} ${existingSale.unit} at ₹${existingSale.unitPrice}.`,
          existingRecord: existingSale,
          pendingRecord: { cropName, quantity: qty, unitPrice: price, totalRevenue: finalRevenue, buyerName, clientTxId },
        };
      }
    }

    const sale = await CropSale.create({
      farmer: farmerId,
      cropName: cropName.trim(),
      variety: variety ? variety.trim() : '',
      harvestDate: harvestDate ? new Date(harvestDate) : null,
      saleDate: sDate,
      quantity: qty,
      unit: unit || 'quintal',
      unitPrice: price,
      totalRevenue: finalRevenue,
      buyerName: buyerName ? buyerName.trim() : '',
      buyerContact: buyerContact ? buyerContact.trim() : '',
      paymentStatus: paymentStatus || 'received',
      amountReceived: received,
      notes: notes ? notes.trim() : '',
      clientTxId,
      isDraft: Boolean(isDraft),
    });
    return { clientTxId, status: 'synced', record: sale, message: `Sale of ${cropName} recorded (Revenue: ₹${finalRevenue})` };

  } else {
    return { clientTxId, status: 'failed', message: `Unknown offline sync entry type: ${type}` };
  }
}

// POST /api/farmer/sync/offline-batch - Synchronize batch of offline entries
router.post('/sync/offline-batch', async (req, res) => {
  try {
    const { entries } = req.body;
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No offline entries provided for synchronization',
      });
    }

    const results = [];
    let syncedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;

    for (const entry of entries) {
      try {
        const result = await processSyncEntry(req.user._id, entry);
        results.push(result);
        if (result.status === 'synced') syncedCount++;
        else if (result.status === 'conflict') conflictCount++;
        else failedCount++;
      } catch (err) {
        console.error('Error processing single sync entry:', err);
        results.push({
          clientTxId: entry.clientTxId,
          status: 'failed',
          message: err.message || 'Error processing record',
        });
        failedCount++;
      }
    }

    res.json({
      success: true,
      results,
      syncedCount,
      conflictCount,
      failedCount,
      totalCount: entries.length,
      message: `Sync completed: ${syncedCount} synced, ${conflictCount} conflicts, ${failedCount} failed`,
    });
  } catch (error) {
    console.error('Batch sync error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error executing batch sync',
    });
  }
});

// POST /api/farmer/sync/resolve-conflict - Resolve individual conflict
router.post('/sync/resolve-conflict', async (req, res) => {
  try {
    const { clientTxId, type, resolution, data } = req.body;
    if (!clientTxId || !type || !resolution) {
      return res.status(400).json({
        success: false,
        message: 'clientTxId, type, and resolution (overwrite, keep_server, save_copy) are required',
      });
    }

    const result = await processSyncEntry(req.user._id, {
      clientTxId,
      type,
      data,
      resolveConflict: resolution,
    });

    res.json({
      success: result.status === 'synced',
      result,
    });
  } catch (error) {
    console.error('[Sync Conflict Resolution Error]:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error resolving sync conflict',
    });
  }
});

// ==========================================
// CROP DOCTOR - AI PLANT HEALTH & DISEASE DIAGNOSIS (FARMER EXCLUSIVE)
// ==========================================

// Multer memory storage for plant leaf image upload (JPG, PNG, WebP up to 15MB)
const leafUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Please upload a clear photo of the crop or leaf (JPG, PNG, WebP).'));
    }
  },
});

// POST /api/farmer/crop-doctor/analyze - Upload image & analyze with Gemini Vision
router.post('/crop-doctor/analyze', leafUpload.single('image'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Crop or leaf image file is required for diagnosis. Please upload a photo.',
      });
    }

    const leafMagicCheck = validateFileMagicBytes(req.file.buffer, req.file.mimetype);
    if (!leafMagicCheck.valid) {
      return res.status(400).json({
        success: false,
        message: `Security validation failed: ${leafMagicCheck.reason}`,
      });
    }

    const { cropName, growthStage, symptoms, language } = req.body;
    if (!cropName || cropName.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please select or provide the crop name (e.g. Soybean, Sugarcane, Cotton).',
      });
    }

    const targetLang = language === 'en' ? 'en' : 'mr';

    // Call Gemini Vision AI service with requested language
    const diagnosisResult = await diagnoseCropImage(req.file.buffer, req.file.mimetype, {
      cropName: cropName.trim(),
      growthStage: growthStage ? growthStage.trim() : '',
      symptoms: symptoms ? symptoms.trim() : '',
      language: targetLang,
    });

    // Create persistent base64 data URI for viewing in diagnosis history
    const base64Image = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;

    // Save diagnosis to MongoDB with language and translation copies
    const diagnosisRecord = new CropDiagnosis({
      farmer: req.user._id,
      cropName: cropName.trim(),
      growthStage: growthStage ? growthStage.trim() : '',
      symptoms: symptoms ? symptoms.trim() : '',
      imageUrl: base64Image,
      imageThumbnail: base64Image,
      language: targetLang,
      translations: diagnosisResult.translations || {},
      observations: diagnosisResult.observations || '',
      possibleIssues: diagnosisResult.possibleIssues || '',
      alternativeCauses: diagnosisResult.alternativeCauses || '',
      confidenceLevel: diagnosisResult.confidenceLevel || 'Moderate',
      recommendedSteps: diagnosisResult.recommendedSteps || '',
      preventiveMeasures: diagnosisResult.preventiveMeasures || '',
      disclaimer: diagnosisResult.disclaimer || 'AI diagnosis is a preliminary visual advisory and not a certified lab diagnosis.',
      rawAiResponse: JSON.stringify(diagnosisResult),
    });

    await diagnosisRecord.save();
    diagnosisResult._id = diagnosisRecord._id;

    res.json({
      success: true,
      message: 'Crop diagnosis completed successfully',
      data: {
        diagnosis: diagnosisResult,
        record: diagnosisRecord,
        language: targetLang,
        translations: diagnosisResult.translations || {},
        observations: diagnosisResult.observations || '',
        possibleIssues: diagnosisResult.possibleIssues || '',
        alternativeCauses: diagnosisResult.alternativeCauses || '',
        confidenceLevel: diagnosisResult.confidenceLevel || 'Moderate',
        recommendedSteps: diagnosisResult.recommendedSteps || '',
        preventiveMeasures: diagnosisResult.preventiveMeasures || '',
        disclaimer: diagnosisResult.disclaimer || '',
        cropName: cropName.trim(),
        growthStage: growthStage ? growthStage.trim() : '',
        symptoms: symptoms ? symptoms.trim() : '',
        imageUrl: base64Image,
        imageThumbnail: base64Image,
        isUnclearImage: diagnosisResult.isUnclearImage || false,
      },
      diagnosis: diagnosisResult,
      record: diagnosisRecord,
      language: targetLang,
      translations: diagnosisResult.translations || {},
    });
  } catch (error) {
    console.error('[Crop Doctor API Error]:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error performing crop diagnosis',
    });
  }
});

// GET /api/farmer/crop-doctor/history - Retrieve diagnosis history for authenticated farmer
router.get('/crop-doctor/history', async (req, res) => {
  try {
    const requestedLang = req.query.lang === 'mr' ? 'mr' : (req.query.lang === 'en' ? 'en' : 'mr');

    const records = await CropDiagnosis.find({ farmer: req.user._id })
      .select('cropName growthStage symptoms possibleIssues confidenceLevel observations recommendedSteps preventiveMeasures disclaimer imageThumbnail imageUrl language translations createdAt')
      .sort({ createdAt: -1 })
      .limit(60)
      .lean();

    const localizedRecords = records.map(rec => {
      let localized = { ...rec };
      if (requestedLang === 'mr' && rec.translations?.mr) {
        localized.possibleIssues = rec.translations.mr.possibleIssues || rec.possibleIssues;
        localized.confidenceLevel = rec.translations.mr.confidenceLevel || rec.confidenceLevel;
        localized.observations = rec.translations.mr.observations || rec.observations;
      } else if (requestedLang === 'en' && rec.translations?.en) {
        localized.possibleIssues = rec.translations.en.possibleIssues || rec.possibleIssues;
        localized.confidenceLevel = rec.translations.en.confidenceLevel || rec.confidenceLevel;
        localized.observations = rec.translations.en.observations || rec.observations;
      }
      return localized;
    });

    res.json({
      success: true,
      data: localizedRecords,
      history: localizedRecords,
      total: localizedRecords.length,
    });
  } catch (error) {
    console.error('[Crop Doctor History Error]:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching diagnosis history',
    });
  }
});

// GET /api/farmer/crop-doctor/:id - Retrieve single diagnosis with full leaf image in requested language
router.get('/crop-doctor/:id', async (req, res) => {
  try {
    const record = await CropDiagnosis.findOne({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'Diagnosis record not found or access denied',
      });
    }

    const requestedLang = req.query.lang === 'mr' ? 'mr' : (req.query.lang === 'en' ? 'en' : 'mr');
    let localizedData = record.toObject();

    // Check if translation is requested and if we need to translate older records
    if (requestedLang === 'mr') {
      if (record.translations?.mr?.observations) {
        localizedData = { ...localizedData, ...record.translations.mr };
      } else if (record.language !== 'mr') {
        try {
          const translated = await translateDiagnosisContent(record, 'mr');
          if (translated) {
            if (!record.translations) record.translations = {};
            record.translations.mr = translated;
            if (!record.translations.en) {
              record.translations.en = {
                observations: record.observations,
                possibleIssues: record.possibleIssues,
                alternativeCauses: record.alternativeCauses,
                confidenceLevel: record.confidenceLevel,
                recommendedSteps: record.recommendedSteps,
                preventiveMeasures: record.preventiveMeasures,
                disclaimer: record.disclaimer,
              };
            }
            record.markModified('translations');
            await record.save();
            localizedData = { ...localizedData, ...translated };
          }
        } catch (transErr) {
          console.warn('[Crop Doctor] Translation error:', transErr.message);
        }
      }
    } else if (requestedLang === 'en') {
      if (record.translations?.en?.observations) {
        localizedData = { ...localizedData, ...record.translations.en };
      } else if (record.language === 'mr') {
        try {
          const translated = await translateDiagnosisContent(record, 'en');
          if (translated) {
            if (!record.translations) record.translations = {};
            record.translations.en = translated;
            record.markModified('translations');
            await record.save();
            localizedData = { ...localizedData, ...translated };
          }
        } catch (transErr) {
          console.warn('[Crop Doctor] Translation error:', transErr.message);
        }
      }
    }

    res.json({
      success: true,
      data: localizedData,
      record: localizedData,
    });
  } catch (error) {
    console.error('[Crop Doctor Record Error]:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching diagnosis record',
    });
  }
});

// DELETE /api/farmer/crop-doctor/:id - Delete a diagnosis record for authenticated farmer
router.delete('/crop-doctor/:id', async (req, res) => {
  try {
    const deleted = await CropDiagnosis.findOneAndDelete({
      _id: req.params.id,
      farmer: req.user._id,
    });

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Diagnosis record not found or access denied',
      });
    }

    res.json({
      success: true,
      message: 'Diagnosis record deleted successfully',
    });
  } catch (error) {
    console.error('[Crop Doctor Delete Error]:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting diagnosis record',
    });
  }
});

// ==========================================
// FARMER PROFILE PHOTO UPLOAD, SERVE & ISOLATION
// ==========================================
const ALLOWED_AVATAR_POSITIONS = new Set(['center', 'center 20%', 'center 75%', 'top', 'bottom']);
const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
  fileFilter: (req, file, cb) => {
    const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowedMimes.includes(String(file.mimetype || '').toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Invalid image format. Only JPG, PNG, and WebP photos are allowed.'));
    }
  },
});

// POST /api/farmer/profile-photo - Upload & save farmer profile photo in MongoDB GridFS
router.post('/profile-photo', (req, res) => {
  profilePhotoUpload.single('photo')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'Profile photo upload failed',
      });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Please select a JPG, PNG, or WebP image file to upload.',
      });
    }

    const magicCheck = validateFileMagicBytes(req.file.buffer, req.file.mimetype);
    if (!magicCheck.valid) {
      return res.status(400).json({
        success: false,
        message: `Invalid image file: ${magicCheck.reason}`,
      });
    }

    try {
      const requestedPos = String(req.body?.avatarPosition || 'center').trim();
      const avatarPosition = ALLOWED_AVATAR_POSITIONS.has(requestedPos) ? requestedPos : 'center';

      const user = await User.findById(req.user._id);
      if (!user) {
        return res.status(404).json({ success: false, message: 'Farmer account not found' });
      }

      const previousFileId = user.avatarFileId;
      const gridDoc = await uploadProfilePhotoToGridFS({
        buffer: req.file.buffer,
        mimetype: magicCheck.detectedType || req.file.mimetype,
        farmerId: req.user._id,
        originalName: req.file.originalname,
        size: req.file.size,
      });

      const avatarUrl = `/api/farmer/profile-photo/${gridDoc._id}`;
      user.avatar = avatarUrl;
      user.avatarFileId = gridDoc._id;
      user.avatarPosition = avatarPosition;
      await user.save();

      if (previousFileId && previousFileId.toString() !== gridDoc._id.toString()) {
        await deleteProfilePhotoFile(previousFileId);
      }

      logAuditEvent(req, {
        action: 'FARMER_PROFILE_PHOTO_UPDATED',
        status: 'success',
        details: { fileId: gridDoc._id.toString(), avatarPosition },
      });

      return res.json({
        success: true,
        message: 'Profile photo updated successfully!',
        avatar: user.avatar,
        avatarPosition: user.avatarPosition,
        user,
      });
    } catch (uploadErr) {
      console.error('[ProfilePhoto Upload Error]', uploadErr);
      return res.status(500).json({
        success: false,
        message: uploadErr.message || 'Failed to save profile photo',
      });
    }
  });
});

// PUT /api/farmer/profile-photo/position - Update framing position for existing farmer photo
router.put('/profile-photo/position', async (req, res) => {
  try {
    const requestedPos = String(req.body?.avatarPosition || '').trim();
    if (!ALLOWED_AVATAR_POSITIONS.has(requestedPos)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid image position option.',
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { avatarPosition: requestedPos },
      { returnDocument: 'after' }
    );

    return res.json({
      success: true,
      message: 'Profile photo position updated!',
      avatar: user?.avatar || '',
      avatarPosition: user?.avatarPosition || requestedPos,
      user,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update photo position' });
  }
});

// GET /api/farmer/profile-photo/:fileId - Stream authenticated farmer's own profile photo (strict farmer isolation)
router.get('/profile-photo/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(fileId)) {
      return res.status(400).json({ success: false, message: 'Invalid photo identifier' });
    }

    const gridFile = await findProfilePhotoFile(fileId);
    if (!gridFile) {
      return res.status(404).json({ success: false, message: 'Profile photo not found' });
    }

    const ownerId = gridFile.metadata?.farmerId ? gridFile.metadata.farmerId.toString() : null;
    if (!ownerId || ownerId !== req.user._id.toString()) {
      logAuditEvent(req, {
        action: 'PROFILE_PHOTO_IDOR_DENIED',
        status: 'denied',
        details: { requestedFileId: fileId },
      });
      return res.status(403).json({
        success: false,
        message: 'Access denied: You can only view your own profile photo.',
      });
    }

    const contentType = gridFile.contentType || gridFile.metadata?.mimeType || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (gridFile.length) {
      res.setHeader('Content-Length', gridFile.length);
    }

    const stream = openProfilePhotoStream(gridFile._id);
    stream.on('error', (streamErr) => {
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: 'Failed to stream profile photo' });
      }
    });
    return stream.pipe(res);
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Error loading profile photo' });
  }
});

// DELETE /api/farmer/profile-photo - Remove custom farmer photo and restore default avatar
router.delete('/profile-photo', async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Farmer account not found' });
    }

    const oldFileId = user.avatarFileId;
    user.avatar = '';
    user.avatarFileId = null;
    user.avatarPosition = 'center';
    await user.save();

    if (oldFileId) {
      const gridFile = await findProfilePhotoFile(oldFileId);
      if (gridFile && gridFile.metadata?.farmerId?.toString() === req.user._id.toString()) {
        await deleteProfilePhotoFile(oldFileId);
      }
    }

    return res.json({
      success: true,
      message: 'Profile photo reset to default.',
      avatar: '',
      avatarPosition: 'center',
      user,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to remove profile photo' });
  }
});

// ==========================================
// SECURITY AUDIT LOGS & SCOPED FARM BACKUP
// ==========================================

// GET /api/farmer/audit-logs - View security & activity logs scoped strictly to authenticated farmer
router.get('/audit-logs', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const logs = await AuditLog.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ success: true, count: logs.length, logs });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to retrieve audit logs' });
  }
});

// ==========================================
// 13. FARM TASKS & REMINDERS (Farmer Isolated, Idempotent)
// ==========================================

// GET /api/farmer/tasks - List farmer tasks and upcoming reminders
router.get('/tasks', async (req, res) => {
  try {
    const query = { farmer: req.user._id };
    if (req.query.status && ['pending', 'completed', 'cancelled'].includes(req.query.status)) {
      query.status = req.query.status;
    }
    if (req.query.taskType && ['task', 'reminder'].includes(req.query.taskType)) {
      query.taskType = req.query.taskType;
    }
    const tasks = await FarmTask.find(query).sort({ status: 1, dueDate: 1, createdAt: -1 }).limit(100).lean();
    res.json({ success: true, count: tasks.length, tasks });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load farm tasks' });
  }
});

// POST /api/farmer/tasks - Create task or reminder with clientTxId idempotency
router.post('/tasks', async (req, res) => {
  try {
    const { title, description, taskType, cropName, dueDate, priority, clientTxId } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: 'Task title is required' });
    }

    if (clientTxId && String(clientTxId).trim()) {
      const existing = await FarmTask.findOne({ farmer: req.user._id, clientTxId: String(clientTxId).trim() });
      if (existing) {
        return res.status(200).json({ success: true, idempotent: true, task: existing });
      }
    }

    const parsedDueDate = dueDate && !Number.isNaN(new Date(dueDate).getTime()) ? new Date(dueDate) : null;
    const task = await FarmTask.create({
      farmer: req.user._id,
      title: String(title).trim().slice(0, 200),
      description: description ? String(description).trim().slice(0, 1000) : '',
      taskType: taskType === 'reminder' ? 'reminder' : 'task',
      cropName: cropName ? String(cropName).trim().slice(0, 100) : '',
      dueDate: parsedDueDate,
      priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
      status: 'pending',
      clientTxId: clientTxId ? String(clientTxId).trim() : undefined,
    });

    logAuditEvent(req, { action: 'FARM_TASK_CREATED', status: 'success', details: { taskId: task._id, taskType: task.taskType } });
    return res.status(201).json({ success: true, task });
  } catch (error) {
    if (error.code === 11000 && req.body?.clientTxId) {
      const existing = await FarmTask.findOne({ farmer: req.user._id, clientTxId: String(req.body.clientTxId).trim() });
      if (existing) return res.status(200).json({ success: true, idempotent: true, task: existing });
    }
    res.status(500).json({ success: false, message: error.message || 'Failed to create farm task' });
  }
});

// PATCH /api/farmer/tasks/:id - Update task status or details (strictly scoped to req.user._id)
router.patch('/tasks/:id', async (req, res) => {
  try {
    const task = await FarmTask.findOne({ _id: req.params.id, farmer: req.user._id });
    if (!task) return res.status(404).json({ success: false, message: 'Farm task not found' });

    if (req.body?.status && ['pending', 'completed', 'cancelled'].includes(req.body.status)) {
      task.status = req.body.status;
      task.completedAt = req.body.status === 'completed' ? new Date() : null;
    }
    if (req.body?.title) task.title = String(req.body.title).trim().slice(0, 200);
    if (req.body?.description !== undefined) task.description = String(req.body.description).trim().slice(0, 1000);
    if (req.body?.dueDate !== undefined) {
      task.dueDate = req.body.dueDate ? new Date(req.body.dueDate) : null;
    }
    await task.save();
    res.json({ success: true, task });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to update farm task' });
  }
});

// DELETE /api/farmer/tasks/:id - Delete farmer task strictly owned by req.user._id
router.delete('/tasks/:id', async (req, res) => {
  try {
    const deleted = await FarmTask.findOneAndDelete({ _id: req.params.id, farmer: req.user._id });
    if (!deleted) return res.status(404).json({ success: false, message: 'Farm task not found' });
    res.json({ success: true, deletedId: deleted._id });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to delete farm task' });
  }
});

// GET /api/farmer/backup - Export strictly farmer-isolated JSON backup (read-only, non-destructive)
router.get('/backup', async (req, res) => {
  try {
    const backup = await exportFarmerBackup(req.user._id);
    logAuditEvent(req, { action: 'FARMER_BACKUP_EXPORTED', status: 'success', details: backup.counts });
    res.setHeader('Content-Disposition', `attachment; filename="farm_ledger_backup_${req.user._id}.json"`);
    res.json({ success: true, backup });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to export farm backup' });
  }
});

module.exports = router;


