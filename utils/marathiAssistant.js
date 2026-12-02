const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const CropExpense = require('../models/CropExpense');
const CropSale = require('../models/CropSale');
const Crop = require('../models/Crop');
const { getFarmerWeatherContext, formatWeatherExplanationMarathi } = require('./weatherService');
const {
  getConnectedFarmerWorkers,
  getCropExpenses,
  getCropSalesAndIncome,
  getWorkerWagesAndDues,
  getMonthlyFinancialComparison,
  getDailyFarmSummary,
  getCropDoctorHistory,
  getRegisteredCrops,
  getFarmTasks,
  generateFarmReportSnapshot,
} = require('./assistantTools');
const { detectLanguageFromText, normalizeDevanagariDigits } = require('./voiceManagerAi');

/**
 * Format currency in Indian Numbering System (e.g. ₹1,25,000)
 */
function formatCurrency(amount) {
  const num = Math.round(Number(amount) || 0);
  return '₹' + num.toLocaleString('en-IN');
}

const CATEGORY_MAP = {
  seeds: 'बियाणे',
  fertilizers: 'रासायनिक व सेंद्रिय खते',
  pesticides: 'कीटकनाशके व फवारणी औषधे',
  irrigation: 'पाणी व सिंचन',
  fuel: 'डिझेल व इंधन',
  machinery: 'ट्रॅक्टर व मशिनरी भाडे',
  labor_misc: 'इतर मजुरी व काम',
  transport: 'वाहतूक व हमाली',
  other: 'इतर शेती खर्च',
  worker_wages: 'मजुरांची हजेरी मजुरी',
};

const CATEGORY_MAP_EN = {
  seeds: 'Seeds',
  fertilizers: 'Fertilizers',
  pesticides: 'Pesticides & Spraying',
  irrigation: 'Irrigation & Water',
  fuel: 'Fuel & Diesel',
  machinery: 'Machinery & Tractor',
  labor_misc: 'Misc. Labor',
  transport: 'Transport & Freight',
  other: 'Other Expenses',
  worker_wages: 'Worker Wages',
};

const PERIOD_LABELS_MR = {
  today: 'आजचा',
  yesterday: 'कालचा',
  this_week: 'या आठवड्यातील',
  last_week: 'मागील आठवड्यातील',
  this_month: 'या महिन्यातील',
  last_month: 'मागील महिन्यातील',
  this_year: 'या वर्षातील',
  all: 'एकूण',
};

const PERIOD_LABELS_EN = {
  today: "today's",
  yesterday: "yesterday's",
  this_week: 'this week',
  last_week: 'last week',
  this_month: 'this month',
  last_month: 'last month',
  this_year: 'this year',
  all: 'overall',
};

const CROP_ALIASES = {
  'कापूस': ['कापूस', 'कपाशी', 'कापसाचा', 'कापसावर', 'कापसाचे', 'कापसाची', 'cotton', 'kapus', 'kapas', 'kapsacha'],
  'सोयाबीन': ['सोयाबीन', 'सोया', 'सोयाबीनचा', 'सोयाबीनचे', 'सोयाबीनची', 'soybean', 'soya', 'soyabean', 'soyabeanache'],
  'कांदा': ['कांदा', 'कांद्याचा', 'कांद्याचे', 'कांद्याची', 'कांद्याला', 'onion', 'kanda', 'kandyacha'],
  'ऊस': ['ऊस', 'उसाचा', 'उसाचे', 'उसाची', 'उसावर', 'sugarcane', 'us', 'oosa', 'usacha'],
  'गहू': ['गहू', 'गव्हाचा', 'गव्हाचे', 'गव्हाची', 'wheat', 'gahu', 'gehu', 'gavhacha'],
  'मका': ['मका', 'मक्याचा', 'मक्याचे', 'मक्याची', 'maize', 'corn', 'maka', 'makyacha'],
  'हरभरा': ['हरभरा', 'चना', 'हरभऱ्याचा', 'हरभऱ्याचे', 'gram', 'chickpea', 'harbhara', 'chana'],
  'टोमॅटो': ['टोमॅटो', 'टोमॅटोचा', 'टोमॅटोचे', 'tomato', 'tamatar'],
  'डाळिंब': ['डाळिंब', 'डाळिंबाचा', 'डाळिंबाचे', 'pomegranate', 'dalimb'],
  'द्राक्षे': ['द्राक्षे', 'द्राक्ष', 'द्राक्षांचा', 'grapes', 'draksh'],
  'हळद': ['हळद', 'हळदीचा', 'हळदीचे', 'turmeric', 'halad'],
  'आले': ['आल्याचा', 'आल्याचे', 'आल्याची', 'आले पीक', 'आल्याचे पीक', 'ginger', 'aale pik'],
  'बाजरी': ['बाजरी', 'बाजरीचा', 'बाजरीचे', 'bajra', 'bajari'],
  'ज्वारी': ['ज्वारी', 'ज्वारीचा', 'ज्वारीचे', 'jowar', 'jwari'],
};

const CATEGORY_ALIASES = {
  fertilizers: [
    'खत', 'खते', 'खतांचा', 'खतांवर', 'खतावर', 'खताचे', 'खतांची', 'युरिया', 'डीएपी', 'खतपाणी', 'सेंद्रिय', 'रासायनिक',
    'fertilizer', 'fertilizers', 'urea', 'dap', 'khat', 'kht',
  ],
  seeds: [
    'बियाणे', 'बियाण्यांचा', 'बियाण्यांचे', 'बियाण्यावर', 'बी-बियाणे', 'बी', 'बियाण', 'बियाण्या',
    'seed', 'seeds', 'biyane', 'beej',
  ],
  pesticides: [
    'औषध', 'औषधे', 'औषधांचा', 'औषधांवर', 'औषधावर', 'कीटकनाशक', 'कीटकनाशके', 'कीटकनाशकांचा', 'बुरशीनाशक',
    'pesticide', 'pesticides', 'insecticide', 'aushadh',
  ],
  fuel: [
    'डिझेल', 'डिझेलचा', 'डिझेलवर', 'डिझेलचे', 'पेट्रोल', 'इंधन', 'तेल',
    'fuel', 'diesel', 'petrol', 'indhan',
  ],
  machinery: [
    'ट्रॅक्टर', 'ट्रॅक्टरचा', 'ट्रॅक्टरवर', 'ट्रॅक्टरचे', 'नांगरणी', 'रोटाव्हेटर', 'मशिनरी', 'अवजारे', 'यंत्रे',
    'machinery', 'tractor', 'yantra', 'rotavator', 'nangarni',
  ],
  irrigation: [
    'पाणी', 'पाण्याचा', 'पाण्याचे', 'सिंचन', 'ठिबक', 'तुषार', 'विहीर', 'मोटर', 'लाइट बिल', 'वीज बिल',
    'irrigation', 'water', 'drip', 'pani', 'electricity',
  ],
  transport: [
    'वाहतूक', 'वाहतुकीचा', 'वाहतुकीचे', 'गाडीभाडे', 'हमाली', 'टेंपो',
    'transport', 'hamali', 'tempo', 'freight', 'vahtuk',
  ],
  labor_misc: [
    'निंदणी', 'खुरपणी', 'छाटणी', 'तोडणी', 'इतर काम', 'श्रम',
    'weeding', 'khurpani', 'todani',
  ],
};

