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
const { syncLegacyConnections } = require('./connectionHelper');
const { escapeRegex } = require('../middleware/security');
const { generateReportPDFBuffer, generateMarathiReportCSV } = require('./reportGenerator');

/**
 * Resolve IST (+05:30) date boundaries cleanly for period filtering.
 */
function getISTNowParts() {
  const istMs = Date.now() + 330 * 60 * 1000;
  const d = new Date(istMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(), // 0-indexed
    day: d.getUTCDate(),
    isoDate: d.toISOString().slice(0, 10),
  };
}

function makeISTDayRange(year, month, day) {
  const start = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - 330 * 60 * 1000);
  const end = new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - 330 * 60 * 1000);
  return { start, end };
}

function resolveDateRange(period = 'all', startDate = null, endDate = null) {
  const normalized = String(period || 'all').toLowerCase().trim();
  const { year, month, day } = getISTNowParts();

  if (normalized === 'today') {
    return { ...makeISTDayRange(year, month, day), label: 'today' };
  }
  if (normalized === 'yesterday') {
    const prev = new Date(Date.UTC(year, month, day - 1));
    return { ...makeISTDayRange(prev.getUTCFullYear(), prev.getUTCMonth(), prev.getUTCDate()), label: 'yesterday' };
  }
  if (normalized === 'this_week' || normalized === 'week' || normalized === '7days') {
    const todayUtc = new Date(Date.UTC(year, month, day));
    const diffToMon = (todayUtc.getUTCDay() + 6) % 7;
    const mon = new Date(Date.UTC(year, month, day - diffToMon));
    const start = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate(), 0, 0, 0, 0) - 330 * 60 * 1000);
    const end = new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - 330 * 60 * 1000);
    return { start, end, label: 'this_week' };
  }
  if (normalized === 'last_week') {
    const todayUtc = new Date(Date.UTC(year, month, day));
    const diffToMon = (todayUtc.getUTCDay() + 6) % 7;
    const thisMon = new Date(Date.UTC(year, month, day - diffToMon));
    const prevMon = new Date(Date.UTC(thisMon.getUTCFullYear(), thisMon.getUTCMonth(), thisMon.getUTCDate() - 7));
    const prevSun = new Date(Date.UTC(thisMon.getUTCFullYear(), thisMon.getUTCMonth(), thisMon.getUTCDate() - 1));
    const start = new Date(Date.UTC(prevMon.getUTCFullYear(), prevMon.getUTCMonth(), prevMon.getUTCDate(), 0, 0, 0, 0) - 330 * 60 * 1000);
    const end = new Date(Date.UTC(prevSun.getUTCFullYear(), prevSun.getUTCMonth(), prevSun.getUTCDate(), 23, 59, 59, 999) - 330 * 60 * 1000);
    return { start, end, label: 'last_week' };
  }
  if (normalized === 'this_month' || normalized === 'month' || normalized === 'monthly') {
    const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - 330 * 60 * 1000);
    const end = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999) - 330 * 60 * 1000);
    return { start, end, label: 'this_month' };
  }
  if (normalized === 'last_month') {
    const prevMonthEndDay = new Date(Date.UTC(year, month, 0));
    const start = new Date(Date.UTC(prevMonthEndDay.getUTCFullYear(), prevMonthEndDay.getUTCMonth(), 1, 0, 0, 0, 0) - 330 * 60 * 1000);
    const end = new Date(Date.UTC(prevMonthEndDay.getUTCFullYear(), prevMonthEndDay.getUTCMonth(), prevMonthEndDay.getUTCDate(), 23, 59, 59, 999) - 330 * 60 * 1000);
    return { start, end, label: 'last_month' };
  }
  if (normalized === 'this_year' || normalized === 'year') {
    const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0) - 330 * 60 * 1000);
    const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999) - 330 * 60 * 1000);
    return { start, end, label: 'this_year' };
  }
  if (startDate || endDate) {
    const start = startDate ? new Date(`${String(startDate).slice(0, 10)}T00:00:00.000+05:30`) : new Date(0);
    const end = endDate ? new Date(`${String(endDate).slice(0, 10)}T23:59:59.999+05:30`) : new Date();
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return { start, end, label: 'custom' };
    }
  }
  return null;
}

/**
 * Get all active/connected workers scoped strictly to the authenticated farmerId.
 */
async function getConnectedFarmerWorkers(farmerId) {
  try {
    await syncLegacyConnections(farmerId);
  } catch (e) {}

  const [connections, directWorkers] = await Promise.all([
    WorkerConnection.find({
      farmer: farmerId,
      status: 'approved',
      isArchived: { $ne: true },
    })
      .populate('worker', '_id name email phone role roles specialization dailyWageRate status isArchived')
      .lean(),
    User.find({
      farmerId,
      isArchived: { $ne: true },
      $or: [{ role: 'worker' }, { roles: 'worker' }],
    })
      .select('_id name email phone role roles specialization dailyWageRate status')
      .lean(),
  ]);

  const byId = new Map();
  for (const conn of connections) {
    const w = conn.worker;
    if (!w || !w._id || w.isArchived) continue;
    const isW = w.role === 'worker' || (Array.isArray(w.roles) && w.roles.includes('worker'));
    if (!isW) continue;
    byId.set(w._id.toString(), {
      _id: w._id,
      name: w.name,
      phone: w.phone,
      specialization: w.specialization || 'General Labor',
      dailyWageRate: Number(conn.dailyWageRate || w.dailyWageRate || 500),
      status: w.status || 'active',
    });
  }
  for (const w of directWorkers) {
    const id = w._id.toString();
    if (!byId.has(id)) {
      byId.set(id, {
        _id: w._id,
        name: w.name,
        phone: w.phone,
        specialization: w.specialization || 'General Labor',
        dailyWageRate: Number(w.dailyWageRate || 500),
        status: w.status || 'active',
      });
    }
  }
  return Array.from(byId.values());
}

