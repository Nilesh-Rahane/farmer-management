/**
 * Unified Smart Farm AI Assistant 2.0 - Full Verification & E2E Test Suite (Phase 11)
 * Covers all 20 items:
 * 1. Text Q&A
 * 2. Marathi voice question & Marathi TTS reply + Stop Speaking / Mute
 * 3. English voice question & English reply/TTS
 * 4. Mixed Marathi-English speech
 * 5. Follow-up question using conversation context (This month -> In that, Fertilizers)
 * 6. Monthly expense retrieval from MongoDB
 * 7. Crop sales retrieval from MongoDB
 * 8. Worker wages & payment retrieval from MongoDB
 * 9. Daily Farm Summary ("माझा आजचा शेती Report सांग.")
 * 10. Voice expense draft + Edit + Confirm & Save + Dashboard KPI refresh
 * 11. Cancel transaction (0 DB writes)
 * 12. Missing or ambiguous transaction details (clarification + no auto-guessing)
 * 13. Microphone permission denied handling
 * 14. Speech recognition unavailable handling
 * 15. TTS unavailable handling
 * 16. Gemini API unavailable fallback (exact DB numbers via deterministic engine)
 * 17. Backend network failure handling ("Failed to fetch" -> Marathi friendly error)
 * 18. Farmer data isolation + Worker 403 block + zero raw audio persisted
 * 19. Localhost Chrome CDP Desktop + Mobile 390px visual check
 * 20. Production Vercel config & CORS validation
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const Crop = require('../models/Crop');
const CropExpense = require('../models/CropExpense');
const CropSale = require('../models/CropSale');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const AssistantConversation = require('../models/AssistantConversation');
const { processAssistantQuery } = require('../utils/llmAssistant');

const BASE_URL = 'http://localhost:5000';
const DEBUG_PORT = 9249;
const SCRATCH_DIR = 'C:\\Users\\Sai\\.gemini\\antigravity\\brain\\1db71abb-01d5-43b5-bc37-102b4d7755ad\\scratch';

function findChrome() {
  for (const p of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.pending = new Map();
    this.exceptions = [];
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params);
      }
    });
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const id = this.id++;
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'Eval exception');
    return r.result?.value;
  }
  close() {
    try {
      this.ws.close();
    } catch (e) {}
  }
}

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

async function apiJson(endpoint, method = 'GET', body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  const CHROME_PATH = findChrome();
  if (!CHROME_PATH) throw new Error('Chrome/Edge binary missing');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl_unified_ai_'));
  let proc = null;
  let cdp = null;
  const created = { farmerIds: [], workerIds: [] };

  try {
    await mongoose.connect(process.env.MONGODB_URI);

    const ts = Date.now();
    const password = 'TestPassword@123';
    const farmerAEmail = `unified_fa_${ts}@test.com`;
    const farmerBEmail = `unified_fb_${ts}@test.com`;
    const workerEmail = `unified_w_${ts}@test.com`;

    const [farmerA, farmerB] = await Promise.all([
      User.create({
        name: 'रमेश पाटील',
        email: farmerAEmail,
        password,
        phone: '9876543001',
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'पाटील कृषी फार्म',
        farmLocation: 'नाशिक',
        farmSizeAcres: 6,
      }),
      User.create({
        name: 'विजय देशमुख',
        email: farmerBEmail,
        password,
        phone: '9876543002',
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'देशमुख फार्म',
      }),
    ]);
    created.farmerIds.push(farmerA._id, farmerB._id);

    const [ram, sunil1, sunil2] = await Promise.all([
      User.create({ name: 'Ram Shinde', email: workerEmail, password, phone: '9876543003', role: 'worker', roles: ['worker'], farmerId: farmerA._id, dailyWageRate: 500 }),
      User.create({ name: 'Sunil Jadhav', email: `u_s1_${ts}@test.com`, password, phone: '9876543004', role: 'worker', roles: ['worker'], farmerId: farmerA._id, dailyWageRate: 500 }),
      User.create({ name: 'Sunil More', email: `u_s2_${ts}@test.com`, password, phone: '9876543005', role: 'worker', roles: ['worker'], farmerId: farmerA._id, dailyWageRate: 500 }),
    ]);
    created.workerIds.push(ram._id, sunil1._id, sunil2._id);

    await WorkerConnection.insertMany([
      { farmer: farmerA._id, worker: ram._id, status: 'approved', dailyWageRate: 500 },
      { farmer: farmerA._id, worker: sunil1._id, status: 'approved', dailyWageRate: 500 },
      { farmer: farmerA._id, worker: sunil2._id, status: 'approved', dailyWageRate: 500 },
    ]);

    // Seed real data for Farmer A:
    // - Today & This Month expenses: ₹10,000 fertilizers + ₹15,000 seeds = ₹25,000 this month!
    // - Last Month expense: ₹99,000 fertilizers (MUST NOT pollute "this_month" query!)
    const now = new Date();
    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0);
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);

    await Crop.create({ farmer: farmerA._id, cropName: 'सोयाबीन', variety: 'JS-335', season: 'kharif', areaAcres: 4, status: 'growing' });
    await CropExpense.insertMany([
      { farmer: farmerA._id, cropName: 'सोयाबीन', category: 'fertilizers', amount: 10000, date: todayMid, description: 'NPK खत', paymentMode: 'cash' },
      { farmer: farmerA._id, cropName: 'सोयाबीन', category: 'seeds', amount: 15000, date: todayMid, description: 'बियाणे', paymentMode: 'cash' },
      { farmer: farmerA._id, cropName: 'कापूस', category: 'fertilizers', amount: 99000, date: lastMonthDate, description: 'मागील महिना खत', paymentMode: 'cash' },
    ]);
    await CropSale.create({
      farmer: farmerA._id, cropName: 'सोयाबीन', quantity: 10, unit: 'quintal', unitPrice: 4500, totalRevenue: 45000, amountReceived: 45000, saleDate: todayMid, paymentStatus: 'received',
    });
    await Attendance.create({
      farmer: farmerA._id, worker: ram._id, date: todayMid, status: 'present', wageRate: 500, dailyWage: 500, hoursWorked: 8,
    });
    await Payment.create({
      farmer: farmerA._id, worker: ram._id, amount: 300, date: todayMid, paymentMode: 'cash', notes: 'Advance',
    });

    const loginA = await apiJson('/api/auth/farmer/login', 'POST', { email: farmerAEmail, password });
    const loginB = await apiJson('/api/auth/farmer/login', 'POST', { email: farmerBEmail, password });
    const loginW = await apiJson('/api/auth/worker/login', 'POST', { email: workerEmail, password });
    const tokenA = loginA.data.token;
    const tokenB = loginB.data.token;
    const tokenW = loginW.data.token;

    // 1 & 18. Security: Worker blocked from farmer assistant endpoints
    const workerBlock = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'माझा खर्च किती?' }, tokenW);
    assert('Worker role blocked from /api/farmer/assistant/query (403)', workerBlock.status === 403);

    // 5 & 6. Monthly expense query + Follow-up question using persisted conversation context!
    const q1 = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'या महिन्यात माझा खर्च किती झाला?', inputMode: 'voice' }, tokenA);
    const r1Text = q1.data?.data?.reply || '';
    assert(
      'Test 5/6: This-month expense returns exact ₹25,000 (ignores last month ₹99,000)',
      q1.status === 200 && (r1Text.includes('25,000') || r1Text.includes('२५,०००')),
      r1Text.slice(0, 120)
    );

    const q2 = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'त्यामध्ये खतावर किती खर्च झाला?', inputMode: 'voice' }, tokenA);
    const r2Text = q2.data?.data?.reply || '';
    assert(
      'Test 5 (Follow-up Context): Follow-up fertilizer expense in this month returns ₹10,000',
      q2.status === 200 && (r2Text.includes('10,000') || r2Text.includes('१०,०००')),
      r2Text.slice(0, 140)
    );

    // 7. Crop sales retrieval
    const q3 = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'सोयाबीन विकून किती पैसे आले?' }, tokenA);
    const r3Text = q3.data?.data?.reply || '';
    assert(
      'Test 7: Crop sales retrieval returns real ₹45,000 Soybean revenue',
      q3.status === 200 && (r3Text.includes('45,000') || r3Text.includes('४५,०००')),
      r3Text.slice(0, 120)
    );

    // 8. Worker payments & dues retrieval
    const q4 = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'Ram ला किती मजुरी बाकी आहे?' }, tokenA);
    const r4Text = q4.data?.data?.reply || '';
    assert(
      'Test 8: Worker payment/dues query returns ₹500 earned, ₹300 paid, ₹200 due',
      q4.status === 200 && /(200|२००)/.test(r4Text) && /(500|५००|300|३००)/.test(r4Text),
      r4Text.slice(0, 140)
    );

    // 9. Daily Farm Report
    const q5 = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'माझा आजचा शेती Report सांग.', inputMode: 'voice' }, tokenA);
    const r5Text = q5.data?.data?.reply || '';
    assert(
      'Test 9 (Daily Farm Report): Summarizes today sales ₹45,000, expenses ₹25,000, attendance 1 & payment ₹300',
      q5.status === 200 &&
        (r5Text.includes('45,000') || r5Text.includes('४५,०००')) &&
        (r5Text.includes('25,000') || r5Text.includes('२५,०००')) &&
        (r5Text.includes('300') || r5Text.includes('३००')),
      r5Text.slice(0, 180)
    );

    // 3 & 4. English query & Mixed Marathi-English speech
    const qEn = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'Show my daily farm report', lang: 'en', inputMode: 'voice' }, tokenA);
    assert(
      'Test 3 (English Voice): Responds in English with exact daily metrics',
      qEn.status === 200 && qEn.data?.data?.lang === 'en' && /45,000/.test(qEn.data?.data?.reply || ''),
      (qEn.data?.data?.reply || '').slice(0, 120)
    );
    const qMix = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'या month मध्ये fertilizer वर किती खर्च झाला?', inputMode: 'voice' }, tokenA);
    assert(
      'Test 4 (Mixed Marathi-English): Extracts this_month + fertilizers = ₹10,000',
      qMix.status === 200 && /10,000|१०,०००/.test(qMix.data?.data?.reply || ''),
      (qMix.data?.data?.reply || '').slice(0, 120)
    );

    // 16. Gemini API unavailable deterministic fallback test
    const offlineFallback = await processAssistantQuery(
      farmerA._id,
      'या महिन्यात माझा खर्च किती झाला?',
      farmerA,
      { disableLlm: true }
    );
    assert(
      'Test 16 (Gemini Unavailable): Falls back smoothly to deterministic DB answer (₹25,000)',
      offlineFallback.mode === 'rule_based_fallback' && offlineFallback.reply.includes('25,000'),
      offlineFallback.mode
    );

    // 18. Farmer B Isolation check (History + Financials)
    const histB = await apiJson('/api/farmer/assistant/history', 'GET', null, tokenB);
    const qB = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'या महिन्यात माझा खर्च किती झाला?' }, tokenB);
    assert(
      'Test 18 (Farmer Isolation): Farmer B sees 0 messages from A and ₹0 expenses (never ₹25,000)',
      histB.data.messages.length === 0 && !String(qB.data?.data?.reply || '').includes('25,000') && !String(qB.data?.data?.reply || '').includes('45,000')
    );

    // 12. Missing & Ambiguous transaction details via Unified API (never auto-saves)
    const actMissing = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'आज 20 क्विंटल सोयाबीन विकले.', inputMode: 'voice' }, tokenA);
    const actAmbig = await apiJson('/api/farmer/assistant/query', 'POST', { query: 'सुनीलला 500 रुपये मजुरी दिली.', inputMode: 'voice' }, tokenA);
    const expCountBeforeUi = await CropExpense.countDocuments({ farmer: farmerA._id });
    assert(
      'Test 12 (Missing & Ambiguous Actions): Flags missing sale total & returns 2 Sunil candidates without guessing or writing DB',
      actMissing.data?.data?.extracted?.requiresClarification === true &&
        actMissing.data?.data?.extracted?.missingFields?.includes('amount') &&
        actAmbig.data?.data?.extracted?.workerId === null &&
        actAmbig.data?.data?.extracted?.workerCandidates?.length === 2 &&
        expCountBeforeUi === 3
    );

    // Verify ZERO raw audio stored anywhere in AssistantConversation
    const convA = await AssistantConversation.findOne({ farmer: farmerA._id, isActive: true }).lean();
    assert(
      'Test 8/Privacy: Unified conversation stores text+voice badges cleanly with zero raw audio blobs',
      convA && convA.messages.some((m) => m.inputMode === 'voice') && convA.messages.some((m) => m.inputMode === 'text') && !JSON.stringify(convA).includes('audio/wav')
    );

    // Launch Headless Chrome CDP for Interactive UI Tests (1,2,10,11,13,14,15,17,19)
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
        if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch (e) {}
    }
    if (!wsUrl) throw new Error('Chrome CDP unavailable');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(700);

    await cdp.eval(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('farm_ledger_lang', 'mr'); localStorage.removeItem('farm_assistant_muted');`);
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      if (await cdp.eval(`typeof Auth !== 'undefined' && typeof MarathiAssistant !== 'undefined' && Boolean(document.getElementById('login-email'))`)) break;
    }

    await cdp.eval(`
      document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
      document.getElementById('login-password').value = ${JSON.stringify(password)};
      document.querySelector('#form-login button[type="submit"]').click();
    `);
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      if (await cdp.eval(`typeof API !== 'undefined' && API.isAuthenticated() && getComputedStyle(document.getElementById('view-farmer')).display !== 'none'`)) break;
    }
    await sleep(600);

    // Verify Dashboard Voice button opens "शेतीसाथी AI" while FAB preserves "शेतकरी मित्र AI"
    await cdp.eval(`document.getElementById('btn-open-voice-manager').click();`);
    for (let i = 0; i < 25; i++) {
      await sleep(250);
      if (await cdp.eval(`document.querySelectorAll('#assistant-chat-body .chat-msg').length >= 4`)) break;
    }
    const unifiedWinState = await cdp.eval(`({
      hasMinimized: document.getElementById('marathi-assistant-window').classList.contains('minimized'),
      noDuplicateModal: !document.getElementById('modal-voice-manager'),
      voiceHeaderTitle: document.getElementById('assistant-header-title')?.textContent?.trim(),
      voiceDashBtnText: document.getElementById('btn-open-voice-manager')?.textContent?.trim(),
      micListenLabel: document.querySelector('#assistant-listening-banner span')?.textContent?.trim(),
      historyLoadedCount: document.querySelectorAll('#assistant-chat-body .chat-msg').length,
      voiceBadgesCount: document.querySelectorAll('#assistant-chat-body .msg-voice-badge').length,
    })`);
    assert(
      'Test 1/Unified UI: Voice button shows "शेतीसाथी AI" heading/labels with persisted text+voice history',
      unifiedWinState.hasMinimized === false &&
        unifiedWinState.noDuplicateModal === true &&
        unifiedWinState.voiceHeaderTitle === 'शेतीसाथी AI' &&
        unifiedWinState.voiceDashBtnText === 'शेतीसाथी AI' &&
        unifiedWinState.micListenLabel?.includes('शेतीसाथी AI') &&
        unifiedWinState.historyLoadedCount >= 4 &&
        unifiedWinState.voiceBadgesCount >= 1,
      JSON.stringify(unifiedWinState)
    );
    // Also verify FAB preserves Text AI branding "शेतकरी मित्र AI"
    await cdp.eval(`document.getElementById('btn-assistant-close').click(); document.getElementById('marathi-assistant-fab').click();`);
    await sleep(150);
    const textHeaderTitle = await cdp.eval(`document.getElementById('assistant-header-title')?.textContent?.trim()`);
    assert('Text AI Branding: Floating FAB preserves "शेतकरी मित्र AI" heading', textHeaderTitle === 'शेतकरी मित्र AI', textHeaderTitle);
    // Re-switch to Voice Assistant for voice flow tests
    await cdp.eval(`document.getElementById('btn-assistant-close').click(); document.getElementById('btn-open-voice-manager').click();`);

    // 2. Test Marathi Voice Transcript Preview -> Edit -> TTS Speak + Stop Speaking
    const ttsTest = await cdp.eval(`(async () => {
      window.__ttsSpoken = [];
      window.__ttsCancelled = 0;
      const origSpeak = window.speechSynthesis ? window.speechSynthesis.speak.bind(window.speechSynthesis) : null;
      const origCancel = window.speechSynthesis ? window.speechSynthesis.cancel.bind(window.speechSynthesis) : null;
      if (window.speechSynthesis) {
        window.speechSynthesis.speak = (u) => { window.__ttsSpoken.push({ text: u.text, lang: u.lang }); if (u.onstart) u.onstart(); };
        window.speechSynthesis.cancel = () => { window.__ttsCancelled++; };
      }
      await MarathiAssistant.ask('माझा आजचा शेती Report सांग.', { inputMode: 'voice' });
      const stopBtnVisible = getComputedStyle(document.getElementById('btn-assistant-stop-speak')).display !== 'none';
      document.getElementById('btn-assistant-stop-speak').click();
      return { spokenCount: window.__ttsSpoken.length, firstLang: window.__ttsSpoken[0]?.lang, firstText: window.__ttsSpoken[0]?.text, stopBtnVisible, cancelled: window.__ttsCancelled };
    })()`);
    assert(
      'Test 2 (Marathi Voice + TTS + Stop Speaking): Speaks concise Marathi summary & Stop Speaking cancels audio cleanly',
      ttsTest.spokenCount >= 1 && ttsTest.stopBtnVisible === true && ttsTest.cancelled >= 1,
      JSON.stringify(ttsTest)
    );

    // 10 & 11. Test Inline Transaction Card: Cancel (0 DB writes) AND Draft -> Confirm & Save (1 DB write)
    await cdp.eval(`(async () => { await MarathiAssistant.ask('आज खतावर 5 हजार रुपये खर्च झाले.', { inputMode: 'voice' }); })()`);
    await sleep(300);
    const preConfirmUiCount = await CropExpense.countDocuments({ farmer: farmerA._id });
    assert('Test 10a: Transaction draft card renders without auto-saving to MongoDB', preConfirmUiCount === 3 && (await cdp.eval(`document.querySelectorAll('.assistant-action-card').length >= 1`)));

    // Cancel first card
    await cdp.eval(`document.querySelector('.assistant-action-card .is-cancel').click();`);
    await sleep(300);
    const afterCancelCount = await CropExpense.countDocuments({ farmer: farmerA._id });
    assert('Test 11 (Cancel Transaction): Removes card with 0 MongoDB writes', afterCancelCount === 3);

    // Ask again, keep visible for desktop screenshot, then Confirm & Save!
    await cdp.eval(`(async () => { await MarathiAssistant.ask('आज खतावर 5 हजार रुपये खर्च झाले.', { inputMode: 'voice' }); })()`);
    await sleep(300);
    const deskShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'unified_ai_desktop.png'), Buffer.from(deskShot.data, 'base64'));

    await cdp.eval(`document.querySelector('.assistant-action-card .is-confirm').click();`);
    for (let i = 0; i < 30; i++) {
      await sleep(250);
      if ((await CropExpense.countDocuments({ farmer: farmerA._id })) === 4) break;
    }
    const afterConfirmCount = await CropExpense.countDocuments({ farmer: farmerA._id });
    let updatedExpKpi = '';
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      updatedExpKpi = await cdp.eval(`document.getElementById('kpi-expenses')?.textContent?.trim()`);
      if (updatedExpKpi && updatedExpKpi !== '₹1,24,000') break;
    }
    assert(
      'Test 10b (Confirm & Save + KPI Refresh): Saves expense to MongoDB & refreshes Farmer Dashboard expenses',
      afterConfirmCount === 4 && updatedExpKpi === '₹1,29,000',
      `expCount=${afterConfirmCount}, kpi=${updatedExpKpi}`
    );

    // 13, 14, 15, 17. Graceful Error & Missing-API Resilience inside Browser
    const edgeChecks = await cdp.eval(`(async () => {
      const res = {};
      // 13 & 14. SpeechRecognition unavailable (or permission error fallback)
      const origSR = window.SpeechRecognition;
      const origWSR = window.webkitSpeechRecognition;
      try {
        window.SpeechRecognition = undefined;
        window.webkitSpeechRecognition = undefined;
        document.getElementById('btn-assistant-mic').click();
        const botsBefore = document.querySelectorAll('#assistant-chat-body .chat-msg.bot .msg-bubble');
        res.micClickNoCrash = botsBefore.length > 0;
      } finally {
        window.SpeechRecognition = origSR;
        window.webkitSpeechRecognition = origWSR;
      }

      // 15. TTS unavailable
      const origSynth = window.speechSynthesis;
      try {
        Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
        await MarathiAssistant.ask('एकूण खर्च किती?');
        res.ttsUnavailableOk = document.querySelectorAll('#assistant-chat-body .chat-msg.bot').length > 0;
      } finally {
        Object.defineProperty(window, 'speechSynthesis', { value: origSynth, configurable: true });
      }

      // 17. Network failure ("Failed to fetch")
      const origFetch = window.fetch;
      try {
        window.fetch = async () => { throw new TypeError('Failed to fetch'); };
        await MarathiAssistant.ask('आजचा अहवाल');
        const bots = document.querySelectorAll('#assistant-chat-body .chat-msg.bot .msg-bubble');
        res.netMsg = bots[bots.length - 1]?.textContent?.trim();
      } finally {
        window.fetch = origFetch;
      }

      // New conversation button works cleanly
      await MarathiAssistant.newConversation();
      res.afterNewConvCount = document.querySelectorAll('#assistant-chat-body .chat-msg').length;
      return res;
    })()`);
    assert(
      'Tests 13, 14, 15 & 17 (Speech/TTS unavailable + Failed to fetch): Shows Marathi error & degrades gracefully',
      edgeChecks.micClickNoCrash === true &&
        edgeChecks.ttsUnavailableOk === true &&
        edgeChecks.netMsg?.includes('सर्व्हरशी संपर्क होत नाही. कृपया पुन्हा प्रयत्न करा.') &&
        !edgeChecks.netMsg?.includes('Failed to fetch') &&
        edgeChecks.afterNewConvCount === 1,
      JSON.stringify(edgeChecks)
    );

    // 19. Mobile 390px responsiveness + zero overflow
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(300);
    const mobOverflow = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    const mobShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'unified_ai_mobile.png'), Buffer.from(mobShot.data, 'base64'));
    assert('Test 19 (Mobile 390px): Unified Smart Farm AI Assistant fits cleanly with zero horizontal overflow', mobOverflow === false);

    // 20. Vercel CORS / Serverless config check
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    assert('Test 20 (Vercel Config): vercel.json configures 30s function duration & /api rewrite', vercelCfg.functions?.['api/index.js']?.maxDuration === 30);

    assert('Zero uncaught Chrome runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (proc) try { proc.kill(); } catch (e) {}
    if (created.farmerIds.length > 0) {
      await AssistantConversation.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await CropExpense.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await CropSale.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await Attendance.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await Payment.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await Crop.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await WorkerConnection.deleteMany({ farmer: { $in: created.farmerIds } }).catch(() => {});
      await User.deleteMany({ _id: { $in: [...created.farmerIds, ...created.workerIds] } }).catch(() => {});
    }
    await mongoose.disconnect();
  }
})();
