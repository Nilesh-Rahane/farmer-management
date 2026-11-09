/**
 * E2E Headless Chrome CDP Verification for Dual Location Alert UI
 */
require('dotenv').config();
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const connectDB = require('../config/db');
const User = require('../models/User');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9223;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.callbacks = new Map();
    this.consoleLogs = [];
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
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleLogs.push({ type: msg.params.type, text });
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

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`CDP Evaluate Error: ${res.exceptionDetails.text} (${JSON.stringify(res.exceptionDetails)})`);
    }
    return res.result ? res.result.value : undefined;
  }
}

async function runE2E() {
  console.log('=== RUNNING HEADLESS CHROME DUAL LOCATION UI E2E TEST ===\n');
  await connectDB();
  const farmer = await User.findOne({ role: 'farmer' });
  if (!farmer) throw new Error('No farmer found in database');

  const token = jwt.sign(
    { id: farmer._id, role: farmer.role, name: farmer.name, phone: farmer.phone },
    process.env.JWT_SECRET || 'farmledger-super-secret-jwt-key-2026',
    { expiresIn: '7d' }
  );

  const chromeProc = spawn(CHROME_PATH, [
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-extensions',
    'http://localhost:5000',
  ]);

  await sleep(1500);

  const versionRes = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const targets = await versionRes.json();
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget) throw new Error('No page target found');

  const cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  try {
    // Inject auth token
    await cdp.evaluate(`
      localStorage.setItem('auth_token', '${token}');
      localStorage.setItem('farmer_token', '${token}');
      localStorage.setItem('token', '${token}');
      localStorage.setItem('user', JSON.stringify({
        _id: '${farmer._id}',
        id: '${farmer._id}',
        name: '${farmer.name}',
        role: 'farmer'
      }));
      location.reload();
    `);

    await sleep(2500);

    // Switch to Weather Tab and open Alert Settings Modal
    await cdp.evaluate(`FarmerDashboard.openWeatherPreferencesModal()`);
    await sleep(600);

    // Test 1: Verify Modal is Open
    const isOpen = await cdp.evaluate(`
      const modal = document.getElementById('modal-weather-preferences');
      modal && modal.classList.contains('active') && getComputedStyle(modal).display !== 'none'
    `);
    console.log(`[PASS] Modal open status: ${isOpen}`);
    if (!isOpen) throw new Error('Modal failed to open');

    // Test 2: Mode switching
    await cdp.evaluate(`FarmerDashboard.setAlertLocationMode('farm')`);
    await sleep(200);
    const farmModeActive = await cdp.evaluate(`
      document.getElementById('mode-card-farm').classList.contains('active') &&
      document.getElementById('dual-settings-tabs-wrap').style.display === 'none'
    `);
    console.log(`[PASS] Switched to Farm Only mode (segmented tabs hidden): ${farmModeActive}`);
    if (!farmModeActive) throw new Error('Farm mode toggle failed');

    await cdp.evaluate(`FarmerDashboard.setAlertLocationMode('both')`);
    await sleep(200);
    const bothModeActive = await cdp.evaluate(`
      document.getElementById('mode-card-both').classList.contains('active') &&
      document.getElementById('dual-settings-tabs-wrap').style.display === 'flex'
    `);
    console.log(`[PASS] Switched to Both Locations mode (segmented tabs visible): ${bothModeActive}`);
    if (!bothModeActive) throw new Error('Both mode toggle failed');

    // Test 3: Segmented Tab Switching in Both Mode
    await cdp.evaluate(`FarmerDashboard.setActiveSettingsTab('current')`);
    await sleep(200);
    const currentTabActive = await cdp.evaluate(`
      document.getElementById('tab-btn-current-settings').classList.contains('active')
    `);
    console.log(`[PASS] Switched to Current Location settings tab: ${currentTabActive}`);
    if (!currentTabActive) throw new Error('Current tab toggle failed');

    // Test 4: Presets Application
    await cdp.evaluate(`FarmerDashboard.applyPreset('sensitive')`);
    await sleep(200);
    const sensitiveValues = await cdp.evaluate(`
      ({
        rainProb: document.getElementById('pref-rain-prob').value,
        windKmh: document.getElementById('pref-wind-kmh').value,
        isSensitiveBtnActive: document.getElementById('preset-btn-sensitive').classList.contains('active')
      })
    `);
    console.log(`[PASS] Sensitive preset applied: rain=${sensitiveValues.rainProb}%, wind=${sensitiveValues.windKmh} km/h (Button active: ${sensitiveValues.isSensitiveBtnActive})`);
    if (sensitiveValues.rainProb !== '40' || !sensitiveValues.isSensitiveBtnActive) {
      throw new Error('Sensitive preset did not update threshold controls correctly');
    }

    // Test 5: Slider input live updating
    await cdp.evaluate(`FarmerDashboard.onSliderChange('rainProbThreshold', 75)`);
    await sleep(200);
    const sliderSync = await cdp.evaluate(`
      ({
        sliderVal: document.getElementById('pref-rain-prob-slider').value,
        displayVal: document.getElementById('pref-rain-prob-display').textContent.trim(),
        manualVal: document.getElementById('pref-rain-prob').value,
        isCustomBtnActive: document.getElementById('preset-btn-custom').classList.contains('active')
      })
    `);
    console.log(`[PASS] Live Slider adjustment (75%): display="${sliderSync.displayVal}", manual="${sliderSync.manualVal}", Custom pill active: ${sliderSync.isCustomBtnActive}`);
    if (!sliderSync.displayVal.includes('75') || !sliderSync.isCustomBtnActive) {
      throw new Error('Slider live sync failed');
    }

    // Test 6: Advanced Settings Accordion
    await cdp.evaluate(`FarmerDashboard.toggleAdvancedSettings()`);
    await sleep(200);
    const advancedOpen = await cdp.evaluate(`
      document.getElementById('advanced-settings-container').classList.contains('open')
    `);
    console.log(`[PASS] Advanced Settings section opened: ${advancedOpen}`);
    if (!advancedOpen) throw new Error('Advanced section failed to expand');

    // Test 7: Close modal
    await cdp.evaluate(`FarmerDashboard.closeWeatherPreferencesModal()`);
    await sleep(200);
    const isClosed = await cdp.evaluate(`(() => {
      const m = document.getElementById('modal-weather-preferences');
      return !m.classList.contains('active') || getComputedStyle(m).display === 'none';
    })()`);
    console.log(`[PASS] Modal closed: ${isClosed}`);

    console.log('\n======================================================');
    console.log('🎉 HEADLESS CHROME DUAL LOCATION UI E2E TESTS PASSED!');
    console.log('======================================================');
  } finally {
    chromeProc.kill();
  }
}

runE2E().then(() => process.exit(0)).catch((err) => {
  console.error('\n❌ E2E Failed:', err);
  process.exit(1);
});