/**
 * =========================================================================
 * 1. CONTROLLED TOOL DEFINITIONS (Allowlisted Backend Schema)
 * =========================================================================
 */
const MCP_TOOL_DEFINITIONS = [
  {
    name: 'get_financial_budget_summary',
    description: 'Fetch total crop sales revenue, input expenses, worker wages, pending dues, net profit/loss, and profit margin for the authenticated farmer (all time or filtered by period).',
    inputSchema: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          description: 'Optional date filter: all, today, this_month, last_month, this_year',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_crop_expenses',
    description: 'Fetch crop input expenses (seeds, fertilizers, pesticides, fuel, machinery, transport, irrigation, other) for the authenticated farmer with optional crop, category, or date period filter (e.g. today, this_month, last_month).',
    inputSchema: {
      type: 'object',
      properties: {
        cropName: { type: 'string', description: 'Optional crop name filter' },
        category: { type: 'string', description: 'Optional category: seeds, fertilizers, pesticides, irrigation, fuel, machinery, transport, other' },
        period: { type: 'string', description: 'Optional period filter: all, today, this_month, last_month, this_year' },
        startDate: { type: 'string', description: 'Optional YYYY-MM-DD start date' },
        endDate: { type: 'string', description: 'Optional YYYY-MM-DD end date' },
      },
      required: [],
    },
  },
  {
    name: 'get_worker_wages_and_dues',
    description: 'Fetch total worker count, attendance days, earned wages, paid wages, pending salary dues, and payment history for the authenticated farmer or a specific worker.',
    inputSchema: {
      type: 'object',
      properties: {
        workerName: { type: 'string', description: 'Optional worker name filter' },
        period: { type: 'string', description: 'Optional period for attendance/payment filter: all, today, this_month, last_month' },
      },
      required: [],
    },
  },
  {
    name: 'get_crop_sales_and_income',
    description: 'Fetch crop harvest sales revenue, quantities, cash received, and buyer dues with optional crop or date period filter.',
    inputSchema: {
      type: 'object',
      properties: {
        cropName: { type: 'string', description: 'Optional crop name filter' },
        period: { type: 'string', description: 'Optional period filter: all, today, this_month, last_month, this_year' },
        startDate: { type: 'string', description: 'Optional YYYY-MM-DD start date' },
        endDate: { type: 'string', description: 'Optional YYYY-MM-DD end date' },
      },
      required: [],
    },
  },
  {
    name: 'get_monthly_financial_comparison',
    description: 'Compare this month vs last month revenue, crop expenses, worker wages, and net profit/loss.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_daily_farm_summary',
    description: 'Fetch the Daily Farm Report for today (or a specific YYYY-MM-DD date): today sales, today expenses, today worker attendance, today payments, active weather alerts & forecast, and pending tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Optional YYYY-MM-DD date (defaults to today IST)' },
      },
      required: [],
    },
  },
  {
    name: 'get_registered_crops',
    description: 'Fetch all registered crops and crop-wise performance (expenses, sales revenue, net balance) for the authenticated farmer.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter: active, harvested, planned' },
      },
      required: [],
    },
  },
  {
    name: 'get_workers_directory',
    description: 'Fetch list of all workers connected to this farmer with daily wage rates and specialization.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_recent_transactions',
    description: 'Fetch latest financial transactions across sales, expenses, and worker wage payments.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of transactions to return (default 6, max 15)' },
      },
      required: [],
    },
  },
  {
    name: 'get_farmer_profile',
    description: 'Fetch farmer profile details including name, farm name, location, and farm acreage.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_weather_and_forecast',
    description: 'Fetch live weather, forecast, spraying conditions, and active alerts for the authenticated farmer.',
    inputSchema: {
      type: 'object',
      properties: {
        locationType: { type: 'string', description: 'Optional: farm or current' },
        timeframe: { type: 'string', description: 'Optional: current, today, tomorrow, week, all' },
      },
      required: [],
    },
  },
  {
    name: 'get_crop_doctor_history',
    description: 'Fetch real past Crop Doctor leaf diagnosis records stored for the authenticated farmer. Never invent diagnoses.',
    inputSchema: {
      type: 'object',
      properties: {
        cropName: { type: 'string', description: 'Optional crop name filter' },
        limit: { type: 'number', description: 'Number of records (default 5)' },
      },
      required: [],
    },
  },
  {
    name: 'get_farm_tasks',
    description: 'Fetch farm tasks and upcoming reminders for the authenticated farmer.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional: pending, completed, cancelled' },
        taskType: { type: 'string', description: 'Optional: task, reminder' },
      },
      required: [],
    },
  },
  {
    name: 'generate_farm_report_snapshot',
    description: 'Compile a complete Farm Ledger financial/worker/crop report snapshot for a period (today, yesterday, this_week, last_week, this_month, last_month, this_year, all) along with verified PDF & Excel download endpoints.',
    inputSchema: {
      type: 'object',
      properties: {
        period: { type: 'string', description: 'Period: today, yesterday, this_week, last_week, this_month, last_month, this_year, all' },
        reportType: { type: 'string', description: 'Optional: financial, worker, sales, daily, monthly' },
      },
      required: [],
    },
  },
];

/**
 * =========================================================================
 * 2. SECURE BACKEND TOOL IMPLEMENTATIONS (Strict Farmer-Wise Isolation)
 * =========================================================================
 */
