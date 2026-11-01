/**
 * Farm Ledger - Comprehensive Marathi / English Internationalization Engine (i18n)
 * Supports dynamic runtime switching, persistence, automated DOM translation,
 * and localized formatting for dates, currencies, numbers, statuses, and categories.
 */
const I18n = (() => {
  const STORAGE_KEY = 'farm_ledger_lang';
  let currentLang = localStorage.getItem(STORAGE_KEY) || 'en';

  const translations = {
    en: {
      // Branding & Identity
      appName: 'Farm Ledger',
      appSubtitle: 'Agricultural ERP & Wage System',
      tagline: 'Modern Farm Management Platform',
      farmerAdmin: 'Farmer Admin',
      myFarm: 'My Farm',
      smartAgriPlatform: 'Smart Agriculture Platform',
      smartAgriPlatformDesc: 'Empowering farmers and agricultural workers with unified crop records, attendance, and instant wage ledgers.',
      protectedJwt: 'Protected by Secure JWT Authentication',
      sharedMongoNotice: 'Protected by JWT Authentication • Shared Live MongoDB Backend',
      oneWorkerAccount: 'One Worker Account:',
      workerAccountInfo: 'After creating your account, you can log in anytime. Farmers connect with you by searching your email address and sending invitations.',

      // Common Actions & Labels
      actions: 'Actions',
      status: 'Status',
      date: 'Date',
      search: 'Search',
      reset: 'Reset',
      save: 'Save',
      cancel: 'Cancel',
      confirm: 'Confirm',
      close: 'Close',
      delete: 'Delete',
      edit: 'Edit',
      filter: 'Filter',
      total: 'Total',
      notes: 'Notes',
      optional: 'Optional',
      selectOption: '-- Select Option --',
      all: 'All',
      view: 'View',
      download: 'Download',
      upload: 'Upload',
      preview: 'Preview',
      print: 'Print',
      exportCSV: 'Export CSV',
      live: 'Live',
      loading: 'Loading data...',
      signOut: 'Sign Out',
      signIn: 'Sign In',
      login: 'Login',
      signUp: 'Sign Up',
      createAccount: 'Create Account',
      welcomeBack: 'Welcome back',
      welcomeToApp: 'Welcome to Farm Ledger',
      signInAccount: 'Sign in Account',
      rememberMe: 'Remember Me',
      dontHaveAccount: "Don't have an account?",
      alreadyHaveAccount: 'Already have an account?',
      registerNewFarm: 'Register New Farm',
      registerFarmBtn: 'Register Farm & Continue',
      workerPortal: 'Worker Portal',
      farmerPortal: 'Farmer Portal',
      continueWithGoogle: 'Continue with Google',
      orDivider: 'OR',
      activePortal: 'Active Portal',
      signingInAs: 'Signing in as',
      registeringAs: 'Registering as',
      creatingAccountAs: 'Registering as',
      googleAuthSuccess: 'Signed in with Google successfully!',
      googleAuthFailed: 'Google sign-in failed. Please try again.',
      googleConfigMissing: 'Google Client ID is not configured on the server. Please set GOOGLE_CLIENT_ID in your .env file.',
      authenticatingWithGoogle: 'Authenticating with Google...',
      welcomeGreetingGoogle: "Welcome, {name}! We're glad to have you back. 🌱",
      welcomeSubtitleGoogleFarmer: 'Authenticated with Google • Farmer Admin Dashboard',
      welcomeSubtitleGoogleWorker: 'Authenticated with Google • Worker Portal Dashboard',

      // Auth Fields
      usernameOrEmail: 'Username Or Email',
      loginEmailLabel: 'Registered Email Address',
      loginPasswordLabel: 'Password',
      confirmPasswordLabel: 'Confirm Password',
      signInBtn: 'Sign In to Dashboard',
      fullNameLabel: 'Farmer Full Name',
      workerFullNameLabel: 'Worker Full Name',
      fullName: 'Full Name',
      phoneLabel: 'Phone Number',
      phoneOptional: 'Phone Number (Optional)',
      farmNameLabel: 'Farm / Estate Name',
      farmSizeLabel: 'Farm Size (Acres)',
      farmLocationLabel: 'Farm Location / Region',
      signInAsFarmer: 'Sign In as Farmer',
      signInAsWorker: 'Sign In as Worker',
      createWorkerAccountBtn: 'Create Worker Account',
      registerFarmContinueBtn: 'Register Farm & Continue',
      workerSignInNotice: "Sign in with your registered account email and password. If you don't have an account yet, click the Sign Up link below to register.",

      // Navigation & Sections
      coreOperations: 'Core Operations',
      navWorkspace: 'Farm Workspace',
      navOverview: 'Overview & KPIs',
      navCrops: 'Crop Records',
      navWorkers: 'Workers & Wages',
      navArchivedWorkers: 'Archived Workers',
      navAttendance: 'Attendance Register',
      navPayments: 'Wage Disbursements',
      navCorrections: 'Correction Requests',
      navAnalytics: 'Farm Accounting',
      navExpenses: 'Crop Expenses',
      navSales: 'Crop Sales & Revenue',
      navLedger: 'Unified Ledger',
      navReports: 'Reports & Analytics',
      aiFarmerAssistant: 'AI Farmer Assistant',
      marathiAiAssistant: 'मराठी AI मदतनीस',
      voiceBadge: 'Voice',

      // Topbar & Header
      searchGlobalPlaceholder: 'Search crops, workers, sales, records...',
      liveSyncMongoTitle: 'Live Sync Data with MongoDB',
      systemNotifications: 'System Notifications',
      switchLanguage: 'Switch Language / भाषा बदला',
      currentActiveFarm: 'Current Active Farm',

      // Quick Banner & Status Pills
      activeWorkforce: 'Active Workforce:',
      pendingWages: 'Pending Wages:',
      liveMongoSync: 'Live MongoDB Sync',
      recordSaleBtn: '+ Record Sale',
      addExpenseBtn: '+ Add Expense',
      attendanceBtn: '+ Attendance',
      inviteWorkerBtn: '+ Invite Worker',

      // Overview KPI Cards
      kpiCropSales: 'Crop Sales Revenue',
      kpiRealizedHarvest: 'Realized harvest',
      fromMarket: 'from market',
      kpiCropExpenses: 'Crop Input Expenses',
      kpiCropExpensesSub: 'Seeds, fertilizers, diesel, machinery',
      kpiWorkerWages: 'Worker Wages Paid',
      kpiWorkerWagesSub: 'Actual wage disbursements',
      kpiNetFarmProfit: 'Net Farm Profit / Loss',
      kpiNetMargin: 'Net Margin',
      kpiRevenueCostSub: '(Revenue - Total Cost)',
      kpiOutstandingWorkerDues: 'Outstanding Worker Dues',
      kpiActiveWorkersPayroll: 'active workers on payroll',

      // Charts Section
      chartFinancialTrajectory: 'Financial Trajectory & Profitability',
      chartFinancialTrajectorySub: 'Monthly Crop Revenue vs Operational Expenses (6-Month Trend)',
      chartExpenseComposition: 'Expense Composition',
      chartExpenseCompositionSub: 'Input Costs vs Labor Wages Breakdown',
      chartRevenueLabel: 'Crop Revenue (₹)',
      chartExpensesLabel: 'Total Expenses (Crop + Wages) (₹)',
      chartProfitLabel: 'Net Profit (₹)',
      chartWorkerWagesLabel: 'Worker Wages',

      // Visual Operations
      opIrrigationTitle: 'Drip & Sprinkler Irrigation',
      opIrrigationDesc: 'Track water utility, pump fuel & field hydration schedules',
      opIrrigationLink: 'View Water & Fuel Expenses',
      opIrrigationBadge: 'Optimized',
      opSoilTitle: 'Crop Nutrition & Soil Health',
      opSoilDesc: 'Manage fertilizer applications, organic compost & field plots',
      opSoilLink: 'View Sown Cultivations',
      opSoilBadge: 'Nutrient Rich',
      opHarvestTitle: 'Produce Harvest & Mandi Sales',
      opHarvestDesc: 'Record market mandi dispatches, buyer receipts & revenue',
      opHarvestLink: 'Record Harvest Sale',
      opHarvestBadge: 'Market Ready',

      // Bottom Analytics
      liveActivityTitle: 'Live Farm Activity & Audit Stream',
      liveActivitySub: 'Latest crop sales, wage disbursements, and input purchases logged',
      viewFullLedger: 'View Full Ledger',
      satelliteFieldView: 'Satellite Field View',
      cropFieldsHealthy: 'Crop Fields: Healthy',
      irrigationActive: 'Irrigation: Active',
      farmCultivationWorkspace: 'Farm Cultivation Workspace',
      farmWorkspaceSub: 'Unified real-time audit ledger of all crops & workers',
      viewCropsBtn: 'View Crops',

      // Crops Section
      cropsHeader: 'Crop Cultivation & Field Management',
      cropsSub: 'Manage planted crops, acreage, sowing dates, expected harvests, and yield targets',
      btnAddCrop: 'Add New Crop Record',
      kpiTotalCrops: 'Total Cultivations',
      kpiActiveCrops: 'Active Crops Growing',
      kpiTotalAcreage: 'Total Acreage Sown',
      thCropName: 'Crop Name',
      thAcreage: 'Area (Acres)',
      thSowingDate: 'Sowing Date',
      thExpectedHarvest: 'Expected Harvest',
      thEstYield: 'Est. Yield',
      thSeason: 'Season',
      filterAllSeasons: 'All Seasons',
      filterAllCropStatuses: 'All Crop Statuses',
      searchCropsPlaceholder: 'Search crop name, plot, notes...',
      seasonKharif: 'Kharif (Monsoon)',
      seasonRabi: 'Rabi (Winter)',
      seasonZaid: 'Zaid (Summer)',
      seasonPerennial: 'Perennial / Multi-Year',
      cropStatusGrowing: 'Sown & Growing',
      cropStatusHarvesting: 'Harvesting Active',
      cropStatusHarvested: 'Harvested & Sown Succeeded',
      cropStatusLost: 'Crop Lost / Damaged',

      // Workers Section
      workersHeader: 'Farm Hands & Workforce Directory',
      workersSub: 'Manage worker credentials, daily wage rates, active status, and outstanding balances',
      btnAddWorker: 'Add New Worker',
      btnFarmerConnections: 'Worker Connections & Invites',
      cardTotalAttendance: 'Total Attendance',
      cardTotalEarned: 'Total Salary Earned',
      cardAmountPaid: 'Amount Paid',
      cardPendingSalary: 'Pending Salary',
      workforceAttendanceSub: 'Total workdays logged across team',
      workforceEarnedSub: 'Cumulative gross wages earned',
      workforcePaidSub: 'Total disbursements made to workers',
      workforcePendingSub: 'Outstanding payable wages balance',
      payWages: 'Pay Wages',
      markAttendance: 'Mark Attendance',
      btnArchiveWorker: 'Archive Worker',
      btnReactivateWorker: 'Reactivate Worker',
      viewWorkerHistory: 'View History',
      statusActive: 'Active',
      statusInactive: 'Inactive',
      statusSettled: 'Settled',
      archivedBadge: 'Archived',
      filterWorkerPlaceholder: 'Search worker by name or phone...',
      filterAllWorkerStatus: 'All Statuses',

      // Archived Workers Section
      archivedWorkersHeader: 'Archived Farm Hands & Worker Records',
      archivedWorkersSub: 'Audit trail of settled and inactive workers with complete historical work and wage ledger preservation',
      filterArchivedPlaceholder: 'Search archived worker by name...',
      filterAllArchiveStatus: 'All Archive Statuses',
      archiveStatusSettled: 'Settled & Inactive',
      archiveStatusPending: 'Has Pending Balance',

      // Attendance Register
      attHeader: 'Daily Attendance & Workdays Register',
      attSub: 'Record presence, hours worked, field activities, and automatic daily wage calculations',
      btnMarkAttendance: 'Mark Workday Attendance',
      filterAllWorkers: 'All Workers',
      filterAllAttStatuses: 'All Attendance Statuses',
      thWorker: 'Worker',
      thHours: 'Hours Worked',
      thDailyWage: 'Calculated Daily Wage',
      thFieldActivity: 'Crop Field & Activity',
      statusPresent: 'Present (Full Day)',
      statusHalfDay: 'Half Day (0.5x)',
      statusOvertime: 'Overtime (>8h)',
      statusAbsent: 'Absent (No Pay)',

      // Wage Payments
      payHeader: 'Wage Disbursements & Payout Records',
      paySub: 'Record payments made to workers via Cash, UPI, or Bank Transfer to clear dues',
      btnRecordPayment: 'Record Wage Payment',
      thAmountPaid: 'Amount Paid (₹)',
      thPaymentMode: 'Mode',
      thReference: 'Reference / Voucher',
      filterAllPaymentModes: 'All Payment Modes',
      modeCash: 'Cash',
      modeUpi: 'UPI / Online',
      modeBankTransfer: 'Bank Transfer',
      modeCheque: 'Cheque',

      // Crop Expenses
      expHeader: 'Crop Expenses & Input Costs',
      expSub: 'Track seeds, fertilizers, pesticides, irrigation, fuel, and machinery expenses',
      btnAddExpense: 'Add Expense',
      totalExpensesTally: 'Total Expenses',
      thCategory: 'Category',
      thItemDescription: 'Item Description',
      thQuantityVol: 'Quantity / Units',
      thTotalCost: 'Total Cost (₹)',
      filterAllCategories: 'All Categories',
      searchExpensesPlaceholder: 'Search item, supplier, notes...',
      catSeeds: 'Seeds & Saplings',
      catFertilizers: 'Fertilizers & Nutrients',
      catPesticides: 'Pesticides & Crop Protection',
      catIrrigation: 'Water & Irrigation',
      catFuel: 'Diesel & Fuel',
      catMachinery: 'Machinery Rental & Repairs',
      catTransport: 'Transport & Freight',
      catOther: 'General Farm Expense',

      // Crop Sales
      salesHeader: 'Crop Harvest Sales & Revenue',
      salesSub: 'Record agricultural produce sales, monitor buyers, and track payment receipts',
      btnAddSale: 'Record Crop Sale',
      btnScanReceipt: 'Scan Receipt (OCR)',
      filterAllCrops: 'All Crops',
      filterAllBuyers: 'All Buyers',
      filterAllStatuses: 'All Payment Statuses',
      searchSalesPlaceholder: 'Search crop, buyer, invoice...',
      resetFilters: 'Reset Filters',
      thCrop: 'Crop Sold',
      thBuyer: 'Buyer Name',
      thQuantity: 'Quantity',
      thRate: 'Rate / Unit',
      thTotalRevenue: 'Total Revenue',
      thPaymentStatus: 'Payment Status',
      thReceiptDoc: 'Receipt / Bill',
      statusPaid: 'Fully Paid',
      statusPartial: 'Partially Paid',
      statusUnpaid: 'Unpaid / Credit',

      // Unified Ledger
      ledgerHeader: 'Unified Chronological Farm Ledger',
      ledgerSub: 'Master chronological audit trail of all farm income, input purchases, and labor payouts',
      filterAllTxTypes: 'All Transaction Types',
      typeIncome: 'Crop Sales (Inflow)',
      typeExpense: 'Input Expenses (Outflow)',
      typeWage: 'Worker Wages (Outflow)',
      searchTxPlaceholder: 'Search description, buyer, item, ref...',
      thTxType: 'Type',
      thInflow: 'Inflow (+₹)',
      thOutflow: 'Outflow (-₹)',
      thNetBalance: 'Net Balance',

      // Reports & Analytics (One-Click Farm Report)
      reportsHeader: 'One-Click Farm Financial & Production Report',
      reportsSub: 'Instant complete farmer-wise financial report: Sales, Expenses, Wages, Profit/Loss, and Crop Analytics',
      btnOneClickReport: 'One-Click Farm Report',
      btnExportPdf: 'Export PDF',
      btnExportExcel: 'Export Excel',
      btnPrintReport: 'Print Report',
      btnApplyRange: 'Apply Range',
      periodSelect: 'Select Period',
      periodDaily: 'Daily (Today)',
      periodMonthly: 'Monthly (This Month)',
      periodYearly: 'Yearly (This Year)',
      periodCustom: 'Custom Range',
      periodCurrentSeason: 'Current Agricultural Season',
      periodLast7Days: 'Last 7 Days',
      periodLast30Days: 'Last 30 Days',
      periodPast12Months: 'Past 12 Months',
      periodAllTime: 'All-Time Historical Records',
      reportMetaFarm: 'Farm',
      reportMetaFarmer: 'Farmer',
      reportMetaGenerated: 'Generated On',
      reportMetaRange: 'Active Period',
      reportCropSales: 'Total Crop Sales',
      reportFarmExpenses: 'Total Farm Expenses',
      reportWorkerWages: 'Total Worker Wages',
      reportNetProfitLoss: 'Net Profit / Loss',
      reportNetProfit: 'Net Profit',
      reportNetLoss: 'Net Loss',
      reportBreakEven: 'Break Even',
      reportNetMargin: 'Net Margin',
      reportTotalRevenue: 'Total Crop Sales Revenue',
      reportTotalExpenses: 'Total Operating Costs',
      reportLaborWages: 'Total Worker Wages Incurred',
      reportInputCosts: 'Crop Input Costs',
      reportWagesPaid: 'Wages Paid',
      reportWagesPending: 'Pending Wages',
      reportCropPerformance: 'Crop-Wise Performance Breakdown',
      reportCropPerformanceSub: 'Revenue, cultivation costs, and net operating profit by harvest produce',
      reportExpenseBreakdown: 'Operating Cost Category Breakdown',
      reportExpenseBreakdownSub: 'Proportional expenditure across inputs, machinery, fuel, and labor',
      reportFinancialChartTitle: 'Financial Health Comparison (Sales vs Costs vs Profit)',
      reportCropChartTitle: 'Crop-Wise Revenue & Cost Analysis',
      reportExpenseChartTitle: 'Expense Distribution by Category',
      thCropName: 'Crop Name',
      thHarvestSold: 'Harvest Sold',
      thSalesRevenue: 'Sales Revenue',
      thAllocatedExpenses: 'Allocated Costs',
      thNetProfitLoss: 'Net Profit / Loss',
      thMargin: 'Margin (%)',
      thPerformanceStatus: 'Status',
      statusProfitable: 'Profitable',
      statusLoss: 'Loss',
      statusBreakEven: 'Break Even',
      thCostInr: 'Cost (INR)',
      thPercentage: '% of Total',
      thWorkdays: 'Workdays',
      thRecords: 'Records',
      thTransactions: 'Transactions',
      startDate: 'Start Date',
      endDate: 'End Date',

      // Correction Requests
      farmerCorrectionsHeader: 'Worker Attendance & Salary Correction Requests',
      farmerCorrectionsSub: 'Review and approve/reject attendance adjustments and wage discrepancy claims submitted by workers',
      pendingApprovalBadge: 'Pending Approval',
      approvedBadge: 'Approved',
      rejectedBadge: 'Rejected',
      thRequestType: 'Type',
      thTargetDate: 'Target Date',
      thCurrentVal: 'Current Record',
      thRequestedVal: 'Requested Correction',
      thReason: 'Worker Explanation',
      thFarmerRemarks: 'Farmer Remarks',
      btnApprove: 'Approve',
      btnReject: 'Reject',
      typeAttendance: 'Attendance Correction',
      typeSalary: 'Salary / Wage Discrepancy',

      // Worker Portal
      workerDashboardTitle: 'Worker Personal Ledger',
      workerDashboardSub: 'Your personal attendance records, wage earnings, and payment history',
      myOverview: 'My Overview & Balance',
      myAttendance: 'My Attendance Log',
      myPayments: 'Payment Vouchers',
      myCorrections: 'Correction Requests',
      workerActivePayroll: 'Active Payroll Status',
      workerWagesEarned: 'Total Wages Earned',
      workerPaymentsReceived: 'Payments Received',
      workerPendingBalance: 'Pending Wage Balance',
      workerWorkdaysLogged: 'Workdays Logged',
      workerRequestCorrectionBtn: 'New Correction Request',
      requestCorrectionQuick: 'Request Correction',
      workerFarmSwitcherTitle: 'My Associated Farms',
      btnConnectNewFarm: '+ Connect to Another Farm',
      noApprovedFarmSelected: 'No approved farm selected',
      workerSpecializationFallback: 'Farm Worker',

      // Modals Titles & Headers
      modalCropTitle: 'Add Crop Cultivation Record',
      modalWorkerTitle: 'Add Farm Worker',
      modalAttTitle: 'Mark Daily Attendance',
      modalPaymentTitle: 'Record Wage Payment',
      modalExpenseTitle: 'Add Crop Input Expense',
      modalSaleTitle: 'Record Crop Harvest Sale',
      modalOcrTitle: 'Crop Sale Receipt OCR Scanner',
      modalOcrSub: 'Upload or scan invoice/receipt to auto-detect sales data',
      modalArchiveTitle: 'Archive Farm Worker',
      modalWorkerHistoryTitle: 'Complete Worker Work & Wage Ledger History',
      modalInviteWorkerTitle: 'Connect & Invite Farm Worker',
      modalConnectionsTitle: 'Manage Farm Hands & Multi-Farmer Connections',
      modalReviewTitle: 'Review Worker Correction Request',
      modalWorkerCorrectionTitle: 'Submit Attendance / Salary Correction Request',
      modalReceiptViewerTitle: 'Receipt Document Viewer',

      // Modal Form Labels
      cropNameLabel: 'Crop Name',
      cropAcreageLabel: 'Acreage (Acres)',
      sowingDateLabel: 'Sowing Date',
      expHarvestDateLabel: 'Expected Harvest Date',
      estYieldLabel: 'Estimated Yield (Quintals)',
      seasonLabel: 'Cultivation Season',
      cropStatusLabel: 'Crop Stage / Status',
      fieldNotesLabel: 'Field & Sowing Notes',
      workerNameLabel: 'Worker Full Name',
      workerPhoneLabel: 'Mobile Phone Number',
      dailyWageRateLabel: 'Daily Wage Rate (₹/day)',
      specializationLabel: 'Specialization / Role',
      workDateLabel: 'Workday Date',
      selectWorkerLabel: 'Select Worker',
      attStatusLabel: 'Attendance Status',
      hoursWorkedLabel: 'Hours Worked',
      applicableWageRateLabel: 'Applicable Daily Rate (₹)',
      calculatedWageLabel: 'Calculated Daily Wage:',
      fieldTaskLabel: 'Crop Field / Task Performed',
      payDateLabel: 'Payment Date',
      amountToPayLabel: 'Amount to Pay (₹)',
      paymentModeLabel: 'Payment Mode',
      refVoucherLabel: 'Transaction Reference / Voucher',
      payNotesLabel: 'Payment Notes',
      expDateLabel: 'Expense Date',
      expCategoryLabel: 'Expense Category',
      itemDescLabel: 'Item Description / Details',
      totalAmountLabel: 'Total Amount (₹)',
      qtyVolumeLabel: 'Quantity / Volume (Optional)',
      saleDateLabel: 'Sale Date',
      selectCropLabel: 'Select Crop',
      buyerNameLabel: 'Buyer Name / Mandi Trader',
      qtySoldLabel: 'Quantity Sold',
      unitPriceLabel: 'Unit Price / Rate (₹)',
      paymentStatusLabel: 'Payment Status',
      amountReceivedLabel: 'Amount Received (₹)',
      saleReceiptLabel: 'Sale Receipt Document (Optional - PDF or Image)',
      ocrDragDropText: 'Drag & Drop Receipt Image/PDF Here',
      ocrOrBrowse: 'or browse file from device',
      ocrFileFormats: 'Supports JPG, PNG, WEBP, or PDF (up to 5MB)',
      btnStartOcrScan: 'Start Intelligent OCR Scan',
      btnConfirmOcrSale: 'Confirm & Save Crop Sale',
      duplicateReceiptDetected: 'Duplicate Receipt Detected',
      exactDuplicateBadge: 'Exact File Duplicate',
      similarDuplicateBadge: 'Similar Details Duplicate',
      btnDuplicateCancel: 'Cancel & Keep Existing',
      btnDuplicateContinue: 'Review & Save Anyway',
      receiptNumberLabel: 'Receipt / Bill No. (पावती क्र.)',
      langEnglish: 'English',
      langMarathi: 'मराठी (Marathi)',
      langMixed: 'Mixed (मराठी + English)',
      wagesPaidLabel: 'Paid:',
      wagesPendingLabel: 'Pending:',
      reportProfitMargin: 'Net Margin:',
      archiveReasonLabel: 'Archive Reason / Final Notes',
      confirmArchiveBtn: 'Confirm Archive',
      decisionNoteLabel: 'Farmer Remarks / Decision Note',
      correctionTypeLabel: 'Request Type',
      correctionDateLabel: 'Date of Work / Event',
      currentStatusLabel: 'Current Status',
      requestedStatusLabel: 'Requested Status',
      currentAmountLabel: 'Current Amount (₹)',
      requestedAmountLabel: 'Claimed / Requested Amount (₹)',
      reasonExplanationLabel: 'Reason / Explanation',

      // Toast Notifications & System Messages
      toastSuccess: 'Success',
      toastError: 'Notice',
      toastWarning: 'Attention',
      toastInfo: 'Information',
      langSwitchedMsg: 'Language switched to English',
      dataSyncedMsg: 'Data synced with MongoDB',
      sessionExpiredMsg: 'Your session has expired. Please sign in again.',
      demoDataSeededMsg: 'Demo data generated successfully!',
      cropAddedMsg: 'Crop record added successfully!',
      workerAddedMsg: 'Worker added successfully!',
      attRecordedMsg: 'Workday attendance logged successfully!',
      paymentRecordedMsg: 'Wage payment recorded successfully!',
      expenseAddedMsg: 'Crop expense recorded successfully!',
      saleRecordedMsg: 'Crop harvest sale recorded successfully!',
      workerArchivedMsg: 'Worker successfully archived!',
      correctionSubmittedMsg: 'Correction request submitted successfully!',
      correctionReviewedMsg: 'Correction request updated!',
      ocrScanningMsg: 'Scanning receipt with OCR engine...',
      ocrScanSuccessMsg: 'Receipt scanned! Data extracted successfully.',

      // Empty States
      emptyNoActivity: 'No recent transactions or activity recorded yet.',
      emptyNoCrops: 'No crop records found. Click "+ Add New Crop Record" to get started.',
      emptyNoWorkers: 'No workers found. Click "+ Add New Worker" to register farm hands.',
      emptyNoArchived: 'No archived workers found in records.',
      emptyNoAttendance: 'No attendance records logged for selected filters.',
      emptyNoPayments: 'No payment vouchers recorded for selected filters.',
      emptyNoExpenses: 'No expense entries logged for selected filters.',
      emptyNoSales: 'No sales recorded for selected filters.',
      // Additional Periods, Modals & Statuses
      periodLast7Days: 'Last 7 Days',
      periodLast30Days: 'Last 30 Days',
      periodCurrentSeason: 'Current Agricultural Season',
      periodPast12Months: 'Past 12 Months',
      modeCredit: 'Credit / Khata',
      cropStatusPlanned: 'Planned',
      cropStatusSown: 'Sown',
      cropStatusCompleted: 'Completed',
      unitQuintal: 'Quintal',
      unitKg: 'Kg',
      unitTon: 'Ton',
      unitCrates: 'Crates',
      unitBags: 'Bags',
      chartEarningsPayouts: 'My Monthly Earnings & Payouts',
      chartEarningsPayoutsSub: 'Compare wages earned against disbursements received over the past 6 months',
      assistantStatusOnline: 'Online',
      assistantStatusSpeaking: 'Speaking...',
      assistantStatusListening: 'Listening...',
      totalArchivedSettled: 'Total archived & settled workers',
      totalWorkdaysLogged: 'Total Workdays Logged',
      historicalWorkdaysPreserved: 'Historical workdays preserved',
      lifetimeWagesPaid: 'Lifetime Wages Paid',
      cumulativePaymentsDisbursed: 'Cumulative payments disbursed',
      pendingDuesBalance: 'Pending Dues Balance',
      fullySettled: '100% Fully Settled',
      allArchived: 'All Archived',
      settledOnly: 'Settled Only',
      inactiveOnly: 'Inactive Only',
      modalInviteWorkerSub: 'Search registered worker accounts by email and send work invitations',
      modalConnectFarmTitle: 'Connect to Farm',
      modalConnectFarmSub: 'Search for a farm by farmer email to request work association',
      modalConnectionsSub: 'Review incoming connection requests, approve workers, or revoke farm access',
      modalWorkerCorrectionSub: 'Request an adjustment for missing attendance or wage calculation discrepancy',
      archiveStatusInactive: 'Inactive (Seasonal pause)',
      netBalance: 'Net Balance',
      modalWorkerHistorySub: 'Comprehensive lifetime attendance, payouts, and correction audit trail',
      hoursLabel: 'Hours Worked',
      modalReviewCorrectionTitle: 'Review Worker Correction Request',
      farmerRemarksLabel: 'Farmer Remarks / Decision Note',
      assistantFabTitleShort: 'Farmer AI',
      assistantFabSub: 'Marathi Voice Help',
      assistantModalTitle: 'Farmer AI Assistant',
      assistantMicListening: 'Mic is active... Speak now',
      assistantQuickShortcuts: 'Quick Shortcuts (Optional)',
      assistantAskAnyQuestion: 'Ask any question directly',
      assistantPlaceholder: 'Ask in Marathi or speak...',
      assistantFabTitle: 'Open Marathi AI Farmer Assistant',
      assistantMuteTitle: 'Mute / Unmute Audio',
      assistantClearTitle: 'Clear Chat',
      assistantCloseTitle: 'Close',
      // Offline Mode & Sync Center
      offlineSyncCenter: 'Offline Mode & Sync Center',
      offlineSyncCenterSub: 'Manage offline stored entries and MongoDB cloud synchronization',
      offlineSyncCenterTitle: 'Click to view Offline Sync Center',
      onlineStatus: 'Online',
      offlineStatus: 'Offline',
      statusPending: 'Pending Sync',
      statusSyncing: 'Syncing...',
      statusSynced: 'Synced to Cloud',
      statusFailed: 'Failed',
      statusConflict: 'Conflicts',
      syncAllNow: 'Sync All Pending',
      simulateOffline: 'Simulate Offline Mode',
      clearSynced: 'Clear Synced Logs',
      conflictReviewTitle: 'Sync Conflict Review',
      conflictReviewSub: 'A conflict occurred between offline data and existing MongoDB record',
    },

    mr: {
      // Branding & Identity
      appName: 'फार्म लेजर',
      appSubtitle: 'कृषी व्यवस्थापन व मजुरी प्रणाली',
      tagline: 'आधुनिक शेतकरी व मजूर व्यवस्थापन मंच',
      farmerAdmin: 'शेतकरी प्रशासक',
      myFarm: 'माझे शेत',
      smartAgriPlatform: 'आधुनिक स्मार्ट कृषी मंच',
      smartAgriPlatformDesc: 'शेतकरी आणि शेतमजुरांसाठी पिकांची नोंद, दैनंदिन हजेरी आणि थेट मजुरी खात्याचे एकात्मिक व्यासपीठ.',
      protectedJwt: 'सुरक्षित JWT प्रमाणीकरणाने संरक्षित',
      sharedMongoNotice: 'सुरक्षित JWT प्रमाणीकरण • थेट MongoDB डेटाबेसशी जोडलेले',
      oneWorkerAccount: 'एक मजूर खाते:',
      workerAccountInfo: 'खाते तयार केल्यानंतर आपण कधीही लॉगिन करू शकता. शेतकरी आपल्या ईमेल पत्त्यावरून शोध घेऊन कामाचे आमंत्रण पाठवू शकतात.',

      // Common Actions & Labels
      actions: 'कृती',
      status: 'स्थिती',
      date: 'दिनांक',
      search: 'शोधा',
      reset: 'रीसेट करा',
      save: 'जतन करा',
      cancel: 'रद्द करा',
      confirm: 'निश्चित करा',
      close: 'बंद करा',
      delete: 'हटवा',
      edit: 'बदला',
      filter: 'फिल्टर',
      total: 'एकूण',
      notes: 'नोंद / शेरा',
      optional: 'ऐच्छिक',
      selectOption: '-- पर्याय निवडा --',
      all: 'सर्व',
      view: 'पहा',
      download: 'डाउनलोड',
      upload: 'अपलोड',
      preview: 'पूर्वावलोकन',
      print: 'अहवाल छापा',
      exportCSV: 'CSV डाउनलोड',
      live: 'थेट',
      loading: 'माहिती लोड होत आहे...',
      signOut: 'बाहेर पडा',
      signIn: 'साइन इन',
      login: 'लॉग इन करा',
      signUp: 'साइन अप (नोंदणी)',
      createAccount: 'नवीन खाते तयार करा',
      welcomeBack: 'आपले सहर्ष स्वागत',
      welcomeToApp: 'फार्म लेजर मध्ये आपले स्वागत आहे',
      signInAccount: 'खात्यात प्रवेश करा',
      rememberMe: 'मला लक्षात ठेवा',
      dontHaveAccount: 'अद्याप खाते नाही का?',
      alreadyHaveAccount: 'आधीच खाते आहे का?',
      registerNewFarm: 'नवीन शेती खाते नोंदवा',
      registerFarmBtn: 'शेत नोंदवा आणि पुढे चला',
      workerPortal: 'मजूर पोर्टल',
      farmerPortal: 'शेतकरी पोर्टल',
      continueWithGoogle: 'Google सह पुढे सुरू ठेवा',
      orDivider: 'किंवा',
      activePortal: 'सक्रिय पोर्टल',
      signingInAs: 'या नात्याने साइन इन करत आहे',
      registeringAs: 'या नात्याने नोंदणी करत आहे',
      creatingAccountAs: 'या नात्याने नोंदणी करत आहे',
      googleAuthSuccess: 'Google सह यशस्वीरित्या साइन-इन झाले!',
      googleAuthFailed: 'Google साइन-इन अयशस्वी झाले. कृपया पुन्हा प्रयत्न करा.',
      googleConfigMissing: 'सर्व्हरवर Google Client ID कॉन्फिगर केलेला नाही. कृपया .env फाईल तपासा.',
      authenticatingWithGoogle: 'Google सह प्रमाणीकरण करत आहे...',
      welcomeGreetingGoogle: 'नमस्कार {name}! Farm Ledger मध्ये तुमचे स्वागत आहे. 🌱',
      welcomeSubtitleGoogleFarmer: 'Google सह यशस्वीरित्या प्रमाणीकृत • शेतकरी प्रशासक डॅशबोर्ड',
      welcomeSubtitleGoogleWorker: 'Google सह यशस्वीरित्या प्रमाणीकृत • कामगार पोर्टल डॅशबोर्ड',

      // Auth Fields
      usernameOrEmail: 'युझरनेम किंवा ईमेल पत्ता',
      loginEmailLabel: 'नोंदणीकृत ईमेल पत्ता',
      loginPasswordLabel: 'पासवर्ड',
      confirmPasswordLabel: 'पासवर्डची पुष्टी करा',
      signInBtn: 'डॅशबोर्डमध्ये प्रवेश करा',
      fullNameLabel: 'शेतकऱ्याचे पूर्ण नाव',
      workerFullNameLabel: 'कामगाराचे पूर्ण नाव',
      fullName: 'पूर्ण नाव',
      phoneLabel: 'मोबाईल नंबर',
      phoneOptional: 'मोबाईल नंबर (ऐच्छिक)',
      farmNameLabel: 'शेतीचे / मळ्याचे नाव',
      farmSizeLabel: 'शेतीचे क्षेत्र (एकर)',
      farmLocationLabel: 'शेतीचे ठिकाण / गाव',
      signInAsFarmer: 'शेतकरी म्हणून साइन इन करा',
      signInAsWorker: 'कामगार म्हणून साइन इन करा',
      createWorkerAccountBtn: 'कामगार खाते तयार करा',
      registerFarmContinueBtn: 'शेत नोंदवा व पुढे जा',
      workerSignInNotice: 'आपल्या नोंदणीकृत ईमेल आणि पासवर्डने लॉगिन करा. अद्याप खाते नसल्यास खालील "साइन अप" लिंकवर क्लिक करा.',

      // Navigation & Sections
      coreOperations: 'मुख्य कामकाज',
      navWorkspace: 'शेती कार्यक्षेत्र',
      navOverview: 'आढावा व डॅशबोर्ड',
      navCrops: 'पिकांची नोंद',
      navWorkers: 'मजूर व मजुरी',
      navArchivedWorkers: 'संग्रहित मजूर',
      navAttendance: 'हजेरी नोंदवही',
      navPayments: 'मजुरी वाटप',
      navCorrections: 'दुरुस्ती विनंत्या',
      navAnalytics: 'शेती हिशोब',
      navExpenses: 'पिकांचा खर्च',
      navSales: 'पीक विक्री व महसूल',
      navLedger: 'एकात्मिक खातेवही',
      navReports: 'आर्थिक अहवाल',
      aiFarmerAssistant: 'AI शेतकरी सहाय्यक',
      marathiAiAssistant: 'मराठी AI मदतनीस',
      voiceBadge: 'व्हॉइस',

      // Topbar & Header
      searchGlobalPlaceholder: 'पिके, मजूर, विक्री, खर्च, नोंदी शोधा...',
      liveSyncMongoTitle: 'थेट डेटाबेस सिंक करा',
      systemNotifications: 'प्रणाली सूचना',
      switchLanguage: 'भाषा बदला / Switch Language',
      currentActiveFarm: 'सक्रिय शेत',

      // Quick Banner & Status Pills
      activeWorkforce: 'सक्रिय मजूर:',
      pendingWages: 'बाकी मजुरी:',
      liveMongoSync: 'थेट डेटाबेस जोडणी',
      recordSaleBtn: '+ पीक विक्री',
      addExpenseBtn: '+ खर्च जोडा',
      attendanceBtn: '+ हजेरी नोंद',
      inviteWorkerBtn: '+ मजूर जोडा',

      // Overview KPI Cards
      kpiCropSales: 'पीक विक्री महसूल',
      kpiRealizedHarvest: 'बाजारातून मिळालेले उत्पन्न',
      fromMarket: 'बाजार आवक',
      kpiCropExpenses: 'शेती निविष्ठा खर्च',
      kpiCropExpensesSub: 'बियाणे, खते, डिझेल, यंत्रसामग्री',
      kpiWorkerWages: 'दिलेली कामगार मजुरी',
      kpiWorkerWagesSub: 'प्रत्यक्षात केलेले मजुरी वाटप',
      kpiNetFarmProfit: 'निव्वळ शेती नफा / तोटा',
      kpiNetMargin: 'निव्वळ नफा टक्केवारी',
      kpiRevenueCostSub: '(एकूण उत्पन्न - एकूण खर्च)',
      kpiOutstandingWorkerDues: 'बाकी मजुरी देणे',
      kpiActiveWorkersPayroll: 'नोंदणीकृत सक्रिय मजूर',

      // Charts Section
      chartFinancialTrajectory: 'आर्थिक वाटचाल व नफा-तोटा',
      chartFinancialTrajectorySub: 'मासिक पीक महसूल वि. शेती खर्च (६ महिन्यांचा कल)',
      chartExpenseComposition: 'खर्चाचे प्रकारानुसार वर्गीकरण',
      chartExpenseCompositionSub: 'निविष्ठा खर्च वि. मजुरी विभागणी',
      chartRevenueLabel: 'पीक महसूल (₹)',
      chartExpensesLabel: 'एकूण खर्च (पिके + मजुरी) (₹)',
      chartProfitLabel: 'निव्वळ नफा (₹)',
      chartWorkerWagesLabel: 'कामगार मजुरी',

      // Visual Operations
      opIrrigationTitle: 'ठिबक व तुषार सिंचन',
      opIrrigationDesc: 'पाणी वापर, मोटार पंप डिझेल व सिंचन वेळापत्रक',
      opIrrigationLink: 'पाणी व इंधन खर्च पहा',
      opIrrigationBadge: 'योग्य नियोजन',
      opSoilTitle: 'पीक पोषण व जमीन आरोग्य',
      opSoilDesc: 'खतांचा वापर, सेंद्रिय कंपोस्ट व शेतातील वावर नियोजन',
      opSoilLink: 'पेरणी केलेली पिके पहा',
      opSoilBadge: 'सुपीक जमीन',
      opHarvestTitle: 'पीक काढणी व बाजार समिती विक्री',
      opHarvestDesc: 'बाजार समिती आवक, व्यापारी पावत्या व उत्पन्न नोंदवा',
      opHarvestLink: 'पीक विक्री नोंदवा',
      opHarvestBadge: 'बाजारासाठी सज्ज',

      // Bottom Analytics
      liveActivityTitle: 'शेतातील थेट व्यवहार व नोंदी',
      liveActivitySub: 'नुकत्याच झालेल्या पीक विक्री, मजुरी वाटप व खरेदी नोंदी',
      viewFullLedger: 'संपूर्ण खातेवही पहा',
      satelliteFieldView: 'उपग्रह शेत दृश्य',
      cropFieldsHealthy: 'पीक स्थिती: उत्तम',
      irrigationActive: 'सिंचन: चालू',
      farmCultivationWorkspace: 'शेती कार्यक्षेत्र',
      farmWorkspaceSub: 'सर्व पिके व मजुरांचे एकात्मिक थेट ताळेबंद',
      viewCropsBtn: 'पिके पहा',

      // Crops Section
      cropsHeader: 'पीक लागवड व शेत व्यवस्थापन',
      cropsSub: 'लागवड केलेली पिके, क्षेत्र, पेरणी तारीख, काढणी अंदाज आणि अपेक्षित उत्पादन',
      btnAddCrop: 'नवीन पीक नोंदवा',
      kpiTotalCrops: 'एकूण पिके',
      kpiActiveCrops: 'सध्या उभी पिके',
      kpiTotalAcreage: 'पेरणी केलेले एकर',
      thCropName: 'पिकाचे नाव',
      thAcreage: 'क्षेत्र (एकर)',
      thSowingDate: 'पेरणी तारीख',
      thExpectedHarvest: 'अपेक्षित काढणी',
      thEstYield: 'अपेक्षित उत्पादन',
      thSeason: 'हंगाम',
      filterAllSeasons: 'सर्व हंगाम',
      filterAllCropStatuses: 'सर्व पीक स्थिती',
      searchCropsPlaceholder: 'पिकाचे नाव, शेत, नोंद शोधा...',
      seasonKharif: 'खरीप (पावसाळी)',
      seasonRabi: 'रब्बी (हिवाळी)',
      seasonZaid: 'उन्हाळी (झायेद)',
      seasonPerennial: 'बारमाही / बागायती',
      cropStatusGrowing: 'पेरणी झालेली / वाढीवर',
      cropStatusHarvesting: 'काढणी चालू आहे',
      cropStatusHarvested: 'काढणी पूर्ण झाली',
      cropStatusLost: 'पिकाचे नुकसान झाले',

      // Workers Section
      workersHeader: 'शेतमजूर व कामगार यादी',
      workersSub: 'मजुरांची माहिती, रोजचा मजुरी दर, सक्रिय स्थिती व शिल्लक बाकी व्यवस्थापित करा',
      btnAddWorker: 'नवीन मजूर जोडा',
      btnFarmerConnections: 'मजूर जोडणी व आमंत्रणे',
      cardTotalAttendance: 'एकूण हजेरी',
      cardTotalEarned: 'एकूण मिळवलेली मजुरी',
      cardAmountPaid: 'दिलेली मजुरी',
      cardPendingSalary: 'शिल्लक मजुरी बाकी',
      workforceAttendanceSub: 'सर्व मजुरांचे एकूण कामाचे दिवस',
      workforceEarnedSub: 'मजुरांनी मिळवलेली एकूण मजुरी',
      workforcePaidSub: 'मजुरांना प्रत्यक्षात दिलेली रक्कम',
      workforcePendingSub: 'शेतकऱ्याकडे बाकी असलेले देणे',
      payWages: 'मजुरी द्या',
      markAttendance: 'हजेरी नोंदवा',
      btnArchiveWorker: 'मजूर संग्रहित करा',
      btnReactivateWorker: 'पुन्हा सक्रिय करा',
      viewWorkerHistory: 'इतिहास पहा',
      statusActive: 'सक्रिय',
      statusInactive: 'निष्क्रिय',
      statusSettled: 'हिशोब पूर्ण',
      archivedBadge: 'संग्रहित',
      filterWorkerPlaceholder: 'मजुराचे नाव किंवा फोन नंबर शोधा...',
      filterAllWorkerStatus: 'सर्व स्थिती',

      // Archived Workers Section
      archivedWorkersHeader: 'संग्रहित मजूर व ऐतिहासिक नोंदी',
      archivedWorkersSub: 'हिशोब पूर्ण झालेले व निष्क्रिय मजूर, कामाचा इतिहास आणि मजुरी खात्याचा संपूर्ण पुरावा',
      filterArchivedPlaceholder: 'संग्रहित मजूर नावाने शोधा...',
      filterAllArchiveStatus: 'सर्व संग्रहण स्थिती',
      archiveStatusSettled: 'हिशोब पूर्ण व निष्क्रिय',
      archiveStatusPending: 'शिल्लक बाकी असलेले',

      // Attendance Register
      attHeader: 'दैनिक हजेरी व काम नोंदवही',
      attSub: 'रोजची उपस्थिती, कामाचे तास, शेतातील काम आणि स्वयंचलित मजुरी हिशोब',
      btnMarkAttendance: 'आजची हजेरी भरा',
      filterAllWorkers: 'सर्व मजूर',
      filterAllAttStatuses: 'सर्व हजेरी स्थिती',
      thWorker: 'मजूर',
      thHours: 'कामाचे तास',
      thDailyWage: 'दैनिक मजुरी (₹)',
      thFieldActivity: 'शेत व कामाचे स्वरूप',
      statusPresent: 'हजर (पूर्ण दिवस)',
      statusHalfDay: 'अर्धा दिवस (०.५x)',
      statusOvertime: 'ओव्हरटाईम (>८ तास)',
      statusAbsent: 'गैरहजर (मजुरी नाही)',

      // Wage Payments
      payHeader: 'मजुरी वाटप व पावती नोंदी',
      paySub: 'रोख, UPI किंवा बँक ट्रान्सफरद्वारे मजुरांना दिलेल्या रकमांची नोंद',
      btnRecordPayment: 'मजुरी वाटप नोंदवा',
      thAmountPaid: 'दिलेली रक्कम (₹)',
      thPaymentMode: 'पद्धत',
      thReference: 'संदर्भ / व्हाउचर क्र.',
      filterAllPaymentModes: 'सर्व पेमेंट पद्धती',
      modeCash: 'रोख (Cash)',
      modeUpi: 'UPI / ऑनलाईन',
      modeBankTransfer: 'बँक ट्रान्सफर',
      modeCheque: 'धनादेश (Cheque)',

      // Crop Expenses
      expHeader: 'पिकांवरील खर्च व निविष्ठा',
      expSub: 'बियाणे, खते, कीटकनाशके, पाणी, डिझेल आणि यंत्रसामग्री खर्चाची नोंद',
      btnAddExpense: 'नवीन खर्च जोडा',
      totalExpensesTally: 'एकूण खर्च',
      thCategory: 'प्रकार',
      thItemDescription: 'खर्चाचा तपशील',
      thQuantityVol: 'प्रमाण / वजन',
      thTotalCost: 'एकूण खर्च (₹)',
      filterAllCategories: 'सर्व खर्च प्रकार',
      searchExpensesPlaceholder: 'वस्तूचे नाव, पुरवठादार शोधा...',
      catSeeds: 'बियाणे व रोपे',
      catFertilizers: 'खते व पोषणद्रव्ये',
      catPesticides: 'कीटकनाशके व औषधे',
      catIrrigation: 'पाणी व सिंचन',
      catFuel: 'डिझेल व इंधन',
      catMachinery: 'यंत्र भाडे व दुरुस्ती',
      catTransport: 'वाहतूक व भाडे',
      catOther: 'इतर शेती खर्च',

      // Crop Sales
      salesHeader: 'पीक उत्पादन विक्री व महसूल',
      salesSub: 'शेतीमालाची विक्री, व्यापारी आणि मिळालेल्या पैशांची नोंद ठेवा',
      btnAddSale: 'पीक विक्री नोंदवा',
      btnScanReceipt: 'पावती स्कॅन करा (OCR)',
      filterAllCrops: 'सर्व पिके',
      filterAllBuyers: 'सर्व व्यापारी',
      filterAllStatuses: 'सर्व देयक स्थिती',
      searchSalesPlaceholder: 'पीक, व्यापारी, पावती शोधा...',
      resetFilters: 'फिल्टर रीसेट करा',
      thCrop: 'विकलेले पीक',
      thBuyer: 'व्यापाऱ्याचे नाव',
      thQuantity: 'प्रमाण',
      thRate: 'दर / एकक',
      thTotalRevenue: 'एकूण महसूल',
      thPaymentStatus: 'देयक स्थिती',
      thReceiptDoc: 'पावती / बिल',
      statusPaid: 'पूर्ण भरले',
      statusPartial: 'अंशतः भरले',
      statusUnpaid: 'उधारी / बाकी',

      // Unified Ledger
      ledgerHeader: 'एकात्मिक शेती ताळेबंद व व्यवहार नोंद',
      ledgerSub: 'पीक विक्री, मजुरी वाटप आणि शेती खर्चाचा एकत्रित ऐतिहासिक हिशोब',
      filterAllTxTypes: 'सर्व व्यवहार प्रकार',
      typeIncome: 'पीक विक्री (जमा +)',
      typeExpense: 'शेती खर्च (खर्च -)',
      typeWage: 'मजुरी वाटप (खर्च -)',
      searchTxPlaceholder: 'तपशील, व्यापारी, वस्तू शोधा...',
      thTxType: 'प्रकार',
      thInflow: 'जमा (+₹)',
      thOutflow: 'खर्च (-₹)',
      thNetBalance: 'शिल्लक ताळेबंद',

      // Reports & Analytics (One-Click Farm Report)
      reportsHeader: 'एक-क्लिक शेती आर्थिक आणि उत्पादन अहवाल',
      reportsSub: 'त्वरित संपूर्ण शेतकरी-निहाय आर्थिक अहवाल: विक्री, खर्च, मजुरी, नफा/तोटा आणि पीक विश्लेषण',
      btnOneClickReport: 'एक-क्लिक शेतकरी अहवाल',
      btnExportPdf: 'पीडीएफ निर्यात',
      btnExportExcel: 'एक्सेल निर्यात',
      btnPrintReport: 'अहवाल छापा',
      btnApplyRange: 'कालावधी लागू करा',
      periodSelect: 'कालावधी निवडा',
      periodDaily: 'दैनिक (आज)',
      periodMonthly: 'मासिक (हा महिना)',
      periodYearly: 'वार्षिक (हे वर्ष)',
      periodCustom: 'सानुकूल कालावधी',
      periodCurrentSeason: 'चालू कृषी हंगाम',
      periodLast7Days: 'मागील ७ दिवस',
      periodLast30Days: 'मागील ३० दिवस',
      periodPast12Months: 'मागील १२ महिने',
      periodAllTime: 'सर्व नोंदी (सुरुवातीपासून)',
      reportMetaFarm: 'शेत / मळा',
      reportMetaFarmer: 'शेतकरी',
      reportMetaGenerated: 'अहवाल वेळ',
      reportMetaRange: 'निवडलेला कालावधी',
      reportCropSales: 'एकूण पीक विक्री',
      reportFarmExpenses: 'एकूण शेती खर्च',
      reportWorkerWages: 'एकूण मजूर मजुरी',
      reportNetProfitLoss: 'निव्वळ नफा / तोटा',
      reportNetProfit: 'निव्वळ नफा',
      reportNetLoss: 'निव्वळ तोटा',
      reportBreakEven: 'समतोल',
      reportNetMargin: 'नफा प्रमाण',
      reportTotalRevenue: 'एकूण पीक विक्री उत्पन्न',
      reportTotalExpenses: 'एकूण परिचालन खर्च',
      reportLaborWages: 'एकूण मजूर मजुरी खर्च',
      reportInputCosts: 'शेती निविष्ठा खर्च',
      reportWagesPaid: 'दिलेली मजुरी',
      reportWagesPending: 'बाकी मजुरी',
      reportCropPerformance: 'पीक-निहाय नफा/तोटा कामगिरी',
      reportCropPerformanceSub: 'प्रत्येक पिकाचे उत्पन्न, खर्च आणि मिळणारा निव्वळ नफा/तोटा',
      reportExpenseBreakdown: 'परिचालन खर्च वर्गवारी',
      reportExpenseBreakdownSub: 'बियाणे, खते, मजुरी, इंधन आणि इतर घटकांवरील खर्च',
      reportFinancialChartTitle: 'आर्थिक स्थिती तुलना (विक्री वि. खर्च वि. नफा)',
      reportCropChartTitle: 'पीक-निहाय महसूल आणि खर्च विश्लेषण',
      reportExpenseChartTitle: 'खर्च प्रकारांनुसार हिस्सा (%)',
      thCropName: 'पिकाचे नाव',
      thHarvestSold: 'विक्री केलेले पीक',
      thSalesRevenue: 'विक्री उत्पन्न',
      thAllocatedExpenses: 'संबंधित खर्च',
      thNetProfitLoss: 'निव्वळ नफा / तोटा',
      thMargin: 'नफा (%)',
      thPerformanceStatus: 'स्थिती',
      statusProfitable: 'नफ्यात',
      statusLoss: 'तोट्यात',
      statusBreakEven: 'समतोल',
      thCostInr: 'खर्च (₹)',
      thPercentage: 'एकूण टक्केवारी (%)',
      thWorkdays: 'कामगार दिवस',
      thRecords: 'नोंदी',
      thTransactions: 'व्यवहार',
      startDate: 'सुरू तारीख',
      endDate: 'समाप्ती तारीख',

      // Correction Requests
      farmerCorrectionsHeader: 'मजूर हजेरी व मजुरी दुरुस्ती विनंत्या',
      farmerCorrectionsSub: 'मजुरांनी नोंदवलेल्या चुकीच्या हजेरी व मजुरी फरकाच्या विनंत्या तपासा आणि मंजूर/नाकारा',
      pendingApprovalBadge: 'मंजुरी प्रलंबित',
      approvedBadge: 'मंजूर',
      rejectedBadge: 'नाकारले',
      thRequestType: 'प्रकार',
      thTargetDate: 'कामाचा दिनांक',
      thCurrentVal: 'सध्याची नोंद',
      thRequestedVal: 'मागितलेली दुरुस्ती',
      thReason: 'मजुराचे कारण',
      thFarmerRemarks: 'शेतकऱ्याचा शेरा',
      btnApprove: 'मंजूर करा',
      btnReject: 'नाकारा',
      typeAttendance: 'हजेरी दुरुस्ती (उपस्थिती / तास)',
      typeSalary: 'मजुरी / वेतनात तफावत',

      // Worker Portal
      workerDashboardTitle: 'मजूर वैयक्तिक खातेवही',
      workerDashboardSub: 'तुमची हजेरी, मिळवलेली मजुरी आणि मिळालेल्या पैशांचा संपूर्ण हिशोब',
      myOverview: 'माझे खाते व शिल्लक',
      myAttendance: 'माझी हजेरी नोंद',
      myPayments: 'मजुरी पावत्या',
      myCorrections: 'दुरुस्ती विनंत्या',
      workerActivePayroll: 'सक्रिय कामगार स्थिती',
      workerWagesEarned: 'एकूण मिळवलेली मजुरी',
      workerPaymentsReceived: 'मिळालेली मजुरी',
      workerPendingBalance: 'शिल्लक बाकी मजुरी',
      workerWorkdaysLogged: 'कामाचे दिवस',
      workerRequestCorrectionBtn: 'नवीन दुरुस्ती विनंती',
      requestCorrectionQuick: 'दुरुस्ती विनंती करा',
      workerFarmSwitcherTitle: 'माझी जोडलेली शेते',
      btnConnectNewFarm: '+ दुसऱ्या शेताशी जोडा',
      noApprovedFarmSelected: 'सध्या कोणतेही शेत निवडलेले नाही',
      workerSpecializationFallback: 'शेतात काम करणारा मजूर',

      // Modals Titles & Headers
      modalCropTitle: 'नवीन पीक लागवड नोंदवा',
      modalWorkerTitle: 'नवीन शेतमजूर जोडा',
      modalAttTitle: 'दैनिक हजेरी नोंदवा',
      modalPaymentTitle: 'मजुरी वाटप नोंदवा',
      modalExpenseTitle: 'शेती खर्च नोंदवा',
      modalSaleTitle: 'पीक विक्री नोंदवा',
      modalOcrTitle: 'पीक विक्री पावती OCR स्कॅनर',
      modalOcrSub: 'विक्री माहिती स्वयंचलित भरण्यासाठी पावती अपलोड किंवा स्कॅन करा',
      modalArchiveTitle: 'शेतमजूर संग्रहित करा',
      modalWorkerHistoryTitle: 'मजुराचा कामाचा व मजुरीचा संपूर्ण इतिहास',
      modalInviteWorkerTitle: 'शेतमजुरास शोधा व कामाचे आमंत्रण पाठवा',
      modalConnectionsTitle: 'मजूर जोडणी व शेतकरी आमंत्रणे व्यवस्थापन',
      modalReviewTitle: 'मजुराची दुरुस्ती विनंती तपासा',
      modalWorkerCorrectionTitle: 'हजेरी किंवा मजुरी दुरुस्ती विनंती सादर करा',
      modalReceiptViewerTitle: 'पावती कागदपत्र पूर्वावलोकन',

      // Modal Form Labels
      cropNameLabel: 'पिकाचे नाव',
      cropAcreageLabel: 'क्षेत्र (एकर)',
      sowingDateLabel: 'पेरणी तारीख',
      expHarvestDateLabel: 'अपेक्षित काढणी तारीख',
      estYieldLabel: 'अपेक्षित उत्पादन (क्विंटल)',
      seasonLabel: 'हंगाम',
      cropStatusLabel: 'पिकाची स्थिती',
      fieldNotesLabel: 'शेतातील विशेष नोंदी',
      workerNameLabel: 'मजुराचे पूर्ण नाव',
      workerPhoneLabel: 'मोबाईल नंबर',
      dailyWageRateLabel: 'दैनिक मजुरी दर (₹/दिवस)',
      specializationLabel: 'कामाचे स्वरूप / कौशल्य',
      workDateLabel: 'कामाचा दिनांक',
      selectWorkerLabel: 'मजूर निवडा',
      attStatusLabel: 'हजेरी स्थिती',
      hoursWorkedLabel: 'कामाचे तास',
      applicableWageRateLabel: 'लागू मजुरी दर (₹)',
      calculatedWageLabel: 'हिशोब झालेली मजुरी:',
      fieldTaskLabel: 'शेत / कामाचा तपशील',
      payDateLabel: 'पेमेंट तारीख',
      amountToPayLabel: 'द्यावयाची रक्कम (₹)',
      paymentModeLabel: 'पेमेंट पद्धत',
      refVoucherLabel: 'व्यवहार संदर्भ / व्हाउचर क्र.',
      payNotesLabel: 'पेमेंट शेरा / टिप्पणी',
      expDateLabel: 'खर्चाचा दिनांक',
      expCategoryLabel: 'खर्चाचा प्रकार',
      itemDescLabel: 'खर्चाचा तपशील / वस्तूचे नाव',
      totalAmountLabel: 'एकूण रक्कम (₹)',
      qtyVolumeLabel: 'प्रमाण / वजन (ऐच्छिक)',
      saleDateLabel: 'विक्री दिनांक',
      selectCropLabel: 'पीक निवडा',
      buyerNameLabel: 'व्यापारी / बाजार समिती अडत्या',
      qtySoldLabel: 'विक्री प्रमाण',
      unitPriceLabel: 'दर प्रति एकक (₹)',
      paymentStatusLabel: 'देयक स्थिती',
      amountReceivedLabel: 'प्राप्त रक्कम (₹)',
      saleReceiptLabel: 'विक्री पावती कागदपत्र (ऐच्छिक - PDF किंवा इमेज)',
      ocrDragDropText: 'पावतीची इमेज किंवा पीडीएफ येथे ड्रॅग करा',
      ocrOrBrowse: 'किंवा डिव्हाइसमधून फाईल निवडा',
      ocrFileFormats: 'JPG, PNG, WEBP किंवा PDF फाईल समर्थित (कमाल ५ MB)',
      btnStartOcrScan: 'स्मार्ट OCR स्कॅन सुरू करा',
      btnConfirmOcrSale: 'पीक विक्री निश्चित करा',
      duplicateReceiptDetected: 'आधीच नोंदवलेली पावती (Duplicate)',
      exactDuplicateBadge: 'हुबेहूब फाईल प्रत',
      similarDuplicateBadge: 'मिळतेजुळते पावती तपशील',
      btnDuplicateCancel: 'रद्द करा व मूळ नोंद ठेवा',
      btnDuplicateContinue: 'तपासून तरीही सेव्ह करा',
      receiptNumberLabel: 'पावती / बिल क्र.',
      langEnglish: 'इंग्रजी',
      langMarathi: 'मराठी',
      langMixed: 'मिश्र (मराठी + इंग्रजी)',
      wagesPaidLabel: 'दिलेले:',
      wagesPendingLabel: 'प्रलंबित:',
      reportProfitMargin: 'नक्त प्रमाण:',
      archiveReasonLabel: 'संग्रहित करण्याचे कारण / अंतिम शेरा',
      confirmArchiveBtn: 'संग्रहण निश्चित करा',
      decisionNoteLabel: 'शेतकऱ्याची टिप्पणी / निर्णय शेरा',
      correctionTypeLabel: 'विनंतीचा प्रकार',
      correctionDateLabel: 'कामाचा किंवा नोंदीचा दिनांक',
      currentStatusLabel: 'सध्याची नोंदवलेली स्थिती',
      requestedStatusLabel: 'मागितलेली खरी स्थिती',
      currentAmountLabel: 'सध्याची रक्कम (₹)',
      requestedAmountLabel: 'मागितलेली खरी रक्कम (₹)',
      reasonExplanationLabel: 'तपशील व कारण',

      // Toast Notifications & System Messages
      toastSuccess: 'यशस्वी',
      toastError: 'सूचना',
      toastWarning: 'लक्ष द्या',
      toastInfo: 'माहिती',
      langSwitchedMsg: 'भाषा मराठी मध्ये बदलली आहे',
      dataSyncedMsg: 'माहिती थेट डेटाबेसशी सिंक झाली',
      sessionExpiredMsg: 'आपले सत्र संपले आहे. कृपया पुन्हा साइन इन करा.',
      demoDataSeededMsg: 'चाचणी डेटाबेस यशस्वीरित्या भरला गेला!',
      cropAddedMsg: 'पीक नोंद यशस्वीरित्या जतन झाली!',
      workerAddedMsg: 'मजूर यशस्वीरित्या जोडला गेला!',
      attRecordedMsg: 'हजेरी यशस्वीरित्या नोंदवली गेली!',
      paymentRecordedMsg: 'मजुरी वाटप यशस्वीरित्या नोंदवले गेले!',
      expenseAddedMsg: 'शेती खर्च यशस्वीरित्या जतन झाला!',
      saleRecordedMsg: 'पीक विक्री यशस्वीरित्या नोंदवली गेली!',
      workerArchivedMsg: 'मजूर यशस्वीरित्या संग्रहित केला गेला!',
      correctionSubmittedMsg: 'दुरुस्ती विनंती यशस्वीरित्या पाठवली गेली!',
      correctionReviewedMsg: 'दुरुस्ती विनंती अद्यतनित झाली!',
      ocrScanningMsg: 'पावतीचे OCR स्कॅनिंग चालू आहे...',
      ocrScanSuccessMsg: 'पावती स्कॅन झाली! माहिती स्वयंचलित भरली गेली.',

      // Empty States
      emptyNoActivity: 'कोणत्याही नुकत्याच झालेल्या व्यवहारांची नोंद नाही.',
      emptyNoCrops: 'कोणत्याही पिकांची नोंद नाही. सुरू करण्यासाठी "+ नवीन पीक नोंदवा" वर क्लिक करा.',
      emptyNoWorkers: 'कोणतेही मजूर जोडलेले नाहीत. मजूर नोंदवण्यासाठी "+ नवीन मजूर जोडा" वर क्लिक करा.',
      emptyNoArchived: 'कोणतेही संग्रहित मजूर आढळले नाहीत.',
      emptyNoAttendance: 'निवडलेल्या फिल्टरनुसार कोणतीही हजेरी नोंद आढळली नाही.',
      emptyNoPayments: 'निवडलेल्या फिल्टरनुसार कोणतेही मजुरी वाटप आढळले नाही.',
      emptyNoExpenses: 'निवडलेल्या फिल्टरनुसार कोणतेही खर्च आढळले नाहीत.',
      emptyNoSales: 'निवडलेल्या फिल्टरनुसार कोणतीही विक्री नोंद आढळली नाही.',
      // Additional Periods, Modals & Statuses
      periodLast7Days: 'मागील ७ दिवस',
      periodLast30Days: 'मागील ३० दिवस',
      periodCurrentSeason: 'चालू कृषी हंगाम',
      periodPast12Months: 'मागील १२ महिने',
      modeCredit: 'उधार / खाते',
      cropStatusPlanned: 'नियोजित',
      cropStatusSown: 'पेरणी पूर्ण',
      cropStatusCompleted: 'पूर्ण झाले',
      unitQuintal: 'क्विंटल',
      unitKg: 'किलो',
      unitTon: 'टन',
      unitCrates: 'क्रेट्स',
      unitBags: 'गोणी / पोती',
      chartEarningsPayouts: 'माझी मासिक कमाई आणि मजुरी वाटप',
      chartEarningsPayoutsSub: 'मागील ६ महिन्यांमधील एकूण कमावलेली मजुरी आणि प्रत्यक्ष मिळालेली रक्कम यांची तुलना',
      assistantStatusOnline: 'ऑनलाइन',
      assistantStatusSpeaking: 'बोलत आहे...',
      assistantStatusListening: 'ऐकत आहे...',
      totalArchivedSettled: 'एकूण संग्रहित व हिशेब पूर्ण मजूर',
      totalWorkdaysLogged: 'एकूण नोंदवलेले कामाचे दिवस',
      historicalWorkdaysPreserved: 'मागील कामाचे दिवस सुरक्षित',
      lifetimeWagesPaid: 'एकूण वितरित मजुरी',
      cumulativePaymentsDisbursed: 'आतापर्यंत दिलेली एकूण रक्कम',
      pendingDuesBalance: 'प्रलंबित थकबाकी शिल्लक',
      fullySettled: '१००% हिशेब पूर्ण',
      allArchived: 'सर्व संग्रहित',
      settledOnly: 'फक्त हिशेब पूर्ण',
      inactiveOnly: 'फक्त निष्क्रिय',
      modalInviteWorkerSub: 'नोंदणीकृत मजुरांना ईमेलद्वारे शोधा आणि कामाचे आमंत्रण पाठवा',
      modalConnectFarmTitle: 'शेती खात्याशी जोडा',
      modalConnectFarmSub: 'शेतकऱ्यांच्या ईमेल पत्त्यावरून शोध घेऊन कामाची विनंती करा',
      modalConnectionsSub: 'मजुरांचे आमंत्रण तपासा, स्वीकारा किंवा व्यवस्थापित करा',
      modalWorkerCorrectionSub: 'हजेरीतील चूक किंवा मजुरी फरकाची दुरुस्ती विनंती नोंदवा',
      archiveStatusInactive: 'निष्क्रिय (हंगामी विश्रांती)',
      netBalance: 'निव्वळ शिल्लक',
      modalWorkerHistorySub: 'मजुराची संपूर्ण जीवनकालीन हजेरी, मजुरी वाटप आणि दुरुस्ती लेखापरीक्षण',
      hoursLabel: 'कामाचे तास',
      modalReviewCorrectionTitle: 'मजूर दुरुस्ती विनंती तपासा',
      farmerRemarksLabel: 'शेतकऱ्यांचा शेरा / निर्णय नोंद',
      assistantFabTitleShort: 'शेतकरी AI',
      assistantFabSub: 'मराठी व्हॉइस मदत',
      assistantModalTitle: 'शेतकरी मित्र AI',
      assistantMicListening: 'माइक सुरू आहे... मराठीत बोला',
      assistantQuickShortcuts: 'जलद शॉर्टकट (ऐच्छिक)',
      assistantAskAnyQuestion: 'कोणताही प्रश्न स्वतः विचारा',
      assistantPlaceholder: 'मराठीत विचारा किंवा बोला...',
      assistantFabTitle: 'मराठी AI शेतकरी मदतनीस उघडा',
      assistantMuteTitle: 'आवाज सुरू/बंद',
      assistantClearTitle: 'चॅट साफ करा',
      assistantCloseTitle: 'बंद करा',
      // Offline Mode & Sync Center
      offlineSyncCenter: 'ऑफलाइन मोड आणि सिंक केंद्र',
      offlineSyncCenterSub: 'ऑफलाइन नोंदी आणि मोंगोडीबी क्लाउड सिंक व्यवस्थापित करा',
      offlineSyncCenterTitle: 'ऑफलाइन सिंक केंद्र उघडण्यासाठी क्लिक करा',
      onlineStatus: 'ऑनलाइन',
      offlineStatus: 'ऑफलाइन',
      statusPending: 'प्रलंबित सिंक',
      statusSyncing: 'सिंक होत आहे...',
      statusSynced: 'क्लाउडवर सिंक झाले',
      statusFailed: 'अयशस्वी',
      statusConflict: 'मतभेद / कॉन्फ्लिक्ट',
      syncAllNow: 'सर्व प्रलंबित सिंक करा',
      simulateOffline: 'ऑफलाइन मोड चाचणी करा',
      clearSynced: 'सिंक नोंदी साफ करा',
      conflictReviewTitle: 'सिंक मतभेद पुनरावलोकन',
      conflictReviewSub: 'स्थानिक ऑफलाइन डेटा आणि सर्व्हरवरील डेटामध्ये फरक आढळला आहे',
    },
  };

  const getLanguage = () => currentLang;

  const t = (key, fallback = '') => {
    const dict = translations[currentLang] || translations.en;
    if (dict[key] !== undefined) return dict[key];
    const enDict = translations.en;
    if (enDict[key] !== undefined) return enDict[key];
    return fallback || key;
  };

  const setLanguage = (lang) => {
    if (!translations[lang]) return;
    currentLang = lang;
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;

    applyTranslationsToDOM();
    updateToggleButtons();

    // Notify other components
    window.dispatchEvent(new CustomEvent('languageChanged', { detail: { lang } }));

    if (window.App && typeof window.App.showToast === 'function') {
      window.App.showToast(t('langSwitchedMsg'), 'info');
    }
  };

  const toggleLanguage = () => {
    setLanguage(currentLang === 'en' ? 'mr' : 'en');
  };

  const applyTranslationsToDOM = () => {
    // 1. Text elements with data-i18n
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const translation = t(key);
      if (translation) {
        const icon = el.querySelector('i.fa, i.fas, i.far');
        const reqStar = el.querySelector('.required-star');
        if (icon && reqStar) {
          el.innerHTML = `${icon.outerHTML} ${translation} ${reqStar.outerHTML}`;
        } else if (icon) {
          el.innerHTML = `${icon.outerHTML} ${translation}`;
        } else if (reqStar) {
          el.innerHTML = `${translation} ${reqStar.outerHTML}`;
        } else {
          el.textContent = translation;
        }
      }
    });

    // 2. HTML elements with data-i18n-html
    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      const translation = t(key);
      if (translation) el.innerHTML = translation;
    });

    // 3. Placeholders
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      const translation = t(key);
      if (translation) el.setAttribute('placeholder', translation);
    });

    // 4. Titles / Tooltips
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      const translation = t(key);
      if (translation) el.setAttribute('title', translation);
    });

    // 5. Select Dropdown Options with data-i18n
    document.querySelectorAll('option[data-i18n]').forEach((opt) => {
      const key = opt.getAttribute('data-i18n');
      const translation = t(key);
      if (translation) opt.textContent = translation;
    });
  };

  const updateToggleButtons = () => {
    document.querySelectorAll('.btn-lang-toggle').forEach((btn) => {
      const textSpan = btn.querySelector('.lang-current-label');
      if (textSpan) {
        textSpan.textContent = currentLang === 'en' ? 'मराठी' : 'English';
      }
      btn.setAttribute('title', currentLang === 'en' ? 'मराठी मध्ये बदला' : 'Switch to English');
    });
  };

  const formatStatus = (status) => {
    const map = {
      present: t('statusPresent'),
      half_day: t('statusHalfDay'),
      overtime: t('statusOvertime'),
      absent: t('statusAbsent'),
      pending: t('statusPending'),
      approved: t('statusApproved'),
      rejected: t('statusRejected'),
      paid: t('statusPaid'),
      partial: t('statusPartial'),
      unpaid: t('statusUnpaid'),
      growing: t('cropStatusGrowing'),
      harvesting: t('cropStatusHarvesting'),
      harvested: t('cropStatusHarvested'),
      lost: t('cropStatusLost'),
      active: t('statusActive'),
      inactive: t('statusInactive'),
      settled: t('statusSettled'),
    };
    return map[status] || status;
  };

  const formatCategory = (category) => {
    const map = {
      seeds: t('catSeeds'),
      fertilizers: t('catFertilizers'),
      pesticides: t('catPesticides'),
      irrigation: t('catIrrigation'),
      fuel: t('catFuel'),
      machinery: t('catMachinery'),
      transport: t('catTransport'),
      other: t('catOther'),
      worker_wages: t('chartWorkerWagesLabel'),
    };
    return map[category] || category;
  };

  const formatPaymentMode = (mode) => {
    const map = {
      cash: t('modeCash'),
      upi: t('modeUpi'),
      bank_transfer: t('modeBankTransfer'),
      cheque: t('modeCheque'),
    };
    return map[mode] || mode;
  };

  const formatSeason = (season) => {
    const map = {
      kharif: t('seasonKharif'),
      rabi: t('seasonRabi'),
      zaid: t('seasonZaid'),
      perennial: t('seasonPerennial'),
    };
    return map[season] || season;
  };

  const formatCurrency = (amount) => {
    const num = Number(amount) || 0;
    return `₹${num.toLocaleString('en-IN')}`;
  };

  const formatDate = (dateInput) => {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    return d.toLocaleDateString(currentLang === 'mr' ? 'mr-IN' : 'en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const getFarmerTabTitles = () => {
    return {
      overview: {
        title: t('chartFinancialTrajectory'),
        sub: currentLang === 'mr' ? 'सर्वसमावेशक नफा-तोटा, पीक महसूल, खर्च आणि थेट विश्लेषण' : 'Comprehensive KPIs, Revenue, Expenses & Real-time Analytics'
      },
      crops: {
        title: t('cropsHeader'),
        sub: t('cropsSub')
      },
      workers: {
        title: t('workersHeader'),
        sub: t('workersSub')
      },
      'archived-workers': {
        title: t('archivedWorkersHeader'),
        sub: t('archivedWorkersSub')
      },
      attendance: {
        title: t('attHeader'),
        sub: t('attSub')
      },
      payments: {
        title: t('payHeader'),
        sub: t('paySub')
      },
      expenses: {
        title: t('expHeader'),
        sub: t('expSub')
      },
      sales: {
        title: t('salesHeader'),
        sub: t('salesSub')
      },
      transactions: {
        title: t('ledgerHeader'),
        sub: t('ledgerSub')
      },
      reports: {
        title: t('reportsHeader'),
        sub: t('reportsSub')
      },
      corrections: {
        title: t('farmerCorrectionsHeader'),
        sub: t('farmerCorrectionsSub')
      },
    };
  };

  const init = () => {
    document.documentElement.lang = currentLang;
    applyTranslationsToDOM();
    updateToggleButtons();

    // Bind all language toggle buttons
    document.querySelectorAll('.btn-lang-toggle').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        toggleLanguage();
      });
    });
  };

  return {
    init,
    t,
    getLanguage,
    setLanguage,
    toggleLanguage,
    applyTranslationsToDOM,
    formatStatus,
    formatCategory,
    formatPaymentMode,
    formatSeason,
    formatCurrency,
    formatDate,
    getFarmerTabTitles,
    getTranslations: (lang) => (lang ? translations[lang] : translations),
  };
})();

// Auto-run translation on DOMContentLoaded if not already initialized
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', I18n.init);
} else {
  I18n.init();
}
