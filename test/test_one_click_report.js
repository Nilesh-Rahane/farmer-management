/**
 * Comprehensive Test Suite for One-Click Farm Report Feature
 * 
 * Verifies:
 * 1. Date filters: Daily, Monthly, Yearly, Custom range, and Season.
 * 2. Real MongoDB record calculation: Total Crop Sales, Total Farm Expenses, Total Worker Wages, Net Profit / Loss.
 * 3. Crop-wise performance breakdown: Revenue, Expenses, Net Profit/Loss, Margin, and Status.
 * 4. Strict farmer-wise data privacy and multi-tenant isolation.
 * 5. Excel and CSV export endpoints (BOM, headers, complete financial & crop performance tables).
 * 6. English and Marathi i18n coverage.
 * 7. Security: Worker cannot access Farmer reports (RBAC).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

function request(path, method = 'GET', data = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(
      {
        hostname: 'localhost',
        port: 5000,
        path: encodeURI(path),
        method,
        headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              data: JSON.parse(body),
              rawBody: body,
            });
          } catch (e) {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              rawBody: body,
            });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 TESTING ONE-CLICK FARM REPORT FEATURE');
  console.log('======================================================\n');

  let passedTests = 0;
  let totalTests = 0;

  function recordPass(testName) {
    totalTests++;
    passedTests++;
    console.log(`✓ Test ${totalTests}: ${testName}`);
  }

  // 1. Seed database with fresh baseline
  console.log('Step 1: Seeding database...');
  const seedRes = await request('/api/seed', 'POST');
  assert(seedRes.status === 200, 'Database seed failed');
  recordPass('Database seeded with standard demo records');

  // 2. Authenticate as Farmer A
  console.log('\nStep 2: Authenticating as Farmer A...');
  const farmerLogin = await request('/api/auth/login', 'POST', {
    email: 'farmer@farmledger.com',
    password: 'password123',
  });
  assert(farmerLogin.status === 200 && farmerLogin.data.token, 'Farmer login failed');
  const farmerToken = farmerLogin.data.token;
  const farmerId = farmerLogin.data.user.id;
  recordPass('Farmer A authenticated with JWT token');

  // 3. Worker RBAC Protection Check
  console.log('\nStep 3: Verifying RBAC protection (Workers cannot access Farmer reports)...');
  const workerLogin = await request('/api/auth/login', 'POST', {
    email: 'ramesh@farmledger.com',
    password: 'password123',
  });
  assert(workerLogin.status === 200 && workerLogin.data.token, 'Worker login failed');
  const workerToken = workerLogin.data.token;

  const forbiddenRes = await request('/api/farmer/reports', 'GET', null, workerToken);
  assert(forbiddenRes.status === 403, `Expected 403 for worker access, got ${forbiddenRes.status}`);
  recordPass('Security verified: Worker is forbidden (403) from accessing farmer reports');

  // 4. Default Report (Current Season)
  console.log('\nStep 4: Fetching One-Click Report for Current Season...');
  const seasonRes = await request('/api/farmer/reports?period=season', 'GET', null, farmerToken);
  assert(seasonRes.status === 200, 'Failed to fetch season report');
  assert(seasonRes.data.success === true, 'Report response success !== true');
  assert(seasonRes.data.metrics, 'Metrics object missing from report');
  assert(typeof seasonRes.data.metrics.totalSalesRevenue === 'number', 'totalSalesRevenue must be number');
  assert(typeof seasonRes.data.metrics.totalCropExpenses === 'number', 'totalCropExpenses must be number');
  assert(typeof seasonRes.data.metrics.totalWagesIncurred === 'number', 'totalWagesIncurred must be number');
  assert(typeof seasonRes.data.metrics.netProfit === 'number', 'netProfit must be number');
  assert(Array.isArray(seasonRes.data.cropPerformance), 'cropPerformance must be an array');
  recordPass('Default Season Report retrieved with metrics and cropPerformance array');

  // 5. Test Date Filter: Daily (Today)
  console.log('\nStep 5: Testing Date Filter: Daily (Today)...');
  // First record a new sale for today to ensure today has guaranteed records
  const todaySale = await request('/api/farmer/sales', 'POST', {
    cropName: 'Organic Wheat',
    quantity: 15,
    unit: 'quintal',
    unitPrice: 2400,
    saleDate: new Date().toISOString(),
    buyerName: 'Pune APMC Market',
  }, farmerToken);
  assert(todaySale.status === 201, 'Failed to create today sale');

  // Also record a crop expense for today
  const todayExpense = await request('/api/farmer/expenses', 'POST', {
    cropName: 'Organic Wheat',
    category: 'fertilizers',
    amount: 3200,
    date: new Date().toISOString(),
    vendor: 'Kisan Krishi Kendra',
  }, farmerToken);
  assert(todayExpense.status === 201, 'Failed to create today expense');

  const dailyRes = await request('/api/farmer/reports?period=daily', 'GET', null, farmerToken);
  assert(dailyRes.status === 200, 'Daily report request failed');
  assert(dailyRes.data.period === 'daily', `Expected period 'daily', got ${dailyRes.data.period}`);
  assert(dailyRes.data.metrics.totalSalesRevenue >= 36000, `Expected daily sales >= 36000, got ${dailyRes.data.metrics.totalSalesRevenue}`);
  assert(dailyRes.data.metrics.totalCropExpenses >= 3200, `Expected daily expenses >= 3200, got ${dailyRes.data.metrics.totalCropExpenses}`);
  recordPass('Daily (Today) date filter successfully calculated today records');

  // 6. Test Date Filter: Monthly (This Month)
  console.log('\nStep 6: Testing Date Filter: Monthly (This Month)...');
  const monthlyRes = await request('/api/farmer/reports?period=monthly', 'GET', null, farmerToken);
  assert(monthlyRes.status === 200, 'Monthly report request failed');
  assert(monthlyRes.data.period === 'monthly', `Expected period 'monthly', got ${monthlyRes.data.period}`);
  assert(monthlyRes.data.metrics.totalSalesRevenue >= 36000, 'Monthly sales must include today sale');
  assert(monthlyRes.data.metrics.totalCropExpenses >= 3200, 'Monthly expenses must include today expense');
  recordPass('Monthly (This Month) date filter successfully calculated monthly records');

  // 7. Test Date Filter: Yearly (This Year)
  console.log('\nStep 7: Testing Date Filter: Yearly (This Year)...');
  const yearlyRes = await request('/api/farmer/reports?period=yearly', 'GET', null, farmerToken);
  assert(yearlyRes.status === 200, 'Yearly report request failed');
  assert(yearlyRes.data.period === 'yearly', `Expected period 'yearly', got ${yearlyRes.data.period}`);
  assert(yearlyRes.data.metrics.totalSalesRevenue >= monthlyRes.data.metrics.totalSalesRevenue, 'Yearly revenue must be >= monthly revenue');
  recordPass('Yearly (This Year) date filter successfully calculated calendar year records');

  // 8. Test Date Filter: Custom Range (startDate and endDate)
  console.log('\nStep 8: Testing Date Filter: Custom Range...');
  const startStr = '2026-01-01';
  const endStr = '2026-12-31';
  const customRes = await request(`/api/farmer/reports?startDate=${startStr}&endDate=${endStr}`, 'GET', null, farmerToken);
  assert(customRes.status === 200, 'Custom range report request failed');
  assert(customRes.data.period === 'custom', `Expected period 'custom', got ${customRes.data.period}`);
  assert(customRes.data.dateRange, 'Custom dateRange missing');
  recordPass('Custom date filter (startDate & endDate) successfully scoped records');

  // 9. Mathematical Accuracy of MongoDB Records
  console.log('\nStep 9: Verifying mathematical accuracy of MongoDB record totals...');
  const m = customRes.data.metrics;
  const calculatedCost = m.totalCropExpenses + m.totalWagesIncurred;
  assert(m.totalCost === calculatedCost, `totalCost (${m.totalCost}) must equal totalCropExpenses + totalWagesIncurred (${calculatedCost})`);

  const calculatedNet = m.totalSalesRevenue - calculatedCost;
  assert(m.netProfit === calculatedNet, `netProfit (${m.netProfit}) must equal sales - cost (${calculatedNet})`);

  if (m.totalSalesRevenue > 0) {
    const expectedMargin = Number(((calculatedNet / m.totalSalesRevenue) * 100).toFixed(1));
    assert(Math.abs(Number(m.profitMargin) - expectedMargin) < 0.1, `profitMargin (${m.profitMargin}) must match ${expectedMargin}%`);
  }
  recordPass('Mathematical formulas verified: Sales, Expenses, Wages, Total Cost, Net Profit/Loss, Margin %');

  // 10. Crop-Wise Performance Breakdown
  console.log('\nStep 10: Verifying Crop-Wise Performance breakdown...');
  const crops = customRes.data.cropPerformance;
  assert(Array.isArray(crops) && crops.length > 0, 'cropPerformance must have at least one active crop');
  
  const wheatCrop = crops.find((c) => c.cropName.toLowerCase().includes('wheat'));
  assert(wheatCrop, 'Expected Organic Wheat in cropPerformance');
  assert(wheatCrop.salesRevenue >= 36000, `Wheat salesRevenue must be >= 36000, got ${wheatCrop.salesRevenue}`);
  assert(wheatCrop.cropExpenses >= 3200, `Wheat cropExpenses must be >= 3200, got ${wheatCrop.cropExpenses}`);
  assert(wheatCrop.netProfit === wheatCrop.salesRevenue - wheatCrop.cropExpenses, 'Crop net profit must equal crop sales - crop expenses');
  assert(['profitable', 'loss', 'breakeven'].includes(wheatCrop.status), 'Crop status must be profitable, loss, or breakeven');
  recordPass('Crop-Wise Performance breakdown calculated per-crop revenue, expenses, net profit and status');

  // 11. Strict Farmer-Wise Data Privacy & Isolation
  console.log('\nStep 11: Testing Strict Farmer-Wise Data Privacy & Isolation...');
  // Create a second farmer (Farmer B)
  const farmerBEmail = `farmer_b_${Date.now()}@test.com`;
  const regB = await request('/api/auth/register', 'POST', {
    name: 'Farmer B Pawar',
    email: farmerBEmail,
    password: 'password123',
    role: 'farmer',
    farmName: 'Pawar Agro Farms',
    farmLocation: 'Nashik',
  });
  assert(regB.status === 201 && regB.data.token, 'Failed to register Farmer B');
  const farmerBToken = regB.data.token;

  // Farmer B records a distinctive sale of Sugarcane ₹85,000
  const bSale = await request('/api/farmer/sales', 'POST', {
    cropName: 'Farmer B Sugarcane Exclusive',
    quantity: 30,
    unit: 'ton',
    unitPrice: 3000,
    buyerName: 'Cooperative Sugar Factory',
  }, farmerBToken);
  assert(bSale.status === 201, 'Failed to create Farmer B sale');

  // Verify Farmer A's report does NOT include Farmer B's Sugarcane sale
  const aReport = await request('/api/farmer/reports?period=all', 'GET', null, farmerToken);
  const aSugarcane = (aReport.data.cropPerformance || []).find((c) => c.cropName === 'Farmer B Sugarcane Exclusive');
  assert(!aSugarcane, 'Data leak! Farmer A report contained Farmer B exclusive crop sale');

  // Verify Farmer B's report ONLY has Farmer B's data
  const bReport = await request('/api/farmer/reports?period=all', 'GET', null, farmerBToken);
  assert(bReport.data.farmer.farmName === 'Pawar Agro Farms', 'Farmer B report must identify Farmer B farm');
  const bSugarcane = (bReport.data.cropPerformance || []).find((c) => c.cropName === 'Farmer B Sugarcane Exclusive');
  assert(bSugarcane, 'Farmer B report must contain Farmer B exclusive crop sale');
  const bHasWheat = (bReport.data.cropPerformance || []).find((c) => c.cropName === 'Organic Wheat');
  assert(!bHasWheat, 'Data leak! Farmer B report contained Farmer A Organic Wheat');
  recordPass('Strict Farmer Isolation verified: Zero cross-tenant data exposure between farmers');

  // 12. Excel Export Verification (BOM, Headers, Tables, Logs)
  console.log('\nStep 12: Testing Excel / CSV Export options...');
  const excelRes = await request('/api/farmer/reports?format=excel&period=season', 'GET', null, farmerToken);
  assert(excelRes.status === 200, 'Excel export request failed');
  assert(excelRes.headers['content-type'] && excelRes.headers['content-type'].includes('text/csv'), 'Content-type must be text/csv');
  assert(excelRes.headers['content-disposition'] && excelRes.headers['content-disposition'].includes('attachment'), 'Content-disposition must be attachment');
  assert(excelRes.rawBody.charCodeAt(0) === 0xFEFF, 'CSV export must start with UTF-8 BOM for Microsoft Excel compatibility');
  assert(excelRes.rawBody.includes('EXECUTIVE FINANCIAL SUMMARY'), 'CSV must contain EXECUTIVE FINANCIAL SUMMARY section');
  assert(excelRes.rawBody.includes('CROP-WISE PERFORMANCE BREAKDOWN'), 'CSV must contain CROP-WISE PERFORMANCE BREAKDOWN section');
  assert(excelRes.rawBody.includes('DETAILED CROP SALES LOG'), 'CSV must contain DETAILED CROP SALES LOG section');
  assert(excelRes.rawBody.includes('DETAILED FARM EXPENSES LOG'), 'CSV must contain DETAILED FARM EXPENSES LOG section');
  recordPass('Excel Export verified: Valid UTF-8 BOM, headers, summary cards, crop performance, and transaction logs');

  // 13. Direct Export Endpoint (/api/farmer/reports/export)
  console.log('\nStep 13: Testing Direct Export endpoint (/api/farmer/reports/export)...');
  const directExportRes = await request('/api/farmer/reports/export?period=monthly', 'GET', null, farmerToken);
  assert(directExportRes.status === 200, 'Direct export endpoint request failed');
  assert(directExportRes.headers['content-disposition'].includes('farm_report_monthly'), 'Filename must indicate period in direct export');
  recordPass('Direct export endpoint (/api/farmer/reports/export) verified');

  // 14. Frontend DOM Verification (Buttons, Inputs, Charts Canvas)
  console.log('\nStep 14: Verifying Frontend DOM components in public/index.html...');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert(indexHtml.includes('id="btn-one-click-report"'), 'index.html missing btn-one-click-report');
  assert(indexHtml.includes('id="btn-export-pdf"'), 'index.html missing btn-export-pdf');
  assert(indexHtml.includes('id="btn-export-excel"'), 'index.html missing btn-export-excel');
  assert(indexHtml.includes('id="chart-report-financial"'), 'index.html missing chart-report-financial canvas');
  assert(indexHtml.includes('id="chart-report-crops"'), 'index.html missing chart-report-crops canvas');
  assert(indexHtml.includes('id="chart-report-expenses"'), 'index.html missing chart-report-expenses canvas');
  assert(indexHtml.includes('id="report-crops-tbody"'), 'index.html missing report-crops-tbody');
  assert(indexHtml.includes('data-period="daily"'), 'index.html missing daily period pill');
  assert(indexHtml.includes('data-period="monthly"'), 'index.html missing monthly period pill');
  assert(indexHtml.includes('data-period="yearly"'), 'index.html missing yearly period pill');
  assert(indexHtml.includes('data-period="custom"'), 'index.html missing custom period pill');
  recordPass('Frontend DOM verified: Filter pills, action buttons, Chart.js canvases, and data tables');

  // 15. English & Marathi i18n Verification
  console.log('\nStep 15: Verifying English & Marathi i18n support in public/js/i18n.js...');
  const i18nJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'i18n.js'), 'utf8');
  const requiredKeys = [
    'reportsHeader',
    'reportsSub',
    'btnOneClickReport',
    'btnExportPdf',
    'btnExportExcel',
    'periodDaily',
    'periodMonthly',
    'periodYearly',
    'periodCustom',
    'reportCropSales',
    'reportFarmExpenses',
    'reportWorkerWages',
    'reportNetProfitLoss',
    'reportCropPerformance',
    'thCropName',
    'thHarvestSold',
    'thSalesRevenue',
    'thAllocatedExpenses',
    'thNetProfitLoss',
    'statusProfitable',
    'statusLoss',
  ];

  for (const k of requiredKeys) {
    assert(i18nJs.includes(`${k}:`), `i18n.js missing key: ${k}`);
  }
  // Check Marathi translations present
  assert(i18nJs.includes('एक-क्लिक शेती आर्थिक आणि उत्पादन अहवाल'), 'Marathi translation for reportsHeader missing');
  assert(i18nJs.includes('एक-क्लिक शेतकरी अहवाल'), 'Marathi translation for btnOneClickReport missing');
  assert(i18nJs.includes('निव्वळ नफा / तोटा'), 'Marathi translation for reportNetProfitLoss missing');
  assert(i18nJs.includes('दैनिक (आज)'), 'Marathi translation for periodDaily missing');
  assert(i18nJs.includes('मासिक (हा महिना)'), 'Marathi translation for periodMonthly missing');
  assert(i18nJs.includes('वार्षिक (हे वर्ष)'), 'Marathi translation for periodYearly missing');
  recordPass('Bilingual i18n verified: All report keys translated in English & Marathi');

  console.log('\n======================================================');
  console.log(`🎉 ALL ${passedTests}/${totalTests} TESTS PASSED SUCCESSFULLY!`);
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST SUITE FAILED:', err);
  process.exit(1);
});