async function getFinancialBudgetSummary(farmerId, args = {}) {
  const range = resolveDateRange(args.period, args.startDate, args.endDate);
  const saleDateFilter = range ? { saleDate: { $gte: range.start, $lte: range.end } } : {};
  const expDateFilter = range ? { date: { $gte: range.start, $lte: range.end } } : {};

  const [salesAgg, expensesAgg, attendanceAgg, paymentsAgg] = await Promise.all([
    CropSale.aggregate([
      { $match: { farmer: farmerId, ...saleDateFilter } },
      { $group: { _id: null, totalRevenue: { $sum: '$totalRevenue' }, totalReceived: { $sum: '$amountReceived' }, salesCount: { $sum: 1 } } },
    ]),
    CropExpense.aggregate([
      { $match: { farmer: farmerId, ...expDateFilter } },
      { $group: { _id: null, totalAmount: { $sum: '$amount' }, expensesCount: { $sum: 1 } } },
    ]),
    Attendance.aggregate([
      { $match: { farmer: farmerId, ...expDateFilter } },
      {
        $group: {
          _id: null,
          totalWagesEarned: { $sum: '$dailyWage' },
          totalDaysWorked: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } },
        },
      },
    ]),
    Payment.aggregate([
      { $match: { farmer: farmerId, ...expDateFilter } },
      { $group: { _id: null, totalPaid: { $sum: '$amount' }, paymentsCount: { $sum: 1 } } },
    ]),
  ]);

  const totalRevenue = salesAgg[0]?.totalRevenue || 0;
  const totalReceived = salesAgg[0]?.totalReceived || 0;
  const pendingFromBuyers = Math.max(0, totalRevenue - totalReceived);
  const totalCropExpenses = expensesAgg[0]?.totalAmount || 0;
  const totalWagesIncurred = attendanceAgg[0]?.totalWagesEarned || 0;
  const totalDaysWorked = attendanceAgg[0]?.totalDaysWorked || 0;
  const totalWagesPaid = paymentsAgg[0]?.totalPaid || 0;
  const pendingWorkerDues = Math.max(0, totalWagesIncurred - totalWagesPaid);
  const totalOperationalExpenses = totalCropExpenses + totalWagesIncurred;
  const netProfitLoss = totalRevenue - totalOperationalExpenses;
  const profitMargin = totalRevenue > 0 ? Number(((netProfitLoss / totalRevenue) * 100).toFixed(1)) : 0;

  return {
    period: range?.label || 'all',
    totalRevenue,
    totalReceived,
    pendingFromBuyers,
    totalCropExpenses,
    totalWagesIncurred,
    totalWagesPaid,
    pendingWorkerDues,
    totalDaysWorked,
    totalOperationalExpenses,
    netProfitLoss,
    profitMarginPercent: profitMargin,
    financialStatus: netProfitLoss >= 0 ? 'नफ्यात (Profitable)' : 'तोट्यात (In Loss)',
    currency: 'INR (₹)',
  };
}

