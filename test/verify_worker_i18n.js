const fs = require('fs');

const html = fs.readFileSync('public/index.html', 'utf8');
const i18nContent = fs.readFileSync('public/js/i18n.js', 'utf8');

// Extract all data-i18n keys inside #view-worker
const viewWorkerMatch = html.match(/<div id="view-worker"[\s\S]*?<\/main>\s*<\/div>/);
if (!viewWorkerMatch) {
  console.error('Could not find #view-worker in index.html');
  process.exit(1);
}

const workerHtml = viewWorkerMatch[0];
const matches = [...workerHtml.matchAll(/data-i18n="([^"]+)"/g)];
const keys = [...new Set(matches.map(m => m[1]))];

console.log(`Found ${keys.length} unique data-i18n keys in #view-worker:`, keys);

const missingInFile = [];
for (const k of keys) {
  if (!i18nContent.includes(`${k}:`)) {
    missingInFile.push(k);
  }
}

if (missingInFile.length === 0) {
  console.log(`PASS: All ${keys.length} data-i18n keys are defined in i18n.js!`);
} else {
  console.warn('Warning: Some keys might be missing in i18n.js:', missingInFile);
}
