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
const WeatherPreference = require('../models/WeatherPreference');
const { syncLegacyConnections } = require('./connectionHelper');
const { escapeRegex } = require('../middleware/security');
const { generateReportPDFBuffer, generateMarathiReportCSV } = require('./reportGenerator');

/**
 * Resolve IST (+05:30) date boundaries cleanly for period filtering.
 */
function buildBilingualCropRegex(cropInput) {
  const clean = String(cropInput || '').trim();
  if (!clean) return null;
  const groups = [
    ['सोयाबीन', 'सोया', 'soybean', 'soyabean', 'soya'],
    ['कापूस', 'कपाशी', 'cotton', 'kapus', 'kapas'],
    ['टोमॅटो', 'टमाटर', 'tomato', 'tamatar'],
    ['कांदा', 'कांदे', 'onion', 'kanda'],
    ['गहू', 'गहु', 'wheat', 'gahu', 'gehu'],
    ['ऊस', 'उस', 'sugarcane'],
    ['मका', 'maize', 'corn', 'maka'],
    ['हरभरा', 'चणा', 'gram', 'chickpea', 'harbhara'],
    ['तूर', 'तुरी', 'tur', 'pigeon pea'],
    ['भात', 'तांदूळ', 'rice', 'paddy'],
    ['डाळिंब', 'pomegranate', 'dalimb'],
    ['द्राक्षे', 'द्राक्ष', 'grapes'],
    ['हळद', 'turmeric', 'halad'],
    ['आले', 'अद्रक', 'ginger'],
    ['मिरची', 'chili', 'chilli'],
    ['बटाटा', 'potato'],
  ];
  const lower = clean.toLowerCase();
  for (const g of groups) {
    if (g.some((w) => lower.includes(w.toLowerCase()) || w.toLowerCase() === lower)) {
      return new RegExp(g.map((w) => escapeRegex(w)).join('|'), 'i');
    }
  }
  return new RegExp(escapeRegex(clean), 'i');
}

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
  {
    name: 'detect_duplicate_records',
    description: 'Scan expenses, crop sales, and worker attendance records for potential duplicates belonging to the authenticated farmer.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'analyze_farm_performance',
    description: 'Analyze crop ROI, top/loss crops, highest expense categories, profit margin, and worker cost efficiency for the authenticated farmer.',
    inputSchema: { type: 'object', properties: { period: { type: 'string', description: 'Optional period filter' } }, required: [] },
  },
  {
    name: 'estimate_budget_plan',
    description: 'Estimate recommended monthly farming budget for inputs and worker wages based on real historical Farm Ledger expenses and attendance.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'compare_farm_data',
    description: 'Compare two time periods (e.g. this_month vs last_month, this_week vs last_week, today vs yesterday) or two crops (cropA vs cropB).',
    inputSchema: {
      type: 'object',
      properties: {
        periodA: { type: 'string' },
        periodB: { type: 'string' },
        cropA: { type: 'string' },
        cropB: { type: 'string' },
      },
      required: [],
    },
  },
  {
    name: 'get_weather_preferences',
    description: 'Retrieve current smart weather alert settings and thresholds for the authenticated farmer.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_crop_advisory_grounded',
    description: 'Fetch crop advisories grounded strictly in real registered crops, Crop Doctor diagnosis history, and live farm weather.',
    inputSchema: { type: 'object', properties: { cropName: { type: 'string' } }, required: [] },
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
    match.cropName = buildBilingualCropRegex(args.cropName);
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
    match.cropName = buildBilingualCropRegex(args.cropName);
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
    match.cropName = buildBilingualCropRegex(args.cropName);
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

async function detectDuplicateRecords(farmerId, args = {}) {
  const daysBack = Math.min(Math.max(Number(args.days) || 45, 7), 180);
  const since = new Date(Date.now() - daysBack * 86400000);

  const [expenses, sales, attendance] = await Promise.all([
    CropExpense.find({ farmer: farmerId, date: { $gte: since } }).sort({ date: -1, createdAt: -1 }).lean(),
    CropSale.find({ farmer: farmerId, saleDate: { $gte: since } }).sort({ saleDate: -1, createdAt: -1 }).lean(),
    Attendance.find({ farmer: farmerId, date: { $gte: since } }).populate('worker', 'name').sort({ date: -1 }).lean(),
  ]);

  const expGroups = new Map();
  for (const e of expenses) {
    const day = new Date(e.date).toISOString().slice(0, 10);
    const key = `${day}|${e.category}|${Number(e.amount)}|${String(e.cropName || '').toLowerCase()}`;
    if (!expGroups.has(key)) expGroups.set(key, []);
    expGroups.get(key).push(e);
  }
  const duplicateExpenses = [];
  for (const [, list] of expGroups.entries()) {
    if (list.length > 1) {
      duplicateExpenses.push({
        count: list.length,
        date: new Date(list[0].date).toISOString().slice(0, 10),
        category: list[0].category,
        cropName: list[0].cropName,
        amount: list[0].amount,
        ids: list.map((x) => x._id.toString()),
      });
    }
  }

  const saleGroups = new Map();
  for (const s of sales) {
    const day = new Date(s.saleDate).toISOString().slice(0, 10);
    const key = `${day}|${String(s.cropName || '').toLowerCase()}|${Number(s.totalRevenue)}`;
    if (!saleGroups.has(key)) saleGroups.set(key, []);
    saleGroups.get(key).push(s);
  }
  const duplicateSales = [];
  for (const [, list] of saleGroups.entries()) {
    if (list.length > 1) {
      duplicateSales.push({
        count: list.length,
        date: new Date(list[0].saleDate).toISOString().slice(0, 10),
        cropName: list[0].cropName,
        totalRevenue: list[0].totalRevenue,
        ids: list.map((x) => x._id.toString()),
      });
    }
  }

  const attGroups = new Map();
  for (const a of attendance) {
    const day = new Date(a.date).toISOString().slice(0, 10);
    const wid = a.worker?._id?.toString() || a.worker?.toString();
    const key = `${day}|${wid}`;
    if (!attGroups.has(key)) attGroups.set(key, []);
    attGroups.get(key).push(a);
  }
  const duplicateAttendance = [];
  for (const [, list] of attGroups.entries()) {
    if (list.length > 1) {
      duplicateAttendance.push({
        count: list.length,
        date: new Date(list[0].date).toISOString().slice(0, 10),
        workerName: list[0].worker?.name || 'Worker',
        ids: list.map((x) => x._id.toString()),
      });
    }
  }

  return {
    daysScanned: daysBack,
    duplicateExpensesCount: duplicateExpenses.length,
    duplicateExpenses,
    duplicateSalesCount: duplicateSales.length,
    duplicateSales,
    duplicateAttendanceCount: duplicateAttendance.length,
    duplicateAttendance,
    totalPotentialDuplicates: duplicateExpenses.length + duplicateSales.length + duplicateAttendance.length,
  };
}

async function analyzeFarmPerformance(farmerId, args = {}) {
  const [fin, cropsRes, expRes, workerRes] = await Promise.all([
    getFinancialBudgetSummary(farmerId, { period: args.period || 'all' }),
    getRegisteredCrops(farmerId),
    getCropExpenses(farmerId, { period: args.period || 'all' }),
    getWorkerWagesAndDues(farmerId, { period: args.period || 'all' }),
  ]);

  const sortedCropsByNet = [...(cropsRes.crops || [])].sort((a, b) => b.netBalance - a.netBalance);
  const topExpenseCat = (expRes.categoryBreakdown || [])[0] || null;

  return {
    period: fin.period,
    totalRevenue: fin.totalRevenue,
    totalOperationalExpenses: fin.totalOperationalExpenses,
    totalCropExpenses: fin.totalCropExpenses,
    totalWagesIncurred: fin.totalWagesIncurred,
    netProfitLoss: fin.netProfitLoss,
    profitMargin: fin.profitMargin,
    cropsCount: cropsRes.cropsCount,
    topProfitableCrop: sortedCropsByNet[0] || null,
    lowestMarginCrop: sortedCropsByNet.length > 1 ? sortedCropsByNet[sortedCropsByNet.length - 1] : null,
    highestCostCategory: topExpenseCat,
    activeWorkersCount: workerRes.totalWorkersCount || 0,
    pendingWorkerDues: workerRes.totalPendingDues || 0,
  };
}

async function estimateBudgetPlan(farmerId) {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400000);
  const [expenses, attendance, sales] = await Promise.all([
    CropExpense.find({ farmer: farmerId, date: { $gte: ninetyDaysAgo } }).lean(),
    Attendance.find({ farmer: farmerId, date: { $gte: ninetyDaysAgo } }).lean(),
    CropSale.find({ farmer: farmerId, saleDate: { $gte: ninetyDaysAgo } }).lean(),
  ]);

  // Fallback to all history if last 90 days empty
  const expList = expenses.length > 0 ? expenses : await CropExpense.find({ farmer: farmerId }).lean();
  const attList = attendance.length > 0 ? attendance : await Attendance.find({ farmer: farmerId }).lean();
  const saleList = sales.length > 0 ? sales : await CropSale.find({ farmer: farmerId }).lean();

  const dates = [
    ...expList.map((e) => new Date(e.date).getTime()),
    ...attList.map((a) => new Date(a.date).getTime()),
  ].filter(Boolean);
  let monthsSpan = 1;
  if (dates.length >= 2) {
    const minT = Math.min(...dates);
    const maxT = Math.max(...dates);
    monthsSpan = Math.max(1, Math.round(((maxT - minT) / (30 * 86400000)) * 10) / 10);
  }

  const totalInputs = expList.reduce((s, e) => s + (e.amount || 0), 0);
  const totalWages = attList.reduce((s, a) => s + (a.dailyWage || 0), 0);
  const totalRev = saleList.reduce((s, x) => s + (x.totalRevenue || 0), 0);

  const catTotals = {};
  expList.forEach((e) => {
    catTotals[e.category] = (catTotals[e.category] || 0) + (e.amount || 0);
  });

  const estMonthlyInputs = Math.round(totalInputs / monthsSpan);
  const estMonthlyWages = Math.round(totalWages / monthsSpan);
  const estMonthlyTotal = estMonthlyInputs + estMonthlyWages;
  const estMonthlyRevenue = Math.round(totalRev / monthsSpan);

  return {
    monthsSampled: monthsSpan,
    recordsUsed: expList.length + attList.length + saleList.length,
    estimatedMonthlyInputBudget: estMonthlyInputs,
    estimatedMonthlyWageBudget: estMonthlyWages,
    estimatedTotalMonthlyBudget: estMonthlyTotal,
    estimatedMonthlyRevenue: estMonthlyRevenue,
    categoryProjections: Object.entries(catTotals)
      .map(([category, total]) => ({ category, monthlyEstimate: Math.round(total / monthsSpan) }))
      .sort((a, b) => b.monthlyEstimate - a.monthlyEstimate),
  };
}