async function getCropExpenses(farmerId, args = {}) {
  const match = { farmer: farmerId };
  const range = resolveDateRange(args.period, args.startDate, args.endDate);
  if (range) {
    match.date = { $gte: range.start, $lte: range.end };
  }
  if (args.cropName && String(args.cropName).trim()) {
    match.cropName = new RegExp(escapeRegex(args.cropName), 'i');
  }
  if (args.category && String(args.category).trim()) {
    match.category = String(args.category).trim().toLowerCase();
  }

  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
  const [expenses, sumAgg, categoryBreakdown, cropBreakdown] = await Promise.all([
    CropExpense.find(match).sort({ date: -1 }).limit(limit).lean(),
    CropExpense.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    CropExpense.aggregate([
      { $match: match },
      { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]),
    CropExpense.aggregate([
      { $match: match },
      { $group: { _id: '$cropName', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]),
  ]);

  const totalAmount = sumAgg[0]?.total || 0;
  const totalCount = sumAgg[0]?.count || 0;

  return {
    period: range?.label || 'all',
    categoryFilter: args.category || null,
    cropFilter: args.cropName || null,
    totalExpenseAmount: totalAmount,
    recordsCount: totalCount,
    categoryBreakdown: categoryBreakdown.map((c) => ({ category: c._id, amount: c.total, count: c.count })),
    cropBreakdown: cropBreakdown.map((c) => ({ cropName: c._id, amount: c.total, count: c.count })),
    recentExpenses: expenses.slice(0, 10).map((e) => ({
      cropName: e.cropName,
      category: e.category,
      amount: e.amount,
      date: e.date,
      description: e.description,
      vendor: e.vendor,
      paymentMode: e.paymentMode,
    })),
  };
}

async function getWorkerWagesAndDues(farmerId, args = {}) {
  let workers = await getConnectedFarmerWorkers(farmerId);
  if (args.workerName && String(args.workerName).trim()) {
    const rx = new RegExp(escapeRegex(args.workerName), 'i');
    workers = workers.filter((w) => rx.test(w.name || ''));
  }

  const range = resolveDateRange(args.period, args.startDate, args.endDate);
  const dateFilter = range ? { date: { $gte: range.start, $lte: range.end } } : {};

  const workerDetails = await Promise.all(
    workers.map(async (worker) => {
      const [attData, payData] = await Promise.all([
        Attendance.aggregate([
          { $match: { worker: worker._id, farmer: farmerId, ...dateFilter } },
          {
            $group: {
              _id: null,
              totalEarned: { $sum: '$dailyWage' },
              daysWorked: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } },
              overtimeCount: { $sum: { $cond: [{ $eq: ['$status', 'overtime'] }, 1, 0] } },
            },
          },
        ]),
        Payment.aggregate([
          { $match: { worker: worker._id, farmer: farmerId, ...dateFilter } },
          {
            $group: {
              _id: null,
              totalPaid: { $sum: '$amount' },
              lastPaymentDate: { $max: '$date' },
              paymentsCount: { $sum: 1 },
            },
          },
        ]),
      ]);

      const totalEarned = attData[0]?.totalEarned || 0;
      const totalPaid = payData[0]?.totalPaid || 0;
      const pendingWages = totalEarned - totalPaid;

      return {
        workerId: worker._id,
        name: worker.name,
        phone: worker.phone,
        dailyWageRate: worker.dailyWageRate,
        specialization: worker.specialization,
        status: worker.status,
        daysWorked: attData[0]?.daysWorked || 0,
        totalEarnedWages: totalEarned,
        totalPaidWages: totalPaid,
        pendingDues: pendingWages,
        lastPaymentDate: payData[0]?.lastPaymentDate || null,
      };
    })
  );

  // Recent payment history scoped cleanly to farmerId
  const recentPaymentsQuery = { farmer: farmerId, ...dateFilter };
  if (args.workerName && workerDetails.length > 0) {
    recentPaymentsQuery.worker = { $in: workerDetails.map((w) => w.workerId) };
  }
  const recentPaymentsRaw = await Payment.find(recentPaymentsQuery)
    .populate('worker', 'name')
    .sort({ date: -1 })
    .limit(8)
    .lean();

  const totalWorkforcePending = workerDetails.reduce((sum, w) => sum + Math.max(0, w.pendingDues), 0);
  const totalWorkforceEarned = workerDetails.reduce((sum, w) => sum + w.totalEarnedWages, 0);
  const totalWorkforcePaid = workerDetails.reduce((sum, w) => sum + w.totalPaidWages, 0);

  return {
    period: range?.label || 'all',
    workersCount: workerDetails.length,
    totalWorkforceEarned,
    totalWorkforcePaid,
    totalWorkforcePending,
    workers: workerDetails,
    recentPayments: recentPaymentsRaw.map((p) => ({
      workerName: p.worker?.name || 'Worker',
      amount: p.amount,
      date: p.date,
      paymentMode: p.paymentMode,
      notes: p.notes || '',
    })),
  };
}

async function getCropSalesAndIncome(farmerId, args = {}) {
  const match = { farmer: farmerId };
  const range = resolveDateRange(args.period, args.startDate, args.endDate);
  if (range) {
    match.saleDate = { $gte: range.start, $lte: range.end };
  }
  if (args.cropName && String(args.cropName).trim()) {
    match.cropName = new RegExp(escapeRegex(args.cropName), 'i');
  }

  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
  const [sales, totalsAgg, cropSummary] = await Promise.all([
    CropSale.find(match).sort({ saleDate: -1 }).limit(limit).lean(),
    CropSale.aggregate([
      { $match: match },
      { $group: { _id: null, totalRevenue: { $sum: '$totalRevenue' }, totalReceived: { $sum: '$amountReceived' }, count: { $sum: 1 } } },
    ]),
    CropSale.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$cropName',
          totalRevenue: { $sum: '$totalRevenue' },
          totalReceived: { $sum: '$amountReceived' },
          totalQuantity: { $sum: '$quantity' },
          unit: { $first: '$unit' },
        },
      },
      { $sort: { totalRevenue: -1 } },
    ]),
  ]);

  const totalRevenue = totalsAgg[0]?.totalRevenue || 0;
  const totalReceived = totalsAgg[0]?.totalReceived || 0;
  const pendingFromBuyers = Math.max(0, totalRevenue - totalReceived);

  return {
    period: range?.label || 'all',
    cropFilter: args.cropName || null,
    totalSalesRevenue: totalRevenue,
    totalCashReceived: totalReceived,
    pendingFromBuyers,
    salesCount: totalsAgg[0]?.count || 0,
    cropSummary: cropSummary.map((c) => ({
      cropName: c._id,
      revenue: c.totalRevenue,
      received: c.totalReceived,
      quantity: c.totalQuantity,
      unit: c.unit,
    })),
    recentSales: sales.slice(0, 10).map((s) => ({
      cropName: s.cropName,
      variety: s.variety,
      quantity: s.quantity,
      unit: s.unit,
      unitPrice: s.unitPrice,
      totalRevenue: s.totalRevenue,
      amountReceived: s.amountReceived,
      buyerName: s.buyerName,
      saleDate: s.saleDate,
      paymentStatus: s.paymentStatus,
    })),
  };
}

async function getMonthlyFinancialComparison(farmerId) {
  const [thisMonth, lastMonth] = await Promise.all([
    getFinancialBudgetSummary(farmerId, { period: 'this_month' }),
    getFinancialBudgetSummary(farmerId, { period: 'last_month' }),
  ]);

  return {
    thisMonth: {
      revenue: thisMonth.totalRevenue,
      cropExpenses: thisMonth.totalCropExpenses,
      wagesIncurred: thisMonth.totalWagesIncurred,
      totalExpenses: thisMonth.totalOperationalExpenses,
      netProfitLoss: thisMonth.netProfitLoss,
    },
    lastMonth: {
      revenue: lastMonth.totalRevenue,
      cropExpenses: lastMonth.totalCropExpenses,
      wagesIncurred: lastMonth.totalWagesIncurred,
      totalExpenses: lastMonth.totalOperationalExpenses,
      netProfitLoss: lastMonth.netProfitLoss,
    },
    revenueChange: thisMonth.totalRevenue - lastMonth.totalRevenue,
    expenseChange: thisMonth.totalOperationalExpenses - lastMonth.totalOperationalExpenses,
  };
}

