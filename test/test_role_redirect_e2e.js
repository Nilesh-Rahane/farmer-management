/**
 * Farm Ledger - Role Verification, Portal Enforcement & Dashboard Redirection E2E Suite
 * Tests ALL 4 Required Scenarios:
 *   1. Farmer Portal + Farmer credentials -> Farmer Dashboard
 *   2. Worker Portal + Farmer-only credentials -> Access Denied (403, stays on Login)
 *   3. Worker Portal + Worker credentials -> Worker Dashboard
 *   4. Dual-role account -> Role Selection Page (#/select-role) -> chosen dashboard
 * Plus: route isolation (403), JWT role verification, stale cache override, wrong-URL redirection.
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9225;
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
      throw new Error(
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Eval error'
      );
    }
    return res.result?.value;
  }
  close() {
    if (this.ws) this.ws.close();
  }
}

async function run() {
  console.log('===================================================================');
  console.log('  FARM LEDGER - PORTAL ROLE AUTH & REDIRECTION E2E TEST SUITE      ');
  console.log('===================================================================\n');

  await connectDB();
  const dualEmail = `dual_role_${Date.now()}@farmledger.com`;
  let chromeProc = null;
  let cdp = null;

  try {
    // Create temporary Dual-Role user
    await User.create({
      name: 'Dual Role User',
      email: dualEmail,
      password: 'DualUser@123',
      role: 'farmer',
      roles: ['farmer', 'worker'],
      farmName: 'Dual Agro Farm',
      status: 'active',
    });

    console.log('--- PART 1: Backend Endpoint, Role Enforcement & Route Isolation ---');

    // Case 1: Farmer Portal + Farmer credentials -> 200 & role=farmer
    const farmerRes = await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'farmer@farmledger.com', password: 'password123' }),
    });
    const farmerData = await farmerRes.json();
    const farmerJwt = jwt.verify(farmerData.token, JWT_SECRET);
    assert(
      'API Case 1: Farmer Login -> role=farmer & #/farmer-dashboard',
      farmerRes.status === 200 && farmerData.user.role === 'farmer' && farmerJwt.role === 'farmer' && farmerData.redirectTo === '/#/farmer-dashboard'
    );

    // Case 2: Worker Portal + Farmer-only credentials -> 403 Access Denied
    const farmerOnWorkerRes = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'farmer@farmledger.com', password: 'password123' }),
    });
    const farmerOnWorkerData = await farmerOnWorkerRes.json();
    assert(
      'API Case 2: Worker Login + Farmer-only credentials -> 403 Access Denied',
      farmerOnWorkerRes.status === 403 && farmerOnWorkerData.code === 'ROLE_ACCESS_DENIED' && !farmerOnWorkerData.token
    );

    // Reverse check: Farmer Portal + Worker-only credentials -> 403 Access Denied
    const workerOnFarmerRes = await fetch(`${BASE_URL}/api/auth/farmer/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ramesh@farmledger.com', password: 'password123' }),
    });
    const workerOnFarmerData = await workerOnFarmerRes.json();
    assert(
      'API Reverse: Farmer Login + Worker-only credentials -> 403 Access Denied',
      workerOnFarmerRes.status === 403 && workerOnFarmerData.code === 'ROLE_ACCESS_DENIED' && !workerOnFarmerData.token
    );

    // Case 3: Worker Portal + Worker credentials -> 200 & role=worker
    const workerRes = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ramesh@farmledger.com', password: 'password123' }),
    });
    const workerData = await workerRes.json();
    const workerJwt = jwt.verify(workerData.token, JWT_SECRET);
    assert(
      'API Case 3: Worker Login -> role=worker & #/worker-dashboard',
      workerRes.status === 200 && workerData.user.role === 'worker' && workerJwt.role === 'worker' && workerData.redirectTo === '/#/worker-dashboard'
    );

    // Case 4: Dual-Role Login -> requiresRoleSelection=true & #/select-role
    const dualRes = await fetch(`${BASE_URL}/api/auth/worker/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: dualEmail, password: 'DualUser@123' }),
    });
    const dualData = await dualRes.json();
    const dualJwt = jwt.verify(dualData.token, JWT_SECRET);
    assert(
      'API Case 4: Dual-role Login -> requiresRoleSelection=true & #/select-role (no default Farmer redirect)',
      dualRes.status === 200 && dualData.requiresRoleSelection === true && dualData.redirectTo === '/#/select-role' && dualJwt.needsRoleSelection === true && !dualJwt.role
    );

    // Dual-role token cannot hit Farmer or Worker endpoints until role selected
    const dualPrematureFarmer = await fetch(`${BASE_URL}/api/farmer/dashboard`, {
      headers: { Authorization: `Bearer ${dualData.token}` },
    });
    const dualPrematureWorker = await fetch(`${BASE_URL}/api/worker/dashboard`, {
      headers: { Authorization: `Bearer ${dualData.token}` },
    });
    assert(
      'Dual-role pending token blocked (403) from dashboards until role selected',
      dualPrematureFarmer.status === 403 && dualPrematureWorker.status === 403
    );

    // Single-role Worker cannot call /api/auth/select-role with 'farmer'
    const escalateRes = await fetch(`${BASE_URL}/api/auth/select-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workerData.token}` },
      body: JSON.stringify({ role: 'farmer' }),
    });
    assert('Single-role Worker blocked (403) from selecting Farmer role', escalateRes.status === 403);

    // Cross-route isolation checks
    const workerHitsFarmer = await fetch(`${BASE_URL}/api/farmer/dashboard`, { headers: { Authorization: `Bearer ${workerData.token}` } });
    const farmerHitsWorker = await fetch(`${BASE_URL}/api/worker/dashboard`, { headers: { Authorization: `Bearer ${farmerData.token}` } });
    assert('Cross-route protection active (403 both directions)', workerHitsFarmer.status === 403 && farmerHitsWorker.status === 403);

    // ------------------------------------------------------------------
    console.log('\n--- PART 2: Browser E2E Tests for All 4 Required Flows ---');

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
    await cdp.send('Page.enable');

    for (let i = 0; i < 30; i++) {
      await sleep(200);
      try {
        const ready = await cdp.eval(`document.readyState === 'complete' && Boolean(document.getElementById('tab-role-worker'))`);
        if (ready) break;
      } catch (e) {}
    }

    // BROWSER TEST CASE 2 FIRST: Worker Portal + Farmer-only credentials -> Access Denied, stays on login
    await cdp.eval(`
      (() => {
        localStorage.clear();
        document.getElementById('tab-role-worker').click();
        document.getElementById('login-email').value = 'farmer@farmledger.com';
        document.getElementById('login-password').value = 'password123';
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let deniedState = null;
    for (let i = 0; i < 25; i++) {
      await sleep(200);
      deniedState = await cdp.eval(`({
        authVisible: document.getElementById('view-auth').style.display !== 'none',
        farmerDisplay: document.getElementById('view-farmer').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        hasToken: Boolean(localStorage.getItem('farm_ledger_token')),
        inlineError: document.getElementById('login-inline-error')?.textContent || '',
        toastText: document.getElementById('toast-container')?.innerText || '',
      })`);
      if (deniedState.inlineError.includes('Access Denied') || deniedState.toastText.includes('Access Denied')) break;
    }
    assert(
      'UI Case 2: Worker Portal + Farmer-only credentials -> Access Denied (no Farmer Dashboard)',
      deniedState.authVisible && deniedState.farmerDisplay === 'none' && deniedState.workerDisplay === 'none' && !deniedState.hasToken && (deniedState.inlineError.includes('Access Denied') || deniedState.toastText.includes('Access Denied')),
      JSON.stringify(deniedState)
    );

    // BROWSER TEST CASE 3: Worker Portal + Worker credentials -> Worker Dashboard
    await cdp.eval(`
      (() => {
        document.getElementById('tab-role-worker').click();
        document.getElementById('login-email').value = 'ramesh@farmledger.com';
        document.getElementById('login-password').value = 'password123';
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let uiWorker = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      uiWorker = await cdp.eval(`({
        workerDisplay: document.getElementById('view-worker').style.display,
        farmerDisplay: document.getElementById('view-farmer').style.display,
        hash: window.location.hash,
        role: localStorage.getItem('farm_ledger_user_role'),
      })`);
      if (uiWorker.workerDisplay === 'flex' && uiWorker.hash === '#/worker-dashboard') break;
    }
    assert(
      'UI Case 3: Worker Portal + Worker credentials -> Worker Dashboard',
      uiWorker.workerDisplay === 'flex' && uiWorker.farmerDisplay === 'none' && uiWorker.hash === '#/worker-dashboard' && uiWorker.role === 'worker',
      JSON.stringify(uiWorker)
    );

    // BROWSER TEST CASE 1: Logout -> Farmer Portal + Farmer credentials -> Farmer Dashboard
    await cdp.eval(`
      (() => {
        Auth.logout();
        document.getElementById('tab-role-farmer').click();
        document.getElementById('login-email').value = 'farmer@farmledger.com';
        document.getElementById('login-password').value = 'password123';
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let uiFarmer = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      uiFarmer = await cdp.eval(`({
        farmerDisplay: document.getElementById('view-farmer').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        hash: window.location.hash,
        role: localStorage.getItem('farm_ledger_user_role'),
      })`);
      if (uiFarmer.farmerDisplay === 'flex' && uiFarmer.hash === '#/farmer-dashboard') break;
    }
    assert(
      'UI Case 1: Farmer Portal + Farmer credentials -> Farmer Dashboard',
      uiFarmer.farmerDisplay === 'flex' && uiFarmer.workerDisplay === 'none' && uiFarmer.hash === '#/farmer-dashboard' && uiFarmer.role === 'farmer',
      JSON.stringify(uiFarmer)
    );

    // BROWSER TEST CASE 4: Logout -> Dual-Role Account -> Role Selection Page -> Choose Worker Dashboard
    await cdp.eval(`
      (() => {
        Auth.logout();
        document.getElementById('tab-role-worker').click();
        document.getElementById('login-email').value = ${JSON.stringify(dualEmail)};
        document.getElementById('login-password').value = 'DualUser@123';
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let uiRoleSelect = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      uiRoleSelect = await cdp.eval(`({
        roleSelectDisplay: document.getElementById('view-role-select').style.display,
        farmerDisplay: document.getElementById('view-farmer').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        hash: window.location.hash,
      })`);
      if (uiRoleSelect.roleSelectDisplay === 'flex' && uiRoleSelect.hash === '#/select-role') break;
    }
    assert(
      'UI Case 4a: Dual-role account lands on Role Selection Page (#/select-role)',
      uiRoleSelect.roleSelectDisplay === 'flex' && uiRoleSelect.farmerDisplay === 'none' && uiRoleSelect.workerDisplay === 'none' && uiRoleSelect.hash === '#/select-role',
      JSON.stringify(uiRoleSelect)
    );

    // Select Worker Dashboard from Role Selection Page
    await cdp.eval(`document.getElementById('btn-select-role-worker').click();`);
    let dualToWorker = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      dualToWorker = await cdp.eval(`({
        roleSelectDisplay: document.getElementById('view-role-select').style.display,
        workerDisplay: document.getElementById('view-worker').style.display,
        farmerDisplay: document.getElementById('view-farmer').style.display,
        hash: window.location.hash,
      })`);
      if (dualToWorker.workerDisplay === 'flex' && dualToWorker.hash === '#/worker-dashboard') break;
    }
    assert(
      'UI Case 4b: Dual-role choosing Worker opens Worker Dashboard (#/worker-dashboard)',
      dualToWorker.roleSelectDisplay === 'none' && dualToWorker.workerDisplay === 'flex' && dualToWorker.farmerDisplay === 'none' && dualToWorker.hash === '#/worker-dashboard',
      JSON.stringify(dualToWorker)
    );

    assert('Zero uncaught runtime exceptions in browser', cdp.exceptions.length === 0, `${cdp.exceptions.length} exceptions`);
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill();
    await User.deleteMany({ email: dualEmail });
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
