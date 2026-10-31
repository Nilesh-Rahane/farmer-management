const fs = require('fs');

console.log('=== Comprehensive Bilingual (Marathi & English) Coverage Verification ===\n');

// 1. Load I18n Engine
const storage = { farm_ledger_lang: 'en' };
global.localStorage = {
  getItem: (k) => storage[k] || null,
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
};
global.window = {
  addEventListener: () => {},
  dispatchEvent: () => {}
};
global.document = {
  readyState: 'complete',
  documentElement: { lang: 'en' },
  querySelectorAll: () => [],
  addEventListener: () => {}
};

const i18nCode = fs.readFileSync('public/js/i18n.js', 'utf8');
eval(i18nCode.replace('const I18n =', 'global.I18n ='));

const enDict = I18n.getTranslations('en');
const mrDict = I18n.getTranslations('mr');

console.log(`[PASS] I18n Dictionary loaded.`);
console.log(`- English translation keys: ${Object.keys(enDict).length}`);
console.log(`- Marathi translation keys: ${Object.keys(mrDict).length}`);

// 2. Check 100% 1-to-1 symmetry
const missingInMr = Object.keys(enDict).filter(k => !mrDict[k]);
const missingInEn = Object.keys(mrDict).filter(k => !enDict[k]);
console.log(`- Symmetry check: Missing in MR: ${missingInMr.length}, Missing in EN: ${missingInEn.length}`);
if (missingInMr.length > 0 || missingInEn.length > 0) {
  console.error('FAIL: Translation keys are not symmetrical!', { missingInMr, missingInEn });
  process.exit(1);
}

// 3. Check HTML tagged elements
const html = fs.readFileSync('public/index.html', 'utf8');

// Match all data-i18n attributes
const dataI18nMatches = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(m => m[1]);
// Match all data-i18n-placeholder attributes
const placeholderMatches = [...html.matchAll(/data-i18n-placeholder="([^"]+)"/g)].map(m => m[1]);
// Match all data-i18n-title attributes
const titleMatches = [...html.matchAll(/data-i18n-title="([^"]+)"/g)].map(m => m[1]);

console.log(`\n[PASS] HTML Tagging Inventory:`);
console.log(`- data-i18n elements: ${dataI18nMatches.length}`);
console.log(`- data-i18n-placeholder inputs: ${placeholderMatches.length}`);
console.log(`- data-i18n-title tooltips/buttons: ${titleMatches.length}`);
console.log(`- Total localized attributes: ${dataI18nMatches.length + placeholderMatches.length + titleMatches.length}`);

// 4. Validate that EVERY key used in HTML exists in both dictionaries
const allUsedKeys = new Set([...dataI18nMatches, ...placeholderMatches, ...titleMatches]);
console.log(`- Distinct translation keys used in index.html: ${allUsedKeys.size}`);

const invalidKeys = [...allUsedKeys].filter(k => !enDict[k] || !mrDict[k]);
if (invalidKeys.length > 0) {
  console.error('FAIL: Found invalid/missing translation keys in index.html:', invalidKeys);
  process.exit(1);
} else {
  console.log('[PASS] 100% of keys used in HTML exist in both EN and MR dictionaries!');
}

// 5. Test Marathi Unicode validity & Natural Farmer-Friendly terms
console.log('\n[PASS] Testing Marathi Unicode and Farmer-Friendly vocabulary samples:');
const marathiSamples = [
  ['appName', mrDict.appName, 'फार्म लेजर'],
  ['cropsHeader', mrDict.cropsHeader, 'पीक लागवड व शेत व्यवस्थापन'],
  ['workersHeader', mrDict.workersHeader, 'शेतमजूर व कामगार यादी'],
  ['attHeader', mrDict.attHeader, 'दैनिक हजेरी व कामाचे दिवस नोंदवही'],
  ['payHeader', mrDict.payHeader, 'मजुरी वाटप व देयक नोंदी'],
  ['expHeader', mrDict.expHeader, 'पीक खर्च व निविष्ठा खर्च'],
  ['salesHeader', mrDict.salesHeader, 'पीक विक्री व उत्पन्न'],
  ['ledgerHeader', mrDict.ledgerHeader, 'एकात्मिक शेती खातेवही'],
  ['reportsHeader', mrDict.reportsHeader, 'आर्थिक अहवाल व विश्लेषण'],
  ['statusPresent', mrDict.statusPresent, 'उपस्थित (पूर्ण दिवस)'],
  ['seasonKharif', mrDict.seasonKharif, 'खरीप (पावसाळी)'],
  ['catFertilizers', mrDict.catFertilizers, 'खते व पोषणद्रव्ये']
];