async function getDailyFarmSummary(farmerId, args = {}) {
  let dayRange;
  let dateIso;
  if (args.date && /^\d{4}-\d{2}-\d{2}$/.test(String(args.date).trim())) {
    dateIso = String(args.date).trim();
    dayRange = {
      start: new Date(`${dateIso}T00:00:00.000+05:30`),
      end: new Date(`${dateIso}T23:59:59.999+05:30`),
    };
  } else {
    const parts = getISTNowParts();
    dateIso = parts.isoDate;
    dayRange = makeISTDayRange(parts.year, parts.month, parts.day);
  }

  const [sales, expenses, attendance, payments, upcomingCrops, pendingCorrections, pendingFarmTasks, weatherData] = await Promise.all([
    CropSale.find({ farmer: farmerId, saleDate: { $gte: dayRange.start, $lte: dayRange.end } }).lean(),
    CropExpense.find({ farmer: farmerId, date: { $gte: dayRange.start, $lte: dayRange.end } }).lean(),
    Attendance.find({ farmer: farmerId, date: { $gte: dayRange.start, $lte: dayRange.end } })
      .populate('worker', 'name')
      .lean(),
    Payment.find({ farmer: farmerId, date: { $gte: dayRange.start, $lte: dayRange.end } })
      .populate('worker', 'name')
      .lean(),
    Crop.find({ farmer: farmerId, status: { $in: ['planned', 'sown', 'growing', 'harvesting'] } })
      .sort({ expectedHarvestDate: 1 })
      .limit(3)
      .lean(),
    CorrectionRequest.countDocuments({ farmer: farmerId, status: 'pending' }),
    FarmTask.find({ farmer: farmerId, status: 'pending' }).sort({ dueDate: 1 }).limit(5).lean(),
    (async () => {
      try {
        const { getFarmerWeatherContext } = require('./weatherService');
        return await getFarmerWeatherContext(farmerId, { refresh: false });
      } catch (e) {
        return null;
      }
    })(),
  ]);

  const totalSalesAmount = sales.reduce((s, r) => s + (r.totalRevenue || 0), 0);
  const totalExpensesAmount = expenses.reduce((s, r) => s + (r.amount || 0), 0);
  const totalPaymentsAmount = payments.reduce((s, r) => s + (r.amount || 0), 0);

  const presentCount = attendance.filter((a) => a.status !== 'absent').length;
  const absentCount = attendance.filter((a) => a.status === 'absent').length;

  const activeAlerts = Array.isArray(weatherData?.activeAlerts)
    ? weatherData.activeAlerts.map((a) => ({ titleMr: a.titleMr, titleEn: a.titleEn, severity: a.severity }))
    : [];

  return {
    date: dateIso,
    sales: {
      count: sales.length,
      totalAmount: totalSalesAmount,
      items: sales.map((s) => ({ cropName: s.cropName, quantity: s.quantity, unit: s.unit, totalRevenue: s.totalRevenue })),
    },
    expenses: {
      count: expenses.length,
      totalAmount: totalExpensesAmount,
      items: expenses.map((e) => ({ category: e.category, cropName: e.cropName, amount: e.amount, description: e.description })),
    },
    attendance: {
      totalMarked: attendance.length,
      presentCount,
      absentCount,
      records: attendance.map((a) => ({
        workerName: a.worker?.name || 'Worker',
        status: a.status,
        dailyWage: a.dailyWage || 0,
      })),
    },
    payments: {
      count: payments.length,
      totalAmount: totalPaymentsAmount,
      items: payments.map((p) => ({
        workerName: p.worker?.name || 'Worker',
        amount: p.amount,
        paymentMode: p.paymentMode,
      })),
    },
    weather: weatherData?.today
      ? {
          locationName: weatherData.location?.name || 'My Farm',
          conditionMr: weatherData.current?.conditionMr || '',
          conditionEn: weatherData.current?.conditionEn || '',
          tempC: weatherData.current?.temperatureC ?? null,
          rainChancePercent: weatherData.today?.rainProbabilityPercent ?? null,
          activeAlerts,
        }
      : { activeAlerts: [] },
    pendingTasks: {
      pendingAttendanceCorrections: pendingCorrections,
      farmTasksCount: pendingFarmTasks.length,
      farmTasks: pendingFarmTasks.map((t) => ({ id: t._id, title: t.title, taskType: t.taskType, dueDate: t.dueDate, cropName: t.cropName })),
      upcomingHarvests: upcomingCrops
        .filter((c) => c.expectedHarvestDate)
        .map((c) => ({ cropName: c.cropName, expectedHarvestDate: c.expectedHarvestDate })),
    },
  };
}

async function getRegisteredCrops(farmerId, args = {}) {
  const match = { farmer: farmerId };
  if (args.status) match.status = args.status;

  const [crops, expByCrop, saleByCrop] = await Promise.all([
    Crop.find(match).sort({ areaAcres: -1 }).lean(),
    CropExpense.aggregate([{ $match: { farmer: farmerId } }, { $group: { _id: '$cropName', total: { $sum: '$amount' } } }]),
    CropSale.aggregate([{ $match: { farmer: farmerId } }, { $group: { _id: '$cropName', total: { $sum: '$totalRevenue' } } }]),
  ]);

  const expMap = new Map(expByCrop.map((e) => [String(e._id || '').toLowerCase(), e.total]));
  const saleMap = new Map(saleByCrop.map((s) => [String(s._id || '').toLowerCase(), s.total]));

  return {
    cropsCount: crops.length,
    crops: crops.map((c) => {
      const key = String(c.cropName || '').toLowerCase();
      const totalExpense = expMap.get(key) || 0;
      const totalRevenue = saleMap.get(key) || 0;
      return {
        cropName: c.cropName,
        variety: c.variety,
        season: c.season,
        acreage: c.areaAcres || c.acreage || 0,
        sowingDate: c.sowingDate,
        expectedHarvestDate: c.expectedHarvestDate,
        expectedYield: c.expectedYield,
        yieldUnit: c.yieldUnit,
        status: c.status,
        totalExpense,
        totalRevenue,
        netBalance: totalRevenue - totalExpense,
      };
    }),
  };
}