async function compareFarmData(farmerId, args = {}) {
  if (args.cropA && args.cropB) {
    const [expA, saleA, expB, saleB] = await Promise.all([
      getCropExpenses(farmerId, { cropName: args.cropA }),
      getCropSalesAndIncome(farmerId, { cropName: args.cropA }),
      getCropExpenses(farmerId, { cropName: args.cropB }),
      getCropSalesAndIncome(farmerId, { cropName: args.cropB }),
    ]);
    return {
      mode: 'crops',
      a: {
        label: args.cropA,
        revenue: saleA.totalSalesRevenue || 0,
        expenses: expA.totalExpenses || 0,
        net: (saleA.totalSalesRevenue || 0) - (expA.totalExpenses || 0),
      },
      b: {
        label: args.cropB,
        revenue: saleB.totalSalesRevenue || 0,
        expenses: expB.totalExpenses || 0,
        net: (saleB.totalSalesRevenue || 0) - (expB.totalExpenses || 0),
      },
    };
  }

  const periodA = args.periodA || 'this_month';
  const periodB = args.periodB || 'last_month';
  const [finA, finB] = await Promise.all([
    getFinancialBudgetSummary(farmerId, { period: periodA }),
    getFinancialBudgetSummary(farmerId, { period: periodB }),
  ]);

  return {
    mode: 'periods',
    a: {
      label: periodA,
      revenue: finA.totalRevenue,
      expenses: finA.totalOperationalExpenses,
      cropExpenses: finA.totalCropExpenses,
      wagesIncurred: finA.totalWagesIncurred,
      netProfitLoss: finA.netProfitLoss,
    },
    b: {
      label: periodB,
      revenue: finB.totalRevenue,
      expenses: finB.totalOperationalExpenses,
      cropExpenses: finB.totalCropExpenses,
      wagesIncurred: finB.totalWagesIncurred,
      netProfitLoss: finB.netProfitLoss,
    },
    revenueDelta: finA.totalRevenue - finB.totalRevenue,
    expenseDelta: finA.totalOperationalExpenses - finB.totalOperationalExpenses,
    netDelta: finA.netProfitLoss - finB.netProfitLoss,
  };
}