function normalizeQuery(text) {
  if (!text) return '';
  return normalizeDevanagariDigits(String(text))
    .toLowerCase()
    .replace(/[?!,.:;"'(){}[\]\-–—/\\@#$%^&*+=<>~`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDatePeriod(normalizedQuery) {
  const q = normalizedQuery || '';
  if (/(मागील\s*महिन|मागच्या\s*महिन|गेल्या\s*महिन|last\s*month|previous\s*month)/i.test(q)) {
    return 'last_month';
  }
  if (/(या\s*महिन|ह्या\s*महिन|हा\s*महिना|चालू\s*महिन|this\s*month|current\s*month)/i.test(q)) {
    return 'this_month';
  }
  if (/(मागील\s*आठवड|मागच्या\s*आठवड|गेल्या\s*आठवड|last\s*week|previous\s*week)/i.test(q)) {
    return 'last_week';
  }
  if (/(या\s*आठवड|ह्या\s*आठवड|हा\s*आठवडा|चालू\s*आठवड|this\s*week|current\s*week)/i.test(q)) {
    return 'this_week';
  }
  if (/(या\s*वर्षा|ह्या\s*वर्षी|चालू\s*वर्ष|this\s*year|current\s*year)/i.test(q)) {
    return 'this_year';
  }
  if (/(कालचा|कालची|कालचे|काल\b|yesterday)/i.test(q)) {
    return 'yesterday';
  }
  if (/(आजचा|आजची|आजचे|आज\b|today)/i.test(q)) {
    return 'today';
  }
  return null;
}

/**
 * Fetch complete live financial context for a farmer from MongoDB.
 */
async function getFarmerDatabaseContext(farmerId) {
  const [salesAgg, cropSales, expensesAgg, categoryExpenses, cropExpenses, attendanceAgg, paymentsAgg, connectedWorkers, activeCrops] =
    await Promise.all([
      CropSale.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: null, totalRevenue: { $sum: '$totalRevenue' }, totalReceived: { $sum: '$amountReceived' }, totalSalesCount: { $sum: 1 } } },
      ]),
      CropSale.aggregate([
        { $match: { farmer: farmerId } },
        {
          $group: {
            _id: '$cropName',
            totalRevenue: { $sum: '$totalRevenue' },
            totalReceived: { $sum: '$amountReceived' },
            totalQuantity: { $sum: '$quantity' },
            unit: { $first: '$unit' },
            count: { $sum: 1 },
          },
        },
        { $sort: { totalRevenue: -1 } },
      ]),
      CropExpense.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: null, totalAmount: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      CropExpense.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { total: -1 } },
      ]),
      CropExpense.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: '$cropName', total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { total: -1 } },
      ]),
      Attendance.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: null, totalWagesEarned: { $sum: '$dailyWage' }, totalDaysWorked: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } } } },
      ]),
      Payment.aggregate([
        { $match: { farmer: farmerId } },
        { $group: { _id: null, totalPaid: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      getConnectedFarmerWorkers(farmerId),
      Crop.find({ farmer: farmerId }).sort({ areaAcres: -1 }).lean(),
    ]);

  const totalRevenue = salesAgg[0]?.totalRevenue || 0;
  const totalReceived = salesAgg[0]?.totalReceived || 0;
  const pendingFromBuyers = Math.max(0, totalRevenue - totalReceived);
  const totalCropExpenses = expensesAgg[0]?.totalAmount || 0;
  const totalWagesIncurred = attendanceAgg[0]?.totalWagesEarned || 0;
  const totalDaysWorked = attendanceAgg[0]?.totalDaysWorked || 0;
  const totalWagesPaid = paymentsAgg[0]?.totalPaid || 0;
  const pendingWorkerDues = Math.max(0, totalWagesIncurred - totalWagesPaid);

  const workerBalances = await Promise.all(
    connectedWorkers.map(async (worker) => {
      const [attData, payData] = await Promise.all([
        Attendance.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          {
            $group: {
              _id: null,
              totalEarned: { $sum: '$dailyWage' },
              daysWorked: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 0, 1] } },
            },
          },
        ]),
        Payment.aggregate([
          { $match: { worker: worker._id, farmer: farmerId } },
          { $group: { _id: null, totalPaid: { $sum: '$amount' }, lastDate: { $max: '$date' } } },
        ]),
      ]);
      const earned = attData[0]?.totalEarned || 0;
      const paid = payData[0]?.totalPaid || 0;
      return {
        id: worker._id,
        name: worker.name,
        phone: worker.phone,
        status: worker.status,
        dailyWageRate: worker.dailyWageRate,
        daysWorked: attData[0]?.daysWorked || 0,
        totalEarned: earned,
        totalPaid: paid,
        pendingWages: earned - paid,
        lastPaymentDate: payData[0]?.lastDate || null,
      };
    })
  );

  const workersWithPending = workerBalances.filter((w) => w.pendingWages > 0);
  const totalOperationalExpenses = totalCropExpenses + totalWagesIncurred;
  const netProfitLoss = totalRevenue - totalOperationalExpenses;
  const profitMargin = totalRevenue > 0 ? ((netProfitLoss / totalRevenue) * 100).toFixed(1) : 0;

  return {
    totalRevenue,
    totalReceived,
    pendingFromBuyers,
    cropSales,
    totalCropExpenses,
    categoryExpenses,
    cropExpenses,
    totalWagesIncurred,
    totalDaysWorked,
    totalWagesPaid,
    pendingWorkerDues,
    workerBalances,
    workersWithPending,
    activeCrops,
    totalOperationalExpenses,
    netProfitLoss,
    profitMargin,
  };
}

/**
 * Intent Detector with period filters and multi-turn conversation follow-up resolution.
 */