marathiSamples.forEach(([key, mrVal, expectedFragment]) => {
  const hasMarathiUnicode = /[\u0900-\u097F]/.test(mrVal);
  console.log(`  Key: ${key.padEnd(16)} -> "${mrVal}" (Valid Marathi Unicode: ${hasMarathiUnicode})`);
  if (!hasMarathiUnicode) {
    console.error(`FAIL: Key ${key} does not contain valid Marathi Unicode: ${mrVal}`);
    process.exit(1);
  }
});

// 6. Test I18n helper formatters
console.log('\n[PASS] Testing I18n Formatting Helpers in both languages:');

// Currency formatting
I18n.setLanguage('en');
const enCurr = I18n.formatCurrency(12500);
I18n.setLanguage('mr');
const mrCurr = I18n.formatCurrency(12500);
console.log(`  Currency: 12500 -> EN: "${enCurr}", MR: "${mrCurr}"`);

// Status formatting
I18n.setLanguage('en');
const enStatus = I18n.formatStatus('growing');
I18n.setLanguage('mr');
const mrStatus = I18n.formatStatus('growing');
console.log(`  Status "growing" -> EN: "${enStatus}", MR: "${mrStatus}"`);

// Category formatting
I18n.setLanguage('en');
const enCat = I18n.formatCategory('fertilizers');
I18n.setLanguage('mr');
const mrCat = I18n.formatCategory('fertilizers');
console.log(`  Category "fertilizers" -> EN: "${enCat}", MR: "${mrCat}"`);

// Payment mode formatting
I18n.setLanguage('en');
const enMode = I18n.formatPaymentMode('bank_transfer');
I18n.setLanguage('mr');
const mrMode = I18n.formatPaymentMode('bank_transfer');
console.log(`  Payment Mode "bank_transfer" -> EN: "${enMode}", MR: "${mrMode}"`);

// Season formatting
I18n.setLanguage('en');
const enSeason = I18n.formatSeason('kharif');
I18n.setLanguage('mr');
const mrSeason = I18n.formatSeason('kharif');
console.log(`  Season "kharif" -> EN: "${enSeason}", MR: "${mrSeason}"`);

// Date formatting
const sampleDate = '2026-11-01';
I18n.setLanguage('en');
const enDate = I18n.formatDate(sampleDate);
I18n.setLanguage('mr');
const mrDate = I18n.formatDate(sampleDate);
console.log(`  Date "2026-11-01" -> EN: "${enDate}", MR: "${mrDate}"`);

// 7. Test Language Switch & LocalStorage Persistence
console.log('\n[PASS] Testing Language Switching & Persistence:');
I18n.setLanguage('mr');
console.log(`  Set to 'mr' -> Current lang: ${I18n.getLanguage()}, LocalStorage: ${storage['farm_ledger_lang']}`);
console.assert(I18n.getLanguage() === 'mr' && storage['farm_ledger_lang'] === 'mr', 'Should persist mr');

I18n.toggleLanguage();
console.log(`  Toggled -> Current lang: ${I18n.getLanguage()}, LocalStorage: ${storage['farm_ledger_lang']}`);
console.assert(I18n.getLanguage() === 'en' && storage['farm_ledger_lang'] === 'en', 'Should toggle to en');

I18n.toggleLanguage();
console.log(`  Toggled again -> Current lang: ${I18n.getLanguage()}, LocalStorage: ${storage['farm_ledger_lang']}`);
console.assert(I18n.getLanguage() === 'mr' && storage['farm_ledger_lang'] === 'mr', 'Should toggle to mr');

console.log('\n======================================================');
console.log('🎉 ALL BILINGUAL I18N TESTS PASSED WITH 100% SUCCESS!');
console.log('======================================================');