async function getWorkersDirectory(farmerId) {
  const workers = await getConnectedFarmerWorkers(farmerId);
  return {
    count: workers.length,
    workers: workers.map((w) => ({
      id: w._id,
      name: w.name,
      phone: w.phone,
      dailyWageRate: w.dailyWageRate,
      specialization: w.specialization,
      status: w.status,
    })),
  };
}

async function getRecentTransactions(farmerId, args = {}) {
  const limit = Math.min(Math.max(Number(args.limit) || 6, 1), 15);
  const [sales, expenses, payments] = await Promise.all([
    CropSale.find({ farmer: farmerId }).sort({ saleDate: -1 }).limit(limit).lean(),
    CropExpense.find({ farmer: farmerId }).sort({ date: -1 }).limit(limit).lean(),
    Payment.find({ farmer: farmerId }).populate('worker', 'name').sort({ date: -1 }).limit(limit).lean(),
  ]);

  const transactions = [
    ...sales.map((s) => ({
      type: 'sale',
      title: `शेतमाल विक्री: ${s.cropName}`,
      amount: s.totalRevenue,
      date: s.saleDate,
      details: `${s.quantity} ${s.unit} - ${s.buyerName || 'Mandi'}`,
    })),
    ...expenses.map((e) => ({
      type: 'expense',
      title: `खर्च: ${e.category}`,
      amount: e.amount,
      date: e.date,
      details: `${e.cropName} - ${e.description || e.vendor || ''}`,
    })),
    ...payments.map((p) => ({
      type: 'payment',
      title: `मजुरी भरणा: ${p.worker?.name || 'कामगार'}`,
      amount: p.amount,
      date: p.date,
      details: `Paid via ${p.paymentMode}`,
    })),
  ]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, limit);

  return { transactions };
}

async function getFarmerProfile(farmerId) {
  const farmer = await User.findById(farmerId).select('-password').lean();
  if (!farmer) return { error: 'Farmer profile not found' };

  return {
    name: farmer.name,
    email: farmer.email,
    phone: farmer.phone,
    farmName: farmer.farmName || 'My Farm',
    farmLocation: farmer.farmLocation || 'Maharashtra, India',
    farmSizeAcres: farmer.farmSizeAcres || 0,
    role: farmer.role,
  };
}

async function getWeatherAndForecast(farmerId, args = {}) {
  const { getFarmerWeatherContext } = require('./weatherService');
  try {
    return await getFarmerWeatherContext(farmerId, args);
  } catch (err) {
    return { error: `Could not retrieve weather: ${err.message}` };
  }
}

async function getCropDoctorHistory(farmerId, args = {}) {
  const match = { farmer: farmerId };
  if (args.cropName && String(args.cropName).trim()) {
    match.cropName = new RegExp(escapeRegex(args.cropName), 'i');
  }
  const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 15);
  const diagnoses = await CropDiagnosis.find(match)
    .sort({ createdAt: -1 })
    .limit(limit)
    .select('cropName growthStage symptoms possibleIssues confidenceLevel recommendedSteps preventiveMeasures createdAt translations language')
    .lean();

  return {
    count: diagnoses.length,
    diagnoses: diagnoses.map((d) => ({
      id: d._id,
      cropName: d.cropName,
      growthStage: d.growthStage,
      symptoms: d.symptoms,
      possibleIssues: d.translations?.mr?.possibleIssues || d.possibleIssues,
      confidenceLevel: d.confidenceLevel,
      recommendedSteps: d.translations?.mr?.recommendedSteps || d.recommendedSteps,
      date: d.createdAt,
    })),
  };
}

async function getFarmTasks(farmerId, args = {}) {
  const match = { farmer: farmerId };
  if (args.status && ['pending', 'completed', 'cancelled'].includes(args.status)) {
    match.status = args.status;
  }
  if (args.taskType && ['task', 'reminder'].includes(args.taskType)) {
    match.taskType = args.taskType;
  }
  const tasks = await FarmTask.find(match).sort({ status: 1, dueDate: 1, createdAt: -1 }).limit(20).lean();
  return {
    count: tasks.length,
    pendingCount: tasks.filter((t) => t.status === 'pending').length,
    tasks: tasks.map((t) => ({
      id: t._id,
      title: t.title,
      taskType: t.taskType,
      cropName: t.cropName,
      dueDate: t.dueDate,
      priority: t.priority,
      status: t.status,
    })),
  };
}

