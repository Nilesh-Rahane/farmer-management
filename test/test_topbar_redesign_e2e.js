/**
 * E2E UI & Functional Verification: Premium Modern Top Header Redesign
 * Tests Desktop (1440px), Laptop (1280px), Tablet (900px), and Mobile (390px)
 * across Farm Selector Dropdown, Greeting + Dynamic Date, Global Search,
 * Online Indicator, Refresh, Notification Count + Open, Language Switcher,
 * Profile Dropdown (Profile, Settings, Logout), and Untouched Dashboard Integrity.
 */
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const dns = require('dns');
try { dns.setServers(['8.8.8.8', '1.1.1.1']); } catch (e) {}

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const Crop = require('../models/Crop');
const FarmLocation = require('../models/FarmLocation');
const WeatherAlert = require('../models/WeatherAlert');

const BASE_URL = 'http://localhost:5000';
const DEBUG_PORT = 9261;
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
    try { this.ws.close(); } catch (e) {}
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

async function run() {
  let chrome = null;
  let cdp = null;
  const createdIds = { users: [], locations: [], crops: [], notifications: [] };

  try {
    fs.mkdirSync(SCRATCH_DIR, { recursive: true });
    console.log('[Step 1] Connecting MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 12000, tlsAllowInvalidCertificates: true });
    console.log('[Step 2] Seeding test farmer...');
    const ts = Date.now();
    const farmerEmail = `topbar_test_${ts}@test.com`;
    const password = 'TestPassword@123';

    const farmerDoc = await User.create({
      name: 'Nilesh Rahane',
      email: farmerEmail,
      password,
      role: 'farmer',
      roles: ['farmer'],
      farmName: 'Rahane Farm-House',
    });
    createdIds.users.push(farmerDoc._id);
    console.log('[Step 2b] Farmer created:', farmerDoc._id.toString());

    const loc1 = await FarmLocation.create({
      farmer: farmerDoc._id,
      farmName: 'Niphad Vineyard Plot',
      village: 'Pimpalgaon',
      taluka: 'Niphad',
      district: 'Nashik',
      state: 'Maharashtra',
      latitude: 20.1,
      longitude: 74.1,
      isDefault: true,
    });
    createdIds.locations.push(loc1._id);
    console.log('[Step 2c] FarmLocation created:', loc1._id.toString());

    const crop1 = await Crop.create({
      farmer: farmerDoc._id,
      cropName: 'Soybean',
      status: 'growing',
      area: 4,
      unit: 'acres',
      season: 'kharif',
      sowingDate: new Date(),
    });
    createdIds.crops.push(crop1._id);
    console.log('[Step 2d] Crop created');

    const notif1 = await WeatherAlert.create({
      farmer: farmerDoc._id,
      farmLocation: loc1._id,
      alertKey: `rain-${ts}-1`,
      alertType: 'rain',
      severity: 'warning',
      titleEn: 'Light Rain Advisory',
      titleMr: 'हलक्या पावसाचा इशारा',
      messageEn: 'Expected light showers in Niphad.',
      messageMr: 'निफाड परिसरात हलक्या सरींची शक्यता.',
      expiryTime: new Date(Date.now() + 86400000),
      isRead: false,
    });
    const notif2 = await WeatherAlert.create({
      farmer: farmerDoc._id,
      farmLocation: loc1._id,
      alertKey: `wind-${ts}-2`,
      alertType: 'strong_wind',
      severity: 'informational',
      titleEn: 'Gusty Wind Notice',
      titleMr: 'वाऱ्याचा इशारा',
      messageEn: 'Moderate wind speeds expected.',
      messageMr: 'ताशी २५ किमी वेगाने वारे.',
      expiryTime: new Date(Date.now() + 86400000),
      isRead: false,
    });
    createdIds.notifications.push(notif1._id, notif2._id);
    console.log('[Step 3] Logging in...');

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: farmerEmail, password, role: 'farmer' }),
    });
    const loginJson = await loginRes.json();
    assert('Test Setup: Farmer authenticated cleanly', loginRes.status === 200 && Boolean(loginJson.token));

    const chromePath = findChrome();
    if (!chromePath) throw new Error('Chrome/Edge executable not found');
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-topbar-chrome-'));
    chrome = spawn(
      chromePath,
      [`--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${userDataDir}`, '--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1440,900', BASE_URL],
      { stdio: 'ignore' }
    );

    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
        const pt = targets.find((t) => t.type === 'page');
        if (pt?.webSocketDebuggerUrl) { wsUrl = pt.webSocketDebuggerUrl; break; }
      } catch (e) {}
    }
    if (!wsUrl) throw new Error('Could not connect Chrome CDP');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: BASE_URL });
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      if (await cdp.eval(`location.href.startsWith('${BASE_URL}') && document.readyState === 'complete'`)) break;
    }

    // Set auth & Marathi default language to match primary dashboard inspection
    await cdp.eval(`(() => {
      localStorage.setItem('farm_ledger_lang', 'mr');
      localStorage.setItem('farm_ledger_token', ${JSON.stringify(loginJson.token)});
      localStorage.setItem('farm_ledger_user', ${JSON.stringify(JSON.stringify(loginJson.user))});
      location.reload();
    })()`);
    await sleep(2200);
    for (let i = 0; i < 30; i++) {
      const ready = await cdp.eval(`(() => {
        const vf = document.getElementById('view-farmer');
        const f = document.getElementById('farmer-farm-name-top')?.textContent || '';
        const b = document.getElementById('farmer-bell-badge')?.textContent || '0';
        return vf && vf.style.display !== 'none' && f.includes('Rahane') && b === '2';
      })()`);
      if (ready) break;
      await sleep(250);
    }

    // 1. Desktop (1440px) layout, dynamic content & Dashboard integrity checks
    const desktopMetrics = await cdp.eval(`(() => {
      window.scrollTo(0, 0);
      const topbar = document.getElementById('farmer-topbar');
      const container = topbar.closest('#view-farmer');
      const tbRect = topbar.getBoundingClientRect();
      const mcRect = container.getBoundingClientRect();
      const profileRect = document.getElementById('farmer-profile-menu-btn').getBoundingClientRect();
      const sidebar = document.getElementById('farmer-sidebar');
      const qaGrid = document.querySelector('.quick-action-cards-grid');
      const kpiGrid = document.querySelector('.stat-grid');
      const chartMonthly = document.getElementById('chart-monthly-trends');
      const bellBadge = document.getElementById('farmer-bell-badge');
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        topbarWidth: Math.round(tbRect.width),
        topbarHeight: Math.round(tbRect.height),
        noDuplicateBrand: !document.querySelector('#farmer-sidebar .sidebar-brand-lockup'),
        hasCompactBanner: Boolean(document.querySelector('#farmer-sidebar .sidebar-scenic-banner')),
        profileRight: Math.round(profileRect.right),
        mcRight: Math.round(mcRect.right),
        rightControlsInsideBox: profileRect.right <= mcRect.right + 1 && profileRect.right <= window.innerWidth,
        brandName: document.querySelector('#farmer-topbar .topbar-brand-name')?.textContent?.trim(),
        brandSub: document.querySelector('#farmer-topbar .topbar-brand-sub')?.textContent?.trim(),
        title: document.getElementById('farmer-page-title')?.textContent?.trim(),
        subtitle: document.getElementById('farmer-page-subtitle')?.textContent?.trim(),
        farmName: document.getElementById('farmer-farm-name-top')?.textContent?.trim(),
        greeting: document.getElementById('farmer-header-greeting')?.textContent?.trim(),
        contextSub: document.getElementById('farmer-header-context')?.textContent?.trim(),
        searchPlaceholder: document.getElementById('farmer-global-search')?.getAttribute('placeholder'),
        onlineText: document.getElementById('network-status-text')?.textContent?.trim(),
        onlineClass: document.getElementById('offline-status-pill')?.className,
        bellCount: bellBadge?.textContent?.trim(),
        bellVisible: bellBadge && getComputedStyle(bellBadge).display !== 'none',
        langLabel: document.getElementById('farmer-lang-label')?.textContent?.trim(),
        sidebarVisible: sidebar && getComputedStyle(sidebar).display !== 'none' && sidebar.getBoundingClientRect().width > 200,
        qaVisible: qaGrid && qaGrid.getBoundingClientRect().height > 40,
        kpiVisible: kpiGrid && kpiGrid.getBoundingClientRect().height > 60,
        chartVisible: chartMonthly && chartMonthly.getBoundingClientRect().height > 80,
      };
    })()`);

    assert(
      'Desktop 1440px Exact Full-Width Compact Header & Dynamic Fields',
      desktopMetrics.scrollW <= desktopMetrics.innerW &&
        desktopMetrics.rightControlsInsideBox &&
        desktopMetrics.topbarWidth >= 1350 &&
        desktopMetrics.topbarHeight >= 70 &&
        desktopMetrics.topbarHeight <= 88 &&
        desktopMetrics.noDuplicateBrand &&
        desktopMetrics.hasCompactBanner &&
        desktopMetrics.brandName === 'फार्म लेजर' &&
        desktopMetrics.brandSub === 'शेतीचा स्मार्ट साथी' &&
        desktopMetrics.title === 'माझे शेत' &&
        desktopMetrics.subtitle === 'Farm Overview' &&
        desktopMetrics.farmName === 'Rahane Farm-House' &&
        desktopMetrics.greeting === 'नमस्कार, शेतकरी! 👋' &&
        desktopMetrics.contextSub === 'तुमच्या Farm Ledger चा आजचा आढावा' &&
        desktopMetrics.searchPlaceholder === 'Search anything...' &&
        desktopMetrics.bellVisible &&
        desktopMetrics.bellCount === '2' &&
        desktopMetrics.onlineClass.includes('online') &&
        desktopMetrics.langLabel === 'मराठी',
      JSON.stringify(desktopMetrics)
    );

    assert(
      'Dashboard Integrity: Sidebar, Quick Actions, KPIs & Chart Untouched & Visible',
      desktopMetrics.sidebarVisible && desktopMetrics.qaVisible && desktopMetrics.kpiVisible && desktopMetrics.chartVisible
    );

    const deskShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_desktop_1440.png'), Buffer.from(deskShot.data, 'base64'));

    // 1b. Test माझे शेत Nav Pill Dropdown switching tab & returning
    await cdp.eval(`document.getElementById('farmer-nav-pill-btn').click()`);
    await sleep(200);
    await cdp.eval(`document.querySelector('.topbar-tab-link[data-nav-tab="crops"]').click()`);
    await sleep(350);
    const cropsActive = await cdp.eval(`document.getElementById('farmer-tab-crops')?.style.display !== 'none'`);
    assert('माझे शेत Pill Dropdown: Navigates tabs cleanly via existing switchTab', Boolean(cropsActive));
    await cdp.eval(`document.getElementById('farmer-nav-pill-btn').click()`);
    await sleep(150);
    await cdp.eval(`document.querySelector('.topbar-tab-link[data-nav-tab="overview"]').click()`);
    await sleep(350);

    // 2. Test Farm Dropdown & Switching
    await cdp.eval(`document.getElementById('farmer-farm-selector-btn').click()`);
    await sleep(250);
    const farmOpts = await cdp.eval(`Array.from(document.querySelectorAll('.topbar-farm-option')).map(el => el.dataset.farmId)`);
    assert('Farm Dropdown: Dynamically lists Primary Farm + Niphad Vineyard Plot', farmOpts.length >= 2, JSON.stringify(farmOpts));
    await cdp.eval(`document.querySelectorAll('.topbar-farm-option')[1].click()`);
    await sleep(400);
    const switchedFarmName = await cdp.eval(`document.getElementById('farmer-farm-name-top').textContent.trim()`);
    assert('Farm Switch: Updates active displayed farm dynamically', switchedFarmName === 'Niphad Vineyard Plot', switchedFarmName);
    // Switch back to primary farm
    await cdp.eval(`document.getElementById('farmer-farm-selector-btn').click();`);
    await sleep(150);
    await cdp.eval(`document.querySelectorAll('.topbar-farm-option')[0].click()`);
    await sleep(300);

    // 3. Test Search & Clear button
    await cdp.eval(`(() => {
      const input = document.getElementById('farmer-global-search');
      input.value = 'Soybean';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(400);
    const clearVisible = await cdp.eval(`getComputedStyle(document.getElementById('farmer-global-search-clear')).display !== 'none'`);
    await cdp.eval(`document.getElementById('farmer-global-search-clear').click()`);
    await sleep(200);
    const clearedVal = await cdp.eval(`document.getElementById('farmer-global-search').value`);
    assert('Global Search & Clear Button: Works seamlessly', clearVisible && clearedVal === '');

    // 4. Test Refresh button
    await cdp.eval(`document.getElementById('farmer-refresh-btn').click()`);
    let toastSeen = false;
    for (let i = 0; i < 15; i++) {
      await sleep(250);
      toastSeen = await cdp.eval(`Boolean(document.getElementById('toast-container')?.textContent?.includes('synced'))`);
      if (toastSeen) break;
    }
    assert('Refresh Dashboard Button: Reloads data & shows sync confirmation', Boolean(toastSeen));

    // 5. Test Notifications button (Bell) -> opens notification center
    await cdp.eval(`document.getElementById('farmer-bell-btn').click()`);
    await sleep(700);
    const weatherTabActive = await cdp.eval(`document.getElementById('farmer-tab-weather')?.style.display !== 'none'`);
    assert('Notification Bell: Opens Weather & Notification Center', weatherTabActive);
    // Return to overview and scroll back to top
    await cdp.eval(`FarmerDashboard.switchTab('overview'); window.scrollTo(0, 0);`);
    await sleep(500);

    // 6. Test Language Switcher (MR -> EN -> MR)
    await cdp.eval(`document.getElementById('farmer-lang-btn').click()`);
    await sleep(200);
    await cdp.eval(`document.querySelector('.topbar-lang-option[data-lang="en"]').click()`);
    await sleep(500);
    const enState = await cdp.eval(`({
      label: document.getElementById('farmer-lang-label')?.textContent?.trim(),
      title: document.getElementById('farmer-page-title')?.textContent?.trim(),
      greeting: document.getElementById('farmer-header-greeting')?.textContent?.trim(),
      context: document.getElementById('farmer-header-context')?.textContent?.trim(),
    })`);
    assert(
      'Language Switcher (EN): Updates label, title, greeting & context cleanly',
      enState.label === 'English' && enState.title === 'My Farm' && enState.greeting.startsWith('Hello, Farmer') && enState.context.includes('overview'),
      JSON.stringify(enState)
    );
    const enShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_desktop_en.png'), Buffer.from(enShot.data, 'base64'));

    // Switch back to Marathi
    await cdp.eval(`document.getElementById('farmer-lang-btn').click()`);
    await sleep(150);
    await cdp.eval(`document.querySelector('.topbar-lang-option[data-lang="mr"]').click()`);
    await sleep(400);

    // 7. Test Profile Dropdown (open, check Profile/Settings/Logout, trigger Profile modal & close, screenshot)
    await cdp.eval(`document.getElementById('farmer-profile-menu-btn').click()`);
    await sleep(250);
    const profileShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_desktop_dropdowns.png'), Buffer.from(profileShot.data, 'base64'));

    const profileMenuCheck = await cdp.eval(`(() => {
      const m = document.getElementById('farmer-profile-dropdown-menu');
      return {
        visible: m && getComputedStyle(m).display !== 'none',
        name: document.getElementById('farmer-topbar-menu-name')?.textContent?.trim(),
        hasProfile: Boolean(document.getElementById('farmer-menu-profile-btn')),
        hasSettings: Boolean(document.getElementById('farmer-menu-settings-btn')),
        hasLogout: Boolean(document.getElementById('farmer-menu-logout-btn')),
      };
    })()`);
    assert(
      'Profile Dropdown Menu: Displays dynamic name + Profile, Settings, Logout',
      profileMenuCheck.visible && profileMenuCheck.name === 'Nilesh Rahane' && profileMenuCheck.hasProfile && profileMenuCheck.hasSettings && profileMenuCheck.hasLogout,
      JSON.stringify(profileMenuCheck)
    );

    // Open Profile modal via menu & close
    await cdp.eval(`document.getElementById('farmer-menu-profile-btn').click()`);
    await sleep(250);
    const profileModalOpen = await cdp.eval(`document.getElementById('modal-farmer-profile-photo')?.classList.contains('active')`);
    assert('Profile Menu Action: Opens profile photo modal cleanly', Boolean(profileModalOpen));
    await cdp.eval(`App.closeModal('modal-farmer-profile-photo')`);
    await sleep(200);

    // 8. Laptop 1280px check
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(350);
    const laptopCheck = await cdp.eval(`(() => {
      const tb = document.getElementById('farmer-topbar');
      const container = tb.closest('#view-farmer');
      const pr = document.getElementById('farmer-profile-menu-btn').getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        height: Math.round(tb.getBoundingClientRect().height),
        rightOk: pr.right <= container.getBoundingClientRect().right + 1 && pr.right <= window.innerWidth,
      };
    })()`);
    assert('Laptop 1280px: Single aligned row & zero horizontal clipping/overflow', laptopCheck.scrollW <= laptopCheck.innerW && laptopCheck.height <= 105 && laptopCheck.rightOk, JSON.stringify(laptopCheck));
    const laptopShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_laptop_1280.png'), Buffer.from(laptopShot.data, 'base64'));

    // 9. Tablet 900px check
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(350);
    const tabletCheck = await cdp.eval(`({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      menuToggleVisible: getComputedStyle(document.getElementById('farmer-menu-toggle')).display !== 'none',
      centerVisible: getComputedStyle(document.querySelector('#farmer-topbar .topbar-center')).display !== 'none',
    })`);
    assert('Tablet 900px: Zero horizontal overflow, menu toggle & center bar visible', tabletCheck.scrollW <= tabletCheck.innerW && tabletCheck.menuToggleVisible && tabletCheck.centerVisible, JSON.stringify(tabletCheck));
    const tabletShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_tablet_900.png'), Buffer.from(tabletShot.data, 'base64'));

    // 10. Mobile 390px check + Collapsible search
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(350);
    const mobCollapsed = await cdp.eval(`({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      toggleVisible: getComputedStyle(document.getElementById('farmer-mobile-search-toggle')).display !== 'none',
      searchHidden: getComputedStyle(document.getElementById('farmer-search-wrap')).display === 'none',
    })`);
    const mobShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_mobile_390.png'), Buffer.from(mobShot.data, 'base64'));

    await cdp.eval(`document.getElementById('farmer-mobile-search-toggle').click()`);
    await sleep(250);
    const mobExpanded = await cdp.eval(`({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      searchVisible: getComputedStyle(document.getElementById('farmer-search-wrap')).display !== 'none',
    })`);
    assert(
      'Mobile 390px: Zero overflow & collapsible search expands cleanly',
      mobCollapsed.scrollW <= mobCollapsed.innerW && mobCollapsed.toggleVisible && mobCollapsed.searchHidden && mobExpanded.searchVisible && mobExpanded.scrollW <= mobExpanded.innerW,
      JSON.stringify({ mobCollapsed, mobExpanded })
    );
    const mobSearchShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCRATCH_DIR, 'topbar_mobile_390_search.png'), Buffer.from(mobSearchShot.data, 'base64'));

    // 11. Test Logout via Profile Menu
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    await cdp.eval(`document.getElementById('farmer-profile-menu-btn').click()`);
    await sleep(150);
    await cdp.eval(`document.getElementById('farmer-menu-logout-btn').click()`);
    await sleep(600);
    const loggedOut = await cdp.eval(`(() => {
      const authView = document.getElementById('view-auth');
      const farmerView = document.getElementById('view-farmer');
      return !localStorage.getItem('farm_ledger_token') && authView && authView.style.display !== 'none' && farmerView && farmerView.style.display === 'none';
    })()`);
    assert('Logout Action via Profile Menu: Clears auth & returns to Auth view', loggedOut);

    assert('Zero Uncaught Browser JS Exceptions', cdp.exceptions.length === 0, `exceptions=${cdp.exceptions.length}`);
  } catch (err) {
    console.error('Fatal Test Error:', err);
    failed++;
  } finally {
    if (cdp) cdp.close();
    if (chrome) {
      try { chrome.kill('SIGKILL'); } catch (e) {}
    }
    try {
      if (createdIds.notifications.length) await WeatherAlert.deleteMany({ _id: { $in: createdIds.notifications } });
      if (createdIds.crops.length) await Crop.deleteMany({ _id: { $in: createdIds.crops } });
      if (createdIds.locations.length) await FarmLocation.deleteMany({ _id: { $in: createdIds.locations } });
      if (createdIds.users.length) await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    } catch (e) {
      console.error('Cleanup warning:', e.message);
    }
    console.log(`\n========================================`);
    console.log(`TOPBAR REDESIGN E2E SUITE: ${passed} passed, ${failed} failed`);
    console.log(`========================================`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();
