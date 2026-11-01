/**
 * Automated Verification: Personalized Google Authentication Welcome Greeting
 * Tests:
 * 1. Personalized name greeting generation in English & Marathi
 * 2. Role-specific subtitle generation for Farmer & Worker
 * 3. Session-based display flag: shows on Google login, clears immediately so refresh doesn't show it
 * 4. Re-triggers on subsequent Google login
 * 5. Does not show if auth fails
 */

const assert = require('assert');

// Test simulation of frontend welcome banner logic
function createGreetingEngine() {
  let lang = 'en';
  let sessionStorageData = {};
  let domBanner = {
    display: 'none',
    title: '',
    subtitle: '',
    avatar: '',
  };

  const getFirstName = (fullName) => {
    if (!fullName) return '';
    const trimmed = fullName.trim();
    return trimmed.split(/\s+/)[0] || trimmed;
  };

  const updateGoogleWelcomeText = (user) => {
    const firstName = getFirstName(user.name);
    if (lang === 'mr') {
      domBanner.title = `नमस्कार ${firstName}! Farm Ledger मध्ये तुमचे स्वागत आहे. 🌱`;
      domBanner.subtitle = user.role === 'worker'
        ? 'Google सह यशस्वीरित्या प्रमाणीकृत • कामगार पोर्टल डॅशबोर्ड'
        : 'Google सह यशस्वीरित्या प्रमाणीकृत • शेतकरी प्रशासक डॅशबोर्ड';
    } else {
      domBanner.title = `Welcome, ${firstName}! We're glad to have you back. 🌱`;
      domBanner.subtitle = user.role === 'worker'
        ? 'Authenticated with Google • Worker Portal Dashboard'
        : 'Authenticated with Google • Farmer Admin Dashboard';
    }
  };

  const onGoogleLoginSuccess = (user) => {
    sessionStorageData['farm_ledger_google_welcome_pending'] = JSON.stringify({
      name: user.name,
      role: user.role,
      avatar: user.avatar || '',
      timestamp: Date.now(),
    });
  };

  const onRenderDashboard = (user) => {
    const pendingRaw = sessionStorageData['farm_ledger_google_welcome_pending'];
    if (!pendingRaw) {
      return false; // Not displayed
    }

    // Consume flag immediately
    delete sessionStorageData['farm_ledger_google_welcome_pending'];

    const pending = JSON.parse(pendingRaw);
    updateGoogleWelcomeText(pending);
    domBanner.display = 'block';
    return true; // Displayed
  };

  return {
    setLang: (l) => { lang = l; },
    getLang: () => lang,
    getBanner: () => ({ ...domBanner }),
    onGoogleLoginSuccess,
    onRenderDashboard,
    getSessionStorage: () => ({ ...sessionStorageData }),
  };
}

console.log('====================================================');
console.log('🚀 TESTING PERSONALIZED GOOGLE WELCOME GREETING');
console.log('====================================================\n');

// TEST 1: English Farmer Greeting with First Name
console.log('TEST 1: English greeting for Farmer (Rahul Patil)...');
const engine1 = createGreetingEngine();
engine1.setLang('en');
engine1.onGoogleLoginSuccess({ name: 'Rahul Patil', role: 'farmer' });
const shown1 = engine1.onRenderDashboard({ name: 'Rahul Patil', role: 'farmer' });
assert.strictEqual(shown1, true, 'Greeting should be shown after Google login');
assert.strictEqual(
  engine1.getBanner().title,
  "Welcome, Rahul! We're glad to have you back. 🌱",
  'Title must match English personalized greeting format'
);
assert.strictEqual(
  engine1.getBanner().subtitle,
  'Authenticated with Google • Farmer Admin Dashboard',
  'Subtitle must reflect Farmer role'
);
console.log(' English Farmer greeting verified:', engine1.getBanner().title);

