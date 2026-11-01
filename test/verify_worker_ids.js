const fs = require('fs');
const html = fs.readFileSync('public/index.html', 'utf8');

const criticalIds = [
  'view-worker',
  'worker-sidebar',
  'worker-menu-toggle',
  'worker-avatar-letter',
  'worker-user-name',
  'worker-refresh-btn',
  'worker-no-farm-alert',
  'worker-alert-email',
  'btn-worker-request-farm-alert',
  'worker-invitations-card',
  'worker-invitations-count',
  'worker-invitations-list',
  'worker-farm-switcher-card',
  'worker-farm-select',
  'btn-worker-request-farm',
  'worker-farm-chips',
  'worker-hero-avatar',
  'worker-hero-name',
  'worker-hero-spec',
  'worker-hero-farm',
  'worker-kpi-earned',
  'worker-kpi-received',
  'worker-pending-box',
  'worker-kpi-pending',
  'worker-kpi-days',
  'worker-kpi-hours',
  'worker-tab-overview',
  'chart-worker-trends',
  'worker-recent-att-tbody',
  'worker-recent-pay-tbody',
  'worker-tab-attendance',
  'worker-att-days-tally',
  'worker-att-earned-tally',
  'worker-filter-att-status',
  'worker-full-att-tbody',
  'worker-tab-payments',
  'worker-pay-tally',
  'worker-filter-pay-mode',
  'worker-full-pay-tbody',
  'worker-tab-corrections',
  'worker-corr-total',
  'worker-corr-pending',
  'worker-corr-approved',
  'worker-corr-rejected',
  'nav-worker-corrections-badge',
  'worker-filter-corr-status',
  'btn-open-worker-correction',
  'worker-corrections-tbody',
  'modal-worker-request-farm',
  'form-worker-request-farm',
  'request-farmer-email',
  'request-farm-notes',
  'modal-worker-correction',
  'form-modal-worker-correction',
  'modal-correction-type',
  'modal-correction-date',
  'modal-correction-att-id',
  'correction-attendance-fields',
  'correction-salary-fields',
  'modal-correction-curr-status',
  'modal-correction-req-status',
  'modal-correction-req-hours',
  'modal-correction-curr-amount',
  'modal-correction-req-amount',
  'modal-correction-reason'
];

const missing = [];
for (const id of criticalIds) {
  if (!html.includes(`id="${id}"`)) {
    missing.push(id);
  }
}

if (missing.length === 0) {
  console.log(`PASS: All ${criticalIds.length} critical IDs are present in index.html!`);
} else {
  console.error('FAIL: Missing IDs:', missing);
  process.exit(1);
}