function detectIntent(rawQuery, context, previousContext = null) {
  const q = normalizeQuery(rawQuery);
  const explicitPeriod = detectDatePeriod(q);
  const isFollowUpPhrase =
    /(त्यामध्ये|त्यापैकी|त्यात|यातील|त्यावर|त्याचा|त्याची|त्यांचे|आणि त्या|आता\s*मागील|पण\s*सांग|सुद्धा\s*सांग|out of that|in that|of those|among them|and on|how about|what about)/i.test(
      q
    );

  // 0. Report generation (respect explicit periods like last_month, last_week, yesterday, this_month, or follow-up)
  const asksReport = /(रिपोर्ट|अहवाल|report|pdf|excel|csv|डाउनलोड|download)/i.test(q);
  if (asksReport) {
    if (explicitPeriod && explicitPeriod !== 'today') {
      return { type: 'full_report', period: explicitPeriod };
    }
    if (isFollowUpPhrase && previousContext?.period) {
      return { type: 'full_report', period: previousContext.period };
    }
    if (
      /(आजचा\s*(शेती|शेत|दैनिक|एकूण)?\s*(रिपोर्ट|अहवाल|सारांश|report|summary)|दैनिक\s*(रिपोर्ट|अहवाल|report)|daily\s*(farm\s*)?(report|summary))/i.test(q) ||
      q.includes('आज') || q.includes('daily')
    ) {
      return { type: 'daily_summary', period: 'today' };
    }
    if (/(संपूर्ण|मासिक|मजुरी|कामगार|आर्थिक|full|monthly|worker|financial|pdf|excel)/i.test(q)) {
      return {
        type: 'full_report',
        period: explicitPeriod || previousContext?.period || 'this_month',
        reportType: /(कामगार|मजुरी|worker|salary|wage)/i.test(q) ? 'worker' : 'financial',
      };
    }
    return { type: 'daily_summary', period: 'today' };
  }

  // 0.1 Farm Tasks & Reminders read query
  if (
    /(प्रलंबित\s*कामे|माझी\s*कामे|आजची\s*कामे|आठवणी|रिमाइंडर|pending\s*tasks|farm\s*tasks|upcoming\s*reminders|reminders)/i.test(q) &&
    !/(जोड|लावा|बनव|ठेव|create|add|set|schedule)/i.test(q)
  ) {
    return { type: 'farm_tasks' };
  }

  // 0.25 Monthly Financial Comparison
  if (/(तुलना|मागील महिन्यापेक्षा|मागच्या महिन्यापेक्षा|compare|comparison|month over month|vs last month)/i.test(q)) {
    return { type: 'monthly_comparison' };
  }

  // 0.5 Crop Doctor History / Disease Diagnosis query
  if (
    /(पीक\s*डॉक्टर|रोग\s*निदान|निदान\s*इतिहास|मागील\s*निदान|crop\s*doctor|diagnosis\s*history|past\s*diagnos|leaf\s*disease\s*history)/i.test(
      q
    )
  ) {
    return { type: 'crop_doctor' };
  }

  // 1. Greeting or Help
  const greetingKeywords = [
    'नमस्कार', 'राम राम', 'हॅलो', 'हाय', 'मदत', 'काय विचारू', 'पर्याय', 'मदतनीस', 'धन्यवाद', 'थँक्यू', 'आभार',
    'namaskar', 'ram ram', 'hello', 'hi', 'help', 'madat', 'thanks', 'thank you', 'dhanyawad',
  ];
  if (
    greetingKeywords.some((k) => q.includes(k)) &&
    q.split(' ').length <= 4 &&
    !q.includes('खर्च') &&
    !q.includes('मजुरी') &&
    !q.includes('उत्पन्न') &&
    !q.includes('expense')
  ) {
    return { type: 'greeting' };
  }

  // 1.5 Weather Queries
  const weatherTerms = [
    'हवामान', 'अंदाज', 'पाऊस', 'पावसाची', 'पावसाचा', 'पावसाबद्दल', 'पावसाचे', 'पाऊस पडणार',
    'तापमान', 'उष्णता', 'थंडी', 'ऊन', 'आर्द्रता', 'दमट', 'ओलावा', 'वाऱ्याचा', 'वारा', 'वादळ',
    'फवारणी', 'फवारू', 'फवारावे', 'औषध फवारणी', 'वातावरण', 'हवामानाचा',
    'weather', 'forecast', 'rain', 'temperature', 'humidity', 'wind', 'spray', 'spraying',
  ];
  const isFinancialExpenseQuery =
    q.includes('खर्च') || q.includes('बिल') || q.includes('रुपये गेले') || q.includes('पैसे गेले') ||
    q.includes('विक्री') || q.includes('मजुरी') || q.includes('ताळेबंद') || q.includes('बाकी') ||
    q.includes('expense') || q.includes('sale') || q.includes('wage');

  if (weatherTerms.some((term) => q.includes(term)) && !isFinancialExpenseQuery) {
    let subIntent = 'general';
    if (q.includes('फवारणी') || q.includes('फवारू') || q.includes('फवारावे') || q.includes('spray')) subIntent = 'spray';
    else if (q.includes('उद्या') || q.includes('उद्याचे') || q.includes('उद्याचा') || q.includes('tomorrow')) subIntent = 'tomorrow';
    else if (q.includes('पाऊस') || q.includes('पावसाची') || q.includes('पावसाचा') || q.includes('rain')) subIntent = 'rain';
    else if (q.includes('तापमान') || q.includes('उष्णता') || q.includes('थंडी') || q.includes('ऊन') || q.includes('temperature')) subIntent = 'temperature';
    else if (q.includes('पिक') || q.includes('पिकावर') || q.includes('पिकासाठी') || q.includes('crop')) subIntent = 'crops';
    return { type: 'weather', subIntent };
  }

  // 2. Worker Entity
  let matchedWorker = null;
  if (context.workerBalances && context.workerBalances.length > 0) {
    for (const w of context.workerBalances) {
      const parts = w.name.toLowerCase().split(' ');
      for (const part of parts) {
        if (part.length >= 3) {
          const cleanPart = part.replace(/[^\w\u0900-\u097F]/g, '');
          if (cleanPart && q.includes(cleanPart)) {
            matchedWorker = w;
            break;
          }
        }
      }
      if (matchedWorker) break;
    }
  }

  // 3. Crop Entity
  let matchedCropName = null;
  let matchedCropDisplay = null;
  for (const [cropDisplay, aliases] of Object.entries(CROP_ALIASES)) {
    for (const alias of aliases) {
      if (q.includes(alias.toLowerCase())) {
        matchedCropName = alias;
        matchedCropDisplay = cropDisplay;
        break;
      }
    }
    if (matchedCropName) break;
  }
  if (!matchedCropName && context.activeCrops) {
    for (const c of context.activeCrops) {
      if (c.cropName && q.includes(c.cropName.toLowerCase())) {
        matchedCropName = c.cropName;
        matchedCropDisplay = c.cropName;
        break;
      }
    }
  }
  if (!matchedCropName) {
    const allDBCropNames = [...context.cropExpenses.map((e) => e._id), ...context.cropSales.map((s) => s._id)];
    for (const dbName of allDBCropNames) {
      if (dbName && q.includes(dbName.toLowerCase())) {
        matchedCropName = dbName;
        matchedCropDisplay = dbName;
        break;
      }
    }
  }

  // 4. Category Entity
  let matchedCategory = null;
  for (const [catKey, aliases] of Object.entries(CATEGORY_ALIASES)) {
    for (const alias of aliases) {
      if (q.includes(alias.toLowerCase())) {
        matchedCategory = catKey;
        break;
      }
    }
    if (matchedCategory) break;
  }

  // 5. Intent Scores
  let workerScore = 0;
  const workerTerms = [
    'मजुरी', 'मजूर', 'मजुरांचे', 'मजुरांना', 'मजुराला', 'कामगार', 'कामगारांचे', 'कामगारांना', 'कामगाराला',
    'हजेरी', 'हजेरीचे', 'रोजंदारी', 'वेतन', 'पगार', 'पगाराचे', 'बाकी', 'देणे', 'देणी', 'राहिले',
    'द्यायचे', 'पैसे बाकी', 'रुपये बाकी', 'शिल्लक मजुरी',
    'majuri', 'majur', 'kamgar', 'hajeri', 'pagar', 'baki', 'worker', 'workers', 'wage', 'wages', 'salary', 'attendance', 'payment history',
  ];
  workerTerms.forEach((term) => { if (q.includes(term)) workerScore += 2; });
  if (q.includes('पैसे बाकी') || q.includes('देणे राहिले') || q.includes('बाकी मजुरी') || q.includes('pending wage') || q.includes('pending salary')) workerScore += 4;
  if (matchedWorker) workerScore += 5;

  let expenseScore = 0;
  const expenseTerms = [
    'खर्च', 'खर्चाचा', 'खर्चाचे', 'खर्चाची', 'खर्चामध्ये', 'खर्चाबाबत', 'खर्चिले', 'लागले', 'गेले',
    'रुपये गेले', 'पैसे गेले', 'निविष्ठा', 'भांडवल', 'बिल', 'किती गेले', 'किती लागले',
    'kharch', 'kharcha', 'expense', 'expenses', 'cost', 'spending', 'spent',
  ];
  expenseTerms.forEach((term) => { if (q.includes(term)) expenseScore += 2; });
  if (matchedCategory) expenseScore += 4;

  let incomeScore = 0;
  const incomeTerms = [
    'विक्री', 'विक्रीचे', 'विक्रीतून', 'विकले', 'विकला', 'विकली', 'उत्पन्न', 'उत्पन्नाचा', 'उत्पन्नाचे',
    'शेतमाल', 'माल विकला', 'पैसे आले', 'रुपये आले', 'मिळाले', 'कमाई', 'आवक', 'जमा', 'मंडी',
    'vikri', 'utpanna', 'income', 'sale', 'sales', 'revenue',
  ];
  incomeTerms.forEach((term) => { if (q.includes(term)) incomeScore += 2; });
  if (q.includes('पैसे आले') || q.includes('रुपये आले') || q.includes('पैसे मिळाले') || q.includes('विकून किती')) incomeScore += 5;

  let budgetScore = 0;
  const budgetTerms = [
    'ताळेबंद', 'हिशोब', 'शिल्लक', 'उरले', 'बजेट', 'नफा', 'फायदा', 'तोटा', 'नुकसान', 'परवडली', 'आर्थिक',
    'budget', 'profit', 'loss', 'net profit', 'balance', 'financial summary',
  ];
  budgetTerms.forEach((term) => { if (q.includes(term)) budgetScore += 2; });

  // Apply conversation context for follow-ups (e.g., "त्यामध्ये खतावर किती खर्च झाला?")
  const effectivePeriod =
    explicitPeriod ||
    ((isFollowUpPhrase || (matchedCategory && !explicitPeriod)) && previousContext?.period ? previousContext.period : 'all');

  if (matchedWorker || (!matchedCategory && !matchedCropName && workerScore >= Math.max(expenseScore, incomeScore, budgetScore) && workerScore > 0)) {
    return {
      type: 'worker_wages',
      worker: matchedWorker,
      workerName: matchedWorker?.name || previousContext?.workerName || null,
      period: effectivePeriod,
      askAttendance: /(हजेरी|attendance|present|absent|काम केले)/i.test(q),
      askPayments: /(पेमेंट|दिली|दिला|history|इतिहास|दिलेली|payments)/i.test(q),
    };
  }

  if (matchedCropName) {
    if (incomeScore > expenseScore) {
      return { type: 'income_sales', cropName: matchedCropName, cropDisplayName: matchedCropDisplay, period: effectivePeriod };
    }
    if (expenseScore > incomeScore || matchedCategory) {
      return { type: 'crop_expense', cropName: matchedCropName, cropDisplayName: matchedCropDisplay, category: matchedCategory, period: effectivePeriod };
    }
    return { type: 'crop_360_ledger', cropName: matchedCropName, cropDisplayName: matchedCropDisplay, period: effectivePeriod };
  }

  const maxScore = Math.max(workerScore, expenseScore, incomeScore, budgetScore);
  if (maxScore > 0) {
    if (maxScore === budgetScore) return { type: 'budget_summary', period: effectivePeriod };
    if (maxScore === workerScore) return { type: 'worker_wages', period: effectivePeriod };
    if (maxScore === expenseScore) return { type: 'crop_expense', category: matchedCategory, period: effectivePeriod };
    if (maxScore === incomeScore) return { type: 'income_sales', period: effectivePeriod };
  }

  // Pure follow-up inheriting topic + switching/inheriting period (e.g. "आणि खतावर?", "आता मागील आठवड्याचा पण सांग")
  if (isFollowUpPhrase && previousContext?.topic) {
    const nextPeriod = explicitPeriod || previousContext.period || 'all';
    if (previousContext.topic === 'expenses' || matchedCategory) {
      return { type: 'crop_expense', category: matchedCategory || previousContext.category || null, cropName: previousContext.cropName || null, period: nextPeriod };
    }
    if (previousContext.topic === 'sales') {
      return { type: 'income_sales', cropName: previousContext.cropName || null, period: nextPeriod };
    }
    if (previousContext.topic === 'budget' || previousContext.topic === 'daily_summary' || previousContext.topic === 'full_report') {
      return { type: 'budget_summary', period: nextPeriod };
    }
    if (previousContext.topic === 'workers') {
      return { type: 'worker_wages', workerName: previousContext.workerName || null, period: nextPeriod };
    }
  }

  if (q.includes('पीक') || q.includes('पिके') || q.includes('क्षेत्र') || q.includes('वाण') || q.includes('हंगाम') || q.includes('crop')) {
    return { type: 'crop_info' };
  }

  return { type: 'unknown' };
}