// TEST 2: Marathi Farmer Greeting with First Name
console.log('\nTEST 2: Marathi greeting for Farmer (राहुल पाटील)...');
const engine2 = createGreetingEngine();
engine2.setLang('mr');
engine2.onGoogleLoginSuccess({ name: 'राहुल पाटील', role: 'farmer' });
const shown2 = engine2.onRenderDashboard({ name: 'राहुल पाटील', role: 'farmer' });
assert.strictEqual(shown2, true);
assert.strictEqual(
  engine2.getBanner().title,
  'नमस्कार राहुल! Farm Ledger मध्ये तुमचे स्वागत आहे. 🌱',
  'Title must match Marathi personalized greeting format'
);
assert.strictEqual(
  engine2.getBanner().subtitle,
  'Google सह यशस्वीरित्या प्रमाणीकृत • शेतकरी प्रशासक डॅशबोर्ड'
);
console.log(' Marathi Farmer greeting verified:', engine2.getBanner().title);

// TEST 3: English Worker Greeting
console.log('\nTEST 3: English greeting for Worker (Vikram Shinde)...');
const engine3 = createGreetingEngine();
engine3.setLang('en');
engine3.onGoogleLoginSuccess({ name: 'Vikram Shinde', role: 'worker' });
const shown3 = engine3.onRenderDashboard({ name: 'Vikram Shinde', role: 'worker' });
assert.strictEqual(shown3, true);
assert.strictEqual(
  engine3.getBanner().title,
  "Welcome, Vikram! We're glad to have you back. 🌱"
);
assert.strictEqual(
  engine3.getBanner().subtitle,
  'Authenticated with Google • Worker Portal Dashboard'
);
console.log(' English Worker greeting verified:', engine3.getBanner().title);

// TEST 4: Marathi Worker Greeting
console.log('\nTEST 4: Marathi greeting for Worker (विक्रम शिंदे)...');
const engine4 = createGreetingEngine();
engine4.setLang('mr');
engine4.onGoogleLoginSuccess({ name: 'विक्रम शिंदे', role: 'worker' });
const shown4 = engine4.onRenderDashboard({ name: 'विक्रम शिंदे', role: 'worker' });
assert.strictEqual(shown4, true);
assert.strictEqual(
  engine4.getBanner().title,
  'नमस्कार विक्रम! Farm Ledger मध्ये तुमचे स्वागत आहे. 🌱'
);
assert.strictEqual(
  engine4.getBanner().subtitle,
  'Google सह यशस्वीरित्या प्रमाणीकृत • कामगार पोर्टल डॅशबोर्ड'
);
console.log(' Marathi Worker greeting verified:', engine4.getBanner().title);

// TEST 5: Verify greeting does NOT display on page refresh
console.log('\nTEST 5: Page refresh simulation (should NOT show greeting)...');
// Simulating refresh: onRenderDashboard called again with no new Google login
const refreshShown = engine1.onRenderDashboard({ name: 'Rahul Patil', role: 'farmer' });
assert.strictEqual(refreshShown, false, 'Greeting must not be shown on page refresh');
console.log(' Page refresh verified: greeting was suppressed.');

// TEST 6: Subsequent Google login shows greeting again
console.log('\nTEST 6: Subsequent Google login simulation (should show greeting again)...');
engine1.onGoogleLoginSuccess({ name: 'Rahul Patil', role: 'farmer' });
const reloginShown = engine1.onRenderDashboard({ name: 'Rahul Patil', role: 'farmer' });
assert.strictEqual(reloginShown, true, 'Greeting must show upon subsequent Google login');
console.log(' Subsequent login verified: greeting shown again.');

// TEST 7: Failed authentication does not set flag or show greeting
console.log('\nTEST 7: Failed authentication simulation...');
const engine7 = createGreetingEngine();
// Auth fails -> onGoogleLoginSuccess is NEVER called
const failedShown = engine7.onRenderDashboard({ name: 'Someone', role: 'farmer' });
assert.strictEqual(failedShown, false, 'Failed auth must never show greeting');
console.log(' Failed authentication verified: greeting is not shown.');

console.log('\n====================================================');
console.log('🎉 ALL 7 GOOGLE WELCOME GREETING TESTS PASSED!');
console.log('====================================================\n');
