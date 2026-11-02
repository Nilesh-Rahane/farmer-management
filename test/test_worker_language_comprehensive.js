const fs = require('fs');
const path = require('path');

// Extract translations from public/js/i18n.js
const i18nContent = fs.readFileSync(path.join(__dirname, '../public/js/i18n.js'), 'utf8');

// Evaluate translations object in sandbox
const sandbox = {};
const fn = new Function('sandbox', `
  let localStorageData = {};
  const localStorage = {
    getItem: (k) => localStorageData[k] || null,
    setItem: (k, v) => { localStorageData[k] = v; },
    removeItem: (k) => { delete localStorageData[k]; }
  };
  const window = {
    addEventListener: () => {},
    dispatchEvent: () => {}
  };
  const document = {
    documentElement: { lang: 'en', setAttribute: () => {} },
    querySelectorAll: () => [],
    getElementById: () => null
  };
  ${i18nContent}
  sandbox.I18n = I18n;
  sandbox.localStorageData = localStorageData;
`);

fn(sandbox);
const I18n = sandbox.I18n;

console.log('--- 1. Testing Translation Dictionaries ---');
const allTrans = I18n.getTranslations();
const enKeys = Object.keys(allTrans.en);
const mrKeys = Object.keys(allTrans.mr);

console.log(`Total EN keys: ${enKeys.length}`);
console.log(`Total MR keys: ${mrKeys.length}`);

// Check symmetry
const missingInMr = enKeys.filter(k => !allTrans.mr[k]);
const missingInEn = mrKeys.filter(k => !allTrans.en[k]);

console.log('Keys missing in Marathi:', missingInMr.length ? missingInMr : 'None (100% complete)');
console.log('Keys missing in English:', missingInEn.length ? missingInEn : 'None (100% complete)');

// 2. Scan Worker Portal DOM for data-i18n attributes
console.log('\n--- 2. Verifying Worker Portal HTML Keys ---');
const indexHtml = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const workerStart = indexHtml.indexOf('id="view-worker"');
const workerEnd = indexHtml.indexOf('<!-- ========================================================================= -->', workerStart + 100);
const workerHtml = indexHtml.slice(workerStart, workerEnd > -1 ? workerEnd : undefined);

const regexI18n = /data-i18n="([^"]+)"/g;
let match;
const workerKeys = new Set();
while ((match = regexI18n.exec(workerHtml)) !== null) {
  workerKeys.add(match[1]);
}

console.log(`Found ${workerKeys.size} distinct data-i18n keys in Worker Portal HTML.`);
const unmappedWorkerKeys = [];
workerKeys.forEach(key => {
  if (!allTrans.mr[key] || !allTrans.en[key]) {
    unmappedWorkerKeys.push(key);
  }
});

console.log('Unmapped Worker Portal keys:', unmappedWorkerKeys.length ? unmappedWorkerKeys : 'Zero! All keys present in both languages.');

// 3. Verify user name elements do NOT have data-i18n
console.log('\n--- 3. Verifying User & Farmer Name Protection ---');
const workerUserNameRegex = /id="worker-user-name"[^>]*data-i18n/i;
const workerHeroNameRegex = /id="worker-hero-name"[^>]*data-i18n/i;

console.log('worker-user-name has data-i18n?', workerUserNameRegex.test(workerHtml));
console.log('worker-hero-name has data-i18n?', workerHeroNameRegex.test(workerHtml));

if (!workerUserNameRegex.test(workerHtml) && !workerHeroNameRegex.test(workerHtml)) {
  console.log('PASS: Worker personal names will NOT be overwritten during language switching.');
} else {
  console.error('FAIL: User names still have data-i18n attributes!');
}

// 4. Test Language Switching & Persistence Simulation
console.log('\n--- 4. Testing Language Switching & Persistence Logic ---');
// Switch to Marathi
I18n.setLanguage('mr');
console.log('Current language after setLanguage("mr"):', I18n.getLanguage());
console.log('Persisted in localStorage:', sandbox.localStorageData['farm_ledger_lang']);
console.log('t("workerPortal"):', I18n.t('workerPortal'));
console.log('t("myAttendance"):', I18n.t('myAttendance'));
console.log('t("myPayments"):', I18n.t('myPayments'));
console.log('t("kpiTotalEarnings"):', I18n.t('kpiTotalEarnings'));
console.log('t("kpiDaysWorked"):', I18n.t('kpiDaysWorked'));

// Switch to English
I18n.setLanguage('en');
console.log('\nCurrent language after setLanguage("en"):', I18n.getLanguage());
console.log('Persisted in localStorage:', sandbox.localStorageData['farm_ledger_lang']);
console.log('t("workerPortal"):', I18n.t('workerPortal'));
console.log('t("myAttendance"):', I18n.t('myAttendance'));
console.log('t("myPayments"):', I18n.t('myPayments'));
console.log('t("kpiTotalEarnings"):', I18n.t('kpiTotalEarnings'));
console.log('t("kpiDaysWorked"):', I18n.t('kpiDaysWorked'));

// 5. Check Crop Doctor keys in both languages
console.log('\n--- 5. Checking Crop Doctor Translation Keys ---');
const cropDoctorKeys = [
  'navCropDoctor', 'cropDoctorTitle', 'cropDoctorSub', 'cropDoctorUploadHeader',
  'cropDoctorResultsHeader', 'cropDoctorObservations', 'cropDoctorDetectedIssue',
  'cropDoctorAlternativeCauses', 'cropDoctorRemedies', 'cropDoctorDisclaimer',
  'cropDoctorHistoryHeader', 'cropDoctorConfidence'
];

let allCdPresent = true;
cropDoctorKeys.forEach(k => {
  const enVal = allTrans.en[k];
  const mrVal = allTrans.mr[k];
  if (!enVal || !mrVal) {
    console.error(`Missing Crop Doctor key: ${k}`);
    allCdPresent = false;
  }
});
if (allCdPresent) {
  console.log('PASS: All Crop Doctor keys are properly localized in EN and MR.');
}

// 6. Mobile Sidebar Responsive CSS Check
console.log('\n--- 6. Checking Mobile Sidebar Styles & Rules ---');
const wpCss = fs.readFileSync(path.join(__dirname, '../public/css/workerPortal.css'), 'utf8');
const styleCss = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');

const hasMobileOpen = wpCss.includes('.mobile-open');
const hasSidebarOverlay = styleCss.includes('.sidebar-overlay') || wpCss.includes('.sidebar-overlay');
const hasOverflowXHidden = wpCss.includes('overflow-x: hidden');
const hasScrollableSidebar = wpCss.includes('overflow-y: auto');
const hasAriaExpanded = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8').includes('aria-expanded');

console.log('.mobile-open class supported in CSS:', hasMobileOpen);
console.log('sidebar-overlay supported in CSS:', hasSidebarOverlay);
console.log('overflow-x: hidden enforced:', hasOverflowXHidden);
console.log('sidebar content scrollable (overflow-y: auto):', hasScrollableSidebar);
console.log('aria-expanded toggle supported in JS:', hasAriaExpanded);

if (hasMobileOpen && hasSidebarOverlay && hasOverflowXHidden && hasScrollableSidebar && hasAriaExpanded) {
  console.log('PASS: All Mobile Sidebar requirements verified.');
}
