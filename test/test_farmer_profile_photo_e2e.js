/**
 * Farm Ledger - Farmer Profile Photo Display & Isolation E2E Verification Suite
 * Tests backend upload/validation/GridFS/isolation APIs + headless Chrome UI on desktop & mobile.
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');
const { deleteProfilePhotoFile } = require('../utils/gridfs');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9227;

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

// Valid 1x1 transparent PNG (68 bytes)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
// Valid minimal 1x1 red PNG for testing photo replacement
const VALID_PNG_2_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

async function apiJson(endpoint, opts = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...opts,
    signal: opts.signal || AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = { raw: text };
  }
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  const ts = Date.now();
  const farmerAEmail = `photo_farmer_a_${ts}@farmledger.com`;
  const farmerBEmail = `photo_farmer_b_${ts}@farmledger.com`;
  const workerEmail = `photo_worker_${ts}@farmledger.com`;
  const password = 'TestUser@2026!';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-photo-test-'));
  const chromeProfileDir = path.join(tmpDir, 'chrome-prof');
  const testPng1Path = path.join(tmpDir, 'farmer1.png');
  const testPng2Path = path.join(tmpDir, 'farmer2.png');
  fs.writeFileSync(testPng1Path, Buffer.from(VALID_PNG_BASE64, 'base64'));
  fs.writeFileSync(testPng2Path, Buffer.from(VALID_PNG_2_BASE64, 'base64'));

  let chromeProc = null;
  let cdp = null;
  const uploadedFileIdsToCleanup = [];
  const createdUserEmails = [farmerAEmail, farmerBEmail, workerEmail];

  try {
    await connectDB();

    // Verify server health
    const health = await apiJson('/api/health');
    assert('Backend server is reachable', health.status === 200, `status=${health.status}`);

    console.log('[STEP] Seeding test users in DB...');
    // Clean up any leftover test users and seed fresh users directly
    await User.deleteMany({ email: { $in: createdUserEmails } });
    await User.create([
      {
        name: 'Aarav Patil',
        email: farmerAEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'Patil Green Farm',
        status: 'active',
      },
      {
        name: 'Baban Shinde',
        email: farmerBEmail,
        password,
        role: 'farmer',
        roles: ['farmer'],
        farmName: 'Shinde Organic Farm',
        status: 'active',
      },
      {
        name: 'Ramesh Worker',
        email: workerEmail,
        password,
        role: 'worker',
        roles: ['worker'],
        status: 'active',
      },
    ]);
    console.log('[STEP] Seeded 3 test users, logging in...');

    const regA = await apiJson('/api/auth/farmer/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerAEmail, password }),
    });
    assert('Farmer A logged in', regA.status === 200 && Boolean(regA.data?.token));

    const regB = await apiJson('/api/auth/farmer/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerBEmail, password }),
    });
    assert('Farmer B logged in', regB.status === 200 && Boolean(regB.data?.token));

    const regW = await apiJson('/api/auth/worker/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: workerEmail, password }),
    });
    assert('Worker logged in', regW.status === 200 && Boolean(regW.data?.token));

    const tokenA = regA.data.token;
    const tokenB = regB.data.token;
    const tokenW = regW.data.token;

    // ---------------------------------------------------------
    // PART 1: API VALIDATION, MAGIC BYTES, AND ISOLATION TESTS
    // ---------------------------------------------------------
    // 1a. Reject spoofed non-image file (plain text claimed as image/png)
    const spoofForm = new FormData();
    spoofForm.append('photo', new Blob([Buffer.from('not really a png image!')], { type: 'image/png' }), 'fake.png');
    const spoofRes = await apiJson('/api/farmer/profile-photo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: spoofForm,
    });
    assert('Rejects spoofed MIME/magic bytes with 400', spoofRes.status === 400, `status=${spoofRes.status}`);

    // 1b. Reject unsupported MIME type
    const txtForm = new FormData();
    txtForm.append('photo', new Blob([Buffer.from('hello world')], { type: 'text/plain' }), 'notes.txt');
    const txtRes = await apiJson('/api/farmer/profile-photo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: txtForm,
    });
    assert('Rejects disallowed MIME type with 400', txtRes.status === 400, `status=${txtRes.status}`);

    // 1c. Reject oversized file (> 5 MB)
    const bigBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(5 * 1024 * 1024 + 1024),
    ]);
    const bigForm = new FormData();
    bigForm.append('photo', new Blob([bigBuf], { type: 'image/png' }), 'huge.png');
    const bigRes = await apiJson('/api/farmer/profile-photo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: bigForm,
    });
    assert('Rejects file > 5 MB', bigRes.status === 400 || bigRes.status === 413, `status=${bigRes.status}`);

    // 1d. Reject Worker role from uploading Farmer profile photo
    const workerForm = new FormData();
    workerForm.append('photo', new Blob([Buffer.from(VALID_PNG_BASE64, 'base64')], { type: 'image/png' }), 'w.png');
    const workerUpRes = await apiJson('/api/farmer/profile-photo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenW}` },
      body: workerForm,
    });
    assert('Worker blocked from farmer profile-photo upload (403)', workerUpRes.status === 403, `status=${workerUpRes.status}`);

    // 1e. Upload valid PNG for Farmer A with Focus Face framing
    const validFormA = new FormData();
    validFormA.append('photo', new Blob([Buffer.from(VALID_PNG_BASE64, 'base64')], { type: 'image/png' }), 'aarav.png');
    validFormA.append('avatarPosition', 'center 20%');
    const upARes = await apiJson('/api/farmer/profile-photo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: validFormA,
    });
    const avatarUrlA = upARes.data?.avatar || '';
    const fileIdA = avatarUrlA.split('/').pop();
    if (fileIdA) uploadedFileIdsToCleanup.push(fileIdA);

    assert(
      'Farmer A photo upload succeeds (200)',
      upARes.status === 200 &&
        upARes.data?.success === true &&
        avatarUrlA.startsWith('/api/farmer/profile-photo/') &&
        upARes.data?.avatarPosition === 'center 20%',
      avatarUrlA
    );

    // 1f. Authenticated stream fetch by Farmer A succeeds
    const streamARes = await fetch(`${BASE_URL}${avatarUrlA}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const streamABuf = Buffer.from(await streamARes.arrayBuffer());
    assert(
      'Farmer A can fetch own photo via Bearer header (200)',
      streamARes.status === 200 &&
        streamARes.headers.get('content-type')?.includes('image/png') &&
        streamABuf.equals(Buffer.from(VALID_PNG_BASE64, 'base64'))
    );

    // 1g. Cross-farmer isolation: Farmer B CANNOT access Farmer A's photo (403)
    const crossRes = await fetch(`${BASE_URL}${avatarUrlA}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert('Farmer B receives 403 accessing Farmer A photo', crossRes.status === 403, `status=${crossRes.status}`);

    // 1h. Query string token bypass rejected (401)
    const queryTokenRes = await fetch(`${BASE_URL}${avatarUrlA}?token=${encodeURIComponent(tokenA)}`);
    assert('Query-string token rejected on profile photo route (401)', queryTokenRes.status === 401, `status=${queryTokenRes.status}`);

    // 1i. Position update API works and rejects invalid positions
    const posRes = await apiJson('/api/farmer/profile-photo/position', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ avatarPosition: 'center 75%' }),
    });
    assert('Farmer A updates avatarPosition to center 75%', posRes.status === 200 && posRes.data?.avatarPosition === 'center 75%');

    const badPosRes = await apiJson('/api/farmer/profile-photo/position', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ avatarPosition: 'left-corner-99' }),
    });
    assert('Invalid avatarPosition rejected (400)', badPosRes.status === 400);

    // 1j. Persistence check via /api/auth/me and /api/auth/login
    const meARes = await apiJson('/api/auth/me', { headers: { Authorization: `Bearer ${tokenA}` } });
    const meBRes = await apiJson('/api/auth/me', { headers: { Authorization: `Bearer ${tokenB}` } });
    assert(
      'Farmer A /me persists avatar & position while Farmer B stays empty',
      meARes.data?.user?.avatar === avatarUrlA &&
        meARes.data?.user?.avatarPosition === 'center 75%' &&
        !meBRes.data?.user?.avatar
    );

    const loginARes = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerAEmail, password, portal: 'farmer' }),
    });
    assert(
      'Farmer A fresh login payload includes avatar & avatarPosition',
      loginARes.data?.user?.avatar === avatarUrlA &&
        loginARes.data?.user?.avatarPosition === 'center 75%'
    );

    // ---------------------------------------------------------
    // PART 2: HEADLESS CHROME E2E BROWSER VERIFICATION
    // ---------------------------------------------------------
    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        `--remote-debugging-port=${DEBUG_PORT}`,
        `--user-data-dir=${chromeProfileDir}`,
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
        const listRes = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
        const targets = await listRes.json();
        const pageTarget = targets.find((t) => t.type === 'page');
        if (pageTarget?.webSocketDebuggerUrl) {
          wsUrl = pageTarget.webSocketDebuggerUrl;
          break;
        }
      } catch (e) {}
    }
    if (!wsUrl) throw new Error('Chrome DevTools target not available');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await sleep(1200);

    // Clear storage first & login as Farmer A via UI
    await cdp.eval(`localStorage.clear(); sessionStorage.clear();`);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/#/login` });
    await sleep(1200);

    await cdp.eval(`
      (function() {
        document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(password)};
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })();
    `);

    // Wait for farmer dashboard & blob avatar load
    let desktopAvatarState = null;
    for (let i = 0; i < 30; i++) {
      await sleep(350);
      desktopAvatarState = await cdp.eval(`
        (function() {
          const view = document.getElementById('view-farmer');
          const img = document.getElementById('farmer-sidebar-avatar-img');
          const wrap = document.getElementById('farmer-avatar-trigger');
          if (!view || getComputedStyle(view).display === 'none' || !img) return null;
          const wrapRect = wrap.getBoundingClientRect();
          const imgRect = img.getBoundingClientRect();
          const imgCs = getComputedStyle(img);
          const wrapCs = getComputedStyle(wrap);
          const workerAvatar = document.getElementById('worker-avatar-letter');
          return {
            src: img.src,
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            wrapWidth: Math.round(wrapRect.width),
            wrapHeight: Math.round(wrapRect.height),
            imgWidth: Math.round(imgRect.width),
            imgHeight: Math.round(imgRect.height),
            borderRadius: wrapCs.borderRadius,
            imgBorderRadius: imgCs.borderRadius,
            objectFit: imgCs.objectFit,
            objectPosition: imgCs.objectPosition,
            workerSidebarUntouched: Boolean(workerAvatar),
          };
        })();
      `);
      if (desktopAvatarState && desktopAvatarState.src.startsWith('blob:') && desktopAvatarState.naturalWidth > 0) {
        break;
      }
    }

    assert(
      'Desktop UI renders Farmer A blob photo in circular 1:1 cover frame',
      Boolean(
        desktopAvatarState &&
          desktopAvatarState.src.startsWith('blob:') &&
          desktopAvatarState.complete &&
          desktopAvatarState.naturalWidth > 0 &&
          desktopAvatarState.wrapWidth === desktopAvatarState.wrapHeight &&
          desktopAvatarState.wrapWidth >= 44 &&
          desktopAvatarState.borderRadius === '50%' &&
          desktopAvatarState.objectFit === 'cover' &&
          desktopAvatarState.objectPosition.includes('75%') &&
          desktopAvatarState.workerSidebarUntouched
      ),
      JSON.stringify(desktopAvatarState)
    );

    // Open profile photo modal via click on sidebar avatar trigger
    await cdp.eval(`document.getElementById('farmer-avatar-trigger').click();`);
    await sleep(300);

    const modalOpenState = await cdp.eval(`
      (function() {
        const modal = document.getElementById('modal-farmer-profile-photo');
        const preview = document.getElementById('farmer-photo-preview-img');
        const rect = preview.getBoundingClientRect();
        const cs = getComputedStyle(preview);
        return {
          open: modal.classList.contains('active'),
          previewWidth: Math.round(rect.width),
          previewHeight: Math.round(rect.height),
          objectFit: cs.objectFit,
          borderRadius: cs.borderRadius,
        };
      })();
    `);
    assert(
      'Profile photo modal opens with square circular preview',
      modalOpenState.open &&
        modalOpenState.previewWidth === modalOpenState.previewHeight &&
        modalOpenState.previewWidth >= 120 &&
        modalOpenState.objectFit === 'cover' &&
        modalOpenState.borderRadius === '50%',
      JSON.stringify(modalOpenState)
    );

    // Select a new photo in the file input via CDP DOM.setFileInputFiles and verify live preview BEFORE Save
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const inputNode = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '#farmer-photo-file-input',
    });
    await cdp.send('DOM.setFileInputFiles', {
      nodeId: inputNode.nodeId,
      files: [testPng2Path],
    });
    await sleep(400);

    // Click Focus Face ('center 20%') in modal
    await cdp.eval(`
      document.querySelector('#modal-farmer-profile-photo .farmer-photo-pos-btn[data-pos="center 20%"]').click();
    `);
    await sleep(200);

    const previewAfterSelect = await cdp.eval(`
      (function() {
        const preview = document.getElementById('farmer-photo-preview-img');
        return {
          srcPrefix: (preview.src || '').slice(0, 22),
          objectPosition: getComputedStyle(preview).objectPosition,
        };
      })();
    `);
    assert(
      'Live preview updates to data:image/ before Save with Focus Face framing',
      previewAfterSelect.srcPrefix.startsWith('data:image/') &&
        previewAfterSelect.objectPosition.includes('20%'),
      JSON.stringify(previewAfterSelect)
    );

    // Save uploaded photo via modal form
    const prevBlobSrc = desktopAvatarState.src;
    await cdp.eval(`document.getElementById('btn-farmer-photo-save').click();`);
    let afterSaveState = null;
    for (let i = 0; i < 25; i++) {
      await sleep(300);
      afterSaveState = await cdp.eval(`
        (function() {
          const modal = document.getElementById('modal-farmer-profile-photo');
          const img = document.getElementById('farmer-sidebar-avatar-img');
          const user = JSON.parse(localStorage.getItem('farm_ledger_user') || '{}');
          return {
            modalClosed: !modal.classList.contains('active'),
            src: img.src,
            naturalWidth: img.naturalWidth,
            objectPosition: getComputedStyle(img).objectPosition,
            avatar: user.avatar || '',
            avatarPosition: user.avatarPosition || '',
          };
        })();
      `);
      if (
        afterSaveState.modalClosed &&
        afterSaveState.src.startsWith('blob:') &&
        afterSaveState.src !== prevBlobSrc &&
        afterSaveState.naturalWidth > 0
      ) {
        break;
      }
    }
    if (afterSaveState?.avatar) {
      uploadedFileIdsToCleanup.push(afterSaveState.avatar.split('/').pop());
    }
    assert(
      'Saving new photo closes modal and immediately updates sidebar display',
      afterSaveState.modalClosed &&
        afterSaveState.src.startsWith('blob:') &&
        afterSaveState.src !== prevBlobSrc &&
        afterSaveState.naturalWidth > 0 &&
        afterSaveState.objectPosition.includes('20%'),
      JSON.stringify(afterSaveState)
    );

    // Reload page and confirm persistence
    await cdp.send('Page.reload', { ignoreCache: true });
    let reloadedState = null;
    for (let i = 0; i < 30; i++) {
      await sleep(350);
      reloadedState = await cdp.eval(`
        (function() {
          const img = document.getElementById('farmer-sidebar-avatar-img');
          if (!img) return null;
          return {
            src: img.src,
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            objectPosition: getComputedStyle(img).objectPosition,
          };
        })();
      `);
      if (reloadedState && reloadedState.src.startsWith('blob:') && reloadedState.naturalWidth > 0) break;
    }
    assert(
      'Profile photo & framing persist after page refresh',
      Boolean(
        reloadedState &&
          reloadedState.src.startsWith('blob:') &&
          reloadedState.naturalWidth > 0 &&
          reloadedState.objectPosition.includes('20%')
      ),
      JSON.stringify(reloadedState)
    );

    // Mobile viewport check (390x844) while authenticated as Farmer A
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(300);
    await cdp.eval(`
      (function() {
        const sb = document.getElementById('farmer-sidebar');
        if (sb) sb.classList.add('open');
      })();
    `);
    await sleep(300);

    const mobileAvatarState = await cdp.eval(`
      (function() {
        const wrap = document.getElementById('farmer-avatar-trigger');
        const img = document.getElementById('farmer-sidebar-avatar-img');
        const wrapRect = wrap.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();
        return {
          wrapWidth: Math.round(wrapRect.width),
          wrapHeight: Math.round(wrapRect.height),
          imgWidth: Math.round(imgRect.width),
          imgHeight: Math.round(imgRect.height),
          objectFit: getComputedStyle(img).objectFit,
          borderRadius: getComputedStyle(wrap).borderRadius,
          naturalWidth: img.naturalWidth,
        };
      })();
    `);
    assert(
      'Mobile (390px) farmer avatar stays square (44x44) and circular with cover',
      mobileAvatarState.wrapWidth === mobileAvatarState.wrapHeight &&
        mobileAvatarState.wrapWidth === 44 &&
        mobileAvatarState.borderRadius === '50%' &&
        mobileAvatarState.objectFit === 'cover' &&
        mobileAvatarState.naturalWidth > 0,
      JSON.stringify(mobileAvatarState)
    );

    // Switch back to desktop, Logout Farmer A, then login as Farmer B -> verify NO photo leakage!
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(200);
    await cdp.eval(`document.querySelector('#view-farmer .btn-logout').click();`);
    await sleep(700);

    await cdp.eval(`
      (function() {
        document.getElementById('login-email').value = ${JSON.stringify(farmerBEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(password)};
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })();
    `);

    let farmerBState = null;
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      farmerBState = await cdp.eval(`
        (function() {
          const nameEl = document.getElementById('farmer-user-name');
          const img = document.getElementById('farmer-sidebar-avatar-img');
          if (!nameEl || nameEl.textContent !== 'Baban Shinde' || !img) return null;
          return {
            name: nameEl.textContent,
            src: img.src,
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            objectPosition: getComputedStyle(img).objectPosition,
          };
        })();
      `);
      if (farmerBState && farmerBState.naturalWidth > 0) break;
    }

    assert(
      'Farmer B shows default farmer-man.png fallback (zero leakage from Farmer A)',
      Boolean(
        farmerBState &&
          farmerBState.name === 'Baban Shinde' &&
          farmerBState.src.includes('images/farmer-man.png') &&
          !farmerBState.src.startsWith('blob:') &&
          farmerBState.naturalWidth > 0
      ),
      JSON.stringify(farmerBState)
    );

    // Logout Farmer B, log back in as Farmer A -> confirm Farmer A photo returns, then Reset to Default
    await cdp.eval(`document.querySelector('#view-farmer .btn-logout').click();`);
    await sleep(600);
    await cdp.eval(`
      (function() {
        document.getElementById('login-email').value = ${JSON.stringify(farmerAEmail)};
        document.getElementById('login-password').value = ${JSON.stringify(password)};
        document.getElementById('form-login').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })();
    `);

    let farmerAReloginState = null;
    for (let i = 0; i < 30; i++) {
      await sleep(350);
      farmerAReloginState = await cdp.eval(`
        (function() {
          const nameEl = document.getElementById('farmer-user-name');
          const img = document.getElementById('farmer-sidebar-avatar-img');
          if (!nameEl || nameEl.textContent !== 'Aarav Patil' || !img) return null;
          return {
            src: img.src,
            naturalWidth: img.naturalWidth,
          };
        })();
      `);
      if (farmerAReloginState && farmerAReloginState.src.startsWith('blob:') && farmerAReloginState.naturalWidth > 0) break;
    }
    assert(
      'Farmer A photo preserved after logout + Farmer B session + re-login',
      Boolean(
        farmerAReloginState &&
          farmerAReloginState.src.startsWith('blob:') &&
          farmerAReloginState.naturalWidth > 0
      ),
      JSON.stringify(farmerAReloginState)
    );

    // Test Reset to Default button in UI
    await cdp.eval(`document.getElementById('farmer-avatar-trigger').click();`);
    await sleep(250);
    await cdp.eval(`document.getElementById('btn-farmer-photo-reset').click();`);

    let resetState = null;
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      resetState = await cdp.eval(`
        (function() {
          const modal = document.getElementById('modal-farmer-profile-photo');
          const img = document.getElementById('farmer-sidebar-avatar-img');
          return {
            modalClosed: !modal.classList.contains('active'),
            src: img.src,
            naturalWidth: img.naturalWidth,
          };
        })();
      `);
      if (resetState.modalClosed && resetState.src.includes('images/farmer-man.png') && resetState.naturalWidth > 0) {
        break;
      }
    }
    assert(
      'Reset to Default button restores farmer-man.png cleanly',
      resetState.modalClosed && resetState.src.includes('images/farmer-man.png') && resetState.naturalWidth > 0,
      JSON.stringify(resetState)
    );

    assert('Zero uncaught browser runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) {
      try {
        chromeProc.kill();
      } catch (e) {}
    }
    try {
      for (const fid of uploadedFileIdsToCleanup) {
        if (fid) await deleteProfilePhotoFile(fid).catch(() => {});
      }
      await User.deleteMany({ email: { $in: createdUserEmails } });
    } catch (e) {
      console.error('Cleanup error:', e.message);
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (e) {}
  }
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((err) => {
    console.error('Fatal test failure:', err);
    process.exit(1);
  });
