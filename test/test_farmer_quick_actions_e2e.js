/**
 * Farm Ledger - Quick Action Cards Redesign Verification Suite
 * Tests placement below status badges and above 5 summary cards,
 * equal dimensions across 4-col desktop / 2-col tablet / 1-col mobile,
 * modal opening for all 4 flows, and EN/MR language toggling.
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const connectDB = require('../config/db');
const User = require('../models/User');

const BASE_URL = 'http://localhost:5000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9232;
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
  const email = `qa_farmer_${ts}@farmledger.com`;
  const password = 'TestUser@2026!';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-qa-'));
  let proc = null;
  let cdp = null;

  try {
    await User.deleteMany({ email });
    await User.create({
      name: 'Nilesh Rahane',
      email,
      password,
      role: 'farmer',
      roles: ['farmer'],
      farmName: 'Rahane Farm-House',
      status: 'active',
    });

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

    await cdp.eval(`localStorage.clear(); localStorage.setItem('farm_ledger_lang', 'mr');`);
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      if (await cdp.eval(`Boolean(document.getElementById('login-email')) && Boolean(document.querySelector('#form-login button[type="submit"]'))`)) break;
    }

    await cdp.eval(`
      document.getElementById('login-email').value = ${JSON.stringify(email)};
      document.getElementById('login-password').value = ${JSON.stringify(password)};
      document.querySelector('#form-login button[type="submit"]').click();
    `);

    for (let i = 0; i < 60; i++) {
      await sleep(350);
      if (await cdp.eval(`getComputedStyle(document.getElementById('view-farmer')).display !== 'none' && Boolean(document.getElementById('qa-card-sale'))`)) break;
    }
    await sleep(600);

    // 1. Desktop (1440px) placement, Marathi labels, equal sizes, 4-col grid
    const deskState = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const banner = document.querySelector('.dash-quick-banner').getBoundingClientRect();
        const qaGrid = document.querySelector('.quick-action-cards-grid');
        const qaRect = qaGrid.getBoundingClientRect();
        const statRect = document.querySelector('.stat-grid-overview').getBoundingClientRect();
        const cards = [...qaGrid.querySelectorAll('.quick-action-card')].map(el => {
          const r = el.getBoundingClientRect();
          return {
            id: el.id,
            title: el.querySelector('.quick-action-title')?.textContent?.trim(),
            sub: el.querySelector('.quick-action-sub')?.textContent?.trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
            top: Math.round(r.top),
          };
        });
        return {
          belowBanner: qaRect.top >= banner.bottom - 2,
          aboveSummary: qaRect.bottom <= statRect.top + 2,
          cols: getComputedStyle(qaGrid).gridTemplateColumns.split(' ').length,
          cards,
          statusPillsCount: document.querySelectorAll('.dash-status-pills .dash-stat-pill').length,
        };
      })();
    `);

    const sameRow = deskState.cards.every((c) => Math.abs(c.top - deskState.cards[0].top) <= 2);
    const sameHeight = deskState.cards.every((c) => Math.abs(c.h - deskState.cards[0].h) <= 2);
    const sameWidth = deskState.cards.every((c) => Math.abs(c.w - deskState.cards[0].w) <= 2);

    assert(
      'Placement & Layout: 4 equal cards below status pills & above 5 summary cards in 1 desktop row',
      deskState.belowBanner && deskState.aboveSummary && deskState.cols === 4 && sameRow && sameHeight && sameWidth && deskState.statusPillsCount === 3,
      JSON.stringify({ cols: deskState.cols, sameRow, sameHeight, sameWidth, widths: deskState.cards.map(c => c.w), heights: deskState.cards.map(c => c.h) })
    );

    assert(
      'Marathi titles & subtitles match specification on all 4 Quick Action cards',
      deskState.cards[0].title === 'पीक विक्री' && deskState.cards[0].sub === 'पीक विक्री नोंद करा' &&
        deskState.cards[1].title === 'खर्च जोडा' && deskState.cards[1].sub === 'शेती खर्च नोंद करा' &&
        deskState.cards[2].title === 'हजेरी' && deskState.cards[2].sub === 'कामगार हजेरी नोंदवा' &&
        deskState.cards[3].title === 'कामगार आमंत्रण' && deskState.cards[3].sub === 'कामगाराला आमंत्रित करा',
      JSON.stringify(deskState.cards.map((c) => `${c.title} / ${c.sub}`))
    );

    await cdp.eval(`window.scrollTo(0, 0);`);
    await sleep(250);
    const shotDesk = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'quick_actions_desktop.png'), Buffer.from(shotDesk.data, 'base64'));

    // 2. Click functionality for all 4 cards -> correct existing modals open and close cleanly
    const modalPairs = [
      ['qa-card-sale', 'modal-sale'],
      ['qa-card-expense', 'modal-expense'],
      ['qa-card-attendance', 'modal-attendance'],
      ['qa-card-invite', 'modal-farmer-invite-worker'],
    ];
    for (const [cardId, modalId] of modalPairs) {
      await cdp.eval(`document.getElementById(${JSON.stringify(cardId)}).click();`);
      await sleep(200);
      const isOpen = await cdp.eval(`document.getElementById(${JSON.stringify(modalId)}).classList.contains('active')`);
      await cdp.eval(`App.closeModal(${JSON.stringify(modalId)});`);
      await sleep(150);
      assert(`Clicking #${cardId} opens existing #${modalId}`, isOpen === true);
    }

    // 3. Language switching to English translates all 4 Quick Action cards cleanly
    await cdp.eval(`I18n.setLanguage('en');`);
    await sleep(300);
    const enTitles = await cdp.eval(`
      [...document.querySelectorAll('.quick-action-cards-grid .quick-action-card')].map(el => el.querySelector('.quick-action-title')?.textContent?.trim())
    `);
    assert(
      'Switching to English translates all 4 Quick Action cards',
      JSON.stringify(enTitles) === JSON.stringify(['Record Sale', 'Add Expense', 'Attendance', 'Invite Worker']),
      JSON.stringify(enTitles)
    );

    // Switch back to Marathi for Tablet & Mobile visual inspection
    await cdp.eval(`I18n.setLanguage('mr');`);
    await sleep(300);

    // 4. Tablet (900px) -> 2 cards per row
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1024, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
    const tabletState = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const qaGrid = document.querySelector('.quick-action-cards-grid');
        return {
          cols: getComputedStyle(qaGrid).gridTemplateColumns.split(' ').length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
        };
      })();
    `);
    assert('Tablet (900px) renders 2 cards per row without overflow', tabletState.cols === 2 && !tabletState.overflowX, JSON.stringify(tabletState));

    // 5. Mobile (390px) -> 1 card per row
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(350);
    const mobState = await cdp.eval(`
      (function() {
        document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
        const qaGrid = document.querySelector('.quick-action-cards-grid');
        return {
          cols: getComputedStyle(qaGrid).gridTemplateColumns.split(' ').length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
        };
      })();
    `);
    assert('Mobile (390px) renders stacked cards without horizontal overflow', mobState.cols === 1 && !mobState.overflowX, JSON.stringify(mobState));

    await cdp.eval(`document.querySelector('.quick-action-cards-grid').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(250);
    const shotMob = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'quick_actions_mobile.png'), Buffer.from(shotMob.data, 'base64'));

    assert('Zero uncaught runtime exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);
    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (proc) try { proc.kill(); } catch (e) {}
    await User.deleteMany({ email }).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch((e) => { console.error(e); process.exit(1); });
