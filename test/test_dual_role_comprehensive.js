/**
 * Farm Ledger - Comprehensive Dual Role Authentication Verification Suite
 * Covers ALL 10 Required Test Scenarios + Browser UI Flow
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');
const Crop = require('../models/Crop');
const WorkerConnection = require('../models/WorkerConnection');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9226;
const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_farm_ledger_jwt_key_2026_dev';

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
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
    }
    return res.result?.value;
  }
  close() {
    if (this.ws) this.ws.close();
  }
}

async function run() {
  console.log('===================================================================');
  console.log('  FARM LEDGER - COMPREHENSIVE DUAL-ROLE AUTHENTICATION SUITE       ');
  console.log('===================================================================\n');

  await connectDB();
  const ts = Date.now();
  const dualEmail = `dual_user_${ts}@farmledger.com`;
  const dualPass = 'DualSecret@2026';
  let dualUserId = null;
  let createdCropId = null;
  let chromeProc = null;
  let cdp = null;

  try {
    // 1. Existing Farmer login
    const farmerLoginRes = await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'farmer@farmledger.com', password: 'password123' }),
    });
    const farmerLogin = await farmerLoginRes.json();
    assert(
      '1. Existing Farmer login opens Farmer role directly',
      farmerLoginRes.status === 200 && farmerLogin.user.role === 'farmer' && !farmerLogin.requiresRoleSelection && farmerLogin.redirectTo === '/#/farmer-dashboard'
    );

    // 2. Existing Worker login
    const workerLoginRes = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ramesh@farmledger.com', password: 'password123' }),
    });
    const workerLogin = await workerLoginRes.json();
    assert(
      '2. Existing Worker login opens Worker role directly',
      workerLoginRes.status === 200 && workerLogin.user.role === 'worker' && !workerLogin.requiresRoleSelection && workerLogin.redirectTo === '/#/worker-dashboard'
    );

    // 3. Same user with both roles (register Farmer, then enable Worker using SAME email & password without duplicate user)
    const regFarmerRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dual Farmer Worker',
        email: dualEmail,
        password: dualPass,
        confirmPassword: dualPass,
        role: 'farmer',
        farmName: 'Dual Agro Estate',
      }),
    });
    const regFarmer = await regFarmerRes.json();
    dualUserId = regFarmer.user.id;
    assert('3a. Initial Farmer registration succeeds cleanly', regFarmerRes.status === 201 && regFarmer.user.role === 'farmer');

    // Wrong password attempt to claim second role must fail
    const badUpgradeRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker',
        email: dualEmail,
        password: 'WrongPassword123',
        role: 'worker',
      }),
    });
    assert('3b. Adding second role with wrong password rejected (400)', badUpgradeRes.status === 400);

    // Correct same email & password adds Worker role in-place without duplicate document
    const regWorkerUpgradeRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dual Farmer Worker',
        email: dualEmail,
        password: dualPass,
        confirmPassword: dualPass,
        role: 'worker',
        specialization: 'Tractor & Sprayer',
      }),
    });
    const regUpgrade = await regWorkerUpgradeRes.json();
    const userCount = await User.countDocuments({ email: dualEmail });
    assert(
      '3c. Same user upgraded to dual-role with zero duplicate User documents',
      regWorkerUpgradeRes.status === 200 && userCount === 1 && regUpgrade.requiresRoleSelection === true && Array.isArray(regUpgrade.roles) && regUpgrade.roles.includes('farmer') && regUpgrade.roles.includes('worker')
    );

    // 4 & 5. API role switching Farmer <-> Worker without logging in again
    const dualLoginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: dualEmail, password: dualPass }),
    });
    const dualLogin = await dualLoginRes.json();
    assert(
      '3d. Dual-role login prompts Role Selection without default Farmer redirect',
      dualLoginRes.status === 200 && dualLogin.requiresRoleSelection === true && dualLogin.redirectTo === '/#/select-role'
    );

    const switchToFarmerRes = await fetch(`${BASE_URL}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dualLogin.token}` },
      body: JSON.stringify({ role: 'farmer' }),
    });
    const asFarmer = await switchToFarmerRes.json();
    assert(
      '4a. Dual-role selects Farmer role without re-login',
      switchToFarmerRes.status === 200 && asFarmer.role === 'farmer' && jwt.verify(asFarmer.token, JWT_SECRET).role === 'farmer'
    );

    const switchToWorkerRes = await fetch(`${BASE_URL}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asFarmer.token}` },
      body: JSON.stringify({ role: 'worker' }),
    });
    const asWorker = await switchToWorkerRes.json();
    assert(
      '4b. Farmer-to-Worker switch works using existing session token',
      switchToWorkerRes.status === 200 && asWorker.role === 'worker' && jwt.verify(asWorker.token, JWT_SECRET).role === 'worker'
    );

    const backToFarmerRes = await fetch(`${BASE_URL}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asWorker.token}` },
      body: JSON.stringify({ role: 'farmer' }),
    });
    const backToFarmer = await backToFarmerRes.json();
    assert(
      '5. Worker-to-Farmer switch works using existing session token',
      backToFarmerRes.status === 200 && backToFarmer.role === 'farmer'
    );

    // 6. Invalid credentials
    const invalidRes = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: dualEmail, password: 'WrongPassword!' }),
    });
    assert('6. Invalid credentials rejected (401)', invalidRes.status === 401);

    // 7. Unauthorized dashboard access
    const farmerOnWorkerPortal = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'farmer@farmledger.com', password: 'password123' }),
    });
    const singleEscalate = await fetch(`${BASE_URL}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workerLogin.token}` },
      body: JSON.stringify({ role: 'farmer' }),
    });
    const farmerScopeBlockedWhenWorker = await fetch(`${BASE_URL}/api/farmer/dashboard-summary`, {
      headers: { Authorization: `Bearer ${asWorker.token}` },
    });
    const workerScopeBlockedWhenFarmer = await fetch(`${BASE_URL}/api/worker/farmers`, {
      headers: { Authorization: `Bearer ${asFarmer.token}` },
    });
    assert(
      '7. Unauthorized portal/dashboard access strictly blocked (403)',
      farmerOnWorkerPortal.status === 403 &&
      singleEscalate.status === 403 &&
      farmerScopeBlockedWhenWorker.status === 403 &&
      workerScopeBlockedWhenFarmer.status === 403
    );

    // 8. Farmer-wise data isolation
    const createCropRes = await fetch(`${BASE_URL}/api/farmer/crops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asFarmer.token}` },
      body: JSON.stringify({ cropName: `Dual Isolation Crop ${ts}`, status: 'growing', areaAcres: 3 }),
    });
    const createdCropData = await createCropRes.json();
    createdCropId = createdCropData.crop?._id;
    const farmerACropsRes = await fetch(`${BASE_URL}/api/farmer/crops`, {
      headers: { Authorization: `Bearer ${farmerLogin.token}` },
    });
    const farmerACrops = await farmerACropsRes.json();
    const dualCropsRes = await fetch(`${BASE_URL}/api/farmer/crops`, {
      headers: { Authorization: `Bearer ${asFarmer.token}` },
    });
    const dualCrops = await dualCropsRes.json();
    const leakedToOtherFarmer = (farmerACrops.crops || []).some((c) => c._id === createdCropId);
    const leakedFromOtherFarmer = (dualCrops.crops || []).some((c) => c.farmer !== dualUserId);
    assert(
      '8. Strict Farmer-wise data isolation maintained',
      createCropRes.status === 201 && !leakedToOtherFarmer && !leakedFromOtherFarmer
    );

    // 9. Existing Worker invitations support Dual-Role user too
    const searchDualAsWorkerRes = await fetch(`${BASE_URL}/api/farmer/workers/search?query=${encodeURIComponent(dualEmail)}`, {
      headers: { Authorization: `Bearer ${farmerLogin.token}` },
    });
    const searchDualData = await searchDualAsWorkerRes.json();
    const inviteRes = await fetch(`${BASE_URL}/api/farmer/workers/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${farmerLogin.token}` },
      body: JSON.stringify({ email: dualEmail, dailyWageRate: 600, specialization: 'Spraying' }),
    });
    const inviteData = await inviteRes.json();
    const workerPendingRes = await fetch(`${BASE_URL}/api/worker/invitations`, {
      headers: { Authorization: `Bearer ${asWorker.token}` },
    });
    const workerPendingData = await workerPendingRes.json();
    const pendingInvite = (workerPendingData.invitations || []).find((p) => p.connectionId === inviteData.connection?._id);
    const acceptInviteRes = await fetch(`${BASE_URL}/api/worker/invitations/${inviteData.connection?._id}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asWorker.token}` },
    });
    assert(
      '9. Existing Worker invitation search, invite & accept work for Dual-Role user',
      searchDualAsWorkerRes.status === 200 &&
      (searchDualData.workers || []).length >= 1 &&
      inviteRes.status === 201 &&
      Boolean(pendingInvite) &&
      acceptInviteRes.status === 200
    );

    // 10. Existing core endpoints (weather, summary) remain operational
    const weatherRes = await fetch(`${BASE_URL}/api/farmer/weather`, {
      headers: { Authorization: `Bearer ${farmerLogin.token}` },
    });
    const summaryRes = await fetch(`${BASE_URL}/api/farmer/dashboard-summary`, {
      headers: { Authorization: `Bearer ${asFarmer.token}` },
    });
    assert('10. Existing Farmer Weather & Dashboard Summary APIs return 200', weatherRes.status === 200 && summaryRes.status === 200);

    // Browser E2E Verification: Dual-Role Role Selection Screen & Switching Farmer <-> Worker without re-login
    console.log('\n--- Browser E2E: Role Selection & Live Farmer <-> Worker Switching ---');
    chromeProc = spawn(CHROME_PATH, [
      '--headless',
      '--disable-gpu',
      `--remote-debugging-port=${DEBUG_PORT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1440,900',
      `${BASE_URL}/`,
    ], { stdio: 'ignore' });

    let wsUrl = null;
    for (let i = 0; i < 25; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`);
        const pages = await res.json();
        if (pages.length > 0 && pages[0].webSocketDebuggerUrl) {
          wsUrl = pages[0].webSocketDebuggerUrl;
          break;
        }
      } catch (e) {}
      await sleep(250);
    }
    if (!wsUrl) throw new Error('Chrome CDP unavailable');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      try {
        const ready = await cdp.eval(`document.readyState === 'complete' && Boolean(document.getElementById('btn-select-role-farmer'))`);
        if (ready) break;
      } catch (e) {}
    }

    // Login with Dual-role account via UI
    await cdp.eval(`
      (() => {
        localStorage.clear();
        document.getElementById('tab-role-farmer').click();
        document.getElementById('login-email').value = ${JSON.stringify(dualEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(dualPass)};
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let roleSelectUi = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      roleSelectUi = await cdp.eval(`({
        display: document.getElementById('view-role-select').style.display,
        hash: window.location.hash,
        farmerBtnText: document.getElementById('btn-select-role-farmer').innerText,
        workerBtnText: document.getElementById('btn-select-role-worker').innerText,
      })`);
      if (roleSelectUi.display === 'flex' && roleSelectUi.hash === '#/select-role') break;
    }
    assert(
      'UI Dual-role Login opens Role Selection screen with Continue as Farmer & Continue as Worker',
      roleSelectUi.display === 'flex' &&
      roleSelectUi.hash === '#/select-role' &&
      roleSelectUi.farmerBtnText.includes('Continue as Farmer') &&
      roleSelectUi.workerBtnText.includes('Continue as Worker')
    );

    // Choose Continue as Farmer
    await cdp.eval(`document.getElementById('btn-select-role-farmer').click();`);
    let inFarmerUi = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      inFarmerUi = await cdp.eval(`({
        farmerDisplay: document.getElementById('view-farmer').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        hash: window.location.hash,
      })`);
      if (inFarmerUi.farmerDisplay === 'flex' && inFarmerUi.hash === '#/farmer-dashboard') break;
    }
    assert('UI Dual-role Continue as Farmer opens Farmer Dashboard', inFarmerUi.farmerDisplay === 'flex' && inFarmerUi.workerDisplay === 'none' && inFarmerUi.hash === '#/farmer-dashboard');

    // Switch Farmer -> Worker without logging in again (via #/select-role)
    await cdp.eval(`window.location.hash = '#/select-role';`);
    let backToSelectUi = null;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      backToSelectUi = await cdp.eval(`document.getElementById('view-role-select').style.display`);
      if (backToSelectUi === 'flex') break;
    }
    await cdp.eval(`document.getElementById('btn-select-role-worker').click();`);
    let inWorkerUi = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      inWorkerUi = await cdp.eval(`({
        workerDisplay: document.getElementById('view-worker').style.display,
        farmerDisplay: document.getElementById('view-farmer').style.display,
        hash: window.location.hash,
      })`);
      if (inWorkerUi.workerDisplay === 'flex' && inWorkerUi.hash === '#/worker-dashboard') break;
    }
    assert(
      'UI Farmer-to-Worker switch without re-login opens Worker Dashboard',
      backToSelectUi === 'flex' && inWorkerUi.workerDisplay === 'flex' && inWorkerUi.farmerDisplay === 'none' && inWorkerUi.hash === '#/worker-dashboard'
    );

    // Switch Worker -> Farmer without logging in again
    await cdp.eval(`App.switchRole('farmer');`);
    let backInFarmerUi = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      backInFarmerUi = await cdp.eval(`({
        farmerDisplay: document.getElementById('view-farmer').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        hash: window.location.hash,
      })`);
      if (backInFarmerUi.farmerDisplay === 'flex' && backInFarmerUi.hash === '#/farmer-dashboard') break;
    }
    assert(
      'UI Worker-to-Farmer switch without re-login opens Farmer Dashboard',
      backInFarmerUi.farmerDisplay === 'flex' && backInFarmerUi.workerDisplay === 'none' && backInFarmerUi.hash === '#/farmer-dashboard'
    );

    assert('Zero uncaught browser runtime exceptions', cdp.exceptions.length === 0, `${cdp.exceptions.length} exceptions`);
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill();
    if (createdCropId) await Crop.deleteMany({ _id: createdCropId });
    if (dualUserId) {
      await WorkerConnection.deleteMany({ $or: [{ worker: dualUserId }, { farmer: dualUserId }] });
      await User.deleteMany({ _id: dualUserId });
    }
  }

  console.log('\n===================================================================');
  console.log(`  Summary: ${passed} Passed / ${failed} Failed`);
  console.log('===================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
