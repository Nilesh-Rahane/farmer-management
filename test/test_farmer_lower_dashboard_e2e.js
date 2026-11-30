/**
 * Farm Ledger - Lower Farmer Dashboard (Live Farm Activity & My Farm Overview) E2E Suite
 * Tests real DB transactions, farmOverview fields, isolation/empty states,
 * button navigation, EN/MR switching, and desktop/mobile layout.
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');
const Crop = require('../models/Crop');
const CropSale = require('../models/CropSale');
const CropExpense = require('../models/CropExpense');
const Payment = require('../models/Payment');
const WorkerConnection = require('../models/WorkerConnection');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9230;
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
  const farmerAEmail = `lower_farmer_a_${ts}@farmledger.com`;
  const farmerBEmail = `lower_farmer_b_${ts}@farmledger.com`;
  const workerEmail = `lower_worker_${ts}@farmledger.com`;
  const password = 'TestUser@2026!';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-lower-ui-'));
  let chromeProc = null;
  let cdp = null;
  let createdIds = { farmerAId: null, farmerBId: null, workerId: null };

  try {
    await User.deleteMany({ email: { $in: [farmerAEmail, farmerBEmail, workerEmail] } });

    const [farmerA, farmerB, worker] = await User.create([
      {
        name: 'Vitthal Shinde',
        email: farmerAEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'Shinde Agri Farm',
        farmSizeAcres: 3.5,
        status: 'active',
      },
      {
        name: 'Empty Farm User',
        email: farmerBEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'New Blank Farm',
        farmSizeAcres: 0,
        status: 'active',
      },
      {
        name: 'Ganesh Pawar',
        email: workerEmail,
        password,
        role: 'worker',
        roles: ['worker'],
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
    const dSale = new Date(now.getTime() - 1000 * 60 * 60 * 2);
    const dPay = new Date(now.getTime() - 1000 * 60 * 60 * 24);
    const dExp = new Date(now.getTime() - 1000 * 60 * 60 * 48);
    const futureHarvest = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7);

    await Crop.create([
      {
        farmer: farmerA._id,
        cropName: 'सोयाबीन',
        season: 'kharif',
        areaAcres: 2,
        status: 'growing',
        date: dExp,
        expectedHarvestDate: futureHarvest,
      },
      {
        farmer: farmerA._id,
        cropName: 'मका',
        season: 'rabi',
        areaAcres: 1.5,
        status: 'sown',
        date: dPay,
      },
    ]);

    await CropSale.create({
      farmer: farmerA._id,
      cropName: 'सोयाबीन',
      quantity: 5,
      unit: 'quintal',
      unitPrice: 2500,
      totalRevenue: 12500,
      amountReceived: 12500,
      buyerName: 'APMC Lasalgaon',
      paymentStatus: 'received',
      saleDate: dSale,
    });

    await Payment.create({
      farmer: farmerA._id,
      worker: worker._id,
      amount: 2000,
      date: dPay,
      paymentMode: 'cash',
    });

    await CropExpense.create({
      farmer: farmerA._id,
      cropName: 'सोयाबीन',
      category: 'fuel',
      amount: 1500,
      date: dExp,
      description: 'ट्रॅक्टर',
    });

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

    const apiA = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary`, {
      headers: { Authorization: `Bearer ${loginA.token}` },
    })).json();
    const apiB = await (await fetch(`${BASE_URL}/api/farmer/dashboard-summary`, {
      headers: { Authorization: `Bearer ${loginB.token}` },
    })).json();

    assert(
      'API returns farmOverview & structured recentActivity strictly from MongoDB',
      apiA.farmOverview?.farmSizeAcres === 3.5 &&
        apiA.farmOverview?.activeCrops?.includes('सोयाबीन') &&
        apiA.farmOverview?.activeCrops?.includes('मका') &&
        apiA.farmOverview?.totalSales === 12500 &&
        apiA.farmOverview?.upcomingTask?.cropName === 'सोयाबीन' &&
        apiA.recentActivity?.length === 3
    );

    assert(
      'Farmer B isolated from Farmer A activity & farmOverview (zero fabricated data)',
      apiB.farmOverview?.farmSizeAcres === 0 &&
        apiB.farmOverview?.activeCrops?.length === 0 &&
        apiB.farmOverview?.totalSales === 0 &&
        apiB.farmOverview?.upcomingTask === null &&
        apiB.recentActivity?.length === 0
    );

    // Chrome headless CDP tests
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
    await sleep(900);

    await cdp.eval(`localStorage.clear(); localStorage.setItem('farm_ledger_lang', 'mr');`);
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 30; i++) {
      await sleep(250);
      if (await cdp.eval(`document.readyState === 'complete' && Boolean(document.getElementById('form-login'))`)) break;
    }

    await cdp.eval(`
      (function() {
        document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(password)};
        document.querySelector('#form-login button[type="submit"]').click();
      })();
    `);

    for (let i = 0; i < 40; i++) {
      await sleep(300);
      const ready = await cdp.eval(`
        document.querySelectorAll('#recent-activity-list .activity-timeline-item').length === 3 &&
        document.getElementById('myfarm-sales')?.textContent?.trim() === '₹12,500'
      `);
      if (ready) break;
    }

    const mrLower = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const grid = document.querySelector('.farm-bottom-analytics-grid');
        grid.scrollIntoView({ behavior: 'instant', block: 'center' });
        const actCard = document.querySelector('.farm-activity-card');
        const farmCard = document.querySelector('.my-farm-overview-card');
        const img = document.querySelector('.my-farm-photo');
        const items = [...document.querySelectorAll('#recent-activity-list .activity-timeline-item')].map(el => ({
          type: el.dataset.activityType,
          title: el.querySelector('.activity-item-title')?.textContent?.trim(),
          desc: el.querySelector('.activity-item-desc')?.textContent?.trim(),
          amount: el.querySelector('.activity-item-amount')?.textContent?.trim(),
          amountColor: getComputedStyle(el.querySelector('.activity-item-amount')).color,
        }));
        return {
          leftHeading: actCard.querySelector('h3')?.textContent?.trim(),
          liveBadge: actCard.querySelector('.live-updates-pill')?.textContent?.trim(),
          viewAllText: document.getElementById('btn-live-activity-view-all')?.textContent?.trim(),
          rightHeading: farmCard.querySelector('h3')?.textContent?.trim(),
          farmBtnText: document.getElementById('btn-my-farm-details')?.textContent?.trim(),
          imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
          area: document.getElementById('myfarm-area')?.textContent?.trim(),
          crops: document.getElementById('myfarm-crops')?.textContent?.trim(),
          sales: document.getElementById('myfarm-sales')?.textContent?.trim(),
          nextTask: document.getElementById('myfarm-next-task')?.textContent?.trim(),
          items,
          leftRectH: Math.round(actCard.getBoundingClientRect().height),
          rightRectH: Math.round(farmCard.getBoundingClientRect().height),
        };
      })();
    `);

    assert(
      'Left card shows लाईव्ह शेत व्यवहार, Live Updates, सर्व पहा & 3 typed activity items',
      mrLower.leftHeading === 'लाईव्ह शेत व्यवहार' &&
        mrLower.liveBadge === 'Live Updates' &&
        mrLower.viewAllText.includes('सर्व पहा') &&
        mrLower.items.length === 3 &&
        mrLower.items[0].type === 'sale' && mrLower.items[0].amount === '+₹12,500' &&
        mrLower.items[1].type === 'payment' && mrLower.items[1].amount === '-₹2,000' &&
        mrLower.items[2].type === 'expense' && mrLower.items[2].amount === '-₹1,500',
      JSON.stringify(mrLower.items.map((i) => `${i.type}:${i.title}:${i.amount}`))
    );

    assert(
      'Right card shows माझी शेती, loaded field image, माझ्या शेतीची माहिती & 4 real DB cards',
      mrLower.rightHeading === 'माझी शेती' &&
        mrLower.farmBtnText.includes('माझ्या शेतीची माहिती') &&
        mrLower.imgLoaded &&
        mrLower.area === '3.5 एकर' &&
        mrLower.crops.includes('सोयाबीन') && mrLower.crops.includes('मका') &&
        mrLower.sales === '₹12,500' &&
        mrLower.nextTask.includes('सोयाबीन') && mrLower.nextTask.includes('काढणी'),
      JSON.stringify({ area: mrLower.area, crops: mrLower.crops, sales: mrLower.sales, nextTask: mrLower.nextTask })
    );

    await sleep(300);
    const deskShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'lower_desktop.png'), Buffer.from(deskShot.data, 'base64'));

    // Button Navigation Tests ('सर्व पहा' -> transactions tab, 'माझ्या शेतीची माहिती' -> crops tab)
    await cdp.eval(`document.getElementById('btn-live-activity-view-all').click();`);
    await sleep(350);
    const txTabVisible = await cdp.eval(`getComputedStyle(document.getElementById('farmer-tab-transactions')).display !== 'none'`);
    await cdp.eval(`FarmerDashboard.switchTab('overview');`);
    await sleep(350);
    await cdp.eval(`document.getElementById('btn-my-farm-details').click();`);
    await sleep(350);
    const cropsTabVisible = await cdp.eval(`getComputedStyle(document.getElementById('farmer-tab-crops')).display !== 'none'`);
    await cdp.eval(`FarmerDashboard.switchTab('overview');`);
    await sleep(350);
    assert('Buttons navigate properly (सर्व पहा -> Transactions, माझ्या शेतीची माहिती -> Crops)', txTabVisible && cropsTabVisible);

    // Language toggle EN check
    await cdp.eval(`I18n.setLanguage('en');`);
    await sleep(350);
    const enLower = await cdp.eval(`
      (function() {
        return {
          leftHeading: document.querySelector('.farm-activity-card h3')?.textContent?.trim(),
          rightHeading: document.querySelector('.my-farm-overview-card h3')?.textContent?.trim(),
          area: document.getElementById('myfarm-area')?.textContent?.trim(),
          firstTitle: document.querySelector('#recent-activity-list .activity-item-title')?.textContent?.trim(),
        };
      })();
    `);
    assert(
      'English toggle translates lower cards & transaction titles cleanly',
      enLower.leftHeading === 'Live Farm Activity' &&
        enLower.rightHeading === 'My Farm' &&
        enLower.area.includes('Acres') &&
        enLower.firstTitle.includes('Crop Sale Recorded'),
      JSON.stringify(enLower)
    );

    // Back to Marathi & check Mobile 390x844 layout
    await cdp.eval(`I18n.setLanguage('mr');`);
    await sleep(350);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(350);
    await cdp.eval(`document.querySelector('.farm-bottom-analytics-grid').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(300);

    const mobileState = await cdp.eval(`
      (function() {
        const grid = document.querySelector('.farm-bottom-analytics-grid');
        const left = document.querySelector('.farm-activity-card');
        const right = document.querySelector('.my-farm-overview-card');
        return {
          cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          leftW: Math.round(left.getBoundingClientRect().width),
          rightW: Math.round(right.getBoundingClientRect().width),
        };
      })();
    `);
    assert(
      'Mobile (390px) stacks both lower cards in 1 column cleanly with zero horizontal overflow',
      mobileState.cols === 1 && !mobileState.overflowX && mobileState.leftW <= 390 && mobileState.rightW <= 390,
      JSON.stringify(mobileState)
    );

    const mobShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'lower_mobile.png'), Buffer.from(mobShot.data, 'base64'));

    // Empty-state test with Farmer B (0 crops, 0 farmSizeAcres, 0 transactions)
    await cdp.eval(`document.querySelector('#view-farmer .btn-logout').click();`);
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      if (await cdp.eval(`!API.isAuthenticated() && getComputedStyle(document.getElementById('view-auth')).display !== 'none'`)) break;
    }
    await cdp.eval(`
      document.getElementById('login-email').value = ${JSON.stringify(farmerBEmail)};
      document.getElementById('login-password').value = ${JSON.stringify(password)};
      document.querySelector('#form-login button[type="submit"]').click();
    `);
    for (let i = 0; i < 85; i++) {
      await sleep(350);
      const loadedB = await cdp.eval(`document.getElementById('farmer-user-name')?.textContent?.trim() === 'Empty Farm User' && document.getElementById('myfarm-area')?.textContent?.trim() === 'नोंद नाही'`);
      if (loadedB) break;
    }
    const emptyB = await cdp.eval(`
      (function() {
        return {
          area: document.getElementById('myfarm-area')?.textContent?.trim(),
          crops: document.getElementById('myfarm-crops')?.textContent?.trim(),
          sales: document.getElementById('myfarm-sales')?.textContent?.trim(),
          nextTask: document.getElementById('myfarm-next-task')?.textContent?.trim(),
          actEmpty: document.getElementById('recent-activity-list')?.classList.contains('is-empty'),
        };
      })();
    `);
    assert(
      'Farmer B renders friendly empty states with zero fake values or leakage',
      emptyB.area === 'नोंद नाही' &&
        emptyB.crops === 'सक्रिय पिके नाहीत' &&
        emptyB.sales === '₹0' &&
        emptyB.nextTask === 'सध्या काम नाही' &&
        emptyB.actEmpty === true,
      JSON.stringify(emptyB)
    );

    assert('Zero uncaught browser runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) try { chromeProc.kill(); } catch (e) {}
    if (createdIds.farmerAId || createdIds.farmerBId || createdIds.workerId) {
      const fIds = [createdIds.farmerAId, createdIds.farmerBId].filter(Boolean);
      await Crop.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await CropSale.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await CropExpense.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await Payment.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await WorkerConnection.deleteMany({ farmer: { $in: fIds } }).catch(() => {});
      await User.deleteMany({ email: { $in: [farmerAEmail, farmerBEmail, workerEmail] } }).catch(() => {});
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch((e) => { console.error(e); process.exit(1); });