async function getWeatherPreferences(farmerId) {
  let pref = await WeatherPreference.findOne({ farmer: farmerId }).lean();
  if (!pref) {
    const created = await WeatherPreference.create({ farmer: farmerId });
    pref = created.toObject();
  }
  return {
    alertLocationMode: pref.alertLocationMode,
    farmPreset: pref.farmPreset,
    farmThresholds: pref.farmThresholds || {},
    browserNotifications: pref.browserNotifications,
    emailNotifications: pref.emailNotifications,
    smsNotifications: pref.smsNotifications,
  };
}

async function getCropAdvisoryGrounded(farmerId, args = {}) {
  const [cropsRes, diagRes, weatherRes] = await Promise.all([
    getRegisteredCrops(farmerId),
    getCropDoctorHistory(farmerId, { cropName: args.cropName, limit: 3 }),
    getWeatherAndForecast(farmerId, { timeframe: 'today' }),
  ]);
  return {
    cropFilter: args.cropName || null,
    registeredCrops: cropsRes.crops || [],
    recentDiagnoses: diagRes.diagnoses || [],
    weather: weatherRes?.error ? { error: weatherRes.error } : {
      location: weatherRes?.location?.name || 'Farm',
      tempC: weatherRes?.current?.temperatureC,
      humidityPercent: weatherRes?.current?.humidityPercent,
      windSpeedKmh: weatherRes?.current?.windSpeedKmh,
      rainChancePercent: weatherRes?.today?.rainProbabilityPercent,
      sprayRecommendationMr: weatherRes?.sprayRecommendationMr || '',
      activeAlerts: (weatherRes?.activeAlerts || []).map((a) => a.titleMr || a.titleEn),
    },
  };
}