function generateDynamicShortcuts(context, currentIntent, lang = 'mr') {
  const isEn = lang === 'en';
  if (currentIntent === 'weather') {
    return isEn
      ? ['🌧️ Will it rain today?', '📅 Tomorrow forecast', '🌿 Safe to spray today?', '📋 Daily Farm Report', '💰 Total expenses']
      : ['🌧️ आज पाऊस पडणार आहे का?', '📅 उद्याचे हवामान कसे असेल?', '🌿 आज फवारणी करावी का?', '📋 आजचा शेती Report', '💰 एकूण शेती खर्च किती?'];
  }
  const shortcuts = [];
  if (context.workersWithPending?.length > 0) {
    const first = context.workersWithPending[0].name.split(' ')[0];
    shortcuts.push(isEn ? `${first}'s pending wages?` : `${first}चे बाकी पैसे किती?`);
  }
  if (context.activeCrops?.length > 0) {
    const topCrop = context.activeCrops[0].cropName;
    shortcuts.push(isEn ? `${topCrop} performance` : `${topCrop} पिकाचा खर्च व नफा`);
  }
  shortcuts.push(isEn ? '📋 Daily Farm Report' : '📋 माझा आजचा शेती Report सांग');
  shortcuts.push(isEn ? '💰 This month expenses' : '💰 या महिन्यात माझा खर्च किती झाला?');
  shortcuts.push(isEn ? '👷 Pending worker dues' : '👷 मजुरांची बाकी मजुरी');
  shortcuts.push(isEn ? '🌾 Crop sales income' : '🌾 शेतमाल विक्री व उत्पन्न');
  return shortcuts.slice(0, 5);
}

/**
 * Process natural language Marathi / English query using database-grounded tools.
 */
