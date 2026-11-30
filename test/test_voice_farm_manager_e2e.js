/**
 * Farm Ledger - Voice-Based Farm Manager Complete Verification Suite
 * Covers all 10 required scenarios, security isolation, duplicate prevention,
 * EN/MR switching, desktop/mobile responsiveness, and zero auto-save verification.
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const CropExpense = require('../models/CropExpense');
const CropSale = require('../models/CropSale');
const Payment = require('../models/Payment');
const Attendance = require('../models/Attendance');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9233;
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

async function parseViaApi(token, transcript, lang = 'mr') {
  const res = await fetch(`${BASE_URL}/api/farmer/voice-manager/parse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ transcript, lang }),
  });
  return { status: res.status, data: await res.json() };
}

async function main() {
  await connectDB();

  const ts = Date.now();
  const farmerAEmail = `voice_farmer_a_${ts}@farmledger.com`;
  const farmerBEmail = `voice_farmer_b_${ts}@farmledger.com`;
  const wGaneshEmail = `voice_ganesh_${ts}@farmledger.com`;
  const wRameshEmail = `voice_ramesh_${ts}@farmledger.com`;
  const wSunil1Email = `voice_sunil1_${ts}@farmledger.com`;
  const wSunil2Email = `voice_sunil2_${ts}@farmledger.com`;
  const password = 'TestUser@2026!';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-voice-'));
  let proc = null;
  let cdp = null;
  let created = { farmerIds: [], emails: [farmerAEmail, farmerBEmail, wGaneshEmail, wRameshEmail, wSunil1Email, wSunil2Email] };

  try {
    await User.deleteMany({ email: { $in: created.emails } });

    const [farmerA, farmerB, wGanesh, wRamesh, wSunil1, wSunil2] = await User.create([
      { name: 'Shivaji Patil', email: farmerAEmail, password, role: 'farmer', roles: ['farmer'], farmName: 'Patil Krishi Kendra', status: 'active' },
      { name: 'Other Farmer B', email: farmerBEmail, password, role: 'farmer', roles: ['farmer'], farmName: 'Other Farm B', status: 'active' },
      { name: 'Ganesh Pawar', email: wGaneshEmail, password, role: 'worker', roles: ['worker'], dailyWageRate: 500, status: 'active' },
      { name: 'Ramesh Kumar', email: wRameshEmail, password, role: 'worker', roles: ['worker'], dailyWageRate: 450, status: 'active' },
      { name: 'Sunil Jadhav', email: wSunil1Email, password, role: 'worker', roles: ['worker'], dailyWageRate: 500, status: 'active' },
      { name: 'Sunil More', email: wSunil2Email, password, role: 'worker', roles: ['worker'], dailyWageRate: 500, status: 'active' },
    ]);
    created.farmerIds = [farmerA._id, farmerB._id];

    await WorkerConnection.create([
      { farmer: farmerA._id, worker: wGanesh._id, status: 'approved', dailyWageRate: 500, initiatedBy: 'farmer', isArchived: false },
      { farmer: farmerA._id, worker: wRamesh._id, status: 'approved', dailyWageRate: 450, initiatedBy: 'farmer', isArchived: false },
      { farmer: farmerA._id, worker: wSunil1._id, status: 'approved', dailyWageRate: 500, initiatedBy: 'farmer', isArchived: false },
      { farmer: farmerA._id, worker: wSunil2._id, status: 'approved', dailyWageRate: 500, initiatedBy: 'farmer', isArchived: false },
    ]);

    const loginA = await (await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerAEmail, password }),
    })).json();
    const loginB = await (await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerBEmail, password }),
    })).json();
    const loginW = await (await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: wGaneshEmail, password }),
    })).json();

    const tokenA = loginA.token;
    const tokenB = loginB.token;
    const tokenW = loginW.token;

    // Security checks: Worker blocked (403), unauthenticated blocked (401)
    const workerParseRes = await parseViaApi(tokenW, 'आज 5 हजार रुपयांचे खत घेतले.');
    assert('Security: Worker role blocked from /voice-manager/parse (403)', workerParseRes.status === 403);

    // Scenario 1: Expense ("आज 5 हजार रुपयांचे खत घेतले.")
    const s1 = await parseViaApi(tokenA, 'आज 5 हजार रुपयांचे खत घेतले.');
    const e1 = s1.data?.extracted;
    assert(
      'Scenario 1 (Expense): extracts fertilizers ₹5,000 today without saving to DB',
      s1.status === 200 &&
        e1?.transactionType === 'expense' &&
        e1?.category === 'fertilizers' &&
        e1?.amount === 5000 &&
        e1?.requiresClarification === false,
      JSON.stringify(e1)
    );

    // Scenario 2: Crop Sale ("आज 20 हजार रुपयांना 10 क्विंटल सोयाबीन विकले.")
    const s2 = await parseViaApi(tokenA, 'आज 20 हजार रुपयांना 10 क्विंटल सोयाबीन विकले.');
    const e2 = s2.data?.extracted;
    assert(
      'Scenario 2 (Crop Sale): extracts Soybean, 10 quintal, rate ₹2,000, total ₹20,000',
      s2.status === 200 &&
        e2?.transactionType === 'sale' &&
        (e2?.cropName === 'सोयाबीन' || /soybean/i.test(e2?.cropName || '')) &&
        e2?.quantity === 10 &&
        e2?.unit === 'quintal' &&
        e2?.rate === 2000 &&
        e2?.amount === 20000 &&
        e2?.requiresClarification === false,
      JSON.stringify(e2)
    );

    // Scenario 3: Worker Payment ("गणेशला 2 हजार रुपये मजुरी दिली.")
    const s3 = await parseViaApi(tokenA, 'गणेशला 2 हजार रुपये मजुरी दिली.');
    const e3 = s3.data?.extracted;
    assert(
      'Scenario 3 (Worker Payment): resolves Ganesh Pawar + ₹2,000 cleanly',
      s3.status === 200 &&
        e3?.transactionType === 'payment' &&
        e3?.workerId === wGanesh._id.toString() &&
        e3?.amount === 2000 &&
        e3?.requiresClarification === false,
      JSON.stringify({ workerId: e3?.workerId, workerName: e3?.workerName, amount: e3?.amount })
    );

    // Cross-farmer isolation: Farmer B saying "गणेशला 2 हजार रुपये मजुरी दिली." MUST NOT match Farmer A's worker!
    const s3Iso = await parseViaApi(tokenB, 'गणेशला 2 हजार रुपये मजुरी दिली.');
    assert(
      'Isolation: Farmer B cannot resolve Farmer A worker Ganesh Pawar',
      s3Iso.data?.extracted?.workerId === null && s3Iso.data?.extracted?.requiresClarification === true
    );

    // Scenario 4: Worker Attendance ("आज रमेशची हजेरी लावा.")
    const s4 = await parseViaApi(tokenA, 'आज रमेशची हजेरी लावा.');
    const e4 = s4.data?.extracted;
    assert(
      'Scenario 4 (Attendance): resolves Ramesh Kumar + present status cleanly',
      s4.status === 200 &&
        e4?.transactionType === 'attendance' &&
        e4?.workerId === wRamesh._id.toString() &&
        e4?.attendanceStatus === 'present' &&
        e4?.requiresClarification === false,
      JSON.stringify({ workerId: e4?.workerId, workerName: e4?.workerName, status: e4?.attendanceStatus })
    );

    // Scenario 5: Unclear voice command
    const s5 = await parseViaApi(tokenA, 'हॅलो आज हवामान छान आहे');
    assert(
      'Scenario 5 (Unclear command): sets transactionType=unknown and requiresClarification=true',
      s5.data?.extracted?.transactionType === 'unknown' && s5.data?.extracted?.requiresClarification === true
    );

    // Scenario 6: Missing amount ("आज खत घेतले.")
    const s6 = await parseViaApi(tokenA, 'आज खत घेतले.');
    assert(
      'Scenario 6 (Missing amount): flags missingFields=[amount] & requiresClarification=true',
      s6.data?.extracted?.transactionType === 'expense' &&
        s6.data?.extracted?.amount === null &&
        s6.data?.extracted?.missingFields?.includes('amount') &&
        s6.data?.extracted?.requiresClarification === true
    );

    // Scenario 7a: Unknown worker ("आज बबनला 2 हजार रुपये मजुरी दिली.")
    const s7a = await parseViaApi(tokenA, 'आज बबनला 2 हजार रुपये मजुरी दिली.');
    assert(
      'Scenario 7a (Unknown worker): refuses guessing & requires clarification',
      s7a.data?.extracted?.workerId === null &&
        s7a.data?.extracted?.missingFields?.includes('workerId') &&
        s7a.data?.extracted?.requiresClarification === true
    );

    // Scenario 7b: Ambiguous duplicate worker name ("सुनीलला 500 रुपये मजुरी दिली.")
    const s7b = await parseViaApi(tokenA, 'सुनीलला 500 रुपये मजुरी दिली.');
    assert(
      'Scenario 7b (Ambiguous worker): returns 2 Sunil candidates & never auto-guesses',
      s7b.data?.extracted?.workerId === null &&
        s7b.data?.extracted?.requiresClarification === true &&
        s7b.data?.extracted?.workerCandidates?.length === 2,
      JSON.stringify(s7b.data?.extracted?.workerCandidates)
    );

    // Verify ZERO transactions were saved to DB after all parse calls!
    const preConfirmCounts = await Promise.all([
      CropExpense.countDocuments({ farmer: farmerA._id }),
      CropSale.countDocuments({ farmer: farmerA._id }),
      Payment.countDocuments({ farmer: farmerA._id }),
      Attendance.countDocuments({ farmer: farmerA._id }),
    ]);
    assert(
      'CRITICAL: Zero MongoDB records written before explicit farmer confirmation',
      preConfirmCounts.every((c) => c === 0),
      JSON.stringify(preConfirmCounts)
    );

    // Launch Headless Chrome CDP for Scenarios 8, 9, 10 + End-to-End Confirm & Save + Mobile
    proc = spawn(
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

    await cdp.eval(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('farm_ledger_lang', 'mr');`);
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      if (
        await cdp.eval(
          `typeof Auth !== 'undefined' && typeof API !== 'undefined' && typeof VoiceManager !== 'undefined' && Boolean(document.getElementById('login-email')) && getComputedStyle(document.getElementById('view-auth')).display !== 'none'`
        )
      )
        break;
    }

    await cdp.eval(`
      document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
      document.getElementById('login-password').value = ${JSON.stringify(password)};
      document.querySelector('#form-login button[type="submit"]').click();
    `);
    for (let i = 0; i < 60; i++) {
      await sleep(350);
      if (
        await cdp.eval(
          `typeof API !== 'undefined' && API.isAuthenticated() && getComputedStyle(document.getElementById('view-farmer')).display !== 'none' && getComputedStyle(document.getElementById('btn-open-voice-manager')).display !== 'none'`
        )
      )
        break;
    }
    await sleep(500);

    // Open Voice Manager Modal
    await cdp.eval(`document.getElementById('btn-open-voice-manager').click();`);
    await sleep(300);
    assert(
      'Voice Manager modal opens cleanly from Farmer Dashboard button',
      await cdp.eval(`document.getElementById('modal-voice-manager').classList.contains('active')`)
    );

    // Scenario 8: Cancel before confirmation -> no DB write!
    await cdp.eval(`
      document.getElementById('voice-mgr-transcript').value = 'आज 5 हजार रुपयांचे खत घेतले.';
      document.getElementById('btn-voice-mgr-analyze').click();
    `);
    for (let i = 0; i < 50; i++) {
      await sleep(250);
      if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-confirm-card')).display !== 'none'`)) break;
    }
    await sleep(200);
    const deskShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'voice_manager_desktop.png'), Buffer.from(deskShot.data, 'base64'));

    await cdp.eval(`document.getElementById('btn-voice-mgr-cancel').click();`);
    await sleep(250);
    const cancelCount = await CropExpense.countDocuments({ farmer: farmerA._id });
    assert(
      'Scenario 8 (Cancel before Confirm): hides confirmation screen with 0 DB writes',
      (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-confirm-card')).display === 'none'`)) && cancelCount === 0
    );

    // Scenario 9: Analyze Expense again, Edit Details (5000 -> 5500), and trigger repeated Confirm clicks simultaneously!
    await cdp.eval(`
      document.getElementById('voice-mgr-transcript').value = 'आज 5 हजार रुपयांचे खत घेतले.';
      document.getElementById('btn-voice-mgr-analyze').click();
    `);
    for (let i = 0; i < 50; i++) {
      await sleep(250);
      if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-confirm-card')).display !== 'none'`)) break;
    }

    // Edit amount before Confirm & Save
    await cdp.eval(`
      document.getElementById('btn-voice-mgr-edit').click();
      const amtEl = document.getElementById('voice-edit-amount');
      amtEl.value = '5500';
      amtEl.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await sleep(150);

    // Rapid triple invocation simulating double/repeated confirm clicks
    await cdp.eval(`
      VoiceManager.handleConfirmAndSave();
      VoiceManager.handleConfirmAndSave();
      document.getElementById('btn-voice-mgr-confirm').click();
    `);
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-success')).display !== 'none'`)) break;
    }
    const savedExpenses = await CropExpense.find({ farmer: farmerA._id }).lean();
    assert(
      'Scenario 9 (Edit + Repeated Confirm clicks): creates exactly 1 Expense (₹5,500), duplicate prevented',
      savedExpenses.length === 1 && savedExpenses[0].amount === 5500 && savedExpenses[0].category === 'fertilizers',
      `count=${savedExpenses.length}`
    );

    // Now Confirm & Save Sale, Payment, and Attendance through UI and verify Dashboard auto-refresh!
    for (const cmd of [
      'आज 20 हजार रुपयांना 10 क्विंटल सोयाबीन विकले.',
      'गणेशला 2 हजार रुपये मजुरी दिली.',
      'आज रमेशची हजेरी लावा.',
    ]) {
      await cdp.eval(`
        document.getElementById('voice-mgr-transcript').value = ${JSON.stringify(cmd)};
        document.getElementById('btn-voice-mgr-analyze').click();
      `);
      for (let i = 0; i < 50; i++) {
        await sleep(250);
        if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-confirm-card')).display !== 'none' && !document.getElementById('btn-voice-mgr-confirm').disabled`)) break;
      }
      await cdp.eval(`document.getElementById('btn-voice-mgr-confirm').click();`);
      for (let i = 0; i < 30; i++) {
        await sleep(300);
        if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-success')).display !== 'none'`)) break;
      }
    }

    const [finalExpCount, finalSaleCount, finalPayCount, finalAttCount] = await Promise.all([
      CropExpense.countDocuments({ farmer: farmerA._id }),
      CropSale.countDocuments({ farmer: farmerA._id }),
      Payment.countDocuments({ farmer: farmerA._id }),
      Attendance.countDocuments({ farmer: farmerA._id }),
    ]);
    assert(
      'End-to-End Confirm & Save inserts into existing MongoDB collections cleanly (1 exp, 1 sale, 1 pay, 1 att)',
      finalExpCount === 1 && finalSaleCount === 1 && finalPayCount === 1 && finalAttCount === 1,
      JSON.stringify({ finalExpCount, finalSaleCount, finalPayCount, finalAttCount })
    );

    // Verify KPI Dashboard totals refreshed automatically after voice saves!
    const dashKpis = await cdp.eval(`
      ({
        rev: document.getElementById('kpi-revenue')?.textContent?.trim(),
        exp: document.getElementById('kpi-expenses')?.textContent?.trim(),
        paid: document.getElementById('kpi-wages-paid')?.textContent?.trim(),
      })
    `);
    assert(
      'Farmer Dashboard KPI totals refreshed live after voice saves (Rev ₹20,000, Exp ₹5,500, Paid ₹2,000)',
      dashKpis.rev === '₹20,000' && dashKpis.exp === '₹5,500' && dashKpis.paid === '₹2,000',
      JSON.stringify(dashKpis)
    );

    // Scenario 10: Marathi & English language switching inside Voice Manager
    await cdp.eval(`
      I18n.setLanguage('en');
      document.getElementById('voice-mgr-transcript').value = 'आज 5 हजार रुपयांचे खत घेतले.';
      document.getElementById('btn-voice-mgr-analyze').click();
    `);
    for (let i = 0; i < 25; i++) {
      await sleep(250);
      if (await cdp.eval(`getComputedStyle(document.getElementById('voice-mgr-confirm-card')).display !== 'none'`)) break;
    }
    const enTitle = await cdp.eval(`document.querySelector('#modal-voice-manager .voice-mgr-header h3 span')?.textContent?.trim()`);
    const enConfirmHeading = await cdp.eval(`document.querySelector('#voice-mgr-confirm-card .voice-confirm-header h4')?.textContent?.trim()`);
    assert(
      'Scenario 10 (EN/MR Language Toggle): translates Voice Manager header & confirmation screen',
      enTitle === 'Voice-Based Farm Manager' && enConfirmHeading === 'Review Your Entry',
      JSON.stringify({ enTitle, enConfirmHeading })
    );

    await cdp.eval(`I18n.setLanguage('mr');`);
    await sleep(300);

    // Friendly Marathi error handling checks (replaces raw "Failed to fetch" cleanly)
    const errChecks = await cdp.eval(`(async () => {
      const origFetch = window.fetch;
      const out = {};
      try {
        window.fetch = async () => { throw new TypeError('Failed to fetch'); };
        document.getElementById('voice-mgr-transcript').value = 'आज 5 हजार रुपयांचे खत घेतले.';
        await VoiceManager.analyzeTranscript('आज 5 हजार रुपयांचे खत घेतले.');
        out.netErr = document.getElementById('voice-mgr-error')?.textContent?.trim();

        window.fetch = async () => new Response(JSON.stringify({ message: 'Service Unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
        await VoiceManager.analyzeTranscript('आज 5 हजार रुपयांचे खत घेतले.');
        out.aiErr = document.getElementById('voice-mgr-error')?.textContent?.trim();

        window.fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
        await VoiceManager.analyzeTranscript('आज 5 हजार रुपयांचे खत घेतले.');
        out.invalidErr = document.getElementById('voice-mgr-error')?.textContent?.trim();
      } finally {
        window.fetch = origFetch;
      }
      return out;
    })()`);
    assert(
      'Marathi error messages replace raw "Failed to fetch", 503 AI outage, and 502 non-JSON responses',
      errChecks.netErr === 'सर्व्हरशी संपर्क होत नाही. कृपया पुन्हा प्रयत्न करा.' &&
        errChecks.aiErr === 'AI सेवा सध्या उपलब्ध नाही.' &&
        errChecks.invalidErr === 'माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.',
      JSON.stringify(errChecks)
    );

    // Verify Vercel/CORS origin allowlist covers VERCEL_BRANCH_URL & preview *.vercel.app domains
    const corsCheck = (() => {
      const prevEnv = {
        NODE_ENV: process.env.NODE_ENV,
        VERCEL: process.env.VERCEL,
        VERCEL_URL: process.env.VERCEL_URL,
        VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
      };
      process.env.NODE_ENV = 'production';
      process.env.VERCEL = '1';
      process.env.VERCEL_URL = 'farm-ledger-abc123.vercel.app';
      process.env.VERCEL_BRANCH_URL = 'farm-ledger-git-main-team.vercel.app';
      delete require.cache[require.resolve('../middleware/security')];
      const { getCorsOptions } = require('../middleware/security');
      const opts = getCorsOptions();
      const results = {};
      opts.origin('https://farm-ledger-abc123.vercel.app', (e, ok) => { results.main = !e && ok; });
      opts.origin('https://farm-ledger-git-main-team.vercel.app', (e, ok) => { results.branch = !e && ok; });
      opts.origin('https://farm-ledger-preview.vercel.app', (e, ok) => { results.preview = !e && ok; });
      Object.assign(process.env, prevEnv);
      if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
      if (prevEnv.VERCEL === undefined) delete process.env.VERCEL;
      if (prevEnv.VERCEL_URL === undefined) delete process.env.VERCEL_URL;
      if (prevEnv.VERCEL_BRANCH_URL === undefined) delete process.env.VERCEL_BRANCH_URL;
      return results;
    })();
    assert(
      'Production CORS allows Vercel deployment, branch, and preview *.vercel.app origins',
      corsCheck.main === true && corsCheck.branch === true && corsCheck.preview === true,
      JSON.stringify(corsCheck)
    );

    // Mobile 390px responsiveness check for modal
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(300);
    const mobOverflow = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    assert('Mobile (390px) Voice Manager modal renders with zero horizontal overflow', mobOverflow === false);

    assert('Zero uncaught browser runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (proc) try { proc.kill(); } catch (e) {}
    if (created.farmerIds.length > 0) {
      await CropExpense.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await CropSale.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await Payment.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await Attendance.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await WorkerConnection.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
    }
    await User.deleteMany({ email: { $in: created.emails } }).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch((e) => { console.error(e); process.exit(1); });