/**
 * Find an exact existing record strictly owned by farmerId for Update Confirmation Preview.
 */
async function findRecordForUpdatePreview(farmerId, args = {}) {
  const entityType = String(args.entityType || 'expense').toLowerCase();
  if (entityType === 'sale') {
    const q = { farmer: farmerId };
    if (args.cropName) q.cropName = buildBilingualCropRegex(args.cropName);
    const doc = await CropSale.findOne(q).sort({ saleDate: -1, createdAt: -1 }).lean();
    if (!doc) return null;
    return {
      entityType: 'sale',
      targetId: doc._id.toString(),
      current: {
        cropName: doc.cropName,
        quantity: doc.quantity,
        unit: doc.unit,
        unitPrice: doc.unitPrice,
        totalRevenue: doc.totalRevenue,
        paymentStatus: doc.paymentStatus,
        saleDate: doc.saleDate ? new Date(doc.saleDate).toISOString().slice(0, 10) : '',
      },
    };
  }

  if (entityType === 'attendance') {
    const q = { farmer: farmerId };
    if (args.workerId) q.worker = args.workerId;
    if (args.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
      q.date = {
        $gte: new Date(`${args.date}T00:00:00.000+05:30`),
        $lte: new Date(`${args.date}T23:59:59.999+05:30`),
      };
    }
    const doc = await Attendance.findOne(q).populate('worker', 'name').sort({ date: -1, createdAt: -1 }).lean();
    if (!doc) return null;
    return {
      entityType: 'attendance',
      targetId: doc._id.toString(),
      current: {
        workerId: doc.worker?._id?.toString() || doc.worker?.toString(),
        workerName: doc.worker?.name || args.workerName || 'Worker',
        status: doc.status,
        wageRate: doc.wageRate,
        dailyWage: doc.dailyWage,
        date: doc.date ? new Date(doc.date).toISOString().slice(0, 10) : '',
      },
    };
  }

  // Default: expense
  const q = { farmer: farmerId };
  if (args.category) q.category = args.category;
  if (args.cropName) q.cropName = buildBilingualCropRegex(args.cropName);
  const doc = await CropExpense.findOne(q).sort({ date: -1, createdAt: -1 }).lean();
  if (!doc) return null;
  return {
    entityType: 'expense',
    targetId: doc._id.toString(),
    current: {
      cropName: doc.cropName,
      category: doc.category,
      amount: doc.amount,
      description: doc.description || '',
      date: doc.date ? new Date(doc.date).toISOString().slice(0, 10) : '',
    },
  };
}

/**
 * PHASE 8: STRUCTURED BACKEND TOOL REGISTRY
 * Centralized registry with purpose, schema, validation, auth, confirmation requirements, and verification.
 */
