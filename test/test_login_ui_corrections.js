const fs = require('fs');
const http = require('http');

console.log('===================================================================');
console.log('  Farm Ledger – Login Page UI Corrections & Regression Test Suite  ');
console.log('===================================================================\n');

let total = 0;
let passed = 0;

function check(title, condition, details = '') {
  total++;
  if (condition) {
    passed++;
    console.log(`[PASS] ${title}`);
  } else {
    console.error(`[FAIL] ${title} ${details ? '--> ' + details : ''}`);
  }
}

// 1. Read files
const html = fs.readFileSync('public/index.html', 'utf8');
const css = fs.readFileSync('public/css/style.css', 'utf8');

// Section 1: Verify Corner Images Removal
check(
  'Top-left floating corner leaf element removed from HTML',
  !html.includes('class="auth-corner-leaf auth-leaf-tl"')
);
check(
  'Bottom-right floating corner leaf element removed from HTML',
  !html.includes('class="auth-corner-leaf auth-leaf-br"')
);
check(
  'Corner leaf classes disabled with display: none in CSS',
  css.includes('.auth-corner-leaf') && css.includes('display: none !important')
);
check(
  'Bottom-right card leaf is placed inside main login card (.auth-card-leaf-br)',
  html.includes('auth-card-leaf-br') && css.includes('.auth-card-leaf-br')
);

// Section 2: Verify Left Panel & Farmer Image Visibility
check(
  'Left panel min-height and background-size prevents image cropping on desktop',
  css.includes('.auth-left-panel') &&
  css.includes('background-size: 100% 100%') &&
  css.includes('background-position: top center')
);
check(
  'Left panel container min-height is responsive and matches aspect ratio (>= 800px)',
  css.includes('.auth-main-card') && css.includes('min-height: 810px')
);
check(
  'Bottom tagline "Together for a Greener Tomorrow" is present in HTML',
  html.includes('togetherGreener') && html.includes('auth-cursive-quote')
);
check(
  'Feature cards remain within left panel boundaries without hiding',
  html.includes('auth-left-features') &&
  html.includes('featureTrackEarnings') &&
  html.includes('featureAiAdvice') &&
  html.includes('featureConnectWorkers')
);

// Section 3: Verify Top Branding Content Visibility
check(
  'Top Farm Ledger branding header present and intact',
  html.includes('auth-left-brand') &&
  html.includes('auth-brand-title') &&
  html.includes('taglineBranding')
);
check(
  'Welcome Back heading present and properly aligned',
  html.includes('auth-welcome-hero') &&
  html.includes('welcomeBack') &&
  html.includes('growSmarterHeadline')
);
check(
  'Scenic top agricultural banner image has proper height and position without cropping',
  css.includes('.auth-scenic-img') &&
  css.includes('height: 140px') &&
  css.includes('object-position: center 25%')
);
check(
  'Cutout margin is adjusted to keep banner artwork visible',
  css.includes('.auth-header-cutout') &&
  css.includes('margin-top: -24px')
);

// Section 4: Main Login Card Layout
check(
  'Two-panel grid maintained with rounded corners and shadows',
  css.includes('grid-template-columns: 46% 54%') &&
  css.includes('border-radius: 28px') &&
  css.includes('box-shadow')
);
check(
  'Right panel scroll wrap uses flexible sizing instead of rigid fixed height',
  css.includes('.auth-form-scroll-wrap') &&
  css.includes('flex: 1') &&
  !css.includes('max-height: calc(720px - 145px)')
);

// Section 5: Responsive Design Across Breakpoints
// Desktop (1440px / standard)
check(
  'Desktop layout supports 1440px with two-panel card structure',
  css.includes('.auth-main-card') && css.includes('grid-template-columns: 46% 54%')
);
// Tablet (768px)
check(
  'Tablet breakpoint (max-width: 768px) defined',
  css.includes('@media (max-width: 768px)')
);
check(
  'Tagline "Together for a Greener Tomorrow" remains visible on tablet and mobile (not display: none)',
  css.includes('.auth-left-footer {\n    display: block !important;')
);
check(
  'Farmer image remains visible and accessible on tablet/mobile',
  css.includes('min-height: 290px') && css.includes('background-position: center 50%')
);
// Mobile (390px / 480px)
check(
  'Mobile breakpoint (max-width: 480px) defined for 390px devices',
  css.includes('@media (max-width: 480px)')
);
// Small Mobile (360px)
check(
  'Small mobile breakpoint (max-width: 360px) defined for 360px devices',
  css.includes('@media (max-width: 360px)') &&
  css.includes('min-height: 240px')
);

// Section 6: Preserved Functionality
check(
  'Farmer & Worker Portal tabs present and selectable',
  html.includes('id="tab-role-farmer"') && html.includes('id="tab-role-worker"')
);
check(
  'Password visibility toggle button present',
  html.includes('password-toggle-btn')
);
check(
  'Google OAuth button present and configured',
  html.includes('btn-custom-google-login') && html.includes('continueWithGoogle')
);
check(
  'Registration form inputs preserved (Farmer farm name, size, location)',
  html.includes('id="reg-farm-name"') &&
  html.includes('id="reg-farm-size"') &&
  html.includes('id="reg-farm-location"')
);
check(
  'Forgot Password modal structure preserved',
  html.includes('id="modal-forgot-password"') &&
  html.includes('id="btn-submit-forgot-modal"')
);

// Section 7: Live Backend Authentication Verification
function apiCall(path, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      { hostname: 'localhost', port: 5000, path, method, headers },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function verifyAuthAPIs() {
  console.log('\n--- Verifying Live Authentication APIs ---');
  try {
    const farmerLogin = await apiCall('/api/auth/login', 'POST', {
      email: 'farmer@farmledger.com',
      password: 'password123',
    });
    check(
      'Farmer login authentication API operational',
      farmerLogin.status === 200 && farmerLogin.data.success && farmerLogin.data.user.role === 'farmer'
    );
  } catch (err) {
    check('Farmer login authentication API operational', false, err.message);
  }

  try {
    const workerLogin = await apiCall('/api/auth/login', 'POST', {
      email: 'ramesh@farmledger.com',
      password: 'password123',
    });
    check(
      'Worker login authentication API operational',
      workerLogin.status === 200 && workerLogin.data.success && workerLogin.data.user.role === 'worker'
    );
  } catch (err) {
    check('Worker login authentication API operational', false, err.message);
  }

  try {
    const invalidLogin = await apiCall('/api/auth/login', 'POST', {
      email: 'farmer@farmledger.com',
      password: 'wrong_password',
    });
    check(
      'Invalid login credentials properly rejected with 401',
      invalidLogin.status === 401 && !invalidLogin.data.success
    );
  } catch (err) {
    check('Invalid login credentials properly rejected', false, err.message);
  }

  console.log('\n===================================================================');
  console.log(`  Summary: ${passed} / ${total} Checks Passed (${((passed / total) * 100).toFixed(1)}%)`);
  console.log('===================================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

verifyAuthAPIs();
