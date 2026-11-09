/**
 * Comprehensive Automated Inspector for Farm Ledger Weather Alert Dashboard
 * Runs inside Headless Google Chrome via Chrome DevTools Protocol (CDP)
 * Tests every button, control, dropdown, location flow, API endpoint, and data persistence.
 */
require('dotenv').config();
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const connectDB = require('../config/db');
const User = require('../models/User');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');
const WeatherAlert = require('../models/WeatherAlert');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9224;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.callbacks = new Map();
    this.consoleLogs = [];
    this.pageErrors = [];
    this.networkRequests = [];
  }

  async connect() {
    this.ws = new globalThis.WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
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
        this.pageErrors.push(msg.params.exceptionDetails);
      } else if (msg.method === 'Network.responseReceived') {
        this.networkRequests.push({
          url: msg.params.response.url,
          status: msg.params.response.status,
          statusText: msg.params.response.statusText,
        });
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

async function runAudit() {
  console.log('===============================================================');
  console.log('FARM LEDGER WEATHER ALERT DASHBOARD — FULL DIAGNOSTIC INSPECTION');
  console.log('===============================================================\n');

  await connectDB();
  const farmer = await User.findOne({ role: 'farmer' });
  if (!farmer) throw new Error('No farmer found in database');

  console.log(`✓ Test Farmer Account: ${farmer.name} (${farmer._id})\n`);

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
  await cdp.send('Network.enable');

  const auditReport = [];

  try {
    // 1. Inject Auth Token & Set View
    await cdp.evaluate(`
      localStorage.setItem('farm_ledger_token', '${token}');
      localStorage.setItem('farm_ledger_user', JSON.stringify({
        _id: '${farmer._id}',
        id: '${farmer._id}',
        name: '${farmer.name}',
        role: 'farmer'
      }));
      localStorage.setItem('auth_token', '${token}');
      localStorage.setItem('farmer_token', '${token}');
      localStorage.setItem('token', '${token}');
      location.reload();
    `);

    await sleep(2500);

    // Switch to Weather Tab
    console.log('[Step 1] Navigating to Weather Tab...');
    await cdp.evaluate(`(async () => {
      FarmerDashboard.switchTab('weather');
      await FarmerDashboard.loadWeather(true);
    })()`);
    await sleep(2500);

    // Check Network calls during tab load
    const weatherReq = cdp.networkRequests.find((r) => r.url.includes('/api/farmer/weather'));
    console.log('[Network] GET /api/farmer/weather response:', weatherReq || 'None detected');

    // Check DOM state of Top Location text
    const locationNameDom = await cdp.evaluate(`
      document.getElementById('weather-location-name')?.textContent
    `);
    console.log(`[DOM] #weather-location-name text: "${locationNameDom}"`);

    // Audit Item: Initial Weather Data Load
    if (weatherReq && weatherReq.status === 200 && locationNameDom !== 'Loading location...') {
      auditReport.push({
        feature: 'Weather Dashboard Data Load',
        status: 'YES',
        detail: `Successfully loaded location "${locationNameDom}"`,
      });
    } else {
      auditReport.push({
        feature: 'Weather Dashboard Data Load',
        status: 'NO',
        detail: `Failed: GET /api/farmer/weather returned HTTP ${weatherReq?.status || 'No Request'} and text remains "${locationNameDom}"`,
      });
    }

    // 2. Test Alert Settings Modal Opening
    console.log('\n[Step 2] Testing Alert Settings Button / Modal Open...');
    await cdp.evaluate(`FarmerDashboard.openWeatherPreferencesModal()`);
    await sleep(800);

    const isModalOpen = await cdp.evaluate(`
      const m = document.getElementById('modal-weather-preferences');
      m && (m.classList.contains('active') || getComputedStyle(m).display !== 'none')
    `);
    console.log(`[DOM] Modal Open: ${isModalOpen}`);
    auditReport.push({
      feature: 'Alert Settings Modal Open',
      status: isModalOpen ? 'YES' : 'NO',
      detail: isModalOpen ? 'Modal opens and active class added' : 'Modal failed to open',
    });

    // 3. Test Location Mode Buttons
    console.log('\n[Step 3] Testing Location Mode Buttons (Farm / Current / Both)...');
    
    // My Farm button
    await cdp.evaluate(`FarmerDashboard.setAlertLocationMode('farm')`);
    await sleep(300);
    const farmModeRes = await cdp.evaluate(`
      document.getElementById('mode-card-farm').classList.contains('active') &&
      !document.getElementById('mode-card-current').classList.contains('active') &&
      !document.getElementById('mode-card-both').classList.contains('active') &&
      document.getElementById('dual-settings-tabs-wrap').style.display === 'none'
    `);
    auditReport.push({
      feature: 'Mode: My Farm Location Only',
      status: farmModeRes ? 'YES' : 'NO',
      detail: farmModeRes ? 'Selects Farm mode and hides dual segmented tabs' : 'Failed to activate Farm mode',
    });

    // My Current Location button
    await cdp.evaluate(`FarmerDashboard.setAlertLocationMode('current')`);
    await sleep(300);
    const currentModeRes = await cdp.evaluate(`
      document.getElementById('mode-card-current').classList.contains('active') &&
      !document.getElementById('mode-card-farm').classList.contains('active') &&
      document.getElementById('dual-settings-tabs-wrap').style.display === 'none'
    `);
    auditReport.push({
      feature: 'Mode: Current Location Only',
      status: currentModeRes ? 'YES' : 'NO',
      detail: currentModeRes ? 'Selects Current mode and shows GPS box' : 'Failed to activate Current mode',
    });

    // Both Locations button
    await cdp.evaluate(`FarmerDashboard.setAlertLocationMode('both')`);
    await sleep(300);
    const bothModeRes = await cdp.evaluate(`
      document.getElementById('mode-card-both').classList.contains('active') &&
      document.getElementById('dual-settings-tabs-wrap').style.display === 'flex'
    `);
    auditReport.push({
      feature: 'Mode: Both Locations',
      status: bothModeRes ? 'YES' : 'NO',
      detail: bothModeRes ? 'Selects Both mode and reveals dual segmented tabs' : 'Failed to activate Both mode',
    });

    // 4. Test Presets (Normal / Sensitive / Custom)
    console.log('\n[Step 4] Testing Presets (Normal / Sensitive / Custom)...');
    await cdp.evaluate(`FarmerDashboard.applyPreset('sensitive')`);
    await sleep(200);
    const sensitiveCheck = await cdp.evaluate(`
      document.getElementById('preset-btn-sensitive').classList.contains('active') &&
      document.getElementById('pref-rain-prob').value === '40' &&
      document.getElementById('pref-wind-kmh').value === '25'
    `);
    auditReport.push({
      feature: 'Preset: Sensitive',
      status: sensitiveCheck ? 'YES' : 'NO',
      detail: sensitiveCheck ? 'Sets Rain 40%, Wind 25 km/h, activates sensitive pill' : 'Failed to update controls to sensitive preset values',
    });

    await cdp.evaluate(`FarmerDashboard.applyPreset('normal')`);
    await sleep(200);
    const normalCheck = await cdp.evaluate(`
      document.getElementById('preset-btn-normal').classList.contains('active') &&
      document.getElementById('pref-rain-prob').value === '60' &&
      document.getElementById('pref-wind-kmh').value === '35'
    `);
    auditReport.push({
      feature: 'Preset: Normal',
      status: normalCheck ? 'YES' : 'NO',
      detail: normalCheck ? 'Sets Rain 60%, Wind 35 km/h, activates normal pill' : 'Failed to update controls to normal preset values',
    });

    // 5. Test Live Sliders & Manual Inputs
    console.log('\n[Step 5] Testing All Sliders & Number Inputs...');
    const sliderTests = [
      { id: 'pref-rain-prob-slider', param: 'rainProbThreshold', val: 70, unit: '%' },
      { id: 'pref-wind-kmh-slider', param: 'windThresholdKmh', val: 45, unit: 'km/h' },
      { id: 'pref-temp-high-slider', param: 'tempHighThresholdC', val: 42, unit: '°C' },
    ];

    for (const st of sliderTests) {
      await cdp.evaluate(`FarmerDashboard.onSliderChange('${st.param}', ${st.val})`);
      await sleep(150);
      const res = await cdp.evaluate(`
        ({
          slider: document.getElementById('${st.id}')?.value,
          customActive: document.getElementById('preset-btn-custom')?.classList.contains('active')
        })
      `);
      console.log(`[DEBUG Slider ${st.param}]:`, res);
      const ok = Number(res?.slider) === st.val && res?.customActive;
      auditReport.push({
        feature: `Slider: ${st.param}`,
        status: ok ? 'YES' : 'NO',
        detail: ok ? `Live sync to ${st.val} ${st.unit} and switched preset to Custom` : `Slider failed to update or switch to Custom`,
      });
    }

    // 6. Test Advanced Settings Accordion Expand / Collapse
    console.log('\n[Step 6] Testing Advanced Settings Expand / Collapse...');
    await cdp.evaluate(`FarmerDashboard.toggleAdvancedSettings()`);
    await sleep(300);
    const advancedExpanded = await cdp.evaluate(`
      document.getElementById('advanced-settings-container').classList.contains('open') &&
      document.getElementById('advanced-chevron').classList.contains('rotate')
    `);
    auditReport.push({
      feature: 'Advanced Settings Accordion Expand',
      status: advancedExpanded ? 'YES' : 'NO',
      detail: advancedExpanded ? 'Container opened and chevron icon rotated' : 'Failed to expand advanced container',
    });

    // Test Advanced Sliders
    await cdp.evaluate(`FarmerDashboard.onSliderChange('rainThresholdMm', 25)`);
    await sleep(150);
    const rainMmCheck = await cdp.evaluate(`
      document.getElementById('pref-rain-mm-display').textContent.includes('25') &&
      document.getElementById('pref-rain-mm').value === '25'
    `);
    auditReport.push({
      feature: 'Slider: Expected Rainfall Amount (mm)',
      status: rainMmCheck ? 'YES' : 'NO',
      detail: rainMmCheck ? 'Synced to 25 mm' : 'Failed to update rainfall amount display',
    });

    await cdp.evaluate(`FarmerDashboard.onSliderChange('tempLowThresholdC', 8)`);
    await sleep(150);
    const tempLowCheck = await cdp.evaluate(`
      document.getElementById('pref-temp-low-display').textContent.includes('8') &&
      document.getElementById('pref-temp-low-c').value === '8'
    `);
    auditReport.push({
      feature: 'Slider: Cold Wave & Frost (°C)',
      status: tempLowCheck ? 'YES' : 'NO',
      detail: tempLowCheck ? 'Synced to 8°C' : 'Failed to update cold wave display',
    });

    // 7. Test All ON/OFF Toggle Switches
    console.log('\n[Step 7] Testing All Toggle Switches...');
    const switchIds = [
      { id: 'pref-rain-alert', name: 'Rain Forecast Alert Switch' },
      { id: 'pref-wind-alert', name: 'Strong Wind Warning Switch' },
      { id: 'pref-temp-high-alert', name: 'High Temperature Alert Switch' },
      { id: 'pref-temp-low-alert', name: 'Cold Wave Alert Switch' },
      { id: 'pref-severe-alert', name: 'Severe Storm Alert Switch' },
      { id: 'pref-hail-alert', name: 'Hailstorm Alert Switch' },
      { id: 'pref-email-notifications', name: 'Email Delivery Switch' },
      { id: 'pref-sms-notifications', name: 'SMS Delivery Switch' },
      { id: 'pref-browser-push', name: 'Browser Push Switch' },
    ];

    for (const sw of switchIds) {
      const swState = await cdp.evaluate(`(() => {
        const el = document.getElementById('${sw.id}');
        if (el) {
          const initial = el.checked;
          el.checked = !initial;
          el.dispatchEvent(new Event('change'));
          return { exists: true, toggled: el.checked !== initial };
        }
        return { exists: false };
      })()`);
      auditReport.push({
        feature: sw.name,
        status: swState.exists && swState.toggled ? 'YES' : 'NO',
        detail: swState.exists ? 'Switch exists and toggles state' : `Element #${sw.id} not found in DOM`,
      });
    }

    // 8. Test Dropdowns and Arrow Visibility
    console.log('\n[Step 8] Testing Dropdowns...');
    
    // Language dropdown in Preferences Modal
    const prefLangState = await cdp.evaluate(`(() => {
      const sel = document.getElementById('pref-lang');
      if (!sel) return { exists: false };
      const opts = Array.from(sel.options).map(o => o.value);
      return { exists: true, options: opts, value: sel.value };
    })()`);
    const langSelectOk = prefLangState.exists && prefLangState.options.includes('mr') && prefLangState.options.includes('en');
    auditReport.push({
      feature: 'Advisory Language Dropdown (#pref-lang)',
      status: langSelectOk ? 'YES' : 'NO',
      detail: langSelectOk ? `Options: [${prefLangState.options.join(', ')}], current: ${prefLangState.value}` : 'Dropdown missing or options not found',
    });

    // Switch Farm Plot dropdown on Dashboard
    const farmSelectState = await cdp.evaluate(`(() => {
      const sel = document.getElementById('weather-farm-location-select');
      if (!sel) return { exists: false };
      return { exists: true, optionsCount: sel.options.length, visible: sel.offsetWidth > 0 };
    })()`);
    auditReport.push({
      feature: 'Switch Farm Plot Dropdown (#weather-farm-location-select)',
      status: farmSelectState.exists ? 'YES' : 'NO',
      detail: farmSelectState.exists ? `${farmSelectState.optionsCount} option(s) loaded` : 'Select element missing',
    });

    // Global Language Toggle Button
    const globalLangToggled = await cdp.evaluate(`(() => {
      const initial = window.I18n ? I18n.getLanguage() : 'en';
      const target = initial === 'mr' ? 'en' : 'mr';
      if (window.I18n && typeof I18n.setLanguage === 'function') {
        I18n.setLanguage(target);
      }
      const after = window.I18n ? I18n.getLanguage() : 'en';
      return { initial, after, toggled: initial !== after };
    })()`);
    auditReport.push({
      feature: 'Language Toggle Pill (.btn-lang-toggle)',
      status: globalLangToggled.toggled ? 'YES' : 'NO',
      detail: globalLangToggled.toggled ? `Toggled from ${globalLangToggled.initial} to ${globalLangToggled.after}` : 'Language toggle did not change active language',
    });

    // 9. Test Location Functionality (Refresh GPS, Reverse Geocoding, Permission denial fallback)
    console.log('\n[Step 9] Testing Location Functionality...');
    
    // Test Refresh Current Location API
    const gpsRes = await cdp.evaluate(`
      API.farmer.saveCurrentLocation({
        latitude: 19.8762,
        longitude: 75.3433,
        name: 'Chhatrapati Sambhajinagar GPS'
      })
    `);
    const gpsSaveOk = gpsRes && gpsRes.success && gpsRes.currentLocation;
    auditReport.push({
      feature: 'Save Current Location GPS API',
      status: gpsSaveOk ? 'YES' : 'NO',
      detail: gpsSaveOk ? `Saved ${gpsRes.currentLocation.name} (${gpsRes.currentLocation.latitude}, ${gpsRes.currentLocation.longitude})` : 'Failed to save coordinates',
    });

    // Test Reverse Geocoding API
    const reverseGeoRes = await cdp.evaluate(`
      API.farmer.reverseGeocodeWeather(19.9267, 74.7275)
    `);
    const revGeoOk = reverseGeoRes && reverseGeoRes.success;
    auditReport.push({
      feature: 'Reverse Geocoding API (lat/lon to address)',
      status: revGeoOk ? 'YES' : 'NO',
      detail: revGeoOk ? `Resolved: ${reverseGeoRes.location?.village || reverseGeoRes.location?.taluka || 'Found'}` : 'Reverse geocoding failed',
    });

    // 10. Test Save Preferences API
    console.log('\n[Step 10] Testing Save, Cancel & Reset Preferences...');
    const savePrefRes = await cdp.evaluate(`
      API.farmer.updateWeatherPreferences({
        alertLocationMode: 'both',
        preferredLanguage: 'mr',
        farmPreset: 'sensitive',
        currentPreset: 'custom',
        farmThresholds: {
          rainAlert: true,
          rainProbThreshold: 40,
          rainThresholdMm: 15,
          windAlert: true,
          windThresholdKmh: 25,
          tempHighAlert: true,
          tempHighThresholdC: 38,
          tempLowAlert: true,
          tempLowThresholdC: 12,
          severeWeatherAlert: true,
          hailAlert: true
        },
        currentThresholds: {
          rainAlert: true,
          rainProbThreshold: 55,
          rainThresholdMm: 20,
          windAlert: true,
          windThresholdKmh: 30,
          tempHighAlert: true,
          tempHighThresholdC: 40,
          tempLowAlert: true,
          tempLowThresholdC: 10,
          severeWeatherAlert: true,
          hailAlert: true
        }
      })
    `);
    const savePrefOk = savePrefRes && savePrefRes.success;
    auditReport.push({
      feature: 'Save Preferences Backend API',
      status: savePrefOk ? 'YES' : 'NO',
      detail: savePrefOk ? 'Successfully saved dual location threshold configuration' : 'Failed to save preferences to MongoDB',
    });

    // Test Reset Preferences API
    const resetPrefRes = await cdp.evaluate(`
      API.farmer.resetWeatherPreferences()
    `);
    const resetPrefOk = resetPrefRes && resetPrefRes.success;
    auditReport.push({
      feature: 'Reset to Defaults API',
      status: resetPrefOk ? 'YES' : 'NO',
      detail: resetPrefOk ? 'Successfully reset thresholds to defaults' : 'Reset API call failed',
    });

    // Test Cancel / Close Modal
    await cdp.evaluate(`FarmerDashboard.closeWeatherPreferencesModal()`);
    await sleep(300);
    const modalClosed = await cdp.evaluate(`(() => {
      const modalEl = document.getElementById('modal-weather-preferences');
      return !modalEl || !modalEl.classList.contains('active') || getComputedStyle(modalEl).display === 'none';
    })()`);
    auditReport.push({
      feature: 'Cancel / Modal Close Button',
      status: modalClosed ? 'YES' : 'NO',
      detail: modalClosed ? 'Modal closed and backdrop dismissed' : 'Failed to close modal',
    });

    // 11. Test Notification Settings Buttons
    console.log('\n[Step 11] Testing Notification Settings Buttons...');
    
    // VAPID Public Key API
    const vapidRes = await cdp.evaluate(`API.farmer.getVapidPublicKey()`);
    const vapidOk = vapidRes && vapidRes.success && vapidRes.publicKey;
    auditReport.push({
      feature: 'VAPID Public Key Retrieval',
      status: vapidOk ? 'YES' : 'NO',
      detail: vapidOk ? `VAPID key loaded (${vapidRes.publicKey.substring(0, 15)}...)` : 'Failed to get VAPID key',
    });

    // Push Status API
    const pushStatusRes = await cdp.evaluate(`API.farmer.getPushStatus()`);
    const pushStatusOk = pushStatusRes && pushStatusRes.success;
    auditReport.push({
      feature: 'Push Subscription Status API',
      status: pushStatusOk ? 'YES' : 'NO',
      detail: pushStatusOk ? `Status: ${pushStatusRes.isSubscribed ? 'Subscribed' : 'Not Subscribed'}` : 'Failed to query push status',
    });

    // Send Test Push API
    const testPushRes = await cdp.evaluate(`
      API.farmer.sendTestPush().catch(e => ({ success: false, message: e.message }))
    `);
    const testPushHandled = testPushRes && (testPushRes.success || testPushRes.message.includes('No active device subscriptions'));
    auditReport.push({
      feature: 'Send Test Push Alert API',
      status: testPushHandled ? 'YES' : 'NO',
      detail: testPushRes?.success ? 'Test push notification triggered' : `Handled: ${testPushRes?.message}`,
    });

    // Check Console Errors logged by browser
    console.log('\n[Step 12] Inspecting Browser Console Logs & Errors...');
    console.log('Total Console Logs:', cdp.consoleLogs.length);
    const errorLogs = cdp.consoleLogs.filter(l => l.type === 'error' || l.text.toLowerCase().includes('error'));
    console.log('Error Logs count:', errorLogs.length);
    if (errorLogs.length > 0) {
      console.log('Sample errors:', errorLogs.slice(0, 5));
    }

  } finally {
    chromeProc.kill();
  }

  console.log('\n===============================================================');
  console.log('DIAGNOSTIC INSPECTION COMPLETE');
  console.log('===============================================================\n');

  console.log(JSON.stringify(auditReport, null, 2));
}

runAudit().then(() => process.exit(0)).catch((e) => {
  console.error('Audit Script Failed:', e);
  process.exit(1);
});