const TOOL_REGISTRY = {
  get_financial_budget_summary: {
    name: 'get_financial_budget_summary',
    intent: 'FARM_ANALYSIS',
    purpose: 'Compute farmer revenue, expenses, worker wages, pending dues, and net profit/loss',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => getFinancialBudgetSummary(farmerId, args),
    verifyResult: (res) => Boolean(res && typeof res.totalRevenue === 'number'),
  },
  get_crop_expenses: {
    name: 'get_crop_expenses',
    intent: 'DATA_RETRIEVAL',
    purpose: 'Retrieve crop expenses filtered by crop, category, or date period',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => getCropExpenses(farmerId, args),
    verifyResult: (res) => Boolean(res && typeof res.totalExpenses === 'number'),
  },
  get_crop_sales_and_income: {
    name: 'get_crop_sales_and_income',
    intent: 'SALES_QUERY',
    purpose: 'Retrieve crop sales revenue, quantities, and pending buyer dues',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => getCropSalesAndIncome(farmerId, args),
    verifyResult: (res) => Boolean(res && typeof res.totalSalesRevenue === 'number'),
  },
  get_worker_wages_and_dues: {
    name: 'get_worker_wages_and_dues',
    intent: 'SALARY_QUERY',
    purpose: 'Retrieve worker attendance logs, earned wages, paid wages, and pending salary dues',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => getWorkerWagesAndDues(farmerId, args),
    verifyResult: (res) => Boolean(res && Array.isArray(res.workers)),
  },
  detect_duplicate_records: {
    name: 'detect_duplicate_records',
    intent: 'DUPLICATE_DETECTION',
    purpose: 'Scan expenses, sales, and attendance for likely duplicate database entries',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => detectDuplicateRecords(farmerId, args),
    verifyResult: (res) => Boolean(res && typeof res.totalPotentialDuplicates === 'number'),
  },
  analyze_farm_performance: {
    name: 'analyze_farm_performance',
    intent: 'FARM_ANALYSIS',
    purpose: 'Analyze crop ROI, top cost drivers, margins, and labor metrics',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => analyzeFarmPerformance(farmerId, args),
    verifyResult: (res) => Boolean(res && typeof res.netProfitLoss === 'number'),
  },
  estimate_budget_plan: {
    name: 'estimate_budget_plan',
    intent: 'BUDGET_PLANNING',
    purpose: 'Calculate projected monthly farming budget from historical Farm Ledger data',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId) => estimateBudgetPlan(farmerId),
    verifyResult: (res) => Boolean(res && typeof res.estimatedTotalMonthlyBudget === 'number'),
  },
  compare_farm_data: {
    name: 'compare_farm_data',
    intent: 'DATA_COMPARISON',
    purpose: 'Compare two periods or two crops using real revenue, expense, and profit metrics',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => compareFarmData(farmerId, args),
    verifyResult: (res) => Boolean(res && res.a && res.b),
  },
  get_weather_preferences: {
    name: 'get_weather_preferences',
    intent: 'WEATHER_ALERT_SETTINGS',
    purpose: 'Fetch active weather alert thresholds and location preferences',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId) => getWeatherPreferences(farmerId),
    verifyResult: (res) => Boolean(res && res.alertLocationMode),
  },
  get_crop_advisory_grounded: {
    name: 'get_crop_advisory_grounded',
    intent: 'CROP_ADVISORY',
    purpose: 'Fetch crop guidance grounded in Crop Doctor history, registered crops, and farm weather',
    category: 'read',
    requiresAuth: true,
    farmerIsolated: true,
    requiresConfirmation: false,
    requiredParams: [],
    validate: () => ({ valid: true }),
    execute: (farmerId, args) => getCropAdvisoryGrounded(farmerId, args),
    verifyResult: (res) => Boolean(res && Array.isArray(res.registeredCrops)),
  },
};

/**
 * AUTHORITATIVE WRITE / UPDATE / DELETE EXECUTOR (Post-Confirmation Only)
 * Enforces farmerId isolation, WorkerConnection validation, idempotent clientTxId, and DB read-back verification.
 */
