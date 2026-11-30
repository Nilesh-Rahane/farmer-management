/**
 * Farm Ledger - Farmer Dashboard 5 Summary Cards & 2 Charts Financial E2E Verification Suite
 * Verifies real MongoDB calculations, farmer data isolation, 4 date filters,
 * grouped bar chart (green Income + red Expense), 8 sorted category bars, EN/MR i18n, and desktop/mobile layout.
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');
const CropSale = require('../models/CropSale');
const CropExpense = require('../models/CropExpense');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const WorkerConnection = require('../models/WorkerConnection');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9229;
const SCRATCH_DIR = 'C:\\Users\\Sai\\.gemini\\antigravity\\brain\\1db71abb-01d5-43b5-bc37-102b4d7755ad\\scratch';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function assert(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`[PASS] ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.error(`[FAIL] ${name}${detail ? ` (${detail})` : ''}`);
  }
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.callbacks = new Map();
    this.exceptions = [];
  }
  async connect() {
    this.ws = new globalThis.WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.callbacks.has(msg.id)) {
        const { resolve, reject } = this.callbacks.get(msg.id);
        this.callbacks.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params.exceptionDetails);
      }
    };
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.callbacks.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  close() {
    if (this.ws) this.ws.close();
  }
}

async function main() {
  await connectDB();

  const ts = Date.now();
  const farmerAEmail = `fin_farmer_a_${ts}@farmledger.com`;
  const farmerBEmail = `fin_farmer_b_${ts}@farmledger.com`;
  const workerEmail = `fin_worker_${ts}@farmledger.com`;
  const password = 'TestUser@2026!';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-fin-ui-'));
  let chromeProc = null;
  let cdp = null;
  let createdIds = { farmerAId: null, farmerBId: null, workerId: null };

  try {
    await User.deleteMany({ email: { $in: [farmerAEmail, farmerBEmail, workerEmail] } });

    const [farmerA, farmerB, worker] = await User.create([
      {
        name: 'Ganesh Kulkarni',
        email: farmerAEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'Kulkarni Agro Farm',
        status: 'active',
      },
      {
        name: 'Isolated Farmer B',
        email: farmerBEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'Empty Farm B',
        status: 'active',
      },
      {
        name: 'Suresh Helper',
        email: workerEmail,
        password,
        role: 'worker',
        roles: ['worker'],
        farmerId: null,
        dailyWageRate: 500,
        status: 'active',
      },
    ]);
    createdIds = { farmerAId: farmerA._id, farmerBId: farmerB._id, workerId: worker._id };

    await WorkerConnection.create({
      farmer: farmerA._id,
      worker: worker._id,
      status: 'approved',
      dailyWageRate: 500,
      initiatedBy: 'farmer',
      isArchived: false,
    });

    const now = new Date();
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const todayDate = new Date(`${now.toISOString().slice(0, 10)}T10:00:00.000Z`);
    const nov5Date = new Date(Date.UTC(y, m, 5, 10, 0, 0));
    const oct15Date = new Date(Date.UTC(y, m - 1, 15, 10, 0, 0));
    const aug12Date = new Date(Date.UTC(y, m - 3, 12, 10, 0, 0));

    // Seed exact CropSales (Total = 2,40,000; Today = 40,000; ThisMonth = 1,00,000; LastMonth = 90,000; Aug = 50,000)
    await CropSale.create([
      { farmer: farmerA._id, cropName: 'Soybean', quantity: 10, unit: 'quintal', unitPrice: 5000, totalRevenue: 50000, amountReceived: 50000, paymentStatus: 'received', saleDate: aug12Date },
      { farmer: farmerA._id, cropName: 'Onion', quantity: 30, unit: 'quintal', unitPrice: 3000, totalRevenue: 90000, amountReceived: 90000, paymentStatus: 'received', saleDate: oct15Date },
      { farmer: farmerA._id, cropName: 'Tomato', quantity: 30, unit: 'quintal', unitPrice: 2000, totalRevenue: 60000, amountReceived: 60000, paymentStatus: 'received', saleDate: nov5Date },
      { farmer: farmerA._id, cropName: 'Tomato', quantity: 20, unit: 'quintal', unitPrice: 2000, totalRevenue: 40000, amountReceived: 40000, paymentStatus: 'received', saleDate: todayDate },
    ]);

    // Seed exact CropExpenses across all categories (Total = 81,030; Today = 5,030; ThisMonth = 26,030; LastMonth = 37,000; Aug = 18,000)
    await CropExpense.create([
      { farmer: farmerA._id, cropName: 'Soybean', category: 'seeds', amount: 18000, date: aug12Date, description: 'Seeds' },
      { farmer: farmerA._id, cropName: 'Onion', category: 'fertilizers', amount: 25000, date: oct15Date, description: 'NPK Fertilizer' },
      { farmer: farmerA._id, cropName: 'Onion', category: 'pesticides', amount: 12000, date: oct15Date, description: 'Spray' },
      { farmer: farmerA._id, cropName: 'Tomato', category: 'fuel', amount: 5000, date: nov5Date, description: 'Diesel' },
      { farmer: farmerA._id, cropName: 'Tomato', category: 'irrigation', amount: 7000, date: nov5Date, description: 'Drip pipe' },
      { farmer: farmerA._id, cropName: 'Tomato', category: 'machinery', amount: 9000, date: nov5Date, description: 'Tractor plow' },
      { farmer: farmerA._id, cropName: 'Tomato', category: 'other', amount: 3000, date: todayDate, description: 'Crates' },
      { farmer: farmerA._id, cropName: 'Tomato', category: 'transport', amount: 2030, date: todayDate, description: 'Tempo freight' },
    ]);

    // Seed exact Attendance Wages (Total Wages Incurred = 20,000; Today = 6,000; Nov 5 = 14,000)
    await Attendance.create([
      { farmer: farmerA._id, worker: worker._id, date: nov5Date, status: 'present', wageRate: 14000, dailyWage: 14000 },
      { farmer: farmerA._id, worker: worker._id, date: todayDate, status: 'present', wageRate: 6000, dailyWage: 6000 },
    ]);

    // Seed Wage Payment (Total Paid = 15,000 -> Pending Dues = 5,000)
    await Payment.create([
      { farmer: farmerA._id, worker: worker._id, amount: 15000, date: todayDate, paymentMode: 'upi' },
    ]);

    // Verify backend API metrics & isolation first
    const loginA = await (await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerAEmail, password }),
    })).json();
    const loginB = await (await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerBEmail, password }),
    })).json();

    const tokenA = loginA.token;
    const tokenB = loginB.token;

    const sumYear = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary?range=this_year`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json();
    const sumToday = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary?range=today`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json();
    const sumThisMonth = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary?range=this_month`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json();
    const sumLastMonth = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary?range=last_month`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json();
    const sumFarmerB = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary?range=this_year`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    })).json();

    assert(
      'API summary matches exact DB totals (Rev=240k, Exp=81030, Paid=15k, Net=138970, Due=5k)',
      sumYear.summary.totalRevenue === 240000 &&
        sumYear.summary.totalCropExpenses === 81030 &&
        sumYear.summary.totalWagesPaid === 15000 &&
        sumYear.summary.netProfitLoss === 138970 &&
        sumYear.summary.pendingWorkerDues === 5000 &&
        sumYear.summary.activeWorkersCount === 1
    );

    assert(
      'API chart date ranges compute exact period totals (Today/ThisMonth/LastMonth/ThisYear)',
      sumToday.charts.chartMeta.totalIncome === 40000 &&
        sumToday.charts.chartMeta.totalExpense === 11030 && // 3000 + 2030 + 6000 wages
        sumThisMonth.charts.chartMeta.totalIncome === 100000 &&
        sumThisMonth.charts.chartMeta.totalExpense === 46030 && // 26030 + 20000 wages
        sumLastMonth.charts.chartMeta.totalIncome === 90000 &&
        sumLastMonth.charts.chartMeta.totalExpense === 37000 &&
        sumYear.charts.chartMeta.totalIncome === 240000 &&
        sumYear.charts.chartMeta.totalExpense === 101030 &&
        sumYear.charts.chartMeta.incomeDelta === 10000
    );

    assert(
      'Farmer B isolated from Farmer A financial metrics and chart trends',
      sumFarmerB.summary.totalRevenue === 0 &&
        sumFarmerB.summary.totalCropExpenses === 0 &&
        sumFarmerB.summary.netProfitLoss === 0 &&
        sumFarmerB.charts.chartMeta.totalIncome === 0
    );

    // Launch Headless Chrome CDP
    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        `--remote-debugging-port=${DEBUG_PORT}`,
        `--user-data-dir=${path.join(tmpDir, 'prof')}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--window-size=1440,900',
        `${BASE_URL}/#/login`,
      ],
      { stdio: 'ignore' }
    );

    let wsUrl = null;
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      try {
        const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
        const page = targets.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch (e) {}
    }
    if (!wsUrl) throw new Error('Chrome CDP unavailable');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(1000);

    // Ensure Marathi default language is active & clear storage before logging in as Farmer A
    await cdp.eval(`localStorage.clear(); localStorage.setItem('farm_ledger_lang', 'mr');`);
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 30; i++) {
      await sleep(250);
      const formReady = await cdp.eval(`document.readyState === 'complete' && Boolean(document.getElementById('form-login')) && Boolean(document.getElementById('login-email'))`);
      if (formReady) break;
    }

    await cdp.eval(`
      (function() {
        document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(password)};
        const btn = document.querySelector('#form-login button[type="submit"]');
        if (btn) btn.click();
        else document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })();
    `);

    let uiReady = false;
    for (let i = 0; i < 65; i++) {
      await sleep(350);
      uiReady = await cdp.eval(`
        (function() {
          const rev = document.getElementById('kpi-revenue')?.textContent?.trim();
          const catRows = document.querySelectorAll('#expense-category-breakdown .expense-cat-row').length;
          return rev === '₹2,40,000' && catRows === 8;
        })();
      `);
      if (uiReady) break;
    }

    const mrState = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const cards = [...document.querySelectorAll('.stat-grid-overview .stat-card')].map(c => ({
          label: c.querySelector('.stat-label')?.textContent?.trim(),
          value: c.querySelector('.stat-value')?.textContent?.trim(),
          color: getComputedStyle(c.querySelector('.stat-value')).color,
          bg: getComputedStyle(c).backgroundImage,
        }));
        const chart = Chart.getChart('chart-monthly-trends');
        const cats = [...document.querySelectorAll('#expense-category-breakdown .expense-cat-row')].map(r => ({
          key: r.dataset.category,
          name: r.querySelector('.expense-cat-name')?.textContent?.trim(),
          amount: r.querySelector('.expense-cat-amount')?.textContent?.trim(),
          pct: r.querySelector('.expense-cat-pct')?.textContent?.trim(),
          barWidth: r.querySelector('.expense-cat-fill')?.style?.width,
        }));
        const insight = document.getElementById('monthly-chart-insight-text')?.textContent?.trim();
        return {
          cards,
          chartDatasetCount: chart?.data?.datasets?.length || 0,
          chartTypes: (chart?.data?.datasets || []).map(d => d.type || chart.config.type),
          chartLabels: chart?.data?.labels || [],
          cats,
          insight,
        };
      })();
    `);

    assert(
      'UI Marathi: 5 cards show exact ₹ amounts with semantic titles',
      mrState.cards.length === 5 &&
        mrState.cards[0].label === 'पीक विक्री महसूल' && mrState.cards[0].value === '₹2,40,000' &&
        mrState.cards[1].label === 'शेती निविष्ठा खर्च' && mrState.cards[1].value === '₹81,030' &&
        mrState.cards[2].label === 'दिलेली कामगार मजुरी' && mrState.cards[2].value === '₹15,000' &&
        mrState.cards[3].label === 'निव्वळ शेती नफा / तोटा' && mrState.cards[3].value === '₹1,38,970' &&
        mrState.cards[4].label === 'बाकी मजुरी देणे' && mrState.cards[4].value === '₹5,000',
      JSON.stringify(mrState.cards.map((c) => `${c.label}: ${c.value}`))
    );

    assert(
      'Monthly Chart renders simple grouped 2-bar chart (no line) with Marathi labels & delta insight',
      mrState.chartDatasetCount === 2 &&
        mrState.chartTypes.every((t) => t === 'bar') &&
        mrState.chartLabels.includes('जून') &&
        mrState.chartLabels.includes('नोव्हेंबर') &&
        mrState.insight.includes('₹10,000') &&
        mrState.insight.includes('वाढले'),
      `labels=${mrState.chartLabels.join(',')} | insight=${mrState.insight}`
    );

    assert(
      'Category breakdown displays all 8 Marathi categories sorted high->low with exact ₹ and %',
      mrState.cats.length === 8 &&
        mrState.cats[0].name === 'खते' && mrState.cats[0].amount === '₹25,000' && mrState.cats[0].pct === '(25%)' &&
        mrState.cats[1].name === 'मजुरी' && mrState.cats[1].amount === '₹20,000' &&
        mrState.cats[2].name === 'बियाणे' && mrState.cats[2].amount === '₹18,000' &&
        mrState.cats[3].name === 'औषधे' && mrState.cats[3].amount === '₹12,000' &&
        mrState.cats[4].name === 'यंत्रसामग्री' && mrState.cats[4].amount === '₹9,000' &&
        mrState.cats[5].name === 'सिंचन' && mrState.cats[5].amount === '₹7,000' &&
        mrState.cats[6].name === 'इतर खर्च' && mrState.cats[6].amount === '₹5,030' &&
        mrState.cats[7].name === 'इंधन' && mrState.cats[7].amount === '₹5,000',
      JSON.stringify(mrState.cats.map((c) => `${c.name}:${c.amount}${c.pct}`))
    );

    // Capture Desktop screenshot before switching tabs/filters
    await cdp.eval(`window.scrollTo(0, 0);`);
    await sleep(300);
    const deskShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'financial_desktop.png'), Buffer.from(deskShot.data, 'base64'));

    // Click 'आज' (today) filter button and verify chart updates to Today bar & insight updates
    await cdp.eval(`document.querySelector('.chart-range-btn[data-range="today"]').click();`);
    let todayChart = null;
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      todayChart = await cdp.eval(`
        (function() {
          const ch = Chart.getChart('chart-monthly-trends');
          if (!ch) return null;
          return {
            labels: ch.data.labels,
            inc: ch.data.datasets[0].data,
            exp: ch.data.datasets[1].data,
            insight: document.getElementById('monthly-chart-insight-text')?.textContent?.trim(),
          };
        })();
      `);
      if (todayChart && todayChart.labels.length === 1 && todayChart.inc[0] === 40000) break;
    }
    assert(
      'Filter button "आज" updates chart to exact Today DB totals (Income 40k, Expense 11030)',
      todayChart && todayChart.labels[0] === 'आज' && todayChart.inc[0] === 40000 && todayChart.exp[0] === 11030,
      JSON.stringify(todayChart)
    );

    // Click 'हे वर्ष' back and wait until the 6-month trend loads before toggling English
    await cdp.eval(`document.querySelector('.chart-range-btn[data-range="this_year"]').click();`);
    for (let i = 0; i < 30; i++) {
      await sleep(250);
      const len = await cdp.eval(`Chart.getChart('chart-monthly-trends')?.data?.labels?.length || 0`);
      if (len >= 6) break;
    }
    await cdp.eval(`I18n.setLanguage('en');`);
    let enState = null;
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      enState = await cdp.eval(`
        (function() {
          const ch = Chart.getChart('chart-monthly-trends');
          return {
            revTitle: document.querySelector('.card-revenue .stat-label')?.textContent?.trim(),
            chartTitle: document.querySelector('.chart-card-monthly h3')?.textContent?.trim(),
            catTitle: document.querySelector('.chart-card-categories h3')?.textContent?.trim(),
            firstCat: document.querySelector('#expense-category-breakdown .expense-cat-name')?.textContent?.trim(),
            labels: ch?.data?.labels || [],
          };
        })();
      `);
      if (enState && enState.labels.includes('Nov') && enState.firstCat === 'Fertilizers') break;
    }
    assert(
      'Switching to English translates cards, monthly bar labels, and horizontal category breakdown',
      enState &&
        enState.revTitle === 'Crop Sales Revenue' &&
        enState.chartTitle === 'Monthly Income & Expense' &&
        enState.catTitle === 'Where Was Money Spent?' &&
        enState.firstCat === 'Fertilizers' &&
        enState.labels.includes('Nov'),
      JSON.stringify(enState)
    );

    // Switch back to Marathi & check Mobile 390x844 responsive layout without horizontal overflow
    await cdp.eval(`I18n.setLanguage('mr');`);
    await sleep(400);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(400);

    const mobileLayout = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const statGrid = document.querySelector('.stat-grid-overview');
        const chartsGrid = document.querySelector('.charts-grid');
        const firstCard = document.querySelector('.stat-grid-overview .stat-card');
        const chartCard = document.querySelector('.chart-card-monthly');
        const catCard = document.querySelector('.chart-card-categories');
        return {
          statCols: getComputedStyle(statGrid).gridTemplateColumns.split(' ').length,
          chartsCols: getComputedStyle(chartsGrid).gridTemplateColumns.split(' ').length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          cardW: Math.round(firstCard.getBoundingClientRect().width),
          chartW: Math.round(chartCard.getBoundingClientRect().width),
          catW: Math.round(catCard.getBoundingClientRect().width),
        };
      })();
    `);
    assert(
      'Mobile (390px) stacks summary cards & charts cleanly with zero horizontal overflow',
      mobileLayout.statCols === 1 &&
        mobileLayout.chartsCols === 1 &&
        mobileLayout.overflowX === false &&
        mobileLayout.cardW <= 390 &&
        mobileLayout.chartW <= 390 &&
        mobileLayout.catW <= 390,
      JSON.stringify(mobileLayout)
    );

    await cdp.eval(`document.querySelector('.stat-grid').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(300);
    const mobShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'financial_mobile.png'), Buffer.from(mobShot.data, 'base64'));

    assert('Zero uncaught browser runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) try { chromeProc.kill(); } catch (e) {}
    if (createdIds.farmerAId || createdIds.farmerBId || createdIds.workerId) {
      const fIds = [createdIds.farmerAId, createdIds.farmerBId].filter(Boolean);
      await CropSale.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await CropExpense.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await Attendance.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await Payment.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await WorkerConnection.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await User.deleteMany({ email: { $in: [farmerAEmail, farmerBEmail, workerEmail] } }).catch(() => {});
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch((e) => { console.error(e); process.exit(1); });
