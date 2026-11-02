const fs = require('fs');
const path = require('path');

console.log('====================================================');
console.log('   Farm Ledger - DOM & UI Verification Suite        ');
console.log('====================================================\n');

let passed = 0;
let total = 0;

function check(desc, condition) {
  total++;
  if (condition) {
    passed++;
    console.log(`[PASS] ${desc}`);
  } else {
    console.error(`[FAIL] ${desc}`);
  }
}

// 1. Read files
const html = fs.readFileSync('public/index.html', 'utf8');
const css = fs.readFileSync('public/css/style.css', 'utf8');
const authJs = fs.readFileSync('public/js/auth.js', 'utf8');
const i18nJs = fs.readFileSync('public/js/i18n.js', 'utf8');

// 2. Check layout elements in index.html
check('Two-panel main card present (#view-auth .auth-main-card)', html.includes('auth-main-card') && html.includes('auth-left-panel') && html.includes('auth-right-panel'));
check('Left panel branding present with logo and tagline', html.includes('auth-left-brand') && html.includes('taglineBranding'));
check('Left panel "Welcome Back!" and "Grow Smarter" headlines present', html.includes('auth-welcome-hero') && html.includes('growSmarterHeadline'));
check('Left panel 3 feature pill cards present', html.includes('featureTrackEarnings') && html.includes('featureAiAdvice') && html.includes('featureConnectWorkers'));
check('Left panel cursive message present', html.includes('auth-cursive-quote') && html.includes('togetherGreener'));

// 3. Right panel header and form
check('Right panel scenic tractor header image present', html.includes('auth-scenic-top.png'));
check('Sprout badge cutout and "Sign in to Farm Ledger" title present', html.includes('auth-sprout-badge') && html.includes('signInToFarmLedger'));
check('Role selection tabs present (Farmer Portal & Worker Portal)', html.includes('id="tab-role-farmer"') && html.includes('id="tab-role-worker"'));
check('Email/phone input with icon present', html.includes('id="login-email"') && html.includes('enterEmailOrPhone') && html.includes('fa-envelope'));
check('Password input with icon and show/hide toggle present', html.includes('id="login-password"') && html.includes('password-toggle-btn') && html.includes('fa-lock'));
check('Remember me checkbox and Forgot Password link present', html.includes('id="login-remember"') && html.includes('id="link-forgot-password"'));
check('Primary Sign In button with submit icon present', html.includes('id="login-btn-submit"') && html.includes('btn-auth-submit'));
check('Google Sign In button with official logo present', html.includes('id="btn-custom-google-login"') && html.includes('continueWithGoogle'));
check('Sign Up navigation link present', html.includes('link-switch-to-register') && html.includes('signUpAsFarmer'));
check('Trust & Security banner present with shield icon', html.includes('auth-trust-banner') && html.includes('securePlatform') && html.includes('dataSafe'));

// 4. Registration form elements
check('Registration form preserved with required fields', html.includes('id="form-register"') && html.includes('id="reg-name"') && html.includes('id="reg-email"') && html.includes('id="reg-password"') && html.includes('id="reg-confirm-password"'));
check('Farmer-specific fields preserved (Farm Name, Size, Location)', html.includes('id="reg-farm-name"') && html.includes('id="reg-farm-size"') && html.includes('id="reg-farm-location"'));
check('Worker-specific notice preserved', html.includes('id="worker-register-info"') && html.includes('id="worker-login-notice"'));

// 5. Forgot Password Modal
check('Forgot password modal dialog present', html.includes('id="modal-forgot-password"') && html.includes('id="forgot-identifier"') && html.includes('id="btn-submit-forgot-modal"'));

// 6. CSS Styling Rules
check('CSS defines two-panel grid layout for desktop', css.includes('.auth-main-card') && css.includes('grid-template-columns: 46% 54%'));
check('CSS defines page backdrop and leaf accents', css.includes('auth-page-backdrop.jpg') && css.includes('.auth-leaf-tl') && css.includes('.auth-leaf-br'));
check('CSS defines tablet media query (max-width: 1024px)', css.includes('@media (max-width: 1024px)'));
check('CSS defines mobile stacked media query (max-width: 768px)', css.includes('@media (max-width: 768px)') && css.includes('grid-template-columns: 1fr'));
check('CSS defines small mobile rules (max-width: 480px)', css.includes('@media (max-width: 480px)'));

// 7. i18n Translation Keys
const requiredKeys = [
  'signInToFarmLedger',
  'emailOrPhoneLabel',
  'enterEmailOrPhone',
  'enterPassword',
  'forgotPassword',
  'securePlatform',
  'dataSafe',
  'growSmarterHeadline',
  'trustedPlatformDesc',
  'featureTrackEarnings',
  'featureAiAdvice',
  'featureConnectWorkers',
  'togetherGreener',
  'taglineBranding',
  'signInAsFarmer',
  'signInAsWorker',
  'signUpAsFarmer',
  'signUpAsWorker',
  'forgotPasswordModalTitle',
  'forgotPasswordModalDesc',
  'sendResetInstructions',
  'resetSentSuccess'
];

requiredKeys.forEach(k => {
  const inEn = i18nJs.includes(`${k}:`);
  const inMr = i18nJs.split('mr: {')[1].includes(`${k}:`);
  check(`i18n key '${k}' present in both English and Marathi`, inEn && inMr);
});

// 8. Auth.js logic
check('auth.js handles role tab switching dynamically', authJs.includes("farmerTab.classList.toggle('active'") && authJs.includes("workerTab.classList.toggle('active'"));
check('auth.js updates button text based on role', authJs.includes('signInAsWorker') && authJs.includes('signInAsFarmer'));
check('auth.js handles Forgot Password modal open/close/submit', authJs.includes('openForgotModal') && authJs.includes('closeForgotModal') && authJs.includes('resetSentSuccess'));
check('auth.js handles password show/hide eye toggle', authJs.includes('password-toggle-btn') && authJs.includes('fa-eye-slash') && authJs.includes('fa-eye'));
check('auth.js handles Remember Me persistence in localStorage', authJs.includes('farm_ledger_remembered_email'));

console.log(`\n====================================================`);
console.log(`Total Verified Checks: ${passed}/${total}`);
console.log(`====================================================`);

if (passed === total) {
  process.exit(0);
} else {
  process.exit(1);
}
