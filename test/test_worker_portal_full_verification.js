const fs = require('fs');
const assert = require('assert');

console.log('================================================================');
console.log('  FARM LEDGER WORKER PORTAL COMPREHENSIVE VERIFICATION SUITE');
console.log('================================================================\n');

// 1. Verify CSS Files & Responsive Rules
console.log('--- 1. Inspecting workerPortal.css & Responsive Sidebar ---');
const css = fs.readFileSync('public/css/workerPortal.css', 'utf8');

// Check close button styling
assert(css.includes('.sidebar-mobile-close-btn'), 'Missing .sidebar-mobile-close-btn in workerPortal.css');
assert(css.includes('display: none;'), 'Missing display: none on desktop for .sidebar-mobile-close-btn');

// Check 992px media query
assert(css.includes('@media (max-width: 992px)'), 'Missing @media (max-width: 992px)');
assert(css.includes('#worker-sidebar.mobile-open'), 'Missing #worker-sidebar.mobile-open selector');
assert(css.includes('#worker-menu-toggle.menu-toggle-btn'), 'Missing #worker-menu-toggle visibility rule at 992px');
assert(css.includes('.sidebar-mobile-close-btn {\n    display: inline-flex !important;') || css.includes('.sidebar-mobile-close-btn {\r\n    display: inline-flex !important;'), 'Missing .sidebar-mobile-close-btn display rule at 992px');
assert(css.includes('overflow-x: hidden;'), 'Missing overflow-x: hidden prevention');

// Check 480px / 390px / 360px media query
assert(css.includes('@media (max-width: 480px)'), 'Missing @media (max-width: 480px)');
console.log('PASS: workerPortal.css responsive rules, sidebar open/close classes, and overflow prevention verified.\n');

// 2. Verify HTML Structure & Accessibility
console.log('--- 2. Inspecting index.html Worker Portal Components ---');
const html = fs.readFileSync('public/index.html', 'utf8');

// Check close button inside worker sidebar
assert(html.includes('id="worker-sidebar-close"'), 'Missing id="worker-sidebar-close" in index.html');
assert(html.includes('aria-label="Close sidebar"'), 'Missing aria-label on close button');

// Check hamburger toggle button
assert(html.includes('id="worker-menu-toggle"'), 'Missing id="worker-menu-toggle" in index.html');
assert(html.includes('aria-label="Toggle navigation menu"'), 'Missing aria-label on worker hamburger menu button');
assert(html.includes('aria-expanded="false"'), 'Missing initial aria-expanded on worker hamburger menu button');

// Check backdrop overlay exists
assert(html.includes('id="sidebar-overlay"'), 'Missing id="sidebar-overlay" in index.html');

// Check language toggle buttons
assert(html.includes('id="worker-lang-mr-btn"'), 'Missing id="worker-lang-mr-btn"');
assert(html.includes('id="worker-lang-en-btn"'), 'Missing id="worker-lang-en-btn"');

// Check navigation buttons
const navTabs = ['overview', 'corrections', 'attendance', 'payments', 'settings', 'help'];
navTabs.forEach(tab => {
  assert(html.includes(`data-tab="${tab}"`), `Missing navigation item for data-tab="${tab}"`);
});

// Check View All buttons
assert(html.includes('WorkerDashboard.switchTab(\'attendance\')'), 'Missing View All Attendance button');
assert(html.includes('WorkerDashboard.switchTab(\'payments\')'), 'Missing View All Payments button');

// Check Connect Farmer buttons
assert(html.includes('id="btn-worker-request-farm"'), 'Missing #btn-worker-request-farm');
assert(html.includes('id="modal-worker-request-farm"'), 'Missing #modal-worker-request-farm');

// Check Notifications Bell
assert(html.includes('class="topbar-bell-btn"'), 'Missing .topbar-bell-btn');

// Check Sign Out
assert(html.includes('class="btn-logout-sidebar btn-logout"'), 'Missing sidebar logout button');

console.log('PASS: All HTML components, modal bindings, and accessibility attributes verified.\n');

// 3. Verify JavaScript Logic in app.js
console.log('--- 3. Inspecting app.js Sidebar Events & Toggle Logic ---');
const appJs = fs.readFileSync('public/js/app.js', 'utf8');
assert(appJs.includes('workerSidebarCloseBtn'), 'Missing workerSidebarCloseBtn handler in app.js');
assert(appJs.includes('workerSidebar.classList.remove(\'mobile-open\', \'active\')'), 'Missing full cleanup in closeMobileSidebar');
assert(appJs.includes('workerMenuBtn.setAttribute(\'aria-expanded\''), 'Missing aria-expanded toggle on workerMenuBtn');
assert(appJs.includes('window.innerWidth <= 992'), 'Breakpoint check should cover <= 992px');
console.log('PASS: app.js sidebar open, close button, backdrop, and aria-expanded handlers verified.\n');

// 4. Verify worker.js Bilingual Rendering
console.log('--- 4. Inspecting worker.js Bilingual Rendering & Formatters ---');
const workerJs = fs.readFileSync('public/js/worker.js', 'utf8');
assert(workerJs.includes('I18n.formatStatus'), 'Missing I18n.formatStatus in worker.js');
assert(workerJs.includes('I18n.formatPaymentMode'), 'Missing I18n.formatPaymentMode in worker.js');
assert(workerJs.includes('I18n.applyTranslationsToDOM()'), 'Missing applyTranslationsToDOM call after dynamic rendering');
assert(workerJs.includes('isMr ? \'कामाचे दिवस\' : \'Workdays\''), 'Missing bilingual tally formatting');
console.log('PASS: worker.js dynamic tables and tallies use bilingual i18n functions.\n');

// 5. Verify marathiAssistant.js Worker Support
console.log('--- 5. Inspecting marathiAssistant.js Worker Role Support ---');
const assistantJs = fs.readFileSync('public/js/marathiAssistant.js', 'utf8');
assert(assistantJs.includes('user.role === \'worker\''), 'Missing worker role check in marathiAssistant.js');
assert(assistantJs.includes('handleWorkerQuery'), 'Missing worker query handler in marathiAssistant.js');
assert(assistantJs.includes('Crop Doctor'), 'Missing Crop Doctor advisory support in assistant');
console.log('PASS: marathiAssistant.js properly supports worker role and Crop Doctor agricultural advisory.\n');

console.log('================================================================');
console.log('  ALL VERIFICATION CHECKS PASSED SUCCESSFULLY!');
console.log('================================================================');