async function processFarmerQuery(farmerId, rawQuery, farmerUser, arg4 = {}, arg5 = {}) {
  let options = arg5 && typeof arg5 === 'object' ? { ...arg5 } : {};
  let preloadedWeather = options.weatherContext || null;
  if (arg4 && typeof arg4 === 'object') {
    if (arg4.activeLocation) {
      preloadedWeather = arg4;
    } else {
      options = { ...arg4, ...options };
      preloadedWeather = options.weatherContext || preloadedWeather;
    }
  }

  const query = (rawQuery || '').trim();
  const lang = detectLanguageFromText(query, options.lang === 'en' ? 'en' : 'mr');
  const isEn = lang === 'en';
  const context = await getFarmerDatabaseContext(farmerId);

  const farmerName = farmerUser?.name || (isEn ? 'Farmer' : 'शेतकरी मित्र');
  const farmName = farmerUser?.farmName || (isEn ? 'Your Farm' : 'आपले शेत');

  const intent = detectIntent(query, context, options.previousContext || null);
  const period = intent.period || 'all';
  const periodLabel = isEn ? (PERIOD_LABELS_EN[period] || 'overall') : (PERIOD_LABELS_MR[period] || 'एकूण');

  let reply = '';
  let speechText = '';
  let reportDownloads = [];
  const quickReplies = generateDynamicShortcuts(context, intent.type, lang);
  let contextMeta = {
    topic: null,
    period,
    cropName: intent.cropName || null,
    category: intent.category || null,
    workerName: intent.workerName || null,
  };

  switch (intent.type) {
    case 'full_report': {
      const snap = await generateFarmReportSnapshot(farmerId, {
        period: intent.period || 'this_month',
        reportType: intent.reportType || 'financial',
      });
      contextMeta.topic = 'full_report';
      contextMeta.period = snap.period;
      reportDownloads = snap.downloads || [];
      const m = snap.metrics || {};
      const isProfit = m.netProfit >= 0;

      if (isEn) {
        reply = `📑 **${farmName} – Complete Farm Report (${PERIOD_LABELS_EN[snap.period] || snap.period}):**\n\n`;
        reply += `• 🌾 **Crop Sales Revenue:** ${formatCurrency(m.totalSalesRevenue)} (${m.salesCount} sales)\n`;
        reply += `• 💰 **Farm Input Expenses:** ${formatCurrency(m.totalCropExpenses)} (${m.expenseCount} entries)\n`;
        reply += `• 👷 **Worker Wages Incurred:** ${formatCurrency(m.totalWagesIncurred)} (Paid: ${formatCurrency(m.totalWagesPaid)}, Pending: ${formatCurrency(m.totalWagesPending)})\n`;
        reply += `• 📊 **Total Cost:** ${formatCurrency(m.totalCost)}\n`;
        reply += `• ${isProfit ? '📈' : '📉'} **Net ${isProfit ? 'Profit' : 'Loss'}:** **${formatCurrency(m.netProfit)}** (${m.profitMargin}%)\n\n`;
        reply += `You can download verified PDF or Excel/CSV copies below.`;
        speechText = `Your ${PERIOD_LABELS_EN[snap.period] || snap.period} farm report is ready. Total revenue ${formatCurrency(m.totalSalesRevenue)}, total expenses ${formatCurrency(m.totalCost)}, and net ${isProfit ? 'profit' : 'loss'} ${formatCurrency(m.netProfit)}.`;
      } else {
        reply = `📑 **${farmName} – ${PERIOD_LABELS_MR[snap.period] || snap.period} संपूर्ण शेती अहवाल:**\n\n`;
        reply += `• 🌾 **पीक विक्री उत्पन्न:** **${formatCurrency(m.totalSalesRevenue)}** (${m.salesCount} नोंदी)\n`;
        reply += `• 💰 **शेती निविष्ठा खर्च:** **${formatCurrency(m.totalCropExpenses)}** (${m.expenseCount} नोंदी)\n`;
        reply += `• 👷 **कामगार मजुरी (एकूण देय):** **${formatCurrency(m.totalWagesIncurred)}** (दिलेली: ${formatCurrency(m.totalWagesPaid)}, बाकी: ${formatCurrency(m.totalWagesPending)})\n`;
        reply += `• 📉 **एकूण खर्च:** **${formatCurrency(m.totalCost)}**\n`;
        reply += `• ${isProfit ? '📈' : '📉'} **निव्वळ ${isProfit ? 'नफा' : 'तोटा'}:** **${formatCurrency(m.netProfit)}** (${m.profitMargin}%)\n\n`;
        if (snap.cropPerformance?.length > 0) {
          const active = snap.cropPerformance.filter((c) => c.salesRevenue > 0 || c.cropExpenses > 0).slice(0, 3);
          if (active.length > 0) {
            reply += `🌱 **प्रमुख पिके:** ${active.map((c) => `${c.cropName} (निव्वळ ${formatCurrency(c.netProfit)})`).join(' | ')}\n\n`;
          }
        }
        reply += `⬇️ खालील बटणावरून सत्यापित **PDF** किंवा **Excel / CSV** रिपोर्ट डाउनलोड करा.`;
        speechText = `${PERIOD_LABELS_MR[snap.period] || snap.period} संपूर्ण अहवाल तयार आहे. एकूण विक्री ${formatCurrency(m.totalSalesRevenue)}, एकूण खर्च ${formatCurrency(m.totalCost)} आणि निव्वळ ${isProfit ? 'नफा' : 'तोटा'} ${formatCurrency(m.netProfit)} आहे.`;
      }
      break;
    }

    case 'farm_tasks': {
      contextMeta.topic = 'farm_tasks';
      const taskRes = await getFarmTasks(farmerId, { status: 'pending' });
      if (isEn) {
        reply = `📌 **Pending Farm Tasks & Reminders (${taskRes.count}):**\n\n`;
        if (taskRes.count > 0) {
          taskRes.tasks.slice(0, 8).forEach((t, idx) => {
            const dStr = t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : 'No due date';
            reply += `${idx + 1}. **${t.title}** (${t.taskType}, ${dStr})\n`;
          });
        } else {
          reply += `No pending farm tasks or reminders right now.`;
        }
        speechText = `You have ${taskRes.count} pending farm tasks or reminders.`;
      } else {
        reply = `📌 **प्रलंबित शेती कामे व आठवणी (${taskRes.count}):**\n\n`;
        if (taskRes.count > 0) {
          taskRes.tasks.slice(0, 8).forEach((t, idx) => {
            const dStr = t.dueDate ? new Date(t.dueDate).toLocaleDateString('mr-IN') : 'तारीख नाही';
            reply += `${idx + 1}. **${t.title}** (${t.taskType === 'reminder' ? 'आठवण' : 'काम'} • ${dStr})\n`;
          });
        } else {
          reply += `सध्या कोणतेही प्रलंबित शेती काम किंवा आठवण नाही.\n`;
        }
        speechText = `सध्या आपली ${taskRes.count} शेती कामे प्रलंबित आहेत.`;
      }
      break;
    }

    case 'daily_summary': {
      const report = await getDailyFarmSummary(farmerId, { date: options.clientDate });
      contextMeta.topic = 'daily_summary';

      if (isEn) {
        reply = `📋 **Daily Farm Report (${report.date}):**\n\n`;
        reply += `• 🌾 **Today's Sales:** ${formatCurrency(report.sales.totalAmount)} (${report.sales.count} records)\n`;
        reply += `• 💰 **Today's Expenses:** ${formatCurrency(report.expenses.totalAmount)} (${report.expenses.count} records)\n`;
        reply += `• 👷 **Today's Attendance:** ${report.attendance.presentCount} present, ${report.attendance.absentCount} absent (${report.attendance.totalMarked} marked)\n`;
        reply += `• 💵 **Worker Payments:** ${formatCurrency(report.payments.totalAmount)} (${report.payments.count} payments)\n`;
        if (report.weather?.tempC !== null && report.weather?.tempC !== undefined) {
          reply += `• 🌦️ **Weather (${report.weather.locationName}):** ${report.weather.tempC}°C, ${report.weather.conditionEn || ''}, Rain chance ${report.weather.rainChancePercent ?? 0}%\n`;
        }
        if (report.weather?.activeAlerts?.length > 0) {
          reply += `• ⚠️ **Weather Alerts:** ${report.weather.activeAlerts.map((a) => a.titleEn || a.titleMr).join('; ')}\n`;
        }
        if (report.pendingTasks.pendingAttendanceCorrections > 0) {
          reply += `• 📌 **Pending Tasks:** ${report.pendingTasks.pendingAttendanceCorrections} attendance correction request(s)\n`;
        }
        speechText = `Today's farm report: Sales ${formatCurrency(report.sales.totalAmount)}, expenses ${formatCurrency(report.expenses.totalAmount)}, ${report.attendance.presentCount} workers present, and payments recorded ${formatCurrency(report.payments.totalAmount)}.`;
      } else {
        reply = `📋 **दैनिक शेती अहवाल (${report.date}):**\n\n`;
        reply += `• 🌾 **आजची पीक विक्री:** **${formatCurrency(report.sales.totalAmount)}** (${report.sales.count} नोंदी)\n`;
        reply += `• 💰 **आजचा शेती खर्च:** **${formatCurrency(report.expenses.totalAmount)}** (${report.expenses.count} नोंदी)\n`;
        reply += `• 👷 **आजची कामगार हजेरी:** **${report.attendance.presentCount} हजर**, ${report.attendance.absentCount} गैरहजर (एकूण ${report.attendance.totalMarked})\n`;
        reply += `• 💵 **आज दिलेली मजुरी:** **${formatCurrency(report.payments.totalAmount)}** (${report.payments.count} देयके)\n`;
        if (report.weather?.tempC !== null && report.weather?.tempC !== undefined) {
          reply += `• 🌦️ **हवामान (${report.weather.locationName}):** ${report.weather.tempC}°C, ${report.weather.conditionMr || ''}, पाऊस शक्यता ${report.weather.rainChancePercent ?? 0}%\n`;
        }
        if (report.weather?.activeAlerts?.length > 0) {
          reply += `• ⚠️ **हवामान इशारे:** ${report.weather.activeAlerts.map((a) => a.titleMr).join('; ')}\n`;
        } else {
          reply += `• ✅ **हवामान इशारे:** सध्या कोणताही गंभीर इशारा नाही.\n`;
        }
        if (report.pendingTasks.pendingAttendanceCorrections > 0 || report.pendingTasks.upcomingHarvests.length > 0) {
          const parts = [];
          if (report.pendingTasks.pendingAttendanceCorrections > 0) {
            parts.push(`${report.pendingTasks.pendingAttendanceCorrections} हजेरी दुरुस्ती विनंत्या प्रलंबित`);
          }
          if (report.pendingTasks.upcomingHarvests.length > 0) {
            parts.push(`पीक काढणी नियोजन: ${report.pendingTasks.upcomingHarvests.map((c) => c.cropName).join(', ')}`);
          }
          reply += `• 📌 **प्रलंबित कामे:** ${parts.join(' | ')}\n`;
        }
        speechText = `आजचा शेती अहवाल: आजची पीक विक्री ${formatCurrency(report.sales.totalAmount)}, खर्च ${formatCurrency(report.expenses.totalAmount)}, ${report.attendance.presentCount} कामगार हजर आणि मजुरी वाटप ${formatCurrency(report.payments.totalAmount)} झाले आहे.`;
      }
      break;
    }

    case 'monthly_comparison': {
      contextMeta.topic = 'budget';
      const cmp = await getMonthlyFinancialComparison(farmerId);
      if (isEn) {
        reply = `📊 **Monthly Performance Comparison:**\n\n`;
        reply += `• **This Month:** Revenue ${formatCurrency(cmp.thisMonth.revenue)}, Expenses ${formatCurrency(cmp.thisMonth.totalExpenses)}, Net ${formatCurrency(cmp.thisMonth.netProfitLoss)}\n`;
        reply += `• **Last Month:** Revenue ${formatCurrency(cmp.lastMonth.revenue)}, Expenses ${formatCurrency(cmp.lastMonth.totalExpenses)}, Net ${formatCurrency(cmp.lastMonth.netProfitLoss)}\n`;
        speechText = `This month revenue is ${formatCurrency(cmp.thisMonth.revenue)} and expenses are ${formatCurrency(cmp.thisMonth.totalExpenses)}, compared to last month revenue ${formatCurrency(cmp.lastMonth.revenue)} and expenses ${formatCurrency(cmp.lastMonth.totalExpenses)}.`;
      } else {
        reply = `📊 **मासिक आर्थिक तुलना (हा महिना वि. मागील महिना):**\n\n`;
        reply += `• **चालू महिना:** विक्री **${formatCurrency(cmp.thisMonth.revenue)}** | खर्च **${formatCurrency(cmp.thisMonth.totalExpenses)}** | निव्वळ **${formatCurrency(cmp.thisMonth.netProfitLoss)}**\n`;
        reply += `• **मागील महिना:** विक्री **${formatCurrency(cmp.lastMonth.revenue)}** | खर्च **${formatCurrency(cmp.lastMonth.totalExpenses)}** | निव्वळ **${formatCurrency(cmp.lastMonth.netProfitLoss)}**\n`;
        speechText = `या महिन्यात उत्पन्न ${formatCurrency(cmp.thisMonth.revenue)} व खर्च ${formatCurrency(cmp.thisMonth.totalExpenses)} आहे, तर मागील महिन्यात उत्पन्न ${formatCurrency(cmp.lastMonth.revenue)} व खर्च ${formatCurrency(cmp.lastMonth.totalExpenses)} होता.`;
      }
      break;
    }

    case 'crop_doctor': {
      contextMeta.topic = 'crop_doctor';
      const history = await getCropDoctorHistory(farmerId, { cropName: intent.cropName, limit: 5 });
      if (history.count > 0) {
        reply = isEn
          ? `🩺 **Recorded Crop Doctor Diagnoses (${history.count}):**\n\n`
          : `🩺 **पीक डॉक्टर मधील मागील निदान नोंदी (${history.count}):**\n\n`;
        history.diagnoses.forEach((d, idx) => {
          const dt = d.date ? new Date(d.date).toLocaleDateString(isEn ? 'en-IN' : 'mr-IN') : '';
          reply += `${idx + 1}. **${d.cropName}** (${dt}) — ${d.possibleIssues || d.symptoms || '-'}\n`;
        });
        reply += isEn
          ? `\n💡 *For new leaf diagnosis, please upload a fresh leaf photo in the Crop Doctor AI tab.*`
          : `\n💡 *नवीन पानाची तपासणी करण्यासाठी 'Crop Doctor AI' टॅबमधून पानाचा फोटो अपलोड करा.*`;
        const latest = history.diagnoses[0];
        speechText = isEn
          ? `Found ${history.count} saved Crop Doctor record. Latest is for ${latest.cropName}.`
          : `आपल्या खात्यात ${history.count} पीक निदान नोंदी उपलब्ध आहेत. शेवटचे निदान ${latest.cropName} पिकासाठी आहे.`;
      } else {
        reply = isEn
          ? `🩺 No saved Crop Doctor diagnoses found for your farm yet. Open **Crop Doctor AI** to upload a leaf photo for real AI visual diagnosis.`
          : `🩺 आपल्या खात्यात अद्याप पीक डॉक्टर निदानाची कोणतीही नोंद नाही. पानावरील रोगाची तपासणी करण्यासाठी **Crop Doctor AI** टॅबमध्ये पानाचा फोटो अपलोड करा.`;
        speechText = isEn ? 'No saved Crop Doctor diagnoses found.' : 'सध्या कोणतीही पीक निदान नोंद डेटाबेसमध्ये नाही.';
      }
      break;
    }

    case 'weather': {
      contextMeta.topic = 'weather';
      let wContext = preloadedWeather || options?.weatherContext;
      if (!wContext) {
        try {
          wContext = await getFarmerWeatherContext(farmerId, {
            locationId: options?.locationId,
            alertLocationMode: options?.alertLocationMode,
            refresh: false,
          });
        } catch (err) {
          console.warn('[MarathiAssistant] Failed to fetch weather context:', err.message);
        }
      }

      if (wContext) {
        reply = formatWeatherExplanationMarathi(wContext, intent.subIntent || 'general');
        const locName = wContext.activeLocation?.displayName || wContext.activeLocation?.name || farmName;
        const cur = wContext.current || {};
        const daily = wContext.daily || {};
        const temp = cur.temperature !== undefined ? `${Math.round(cur.temperature)} अंश सेल्सिअस` : '';
        const rainProb =
          cur.precipitationProbability !== undefined
            ? `${cur.precipitationProbability}%`
            : daily.precipitationProbabilityMax?.[0] !== undefined
              ? `${daily.precipitationProbabilityMax[0]}%`
              : 'कमी';

        if (intent.subIntent === 'spray') {
          const wind = cur.windSpeed ? `${Math.round(cur.windSpeed)} किमी प्रति तास` : '';
          speechText = `${locName} येथे सध्या तापमान ${temp} आणि वाऱ्याचा वेग ${wind} आहे. पावसाची शक्यता ${rainProb} आहे. कृपया हवामान पाहूनच फवारणीचा निर्णय घ्यावा.`;
        } else if (intent.subIntent === 'tomorrow') {
          const tomRain = daily.precipitationProbabilityMax?.[1] !== undefined ? `${daily.precipitationProbabilityMax[1]}%` : rainProb;
          speechText = `${locName} येथे उद्या पावसाची शक्यता ${tomRain} राहण्याचा अंदाज आहे.`;
        } else if (intent.subIntent === 'rain') {
          speechText = `${locName} येथे पावसाची शक्यता ${rainProb} आहे.`;
        } else if (intent.subIntent === 'temperature') {
          speechText = `${locName} येथे सध्या तापमान ${temp} आहे.`;
        } else {
          speechText = `${locName} येथील हवामान अंदाज: सध्या तापमान ${temp} असून पावसाची शक्यता ${rainProb} आहे.`;
        }
      } else {
        reply = isEn
          ? `⚠️ Could not retrieve live weather data right now. Please check your Weather Dashboard or farm location settings.`
          : `⚠️ **हवामान अंदाज मिळवण्यात अडचण:**\n\nसध्या आपल्या शेताचे हवामान अपडेट उपलब्ध होऊ शकले नाही. कृपया 'Weather Dashboard' तपासा किंवा शेताचे लोकेशन सेट करून पुन्हा प्रयत्न करा.\n`;
        speechText = isEn ? 'Live weather data is unavailable right now.' : 'सध्या आपल्या शेताचे हवामान अंदाज उपलब्ध होऊ शकले नाही.';
      }
      break;
    }

    case 'crop_360_ledger': {
      contextMeta.topic = 'crop_info';
      const cropName = intent.cropDisplayName || intent.cropName;
      const [expRes, saleRes] = await Promise.all([
        getCropExpenses(farmerId, { cropName: intent.cropName, period }),
        getCropSalesAndIncome(farmerId, { cropName: intent.cropName, period }),
      ]);
      const expAmount = expRes.totalExpenseAmount || 0;
      const saleRevenue = saleRes.totalSalesRevenue || 0;
      const netCropProfit = saleRevenue - expAmount;

      if (isEn) {
        reply = `🌱 **${cropName} (${periodLabel}) Summary:**\n\n• **Expenses:** ${formatCurrency(expAmount)}\n• **Sales Revenue:** ${formatCurrency(saleRevenue)}\n• **Net Balance:** ${formatCurrency(netCropProfit)}`;
        speechText = `For ${cropName} (${periodLabel}), expenses are ${formatCurrency(expAmount)}, sales are ${formatCurrency(saleRevenue)}, and net balance is ${formatCurrency(netCropProfit)}.`;
      } else {
        reply = `🌱 **${cropName} (${periodLabel}) – पीक हिशोब:**\n\n`;
        reply += `• 💰 **पिकाचा खर्च:** **${formatCurrency(expAmount)}**\n`;
        expRes.categoryBreakdown.forEach((c) => {
          reply += `   ↳ ${CATEGORY_MAP[c.category] || c.category}: ${formatCurrency(c.amount)}\n`;
        });
        reply += `• 🌾 **विक्री उत्पन्न:** **${formatCurrency(saleRevenue)}** (${saleRes.salesCount} नोंदी)\n`;
        reply += `• 📈 **निव्वळ नफा / शिल्लक:** **${formatCurrency(netCropProfit)}**\n`;
        speechText = `${cropName} पिकाचा ${periodLabel} खर्च ${formatCurrency(expAmount)} आणि विक्री उत्पन्न ${formatCurrency(saleRevenue)} आहे.`;
      }
      break;
    }

    case 'crop_expense': {
      contextMeta.topic = 'expenses';
      const expRes = await getCropExpenses(farmerId, {
        cropName: intent.cropName,
        category: intent.category,
        period,
      });

      if (intent.category) {
        const catName = isEn ? (CATEGORY_MAP_EN[intent.category] || intent.category) : (CATEGORY_MAP[intent.category] || intent.category);
        const amount = expRes.totalExpenseAmount || 0;
        if (isEn) {
          reply = `🧪 **${catName} Expenses (${periodLabel}):**\n\n• **Total Spent:** ${formatCurrency(amount)} (${expRes.recordsCount} records)`;
          speechText = `Your ${catName.toLowerCase()} expenses for ${periodLabel} total ${formatCurrency(amount)}.`;
        } else {
          reply = `🧪 **${periodLabel} ${catName} खर्च:**\n\n• **एकूण रक्कम:** **${formatCurrency(amount)}** (${expRes.recordsCount} नोंदी)\n`;
          if (amount === 0) {
            reply += `• या कालावधीत या प्रकारचा कोणताही खर्च नोंदवलेला नाही.`;
            speechText = `${periodLabel} कालावधीत ${catName} वर कोणताही खर्च नोंदवलेला नाही.`;
          } else {
            speechText = `${periodLabel} कालावधीत ${catName} वर ${formatCurrency(amount)} खर्च झाला आहे.`;
          }
        }
      } else if (period !== 'all' || intent.cropName) {
        const amount = expRes.totalExpenseAmount || 0;
        if (isEn) {
          reply = `💰 **Farm Input Expenses (${periodLabel}${intent.cropName ? ` - ${intent.cropName}` : ''}):**\n\n• **Total:** ${formatCurrency(amount)} (${expRes.recordsCount} records)\n`;
          expRes.categoryBreakdown.forEach((c) => {
            reply += `• ${CATEGORY_MAP_EN[c.category] || c.category}: ${formatCurrency(c.amount)}\n`;
          });
          speechText = `Your ${periodLabel} farm expenses are ${formatCurrency(amount)}.`;
        } else {
          reply = `💰 **${periodLabel} शेती खर्च तपशील${intent.cropName ? ` (${intent.cropDisplayName || intent.cropName})` : ''}:**\n\n`;
          reply += `• **एकूण खर्च:** **${formatCurrency(amount)}** (${expRes.recordsCount} नोंदी)\n\n`;
          if (expRes.categoryBreakdown.length > 0) {
            reply += `📌 **प्रकारानुसार खर्च:**\n`;
            expRes.categoryBreakdown.forEach((c) => {
              reply += `• ${CATEGORY_MAP[c.category] || c.category}: **${formatCurrency(c.amount)}**\n`;
            });
          } else {
            reply += `• या कालावधीत कोणताही खर्च नोंदवलेला नाही.`;
          }
          speechText = `आपला ${periodLabel} एकूण शेती खर्च ${formatCurrency(amount)} झाला आहे.`;
        }
      } else {
        // Overall all-time operational expenses (crop inputs + wages)
        if (isEn) {
          reply = `💰 **Overall Farm Expenses:**\n\n• **Crop Input Expenses:** ${formatCurrency(context.totalCropExpenses)}\n• **Worker Wages Incurred:** ${formatCurrency(context.totalWagesIncurred)}\n• **Total Operational Expenses:** ${formatCurrency(context.totalOperationalExpenses)}\n`;
          speechText = `Your total crop expenses are ${formatCurrency(context.totalCropExpenses)} and worker wages are ${formatCurrency(context.totalWagesIncurred)}.`;
        } else {
          reply = `💰 **आपल्या शेतीतील संपूर्ण खर्च तपशील:**\n\n`;
          reply += `• **पिकांचा निविष्ठा खर्च:** **${formatCurrency(context.totalCropExpenses)}**\n`;
          reply += `• **कामगारांची मजुरी (हजेरीनुसार):** **${formatCurrency(context.totalWagesIncurred)}**\n`;
          reply += `• **एकूण एकत्रित शेती खर्च:** **${formatCurrency(context.totalOperationalExpenses)}**\n\n`;
          if (context.categoryExpenses.length > 0) {
            reply += `📌 **प्रकारानुसार वर्गीकरण:**\n`;
            context.categoryExpenses.forEach((item) => {
              reply += `• ${CATEGORY_MAP[item._id] || item._id}: **${formatCurrency(item.total)}**\n`;
            });
          }
          speechText = `आपल्या शेतीचा एकूण निविष्ठा खर्च ${formatCurrency(context.totalCropExpenses)} आणि मजुरी ${formatCurrency(context.totalWagesIncurred)} मिळून ${formatCurrency(context.totalOperationalExpenses)} आहे.`;
        }
      }
      break;
    }

    case 'worker_wages': {
      contextMeta.topic = 'worker_wages';
      const wData = await getWorkerWagesAndDues(farmerId, { workerName: intent.workerName, period });

      if (intent.worker || (intent.workerName && wData.workers.length === 1)) {
        const w = wData.workers[0] || intent.worker;
        if (w) {
          if (isEn) {
            reply = `👷 **Worker Summary – ${w.name}:**\n\n• **Days Worked:** ${w.daysWorked}\n• **Daily Rate:** ${formatCurrency(w.dailyWageRate)}/day\n• **Earned:** ${formatCurrency(w.totalEarnedWages)}\n• **Paid:** ${formatCurrency(w.totalPaidWages)}\n• **Pending Dues:** ${formatCurrency(Math.max(0, w.pendingDues))}`;
            speechText = `${w.name} has worked ${w.daysWorked} days with ${formatCurrency(Math.max(0, w.pendingDues))} pending dues.`;
          } else {
            reply = `👷 **कामगार हिशोब – ${w.name} (${periodLabel}):**\n\n`;
            reply += `• उपस्थिती: **${w.daysWorked} दिवस**\n`;
            reply += `• रोजंदारी दर: **${formatCurrency(w.dailyWageRate)} / दिवस**\n`;
            reply += `• एकूण मजुरी: **${formatCurrency(w.totalEarnedWages)}**\n`;
            reply += `• दिलेली रक्कम: **${formatCurrency(w.totalPaidWages)}**\n`;
            reply += `• **बाकी शिल्लक: ${w.pendingDues > 0 ? formatCurrency(w.pendingDues) : '₹0 (पूर्ण अदा)'}**\n`;
            speechText = w.pendingDues > 0
              ? `${w.name} यांचे ${formatCurrency(w.pendingDues)} देणे बाकी आहे.`
              : `${w.name} यांची सर्व मजुरी पूर्ण दिलेली आहे.`;
          }
        }
      } else {
        if (isEn) {
          reply = `👷 **Workforce Summary (${periodLabel}):**\n\n• **Total Workers:** ${wData.workersCount}\n• **Earned Wages:** ${formatCurrency(wData.totalWorkforceEarned)}\n• **Paid Wages:** ${formatCurrency(wData.totalWorkforcePaid)}\n• **Pending Dues:** ${formatCurrency(wData.totalWorkforcePending)}`;
          speechText = `You have ${wData.workersCount} workers. Total wages paid ${formatCurrency(wData.totalWorkforcePaid)}, pending dues ${formatCurrency(wData.totalWorkforcePending)}.`;
        } else {
          reply = `👷 **कामगार मजुरी व उपस्थिती माहिती (${periodLabel}):**\n\n`;
          reply += `• **एकूण कामगार:** **${wData.workersCount}**\n`;
          reply += `• **एकूण झालेली मजुरी:** **${formatCurrency(wData.totalWorkforceEarned)}**\n`;
          reply += `• **अदा केलेली मजुरी:** **${formatCurrency(wData.totalWorkforcePaid)}**\n`;
          reply += `• **बाकी मजुरी देणे:** **${formatCurrency(wData.totalWorkforcePending)}**\n`;
          if (wData.recentPayments.length > 0 && intent.askPayments) {
            reply += `\n📋 **अलीकडील मजुरी देयके:**\n`;
            wData.recentPayments.slice(0, 4).forEach((p) => {
              reply += `• ${p.workerName}: **${formatCurrency(p.amount)}** (${p.paymentMode})\n`;
            });
          }
          speechText = `आपल्याकडे ${wData.workersCount} कामगार असून एकूण बाकी मजुरी ${formatCurrency(wData.totalWorkforcePending)} आहे.`;
        }
      }
      break;
    }

    case 'income_sales': {
      contextMeta.topic = 'sales';
      const salesRes = await getCropSalesAndIncome(farmerId, { cropName: intent.cropName, period });
      if (isEn) {
        reply = `🌾 **Crop Sales (${periodLabel}${intent.cropName ? ` - ${intent.cropName}` : ''}):**\n\n• **Total Revenue:** ${formatCurrency(salesRes.totalSalesRevenue)} (${salesRes.salesCount} sales)\n• **Cash Received:** ${formatCurrency(salesRes.totalCashReceived)}\n• **Pending from Buyers:** ${formatCurrency(salesRes.pendingFromBuyers)}`;
        speechText = `Total crop sales revenue for ${periodLabel} is ${formatCurrency(salesRes.totalSalesRevenue)}.`;
      } else {
        reply = `🌾 **${periodLabel} शेतमाल विक्री व उत्पन्न${intent.cropName ? ` (${intent.cropDisplayName || intent.cropName})` : ''}:**\n\n`;
        reply += `• **एकूण विक्री महसूल:** **${formatCurrency(salesRes.totalSalesRevenue)}** (${salesRes.salesCount} नोंदी)\n`;
        reply += `• **प्रत्यक्ष जमा रक्कम:** **${formatCurrency(salesRes.totalCashReceived)}**\n`;
        if (salesRes.pendingFromBuyers > 0) {
          reply += `• **व्यापाऱ्यांकडून बाकी येणे:** **${formatCurrency(salesRes.pendingFromBuyers)}**\n`;
        }
        if (salesRes.cropSummary.length > 0) {
          reply += `\n📊 **पिकांनुसार विक्री:**\n`;
          salesRes.cropSummary.forEach((s) => {
            reply += `• **${s.cropName}:** ${formatCurrency(s.revenue)} (${s.quantity} ${s.unit})\n`;
          });
        }
        speechText = `${periodLabel} शेतमाल विक्रीतून एकूण ${formatCurrency(salesRes.totalSalesRevenue)} उत्पन्न झाले आहे.`;
      }
      break;
    }

    case 'budget_summary': {
      contextMeta.topic = 'budget';
      const isProfit = context.netProfitLoss >= 0;
      if (isEn) {
        reply = `📊 **${farmName} Financial Summary:**\n\n• **Total Revenue:** ${formatCurrency(context.totalRevenue)}\n• **Total Expenses (Inputs + Wages):** ${formatCurrency(context.totalOperationalExpenses)}\n• **Net Profit/Loss:** ${formatCurrency(context.netProfitLoss)} (${context.profitMargin}%)\n• **Pending Worker Dues:** ${formatCurrency(context.pendingWorkerDues)}`;
        speechText = `Your farm revenue is ${formatCurrency(context.totalRevenue)}, total expenses ${formatCurrency(context.totalOperationalExpenses)}, and net balance ${formatCurrency(context.netProfitLoss)}.`;
      } else {
        reply = `📊 **${farmName} – संपूर्ण आर्थिक ताळेबंद:**\n\n`;
        reply += `🟢 **एकूण उत्पन्न:** **${formatCurrency(context.totalRevenue)}**\n`;
        reply += `🔴 **एकूण खर्च (निविष्ठा + मजुरी):** **${formatCurrency(context.totalOperationalExpenses)}**\n`;
        reply += `   ↳ पिकांचा निविष्ठा खर्च: ${formatCurrency(context.totalCropExpenses)}\n`;
        reply += `   ↳ मजुरांची एकूण मजुरी: ${formatCurrency(context.totalWagesIncurred)}\n`;
        reply += `━━━━━━━━━━━━━━━━━━━━━\n`;
        reply += `${isProfit ? '📈' : '📉'} **निव्वळ नफा / शिल्लक:** **${formatCurrency(context.netProfitLoss)}** (${context.profitMargin}%)\n`;
        reply += `• मजुरांना देणे बाकी: **${formatCurrency(context.pendingWorkerDues)}**\n`;
        speechText = `आपल्या शेतीचे एकूण उत्पन्न ${formatCurrency(context.totalRevenue)}, एकूण खर्च ${formatCurrency(context.totalOperationalExpenses)} आणि निव्वळ शिल्लक ${formatCurrency(context.netProfitLoss)} आहे.`;
      }
      break;
    }

    case 'crop_info': {
      contextMeta.topic = 'crop_info';
      const cropPerf = await getRegisteredCrops(farmerId);
      if (isEn) {
        reply = `🌱 **Registered Crops (${cropPerf.cropsCount}):**\n\n`;
        if (cropPerf.cropsCount > 0) {
          cropPerf.crops.forEach((c, idx) => {
            reply += `${idx + 1}. **${c.cropName}** (${c.acreage} acres, ${c.status}) — Exp ${formatCurrency(c.totalExpense)}, Sales ${formatCurrency(c.totalRevenue)}\n`;
          });
        } else {
          reply += `No crops registered yet.`;
        }
        speechText = `You have ${cropPerf.cropsCount} registered crop records.`;
      } else {
        reply = `🌱 **${farmName} – नोंदवलेली पिके व कामगिरी (${cropPerf.cropsCount}):**\n\n`;
        if (cropPerf.cropsCount > 0) {
          cropPerf.crops.forEach((c, idx) => {
            reply += `${idx + 1}. **${c.cropName}** (${c.acreage} एकर, ${c.status}) — खर्च ${formatCurrency(c.totalExpense)}, विक्री ${formatCurrency(c.totalRevenue)}\n`;
          });
        } else {
          reply += `शेतात अद्याप पिकांची नोंद झालेली नाही.\n`;
        }
        speechText = `आपल्या शेतात एकूण ${cropPerf.cropsCount} पिकांची नोंद आहे.`;
      }
      break;
    }

    case 'greeting': {
      if (isEn) {
        reply = `🙏 **Hello, ${farmerName}!** I am **Shetisathi AI**, your unified Farm Management Assistant. Ask me in English or Marathi about expenses, sales, worker wages, weather, Crop Doctor history, PDF/Excel farm reports, tasks, or speak/type entries like *"Spent ₹5,000 on fertilizers today"*.`;
        speechText = `Hello ${farmerName}! I am Shetisathi AI, your Farm Management Assistant. How can I help you today?`;
      } else {
        reply = `🙏 **राम राम, ${farmerName}!** मी आपला **शेतीसाथी AI** सहाय्यक आहे. आपण बोलून किंवा टाइप करून खर्च, पीक विक्री, मजुरी, हवामान, PDF/Excel रिपोर्ट, शेती कामे विचारू शकता, किंवा थेट नवीन नोंद (उदा. *"आज खतावर 5 हजार रुपये खर्च झाले"*) तयार करू शकता.`;
        speechText = `राम राम ${farmerName}! मी आपला शेतीसाथी एआय सहाय्यक आहे. आपण प्रश्न विचारू शकता किंवा नवीन शेती व्यवहार नोंदवू शकता.`;
      }
      break;
    }

    default: {
      if (isEn) {
        reply = `Here is your live **${farmName}** snapshot:\n\n• Revenue: ${formatCurrency(context.totalRevenue)}\n• Total Expenses: ${formatCurrency(context.totalOperationalExpenses)}\n• Pending Worker Dues: ${formatCurrency(context.pendingWorkerDues)}\n• Net Balance: ${formatCurrency(context.netProfitLoss)}\n\nAsk about monthly expenses, daily report, weather, or speak a new expense/sale/payment entry.`;
        speechText = `Your live farm summary: revenue ${formatCurrency(context.totalRevenue)}, expenses ${formatCurrency(context.totalOperationalExpenses)}, pending worker dues ${formatCurrency(context.pendingWorkerDues)}.`;
      } else {
        reply = `आपल्या **${farmName}** चा थेट डेटाबेस सारांश खालीलप्रमाणे आहे:\n\n`;
        reply += `• 🌾 **एकूण विक्री:** ${formatCurrency(context.totalRevenue)}\n`;
        reply += `• 💰 **एकूण खर्च:** ${formatCurrency(context.totalOperationalExpenses)}\n`;
        reply += `• 👷 **बाकी मजुरी:** ${formatCurrency(context.pendingWorkerDues)}\n`;
        reply += `• 📊 **निव्वळ नफा / शिल्लक:** **${formatCurrency(context.netProfitLoss)}**\n\n`;
        reply += `आपण *"या महिन्यात माझा खर्च किती झाला?"*, *"माझ्या शेताचा मागील महिन्याचा संपूर्ण रिपोर्ट तयार कर"*, किंवा *"आज खतावर 5 हजार रुपये खर्च झाले"* असे बोलून किंवा टाइप करून विचारू शकता.`;
        speechText = `आपल्या शेताचा एकूण खर्च ${formatCurrency(context.totalOperationalExpenses)}, उत्पन्न ${formatCurrency(context.totalRevenue)} आणि मजुरांची बाकी मजुरी ${formatCurrency(context.pendingWorkerDues)} आहे.`;
      }
      break;
    }
  }

  return {
    reply,
    speechText,
    intent: intent.type,
    lang,
    contextMeta,
    quickReplies,
    reportDownloads,
    metrics: {
      totalRevenue: context.totalRevenue,
      totalCropExpenses: context.totalCropExpenses,
      totalWagesIncurred: context.totalWagesIncurred,
      pendingWorkerDues: context.pendingWorkerDues,
      netProfitLoss: context.netProfitLoss,
    },
  };
}

module.exports = {
  getFarmerDatabaseContext,
  processFarmerQuery,
  detectIntent,
};
