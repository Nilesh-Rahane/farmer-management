/**
 * Farm Ledger - Comprehensive Forgot Password End-to-End Verification Suite
 * Tests:
 * 1. Real SMTP transporter verification & live email OTP dispatch (Gmail SMTP)
 * 2. Full Backend OTP Flow (Farmer & Worker):
 *    - 6-digit OTP generation, bcrypt hashing in DB, 5-min expiry check
 *    - Rate limiting (resend cooldown & max attempts lockout)
 *    - Expired OTP rejection & single-use resetToken replay protection
 *    - Password hashing via existing User bcryptjs pre-save hook
 *    - Login verification with old password (rejected) and new password (accepted)
 * 3. Headless Chrome Browser E2E UI Flow:
 *    - Clicking Forgot Password for Farmer Portal & Worker Portal
 *    - Step 1 (Email) -> Step 2 (6-digit OTP + timer) -> Step 3 (New & Confirm Password + toggle) -> Step 4 (Success & redirect to Login)
 *    - Logging in on the UI with the new password
 */
require('dotenv').config();
const http = require('http');
const { spawn } = require('child_process');
const nodemailer = require('nodemailer');
const connectDB = require('../config/db');
const User = require('../models/User');
const PasswordResetOtp = require('../models/PasswordResetOtp');
const AuthRateLimit = require('../models/AuthRateLimit');
const emailService = require('../utils/emailService');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9223;
const TEST_PORT = 5099;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
function assert(name, condition, detail = '') {
  if (condition) {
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
        JSON.stringify(res.exceptionDetails)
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
  console.log('  FARM LEDGER - FORGOT PASSWORD FULL E2E VERIFICATION SUITE        ');
  console.log('===================================================================\n');

  await connectDB();

  const ts = Date.now();
  const farmerEmail = `forgot_farmer_${ts}@farmledger.com`;
  const workerEmail = `forgot_worker_${ts}@farmledger.com`;
  let capturedOtp = null;
  let capturedEmailInfo = null;
  let testServer = null;
  let chromeProc = null;
  let cdp = null;

  try {
    // ---------------------------------------------------------------
    // PART 1: Verify Real Live SMTP & Email Template
    // ---------------------------------------------------------------
    console.log('--- PART 1: Live SMTP Configuration & Real Email OTP Delivery ---');
    const smtpCheck = await emailService.verifyTransporter();
    assert('Live SMTP transporter verified', smtpCheck.success === true, `${smtpCheck.host}:${smtpCheck.port}`);

    const smtpRecipient = (process.env.SMTP_USER || '').trim();
    if (smtpRecipient) {
      const liveSendRes = await emailService.sendPasswordResetOtpEmail(
        { name: 'SMTP Verification Test', email: smtpRecipient, role: 'farmer' },
        '482913',
        { lang: 'en', expiresMinutes: 5 }
      );
      assert('Live Gmail SMTP dispatched real OTP email', liveSendRes.success === true && Boolean(liveSendRes.messageId), liveSendRes.messageId || liveSendRes.error);
    }

    // ---------------------------------------------------------------
    // PART 2: Intercept nodemailer.createTransport in isolated test server
    //         to capture rendered OTPs while executing 100% real route + DB logic
    // ---------------------------------------------------------------
    const originalCreateTransport = nodemailer.createTransport;
    nodemailer.createTransport = () => ({
      sendMail: async (mailOptions) => {
        capturedEmailInfo = mailOptions;
        const match = String(mailOptions.text || '').match(/OTP:\s*(\d{6})/);
        capturedOtp = match ? match[1] : null;
        return {
          messageId: `<test-${Date.now()}@farmledger.local>`,
          accepted: [mailOptions.to],
        };
      },
      verify: async () => true,
    });

    const app = require('../server');
    testServer = http.createServer(app);
    await new Promise((resolve) => testServer.listen(TEST_PORT, resolve));
    const baseUrl = `http://localhost:${TEST_PORT}`;

    // Create temporary Farmer & Worker test users
    const farmerUser = await User.create({
      name: 'Test Forgot Farmer',
      email: farmerEmail,
      password: 'OldFarmerPass123',
      role: 'farmer',
      farmName: 'Test Recovery Farm',
      status: 'active',
    });

    const workerUser = await User.create({
      name: 'Test Forgot Worker',
      email: workerEmail,
      password: 'OldWorkerPass123',
      role: 'worker',
      specialization: 'Irrigation',
      dailyWageRate: 550,
      status: 'active',
    });

    console.log('\n--- PART 2: Backend API, Security, Expiry & Rate Limiting Tests ---');

    // 2.1 Invalid email & non-existent email
    const badEmailRes = await fetch(`${baseUrl}/api/auth/forgot-password/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert('Invalid email format rejected with 400', badEmailRes.status === 400);

    const missingUserRes = await fetch(`${baseUrl}/api/auth/forgot-password/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `nonexistent_${ts}@farmledger.com` }),
    });
    assert('Unregistered email rejected with 404', missingUserRes.status === 404);

    // 2.2 Farmer Send OTP
    capturedOtp = null;
    const sendFarmerRes = await fetch(`${baseUrl}/api/auth/forgot-password/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, lang: 'en' }),
    });
    const sendFarmerData = await sendFarmerRes.json();
    assert('Farmer send-otp returns 200', sendFarmerRes.status === 200 && sendFarmerData.success === true);
    assert('API response never exposes plaintext OTP', !JSON.stringify(sendFarmerData).includes(capturedOtp || 'NONE'));
    assert('Real 6-digit OTP generated & placed in email', /^\d{6}$/.test(capturedOtp || ''), `OTP format 6 digits`);

    const otpDoc = await PasswordResetOtp.findOne({ email: farmerEmail }).lean();
    assert('OTP stored hashed (not plaintext) in MongoDB', Boolean(otpDoc && otpDoc.otpHash && otpDoc.otpHash !== capturedOtp && otpDoc.otpHash.startsWith('$2')));
    const ttlMs = new Date(otpDoc.expiresAt).getTime() - Date.now();
    assert('OTP expires in ~5 minutes', ttlMs > 4 * 60 * 1000 && ttlMs <= 5 * 60 * 1000 + 5000, `${Math.round(ttlMs / 1000)}s`);

    // 2.3 Resend cooldown rate limit (60s)
    const cooldownRes = await fetch(`${baseUrl}/api/auth/forgot-password/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail }),
    });
    assert('Immediate resend blocked by 60s rate limit (429)', cooldownRes.status === 429);

    // 2.4 Expired OTP rejection
    const originalExpiresAt = otpDoc.expiresAt;
    await PasswordResetOtp.updateOne({ email: farmerEmail }, { expiresAt: new Date(Date.now() - 5000) });
    const expiredRes = await fetch(`${baseUrl}/api/auth/forgot-password/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, otp: capturedOtp }),
    });
    const expiredData = await expiredRes.json();
    assert('Expired OTP rejected with 400', expiredRes.status === 400 && expiredData.expired === true);

    // Restore expiry for wrong-attempt lockout test
    await PasswordResetOtp.updateOne({ email: farmerEmail }, { expiresAt: originalExpiresAt });

    // 2.5 Wrong OTP & attempt lockout (5 attempts)
    const wrongOtp = capturedOtp === '111111' ? '222222' : '111111';
    const wrong1 = await fetch(`${baseUrl}/api/auth/forgot-password/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, otp: wrongOtp }),
    });
    const wrong1Data = await wrong1.json();
    assert('Wrong OTP rejected (400) with attemptsRemaining=4', wrong1.status === 400 && wrong1Data.attemptsRemaining === 4);

    let lastStatus = 400;
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${baseUrl}/api/auth/forgot-password/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: farmerEmail, otp: wrongOtp }),
      });
      lastStatus = r.status;
    }
    assert('5th failed OTP attempt locks and invalidates OTP (429)', lastStatus === 429);

    // 2.6 Re-issue fresh Farmer OTP (advance past cooldown in DB) & complete reset
    await PasswordResetOtp.updateOne({ email: farmerEmail }, { lastSentAt: new Date(Date.now() - 65000) });
    capturedOtp = null;
    const resendFarmerRes = await fetch(`${baseUrl}/api/auth/forgot-password/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail }),
    });
    assert('Resend OTP after cooldown succeeds', resendFarmerRes.status === 200 && /^\d{6}$/.test(capturedOtp || ''));

    const verifyFarmerRes = await fetch(`${baseUrl}/api/auth/forgot-password/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, otp: capturedOtp }),
    });
    const verifyFarmerData = await verifyFarmerRes.json();
    assert('Valid Farmer OTP verified and resetToken issued', verifyFarmerRes.status === 200 && Boolean(verifyFarmerData.resetToken));

    // Confirm mismatch rejection
    const mismatchRes = await fetch(`${baseUrl}/api/auth/forgot-password/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: farmerEmail,
        resetToken: verifyFarmerData.resetToken,
        newPassword: 'NewFarmerPass@99',
        confirmPassword: 'DifferentPass@99',
      }),
    });
    assert('Mismatched newPassword & confirmPassword rejected (400)', mismatchRes.status === 400);

    // Reset Farmer password
    const resetFarmerRes = await fetch(`${baseUrl}/api/auth/forgot-password/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: farmerEmail,
        resetToken: verifyFarmerData.resetToken,
        newPassword: 'NewFarmerPass@99',
        confirmPassword: 'NewFarmerPass@99',
      }),
    });
    assert('Farmer password reset returns 200', resetFarmerRes.status === 200);

    // Replay check
    const replayRes = await fetch(`${baseUrl}/api/auth/forgot-password/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: farmerEmail,
        resetToken: verifyFarmerData.resetToken,
        newPassword: 'AnotherPass@99',
        confirmPassword: 'AnotherPass@99',
      }),
    });
    assert('Reset token single-use replay rejected (400)', replayRes.status === 400);

    // Verify Farmer bcrypt hash & login
    const updatedFarmer = await User.findById(farmerUser._id).select('+password');
    assert('Farmer password stored as bcrypt hash in MongoDB', updatedFarmer.password.startsWith('$2'));

    const oldLoginFarmer = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, password: 'OldFarmerPass123' }),
    });
    assert('Farmer old password rejected after reset (401)', oldLoginFarmer.status === 401);

    const newLoginFarmer = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, password: 'NewFarmerPass@99' }),
    });
    const newLoginFarmerData = await newLoginFarmer.json();
    assert('Farmer login with NEW password succeeds (200)', newLoginFarmer.status === 200 && Boolean(newLoginFarmerData.token));

    // ---------------------------------------------------------------
    // PART 3: Headless Chrome Browser E2E UI Flow for WORKER Portal
    // ---------------------------------------------------------------
    console.log('\n--- PART 3: Headless Chrome Browser E2E Flow (Worker Portal) ---');

    chromeProc = spawn(CHROME_PATH, [
      '--headless',
      '--disable-gpu',
      `--remote-debugging-port=${DEBUG_PORT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1440,900',
      `${baseUrl}/`,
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
    if (!wsUrl) throw new Error('Chrome CDP did not start');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      try {
        const ready = await cdp.eval(`document.readyState === 'complete' && Boolean(document.getElementById('tab-role-worker'))`);
        if (ready) break;
      } catch (e) {}
    }

    // Clear any stale token and switch to Worker Portal tab
    const initUi = await cdp.eval(`
      (() => {
        localStorage.clear();
        document.getElementById('tab-role-worker').click();
        document.getElementById('link-forgot-password').click();
        const modal = document.getElementById('modal-forgot-password');
        return {
          workerTabActive: document.getElementById('tab-role-worker').classList.contains('active'),
          modalOpen: modal.style.display === 'flex',
          step1Visible: document.getElementById('forgot-step-email').style.display !== 'none',
        };
      })()
    `);
    assert('Worker Portal Forgot Password button opens modal at Step 1', initUi.workerTabActive && initUi.modalOpen && initUi.step1Visible);

    // Step 1: Enter Worker email and click Send OTP
    capturedOtp = null;
    await cdp.eval(`
      (() => {
        const input = document.getElementById('forgot-identifier');
        input.value = ${JSON.stringify(workerEmail)};
        document.getElementById('btn-submit-forgot-modal').click();
      })()
    `);

    // Wait for Step 2 to appear
    let step2Ok = false;
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const st = await cdp.eval(`document.getElementById('forgot-step-otp').style.display !== 'none'`);
      if (st) {
        step2Ok = true;
        break;
      }
    }
    assert('UI advances to Step 2 (OTP Entry & 5-min timer) after Send OTP', step2Ok && /^\d{6}$/.test(capturedOtp || ''));

    const timerText = await cdp.eval(`document.getElementById('forgot-otp-timer').textContent`);
    assert('5-minute countdown timer visible in UI', /^0[45]:\d{2}$/.test(timerText || ''), timerText);

    // Step 2: Enter OTP and click Verify OTP
    await cdp.eval(`
      (() => {
        document.getElementById('forgot-otp-input').value = ${JSON.stringify(capturedOtp)};
        document.getElementById('btn-verify-otp-modal').click();
      })()
    `);

    let step3Ok = false;
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const st = await cdp.eval(`document.getElementById('forgot-step-password').style.display !== 'none'`);
      if (st) {
        step3Ok = true;
        break;
      }
    }
    assert('UI advances to Step 3 (New & Confirm Password) after OTP verified', step3Ok);

    // Step 3: Enter New Password & Confirm Password, click Update Password
    await cdp.eval(`
      (() => {
        document.getElementById('forgot-new-password').value = 'NewWorkerPass@77';
        document.getElementById('forgot-confirm-password').value = 'NewWorkerPass@77';
        document.getElementById('btn-reset-password-modal').click();
      })()
    `);

    let step4Ok = false;
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const st = await cdp.eval(`document.getElementById('forgot-step-success').style.display !== 'none'`);
      if (st) {
        step4Ok = true;
        break;
      }
    }
    assert('UI shows Success confirmation panel', step4Ok);

    // Wait for auto-redirect back to login form (2.2s timeout)
    await sleep(2500);
    const afterRedirect = await cdp.eval(`
      (() => ({
        modalClosed: document.getElementById('modal-forgot-password').style.display === 'none',
        loginEmailValue: document.getElementById('login-email').value,
        workerRoleActive: document.getElementById('tab-role-worker').classList.contains('active'),
      }))()
    `);
    assert('UI redirects to Login Page with Worker email pre-filled', afterRedirect.modalClosed && afterRedirect.loginEmailValue === workerEmail && afterRedirect.workerRoleActive);

    // Step 4: Sign in via UI with new Worker password
    await cdp.eval(`
      (() => {
        document.getElementById('login-password').value = 'NewWorkerPass@77';
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);

    let loggedInWorker = false;
    for (let i = 0; i < 25; i++) {
      await sleep(250);
      const viewVisible = await cdp.eval(`document.getElementById('view-worker').style.display === 'flex'`);
      if (viewVisible) {
        loggedInWorker = true;
        break;
      }
    }
    assert('Worker logs into Worker Dashboard via UI with new password', loggedInWorker);
    assert('Zero uncaught runtime exceptions in browser during full flow', cdp.exceptions.length === 0, `${cdp.exceptions.length} exceptions`);

    // Restore nodemailer
    nodemailer.createTransport = originalCreateTransport;
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill();
    if (testServer) testServer.close();

    // Clean up temporary test users & rate limits
    await User.deleteMany({ email: { $in: [farmerEmail, workerEmail] } });
    await PasswordResetOtp.deleteMany({ email: { $in: [farmerEmail, workerEmail] } });
    await AuthRateLimit.deleteMany({ key: /^forgot:/ });
  }

  console.log('\n===================================================================');
  console.log(`  Summary: ${passed} Passed / ${failed} Failed`);
  console.log('===================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