async function generateFarmReportSnapshot(farmerId, args = {}) {
  const period = String(args.period || 'this_month').toLowerCase().trim();
  const reportType = String(args.reportType || 'financial').toLowerCase().trim();
  const range = resolveDateRange(period, args.startDate, args.endDate);

  const saleMatch = { farmer: farmerId, ...(range ? { saleDate: { $gte: range.start, $lte: range.end } } : {}) };
  const expMatch = { farmer: farmerId, ...(range ? { date: { $gte: range.start, $lte: range.end } } : {}) };

  const [farmer, sales, expenses, attendance, payments, crops] = await Promise.all([
    User.findById(farmerId).select('name farmName farmLocation').lean(),
    CropSale.find(saleMatch).sort({ saleDate: -1 }).lean(),
    CropExpense.find(expMatch).sort({ date: -1 }).lean(),
    Attendance.find(expMatch).populate('worker', 'name specialization').lean(),
    Payment.find(expMatch).populate('worker', 'name').lean(),
    Crop.find({ farmer: farmerId }).lean(),
  ]);

  const totalSalesRevenue = sales.reduce((s, r) => s + (r.totalRevenue || 0), 0);
  const totalCropExpenses = expenses.reduce((s, r) => s + (r.amount || 0), 0);
  const totalWagesIncurred = attendance.reduce((s, a) => s + (a.dailyWage || 0), 0);
  const totalWagesPaid = payments.reduce((s, p) => s + (p.amount || 0), 0);
  const totalWagesPending = Math.max(0, totalWagesIncurred - totalWagesPaid);
  const totalCost = totalCropExpenses + totalWagesIncurred;
  const netProfit = totalSalesRevenue - totalCost;
  const profitMargin = totalSalesRevenue > 0 ? Number(((netProfit / totalSalesRevenue) * 100).toFixed(1)) : (totalCost > 0 ? -100 : 0);

  const expenseSummary = {};
  expenses.forEach((e) => {
    expenseSummary[e.category] = (expenseSummary[e.category] || 0) + (e.amount || 0);
  });

  const cropPerfMap = {};
  crops.forEach((c) => {
    cropPerfMap[c.cropName.toLowerCase()] = { cropName: c.cropName, quantitySold: 0, unit: 'kg', salesRevenue: 0, cropExpenses: 0, netProfit: 0, profitMargin: 0, status: c.status || 'active' };
  });
  sales.forEach((s) => {
    const k = String(s.cropName || 'Other').toLowerCase();
    if (!cropPerfMap[k]) cropPerfMap[k] = { cropName: s.cropName || 'Other', quantitySold: 0, unit: s.unit || 'kg', salesRevenue: 0, cropExpenses: 0, netProfit: 0, profitMargin: 0, status: 'active' };
    cropPerfMap[k].salesRevenue += s.totalRevenue || 0;
    cropPerfMap[k].quantitySold += s.quantity || 0;
  });
  expenses.forEach((e) => {
    const k = String(e.cropName || 'General Farm').toLowerCase();
    if (!cropPerfMap[k]) cropPerfMap[k] = { cropName: e.cropName || 'General Farm', quantitySold: 0, unit: '-', salesRevenue: 0, cropExpenses: 0, netProfit: 0, profitMargin: 0, status: 'active' };
    cropPerfMap[k].cropExpenses += e.amount || 0;
  });
  const cropPerformance = Object.values(cropPerfMap).map((c) => ({
    ...c,
    netProfit: c.salesRevenue - c.cropExpenses,
    profitMargin: c.salesRevenue > 0 ? Number((((c.salesRevenue - c.cropExpenses) / c.salesRevenue) * 100).toFixed(1)) : 0,
  }));

  const reportPayload = {
    farmer: farmer || { name: 'Farmer', farmName: 'My Farm' },
    period: range?.label || period,
    periodLabel: range?.label || period,
    dateRange: range ? { start: range.start, end: range.end } : { start: new Date(2020, 0, 1), end: new Date() },
    metrics: {
      totalSalesRevenue,
      totalCropExpenses,
      totalWagesIncurred,
      totalWagesPaid,
      totalWagesPending,
      totalCost,
      netProfit,
      isProfit: netProfit >= 0,
      profitMargin,
      salesCount: sales.length,
      expenseCount: expenses.length,
      workdaysCount: attendance.filter((a) => a.status !== 'absent').length,
      paymentsCount: payments.length,
    },
    cropPerformance,
    expenseSummary,
    sales,
    expenses,
    attendance,
    payments,
  };

  // Pre-verify PDF and CSV generation structurally (prevents broken/empty files)
  let pdfVerified = false;
  let csvVerified = false;
  try {
    const pdfBuf = generateReportPDFBuffer(reportPayload, `Farm Ledger ${reportPayload.periodLabel} Report`);
    pdfVerified = Buffer.isBuffer(pdfBuf) && pdfBuf.length >= 150 && pdfBuf.slice(0, 5).toString('ascii') === '%PDF-';
  } catch (e) {}
  try {
    const csvStr = generateMarathiReportCSV(reportPayload, reportType);
    csvVerified = typeof csvStr === 'string' && csvStr.length >= 30;
  } catch (e) {}

  const dateTag = new Date().toISOString().slice(0, 10);
  const queryPeriod = range?.label || 'this_month';

  return {
    period: queryPeriod,
    reportType,
    metrics: reportPayload.metrics,
    expenseSummary,
    cropPerformance: cropPerformance.slice(0, 8),
    pdfVerified,
    csvVerified,
    downloads: [
      ...(pdfVerified
        ? [{
            format: 'pdf',
            labelMr: '📄 PDF रिपोर्ट डाउनलोड करा',
            labelEn: '📄 Download PDF Report',
            filename: `shetisathi_report_${queryPeriod}_${dateTag}.pdf`,
            endpoint: `/api/farmer/reports/export?format=pdf&period=${encodeURIComponent(queryPeriod)}&reportType=${encodeURIComponent(reportType)}`,
          }]
        : []),
      ...(csvVerified
        ? [{
            format: 'excel',
            labelMr: '📊 Excel / CSV डाउनलोड करा',
            labelEn: '📊 Download Excel / CSV',
            filename: `shetisathi_report_${queryPeriod}_${dateTag}.csv`,
            endpoint: `/api/farmer/reports/export?format=excel&lang=mr&period=${encodeURIComponent(queryPeriod)}&reportType=${encodeURIComponent(reportType)}`,
          }]
        : []),
    ],
  };
}