async function executeConfirmedOperation(farmerId, actionSpec = {}) {
  const op = String(actionSpec.operation || actionSpec.transactionType || '').toLowerCase();
  const payload = actionSpec.payload || actionSpec;
  const clientTxId = payload.clientTxId || actionSpec.clientTxId || null;

  if (op === 'expense' || op === 'expense_create') {
    const amount = Number(payload.amount);
    if (!(amount > 0)) return { success: false, error: 'Valid positive amount is required' };
    if (clientTxId) {
      const existing = await CropExpense.findOne({ farmer: farmerId, clientTxId });
      if (existing) return { success: true, idempotent: true, verified: true, entityType: 'expense', record: existing };
    }
    const created = await CropExpense.create({
      farmer: farmerId,
      cropName: (payload.cropName || 'General Farm').trim(),
      category: payload.category || 'other',
      amount,
      date: payload.transactionDate ? new Date(payload.transactionDate) : (payload.date ? new Date(payload.date) : new Date()),
      vendor: payload.vendor || '',
      description: payload.description || '',
      paymentMode: payload.paymentMode || 'cash',
      clientTxId: clientTxId || undefined,
    });
    const verifiedDoc = await CropExpense.findOne({ _id: created._id, farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'expense', record: verifiedDoc };
  }

  if (op === 'expense_update') {
    const targetId = payload.targetId || actionSpec.targetId;
    if (!targetId) return { success: false, error: 'Expense record ID is required for update' };
    const doc = await CropExpense.findOne({ _id: targetId, farmer: farmerId });
    if (!doc) return { success: false, error: 'Expense record not found for your farm' };
    const updates = payload.updates || payload;
    if (updates.amount !== undefined) {
      if (!(Number(updates.amount) > 0)) return { success: false, error: 'Amount must be positive' };
      doc.amount = Number(updates.amount);
    }
    if (updates.category) doc.category = updates.category;
    if (updates.cropName) doc.cropName = String(updates.cropName).trim();
    if (updates.description !== undefined) doc.description = String(updates.description).trim();
    if (updates.date) doc.date = new Date(updates.date);
    await doc.save();
    const verifiedDoc = await CropExpense.findOne({ _id: doc._id, farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'expense', updated: true, record: verifiedDoc };
  }

  if (op === 'expense_delete') {
    const targetId = payload.targetId || actionSpec.targetId;
    const deleted = await CropExpense.findOneAndDelete({ _id: targetId, farmer: farmerId });
    if (!deleted) return { success: false, error: 'Expense record not found' };
    return { success: true, verified: true, deleted: true, entityType: 'expense', deletedId: deleted._id.toString() };
  }

  if (op === 'sale' || op === 'sale_create') {
    const qty = Number(payload.quantity);
    const amount = Number(payload.amount || payload.totalRevenue);
    const cropName = String(payload.cropName || '').trim();
    if (!cropName || !(qty > 0) || !(amount > 0)) {
      return { success: false, error: 'Crop name, quantity, and total amount are required' };
    }
    if (clientTxId) {
      const existing = await CropSale.findOne({ farmer: farmerId, clientTxId });
      if (existing) return { success: true, idempotent: true, verified: true, entityType: 'sale', record: existing };
    }
    const unitPrice = Number(payload.rate || payload.unitPrice) > 0 ? Number(payload.rate || payload.unitPrice) : Math.round((amount / qty) * 100) / 100;
    const created = await CropSale.create({
      farmer: farmerId,
      cropName,
      quantity: qty,
      unit: payload.unit || 'quintal',
      unitPrice,
      totalRevenue: amount,
      saleDate: payload.transactionDate ? new Date(payload.transactionDate) : (payload.saleDate ? new Date(payload.saleDate) : new Date()),
      paymentStatus: payload.paymentStatus || 'received',
      amountReceived: payload.paymentStatus === 'pending' ? 0 : amount,
      buyerName: payload.buyerName || 'Local APMC Mandi',
      clientTxId: clientTxId || undefined,
    });
    const verifiedDoc = await CropSale.findOne({ _id: created._id, farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'sale', record: verifiedDoc };
  }

  if (op === 'sale_update') {
    const targetId = payload.targetId || actionSpec.targetId;
    const doc = await CropSale.findOne({ _id: targetId, farmer: farmerId });
    if (!doc) return { success: false, error: 'Crop sale record not found for your farm' };
    const updates = payload.updates || payload;
    if (updates.cropName) doc.cropName = String(updates.cropName).trim();
    if (updates.quantity !== undefined && Number(updates.quantity) > 0) doc.quantity = Number(updates.quantity);
    if (updates.unitPrice !== undefined && Number(updates.unitPrice) > 0) doc.unitPrice = Number(updates.unitPrice);
    if (updates.unit) doc.unit = updates.unit;
    if (updates.paymentStatus) doc.paymentStatus = updates.paymentStatus;
    if (updates.amount !== undefined && Number(updates.amount) > 0 && updates.unitPrice === undefined) {
      doc.totalRevenue = Number(updates.amount);
      doc.unitPrice = Math.round((doc.totalRevenue / doc.quantity) * 100) / 100;
    } else {
      doc.totalRevenue = Math.round(doc.quantity * doc.unitPrice * 100) / 100;
    }
    if (doc.paymentStatus === 'received') doc.amountReceived = doc.totalRevenue;
    await doc.save();
    const verifiedDoc = await CropSale.findOne({ _id: doc._id, farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'sale', updated: true, record: verifiedDoc };
  }

  if (op === 'sale_delete') {
    const targetId = payload.targetId || actionSpec.targetId;
    const deleted = await CropSale.findOneAndDelete({ _id: targetId, farmer: farmerId });
    if (!deleted) return { success: false, error: 'Sale record not found' };
    return { success: true, verified: true, deleted: true, entityType: 'sale', deletedId: deleted._id.toString() };
  }

  if (op === 'attendance' || op === 'attendance_create') {
    const workerId = payload.workerId;
    const status = payload.attendanceStatus || payload.status || 'present';
    if (!workerId) return { success: false, error: 'Connected worker selection is required' };
    if (clientTxId) {
      const existing = await Attendance.findOne({ farmer: farmerId, clientTxId }).populate('worker', 'name');
      if (existing) return { success: true, idempotent: true, verified: true, entityType: 'attendance', record: existing };
    }
    const workers = await getConnectedFarmerWorkers(farmerId);
    const workerObj = workers.find((w) => w._id.toString() === workerId.toString());
    if (!workerObj) return { success: false, error: 'Worker is not connected to your farm' };

    if (!['present', 'half_day', 'absent', 'overtime'].includes(status)) {
      return { success: false, error: `Invalid attendance status: ${status}` };
    }
    const rawDt = String(payload.transactionDate || payload.date || getISTNowParts().isoDate).trim();
    const isoDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDt)
      ? rawDt
      : new Date(new Date(rawDt).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
    const attDate = new Date(`${isoDay}T09:00:00.000+05:30`);
    const dayStart = new Date(`${isoDay}T00:00:00.000+05:30`);
    const dayEnd = new Date(`${isoDay}T23:59:59.999+05:30`);

    const wageRate = Number(payload.wageRate || workerObj.dailyWageRate || 500);
    let dailyWage = wageRate;
    let hoursWorked = 8;
    if (status === 'half_day') { dailyWage = Math.round(wageRate * 0.5 * 100) / 100; hoursWorked = 4; }
    else if (status === 'overtime') { dailyWage = Math.round((wageRate + 2 * (wageRate / 8) * 1.5) * 100) / 100; hoursWorked = 10; }
    else if (status === 'absent') { dailyWage = 0; hoursWorked = 0; }

    const existingSameDay = await Attendance.findOne({
      farmer: farmerId,
      worker: workerObj._id,
      date: { $gte: dayStart, $lte: dayEnd },
    });
    if (existingSameDay) {
      if (payload.resolveConflict === 'overwrite' || actionSpec.resolveConflict === 'overwrite' || payload.resolveConflict === 'update') {
        existingSameDay.status = status;
        existingSameDay.hoursWorked = hoursWorked;
        existingSameDay.wageRate = wageRate;
        existingSameDay.dailyWage = dailyWage;
        if (clientTxId) existingSameDay.clientTxId = clientTxId;
        await existingSameDay.save();
        const verifiedUpd = await Attendance.findOne({ _id: existingSameDay._id, farmer: farmerId }).populate('worker', 'name').lean();
        return { success: true, updated: true, verified: Boolean(verifiedUpd), entityType: 'attendance', record: verifiedUpd };
      }
      if (existingSameDay.status === status && existingSameDay.dailyWage === dailyWage) {
        const verifiedExisting = await Attendance.findOne({ _id: existingSameDay._id, farmer: farmerId }).populate('worker', 'name').lean();
        return { success: true, idempotent: true, verified: Boolean(verifiedExisting), entityType: 'attendance', record: verifiedExisting };
      }
      return {
        success: false,
        conflict: true,
        error: `Attendance for ${workerObj.name} on ${isoDay} already exists (${existingSameDay.status.toUpperCase()}).`,
        existingRecord: existingSameDay,
      };
    }

    const created = await Attendance.create({
      farmer: farmerId,
      worker: workerObj._id,
      date: attDate,
      status,
      hoursWorked,
      wageRate,
      dailyWage,
      cropField: payload.cropField || 'General Farm',
      activity: payload.activity || 'Farm Work',
      clientTxId: clientTxId || undefined,
    });
    const verifiedDoc = await Attendance.findOne({ _id: created._id, farmer: farmerId }).populate('worker', 'name').lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'attendance', record: verifiedDoc };
  }

  if (op === 'attendance_update') {
    const targetId = payload.targetId || actionSpec.targetId;
    const doc = await Attendance.findOne({ _id: targetId, farmer: farmerId });
    if (!doc) return { success: false, error: 'Attendance record not found for your farm' };
    const updates = payload.updates || payload;
    const nextStatus = updates.status || updates.attendanceStatus || doc.status;
    doc.status = nextStatus;
    const rate = doc.wageRate;
    if (nextStatus === 'present') { doc.dailyWage = rate; doc.hoursWorked = 8; }
    else if (nextStatus === 'half_day') { doc.dailyWage = Math.round(rate * 0.5 * 100) / 100; doc.hoursWorked = 4; }
    else if (nextStatus === 'overtime') { doc.dailyWage = Math.round((rate + 2 * (rate / 8) * 1.5) * 100) / 100; doc.hoursWorked = 10; }
    else if (nextStatus === 'absent') { doc.dailyWage = 0; doc.hoursWorked = 0; }
    await doc.save();
    const verifiedDoc = await Attendance.findOne({ _id: doc._id, farmer: farmerId }).populate('worker', 'name').lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'attendance', updated: true, record: verifiedDoc };
  }

  if (op === 'payment' || op === 'payment_create') {
    const workerId = payload.workerId;
    const amount = Number(payload.amount);
    if (!workerId || !(amount > 0)) return { success: false, error: 'Worker and positive payment amount are required' };
    if (clientTxId) {
      const existing = await Payment.findOne({ farmer: farmerId, clientTxId }).populate('worker', 'name');
      if (existing) return { success: true, idempotent: true, verified: true, entityType: 'payment', record: existing };
    }
    const workers = await getConnectedFarmerWorkers(farmerId);
    const workerObj = workers.find((w) => w._id.toString() === workerId.toString());
    if (!workerObj) return { success: false, error: 'Worker is not connected to your farm' };

    const created = await Payment.create({
      farmer: farmerId,
      worker: workerObj._id,
      amount,
      date: payload.transactionDate ? new Date(payload.transactionDate) : (payload.date ? new Date(payload.date) : new Date()),
      paymentMode: payload.paymentMode || 'cash',
      notes: payload.notes || 'Recorded via Shetisathi AI',
      clientTxId: clientTxId || undefined,
    });
    const verifiedDoc = await Payment.findOne({ _id: created._id, farmer: farmerId }).populate('worker', 'name').lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'payment', record: verifiedDoc };
  }

  if (op === 'task' || op === 'task_create') {
    if (!payload.title || !String(payload.title).trim()) return { success: false, error: 'Task title is required' };
    if (clientTxId) {
      const existing = await FarmTask.findOne({ farmer: farmerId, clientTxId });
      if (existing) return { success: true, idempotent: true, verified: true, entityType: 'task', record: existing };
    }
    const created = await FarmTask.create({
      farmer: farmerId,
      title: String(payload.title).trim().slice(0, 200),
      taskType: payload.taskType === 'reminder' ? 'reminder' : 'task',
      cropName: payload.cropName || '',
      dueDate: payload.dueDate ? new Date(payload.dueDate) : null,
      priority: ['low', 'medium', 'high'].includes(payload.priority) ? payload.priority : 'medium',
      status: 'pending',
      clientTxId: clientTxId || undefined,
    });
    const verifiedDoc = await FarmTask.findOne({ _id: created._id, farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'task', record: verifiedDoc };
  }

  if (op === 'task_delete') {
    const targetId = payload.targetId || actionSpec.targetId;
    const deleted = await FarmTask.findOneAndDelete({ _id: targetId, farmer: farmerId });
    if (!deleted) return { success: false, error: 'Task not found' };
    return { success: true, verified: true, deleted: true, entityType: 'task', deletedId: deleted._id.toString() };
  }

  if (op === 'payment_delete') {
    const targetId = payload.targetId || actionSpec.targetId;
    const deleted = await Payment.findOneAndDelete({ _id: targetId, farmer: farmerId });
    if (!deleted) return { success: false, error: 'Payment record not found' };
    return { success: true, verified: true, deleted: true, entityType: 'payment', deletedId: deleted._id.toString() };
  }

  if (op === 'weather_alert_settings_update') {
    let pref = await WeatherPreference.findOne({ farmer: farmerId });
    if (!pref) pref = new WeatherPreference({ farmer: farmerId });
    const updates = payload.updates || payload;
    if (updates.alertLocationMode && ['farm', 'current', 'both'].includes(updates.alertLocationMode)) {
      pref.alertLocationMode = updates.alertLocationMode;
    }
    if (updates.farmPreset && ['normal', 'sensitive', 'custom'].includes(updates.farmPreset)) {
      pref.farmPreset = updates.farmPreset;
    }
    if (updates.rainAlert !== undefined) pref.farmThresholds.rainAlert = Boolean(updates.rainAlert);
    if (updates.rainProbThreshold !== undefined) {
      pref.farmThresholds.rainProbThreshold = Math.max(10, Math.min(100, Number(updates.rainProbThreshold) || 60));
    }
    if (updates.windAlert !== undefined) pref.farmThresholds.windAlert = Boolean(updates.windAlert);
    if (updates.windThresholdKmh !== undefined) {
      pref.farmThresholds.windThresholdKmh = Math.max(10, Math.min(120, Number(updates.windThresholdKmh) || 35));
    }
    if (updates.tempHighThresholdC !== undefined) {
      pref.farmThresholds.tempHighThresholdC = Math.max(25, Math.min(55, Number(updates.tempHighThresholdC) || 38));
    }
    if (updates.browserNotifications !== undefined) pref.browserNotifications = Boolean(updates.browserNotifications);
    if (updates.emailNotifications !== undefined) pref.emailNotifications = Boolean(updates.emailNotifications);
    if (updates.smsNotifications !== undefined) pref.smsNotifications = Boolean(updates.smsNotifications);
    await pref.save();
    const verifiedDoc = await WeatherPreference.findOne({ farmer: farmerId }).lean();
    return { success: true, verified: Boolean(verifiedDoc), entityType: 'weather_preferences', updated: true, record: verifiedDoc };
  }

  return { success: false, error: `Unsupported operation: ${op}` };
}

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
    case 'detect_duplicate_records':
      return await detectDuplicateRecords(farmerId, args);
    case 'analyze_farm_performance':
      return await analyzeFarmPerformance(farmerId, args);
    case 'estimate_budget_plan':
      return await estimateBudgetPlan(farmerId);
    case 'compare_farm_data':
      return await compareFarmData(farmerId, args);
    case 'get_weather_preferences':
      return await getWeatherPreferences(farmerId);
    case 'get_crop_advisory_grounded':
      return await getCropAdvisoryGrounded(farmerId, args);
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
  findRecordForUpdatePreview,
  detectDuplicateRecords,
  analyzeFarmPerformance,
  estimateBudgetPlan,
  compareFarmData,
  getWeatherPreferences,
  getCropAdvisoryGrounded,
  executeConfirmedOperation,
  TOOL_REGISTRY,
};