async function findLatestRecordForDeletePreview(farmerId, args = {}) {
  const entityType = String(args.entityType || 'expense').toLowerCase();
  const limit = Math.min(Math.max(Number(args.limit) || 3, 1), 5);

  if (entityType === 'sale') {
    const rows = await CropSale.find({ farmer: farmerId }).sort({ saleDate: -1, createdAt: -1 }).limit(limit).lean();
    return rows.map((r) => ({
      entityType: 'sale',
      targetId: r._id.toString(),
      label: `${r.cropName || 'Crop'} (${r.quantity || 0} ${r.unit || 'kg'})`,
      amount: r.totalRevenue || 0,
      date: r.saleDate || r.createdAt,
      endpoint: `/api/farmer/sales/${r._id.toString()}`,
    }));
  }

  if (entityType === 'task' || entityType === 'reminder') {
    const rows = await FarmTask.find({ farmer: farmerId }).sort({ createdAt: -1 }).limit(limit).lean();
    return rows.map((r) => ({
      entityType: 'task',
      targetId: r._id.toString(),
      label: r.title || 'Farm Task',
      amount: 0,
      date: r.dueDate || r.createdAt,
      endpoint: `/api/farmer/tasks/${r._id.toString()}`,
    }));
  }

  if (entityType === 'payment') {
    const rows = await Payment.find({ farmer: farmerId }).populate('worker', 'name').sort({ date: -1, createdAt: -1 }).limit(limit).lean();
    return rows.map((r) => ({
      entityType: 'payment',
      targetId: r._id.toString(),
      label: r.worker?.name ? `Payment: ${r.worker.name}` : 'Worker Payment',
      amount: r.amount || 0,
      date: r.date || r.createdAt,
      endpoint: `/api/farmer/payments/${r._id.toString()}`,
    }));
  }

  const rows = await CropExpense.find({ farmer: farmerId }).sort({ date: -1, createdAt: -1 }).limit(limit).lean();
  return rows.map((r) => ({
    entityType: 'expense',
    targetId: r._id.toString(),
    label: `${r.category || 'expense'}${r.cropName ? ` (${r.cropName})` : ''}${r.description ? ` - ${r.description}` : ''}`,
    amount: r.amount || 0,
    date: r.date || r.createdAt,
    endpoint: `/api/farmer/expenses/${r._id.toString()}`,
  }));
}

/**
 * Dispatch allowlisted tool execution strictly scoped by authenticated farmerId.
 * Supports canonical tool names AND Level 3 domain aliases cleanly.
 */
async function executeTool(toolName, args, farmerId) {
  switch (toolName) {
    case 'get_financial_budget_summary':
    case 'getProfitLossSummary':
    case 'getFarmFinancialOverview':
      return await getFinancialBudgetSummary(farmerId, args);
    case 'get_crop_expenses':
    case 'getTodayExpenses':
      return await getCropExpenses(farmerId, toolName === 'getTodayExpenses' ? { ...args, period: 'today' } : args);
    case 'getExpensesByDateRange':
    case 'getExpenseSummary':
      return await getCropExpenses(farmerId, args);
    case 'get_worker_wages_and_dues':
    case 'getWorkerAttendance':
    case 'getAttendanceSummary':
    case 'getWorkerSalary':
    case 'getPendingSalary':
      return await getWorkerWagesAndDues(farmerId, args);
    case 'get_crop_sales_and_income':
    case 'getCropSales':
    case 'getSalesSummary':
      return await getCropSalesAndIncome(farmerId, args);
    case 'get_monthly_financial_comparison':
      return await getMonthlyFinancialComparison(farmerId);
    case 'get_daily_farm_summary':
    case 'getFarmSummary':
      return await getDailyFarmSummary(farmerId, args);
    case 'get_registered_crops':
    case 'getFarmCrops':
    case 'getCropHistory':
      return await getRegisteredCrops(farmerId, args);
    case 'get_workers_directory':
    case 'getWorkers':
      return await getWorkersDirectory(farmerId);
    case 'get_recent_transactions':
      return await getRecentTransactions(farmerId, args);
    case 'get_farmer_profile':
    case 'getFarmProfile':
      return await getFarmerProfile(farmerId);
    case 'get_weather_and_forecast':
    case 'getCurrentWeather':
    case 'getWeatherForecast':
    case 'getWeatherAlerts':
    case 'getFarmWeather':
      return await getWeatherAndForecast(farmerId, args);
    case 'get_crop_doctor_history':
    case 'getCropDoctorHistory':
    case 'getCropAdvisory':
      return await getCropDoctorHistory(farmerId, args);
    case 'get_farm_tasks':
    case 'getFarmTasks':
      return await getFarmTasks(farmerId, args);
    case 'getUpcomingReminders':
      return await getFarmTasks(farmerId, { ...args, status: 'pending', taskType: 'reminder' });
    case 'generate_farm_report_snapshot':
    case 'generateDailyFarmReport':
      return await generateFarmReportSnapshot(farmerId, toolName === 'generateDailyFarmReport' ? { ...args, period: 'today', reportType: 'daily' } : args);
    case 'generateMonthlyFarmReport':
      return await generateFarmReportSnapshot(farmerId, { ...args, period: args.period || 'this_month', reportType: 'monthly' });
    case 'generateFinancialReport':
      return await generateFarmReportSnapshot(farmerId, { ...args, reportType: 'financial' });
    case 'generateWorkerReport':
      return await generateFarmReportSnapshot(farmerId, { ...args, reportType: 'worker' });
    case 'exportReportToPDF':
    case 'exportReportToExcel':
      return await generateFarmReportSnapshot(farmerId, args);
    default:
      return { error: `Unknown tool name: ${toolName}` };
  }
}

module.exports = {
  MCP_TOOL_DEFINITIONS,
  executeTool,
  resolveDateRange,
  getISTNowParts,
  getConnectedFarmerWorkers,
  getFinancialBudgetSummary,
  getCropExpenses,
  getWorkerWagesAndDues,
  getCropSalesAndIncome,
  getMonthlyFinancialComparison,
  getDailyFarmSummary,
  getRegisteredCrops,
  getWorkersDirectory,
  getRecentTransactions,
  getFarmerProfile,
  getWeatherAndForecast,
  getCropDoctorHistory,
  getFarmTasks,
  generateFarmReportSnapshot,
  findLatestRecordForDeletePreview,
};
