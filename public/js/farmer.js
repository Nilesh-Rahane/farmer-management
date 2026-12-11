/**
 * Farm Ledger - Farmer Dashboard Controller
 */
const FarmerDashboard = (() => {
  let dashboardData = null;
  let workersList = [];
  let monthlyChartInstance = null;
  let categoryChartInstance = null;
  let reportFinancialChartInstance = null;
  let reportCropChartInstance = null;
  let reportExpenseChartInstance = null;
  let currentReportData = null;
  let activeChartRange = 'this_year';
  let dashboardSummaryReqSeq = 0;
  let lastChartDPR = 0;
  let chartDPRListenerBound = false;
  let eventsBound = false;

  const resetOverviewSessionState = () => {
    dashboardSummaryReqSeq++;
    dashboardData = null;
    const listEl = document.getElementById('recent-activity-list');
    if (listEl) {
      listEl.classList.add('is-empty');
      listEl.innerHTML = '';
    }
    ['myfarm-area', 'myfarm-crops', 'myfarm-next-task'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = '-';
    });
    const salesEl = document.getElementById('myfarm-sales');
    if (salesEl) salesEl.textContent = '₹0';
  };

  const init = async () => {
    resetOverviewSessionState();
    bindEvents();
    initCropDoctor();
    initWeatherModule();
    syncTopbarGreetingAndDate();
    await loadSummary();
    refreshUnreadNotificationCount();
    syncTopbarFarmDropdown();
  };

  const bindEvents = () => {
    if (eventsBound) return;
    eventsBound = true;
    bindTopbarControls();
    bindProfilePhotoModalEvents();
    // Navigation tabs in sidebar
    document.querySelectorAll('.farmer-nav-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const tab = e.currentTarget.dataset.tab;
        switchTab(tab);
      });
    });

    // Monthly Income vs Expense chart date filters
    document.querySelectorAll('.chart-range-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextRange = btn.dataset.range || 'this_year';
        activeChartRange = nextRange;
        document.querySelectorAll('.chart-range-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.range === nextRange);
        });
        const detailEl = document.getElementById('monthly-chart-selected-detail');
        if (detailEl) detailEl.style.display = 'none';
        await loadSummary(nextRange);
      });
    });

    // Refresh / Live Sync Button
    const refreshBtn = document.getElementById('farmer-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.classList.add('spin-anim');
        await loadActiveTab();
        refreshUnreadNotificationCount();
        syncTopbarFarmDropdown();
        setTimeout(() => refreshBtn.classList.remove('spin-anim'), 600);
        App.showToast('Data synced with MongoDB', 'success');
      });
    }

    // Modal Triggers
    const btnAddWorker = document.getElementById('btn-add-worker');
    if (btnAddWorker) btnAddWorker.addEventListener('click', () => openInviteWorkerModal());

    const btnInviteWorker = document.getElementById('btn-invite-worker');
    if (btnInviteWorker) btnInviteWorker.addEventListener('click', () => openInviteWorkerModal());

    const btnFarmerConnections = document.getElementById('btn-farmer-connections');
    if (btnFarmerConnections) btnFarmerConnections.addEventListener('click', () => openConnectionsModal());

    const formInviteWorker = document.getElementById('form-farmer-invite-worker');
    if (formInviteWorker) formInviteWorker.addEventListener('submit', handleInviteWorkerSubmit);

    // Worker Search triggers (Name or Email)
    const btnSearchWorker = document.getElementById('btn-search-worker');
    if (btnSearchWorker) btnSearchWorker.addEventListener('click', () => searchWorkers());

    const btnSearchWorkerEmail = document.getElementById('btn-search-worker-email');
    if (btnSearchWorkerEmail) btnSearchWorkerEmail.addEventListener('click', () => searchWorkers());

    const inviteSearchInput = document.getElementById('invite-worker-search-input');
    if (inviteSearchInput) {
      inviteSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          searchWorkers();
        }
      });
      inviteSearchInput.addEventListener('input', debounce(() => searchWorkers(), 350));
    }

    const inviteEmailInput = document.getElementById('invite-worker-email');
    if (inviteEmailInput) {
      inviteEmailInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          searchWorkers();
        }
      });
    }

    const btnClearSelectedWorker = document.getElementById('btn-clear-selected-worker');
    if (btnClearSelectedWorker) {
      btnClearSelectedWorker.addEventListener('click', clearSelectedWorker);
    }

    document.querySelectorAll('.conn-tab-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const tab = e.currentTarget.dataset.connTab;
        switchConnTab(tab);
      });
    });

    const btnAddCrop = document.getElementById('btn-add-crop');
    if (btnAddCrop) btnAddCrop.addEventListener('click', () => openCropModal());

    const btnMarkAttendance = document.getElementById('btn-mark-attendance');
    if (btnMarkAttendance) btnMarkAttendance.addEventListener('click', () => openAttendanceModal());

    const btnRecordPayment = document.getElementById('btn-record-payment');
    if (btnRecordPayment) btnRecordPayment.addEventListener('click', () => openPaymentModal());

    const btnAddExpense = document.getElementById('btn-add-expense');
    if (btnAddExpense) btnAddExpense.addEventListener('click', () => openExpenseModal());

    const btnAddSale = document.getElementById('btn-add-sale');
    if (btnAddSale) btnAddSale.addEventListener('click', () => openSaleModal());

    const btnScanSaleReceipt = document.getElementById('btn-scan-sale-receipt');
    if (btnScanSaleReceipt) btnScanSaleReceipt.addEventListener('click', () => openScanReceiptModal());

    // OCR Dropzone & Receipt upload event listeners
    const ocrDropzone = document.getElementById('ocr-dropzone');
    const ocrFileInput = document.getElementById('ocr-file-input');
    const btnRemoveOcrFile = document.getElementById('btn-remove-ocr-file');
    const btnStartOcrScan = document.getElementById('btn-start-ocr-scan');
    const btnReuploadReceipt = document.getElementById('btn-reupload-receipt');
    const formOcrConfirmSale = document.getElementById('form-ocr-confirm-sale');
    const ocrQtyInput = document.getElementById('ocr-qty');
    const ocrPriceInput = document.getElementById('ocr-unit-price');
    const ocrStatusSelect = document.getElementById('ocr-payment-status');
    const ocrAmountRecInput = document.getElementById('ocr-amount-received');

    if (ocrDropzone) {
      ocrDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ocrDropzone.classList.add('dragover');
      });
      ocrDropzone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ocrDropzone.classList.remove('dragover');
      });
      ocrDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ocrDropzone.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleOcrFileSelect(e.dataTransfer.files[0]);
        }
      });
    }

    if (ocrFileInput) {
      ocrFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleOcrFileSelect(e.target.files[0]);
        }
      });
    }

    if (btnRemoveOcrFile) {
      btnRemoveOcrFile.addEventListener('click', resetOcrUploadState);
    }

    if (btnStartOcrScan) {
      btnStartOcrScan.addEventListener('click', handleOcrScanStart);
    }

    if (btnReuploadReceipt) {
      btnReuploadReceipt.addEventListener('click', resetOcrUploadState);
    }

    if (formOcrConfirmSale) {
      formOcrConfirmSale.addEventListener('submit', handleOcrSaleConfirm);
    }

    if (ocrQtyInput) ocrQtyInput.addEventListener('input', updateOcrTotalCalc);
    if (ocrPriceInput) ocrPriceInput.addEventListener('input', updateOcrTotalCalc);
    if (ocrStatusSelect) ocrStatusSelect.addEventListener('change', updateOcrTotalCalc);
    if (ocrAmountRecInput) {
      ocrAmountRecInput.addEventListener('input', () => {
        ocrAmountRecInput.dataset.manualEdited = 'true';
      });
    }

    // Active Worker Filter Listeners
    const searchFilterWorker = document.getElementById('filter-worker-search');
    const statusFilterWorker = document.getElementById('filter-worker-status');
    const btnResetWorker = document.getElementById('btn-worker-filter-reset');

    if (searchFilterWorker) searchFilterWorker.addEventListener('input', debounce(loadWorkersGrid, 300));
    if (statusFilterWorker) statusFilterWorker.addEventListener('change', loadWorkersGrid);
    if (btnResetWorker) {
      btnResetWorker.addEventListener('click', () => {
        if (searchFilterWorker) searchFilterWorker.value = '';
        if (statusFilterWorker) statusFilterWorker.value = '';
        loadWorkersGrid();
      });
    }

    // Archived Worker Filter Listeners
    const searchFilterArchived = document.getElementById('filter-archived-search');
    const statusFilterArchived = document.getElementById('filter-archived-status');
    const btnResetArchived = document.getElementById('btn-archived-filter-reset');

    if (searchFilterArchived) searchFilterArchived.addEventListener('input', debounce(loadArchivedWorkers, 300));
    if (statusFilterArchived) statusFilterArchived.addEventListener('change', loadArchivedWorkers);
    if (btnResetArchived) {
      btnResetArchived.addEventListener('click', () => {
        if (searchFilterArchived) searchFilterArchived.value = '';
        if (statusFilterArchived) statusFilterArchived.value = '';
        loadArchivedWorkers();
      });
    }

    // Crop Filter Listeners
    const statusFilterCrop = document.getElementById('filter-crop-status');
    const seasonFilterCrop = document.getElementById('filter-crop-season');
    const searchFilterCrop = document.getElementById('filter-crop-search');
    const btnResetCrop = document.getElementById('btn-reset-crop-filters');

    if (statusFilterCrop) statusFilterCrop.addEventListener('change', loadCropsTable);
    if (seasonFilterCrop) seasonFilterCrop.addEventListener('change', loadCropsTable);
    if (searchFilterCrop) searchFilterCrop.addEventListener('input', debounce(loadCropsTable, 300));
    if (btnResetCrop) {
      btnResetCrop.addEventListener('click', () => {
        if (statusFilterCrop) statusFilterCrop.value = '';
        if (seasonFilterCrop) seasonFilterCrop.value = '';
        if (searchFilterCrop) searchFilterCrop.value = '';
        loadCropsTable();
      });
    }

    // Filter Listeners
    const workerFilterAtt = document.getElementById('filter-att-worker');
    const statusFilterAtt = document.getElementById('filter-att-status');
    if (workerFilterAtt) workerFilterAtt.addEventListener('change', loadAttendanceTable);
    if (statusFilterAtt) statusFilterAtt.addEventListener('change', loadAttendanceTable);

    const workerFilterPay = document.getElementById('filter-pay-worker');
    const modeFilterPay = document.getElementById('filter-pay-mode');
    if (workerFilterPay) workerFilterPay.addEventListener('change', loadPaymentsTable);
    if (modeFilterPay) modeFilterPay.addEventListener('change', loadPaymentsTable);

    const catFilterExp = document.getElementById('filter-exp-category');
    const searchFilterExp = document.getElementById('filter-exp-search');
    if (catFilterExp) catFilterExp.addEventListener('change', loadExpensesTable);
    if (searchFilterExp) searchFilterExp.addEventListener('input', debounce(loadExpensesTable, 300));

    // Selling Section Filters (Date range, Crop name, Buyer, Status, Search, Reset)
    const startDateSale = document.getElementById('filter-sale-start-date');
    const endDateSale = document.getElementById('filter-sale-end-date');
    const cropFilterSale = document.getElementById('filter-sale-crop');
    const buyerFilterSale = document.getElementById('filter-sale-buyer');
    const statusFilterSale = document.getElementById('filter-sale-status');
    const searchFilterSale = document.getElementById('filter-sale-search');
    const btnResetSale = document.getElementById('btn-reset-sale-filters');

    if (startDateSale) startDateSale.addEventListener('change', loadSalesTable);
    if (endDateSale) endDateSale.addEventListener('change', loadSalesTable);
    if (cropFilterSale) cropFilterSale.addEventListener('change', loadSalesTable);
    if (buyerFilterSale) buyerFilterSale.addEventListener('change', loadSalesTable);
    if (statusFilterSale) statusFilterSale.addEventListener('change', loadSalesTable);
    if (searchFilterSale) searchFilterSale.addEventListener('input', debounce(loadSalesTable, 300));
    if (btnResetSale) {
      btnResetSale.addEventListener('click', () => {
        if (startDateSale) startDateSale.value = '';
        if (endDateSale) endDateSale.value = '';
        if (cropFilterSale) cropFilterSale.value = '';
        if (buyerFilterSale) buyerFilterSale.value = '';
        if (statusFilterSale) statusFilterSale.value = '';
        if (searchFilterSale) searchFilterSale.value = '';
        loadSalesTable();
      });
    }

    const typeFilterTx = document.getElementById('filter-tx-type');
    const searchFilterTx = document.getElementById('filter-tx-search');
    if (typeFilterTx) typeFilterTx.addEventListener('change', loadTransactionsTable);
    if (searchFilterTx) searchFilterTx.addEventListener('input', debounce(loadTransactionsTable, 300));

    // Report Period Selector & One-Click Report Controls
    const reportPeriodSelect = document.getElementById('report-period-select');
    if (reportPeriodSelect) reportPeriodSelect.addEventListener('change', () => loadReports());

    // One-Click Report Button
    const btnOneClick = document.getElementById('btn-one-click-report');
    if (btnOneClick) btnOneClick.addEventListener('click', () => loadReports());

    // Period Quick Filter Pills
    document.querySelectorAll('.btn-period-pill').forEach((pill) => {
      pill.addEventListener('click', (e) => {
        document.querySelectorAll('.btn-period-pill').forEach((p) => p.classList.remove('active'));
        const targetPill = e.currentTarget;
        targetPill.classList.add('active');
        const period = targetPill.dataset.period;
        const customInputs = document.getElementById('report-custom-range-inputs');
        if (period === 'custom') {
          if (customInputs) customInputs.style.display = 'flex';
        } else {
          if (customInputs) customInputs.style.display = 'none';
          loadReports(period);
        }
      });
    });

    // Custom Date Range Apply Button
    const btnApplyCustom = document.getElementById('btn-apply-custom-report');
    if (btnApplyCustom) {
      btnApplyCustom.addEventListener('click', () => {
        const s = document.getElementById('report-start-date')?.value;
        const e = document.getElementById('report-end-date')?.value;
        if (!s && !e) {
          App.showToast('Please select at least a start or end date', 'warning');
          return;
        }
        loadReports('custom', s, e);
      });
    }

    // Export PDF & Excel
    const btnExportPdf = document.getElementById('btn-export-pdf');
    if (btnExportPdf) btnExportPdf.addEventListener('click', exportFarmReportPDF);

    const btnExportExcel = document.getElementById('btn-export-excel');
    if (btnExportExcel) btnExportExcel.addEventListener('click', exportFarmReportExcel);

    // Fallback / Backward compatibility
    const btnExportCSV = document.getElementById('btn-export-csv');
    if (btnExportCSV) btnExportCSV.addEventListener('click', exportFarmReportExcel);

    const btnPrintReport = document.getElementById('btn-print-report');
    if (btnPrintReport) btnPrintReport.addEventListener('click', exportFarmReportPDF);

    // Worker Correction Requests Filters & Review Actions
    const corrStatusFilter = document.getElementById('filter-farmer-corr-status');
    const corrTypeFilter = document.getElementById('filter-farmer-corr-type');
    if (corrStatusFilter) corrStatusFilter.addEventListener('change', loadCorrectionsTable);
    if (corrTypeFilter) corrTypeFilter.addEventListener('change', loadCorrectionsTable);

    const btnApprove = document.getElementById('btn-review-approve');
    const btnReject = document.getElementById('btn-review-reject');
    if (btnApprove) btnApprove.addEventListener('click', () => handleReviewSubmit('approved'));
    if (btnReject) btnReject.addEventListener('click', () => handleReviewSubmit('rejected'));

    // Global Topbar Search Input
    const globalSearchInput = document.getElementById('farmer-global-search');
    if (globalSearchInput) {
      globalSearchInput.addEventListener('input', debounce((e) => {
        const query = e.target.value.trim().toLowerCase();
        const active = getActiveTab();
        if (active === 'crops') {
          const el = document.getElementById('filter-crop-search');
          if (el) { el.value = query; loadCropsTable(); }
        } else if (active === 'workers') {
          const el = document.getElementById('filter-worker-search');
          if (el) { el.value = query; loadWorkersGrid(); }
        } else if (active === 'archived-workers') {
          const el = document.getElementById('filter-archived-search');
          if (el) { el.value = query; loadArchivedWorkers(); }
        } else if (active === 'expenses') {
          const el = document.getElementById('filter-exp-search');
          if (el) { el.value = query; loadExpensesTable(); }
        } else if (active === 'sales') {
          const el = document.getElementById('filter-sale-search');
          if (el) { el.value = query; loadSalesTable(); }
        } else if (active === 'transactions') {
          const el = document.getElementById('filter-tx-search');
          if (el) { el.value = query; loadTransactionsTable(); }
        } else {
          // On overview tab, filter the recent activity items
          const items = document.querySelectorAll('#recent-activity-list > *');
          items.forEach((item) => {
            item.style.display = item.textContent.toLowerCase().includes(query) ? '' : 'none';
          });
        }
      }, 300));
    }

    window.addEventListener('languageChanged', (e) => {
      if (!API.isAuthenticated() || API.getUserRole() !== 'farmer') return;
      const activeTab = getActiveTab();
      const titles = typeof I18n !== 'undefined' && typeof I18n.getFarmerTabTitles === 'function' ? I18n.getFarmerTabTitles() : null;
      if (titles && titles[activeTab]) {
        const pageTitleEl = document.getElementById('farmer-page-title');
        const pageSubEl = document.getElementById('farmer-page-subtitle');
        if (pageTitleEl) pageTitleEl.textContent = titles[activeTab].title;
        if (pageSubEl) pageSubEl.textContent = titles[activeTab].sub;
      }
      syncTopbarGreetingAndDate();
      renderTopbarFarmDropdownList();
      if (activeTab === 'overview' && dashboardData && dashboardData.summary) {
        const profitBadge = document.getElementById('kpi-profit-margin');
        if (profitBadge) {
          const marginLabel = typeof I18n !== 'undefined' ? I18n.t('kpiNetMargin', 'Net Margin') : 'Net Margin';
          profitBadge.textContent = `${dashboardData.summary.profitMargin}% ${marginLabel}`;
        }
        renderMonthlyChart(dashboardData.charts?.monthlyTrends || [], dashboardData.charts?.chartMeta || {});
        renderCategoryChart(dashboardData.charts?.categoryBreakdown || []);
        renderRecentActivity(dashboardData.recentActivity || []);
        renderMyFarmOverview(dashboardData.farmOverview || {}, dashboardData.summary || {});
      }
      populateWorkerDropdowns();
      loadActiveTab();

      // Instantly switch Crop Doctor active report, modal, and history to selected language
      if (typeof handleCropDoctorLanguageSwitch === 'function') {
        const newLang = (e && e.detail && e.detail.lang) || (window.I18n ? I18n.getLanguage() : 'en');
        handleCropDoctorLanguageSwitch(newLang);
      }
    });

    // Worker rate change listener in attendance modal for live calculation
    const attWorkerSelect = document.getElementById('modal-att-worker');
    const attStatusSelect = document.getElementById('modal-att-status');
    const attRateInput = document.getElementById('modal-att-rate');
    const attWageDisplay = document.getElementById('modal-att-wage-calc');

    if (attWorkerSelect) {
      attWorkerSelect.addEventListener('change', () => {
        const selectedOption = attWorkerSelect.options[attWorkerSelect.selectedIndex];
        const defaultRate = selectedOption?.dataset?.rate || 500;
        if (attRateInput) attRateInput.value = defaultRate;
        calculateModalWage();
      });
    }

    if (attStatusSelect) attStatusSelect.addEventListener('change', calculateModalWage);
    if (attRateInput) attRateInput.addEventListener('input', calculateModalWage);

    // Sale quantity / unit price change listener for live total calculation
    const saleQtyInput = document.getElementById('modal-sale-qty');
    const salePriceInput = document.getElementById('modal-sale-price');
    const saleTotalDisplay = document.getElementById('modal-sale-total-calc');

    const updateSaleCalc = () => {
      const q = parseFloat(saleQtyInput?.value) || 0;
      const p = parseFloat(salePriceInput?.value) || 0;
      const total = Math.round(q * p * 100) / 100;
      if (saleTotalDisplay) saleTotalDisplay.textContent = `₹${total.toLocaleString('en-IN')}`;
    };

    if (saleQtyInput) saleQtyInput.addEventListener('input', updateSaleCalc);
    if (salePriceInput) salePriceInput.addEventListener('input', updateSaleCalc);

    // Form Submits in Modals
    const formWorker = document.getElementById('form-modal-worker');
    if (formWorker) formWorker.addEventListener('submit', handleWorkerSubmit);

    const formCrop = document.getElementById('form-modal-crop');
    if (formCrop) formCrop.addEventListener('submit', handleCropSubmit);

    const formAttendance = document.getElementById('form-modal-attendance');
    if (formAttendance) formAttendance.addEventListener('submit', handleAttendanceSubmit);

    const formPayment = document.getElementById('form-modal-payment');
    if (formPayment) formPayment.addEventListener('submit', handlePaymentSubmit);

    const formExpense = document.getElementById('form-modal-expense');
    if (formExpense) formExpense.addEventListener('submit', handleExpenseSubmit);

    const formSale = document.getElementById('form-modal-sale');
    if (formSale) formSale.addEventListener('submit', handleSaleSubmit);

    const formArchiveWorker = document.getElementById('form-modal-archive-worker');
    if (formArchiveWorker) formArchiveWorker.addEventListener('submit', handleArchiveWorkerSubmit);

    // History Modal Tab Switching
    document.querySelectorAll('.history-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sub = btn.dataset.subtab;
        document.querySelectorAll('.history-tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        const paneAtt = document.getElementById('history-subtab-att');
        const panePay = document.getElementById('history-subtab-pay');
        const paneCorr = document.getElementById('history-subtab-corr');

        if (paneAtt) paneAtt.style.display = sub === 'att' ? 'block' : 'none';
        if (panePay) panePay.style.display = sub === 'pay' ? 'block' : 'none';
        if (paneCorr) paneCorr.style.display = sub === 'corr' ? 'block' : 'none';
      });
    });
  };

  const calculateModalWage = () => {
    const status = document.getElementById('modal-att-status')?.value || 'present';
    const rate = parseFloat(document.getElementById('modal-att-rate')?.value) || 500;
    const hours = parseFloat(document.getElementById('modal-att-hours')?.value) || 8;
    const calcEl = document.getElementById('modal-att-wage-calc');

    let wage = rate;
    if (status === 'half_day') wage = Math.round(rate * 0.5);
    else if (status === 'overtime') {
      const overtimeHours = hours > 8 ? hours - 8 : 2;
      wage = Math.round(rate + overtimeHours * (rate / 8) * 1.5);
    } else if (status === 'absent') wage = 0;

    if (calcEl) calcEl.textContent = `₹${wage.toLocaleString('en-IN')}`;
  };

  const switchTab = (tabId) => {
    // Update active nav button
    document.querySelectorAll('.farmer-nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabId);
    });

    // Update active tab panel
    document.querySelectorAll('.farmer-tab-pane').forEach((pane) => {
      pane.style.display = pane.id === `farmer-tab-${tabId}` ? 'block' : 'none';
    });

    // Update topbar breadcrumb
    const tabTitles = typeof I18n !== 'undefined' && typeof I18n.getFarmerTabTitles === 'function' ? I18n.getFarmerTabTitles() : {
      overview: { title: 'Farm Financial Overview', sub: 'Comprehensive KPIs, Revenue, Expenses & Real-time Analytics' },
      crops: { title: 'Crop Records & Cultivation Ledger', sub: 'Track Planting Dates, Sowing Schedules, Acreage & Expected Harvests' },
      workers: { title: 'Worker Directory & Wage Ledgers', sub: 'Manage Farm Hands, Daily Wage Rates & Outstanding Balances' },
      'archived-workers': { title: 'Archived Workers & Historical Ledgers', sub: 'Audit Trail of Settled & Inactive Farm Hands with Complete Historical Ledgers' },
      attendance: { title: 'Attendance & Workday Register', sub: 'Record Daily Field Presence, Shifts, Activities & Earned Wages' },
      payments: { title: 'Wage Disbursements & Payouts', sub: 'Record Payments, Settle Pending Dues & Print Vouchers' },
      expenses: { title: 'Crop Expenses & Input Costs', sub: 'Log Seeds, Fertilizers, Fuel, Machinery & Field Expenses' },
      sales: { title: 'Crop Harvest Sales & Revenue', sub: 'Track Harvest Sales, Market Mandis, Buyers & Total Realization' },
      transactions: { title: 'Unified Farm Ledger', sub: 'Chronological Audit Timeline of All Inflows and Outflows' },
      reports: { title: 'Analytics & Financial Reports', sub: 'Production Summaries, Crop Margins, Cost Breakdowns & CSV Export' },
      corrections: { title: 'Worker Attendance & Salary Correction Requests', sub: 'Review and approve/reject attendance adjustments and wage discrepancy claims' },
      'crop-doctor': { title: 'AI Crop Doctor & Disease Diagnosis', sub: 'Instant Plant Disease Detection, Pathology Analysis & Organic IPM Care' },
      weather: { title: 'Smart Weather & Crop Advisory', sub: 'Real-time AgroMet Forecast, Smart Weather Alerts & Crop Precautions' },
    };

    const currentTitle = tabTitles[tabId] || { title: window.I18n ? I18n.t('appName', 'Farmer Dashboard') : 'Farmer Dashboard', sub: window.I18n ? I18n.t('appSubtitle', 'Farm Ledger Management System') : 'Farm Ledger Management System' };
    const pageTitleEl = document.getElementById('farmer-page-title');
    const pageSubEl = document.getElementById('farmer-page-subtitle');
    if (pageTitleEl) pageTitleEl.textContent = currentTitle.title;
    if (pageSubEl) pageSubEl.textContent = currentTitle.sub;

    // Load tab content
    loadActiveTab();
  };

  const getActiveTab = () => {
    const activeBtn = document.querySelector('.farmer-nav-btn.active');
    return activeBtn ? activeBtn.dataset.tab : 'overview';
  };

  const loadActiveTab = async () => {
    const active = getActiveTab();
    if (active === 'overview') await loadSummary();
    else if (active === 'crops') await loadCropsTable();
    else if (active === 'workers') await loadWorkersGrid();
    else if (active === 'archived-workers') await loadArchivedWorkers();
    else if (active === 'attendance') await loadAttendanceTable();
    else if (active === 'payments') await loadPaymentsTable();
    else if (active === 'expenses') await loadExpensesTable();
    else if (active === 'sales') await loadSalesTable();
    else if (active === 'transactions') await loadTransactionsTable();
    else if (active === 'reports') await loadReports();
    else if (active === 'corrections') await loadCorrectionsTable();
    else if (active === 'crop-doctor') await loadCropDoctorHistory();
    else if (active === 'weather') await loadWeather();
  };

  // ==========================================
  // 1. OVERVIEW & KPI SUMMARY
  // ==========================================
  const loadSummary = async (rangeOverride) => {
    const reqSeq = ++dashboardSummaryReqSeq;
    try {
      const selectedRange = rangeOverride || activeChartRange || 'this_year';
      activeChartRange = selectedRange;
      document.querySelectorAll('.chart-range-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.range === selectedRange);
      });

      const res = await API.farmer.getDashboard(selectedRange);
      if (reqSeq !== dashboardSummaryReqSeq || !API.isAuthenticated()) {
        return;
      }
      dashboardData = res;
      const s = res.summary;

      // Update Top KPI Cards
      document.getElementById('kpi-revenue').textContent = `₹${(s.totalRevenue || 0).toLocaleString('en-IN')}`;
      document.getElementById('kpi-expenses').textContent = `₹${(s.totalCropExpenses || 0).toLocaleString('en-IN')}`;
      document.getElementById('kpi-wages-paid').textContent = `₹${(s.totalWagesPaid || 0).toLocaleString('en-IN')}`;
      document.getElementById('kpi-wages-pending').textContent = `₹${(s.pendingWorkerDues || 0).toLocaleString('en-IN')}`;

      // Net Profit/Loss Card
      const profitEl = document.getElementById('kpi-profit');
      const profitBadge = document.getElementById('kpi-profit-margin');
      const profitCard = document.getElementById('card-net-profit');
      const net = s.netProfitLoss || 0;
      if (profitEl) {
        profitEl.textContent = `${net < 0 ? '-' : ''}₹${Math.abs(net).toLocaleString('en-IN')}`;
        profitEl.style.color = '';
      }
      if (profitCard) {
        profitCard.classList.toggle('card-profit--loss', net < 0);
      }
      if (profitBadge) {
        const marginLabel = typeof I18n !== 'undefined' ? I18n.t('kpiNetMargin', 'Net Margin') : 'Net Margin';
        profitBadge.textContent = `${s.profitMargin}% ${marginLabel}`;
        profitBadge.className = net >= 0 ? 'trend-up' : 'trend-down';
      }

      document.getElementById('kpi-workers-count').textContent = s.activeWorkersCount || 0;

      // Update Top Status Pills
      const ovBadgeWorkers = document.getElementById('overview-badge-workers');
      if (ovBadgeWorkers) ovBadgeWorkers.textContent = s.activeWorkersCount || 0;
      const ovBadgeDues = document.getElementById('overview-badge-dues');
      if (ovBadgeDues) ovBadgeDues.textContent = `₹${(s.totalWagesPending || 0).toLocaleString('en-IN')}`;

      // Update pending corrections badge
      const pendingCorrBadge = document.getElementById('nav-farmer-corrections-badge');
      if (pendingCorrBadge) {
        const pCount = s.pendingCorrectionsCount || 0;
        pendingCorrBadge.textContent = pCount;
        pendingCorrBadge.style.display = pCount > 0 ? 'inline-block' : 'none';
      }

      // Render Charts
      renderMonthlyChart(res.charts.monthlyTrends, res.charts.chartMeta);
      renderCategoryChart(res.charts.categoryBreakdown);

      // Render Recent Activity Feed & My Farm Overview
      renderRecentActivity(res.recentActivity);
      renderMyFarmOverview(res.farmOverview, res.summary);

      // Also refresh workers cache in background for dropdowns
      refreshWorkersCache();
    } catch (err) {
      console.error('Error loading dashboard summary:', err);
      App.showToast('Failed to load overview KPIs', 'error');
    }
  };

  const formatCompactRupee = (val) => {
    const num = Number(val) || 0;
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs === 0) return '₹0';
    if (abs >= 10000000) {
      const cr = abs / 10000000;
      return `${sign}₹${Number.isInteger(cr) ? cr : cr.toFixed(1).replace(/\.0$/, '')}Cr`;
    }
    if (abs >= 100000) {
      const lakh = abs / 100000;
      return `${sign}₹${Number.isInteger(lakh) ? lakh : lakh.toFixed(1).replace(/\.0$/, '')}L`;
    }
    if (abs >= 1000) {
      const k = abs / 1000;
      return `${sign}₹${abs >= 10000 ? Math.round(k) : Number(k.toFixed(1).replace(/\.0$/, ''))}k`;
    }
    return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
  };

  const CHART_FONT_FAMILY = "'Noto Sans Devanagari', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";

  const getMonthlyChartDPR = () => {
    const raw = Number(window.devicePixelRatio) || 1;
    // Supersample Canvas by 2x physical DPR (2.0 at 100%, 2.5 at 125%, 3.0 at 150%) for razor-sharp Marathi text and bar edges
    return Math.min(4, Math.max(2, raw * 2));
  };

  const ensureChartDPRSync = () => {
    if (chartDPRListenerBound) return;
    chartDPRListenerBound = true;
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!monthlyChartInstance) return;
        const nextDpr = getMonthlyChartDPR();
        if (nextDpr !== lastChartDPR) {
          lastChartDPR = nextDpr;
          monthlyChartInstance.options.devicePixelRatio = nextDpr;
        }
        monthlyChartInstance.resize();
      }, 120);
    });
  };

  const barValueLabelsPlugin = {
    id: 'barValueLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      ctx.save();
      ctx.font = `700 12px ${CHART_FONT_FAMILY}`;
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';

      chart.data.datasets.forEach((dataset, dsIndex) => {
        const meta = chart.getDatasetMeta(dsIndex);
        if (!meta || meta.hidden) return;
        meta.data.forEach((bar, idx) => {
          const val = Number(dataset.data[idx]) || 0;
          if (val <= 0) return;
          const label = formatCompactRupee(val);
          const x = Math.round(bar.x);
          const y = Math.round(Math.max(bar.y - 5, 14));
          ctx.fillText(label, x, y);
        });
      });
      ctx.restore();
    },
  };

  const updateMonthlyChartInsight = (trends, chartMeta, isMr) => {
    const textEl = document.getElementById('monthly-chart-insight-text');
    const iconEl = document.querySelector('#monthly-chart-insight .insight-trend-icon i');
    if (!textEl) return;

    const meta = chartMeta || {};
    const range = meta.range || activeChartRange || 'this_year';
    const totalIncome = Number(meta.totalIncome) || trends.reduce((a, b) => a + (b.revenue || 0), 0);
    const totalExpense = Number(meta.totalExpense) || trends.reduce((a, b) => a + (b.expenses || 0), 0);
    let positiveTrend = totalIncome >= totalExpense;

    if (range === 'this_year') {
      const delta = Number(meta.incomeDelta) || 0;
      if (delta > 0) {
        const formattedDelta = delta.toLocaleString('en-IN');
        textEl.textContent = isMr
          ? `या महिन्यात तुमचे उत्पन्न मागील महिन्यापेक्षा ₹${formattedDelta} ने वाढले आहे.`
          : `Your income this month increased by ₹${formattedDelta} compared to last month.`;
        positiveTrend = true;
      } else if (delta < 0) {
        const formattedDelta = Math.abs(delta).toLocaleString('en-IN');
        textEl.textContent = isMr
          ? `या महिन्यात तुमचे उत्पन्न मागील महिन्यापेक्षा ₹${formattedDelta} ने कमी आहे.`
          : `Your income this month is ₹${formattedDelta} lower than last month.`;
        positiveTrend = false;
      } else if (totalIncome > 0 || totalExpense > 0) {
        textEl.textContent = isMr
          ? `या कालावधीत एकूण उत्पन्न ₹${totalIncome.toLocaleString('en-IN')} आणि एकूण खर्च ₹${totalExpense.toLocaleString('en-IN')} आहे.`
          : `Total income is ₹${totalIncome.toLocaleString('en-IN')} and total expense is ₹${totalExpense.toLocaleString('en-IN')} for this period.`;
      } else {
        textEl.textContent = isMr
          ? 'अद्याप या वर्षासाठी उत्पन्न किंवा खर्चाच्या नोंदी उपलब्ध नाहीत.'
          : 'No income or expense records recorded for this year yet.';
      }
    } else if (totalIncome > 0 || totalExpense > 0) {
      const net = totalIncome - totalExpense;
      textEl.textContent = isMr
        ? `निवडलेल्या कालावधीत एकूण उत्पन्न ₹${totalIncome.toLocaleString('en-IN')} आणि खर्च ₹${totalExpense.toLocaleString('en-IN')} (शिल्लक: ₹${net.toLocaleString('en-IN')}).`
        : `Selected period total income is ₹${totalIncome.toLocaleString('en-IN')} vs expenses ₹${totalExpense.toLocaleString('en-IN')} (Net: ₹${net.toLocaleString('en-IN')}).`;
    } else {
      textEl.textContent = isMr
        ? 'निवडलेल्या कालावधीत कोणतीही उत्पन्न किंवा खर्च नोंद नाही.'
        : 'No income or expense records found in the selected period.';
    }

    if (iconEl) {
      iconEl.className = positiveTrend ? 'fas fa-arrow-trend-up' : 'fas fa-arrow-trend-down';
    }
  };

  const renderMonthlyChart = (trends = [], chartMeta = {}) => {
    const canvas = document.getElementById('chart-monthly-trends');
    if (!canvas) return;

    ensureChartDPRSync();

    if (monthlyChartInstance) {
      monthlyChartInstance.destroy();
    }

    const isMr = typeof I18n === 'undefined' || I18n.getLanguage() === 'mr';
    const t = (k, f) => (typeof I18n !== 'undefined' ? I18n.t(k, f) : f);
    const activeDpr = getMonthlyChartDPR();
    lastChartDPR = activeDpr;

    const labels = trends.map((item) => (isMr ? (item.labelMr || item.label) : (item.labelEn || item.label)));
    const revenueData = trends.map((item) => Number(item.revenue) || 0);
    const expensesData = trends.map((item) => Number(item.expenses) || 0);

    updateMonthlyChartInsight(trends, chartMeta, isMr);

    monthlyChartInstance = new Chart(canvas, {
      type: 'bar',
      plugins: [barValueLabelsPlugin],
      data: {
        labels,
        datasets: [
          {
            label: t('chartRevenueLabel', 'उत्पन्न'),
            data: revenueData,
            backgroundColor: '#16a34a',
            hoverBackgroundColor: '#15803d',
            borderColor: '#15803d',
            borderWidth: 0,
            borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 },
            maxBarThickness: 42,
            barPercentage: 0.78,
            categoryPercentage: 0.68,
          },
          {
            label: t('chartExpensesLabel', 'खर्च'),
            data: expensesData,
            backgroundColor: '#f87171',
            hoverBackgroundColor: '#ef4444',
            borderColor: '#ef4444',
            borderWidth: 0,
            borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 },
            maxBarThickness: 42,
            barPercentage: 0.78,
            categoryPercentage: 0.68,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: activeDpr,
        animation: false,
        layout: {
          padding: { top: 26, right: 10, left: 4, bottom: 2 },
        },
        interaction: {
          mode: 'index',
          intersect: false,
        },
        onClick: (_event, elements) => {
          const detailEl = document.getElementById('monthly-chart-selected-detail');
          if (!detailEl || !elements || elements.length === 0) return;
          const idx = elements[0].index;
          const item = trends[idx];
          if (!item) return;
          const labelName = labels[idx] || '';
          const inc = (Number(item.revenue) || 0).toLocaleString('en-IN');
          const exp = (Number(item.expenses) || 0).toLocaleString('en-IN');
          detailEl.textContent = isMr
            ? `${labelName}: उत्पन्न ₹${inc} | खर्च ₹${exp}`
            : `${labelName}: Income ₹${inc} | Expense ₹${exp}`;
          detailEl.style.display = 'block';
        },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            titleFont: { family: CHART_FONT_FAMILY, size: 13, weight: '700' },
            bodyFont: { family: CHART_FONT_FAMILY, size: 12, weight: '600' },
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ₹${(Number(ctx.parsed.y) || 0).toLocaleString('en-IN')}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            border: { display: true, color: '#cbd5e1', width: 1 },
            title: {
              display: true,
              text: isMr ? 'रक्कम (₹)' : 'Amount (₹)',
              color: '#334155',
              font: { family: CHART_FONT_FAMILY, size: 13, weight: '700' },
            },
            ticks: {
              color: '#1e293b',
              padding: 6,
              font: { family: CHART_FONT_FAMILY, size: 12, weight: '600' },
              callback: (val) => (Number(val) === 0 ? '0' : formatCompactRupee(val)),
            },
            grid: { color: '#e2e8f0', lineWidth: 1 },
          },
          x: {
            border: { display: true, color: '#cbd5e1', width: 1 },
            ticks: {
              color: '#0f172a',
              padding: 6,
              font: { family: CHART_FONT_FAMILY, size: 13, weight: '600' },
            },
            grid: { display: false },
          },
        },
      },
    });

    if (document.fonts && document.fonts.ready) {
      const targetChart = monthlyChartInstance;
      document.fonts.ready.then(() => {
        if (monthlyChartInstance === targetChart) {
          targetChart.update('none');
        }
      });
    }
  };

  const renderCategoryChart = (categories = []) => {
    const container = document.getElementById('expense-category-breakdown');
    if (!container) return;

    if (categoryChartInstance) {
      categoryChartInstance.destroy();
      categoryChartInstance = null;
    }

    const t = (k, f) => (typeof I18n !== 'undefined' ? I18n.t(k, f) : f);
    const safeEscape = (str) =>
      String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

    const BUCKET_DEFS = [
      { key: 'fertilizers', labelKey: 'catShortFertilizers', fallback: 'खते', icon: 'fa-leaf', iconClass: 'fertilizers' },
      { key: 'seeds', labelKey: 'catShortSeeds', fallback: 'बियाणे', icon: 'fa-seedling', iconClass: 'seeds' },
      { key: 'worker_wages', labelKey: 'catShortWages', fallback: 'मजुरी', icon: 'fa-user-tie', iconClass: 'wages' },
      { key: 'pesticides', labelKey: 'catShortPesticides', fallback: 'औषधे', icon: 'fa-spray-can', iconClass: 'pesticides' },
      { key: 'fuel', labelKey: 'catShortFuel', fallback: 'इंधन', icon: 'fa-gas-pump', iconClass: 'fuel' },
      { key: 'machinery', labelKey: 'catShortMachinery', fallback: 'यंत्रसामग्री', icon: 'fa-tractor', iconClass: 'machinery' },
      { key: 'irrigation', labelKey: 'catShortIrrigation', fallback: 'सिंचन', icon: 'fa-droplet', iconClass: 'irrigation' },
      { key: 'other', labelKey: 'catShortOther', fallback: 'इतर खर्च', icon: 'fa-coins', iconClass: 'other' },
    ];

    const totalsMap = {};
    BUCKET_DEFS.forEach((b) => {
      totalsMap[b.key] = 0;
    });

    (categories || []).forEach((item) => {
      const amt = Number(item?.total) || 0;
      const rawCat = String(item?.category || 'other').toLowerCase();
      if (rawCat === 'worker_wages' || rawCat === 'labor_misc') {
        totalsMap.worker_wages += amt;
      } else if (rawCat === 'transport' || rawCat === 'other' || !(rawCat in totalsMap)) {
        totalsMap.other += amt;
      } else {
        totalsMap[rawCat] += amt;
      }
    });

    const grandTotal = Object.values(totalsMap).reduce((sum, v) => sum + v, 0);

    const rows = BUCKET_DEFS.map((def, idx) => {
      const amount = Math.round((totalsMap[def.key] || 0) * 100) / 100;
      const pctExact = grandTotal > 0 ? (amount / grandTotal) * 100 : 0;
      const pctRounded = grandTotal > 0 ? Math.round(pctExact) : 0;
      return {
        ...def,
        order: idx,
        label: t(def.labelKey, def.fallback),
        amount,
        pctExact,
        pctRounded,
      };
    }).sort((a, b) => {
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.order - b.order;
    });

    container.innerHTML = rows
      .map(
        (row) => `
          <div class="expense-cat-row" data-category="${safeEscape(row.key)}">
            <span class="expense-cat-icon expense-cat-icon--${row.iconClass}" aria-hidden="true">
              <i class="fas ${row.icon}"></i>
            </span>
            <span class="expense-cat-name" title="${safeEscape(row.label)}">${safeEscape(row.label)}</span>
            <div class="expense-cat-metric">
              <div class="expense-cat-top">
                <span class="expense-cat-amount">₹${row.amount.toLocaleString('en-IN')}</span>
                <span class="expense-cat-pct">(${row.pctRounded}%)</span>
              </div>
              <div class="expense-cat-track" role="progressbar" aria-valuenow="${row.pctRounded}" aria-valuemin="0" aria-valuemax="100" aria-label="${safeEscape(row.label)}">
                <div class="expense-cat-fill" style="width: ${Math.min(100, Math.max(0, row.pctExact)).toFixed(1)}%;"></div>
              </div>
            </div>
          </div>
        `
      )
      .join('');
  };

  const renderRecentActivity = (activities = []) => {
    const listEl = document.getElementById('recent-activity-list');
    if (!listEl) return;

    const isMr = typeof I18n === 'undefined' || I18n.getLanguage() === 'mr';
    const t = (k, f) => (typeof I18n !== 'undefined' ? I18n.t(k, f) : f);
    const esc = (str) =>
      String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

    const items = Array.isArray(activities) ? activities.slice(0, 5) : [];
    if (items.length === 0) {
      listEl.classList.add('is-empty');
      listEl.innerHTML = `
        <div class="empty-state" style="padding: 28px 12px; text-align: center;">
          <p style="margin: 0; color: #64748b; font-size: 0.9rem;">${esc(t('noRecentActivity', 'अद्याप कोणतेही शेत व्यवहार नोंदवलेले नाहीत.'))}</p>
        </div>`;
      return;
    }

    listEl.classList.remove('is-empty');

    const UNIT_MR = {
      quintal: 'क्विंटल',
      kg: 'किलो',
      ton: 'टन',
      crates: 'क्रेट्स',
      bags: 'गोणी',
    };
    const CAT_KEY_MAP = {
      fertilizers: ['catShortFertilizers', 'खते'],
      seeds: ['catShortSeeds', 'बियाणे'],
      labor_misc: ['catShortWages', 'मजुरी'],
      pesticides: ['catShortPesticides', 'औषधे'],
      fuel: ['catShortFuel', 'इंधन'],
      machinery: ['catShortMachinery', 'यंत्रसामग्री'],
      irrigation: ['catShortIrrigation', 'सिंचन'],
      transport: ['catShortOther', 'वाहतूक'],
      other: ['catShortOther', 'इतर'],
    };
    const EXPENSE_ICON_MAP = {
      fuel: 'fa-gas-pump',
      fertilizers: 'fa-leaf',
      seeds: 'fa-seedling',
      pesticides: 'fa-spray-can',
      irrigation: 'fa-droplet',
      machinery: 'fa-tractor',
      transport: 'fa-truck',
    };

    listEl.innerHTML = items
      .map((item) => {
        const type = item.type === 'sale' ? 'sale' : item.type === 'payment' ? 'payment' : 'expense';
        const isPos = Boolean(item.isPositive || type === 'sale');
        const dateObj = new Date(item.date);
        const dateStr = Number.isNaN(dateObj.getTime())
          ? ''
          : dateObj.toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            });

        let iconClass = 'fa-receipt';
        let titleText = item.title || '';
        let descText = dateStr;
        let targetTab = 'transactions';

        if (type === 'sale') {
          iconClass = 'fa-cart-shopping';
          targetTab = 'sales';
          const crop = item.cropName || '';
          const unitRaw = String(item.unit || 'quintal').toLowerCase();
          const unitLabel = isMr ? (UNIT_MR[unitRaw] || unitRaw) : unitRaw;
          const qtyStr = item.quantity ? ` (${Number(item.quantity).toLocaleString('en-IN')} ${unitLabel})` : '';
          titleText = crop ? `${t('cropSaleRecorded', 'पीक विक्री नोंदवली')} - ${crop}${qtyStr}` : (item.title || t('cropSaleRecorded', 'पीक विक्री नोंदवली'));
          const buyer = item.buyerName || '';
          descText = [buyer, dateStr].filter(Boolean).join(' • ');
        } else if (type === 'payment') {
          iconClass = 'fa-wallet';
          targetTab = 'payments';
          const worker = item.workerName || '';
          titleText = worker ? `${t('wagePayoutTitle', 'मजुरी देयक')} - ${worker}` : (item.title || t('wagePayoutTitle', 'मजुरी देयक'));
          const modeRaw = String(item.paymentMode || '').toUpperCase();
          descText = [modeRaw, dateStr].filter(Boolean).join(' • ');
        } else {
          const catRaw = String(item.category || 'other').toLowerCase();
          iconClass = EXPENSE_ICON_MAP[catRaw] || 'fa-receipt';
          targetTab = 'expenses';
          const pair = CAT_KEY_MAP[catRaw] || ['catShortOther', 'शेती'];
          const catLabel = t(pair[0], pair[1]);
          const subject = item.description || item.cropName || '';
          titleText = `${catLabel} ${t('expenseSuffix', 'खर्च')}${subject ? ` - ${subject}` : ''}`;
          const cropMeta = item.description && item.cropName ? item.cropName : '';
          descText = [cropMeta, dateStr].filter(Boolean).join(' • ');
        }

        const amountFormatted = `${isPos ? '+' : '-'}₹${(Number(item.amount) || 0).toLocaleString('en-IN')}`;

        return `
          <div class="activity-timeline-item" data-activity-type="${type}" onclick="FarmerDashboard.switchTab('${targetTab}')">
            <span class="activity-timeline-dot activity-timeline-dot--${type}" aria-hidden="true"></span>
            <div class="activity-item-left">
              <span class="activity-item-icon activity-item-icon--${type}" aria-hidden="true">
                <i class="fas ${iconClass}"></i>
              </span>
              <div class="activity-item-meta">
                <div class="activity-item-title">${esc(titleText)}</div>
                <div class="activity-item-desc">${esc(descText)}</div>
              </div>
            </div>
            <div class="activity-item-amount activity-item-amount--${type}">${esc(amountFormatted)}</div>
          </div>
        `;
      })
      .join('');
  };

  const renderMyFarmOverview = (farmOverview = {}, summary = {}) => {
    const isMr = typeof I18n === 'undefined' || I18n.getLanguage() === 'mr';
    const t = (k, f) => (typeof I18n !== 'undefined' ? I18n.t(k, f) : f);

    const areaEl = document.getElementById('myfarm-area');
    const cropsEl = document.getElementById('myfarm-crops');
    const salesEl = document.getElementById('myfarm-sales');
    const taskEl = document.getElementById('myfarm-next-task');

    const areaVal = Number(farmOverview?.farmSizeAcres) || 0;
    if (areaEl) {
      areaEl.textContent = areaVal > 0
        ? `${areaVal.toLocaleString('en-IN')} ${t('acreUnit', 'एकर')}`
        : t('noAreaRecorded', 'नोंद नाही');
    }

    const activeCrops = Array.isArray(farmOverview?.activeCrops) ? farmOverview.activeCrops.filter(Boolean) : [];
    if (cropsEl) {
      if (activeCrops.length > 0) {
        const shown = activeCrops.slice(0, 3).join(', ');
        cropsEl.textContent = activeCrops.length > 3 ? `${shown} +${activeCrops.length - 3}` : shown;
      } else {
        cropsEl.textContent = t('noActiveCrops', 'सक्रिय पिके नाहीत');
      }
    }

    if (salesEl) {
      const salesTotal = Number(farmOverview?.totalSales ?? summary?.totalRevenue) || 0;
      salesEl.textContent = `₹${salesTotal.toLocaleString('en-IN')}`;
    }

    if (taskEl) {
      const task = farmOverview?.upcomingTask;
      if (task && task.cropName) {
        const kindLabel = task.kind === 'harvest'
          ? t('harvestTaskLabel', 'काढणी')
          : t('sowingTaskLabel', 'पेरणी');
        const dateObj = task.date ? new Date(task.date) : null;
        const shortDate = dateObj && !Number.isNaN(dateObj.getTime())
          ? dateObj.toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', { day: 'numeric', month: 'short' })
          : '';
        taskEl.textContent = shortDate
          ? `${task.cropName} ${kindLabel} (${shortDate})`
          : `${task.cropName} ${kindLabel}`;
      } else {
        taskEl.textContent = t('noUpcomingWork', 'सध्या काम नाही');
      }
    }
  };

  // ==========================================
  // 2. WORKERS DIRECTORY
  // ==========================================
  const refreshWorkersCache = async () => {
    try {
      if (window.OfflineSync && !OfflineSync.isOnline()) {
        const cached = await OfflineSync.getCachedMetadata('workers');
        if (cached && Array.isArray(cached) && cached.length) {
          workersList = cached;
          populateWorkerDropdowns();
          return;
        }
      }
      const res = await API.farmer.getWorkers();
      workersList = res.workers || [];
      if (window.OfflineSync) {
        OfflineSync.cacheMetadata('workers', workersList);
      }
      populateWorkerDropdowns();
    } catch (err) {
      console.error('Error fetching workers list:', err);
      if (window.OfflineSync) {
        const cached = await OfflineSync.getCachedMetadata('workers');
        if (cached && Array.isArray(cached) && cached.length) {
          workersList = cached;
          populateWorkerDropdowns();
        }
      }
    }
  };

  const populateWorkerDropdowns = () => {
    const selects = [
      document.getElementById('filter-att-worker'),
      document.getElementById('filter-pay-worker'),
      document.getElementById('modal-att-worker'),
      document.getElementById('modal-pay-worker'),
    ];

    selects.forEach((sel) => {
      if (!sel) return;
      const isFilter = sel.id.startsWith('filter-');
      const currentVal = sel.value;

      let html = isFilter ? '<option value="">All Workers</option>' : '<option value="" disabled selected>Select Worker</option>';

      workersList.forEach((w) => {
        html += `<option value="${w._id}" data-rate="${w.dailyWageRate}">${w.name} (${w.specialization || 'Labor'} - ₹${w.dailyWageRate}/day)</option>`;
      });

      sel.innerHTML = html;
      if (currentVal) sel.value = currentVal;
    });
  };

  let archivedWorkersList = [];

  const loadWorkersGrid = async () => {
    const gridEl = document.getElementById('workers-grid');
    if (!gridEl) return;

    gridEl.innerHTML = '<div style="padding:40px; text-align:center;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>';

    try {
      const search = document.getElementById('filter-worker-search')?.value || '';
      const status = document.getElementById('filter-worker-status')?.value || '';

      let queryParams = '?';
      if (search && search.trim()) queryParams += `search=${encodeURIComponent(search.trim())}&`;
      if (status) queryParams += `status=${encodeURIComponent(status)}&`;

      const res = await API.farmer.getWorkers(queryParams);
      workersList = res.workers || [];
      populateWorkerDropdowns();

      // Populate Workforce Overview Summary Bar
      const summary = res.workforceSummary || {};
      const elAtt = document.getElementById('worker-summary-attendance');
      const elEarned = document.getElementById('worker-summary-earned');
      const elPaid = document.getElementById('worker-summary-paid');
      const elPending = document.getElementById('worker-summary-pending');

      if (elAtt) elAtt.textContent = `${summary.totalAttendance || 0} Days`;
      if (elEarned) elEarned.textContent = `₹${(summary.totalSalaryEarned || 0).toLocaleString('en-IN')}`;
      if (elPaid) elPaid.textContent = `₹${(summary.totalAmountPaid || 0).toLocaleString('en-IN')}`;
      if (elPending) elPending.textContent = `₹${(summary.totalPendingSalary || 0).toLocaleString('en-IN')}`;

      // Update badge counts
      const meta = res.meta || {};
      const badgeNav = document.getElementById('nav-archived-workers-badge');
      const badgeBtn = document.getElementById('workers-archived-badge');
      const countLabel = document.getElementById('workers-count-label');

      if (badgeNav) badgeNav.textContent = meta.archivedCount || 0;
      if (badgeBtn) badgeBtn.textContent = meta.archivedCount || 0;
      if (countLabel) countLabel.textContent = workersList.length;

      // Update connections badge
      updateConnectionsBadge();

      if (workersList.length === 0) {
        gridEl.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <div class="empty-icon"><i class="fas fa-users"></i></div>
            <h4>No Active Farm Workers Found</h4>
            <p>Add your farm workers to record their daily attendance, calculate wages, and manage payouts.</p>
            <div style="display:flex; gap:10px; justify-content:center; margin-top:10px;">
              <button class="btn btn-primary" onclick="FarmerDashboard.openWorkerModal()">
                <i class="fas fa-user-plus"></i> Add New Worker
              </button>
              <button class="btn btn-secondary" onclick="FarmerDashboard.switchTab('archived-workers')">
                <i class="fas fa-box-archive"></i> View Archived Workers (${meta.archivedCount || 0})
              </button>
            </div>
          </div>`;
        return;
      }

      gridEl.innerHTML = workersList
        .map((w) => {
          const initials = w.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
          const pending = w.pendingWages || 0;
          const isSettled = Math.abs(pending) < 0.01;
          const statusClass = w.status === 'active' ? 'badge-success' : w.status === 'settled' ? 'badge-settled' : 'badge-warning';

          return `
            <div class="worker-card">
              <div class="worker-card-header">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div class="worker-avatar-box">${initials}</div>
                  <div>
                    <h4 style="font-size:1.05rem; font-weight:800; color:var(--slate-900);">${w.name}</h4>
                    <div style="font-size:0.75rem; color:var(--primary-700); font-weight:600;">${w.specialization || 'Farm Worker'}</div>
                    <div style="font-size:0.75rem; color:var(--slate-500);"><i class="fas fa-phone fa-xs"></i> ${w.phone || 'No phone'}</div>
                  </div>
                </div>
                <span class="badge ${statusClass}">${(w.status || 'active').toUpperCase()}</span>
              </div>

              <div class="worker-card-stats">
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Total Attendance</span>
                  <span class="worker-stat-val">${w.daysWorked || 0} days</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Total Salary Earned</span>
                  <span class="worker-stat-val">₹${(w.totalEarned || 0).toLocaleString('en-IN')}</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Amount Paid</span>
                  <span class="worker-stat-val text-success">₹${(w.totalPaid || 0).toLocaleString('en-IN')}</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Pending Salary</span>
                  <span class="worker-stat-val ${pending > 0 ? 'val-pending' : ''}">₹${pending.toLocaleString('en-IN')}</span>
                </div>
              </div>

              <div style="display:flex; gap:8px; margin-top:auto; flex-wrap:wrap;">
                ${
                  pending > 0
                    ? `<button class="btn btn-outline-primary btn-sm btn-block" onclick="FarmerDashboard.openPaymentForWorker('${w._id}', '${w.name}', ${pending})">
                        <i class="fas fa-money-bill-wave"></i> Pay Wages (₹${pending.toLocaleString('en-IN')})
                      </button>`
                    : `<button class="btn btn-secondary btn-sm btn-block" style="background:#f0fdf4; color:#166534; border:1px solid #bbf7d0; cursor:default;" disabled>
                        <i class="fas fa-check-circle"></i> Settled (₹0 Dues)
                      </button>`
                }
                <div style="display:flex; gap:6px; width:100%; margin-top:4px;">
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="Mark Attendance" onclick="FarmerDashboard.openAttendanceForWorker('${w._id}', ${w.dailyWageRate})">
                    <i class="fas fa-calendar-check"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="Complete History & Ledgers" onclick="FarmerDashboard.openWorkerHistory('${w._id}')">
                    <i class="fas fa-history text-primary"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="${isSettled ? 'Archive Settled Worker' : 'Archive Worker (Must settle dues first)'}" onclick="FarmerDashboard.promptArchiveWorker('${w._id}', '${w.name}', ${pending})">
                    <i class="fas fa-box-archive ${isSettled ? 'text-primary' : 'text-secondary'}"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="Edit Worker Details" onclick="FarmerDashboard.editWorker('${w._id}')">
                    <i class="fas fa-edit"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="Revoke Farm Access" onclick="FarmerDashboard.revokeWorkerAccess('${w._id}', '${w.name}')">
                    <i class="fas fa-user-slash text-danger"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" style="flex:1;" title="Deactivate Worker" onclick="FarmerDashboard.deleteWorker('${w._id}', '${w.name}')">
                    <i class="fas fa-power-off text-warning"></i>
                  </button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      gridEl.innerHTML = `<div class="empty-state text-danger">Failed to load workers: ${escapeHtml(err.message)}</div>`;
    }
  };

  const loadArchivedWorkers = async () => {
    const gridEl = document.getElementById('archived-workers-grid');
    if (!gridEl) return;

    gridEl.innerHTML = '<div style="padding:40px; text-align:center;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>';

    try {
      const search = document.getElementById('filter-archived-search')?.value || '';
      const status = document.getElementById('filter-archived-status')?.value || '';

      let queryParams = '?';
      if (search && search.trim()) queryParams += `search=${encodeURIComponent(search.trim())}&`;
      if (status) queryParams += `status=${encodeURIComponent(status)}&`;

      const res = await API.farmer.getArchivedWorkers(queryParams);
      archivedWorkersList = res.workers || [];

      // Update Summary Cards
      const summary = res.summary || {};
      const elCount = document.getElementById('archived-summary-count');
      const elDays = document.getElementById('archived-summary-days');
      const elPaid = document.getElementById('archived-summary-paid');
      const elPending = document.getElementById('archived-summary-pending');
      const countLabel = document.getElementById('archived-count-label');
      const badgeNav = document.getElementById('nav-archived-workers-badge');
      const badgeBtn = document.getElementById('workers-archived-badge');

      const totalArchived = summary.totalArchivedWorkers || archivedWorkersList.length;
      if (elCount) elCount.textContent = totalArchived;
      if (elDays) elDays.textContent = `${summary.totalAttendance || 0} Days`;
      if (elPaid) elPaid.textContent = `₹${(summary.totalLifetimePaid || 0).toLocaleString('en-IN')}`;
      if (elPending) elPending.textContent = `₹0 (Settled)`;
      if (countLabel) countLabel.textContent = archivedWorkersList.length;
      if (badgeNav) badgeNav.textContent = totalArchived;
      if (badgeBtn) badgeBtn.textContent = totalArchived;

      if (archivedWorkersList.length === 0) {
        gridEl.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <div class="empty-icon"><i class="fas fa-box-archive"></i></div>
            <h4>No Archived Workers Found</h4>
            <p>Workers whose seasonal contracts or work duties have concluded and had all accounts fully settled will appear here with full historical audit ledger preservation.</p>
            <button class="btn btn-outline-primary btn-sm" onclick="FarmerDashboard.switchTab('workers')">
              <i class="fas fa-users"></i> Return to Active Workers
            </button>
          </div>`;
        return;
      }

      gridEl.innerHTML = archivedWorkersList
        .map((w) => {
          const initials = w.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
          const archiveDateStr = w.archivedAt
            ? new Date(w.archivedAt).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })
            : 'Previously archived';
          const statusClass = w.status === 'settled' ? 'badge-settled' : 'badge-secondary';

          return `
            <div class="worker-card" style="border-top: 4px solid var(--slate-400); background: #fcfcfd;">
              <div class="worker-card-header">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div class="worker-avatar-box" style="background: var(--slate-600);">${initials}</div>
                  <div>
                    <h4 style="font-size:1.05rem; font-weight:800; color:var(--slate-800);">${w.name}</h4>
                    <div style="font-size:0.75rem; color:var(--slate-600); font-weight:600;">${w.specialization || 'Farm Worker'}</div>
                    <div style="font-size:0.75rem; color:var(--slate-500);"><i class="fas fa-phone fa-xs"></i> ${w.phone || 'No phone'}</div>
                  </div>
                </div>
                <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px;">
                  <span class="badge ${statusClass}">${(w.status || 'settled').toUpperCase()}</span>
                  <span class="badge badge-archived" style="font-size:0.68rem;"><i class="fas fa-box-archive fa-xs"></i> ARCHIVED</span>
                </div>
              </div>

              <!-- Archival Details Pill -->
              <div style="background: var(--slate-100); border-radius: var(--radius-sm); padding: 8px 12px; margin-bottom: 12px; font-size: 0.76rem; color: var(--slate-600);">
                <div><strong>Archived:</strong> ${archiveDateStr}</div>
                ${w.archiveReason ? `<div style="color:var(--slate-500); margin-top:2px; font-style:italic;">"${w.archiveReason}"</div>` : ''}
              </div>

              <div class="worker-card-stats">
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Total Attendance</span>
                  <span class="worker-stat-val">${w.daysWorked || 0} days</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Lifetime Earned</span>
                  <span class="worker-stat-val">₹${(w.totalEarned || 0).toLocaleString('en-IN')}</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Lifetime Paid</span>
                  <span class="worker-stat-val text-success">₹${(w.totalPaid || 0).toLocaleString('en-IN')}</span>
                </div>
                <div class="worker-stat-item">
                  <span class="worker-stat-label">Settlement Status</span>
                  <span class="worker-stat-val text-success"><i class="fas fa-check-circle fa-xs"></i> ₹0 Dues</span>
                </div>
              </div>

              <div style="display:flex; gap:8px; margin-top:auto;">
                <button class="btn btn-outline-primary btn-sm btn-block" onclick="FarmerDashboard.openWorkerHistory('${w._id}')">
                  <i class="fas fa-history"></i> View Full History
                </button>
                <button class="btn btn-success btn-sm" onclick="FarmerDashboard.reactivateWorker('${w._id}', '${w.name}')" title="Reactivate Worker">
                  <i class="fas fa-user-check"></i> Reactivate
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      gridEl.innerHTML = `<div class="empty-state text-danger">Failed to load archived workers: ${err.message}</div>`;
    }
  };

  const promptArchiveWorker = (workerId, workerName, pendingWages) => {
    if (pendingWages > 0.01) {
      if (confirm(`Cannot archive worker "${workerName}".\n\nThere is an outstanding wage balance of ₹${pendingWages.toLocaleString('en-IN')}.\n\nAll wages, advances, and financial transactions must be settled (balance = ₹0) before archiving.\n\nWould you like to record a payment to settle this balance now?`)) {
        openPaymentForWorker(workerId, workerName, pendingWages);
      }
      return;
    }

    if (pendingWages < -0.01) {
      App.showToast(`Cannot archive worker "${workerName}". Outstanding advance balance of ₹${Math.abs(pendingWages).toLocaleString('en-IN')} must be settled before archiving.`, 'warning');
      return;
    }

    // Open Archive Confirmation Modal
    const form = document.getElementById('form-modal-archive-worker');
    if (form) form.reset();

    document.getElementById('modal-archive-worker-id').value = workerId;
    document.getElementById('modal-archive-worker-name').value = workerName;
    document.getElementById('modal-archive-worker-balance').value = '₹0.00 (Fully Settled)';
    document.getElementById('modal-archive-worker-status').value = 'settled';
    document.getElementById('modal-archive-worker-reason').value = 'Completed seasonal work and all accounts settled';

    const alertBox = document.getElementById('modal-archive-alert-box');
    if (alertBox) {
      alertBox.innerHTML = `
        <div class="banner-settlement-notice">
          <i class="fas fa-check-circle fa-lg"></i>
          <div>
            <strong>100% Settled Ledger Verified:</strong> All wages, hours worked, and disbursement vouchers are balanced with zero outstanding dues. Worker is ready to be archived.
          </div>
        </div>
      `;
    }

    App.openModal('modal-archive-worker');
  };

  const handleArchiveWorkerSubmit = async (e) => {
    e.preventDefault();
    const workerId = document.getElementById('modal-archive-worker-id')?.value;
    const status = document.getElementById('modal-archive-worker-status')?.value || 'settled';
    const reason = document.getElementById('modal-archive-worker-reason')?.value || 'Settled and archived';

    if (!workerId) return;

    try {
      const res = await API.farmer.archiveWorker(workerId, { status, reason });
      App.showToast(res.message || 'Worker archived successfully', 'success');
      App.closeModal('modal-archive-worker');

      await refreshWorkersCache();
      await loadWorkersGrid();
      await loadSummary();
      if (getActiveTab() === 'archived-workers') {
        await loadArchivedWorkers();
      }
    } catch (err) {
      App.showToast(err.message || 'Error archiving worker', 'error');
    }
  };

  const reactivateWorker = async (workerId, workerName) => {
    if (!confirm(`Are you sure you want to reactivate worker "${workerName}"?\n\nThey will be restored to the Active Workers directory with active status. All historical records remain intact.`)) {
      return;
    }

    try {
      const res = await API.farmer.reactivateWorker(workerId);
      App.showToast(res.message || `Worker "${workerName}" reactivated successfully!`, 'success');

      // Close history modal if open
      App.closeModal('modal-worker-history');

      await refreshWorkersCache();
      if (getActiveTab() === 'archived-workers') {
        await loadArchivedWorkers();
      } else {
        await loadWorkersGrid();
      }
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error reactivating worker', 'error');
    }
  };

  const openWorkerHistory = async (workerId) => {
    const modal = document.getElementById('modal-worker-history');
    if (!modal) return;

    const heroEl = document.getElementById('modal-history-hero');
    const kpisEl = document.getElementById('modal-history-kpis');
    const attTbody = document.getElementById('history-att-tbody');
    const payTbody = document.getElementById('history-pay-tbody');
    const corrTbody = document.getElementById('history-corr-tbody');
    const footerActions = document.getElementById('modal-history-footer-actions');

    heroEl.innerHTML = '<div style="text-align:center; width:100%;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>';
    kpisEl.innerHTML = '';
    attTbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">Loading records...</td></tr>';
    payTbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px;">Loading records...</td></tr>';
    corrTbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">Loading records...</td></tr>';
    footerActions.innerHTML = '';

    // Reset tabs to attendance
    document.querySelectorAll('.history-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.subtab === 'att');
    });
    document.getElementById('history-subtab-att').style.display = 'block';
    document.getElementById('history-subtab-pay').style.display = 'none';
    document.getElementById('history-subtab-corr').style.display = 'none';

    App.openModal('modal-worker-history');

    try {
      const res = await API.farmer.getWorkerHistory(workerId);
      const w = res.worker;
      const s = res.summary || {};
      const att = res.attendance || [];
      const pay = res.payments || [];
      const corr = res.corrections || [];

      // Update Subtab counts
      document.getElementById('history-att-count').textContent = att.length;
      document.getElementById('history-pay-count').textContent = pay.length;
      document.getElementById('history-corr-count').textContent = corr.length;

      const initials = w.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
      const statusBadge = w.isArchived
        ? `<span class="badge badge-archived"><i class="fas fa-box-archive"></i> ARCHIVED</span> <span class="badge ${w.status === 'settled' ? 'badge-settled' : 'badge-secondary'}">${(w.status || 'settled').toUpperCase()}</span>`
        : `<span class="badge ${w.status === 'active' ? 'badge-success' : w.status === 'settled' ? 'badge-settled' : 'badge-warning'}">${(w.status || 'active').toUpperCase()}</span>`;

      const archiveInfo = w.isArchived && w.archivedAt
        ? `<div style="font-size:0.8rem; color:#cbd5e1; margin-top:4px;"><i class="fas fa-calendar-day"></i> Archived on ${new Date(w.archivedAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })}${w.archiveReason ? ` • <em>"${w.archiveReason}"</em>` : ''}</div>`
        : '';

      // Populate Hero Card
      heroEl.innerHTML = `
        <div class="history-profile">
          <div class="history-avatar">${initials}</div>
          <div>
            <h3 style="font-size: 1.35rem; font-weight: 800; color: white; margin-bottom: 2px;">${w.name}</h3>
            <div style="font-size: 0.85rem; color: #a7f3d0; font-weight: 600;">
              ${w.specialization || 'Farm Worker'} • Daily Wage: ₹${w.dailyWageRate}/day
            </div>
            <div style="font-size: 0.8rem; color: #94a3b8; margin-top: 4px;">
              <i class="fas fa-envelope fa-xs"></i> ${w.email} &nbsp;|&nbsp; <i class="fas fa-phone fa-xs"></i> ${w.phone || 'No phone'}
            </div>
            ${archiveInfo}
          </div>
        </div>
        <div>
          ${statusBadge}
        </div>
      `;

      // Populate Lifetime KPIs
      kpisEl.innerHTML = `
        <div class="history-kpi-card">
          <div class="history-kpi-label">Workdays</div>
          <div class="history-kpi-val">${s.totalWorkdays || 0}</div>
          <div style="font-size:0.68rem; color:var(--slate-500);">${s.overtimeDays || 0} overtime</div>
        </div>
        <div class="history-kpi-card">
          <div class="history-kpi-label">Hours Logged</div>
          <div class="history-kpi-val">${s.totalHours || 0} hrs</div>
        </div>
        <div class="history-kpi-card">
          <div class="history-kpi-label">Gross Wages</div>
          <div class="history-kpi-val">₹${(s.totalEarned || 0).toLocaleString('en-IN')}</div>
        </div>
        <div class="history-kpi-card">
          <div class="history-kpi-label">Amount Paid</div>
          <div class="history-kpi-val text-success">₹${(s.totalPaid || 0).toLocaleString('en-IN')}</div>
        </div>
        <div class="history-kpi-card">
          <div class="history-kpi-label">Balance</div>
          <div class="history-kpi-val ${s.pendingWages > 0 ? 'text-danger' : 'text-success'}">
            ₹${(s.pendingWages || 0).toLocaleString('en-IN')}
          </div>
          <div style="font-size:0.68rem; color:${s.pendingWages === 0 ? 'var(--success)' : 'var(--danger)'};">
            ${s.pendingWages === 0 ? '100% Settled' : 'Outstanding'}
          </div>
        </div>
      `;

      // Populate Attendance Table
      if (att.length === 0) {
        attTbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:30px; color:var(--slate-500);">No attendance records found for this worker.</td></tr>';
      } else {
        attTbody.innerHTML = att
          .map((a) => {
            const dStr = new Date(a.date).toLocaleDateString('en-IN', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });
            let bClass = 'badge-secondary';
            if (a.status === 'present') bClass = 'badge-success';
            else if (a.status === 'half_day') bClass = 'badge-warning';
            else if (a.status === 'overtime') bClass = 'badge-info';
            else if (a.status === 'absent') bClass = 'badge-danger';

            return `
              <tr>
                <td><strong>${dStr}</strong></td>
                <td><span class="badge ${bClass}">${a.status.toUpperCase()}</span></td>
                <td>${a.hoursWorked || 0} hrs</td>
                <td>₹${a.wageRate || 0}</td>
                <td><strong>₹${(a.dailyWage || 0).toLocaleString('en-IN')}</strong></td>
                <td>${a.cropField || 'General Field'}</td>
                <td><span style="font-size:0.8rem; color:var(--slate-600);">${a.activity || ''} ${a.notes ? `(${a.notes})` : ''}</span></td>
              </tr>
            `;
          })
          .join('');
      }

      // Populate Payments Table
      if (pay.length === 0) {
        payTbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:30px; color:var(--slate-500);">No wage payment records found for this worker.</td></tr>';
      } else {
        payTbody.innerHTML = pay
          .map((p) => {
            const dStr = new Date(p.date).toLocaleDateString('en-IN', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });
            return `
              <tr>
                <td><strong>${dStr}</strong></td>
                <td><strong class="text-success" style="font-size:1.05rem;">₹${(p.amount || 0).toLocaleString('en-IN')}</strong></td>
                <td><span class="badge badge-secondary">${(p.paymentMode || 'cash').toUpperCase()}</span></td>
                <td><code>${p.referenceNumber || '-'}</code></td>
                <td><span style="font-size:0.82rem; color:var(--slate-600);">${p.notes || '-'}</span></td>
              </tr>
            `;
          })
          .join('');
      }

      // Populate Corrections Table
      if (corr.length === 0) {
        corrTbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:30px; color:var(--slate-500);">No correction requests logged for this worker.</td></tr>';
      } else {
        corrTbody.innerHTML = corr
          .map((c) => {
            const subStr = new Date(c.createdAt).toLocaleDateString('en-IN', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });
            const targetStr = new Date(c.targetDate).toLocaleDateString('en-IN', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });
            const cClass = c.status === 'approved' ? 'badge-success' : c.status === 'rejected' ? 'badge-danger' : 'badge-warning';
            const changeText = c.requestType === 'attendance'
              ? `${c.currentStatus} → <strong>${c.requestedStatus}</strong> (${c.requestedHours} hrs)`
              : `₹${c.currentAmount} → <strong>₹${c.requestedAmount}</strong>`;

            return `
              <tr>
                <td>${subStr}</td>
                <td><span class="badge badge-secondary">${c.requestType.toUpperCase()}</span></td>
                <td><strong>${targetStr}</strong></td>
                <td>${changeText}</td>
                <td style="font-size:0.8rem;">${c.reason}</td>
                <td><span class="badge ${cClass}">${c.status.toUpperCase()}</span></td>
                <td style="font-size:0.8rem; color:var(--slate-600);">${c.farmerRemarks || '-'}</td>
              </tr>
            `;
          })
          .join('');
      }

      // Footer Action: Reactivate button if archived, or Archive button if active
      if (w.isArchived) {
        footerActions.innerHTML = `
          <button type="button" class="btn btn-success btn-sm" onclick="FarmerDashboard.reactivateWorker('${w._id}', '${w.name}')">
            <i class="fas fa-user-check"></i> Reactivate Worker
          </button>
        `;
      } else {
        footerActions.innerHTML = `
          <button type="button" class="btn btn-outline-primary btn-sm" onclick="FarmerDashboard.promptArchiveWorker('${w._id}', '${w.name}', ${s.pendingWages || 0})">
            <i class="fas fa-box-archive"></i> Archive Worker
          </button>
        `;
      }
    } catch (err) {
      heroEl.innerHTML = `<div class="empty-state text-danger">Failed to load history: ${err.message}</div>`;
    }
  };

  // ==========================================
  // 2.5 CROP CULTIVATION RECORDS TABLE
  // ==========================================
  let cropsCache = [];

  const loadCropsTable = async () => {
    const tbody = document.getElementById('crops-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading crop records...</td></tr>';

    try {
      const status = document.getElementById('filter-crop-status')?.value || '';
      const season = document.getElementById('filter-crop-season')?.value || '';
      const search = document.getElementById('filter-crop-search')?.value || '';

      let queryParams = '?';
      if (status) queryParams += `status=${encodeURIComponent(status)}&`;
      if (season) queryParams += `season=${encodeURIComponent(season)}&`;
      if (search) queryParams += `search=${encodeURIComponent(search)}&`;

      const res = await API.farmer.getCrops(queryParams);
      cropsCache = res.crops || [];

      // Update Summary Cards
      const sum = res.summary || {};
      const elTotal = document.getElementById('crop-summary-total');
      const elActive = document.getElementById('crop-summary-active');
      const elArea = document.getElementById('crop-summary-area');

      if (elTotal) elTotal.textContent = sum.totalCrops || cropsCache.length;
      if (elActive) elActive.textContent = sum.activeCrops || 0;
      if (elArea) elArea.textContent = `${sum.totalAreaAcres || 0} Acres`;

      if (cropsCache.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:32px; color:var(--slate-500);">No crop records found matching filters.</td></tr>';
        return;
      }

      tbody.innerHTML = cropsCache
        .map((c) => {
          const dateStr = new Date(c.date || c.sowingDate).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          const harvestStr = c.expectedHarvestDate
            ? new Date(c.expectedHarvestDate).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })
            : '<span style="color:var(--slate-400);">Not set</span>';

          const seasonBadge = `<span class="badge badge-secondary">${(c.season || 'kharif').toUpperCase()}</span>`;

          let statusBadge = '<span class="badge badge-success">Growing</span>';
          if (c.status === 'sown') statusBadge = '<span class="badge badge-primary">Sown</span>';
          else if (c.status === 'planned') statusBadge = '<span class="badge badge-secondary">Planned</span>';
          else if (c.status === 'harvesting') statusBadge = '<span class="badge badge-warning">Harvesting</span>';
          else if (c.status === 'harvested') statusBadge = '<span class="badge badge-info">Harvested</span>';
          else if (c.status === 'completed') statusBadge = '<span class="badge badge-dark">Completed</span>';

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${c.cropName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${c.variety || '-'}</div>
              </td>
              <td>${seasonBadge}</td>
              <td><strong>${c.areaAcres || 1}</strong> acres</td>
              <td>${statusBadge}</td>
              <td><strong>${harvestStr}</strong></td>
              <td>${c.fieldLocation || 'Main Field'}</td>
              <td>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-secondary btn-sm" title="Edit Crop" onclick="FarmerDashboard.editCrop('${c._id}')">
                    <i class="fas fa-edit"></i>
                  </button>
                  <button class="btn btn-secondary btn-sm" title="Delete Crop" onclick="FarmerDashboard.deleteCrop('${c._id}', '${c.cropName}')">
                    <i class="fas fa-trash-alt text-danger"></i>
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  const openCropModal = () => {
    const form = document.getElementById('form-modal-crop');
    if (form) form.reset();
    document.getElementById('modal-crop-id').value = '';
    document.getElementById('modal-crop-title').textContent = 'Add Crop Record';
    document.getElementById('modal-crop-date').value = new Date().toISOString().slice(0, 10);
    App.openModal('modal-crop');
  };

  const editCrop = (id) => {
    const crop = cropsCache.find((c) => c._id === id);
    if (!crop) return;

    document.getElementById('modal-crop-id').value = crop._id;
    document.getElementById('modal-crop-title').textContent = 'Edit Crop Record';
    document.getElementById('modal-crop-name').value = crop.cropName || '';
    document.getElementById('modal-crop-variety').value = crop.variety || '';
    document.getElementById('modal-crop-season').value = crop.season || 'kharif';
    document.getElementById('modal-crop-status').value = crop.status || 'growing';
    document.getElementById('modal-crop-date').value = crop.date
      ? new Date(crop.date).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    document.getElementById('modal-crop-harvest-date').value = crop.expectedHarvestDate
      ? new Date(crop.expectedHarvestDate).toISOString().slice(0, 10)
      : '';
    document.getElementById('modal-crop-area').value = crop.areaAcres || 1;
    document.getElementById('modal-crop-yield').value = crop.estimatedYieldQuintals || '';
    document.getElementById('modal-crop-location').value = crop.fieldLocation || '';
    document.getElementById('modal-crop-notes').value = crop.notes || '';

    App.openModal('modal-crop');
  };

  const handleCropSubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('modal-crop-id').value;
    const cropName = document.getElementById('modal-crop-name').value.trim();
    const variety = document.getElementById('modal-crop-variety').value.trim();
    const season = document.getElementById('modal-crop-season').value;
    const status = document.getElementById('modal-crop-status').value;
    const date = document.getElementById('modal-crop-date').value;
    const expectedHarvestDate = document.getElementById('modal-crop-harvest-date').value || null;
    const areaAcres = parseFloat(document.getElementById('modal-crop-area').value) || 0;
    const estimatedYieldQuintals = parseFloat(document.getElementById('modal-crop-yield').value) || 0;
    const fieldLocation = document.getElementById('modal-crop-location').value.trim();
    const notes = document.getElementById('modal-crop-notes').value.trim();

    const payload = {
      cropName,
      variety,
      season,
      status,
      date,
      sowingDate: date,
      expectedHarvestDate,
      areaAcres,
      estimatedYieldQuintals,
      fieldLocation,
      notes,
    };

    try {
      if (id) {
        await API.farmer.updateCrop(id, payload);
        App.showToast('Crop record updated successfully', 'success');
      } else {
        await API.farmer.createCrop(payload);
        App.showToast('Crop record saved in MongoDB with date field', 'success');
      }
      App.closeModal('modal-crop');
      await loadCropsTable();
    } catch (err) {
      App.showToast(err.message || 'Error saving crop record', 'error');
    }
  };

  const deleteCrop = async (id, name) => {
    if (!confirm(`Are you sure you want to delete crop record for "${name}"?`)) return;
    try {
      await API.farmer.deleteCrop(id);
      App.showToast('Crop record deleted', 'info');
      await loadCropsTable();
    } catch (err) {
      App.showToast(err.message || 'Error deleting crop record', 'error');
    }
  };

  // ==========================================
  // 3. ATTENDANCE TABLE
  // ==========================================
  const loadAttendanceTable = async () => {
    const tbody = document.getElementById('attendance-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading attendance register...</td></tr>';

    try {
      const workerId = document.getElementById('filter-att-worker')?.value || '';
      const status = document.getElementById('filter-att-status')?.value || '';

      let queryParams = '?';
      if (workerId) queryParams += `workerId=${workerId}&`;
      if (status) queryParams += `status=${status}&`;

      const res = await API.farmer.getAttendance(queryParams);
      const records = res.attendance || [];

      if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:32px; color:var(--slate-500);">No attendance records found matching filters.</td></tr>';
        return;
      }

      tbody.innerHTML = records
        .map((r) => {
          const dateStr = new Date(r.date).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          let statusBadge = '<span class="badge badge-success"><span class="badge-dot"></span> Full Day</span>';
          if (r.status === 'half_day') statusBadge = '<span class="badge badge-warning"><span class="badge-dot"></span> Half Day</span>';
          else if (r.status === 'overtime') statusBadge = '<span class="badge badge-info"><span class="badge-dot"></span> Overtime</span>';
          else if (r.status === 'absent') statusBadge = '<span class="badge badge-danger"><span class="badge-dot"></span> Absent</span>';

          const workerName = r.worker ? r.worker.name : 'Unknown Worker';
          const specialization = r.worker?.specialization || '';

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${workerName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${specialization}</div>
              </td>
              <td>${statusBadge}</td>
              <td><strong>${r.hoursWorked} hrs</strong></td>
              <td>₹${r.wageRate}</td>
              <td><strong style="color:var(--primary-700); font-size:0.95rem;">₹${r.dailyWage.toLocaleString('en-IN')}</strong></td>
              <td>
                <div>${r.cropField}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${r.activity}</div>
              </td>
              <td>
                <button class="btn btn-secondary btn-sm" title="Delete Entry" onclick="FarmerDashboard.deleteAttendance('${r._id}')">
                  <i class="fas fa-trash-alt text-danger"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 4. WAGE PAYMENTS TABLE
  // ==========================================
  const loadPaymentsTable = async () => {
    const tbody = document.getElementById('payments-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading wage payments...</td></tr>';

    try {
      const workerId = document.getElementById('filter-pay-worker')?.value || '';
      const mode = document.getElementById('filter-pay-mode')?.value || '';

      let queryParams = '?';
      if (workerId) queryParams += `workerId=${workerId}&`;
      if (mode) queryParams += `paymentMode=${mode}&`;

      const res = await API.farmer.getPayments(queryParams);
      const records = res.payments || [];

      if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:var(--slate-500);">No payment records found.</td></tr>';
        return;
      }

      tbody.innerHTML = records
        .map((p) => {
          const dateStr = new Date(p.date).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          const modeBadge = `<span class="badge badge-secondary">${p.paymentMode.toUpperCase()}</span>`;
          const workerName = p.worker ? p.worker.name : 'Unknown Worker';

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${workerName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${p.worker?.specialization || ''}</div>
              </td>
              <td><strong style="color:var(--success); font-size:1.05rem;">₹${p.amount.toLocaleString('en-IN')}</strong></td>
              <td>${modeBadge}</td>
              <td><code>${p.referenceNumber || 'N/A'}</code></td>
              <td>${p.notes || '-'}</td>
              <td>
                <button class="btn btn-secondary btn-sm" title="Delete Payment" onclick="FarmerDashboard.deletePayment('${p._id}')">
                  <i class="fas fa-trash-alt text-danger"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 5. CROP EXPENSES TABLE
  // ==========================================
  const loadExpensesTable = async () => {
    const tbody = document.getElementById('expenses-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading expenses...</td></tr>';

    try {
      const category = document.getElementById('filter-exp-category')?.value || '';
      const search = document.getElementById('filter-exp-search')?.value || '';

      let queryParams = '?';
      if (category) queryParams += `category=${category}&`;
      if (search) queryParams += `search=${encodeURIComponent(search)}&`;

      const res = await API.farmer.getExpenses(queryParams);
      const records = res.expenses || [];

      const totalSpan = document.getElementById('total-expenses-tally');
      if (totalSpan) totalSpan.textContent = `₹${(res.totalAmount || 0).toLocaleString('en-IN')}`;

      if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:32px; color:var(--slate-500);">No crop expenses recorded.</td></tr>';
        return;
      }

      tbody.innerHTML = records
        .map((e) => {
          const dateStr = new Date(e.date).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td><span class="badge badge-warning">${e.category.toUpperCase()}</span></td>
              <td><strong>${e.cropName}</strong></td>
              <td>${e.vendor || '-'}</td>
              <td>${e.description || '-'}</td>
              <td><strong style="color:var(--danger); font-size:1.05rem;">₹${e.amount.toLocaleString('en-IN')}</strong></td>
              <td><span class="badge badge-secondary">${(e.paymentMode || 'cash').toUpperCase()}</span></td>
              <td>
                <button class="btn btn-secondary btn-sm" title="Delete Expense" onclick="FarmerDashboard.deleteExpense('${e._id}')">
                  <i class="fas fa-trash-alt text-danger"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 6. CROP SALES TABLE & FILTERS
  // ==========================================
  const populateSaleDropdowns = (crops = [], buyers = [], currentCrop = '', currentBuyer = '') => {
    const cropSelect = document.getElementById('filter-sale-crop');
    const buyerSelect = document.getElementById('filter-sale-buyer');

    if (cropSelect && crops && crops.length > 0) {
      let cropHtml = '<option value="">All Crops</option>';
      crops.forEach((c) => {
        cropHtml += `<option value="${c}" ${c === currentCrop ? 'selected' : ''}>${c}</option>`;
      });
      cropSelect.innerHTML = cropHtml;
    }

    if (buyerSelect && buyers && buyers.length > 0) {
      let buyerHtml = '<option value="">All Buyers</option>';
      buyers.forEach((b) => {
        buyerHtml += `<option value="${b}" ${b === currentBuyer ? 'selected' : ''}>${b}</option>`;
      });
      buyerSelect.innerHTML = buyerHtml;
    }
  };

  let cachedSales = [];
  let activeReceiptBlobUrl = null;

  const downloadReceipt = async (saleId) => {
    try {
      let sale = cachedSales.find((s) => s._id === saleId);
      if (!sale) {
        try {
          const res = await API.farmer.getSales(`?search=${encodeURIComponent(saleId)}`);
          sale = (res.sales || []).find((s) => s._id === saleId);
        } catch (e) {
          // ignore
        }
      }

      if (!sale || !sale.receiptUrl) {
        App.showToast('No receipt document found for this sale record.', 'warning');
        return;
      }

      const token = API.getToken();
      App.showToast('Preparing receipt download...', 'info');

      const sep = sale.receiptUrl.includes('?') ? '&' : '?';
      const fetchUrl = token ? `${sale.receiptUrl}${sep}download=1&token=${encodeURIComponent(token)}` : sale.receiptUrl;

      // 1. Authenticated fetch to download as blob
      const res = await fetch(fetchUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      if (!res.ok) {
        throw new Error(`Download failed with server status ${res.status}`);
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const downloadName = (sale.receiptOriginalName || `receipt_${sale._id}`).replace(/[^\w.-]/g, '_');

      const tempLink = document.createElement('a');
      tempLink.href = blobUrl;
      tempLink.download = downloadName;
      tempLink.style.display = 'none';
      document.body.appendChild(tempLink);
      tempLink.click();
      document.body.removeChild(tempLink);

      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      App.showToast('Receipt downloaded successfully!', 'success');
    } catch (err) {
      console.error('[Download Receipt Error]', err);
      // Fallback: direct window navigation with download query and token
      const sale = cachedSales.find((s) => s._id === saleId);
      if (sale && sale.receiptUrl) {
        const token = API.getToken();
        const sep = sale.receiptUrl.includes('?') ? '&' : '?';
        const directUrl = `${sale.receiptUrl}${sep}download=1&token=${encodeURIComponent(token)}`;
        window.open(directUrl, '_blank');
      } else {
        App.showToast('Could not download receipt: ' + err.message, 'error');
      }
    }
  };

  const openReceiptViewer = async (saleId) => {
    let sale = cachedSales.find((s) => s._id === saleId);
    if (!sale) {
      try {
        const res = await API.farmer.getSales(`?search=${encodeURIComponent(saleId)}`);
        sale = (res.sales || []).find((s) => s._id === saleId);
      } catch (e) {
        // ignore
      }
    }

    if (!sale || !sale.receiptUrl) {
      App.showToast('No receipt document attached to this sale record.', 'warning');
      return;
    }

    // Revoke previous blob URL if any
    if (activeReceiptBlobUrl) {
      try { URL.revokeObjectURL(activeReceiptBlobUrl); } catch (e) {}
      activeReceiptBlobUrl = null;
    }

    const titleEl = document.getElementById('view-receipt-title');
    const cropEl = document.getElementById('view-receipt-crop');
    const buyerEl = document.getElementById('view-receipt-buyer');
    const dateEl = document.getElementById('view-receipt-date');
    const amountEl = document.getElementById('view-receipt-amount');
    const imgEl = document.getElementById('view-receipt-image');
    const iframeEl = document.getElementById('view-receipt-iframe');
    const downloadBtn = document.getElementById('btn-view-receipt-download');
    const tabBtn = document.getElementById('btn-view-receipt-tab');

    if (cropEl) cropEl.textContent = `${sale.cropName}${sale.variety ? ` (${sale.variety})` : ''}`;
    if (buyerEl) buyerEl.textContent = sale.buyerName ? `• ${sale.buyerName}` : '';
    if (dateEl) {
      dateEl.textContent = new Date(sale.saleDate).toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
    if (amountEl) amountEl.textContent = `₹${(sale.totalRevenue || 0).toLocaleString('en-IN')}`;

    // Open modal immediately
    App.openModal('modal-view-receipt');

    // Show loading spinner
    const viewerContainer = document.querySelector('.receipt-modal-viewer');
    let loader = document.getElementById('receipt-viewer-loader');
    if (!loader && viewerContainer) {
      loader = document.createElement('div');
      loader.id = 'receipt-viewer-loader';
      loader.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; padding:50px; color:var(--slate-400);';
      viewerContainer.appendChild(loader);
    }
    if (loader) {
      loader.innerHTML = '<i class="fas fa-spinner fa-spin fa-2x" style="margin-bottom:12px; color:var(--primary);"></i><span style="font-size:0.95rem;">Loading receipt document...</span>';
      loader.style.display = 'flex';
    }
    if (imgEl) imgEl.style.display = 'none';
    if (iframeEl) iframeEl.style.display = 'none';

    const token = API.getToken();
    const isPdf = (sale.receiptMimeType && sale.receiptMimeType.includes('pdf')) ||
                  (sale.receiptUrl && sale.receiptUrl.toLowerCase().endsWith('.pdf')) ||
                  (sale.receiptOriginalName && sale.receiptOriginalName.toLowerCase().endsWith('.pdf'));

    try {
      const sep = sale.receiptUrl.includes('?') ? '&' : '?';
      const fetchUrl = token ? `${sale.receiptUrl}${sep}token=${encodeURIComponent(token)}` : sale.receiptUrl;

      const res = await fetch(fetchUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      activeReceiptBlobUrl = blobUrl;

      if (loader) loader.style.display = 'none';

      if (isPdf) {
        if (imgEl) {
          imgEl.style.display = 'none';
          imgEl.src = '';
        }
        if (iframeEl) {
          iframeEl.style.display = 'block';
          iframeEl.src = blobUrl;
        }
      } else {
        if (iframeEl) {
          iframeEl.style.display = 'none';
          iframeEl.src = '';
        }
        if (imgEl) {
          imgEl.style.display = 'block';
          imgEl.src = blobUrl;
        }
      }

      // Configure Tab button with tokenized direct URL
      if (tabBtn) {
        const fullTabUrl = `${sale.receiptUrl}${sale.receiptUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
        tabBtn.href = fullTabUrl;
        tabBtn.target = '_blank';
      }

      // Configure Download button in modal
      if (downloadBtn) {
        downloadBtn.onclick = (e) => {
          e.preventDefault();
          downloadReceipt(sale._id);
        };
      }
    } catch (err) {
      console.error('[Receipt Viewer Load Error]', err);
      if (loader) {
        loader.innerHTML = `
          <div style="color:var(--danger); text-align:center; padding:20px;">
            <i class="fas fa-exclamation-triangle fa-2x" style="margin-bottom:10px;"></i>
            <div style="font-weight:600; margin-bottom:6px;">Unable to display receipt</div>
            <div style="font-size:0.85rem; color:var(--slate-400);">${err.message}</div>
          </div>
        `;
      }
    }
  };

  const loadSalesTable = async () => {
    const tbody = document.getElementById('sales-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading crop sales...</td></tr>';

    try {
      const startDate = document.getElementById('filter-sale-start-date')?.value || '';
      const endDate = document.getElementById('filter-sale-end-date')?.value || '';
      const cropName = document.getElementById('filter-sale-crop')?.value || '';
      const buyerName = document.getElementById('filter-sale-buyer')?.value || '';
      const status = document.getElementById('filter-sale-status')?.value || '';
      const search = document.getElementById('filter-sale-search')?.value || '';

      let queryParams = '?';
      if (startDate) queryParams += `startDate=${encodeURIComponent(startDate)}&`;
      if (endDate) queryParams += `endDate=${encodeURIComponent(endDate)}&`;
      if (cropName) queryParams += `cropName=${encodeURIComponent(cropName)}&`;
      if (buyerName) queryParams += `buyerName=${encodeURIComponent(buyerName)}&`;
      if (status) queryParams += `paymentStatus=${encodeURIComponent(status)}&`;
      if (search) queryParams += `search=${encodeURIComponent(search)}&`;

      const res = await API.farmer.getSales(queryParams);
      const records = res.sales || [];
      cachedSales = records;

      // Populate filter dropdowns dynamically
      populateSaleDropdowns(res.uniqueCrops, res.uniqueBuyers, cropName, buyerName);

      const totalSpan = document.getElementById('total-sales-tally');
      if (totalSpan) totalSpan.textContent = `₹${(res.totalRevenue || 0).toLocaleString('en-IN')}`;

      if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:32px; color:var(--slate-500);">No crop sales found matching the selected filters.</td></tr>';
        return;
      }

      tbody.innerHTML = records
        .map((s) => {
          const dateStr = new Date(s.saleDate).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          let statusBadge = '<span class="badge badge-success">Received</span>';
          if (s.paymentStatus === 'pending') statusBadge = '<span class="badge badge-danger">Pending</span>';
          else if (s.paymentStatus === 'partial') statusBadge = '<span class="badge badge-warning">Partial</span>';

          const receiptHtml = s.receiptUrl
            ? `<div style="display:inline-flex; gap:6px; align-items:center;">
                 <button type="button" class="btn btn-secondary btn-sm btn-view-receipt" onclick="FarmerDashboard.openReceiptViewer('${s._id}')" title="View attached receipt/slip">
                   <i class="fas fa-file-invoice"></i> View
                 </button>
                 <button type="button" class="btn btn-secondary btn-sm btn-download-receipt" onclick="FarmerDashboard.downloadReceipt('${s._id}')" title="Download original receipt file">
                   <i class="fas fa-download"></i>
                 </button>
               </div>`
            : `<span style="color:var(--slate-400); font-size:0.8rem;">No slip</span>`;

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${s.cropName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${s.variety || ''}</div>
              </td>
              <td><strong>${s.quantity} ${s.unit}</strong></td>
              <td>₹${s.unitPrice}/${s.unit}</td>
              <td><strong style="color:var(--success); font-size:1.05rem;">₹${s.totalRevenue.toLocaleString('en-IN')}</strong></td>
              <td>
                <div>${s.buyerName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${s.buyerContact || ''}</div>
              </td>
              <td>${receiptHtml}</td>
              <td>${statusBadge}</td>
              <td>₹${(s.amountReceived || 0).toLocaleString('en-IN')}</td>
              <td>
                <button class="btn btn-secondary btn-sm" title="Delete Sale Record" onclick="FarmerDashboard.deleteSale('${s._id}')">
                  <i class="fas fa-trash-alt text-danger"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="10" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 7. UNIFIED TRANSACTIONS LEDGER
  // ==========================================
  const loadTransactionsTable = async () => {
    const tbody = document.getElementById('transactions-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Compiling ledger timeline...</td></tr>';

    try {
      const type = document.getElementById('filter-tx-type')?.value || 'all';
      const search = document.getElementById('filter-tx-search')?.value || '';

      let queryParams = `?type=${type}&`;
      if (search) queryParams += `search=${encodeURIComponent(search)}&`;

      const res = await API.farmer.getTransactions(queryParams);
      const txs = res.transactions || [];

      // Update Top Ledger Metric Totals
      document.getElementById('tx-total-credits').textContent = `+₹${(res.totalCredits || 0).toLocaleString('en-IN')}`;
      document.getElementById('tx-total-debits').textContent = `-₹${(res.totalDebits || 0).toLocaleString('en-IN')}`;

      const netEl = document.getElementById('tx-net-cashflow');
      if (netEl) {
        const net = res.netCashFlow || 0;
        netEl.textContent = `${net >= 0 ? '+' : '-'}₹${Math.abs(net).toLocaleString('en-IN')}`;
        netEl.style.color = net >= 0 ? 'var(--primary-600)' : 'var(--danger)';
      }

      if (txs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:var(--slate-500);">No transactions found in ledger.</td></tr>';
        return;
      }

      tbody.innerHTML = txs
        .map((t) => {
          const dateStr = new Date(t.date).toLocaleDateString('en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          const typeBadge = t.isCredit
            ? '<span class="badge badge-success"><i class="fas fa-arrow-down"></i> Revenue</span>'
            : t.type === 'wage_payout'
            ? '<span class="badge badge-warning"><i class="fas fa-hand-holding-dollar"></i> Wage Payout</span>'
            : '<span class="badge badge-danger"><i class="fas fa-arrow-up"></i> Expense</span>';

          const amountFormatted = `${t.isCredit ? '+' : '-'}₹${t.amount.toLocaleString('en-IN')}`;
          const amountColor = t.isCredit ? 'var(--success)' : 'var(--danger)';

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>${typeBadge}</td>
              <td><strong>${t.category}</strong></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${t.title}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${t.description}</div>
              </td>
              <td><strong>${t.party}</strong></td>
              <td><span class="badge badge-secondary">${(t.status || 'completed').toUpperCase()}</span></td>
              <td style="text-align:right;"><strong style="color:${amountColor}; font-size:1.05rem;">${amountFormatted}</strong></td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 8. ONE-CLICK FARM REPORT & ANALYTICS
  // ==========================================
  const renderReportCharts = (reportData) => {
    if (typeof Chart === 'undefined') return;

    const m = reportData.metrics || {};
    const t = (k, f) => (typeof I18n !== 'undefined' ? I18n.t(k, f) : f);

    // 1. Financial Health Comparison (Sales vs Costs vs Profit)
    const finCanvas = document.getElementById('chart-report-financial');
    if (finCanvas) {
      if (reportFinancialChartInstance) reportFinancialChartInstance.destroy();

      reportFinancialChartInstance = new Chart(finCanvas, {
        type: 'bar',
        data: {
          labels: [
            t('reportCropSales', 'Crop Sales'),
            t('reportFarmExpenses', 'Farm Expenses'),
            t('reportWorkerWages', 'Worker Wages'),
            t('reportTotalExpenses', 'Total Cost'),
            t('reportNetProfitLoss', 'Net Profit/Loss'),
          ],
          datasets: [
            {
              label: t('thCostInr', 'Amount (INR)'),
              data: [
                m.totalSalesRevenue || 0,
                m.totalCropExpenses || 0,
                m.totalWagesIncurred || 0,
                m.totalCost || 0,
                m.netProfit || 0,
              ],
              backgroundColor: [
                'rgba(16, 185, 129, 0.85)',
                'rgba(239, 68, 68, 0.8)',
                'rgba(245, 158, 11, 0.8)',
                'rgba(100, 116, 139, 0.75)',
                (m.netProfit || 0) >= 0 ? 'rgba(5, 150, 105, 0.9)' : 'rgba(220, 38, 38, 0.9)',
              ],
              borderColor: [
                '#10b981',
                '#ef4444',
                '#f59e0b',
                '#64748b',
                (m.netProfit || 0) >= 0 ? '#059669' : '#dc2626',
              ],
              borderWidth: 1.5,
              borderRadius: 6,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => `Amount: ₹${ctx.parsed.y.toLocaleString('en-IN')}`,
              },
            },
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                callback: (val) => `₹${val.toLocaleString('en-IN')}`,
              },
              grid: { color: 'rgba(226, 232, 240, 0.6)' },
            },
            x: { grid: { display: false } },
          },
        },
      });
    }

    // 2. Crop-Wise Performance Breakdown (Revenue vs Costs)
    const cropCanvas = document.getElementById('chart-report-crops');
    if (cropCanvas) {
      if (reportCropChartInstance) reportCropChartInstance.destroy();

      const crops = (reportData.cropPerformance || []).slice(0, 6);
      const cropLabels = crops.length > 0 ? crops.map((c) => c.cropName) : ['General Farm'];
      const revData = crops.length > 0 ? crops.map((c) => c.salesRevenue) : [m.totalSalesRevenue || 0];
      const expData = crops.length > 0 ? crops.map((c) => c.cropExpenses) : [m.totalCropExpenses || 0];

      reportCropChartInstance = new Chart(cropCanvas, {
        type: 'bar',
        data: {
          labels: cropLabels,
          datasets: [
            {
              label: t('thSalesRevenue', 'Sales Revenue (₹)'),
              data: revData,
              backgroundColor: 'rgba(16, 185, 129, 0.85)',
              borderColor: '#10b981',
              borderRadius: 5,
            },
            {
              label: t('thAllocatedExpenses', 'Allocated Costs (₹)'),
              data: expData,
              backgroundColor: 'rgba(239, 68, 68, 0.75)',
              borderColor: '#ef4444',
              borderRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'top' },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}: ₹${ctx.parsed.y.toLocaleString('en-IN')}`,
              },
            },
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                callback: (val) => `₹${val.toLocaleString('en-IN')}`,
              },
              grid: { color: 'rgba(226, 232, 240, 0.6)' },
            },
            x: { grid: { display: false } },
          },
        },
      });
    }

    // 3. Operating Expense Distribution Donut Chart
    const expCanvas = document.getElementById('chart-report-expenses');
    if (expCanvas) {
      if (reportExpenseChartInstance) reportExpenseChartInstance.destroy();

      const expEntries = Object.entries(reportData.expenseSummary || {});
      if ((m.totalWagesIncurred || 0) > 0) {
        expEntries.push(['worker_wages', m.totalWagesIncurred]);
      }

      const labels = expEntries.map(([cat]) =>
        cat === 'worker_wages'
          ? t('chartWorkerWagesLabel', 'Worker Wages')
          : (window.I18n ? I18n.formatCategory(cat) : cat.toUpperCase())
      );
      const dataValues = expEntries.map(([, amt]) => amt);

      const bgColors = [
        '#10b981', '#f59e0b', '#3b82f6', '#8b5cf6', '#ec4899',
        '#14b8a6', '#f97316', '#64748b', '#06b6d4', '#e11d48'
      ];

      reportExpenseChartInstance = new Chart(expCanvas, {
        type: 'doughnut',
        data: {
          labels: labels.length > 0 ? labels : ['No Expense Records'],
          datasets: [
            {
              data: dataValues.length > 0 ? dataValues : [1],
              backgroundColor: labels.length > 0 ? bgColors.slice(0, labels.length) : ['#e2e8f0'],
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, padding: 8 } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.label}: ₹${ctx.parsed.toLocaleString('en-IN')}`,
              },
            },
          },
        },
      });
    }
  };

  const loadReports = async (overridePeriod = null, customStart = null, customEnd = null) => {
    const reportContainer = document.getElementById('report-metrics-container');
    if (!reportContainer) return;

    let period = overridePeriod;
    if (!period) {
      const activePill = document.querySelector('.btn-period-pill.active');
      period = activePill ? activePill.dataset.period : (document.getElementById('report-period-select')?.value || 'season');
    }

    let url = `/api/farmer/reports?period=${encodeURIComponent(period)}`;
    if (period === 'custom') {
      const start = customStart || document.getElementById('report-start-date')?.value;
      const end = customEnd || document.getElementById('report-end-date')?.value;
      if (start) url += `&startDate=${encodeURIComponent(start)}`;
      if (end) url += `&endDate=${encodeURIComponent(end)}`;
    }

    try {
      const res = await API.farmer.getReports(url.replace('/api/farmer/reports', ''));
      currentReportData = res;
      const m = res.metrics;

      // Populate Report Metric Cards
      const revEl = document.getElementById('report-revenue');
      if (revEl) revEl.textContent = `₹${(m.totalSalesRevenue || 0).toLocaleString('en-IN')}`;

      const expEl = document.getElementById('report-expenses');
      if (expEl) expEl.textContent = `₹${(m.totalCropExpenses || 0).toLocaleString('en-IN')}`;

      const wageEl = document.getElementById('report-wages');
      if (wageEl) wageEl.textContent = `₹${(m.totalWagesIncurred || 0).toLocaleString('en-IN')}`;

      const costEl = document.getElementById('report-total-cost');
      if (costEl) costEl.textContent = `₹${(m.totalCost || 0).toLocaleString('en-IN')}`;

      const wagesPaidEl = document.getElementById('report-wages-paid');
      if (wagesPaidEl) wagesPaidEl.textContent = `₹${(m.totalWagesPaid || 0).toLocaleString('en-IN')}`;

      const wagesPendingEl = document.getElementById('report-wages-pending');
      if (wagesPendingEl) wagesPendingEl.textContent = `₹${(m.totalWagesPending || 0).toLocaleString('en-IN')}`;

      const salesSubEl = document.getElementById('report-sales-sub');
      if (salesSubEl) {
        const qtySold = (res.cropPerformance || []).reduce((acc, c) => acc + (c.quantitySold || 0), 0);
        salesSubEl.textContent = `${m.salesCount || 0} ${window.I18n ? I18n.t('thTransactions', 'Sales Records') : 'Sales Records'}${qtySold > 0 ? ` • ${qtySold} quintals` : ''}`;
      }

      const expSubEl = document.getElementById('report-expenses-sub');
      if (expSubEl) {
        expSubEl.textContent = `${m.expenseCount || 0} ${window.I18n ? I18n.t('thRecords', 'Input Records') : 'Input Records'} • ${window.I18n ? I18n.t('kpiCropExpensesSub', 'Seeds, fertilizers, fuel, etc.') : 'Seeds, fertilizers, fuel, etc.'}`;
      }

      const netEl = document.getElementById('report-net-profit');
      const cardProfit = document.getElementById('report-card-profit');
      const badgeEl = document.getElementById('report-profit-badge');

      if (netEl) {
        const isNetProfitable = m.netProfit >= 0;
        netEl.textContent = `${isNetProfitable ? '+' : '-'}₹${Math.abs(m.netProfit || 0).toLocaleString('en-IN')}`;
        netEl.className = `stat-value ${isNetProfitable ? 'profit-positive' : 'profit-negative'}`;

        if (cardProfit) {
          cardProfit.style.borderLeftColor = isNetProfitable ? 'var(--primary-600)' : '#ef4444';
        }
        if (badgeEl) {
          badgeEl.className = `badge ${isNetProfitable ? 'badge-success' : 'badge-danger'}`;
          badgeEl.textContent = isNetProfitable
            ? (window.I18n ? I18n.t('reportNetProfit', 'PROFIT') : 'PROFIT')
            : (window.I18n ? I18n.t('reportNetLoss', 'LOSS') : 'LOSS');
        }
      }

      const marginEl = document.getElementById('report-margin');
      if (marginEl) marginEl.textContent = `${m.profitMargin || 0}%`;

      // Update Report Metadata Strip
      const farmMeta = document.getElementById('report-meta-farm');
      if (farmMeta) farmMeta.textContent = res.farmer?.farmName || (dashboardData?.farm?.farmName || 'My Farm');

      const farmerMeta = document.getElementById('report-meta-farmer');
      if (farmerMeta) farmerMeta.textContent = res.farmer?.name || (dashboardData?.farmer?.name || 'Farmer Admin');

      const rangeMeta = document.getElementById('report-meta-range');
      if (rangeMeta) {
        const s = new Date(res.dateRange?.start).toLocaleDateString('en-IN');
        const e = new Date(res.dateRange?.end).toLocaleDateString('en-IN');
        rangeMeta.textContent = `${res.periodLabel || period} (${s} to ${e})`;
      }

      const timeMeta = document.getElementById('report-meta-time');
      if (timeMeta) timeMeta.textContent = new Date().toLocaleString('en-IN');

      // Crop-wise Performance Table
      const cropTbody = document.getElementById('report-crops-tbody');
      if (cropTbody) {
        const cropsList = res.cropPerformance || [];
        if (cropsList.length === 0) {
          cropTbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:24px; color:var(--slate-500);">${window.I18n ? I18n.t('noRecords', 'No crop records or harvest sales in selected period.') : 'No crop records or harvest sales in selected period.'}</td></tr>`;
        } else {
          cropTbody.innerHTML = cropsList
            .map((c) => {
              const isProfit = c.netProfit >= 0;
              const statusClass = c.status === 'profitable' ? 'badge-success' : (c.status === 'loss' ? 'badge-danger' : 'badge-secondary');
              const statusLabel = window.I18n
                ? (c.status === 'profitable' ? I18n.t('statusProfitable', 'Profitable') : (c.status === 'loss' ? I18n.t('statusLoss', 'Loss') : I18n.t('statusBreakEven', 'Break Even')))
                : c.status.toUpperCase();

              return `
              <tr>
                <td>
                  <strong style="display:flex; align-items:center; gap:6px;">
                    <i class="fas fa-seedling text-success" style="font-size:0.8rem;"></i>
                    ${c.cropName}
                  </strong>
                </td>
                <td>${c.quantitySold > 0 ? `${c.quantitySold.toLocaleString('en-IN')} ${c.unit}` : '<span class="text-muted">-</span>'}</td>
                <td><strong style="color:var(--primary-700);">₹${(c.salesRevenue || 0).toLocaleString('en-IN')}</strong></td>
                <td>₹${(c.cropExpenses || 0).toLocaleString('en-IN')}</td>
                <td>
                  <strong style="color:${isProfit ? 'var(--primary-600)' : 'var(--danger)'};">
                    ${isProfit ? '+' : '-'}₹${Math.abs(c.netProfit || 0).toLocaleString('en-IN')}
                  </strong>
                </td>
                <td><strong>${c.profitMargin}%</strong></td>
                <td><span class="badge ${statusClass}">${statusLabel}</span></td>
              </tr>
            `;
            })
            .join('');
        }
      }

      // Expense Category Summary Table
      const expTbody = document.getElementById('report-expense-tbody');
      if (expTbody) {
        const expEntries = Object.entries(res.expenseSummary || {});
        if (m.totalWagesIncurred > 0) {
          expEntries.push(['worker_wages', m.totalWagesIncurred]);
        }

        if (expEntries.length === 0) {
          expTbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:24px; color:var(--slate-500);">${window.I18n ? I18n.t('noRecords', 'No expenses recorded in period.') : 'No expenses recorded in period.'}</td></tr>`;
        } else {
          expTbody.innerHTML = expEntries
            .map(([cat, amt]) => {
              const formattedCat = cat === 'worker_wages'
                ? (window.I18n ? I18n.t('chartWorkerWagesLabel', 'Worker Wages') : 'Worker Wages')
                : (window.I18n ? I18n.formatCategory(cat) : cat.toUpperCase());
              const pct = m.totalCost > 0 ? ((amt / m.totalCost) * 100).toFixed(1) : 0;
              return `
              <tr>
                <td><strong>${formattedCat}</strong></td>
                <td>₹${amt.toLocaleString('en-IN')}</td>
                <td><strong style="color:var(--slate-700);">${pct}%</strong></td>
              </tr>
            `;
            })
            .join('');
        }
      }

      // Render Charts
      renderReportCharts(res);

    } catch (err) {
      console.error('Error loading reports:', err);
      App.showToast('Failed to compile farm reports', 'error');
    }
  };

  const exportFarmReportExcel = async () => {
    try {
      const activePill = document.querySelector('.btn-period-pill.active');
      const period = activePill ? activePill.dataset.period : (document.getElementById('report-period-select')?.value || 'season');

      let url = `/api/farmer/reports?format=excel&period=${encodeURIComponent(period)}`;
      if (period === 'custom') {
        const s = document.getElementById('report-start-date')?.value;
        const e = document.getElementById('report-end-date')?.value;
        if (s) url += `&startDate=${encodeURIComponent(s)}`;
        if (e) url += `&endDate=${encodeURIComponent(e)}`;
      }

      const token = localStorage.getItem('farm_ledger_token');
      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) throw new Error('Failed to download report');

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `Farm_Report_${period}_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      App.showToast('Farm Report Excel exported successfully', 'success');
    } catch (err) {
      console.error('Export Excel error:', err);
      App.showToast('Failed to export Farm Report Excel', 'error');
    }
  };

  const exportFarmReportPDF = () => {
    App.showToast('Opening print dialog. Select "Save as PDF" to save report', 'info');
    setTimeout(() => {
      window.print();
    }, 250);
  };

  const exportLedgerCSV = async () => {
    try {
      const res = await API.farmer.getTransactions();
      const txs = res.transactions || [];

      if (txs.length === 0) {
        App.showToast('No transaction data to export', 'warning');
        return;
      }

      const headers = ['Date', 'Type', 'Category', 'Title', 'Party / Counterpart', 'Description', 'Amount (INR)', 'Status'];
      const rows = txs.map((t) => [
        new Date(t.date).toISOString().slice(0, 10),
        t.type,
        t.category,
        `"${t.title.replace(/"/g, '""')}"`,
        `"${t.party.replace(/"/g, '""')}"`,
        `"${t.description.replace(/"/g, '""')}"`,
        t.isCredit ? t.amount : -t.amount,
        t.status,
      ]);

      const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', `farm_ledger_transactions_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      App.showToast('Transaction Ledger CSV exported successfully', 'success');
    } catch (err) {
      App.showToast('Error exporting CSV', 'error');
    }
  };

  // ==========================================
  // MODAL HANDLERS & CRUD OPERATIONS
  // ==========================================
  const openWorkerModal = (worker = null) => {
    if (!worker) {
      // In the invitation system, adding a worker opens the Search & Invite flow
      openInviteWorkerModal();
      return;
    }

    const modal = document.getElementById('modal-worker');
    const form = document.getElementById('form-modal-worker');
    form.reset();

    const titleEl = document.getElementById('modal-worker-title');
    const workerIdInput = document.getElementById('modal-worker-id');

    titleEl.textContent = 'Edit Worker Details & Wage Terms';
    workerIdInput.value = worker._id;
    document.getElementById('modal-worker-name').value = worker.name;
    document.getElementById('modal-worker-email').value = worker.email;
    document.getElementById('modal-worker-email').readOnly = true;
    document.getElementById('modal-worker-phone').value = worker.phone || '';
    document.getElementById('modal-worker-rate').value = worker.dailyWageRate || 500;
    document.getElementById('modal-worker-spec').value = worker.specialization || 'General Labor';
    document.getElementById('modal-worker-status').value = worker.status || 'active';
    const passGroup = document.getElementById('modal-worker-pass-group');
    if (passGroup) passGroup.style.display = 'none';

    App.openModal('modal-worker');
  };

  const handleWorkerSubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('modal-worker-id').value;
    const name = document.getElementById('modal-worker-name').value.trim();
    const email = document.getElementById('modal-worker-email').value.trim();
    const phone = document.getElementById('modal-worker-phone').value.trim();
    const dailyWageRate = document.getElementById('modal-worker-rate').value;
    const specialization = document.getElementById('modal-worker-spec').value.trim();
    const status = document.getElementById('modal-worker-status').value;
    const password = document.getElementById('modal-worker-password')?.value;

    try {
      if (id) {
        // Update
        await API.farmer.updateWorker(id, { name, phone, dailyWageRate, specialization, status });
        App.showToast(`Updated worker: ${name}`, 'success');
      } else {
        // Create
        if (!password || password.length < 6) {
          App.showToast('Please provide a password of at least 6 characters for the worker', 'warning');
          return;
        }
        await API.farmer.createWorker({ name, email, password, phone, dailyWageRate, specialization, status });
        App.showToast(`Worker ${name} added successfully!`, 'success');
      }

      App.closeModal('modal-worker');
      await refreshWorkersCache();
      await loadWorkersGrid();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Worker operation failed', 'error');
    }
  };

  const editWorker = (workerId) => {
    const worker = workersList.find((w) => w._id === workerId) || archivedWorkersList.find((w) => w._id === workerId);
    if (worker) openWorkerModal(worker);
  };

  const deleteWorker = async (workerId, name) => {
    if (!confirm(`Are you sure you want to remove or deactivate worker "${name}"?`)) return;

    try {
      const res = await API.farmer.deleteWorker(workerId);
      App.showToast(res.message || 'Worker updated', 'info');
      await refreshWorkersCache();
      await loadWorkersGrid();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error removing worker', 'error');
    }
  };

  // Attendance Modal
  const openAttendanceModal = () => {
    const form = document.getElementById('form-modal-attendance');
    form.reset();
    document.getElementById('modal-att-date').value = new Date().toISOString().slice(0, 10);
    calculateModalWage();
    App.openModal('modal-attendance');
  };

  const openAttendanceForWorker = (workerId, rate) => {
    openAttendanceModal();
    const sel = document.getElementById('modal-att-worker');
    if (sel) sel.value = workerId;
    const rateEl = document.getElementById('modal-att-rate');
    if (rateEl) rateEl.value = rate;
    calculateModalWage();
  };

  const handleAttendanceSubmit = async (e) => {
    e.preventDefault();
    const workerId = document.getElementById('modal-att-worker').value;
    const date = document.getElementById('modal-att-date').value;
    const status = document.getElementById('modal-att-status').value;
    const hoursWorked = document.getElementById('modal-att-hours').value;
    const customWageRate = document.getElementById('modal-att-rate').value;
    const cropField = document.getElementById('modal-att-field').value;
    const activity = document.getElementById('modal-att-activity').value;
    const notes = document.getElementById('modal-att-notes').value;

    const workerSelect = document.getElementById('modal-att-worker');
    const workerName = workerSelect && workerSelect.options[workerSelect.selectedIndex] ? workerSelect.options[workerSelect.selectedIndex].text.split('(')[0].trim() : 'Worker';

    const attendancePayload = {
      workerId,
      date,
      status,
      hoursWorked,
      customWageRate,
      cropField,
      activity,
      notes,
    };

    // If offline, store directly in IndexedDB
    if (window.OfflineSync && !OfflineSync.isOnline()) {
      try {
        await OfflineSync.recordOfflineAttendance(attendancePayload, workerName);
        App.closeModal('modal-attendance');
        return;
      } catch (offlineErr) {
        App.showToast(offlineErr.message || 'Error recording offline attendance', 'error');
        return;
      }
    }

    try {
      const res = await API.farmer.markAttendance(attendancePayload);

      App.showToast(res.message || 'Attendance logged successfully', 'success');
      App.closeModal('modal-attendance');
      await loadAttendanceTable();
      await loadSummary();
    } catch (err) {
      if (err.isNetworkError && window.OfflineSync) {
        try {
          await OfflineSync.recordOfflineAttendance(attendancePayload, workerName);
          App.showToast('Network disconnected. Attendance saved safely offline!', 'warning');
          App.closeModal('modal-attendance');
          return;
        } catch (offlineErr) {
          console.error('Fallback offline storage error:', offlineErr);
        }
      }
      App.showToast(err.message || 'Error marking attendance', 'error');
    }
  };

  const deleteAttendance = async (id) => {
    if (!confirm('Are you sure you want to delete this attendance record?')) return;
    try {
      await API.farmer.deleteAttendance(id);
      App.showToast('Attendance record deleted', 'info');
      await loadAttendanceTable();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error deleting attendance', 'error');
    }
  };

  // Payment Modal
  const openPaymentModal = () => {
    const form = document.getElementById('form-modal-payment');
    form.reset();
    document.getElementById('modal-pay-date').value = new Date().toISOString().slice(0, 10);
    App.openModal('modal-payment');
  };

  const openPaymentForWorker = (workerId, name, pending) => {
    openPaymentModal();
    const sel = document.getElementById('modal-pay-worker');
    if (sel) sel.value = workerId;
    const amtEl = document.getElementById('modal-pay-amount');
    if (amtEl && pending > 0) amtEl.value = pending;
  };

  const handlePaymentSubmit = async (e) => {
    e.preventDefault();
    const workerId = document.getElementById('modal-pay-worker').value;
    const amount = document.getElementById('modal-pay-amount').value;
    const date = document.getElementById('modal-pay-date').value;
    const paymentMode = document.getElementById('modal-pay-mode').value;
    const referenceNumber = document.getElementById('modal-pay-ref').value;
    const notes = document.getElementById('modal-pay-notes').value;

    try {
      const res = await API.farmer.createPayment({
        workerId,
        amount,
        date,
        paymentMode,
        referenceNumber,
        notes,
      });

      App.showToast(res.message || 'Payment recorded successfully', 'success');
      App.closeModal('modal-payment');
      await loadPaymentsTable();
      await loadWorkersGrid();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error recording payment', 'error');
    }
  };

  const deletePayment = async (id) => {
    if (!confirm('Are you sure you want to delete this payment disbursement record?')) return;
    try {
      await API.farmer.deletePayment(id);
      App.showToast('Payment record removed', 'info');
      await loadPaymentsTable();
      await loadWorkersGrid();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error deleting payment', 'error');
    }
  };

  // Expense Modal
  const openExpenseModal = () => {
    const form = document.getElementById('form-modal-expense');
    form.reset();
    document.getElementById('modal-exp-date').value = new Date().toISOString().slice(0, 10);
    App.openModal('modal-expense');
  };

  const handleExpenseSubmit = async (e) => {
    e.preventDefault();
    const cropName = document.getElementById('modal-exp-crop').value;
    const category = document.getElementById('modal-exp-category').value;
    const amount = document.getElementById('modal-exp-amount').value;
    const date = document.getElementById('modal-exp-date').value;
    const vendor = document.getElementById('modal-exp-vendor').value;
    const description = document.getElementById('modal-exp-desc').value;
    const paymentMode = document.getElementById('modal-exp-mode').value;

    const expensePayload = {
      cropName,
      category,
      amount,
      date,
      vendor,
      description,
      paymentMode,
    };

    // If offline, store directly in IndexedDB
    if (window.OfflineSync && !OfflineSync.isOnline()) {
      try {
        await OfflineSync.recordOfflineExpense(expensePayload);
        App.closeModal('modal-expense');
        return;
      } catch (offlineErr) {
        App.showToast(offlineErr.message || 'Error recording offline expense', 'error');
        return;
      }
    }

    try {
      const res = await API.farmer.createExpense(expensePayload);

      App.showToast(res.message || 'Crop expense logged', 'success');
      App.closeModal('modal-expense');
      await loadExpensesTable();
      await loadSummary();
    } catch (err) {
      if (err.isNetworkError && window.OfflineSync) {
        try {
          await OfflineSync.recordOfflineExpense(expensePayload);
          App.showToast('Network disconnected. Expense saved safely offline!', 'warning');
          App.closeModal('modal-expense');
          return;
        } catch (offlineErr) {
          console.error('Fallback offline storage error:', offlineErr);
        }
      }
      App.showToast(err.message || 'Error recording expense', 'error');
    }
  };

  const deleteExpense = async (id) => {
    if (!confirm('Are you sure you want to delete this expense record?')) return;
    try {
      await API.farmer.deleteExpense(id);
      App.showToast('Expense record deleted', 'info');
      await loadExpensesTable();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error deleting expense', 'error');
    }
  };

  // Sale Modal (Manual Entry)
  const openSaleModal = () => {
    const form = document.getElementById('form-modal-sale');
    form.reset();
    document.getElementById('modal-sale-date').value = new Date().toISOString().slice(0, 10);
    const saleTotalDisplay = document.getElementById('modal-sale-total-calc');
    if (saleTotalDisplay) saleTotalDisplay.textContent = '₹0';
    App.openModal('modal-sale');
  };

  const handleSaleSubmit = async (e) => {
    e.preventDefault();
    const cropName = document.getElementById('modal-sale-crop').value;
    const variety = document.getElementById('modal-sale-variety').value;
    const saleDate = document.getElementById('modal-sale-date').value;
    const quantity = document.getElementById('modal-sale-qty').value;
    const unit = document.getElementById('modal-sale-unit').value;
    const unitPrice = document.getElementById('modal-sale-price').value;
    const buyerName = document.getElementById('modal-sale-buyer').value;
    const buyerContact = document.getElementById('modal-sale-contact').value;
    const paymentStatus = document.getElementById('modal-sale-status').value;
    const amountReceived = document.getElementById('modal-sale-received').value;
    const notes = document.getElementById('modal-sale-notes').value;

    const receiptFileInput = document.getElementById('modal-sale-receipt-input');
    let receiptUrl = '';
    let receiptOriginalName = '';
    let receiptMimeType = '';
    let receiptSize = 0;

    const salePayload = {
      cropName,
      variety,
      saleDate,
      quantity,
      unit,
      unitPrice,
      buyerName,
      buyerContact,
      paymentStatus,
      amountReceived,
      notes,
    };

    // If offline, save draft crop sale safely to IndexedDB
    if (window.OfflineSync && !OfflineSync.isOnline()) {
      if (receiptFileInput && receiptFileInput.files && receiptFileInput.files[0]) {
        App.showToast('Receipt upload requires internet. Sale will be saved as an offline draft.', 'info');
      }
      try {
        await OfflineSync.recordOfflineSale(salePayload);
        App.closeModal('modal-sale');
        return;
      } catch (offlineErr) {
        App.showToast(offlineErr.message || 'Error recording offline crop sale', 'error');
        return;
      }
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    try {
      // If receipt attached in manual entry, upload it first
      let receiptFileId = null;
      if (receiptFileInput && receiptFileInput.files && receiptFileInput.files[0]) {
        const file = receiptFileInput.files[0];
        const formData = new FormData();
        formData.append('receipt', file);
        const scanRes = await API.farmer.scanSaleReceipt(formData);
        if (scanRes.receipt) {
          receiptUrl = scanRes.receipt.url;
          receiptFileId = scanRes.receipt.fileId || scanRes.receipt.receiptFileId || null;
          receiptOriginalName = scanRes.receipt.originalName;
          receiptMimeType = scanRes.receipt.mimeType;
          receiptSize = scanRes.receipt.size;
        }
      }

      const res = await API.farmer.createSale({
        ...salePayload,
        receiptUrl,
        receiptFileId,
        receiptOriginalName,
        receiptMimeType,
        receiptSize,
        ocrExtracted: false,
      });

      App.showToast(res.message || 'Crop sale recorded successfully!', 'success');
      App.closeModal('modal-sale');
      await loadSalesTable();
      await loadSummary();
    } catch (err) {
      if (err.isNetworkError && window.OfflineSync) {
        try {
          await OfflineSync.recordOfflineSale(salePayload);
          App.showToast('Network disconnected. Draft crop sale saved safely offline!', 'warning');
          App.closeModal('modal-sale');
          return;
        } catch (offlineErr) {
          console.error('Fallback offline storage error:', offlineErr);
        }
      }
      App.showToast(err.message || 'Error recording crop sale', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fas fa-check"></i> Record Crop Sale';
      }
    }
  };

  const deleteSale = async (id) => {
    if (!confirm('Are you sure you want to delete this crop sale record?')) return;
    try {
      await API.farmer.deleteSale(id);
      App.showToast('Sale record deleted', 'info');
      await loadSalesTable();
      await loadSummary();
    } catch (err) {
      App.showToast(err.message || 'Error deleting sale', 'error');
    }
  };

  const escapeHtml = (str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // ==========================================
  // OCR SCAN RECEIPT WORKFLOW
  // ==========================================
  let selectedOcrFile = null;

  const resetOcrUploadState = () => {
    selectedOcrFile = null;
    const fileInput = document.getElementById('ocr-file-input');
    if (fileInput) fileInput.value = '';

    const dropzone = document.getElementById('ocr-dropzone');
    const badge = document.getElementById('ocr-selected-file-badge');
    const loadingState = document.getElementById('ocr-loading-state');
    const scanBtn = document.getElementById('btn-start-ocr-scan');

    if (dropzone) dropzone.style.display = 'block';
    if (badge) badge.style.display = 'none';
    if (loadingState) loadingState.style.display = 'none';
    if (scanBtn) {
      scanBtn.disabled = true;
      scanBtn.innerHTML = '<i class="fas fa-bolt"></i> Scan & Extract Data';
    }

    // Reset duplicate warnings and hidden inputs
    const dupWarning = document.getElementById('ocr-duplicate-warning');
    if (dupWarning) {
      dupWarning.style.display = 'none';
      dupWarning.style.background = '#fff1f2';
      dupWarning.style.borderColor = '#fda4af';
    }
    const btnDupCont = document.getElementById('btn-duplicate-continue');
    if (btnDupCont) btnDupCont.style.display = 'inline-block';

    const isDupInput = document.getElementById('ocr-is-duplicate');
    if (isDupInput) isDupInput.value = 'false';
    const confirmDupInput = document.getElementById('ocr-confirm-duplicate');
    if (confirmDupInput) confirmDupInput.value = 'false';
    const rHashInput = document.getElementById('ocr-receipt-hash');
    if (rHashInput) rHashInput.value = '';
    const rNumInput = document.getElementById('ocr-receipt-number');
    if (rNumInput) rNumInput.value = '';

    const stepUpload = document.getElementById('ocr-step-upload');
    const stepReview = document.getElementById('ocr-step-review');
    if (stepUpload) stepUpload.style.display = 'block';
    if (stepReview) stepReview.style.display = 'none';
  };

  const openScanReceiptModal = () => {
    resetOcrUploadState();
    App.openModal('modal-scan-receipt');
  };

  const handleOcrFileSelect = (file) => {
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      App.showToast('Receipt file size exceeds 15MB limit. Please upload a smaller image or PDF.', 'warning');
      return;
    }

    selectedOcrFile = file;

    const badge = document.getElementById('ocr-selected-file-badge');
    const filenameEl = document.getElementById('ocr-selected-filename');
    const filesizeEl = document.getElementById('ocr-selected-filesize');
    const iconEl = document.getElementById('ocr-file-type-icon');
    const scanBtn = document.getElementById('btn-start-ocr-scan');

    if (filenameEl) filenameEl.textContent = file.name;
    if (filesizeEl) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
      filesizeEl.textContent = `${sizeMb} MB`;
    }

    if (iconEl) {
      if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
        iconEl.className = 'fas fa-file-pdf fa-2x text-danger';
      } else {
        iconEl.className = 'fas fa-file-image fa-2x text-primary';
      }
    }

    if (badge) badge.style.display = 'flex';
    if (scanBtn) scanBtn.disabled = false;
  };

  const handleOcrScanStart = async () => {
    if (!selectedOcrFile) {
      App.showToast('Please select or drop a receipt image or PDF first.', 'warning');
      return;
    }

    const dropzone = document.getElementById('ocr-dropzone');
    const badge = document.getElementById('ocr-selected-file-badge');
    const loadingState = document.getElementById('ocr-loading-state');
    const scanBtn = document.getElementById('btn-start-ocr-scan');

    if (dropzone) dropzone.style.display = 'none';
    if (badge) badge.style.display = 'none';
    if (loadingState) loadingState.style.display = 'block';
    if (scanBtn) {
      scanBtn.disabled = true;
      scanBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing OCR...';
    }

    try {
      const formData = new FormData();
      formData.append('receipt', selectedOcrFile);

      const res = await API.farmer.scanSaleReceipt(formData);

      if (!res.success) {
        throw new Error(res.message || 'OCR extraction failed');
      }

      App.showToast('Receipt scanned successfully! Review extracted details.', 'success');

      const ext = res.extracted || {};
      const receipt = res.receipt || {};
      const val = ext.validation || {};
      const dup = res.duplicateDetection || {};
      const token = API.getToken();

      // Language detection pill
      const langBadge = document.getElementById('ocr-lang-badge');
      const langText = document.getElementById('ocr-lang-text');
      const detectedLang = ext.detectedLanguage || 'en';
      if (langText) {
        if (detectedLang === 'mr') {
          langText.textContent = (typeof App !== 'undefined' && App.i18n ? App.i18n('langMarathi') : null) || 'मराठी (Marathi)';
          if (langBadge) { langBadge.style.background = '#fef3c7'; langBadge.style.color = '#92400e'; }
        } else if (detectedLang === 'mixed') {
          langText.textContent = (typeof App !== 'undefined' && App.i18n ? App.i18n('langMixed') : null) || 'Mixed (मराठी + English)';
          if (langBadge) { langBadge.style.background = '#e0e7ff'; langBadge.style.color = '#3730a3'; }
        } else {
          langText.textContent = (typeof App !== 'undefined' && App.i18n ? App.i18n('langEnglish') : null) || 'English';
          if (langBadge) { langBadge.style.background = '#f1f5f9'; langBadge.style.color = '#334155'; }
        }
      }

      // Populate extracted values into editable fields
      const rNumInput = document.getElementById('ocr-receipt-number');
      if (rNumInput) rNumInput.value = ext.receiptNumber || '';

      document.getElementById('ocr-crop-name').value = ext.cropName || '';
      document.getElementById('ocr-variety').value = ext.variety || '';
      document.getElementById('ocr-qty').value = ext.quantity !== null && ext.quantity !== undefined ? ext.quantity : '';
      document.getElementById('ocr-unit').value = ext.unit || 'quintal';
      document.getElementById('ocr-unit-price').value = ext.unitPrice !== null && ext.unitPrice !== undefined ? ext.unitPrice : '';
      document.getElementById('ocr-buyer-name').value = ext.buyerName || '';
      document.getElementById('ocr-sale-date').value = ext.saleDate || '';
      document.getElementById('ocr-payment-status').value = ext.paymentStatus || 'received';
      document.getElementById('ocr-amount-received').value =
        ext.amountReceived !== undefined && ext.amountReceived !== null && ext.amountReceived !== ''
          ? ext.amountReceived
          : (ext.totalRevenue !== null && ext.totalRevenue !== undefined ? ext.totalRevenue : '');
      document.getElementById('ocr-notes').value = ext.notes || '';

      document.getElementById('ocr-receipt-url').value = receipt.url || '';
      const rFileIdInput = document.getElementById('ocr-receipt-file-id');
      if (rFileIdInput) rFileIdInput.value = receipt.fileId || receipt.receiptFileId || '';
      document.getElementById('ocr-receipt-orig-name').value = receipt.originalName || selectedOcrFile.name;
      document.getElementById('ocr-receipt-mime').value = receipt.mimeType || selectedOcrFile.type;
      document.getElementById('ocr-receipt-size').value = receipt.size || selectedOcrFile.size;
      document.getElementById('ocr-original-receipt-total').value =
        ext.totalRevenue !== null && ext.totalRevenue !== undefined ? ext.totalRevenue : '';

      const rHashInput = document.getElementById('ocr-receipt-hash');
      if (rHashInput) rHashInput.value = res.fileHash || receipt.fileHash || ext.receiptHash || '';

      // Duplicate Receipt Warning Handling
      const dupWarning = document.getElementById('ocr-duplicate-warning');
      const dupTypeBadge = document.getElementById('ocr-duplicate-type-badge');
      const dupText = document.getElementById('ocr-duplicate-warning-text');
      const dupDetails = document.getElementById('ocr-duplicate-existing-details');
      const isDupInput = document.getElementById('ocr-is-duplicate');
      const confirmDupInput = document.getElementById('ocr-confirm-duplicate');

      if (dup && dup.isDuplicate && dup.existingReceipt) {
        if (isDupInput) isDupInput.value = 'true';
        if (confirmDupInput) confirmDupInput.value = 'false';

        const ex = dup.existingReceipt;
        if (dupTypeBadge) {
          dupTypeBadge.textContent = dup.duplicateType === 'exact'
            ? ((typeof App !== 'undefined' && App.i18n ? App.i18n('exactDuplicateBadge') : null) || 'Exact File Duplicate')
            : ((typeof App !== 'undefined' && App.i18n ? App.i18n('similarDuplicateBadge') : null) || 'Similar Receipt Details');
          dupTypeBadge.className = dup.duplicateType === 'exact' ? 'badge badge-danger' : 'badge badge-warning';
        }

        if (dupText) {
          dupText.textContent = dup.message || 'Warning: A matching receipt already exists in your records.';
        }

        if (dupDetails) {
          const dateStr = ex.saleDate ? new Date(ex.saleDate).toLocaleDateString() : 'N/A';
          const amtStr = ex.totalRevenue ? `₹${Number(ex.totalRevenue).toLocaleString('en-IN')}` : 'N/A';
          dupDetails.innerHTML = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px;">
              <div><strong>Crop:</strong> ${escapeHtml(ex.cropName || 'N/A')}</div>
              <div><strong>Date:</strong> ${escapeHtml(dateStr)}</div>
              <div><strong>Total Amount:</strong> <span style="color:#047857; font-weight:700;">${escapeHtml(amtStr)}</span></div>
              <div><strong>Buyer:</strong> ${escapeHtml(ex.buyerName || 'N/A')}</div>
              ${ex.receiptNumber ? `<div><strong>Receipt #:</strong> ${escapeHtml(ex.receiptNumber)}</div>` : ''}
            </div>
          `;
        }

        if (dupWarning) {
          dupWarning.style.display = 'block';
          dupWarning.style.background = '#fff1f2';
          dupWarning.style.borderColor = '#fda4af';
        }

        const btnDupContinue = document.getElementById('btn-duplicate-continue');
        if (btnDupContinue) {
          btnDupContinue.style.display = 'inline-block';
          btnDupContinue.onclick = () => {
            if (confirmDupInput) confirmDupInput.value = 'true';
            if (dupWarning) {
              dupWarning.style.background = '#f0fdf4';
              dupWarning.style.borderColor = '#86efac';
            }
            if (dupText) {
              dupText.textContent = 'Decision: You chose to continue and save this receipt anyway without overwriting existing records.';
            }
            btnDupContinue.style.display = 'none';
            App.showToast('Duplicate acknowledged. You may now confirm and save.', 'info');
          };
        }
      } else {
        if (isDupInput) isDupInput.value = 'false';
        if (confirmDupInput) confirmDupInput.value = 'false';
        if (dupWarning) dupWarning.style.display = 'none';
      }

      // Badges for missing fields requiring manual entry (never guess policy)
      const needs = val.needsManualEntry || {};
      const badgeCrop = document.getElementById('ocr-badge-crop');
      const badgeQty = document.getElementById('ocr-badge-qty');
      const badgePrice = document.getElementById('ocr-badge-price');
      const badgeBuyer = document.getElementById('ocr-badge-buyer');
      const badgeDate = document.getElementById('ocr-badge-date');

      if (badgeCrop) badgeCrop.style.display = needs.cropName ? 'inline-block' : 'none';
      if (badgeQty) badgeQty.style.display = needs.quantity ? 'inline-block' : 'none';
      if (badgePrice) badgePrice.style.display = needs.unitPrice ? 'inline-block' : 'none';
      if (badgeBuyer) badgeBuyer.style.display = needs.buyerName ? 'inline-block' : 'none';
      if (badgeDate) badgeDate.style.display = needs.saleDate ? 'inline-block' : 'none';

      // Show Manual Entry notice if any required field is missing
      const manualNotice = document.getElementById('ocr-manual-entry-notice');
      const manualText = document.getElementById('ocr-manual-entry-text');
      if (val.hasMissingFields && val.missingFields && val.missingFields.length > 0) {
        if (manualNotice) manualNotice.style.display = 'block';
        if (manualText) {
          manualText.textContent = `The following fields were not clearly identified on the receipt and require manual verification: ${val.missingFields.join(', ')}. Please fill them in before saving.`;
        }
      } else {
        if (manualNotice) manualNotice.style.display = 'none';
      }

      // Show Quantity × Rate vs Total Amount Mismatch warning
      const warnBox = document.getElementById('ocr-validation-warning');
      const warnText = document.getElementById('ocr-validation-warning-text');
      if (val.hasCalculationMismatch && val.warningMessage) {
        if (warnBox) warnBox.style.display = 'block';
        if (warnText) warnText.textContent = val.warningMessage;
      } else {
        if (warnBox) warnBox.style.display = 'none';
      }

      updateOcrTotalCalc();

      // Configure authenticated preview for receipt
      const isPdf = (receipt.mimeType && receipt.mimeType.includes('pdf')) || selectedOcrFile.name.endsWith('.pdf');
      const imgPreview = document.getElementById('ocr-receipt-preview-img');
      const pdfPlaceholder = document.getElementById('ocr-receipt-pdf-placeholder');
      const pdfLabel = document.getElementById('ocr-pdf-name-label');
      const extLink = document.getElementById('ocr-preview-external-link');

      const sep = (receipt.url || '').includes('?') ? '&' : '?';
      const authPreviewUrl = token && receipt.url ? `${receipt.url}${sep}token=${encodeURIComponent(token)}` : receipt.url;

      if (isPdf) {
        if (imgPreview) imgPreview.style.display = 'none';
        if (pdfPlaceholder) pdfPlaceholder.style.display = 'block';
        if (pdfLabel) pdfLabel.textContent = receipt.originalName || selectedOcrFile.name;
      } else {
        if (pdfPlaceholder) pdfPlaceholder.style.display = 'none';
        if (imgPreview) {
          imgPreview.style.display = 'block';
          imgPreview.src = authPreviewUrl;
        }
      }

      if (extLink) extLink.href = authPreviewUrl;

      document.getElementById('ocr-step-upload').style.display = 'none';
      document.getElementById('ocr-step-review').style.display = 'block';

    } catch (err) {
      console.error('[OCR Scan Error]', err);
      App.showToast(err.message || 'Error processing receipt OCR', 'error');
      if (dropzone) dropzone.style.display = 'block';
      if (badge) badge.style.display = 'flex';
      if (loadingState) loadingState.style.display = 'none';
      if (scanBtn) {
        scanBtn.disabled = false;
        scanBtn.innerHTML = '<i class="fas fa-bolt"></i> Scan & Extract Data';
      }
    }
  };

  const updateOcrTotalCalc = () => {
    const q = parseFloat(document.getElementById('ocr-qty')?.value) || 0;
    const p = parseFloat(document.getElementById('ocr-unit-price')?.value) || 0;
    const total = Math.round(q * p * 100) / 100;

    const disp = document.getElementById('ocr-total-amount-display');
    if (disp) disp.textContent = `₹${total.toLocaleString('en-IN')}`;

    const origTotalStr = document.getElementById('ocr-original-receipt-total')?.value;
    const origTotal = parseFloat(origTotalStr);
    const hint = document.getElementById('ocr-receipt-total-hint');
    const warnBox = document.getElementById('ocr-validation-warning');
    const warnText = document.getElementById('ocr-validation-warning-text');

    if (!isNaN(origTotal) && origTotal > 0 && Math.abs(total - origTotal) > 2) {
      if (hint) {
        hint.textContent = `(Receipt shows: ₹${origTotal.toLocaleString('en-IN')})`;
        hint.style.display = 'inline-block';
      }
      if (warnBox && warnText && q > 0 && p > 0) {
        warnText.textContent = `Calculation discrepancy: Quantity (${q}) × Rate (₹${p}) = ₹${total.toLocaleString('en-IN')}, but receipt total amount is ₹${origTotal.toLocaleString('en-IN')} (diff: ₹${Math.abs(total - origTotal).toLocaleString('en-IN')}). Please verify deductions, fees, or rates before confirming.`;
        warnBox.style.display = 'block';
      }
    } else {
      if (hint) hint.style.display = 'none';
      if (warnBox && q > 0 && p > 0 && (!isNaN(origTotal) ? Math.abs(total - origTotal) <= 2 : true)) {
        warnBox.style.display = 'none';
      }
    }

    const status = document.getElementById('ocr-payment-status')?.value;
    const recInput = document.getElementById('ocr-amount-received');
    if (status === 'received' && recInput && !recInput.dataset.manualEdited) {
      recInput.value = total > 0 ? total : (!isNaN(origTotal) ? origTotal : '');
    }
  };

  const handleOcrSaleConfirm = async (e) => {
    e.preventDefault();
    const cropName = document.getElementById('ocr-crop-name').value.trim();
    const variety = document.getElementById('ocr-variety').value.trim();
    const quantity = document.getElementById('ocr-qty').value;
    const unit = document.getElementById('ocr-unit').value;
    const unitPrice = document.getElementById('ocr-unit-price').value;
    const buyerName = document.getElementById('ocr-buyer-name').value.trim();
    const saleDate = document.getElementById('ocr-sale-date').value;
    const paymentStatus = document.getElementById('ocr-payment-status').value;
    const amountReceived = document.getElementById('ocr-amount-received').value;
    const notes = document.getElementById('ocr-notes').value.trim();

    const receiptUrl = document.getElementById('ocr-receipt-url').value;
    const receiptFileId = document.getElementById('ocr-receipt-file-id')?.value || null;
    const receiptOriginalName = document.getElementById('ocr-receipt-orig-name').value;
    const receiptMimeType = document.getElementById('ocr-receipt-mime').value;
    const receiptSize = document.getElementById('ocr-receipt-size').value;

    const receiptHash = document.getElementById('ocr-receipt-hash')?.value || '';
    const receiptNumber = document.getElementById('ocr-receipt-number')?.value.trim() || '';
    const confirmDuplicate = document.getElementById('ocr-confirm-duplicate')?.value === 'true';

    const saveBtn = document.getElementById('btn-save-ocr-sale');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving Sale...';
    }

    const totalRevenue = Math.round(Number(quantity) * Number(unitPrice) * 100) / 100;

    try {
      const res = await API.farmer.createSale({
        cropName,
        variety,
        quantity,
        unit,
        unitPrice,
        totalRevenue,
        buyerName,
        saleDate,
        paymentStatus,
        amountReceived,
        notes,
        receiptUrl,
        receiptFileId,
        receiptOriginalName,
        receiptMimeType,
        receiptSize,
        receiptHash,
        receiptNumber,
        confirmDuplicate,
        ocrExtracted: true,
      });

      App.showToast(res.message || 'Crop sale saved and confirmed!', 'success');
      App.closeModal('modal-scan-receipt');
      await loadSalesTable();
      await loadSummary();
    } catch (err) {
      console.warn('[OCR Save Error]', err);

      // Handle duplicate conflict response (409)
      const dupWarning = document.getElementById('ocr-duplicate-warning');
      const dupText = document.getElementById('ocr-duplicate-warning-text');
      const dupDetails = document.getElementById('ocr-duplicate-existing-details');
      const confirmDupInput = document.getElementById('ocr-confirm-duplicate');
      const btnDupContinue = document.getElementById('btn-duplicate-continue');

      if (err.isDuplicate || err.conflict || (err.message && err.message.toLowerCase().includes('duplicate'))) {
        if (dupWarning) {
          dupWarning.style.display = 'block';
          dupWarning.style.background = '#fff1f2';
          dupWarning.style.borderColor = '#fda4af';
        }
        if (dupText) dupText.textContent = err.message || 'Duplicate receipt warning: An existing record matches this receipt.';

        if (err.existingReceipt && dupDetails) {
          const ex = err.existingReceipt;
          const dateStr = ex.saleDate ? new Date(ex.saleDate).toLocaleDateString() : 'N/A';
          const amtStr = ex.totalRevenue ? `₹${Number(ex.totalRevenue).toLocaleString('en-IN')}` : 'N/A';
          dupDetails.innerHTML = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px;">
              <div><strong>Crop:</strong> ${escapeHtml(ex.cropName || 'N/A')}</div>
              <div><strong>Date:</strong> ${escapeHtml(dateStr)}</div>
              <div><strong>Amount:</strong> <span style="color:#047857; font-weight:700;">${escapeHtml(amtStr)}</span></div>
              <div><strong>Buyer:</strong> ${escapeHtml(ex.buyerName || 'N/A')}</div>
              ${ex.receiptNumber ? `<div><strong>Receipt #:</strong> ${escapeHtml(ex.receiptNumber)}</div>` : ''}
            </div>
          `;
        }

        if (btnDupContinue) {
          btnDupContinue.style.display = 'inline-block';
          btnDupContinue.onclick = () => {
            if (confirmDupInput) confirmDupInput.value = 'true';
            if (dupWarning) {
              dupWarning.style.background = '#f0fdf4';
              dupWarning.style.borderColor = '#86efac';
            }
            if (dupText) dupText.textContent = 'Acknowledged: You chose to continue and save this receipt anyway.';
            btnDupContinue.style.display = 'none';
            App.showToast('Duplicate acknowledged. Click "Confirm & Save" to proceed.', 'info');
          };
        }

        // Scroll modal to top so duplicate warning is visible
        const modalBody = document.querySelector('#modal-scan-receipt .modal-card');
        if (modalBody) modalBody.scrollTop = 0;

        App.showToast(err.message || 'Duplicate receipt detected. Review warning above.', 'warning');
      } else {
        App.showToast(err.message || 'Error saving confirmed crop sale', 'error');
      }
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fas fa-check"></i> Confirm & Save Crop Sale';
      }
    }
  };

  // ==========================================
  // 7. CORRECTION REQUESTS MANAGEMENT
  // ==========================================
  let cachedCorrections = [];

  const loadCorrectionsTable = async () => {
    const tbody = document.getElementById('farmer-corrections-tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> Loading correction requests...</td></tr>';

    try {
      const status = document.getElementById('filter-farmer-corr-status')?.value || '';
      const type = document.getElementById('filter-farmer-corr-type')?.value || '';

      const queryParams = new URLSearchParams();
      if (status) queryParams.append('status', status);
      if (type) queryParams.append('requestType', type);

      const res = await API.farmer.getCorrections(queryParams.toString() ? `?${queryParams.toString()}` : '');
      cachedCorrections = res.corrections || [];

      // Update Tally Summary Cards
      const counts = res.counts || { total: 0, pending: 0, approved: 0, rejected: 0 };
      const elTotal = document.getElementById('farmer-corr-total');
      const elPending = document.getElementById('farmer-corr-pending');
      const elApproved = document.getElementById('farmer-corr-approved');
      const elRejected = document.getElementById('farmer-corr-rejected');
      const badgeNav = document.getElementById('nav-farmer-corrections-badge');

      if (elTotal) elTotal.textContent = counts.total || 0;
      if (elPending) elPending.textContent = counts.pending || 0;
      if (elApproved) elApproved.textContent = counts.approved || 0;
      if (elRejected) elRejected.textContent = counts.rejected || 0;
      if (badgeNav) {
        badgeNav.textContent = counts.pending || 0;
        badgeNav.style.display = counts.pending > 0 ? 'inline-block' : 'none';
      }

      if (cachedCorrections.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="9" style="text-align:center; padding:40px; color:var(--slate-500);">
              <i class="fas fa-clipboard-check fa-2x" style="margin-bottom:8px; display:block; color:var(--slate-400);"></i>
              No correction requests found matching current filter.
            </td>
          </tr>`;
        return;
      }

      tbody.innerHTML = cachedCorrections
        .map((c) => {
          const dateStr = new Date(c.targetDate).toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          });

          const workerName = c.worker ? c.worker.name : 'Unknown Worker';
          const typeBadge = c.requestType === 'attendance'
            ? '<span class="badge badge-primary"><i class="fas fa-calendar-check"></i> Attendance</span>'
            : '<span class="badge badge-warning"><i class="fas fa-coins"></i> Salary</span>';

          const statusBadge = c.status === 'approved'
            ? '<span class="badge badge-success"><i class="fas fa-check-circle"></i> Approved</span>'
            : c.status === 'rejected'
            ? '<span class="badge badge-danger"><i class="fas fa-times-circle"></i> Rejected</span>'
            : '<span class="badge badge-warning"><i class="fas fa-clock"></i> Pending Review</span>';

          let currText = '';
          let reqText = '';

          if (c.requestType === 'attendance') {
            currText = c.currentStatus ? `${c.currentStatus.toUpperCase()} (${c.currentHours || 0} hrs)` : 'Not Recorded';
            reqText = `<strong>${c.requestedStatus.toUpperCase()}</strong> (${c.requestedHours || 8} hrs)`;
          } else {
            currText = `₹${(c.currentAmount || 0).toLocaleString('en-IN')}`;
            reqText = `<strong style="color:var(--primary-700);">₹${(c.requestedAmount || 0).toLocaleString('en-IN')}</strong>`;
          }

          const actionHtml = c.status === 'pending'
            ? `<button class="btn btn-primary btn-xs" onclick="FarmerDashboard.openReviewModal('${c._id}')">
                <i class="fas fa-gavel"></i> Review
               </button>`
            : `<span style="font-size:0.75rem; color:var(--slate-500);"><i class="fas fa-check-double"></i> Resolved</span>`;

          return `
            <tr>
              <td><span style="font-weight:600;">${dateStr}</span></td>
              <td>
                <div style="font-weight:700; color:var(--slate-900);">${workerName}</div>
                <div style="font-size:0.75rem; color:var(--slate-500);">${c.worker?.specialization || 'Farm Hand'}</div>
              </td>
              <td>${typeBadge}</td>
              <td style="color:var(--slate-600);">${currText}</td>
              <td>${reqText}</td>
              <td style="max-width:240px; font-size:0.84rem;" title="${c.reason}">
                ${c.reason}
              </td>
              <td>${statusBadge}</td>
              <td style="font-size:0.82rem; color:var(--slate-600); max-width:180px;">
                ${c.farmerRemarks || '<em style="color:var(--slate-400);">None</em>'}
              </td>
              <td>${actionHtml}</td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:var(--danger); padding:20px;">Failed to load correction requests: ${err.message}</td></tr>`;
    }
  };

  const openReviewModal = (id) => {
    const item = cachedCorrections.find((c) => c._id === id);
    if (!item) return;

    document.getElementById('modal-review-id').value = item._id;
    document.getElementById('review-worker-name').textContent = item.worker?.name || 'Worker';
    document.getElementById('review-request-type').textContent = item.requestType === 'attendance' ? 'Attendance Correction' : 'Salary Discrepancy';
    document.getElementById('review-target-date').textContent = new Date(item.targetDate).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    if (item.requestType === 'attendance') {
      document.getElementById('review-current-val').textContent = `${(item.currentStatus || 'Absent').toUpperCase()} (${item.currentHours || 0} hrs)`;
      document.getElementById('review-requested-val').textContent = `${(item.requestedStatus || 'Present').toUpperCase()} (${item.requestedHours || 8} hrs)`;
    } else {
      document.getElementById('review-current-val').textContent = `₹${(item.currentAmount || 0).toLocaleString('en-IN')}`;
      document.getElementById('review-requested-val').textContent = `₹${(item.requestedAmount || 0).toLocaleString('en-IN')}`;
    }

    document.getElementById('review-reason').textContent = item.reason;
    document.getElementById('modal-review-remarks').value = '';

    App.openModal('modal-review-correction');
  };

  const handleReviewSubmit = async (decision) => {
    const id = document.getElementById('modal-review-id').value;
    const remarks = document.getElementById('modal-review-remarks').value;
    if (!id) return;

    try {
      const res = await API.farmer.reviewCorrection(id, {
        status: decision,
        farmerRemarks: remarks,
      });

      App.closeModal('modal-review-correction');
      App.showToast(res.message || `Correction request ${decision}!`, decision === 'approved' ? 'success' : 'info');
      await loadCorrectionsTable();
      await loadSummary();
      await refreshWorkersCache();
    } catch (err) {
      App.showToast(err.message || 'Error processing correction request', 'error');
    }
  };

  // Utility Debounce
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // ==========================================
  // MULTI-FARMER WORKER CONNECTION MANAGEMENT
  // ==========================================
  let activeConnTab = 'pending';
  let cachedConnections = null;

  const updateConnectionsBadge = async () => {
    try {
      const res = await API.farmer.getWorkerConnections();
      cachedConnections = res;
      const count = res.counts?.pending || 0;
      const badge = document.getElementById('badge-pending-connections');
      const tabCountPending = document.getElementById('conn-tab-count-pending');
      const tabCountApproved = document.getElementById('conn-tab-count-approved');
      const tabCountRevoked = document.getElementById('conn-tab-count-revoked');

      if (badge) badge.textContent = count;
      if (tabCountPending) tabCountPending.textContent = count;
      if (tabCountApproved) tabCountApproved.textContent = res.counts?.approved || 0;
      if (tabCountRevoked) tabCountRevoked.textContent = res.counts?.revoked || 0;
    } catch (err) {
      console.error('Error updating connections badge:', err);
    }
  };

  const openInviteWorkerModal = () => {
    const searchInput = document.getElementById('invite-worker-search-input');
    const emailHidden = document.getElementById('invite-worker-email');
    const workerIdHidden = document.getElementById('invite-selected-worker-id');
    const resultsList = document.getElementById('invite-search-results-list');
    const resultBox = document.getElementById('invite-search-result');
    const selectedBanner = document.getElementById('invite-selected-worker-banner');
    const termsSection = document.getElementById('invite-terms-section');
    const submitBtn = document.getElementById('btn-submit-invite-worker');
    const wageInput = document.getElementById('invite-wage-rate');
    const specInput = document.getElementById('invite-specialization');
    const notesInput = document.getElementById('invite-notes');

    if (searchInput) searchInput.value = '';
    if (emailHidden) emailHidden.value = '';
    if (workerIdHidden) workerIdHidden.value = '';
    if (wageInput) wageInput.value = '500';
    if (specInput) specInput.value = '';
    if (notesInput) notesInput.value = '';

    if (resultsList) {
      resultsList.style.display = 'none';
      resultsList.innerHTML = '';
    }
    if (resultBox) {
      resultBox.style.display = 'none';
      resultBox.innerHTML = '';
    }
    if (selectedBanner) selectedBanner.style.display = 'none';
    if (termsSection) termsSection.style.display = 'none';
    if (submitBtn) {
      submitBtn.style.display = 'none';
      submitBtn.disabled = true;
    }

    App.openModal('modal-farmer-invite-worker');
    setTimeout(() => {
      searchInput?.focus();
    }, 150);
  };

  const clearSelectedWorker = () => {
    const emailHidden = document.getElementById('invite-worker-email');
    const workerIdHidden = document.getElementById('invite-selected-worker-id');
    const selectedBanner = document.getElementById('invite-selected-worker-banner');
    const termsSection = document.getElementById('invite-terms-section');
    const submitBtn = document.getElementById('btn-submit-invite-worker');
    const resultsList = document.getElementById('invite-search-results-list');

    if (emailHidden) emailHidden.value = '';
    if (workerIdHidden) workerIdHidden.value = '';
    if (selectedBanner) selectedBanner.style.display = 'none';
    if (termsSection) termsSection.style.display = 'none';
    if (submitBtn) {
      submitBtn.style.display = 'none';
      submitBtn.disabled = true;
    }
    if (resultsList && resultsList.innerHTML) {
      resultsList.style.display = 'block';
    }
  };

  const selectWorkerForInvite = (worker) => {
    const emailHidden = document.getElementById('invite-worker-email');
    const workerIdHidden = document.getElementById('invite-selected-worker-id');
    const selectedBanner = document.getElementById('invite-selected-worker-banner');
    const selectedName = document.getElementById('invite-selected-name');
    const selectedEmail = document.getElementById('invite-selected-email');
    const termsSection = document.getElementById('invite-terms-section');
    const submitBtn = document.getElementById('btn-submit-invite-worker');
    const wageInput = document.getElementById('invite-wage-rate');
    const specInput = document.getElementById('invite-specialization');
    const resultsList = document.getElementById('invite-search-results-list');

    if (emailHidden) emailHidden.value = worker.email;
    if (workerIdHidden) workerIdHidden.value = worker._id;
    if (selectedName) selectedName.textContent = worker.name;
    if (selectedEmail) selectedEmail.textContent = `(${worker.email})`;

    if (wageInput && worker.dailyWageRate) {
      wageInput.value = worker.dailyWageRate;
    }
    if (specInput && worker.specialization) {
      specInput.value = worker.specialization;
    }

    if (selectedBanner) selectedBanner.style.display = 'block';
    if (termsSection) termsSection.style.display = 'block';
    if (submitBtn) {
      submitBtn.style.display = 'inline-flex';
      submitBtn.disabled = false;
    }
    if (resultsList) resultsList.style.display = 'none';

    wageInput?.focus();
  };

  const searchWorkers = async (overrideTerm) => {
    const searchInput = document.getElementById('invite-worker-search-input');
    const resultsList = document.getElementById('invite-search-results-list');
    const resultBox = document.getElementById('invite-search-result');
    const query = (overrideTerm !== undefined ? overrideTerm : (searchInput?.value || '')).trim();

    if (!query) {
      if (resultsList) {
        resultsList.style.display = 'none';
        resultsList.innerHTML = '';
      }
      if (resultBox) {
        resultBox.style.display = 'none';
        resultBox.innerHTML = '';
      }
      return;
    }

    if (resultsList) {
      resultsList.style.display = 'block';
      resultsList.innerHTML = `
        <div style="padding:16px; text-align:center; color:var(--slate-500); font-size:0.88rem;">
          <i class="fas fa-spinner fa-spin"></i> Searching registered workers...
        </div>
      `;
    }

    try {
      const res = await API.farmer.searchWorker(query);
      const workers = res.workers || (res.worker ? [res.worker] : []);

      if (!workers || workers.length === 0) {
        if (resultsList) {
          resultsList.innerHTML = `
            <div class="worker-search-preview-card not-found" style="background:#fef2f2; border:1.5px solid #fecaca; border-radius:8px; padding:14px 16px;">
              <div style="color:#b91c1c; font-weight:700; font-size:0.9rem;">
                <i class="fas fa-times-circle"></i> No Registered Worker Found
              </div>
              <p style="font-size:0.8rem; color:#7f1d1d; margin:4px 0 0 0; line-height:1.4;">
                No registered worker found matching "<strong>${escapeHtml(query)}</strong>". Workers must register their account first on Farm Ledger.
              </p>
            </div>
          `;
        }
        return;
      }

      // Render matching workers list
      let html = '<div style="display:flex; flex-direction:column; gap:8px;">';

      workers.forEach((w) => {
        const isApproved = w.connectionStatus === 'approved';
        const isPending = w.connectionStatus === 'pending';

        let badgeHtml = '';
        let actionBtnHtml = '';

        if (isApproved) {
          badgeHtml = '<span class="badge badge-success" style="font-size:0.72rem; padding:2px 8px;"><i class="fas fa-check-circle"></i> Already Connected</span>';
          actionBtnHtml = '<button type="button" class="btn btn-sm btn-secondary" disabled style="opacity:0.7; font-size:0.78rem; padding:5px 10px;" title="Worker is already connected to your farm"><i class="fas fa-check"></i> Connected</button>';
        } else if (isPending) {
          badgeHtml = '<span class="badge badge-warning" style="font-size:0.72rem; padding:2px 8px;"><i class="fas fa-clock"></i> Invitation Pending</span>';
          actionBtnHtml = '<button type="button" class="btn btn-sm btn-secondary" disabled style="opacity:0.7; font-size:0.78rem; padding:5px 10px;" title="Invitation already sent to this worker"><i class="fas fa-clock"></i> Pending</button>';
        } else {
          badgeHtml = '<span class="badge badge-info" style="font-size:0.72rem; padding:2px 8px; background:#e0f2fe; color:#0369a1; border:1px solid #bae6fd;"><i class="fas fa-user-check"></i> Available</span>';
          actionBtnHtml = `<button type="button" class="btn btn-sm btn-primary btn-invite-select" data-worker='${escapeHtml(JSON.stringify(w))}' style="font-size:0.78rem; padding:5px 14px;"><i class="fas fa-paper-plane"></i> Invite</button>`;
        }

        html += `
          <div class="worker-search-item" style="display:flex; align-items:center; justify-content:space-between; padding:12px 14px; background:#ffffff; border:1.5px solid ${isApproved ? '#bbf7d0' : isPending ? '#fef08a' : 'var(--slate-200)'}; border-radius:8px; gap:12px;">
            <div style="display:flex; align-items:center; gap:12px; min-width:0; flex:1;">
              <div style="width:38px; height:38px; border-radius:50%; background:linear-gradient(135deg, var(--sky-blue, #0284c7), #0369a1); color:white; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:0.95rem; flex-shrink:0;">
                ${escapeHtml((w.name || 'W').charAt(0).toUpperCase())}
              </div>
              <div style="min-width:0; flex:1;">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <strong style="color:var(--slate-900); font-size:0.92rem;">${escapeHtml(w.name)}</strong>
                  ${badgeHtml}
                </div>
                <div style="font-size:0.78rem; color:var(--slate-600); margin-top:2px;">
                  <i class="fas fa-envelope fa-xs"></i> ${escapeHtml(w.email)}
                  ${w.phone ? ` • <i class="fas fa-phone fa-xs"></i> ${escapeHtml(w.phone)}` : ''}
                  ${w.specialization ? ` • <span style="color:var(--primary-700); font-weight:500;"><i class="fas fa-briefcase fa-xs"></i> ${escapeHtml(w.specialization)}</span>` : ''}
                </div>
              </div>
            </div>
            <div style="flex-shrink:0;">
              ${actionBtnHtml}
            </div>
          </div>
        `;
      });

      html += '</div>';

      if (resultsList) {
        resultsList.innerHTML = html;
        resultsList.querySelectorAll('.btn-invite-select').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            const raw = e.currentTarget.getAttribute('data-worker');
            try {
              const workerObj = JSON.parse(raw);
              selectWorkerForInvite(workerObj);
            } catch (err) {
              console.error('Failed to parse worker object:', err);
            }
          });
        });
      }
    } catch (err) {
      if (resultsList) {
        resultsList.innerHTML = `
          <div class="worker-search-preview-card not-found" style="background:#fef2f2; border:1.5px solid #fecaca; border-radius:8px; padding:14px 16px;">
            <div style="color:#b91c1c; font-weight:700; font-size:0.9rem;">
              <i class="fas fa-times-circle"></i> No Registered Worker Found
            </div>
            <p style="font-size:0.8rem; color:#7f1d1d; margin:4px 0 0 0; line-height:1.4;">
              ${escapeHtml(err.message || `No worker account found matching "${query}".`)}
            </p>
          </div>
        `;
      }
    }
  };

  // Backward compatibility alias
  const searchWorkerByEmail = (email) => searchWorkers(email);

  const handleInviteWorkerSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const workerId = document.getElementById('invite-selected-worker-id')?.value.trim();
    const email = document.getElementById('invite-worker-email')?.value.trim();
    const dailyWageRate = parseFloat(document.getElementById('invite-wage-rate')?.value) || 500;
    const specialization = document.getElementById('invite-specialization')?.value.trim();
    const notes = document.getElementById('invite-notes')?.value.trim();
    const submitBtn = document.getElementById('btn-submit-invite-worker');

    if (!workerId && !email) {
      App.showToast('Please search and select a worker to invite first', 'warning');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending Invitation...';
    }

    try {
      const res = await API.farmer.inviteWorker({
        workerId: workerId || undefined,
        email: email || undefined,
        dailyWageRate,
        specialization,
        notes,
      });

      App.closeModal('modal-farmer-invite-worker');
      App.showToast(res.message || 'Farm invitation sent successfully!', 'success');
      await refreshWorkersCache();
      await loadWorkersGrid();
      await updateConnectionsBadge();
    } catch (err) {
      App.showToast(err.message || 'Error inviting worker', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fas fa-paper-plane"></i> Send Farm Invitation';
      }
    }
  };

  const openConnectionsModal = async () => {
    App.openModal('modal-farmer-connections');
    switchConnTab('pending');
  };

  const switchConnTab = async (tab) => {
    activeConnTab = tab;
    document.querySelectorAll('.conn-tab-btn').forEach((btn) => {
      const isCurrent = btn.dataset.connTab === tab;
      btn.classList.toggle('btn-primary', isCurrent);
      btn.classList.toggle('btn-secondary', !isCurrent);
    });

    await renderConnectionsList();
  };

  const renderConnectionsList = async () => {
    const container = document.getElementById('farmer-connections-list');
    if (!container) return;

    container.innerHTML = '<div style="padding:30px; text-align:center;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>';

    try {
      const res = await API.farmer.getWorkerConnections();
      cachedConnections = res;
      await updateConnectionsBadge();

      const list =
        activeConnTab === 'pending'
          ? res.pending || []
          : activeConnTab === 'approved'
          ? res.approved || []
          : res.revoked || [];

      if (list.length === 0) {
        container.innerHTML = `
          <div style="text-align:center; padding:36px 16px; color:var(--slate-500);">
            <i class="fas fa-users-slash fa-2x" style="opacity:0.4; margin-bottom:10px;"></i>
            <p>No ${activeConnTab} worker connections found.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = list
        .map((conn) => {
          const w = conn.worker;
          const statusBadge =
            conn.status === 'approved'
              ? '<span class="badge badge-success">Approved</span>'
              : conn.status === 'pending'
              ? '<span class="badge badge-warning">Pending Approval</span>'
              : conn.status === 'rejected'
              ? '<span class="badge badge-danger">Rejected</span>'
              : '<span class="badge badge-revoked">Access Revoked</span>';

          let actionButtons = '';
          if (conn.status === 'pending') {
            actionButtons = `
              <button class="btn btn-sm btn-success" onclick="FarmerDashboard.approveConnection('${conn._id}', '${w.name}')">
                <i class="fas fa-check"></i> Approve
              </button>
              <button class="btn btn-sm btn-danger" onclick="FarmerDashboard.rejectConnection('${conn._id}', '${w.name}')">
                <i class="fas fa-times"></i> Reject
              </button>
            `;
          } else if (conn.status === 'approved') {
            actionButtons = `
              <button class="btn btn-sm btn-outline-danger" title="Revoke Farm Access" onclick="FarmerDashboard.revokeWorkerAccess('${w._id}', '${w.name}')">
                <i class="fas fa-user-slash"></i> Revoke Access
              </button>
            `;
          } else {
            actionButtons = `
              <button class="btn btn-sm btn-outline-primary" title="Restore Connection" onclick="FarmerDashboard.reconnectWorkerAccess('${w._id}', '${w.name}')">
                <i class="fas fa-rotate-left"></i> Restore Access
              </button>
            `;
          }

          return `
            <div class="connection-item">
              <div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <strong style="color:var(--slate-900); font-size:0.95rem;">${w.name}</strong>
                  ${statusBadge}
                </div>
                <div style="font-size:0.8rem; color:var(--slate-500); margin-top:2px;">
                  <i class="fas fa-envelope fa-xs"></i> ${w.email} • <i class="fas fa-phone fa-xs"></i> ${w.phone || 'No phone'}
                </div>
                <div style="font-size:0.8rem; color:var(--primary-700); font-weight:600; margin-top:2px;">
                  Daily Wage: ₹${conn.dailyWageRate}/day ${conn.specialization ? `• ${conn.specialization}` : ''}
                </div>
                ${conn.notes ? `<div style="font-size:0.75rem; color:var(--slate-500); margin-top:3px; font-style:italic;">"${conn.notes}"</div>` : ''}
              </div>
              <div style="display:flex; gap:8px; align-items:center;">
                ${actionButtons}
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      container.innerHTML = `<div class="empty-state text-danger">Failed to load connections: ${err.message}</div>`;
    }
  };

  const approveConnection = async (connId, workerName) => {
    try {
      const res = await API.farmer.approveConnection(connId);
      App.showToast(res.message || `Connection with ${workerName} approved!`, 'success');
      await refreshWorkersCache();
      await loadWorkersGrid();
      await renderConnectionsList();
      await updateConnectionsBadge();
    } catch (err) {
      App.showToast(err.message || 'Error approving connection', 'error');
    }
  };

  const rejectConnection = async (connId, workerName) => {
    if (!confirm(`Reject connection request from "${workerName}"?`)) return;

    try {
      const res = await API.farmer.rejectConnection(connId);
      App.showToast(res.message || `Connection rejected`, 'info');
      await renderConnectionsList();
      await updateConnectionsBadge();
    } catch (err) {
      App.showToast(err.message || 'Error rejecting connection', 'error');
    }
  };

  const revokeWorkerAccess = async (workerId, workerName) => {
    if (!confirm(`Are you sure you want to revoke access for "${workerName}"?\n\nThey will no longer be able to view your farm records, attendance, or wages until you restore access. Their historical records remain safely preserved.`)) {
      return;
    }

    try {
      const res = await API.farmer.revokeWorker(workerId);
      App.showToast(res.message || `Access revoked for ${workerName}`, 'info');
      await refreshWorkersCache();
      await loadWorkersGrid();
      if (document.getElementById('modal-farmer-connections').style.display === 'flex') {
        await renderConnectionsList();
      }
      await updateConnectionsBadge();
    } catch (err) {
      App.showToast(err.message || 'Error revoking worker access', 'error');
    }
  };

  const reconnectWorkerAccess = async (workerId, workerName) => {
    try {
      const res = await API.farmer.reconnectWorker(workerId);
      App.showToast(res.message || `Access restored for ${workerName}`, 'success');
      await refreshWorkersCache();
      await loadWorkersGrid();
      if (document.getElementById('modal-farmer-connections').style.display === 'flex') {
        await renderConnectionsList();
      }
      await updateConnectionsBadge();
    } catch (err) {
      App.showToast(err.message || 'Error restoring worker access', 'error');
    }
  };

  // ==========================================
  // 12. CROP DOCTOR & PLANT PATHOLOGY (AI)
  // ==========================================
  let cropDoctorSelectedFile = null;

  const initCropDoctor = () => {
    const dropzone = document.getElementById('crop-doctor-dropzone');
    const fileInput = document.getElementById('crop-doctor-file-input');
    const btnChangeImg = document.getElementById('crop-doctor-btn-change-img');
    const btnClearImg = document.getElementById('crop-doctor-btn-clear-img');
    const formAnalysis = document.getElementById('form-crop-doctor-analysis');

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', (e) => {
        if (e.target.closest('#crop-doctor-btn-clear-img') || e.target.closest('#crop-doctor-btn-change-img')) return;
        fileInput.click();
      });

      fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          handleCropDoctorFile(e.target.files[0]);
        }
      });

      // Drag and drop handlers
      ['dragenter', 'dragover'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.style.borderColor = 'var(--primary-600)';
          dropzone.style.background = 'rgba(16, 185, 129, 0.08)';
        }, false);
      });

      ['dragleave', 'drop'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.style.borderColor = 'rgba(16, 185, 129, 0.4)';
          dropzone.style.background = 'rgba(16, 185, 129, 0.03)';
        }, false);
      });

      dropzone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        if (dt && dt.files && dt.files[0]) {
          handleCropDoctorFile(dt.files[0]);
        }
      });
    }

    if (btnChangeImg && fileInput) {
      btnChangeImg.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
      });
    }

    if (btnClearImg) {
      btnClearImg.addEventListener('click', (e) => {
        e.stopPropagation();
        resetCropDoctorUpload();
      });
    }

    if (formAnalysis) {
      formAnalysis.addEventListener('submit', handleCropDoctorSubmit);
    }
  };

  const handleCropDoctorFile = (file) => {
    if (!file.type.startsWith('image/')) {
      App.showToast('Please select a valid image file (JPG, PNG, WEBP)', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      App.showToast('Image size exceeds 5MB limit. Please upload a smaller photo.', 'warning');
      return;
    }
    cropDoctorSelectedFile = file;

    const reader = new FileReader();
    reader.onload = (e) => {
      const previewImg = document.getElementById('crop-doctor-preview-img');
      const previewContainer = document.getElementById('crop-doctor-preview-container');
      const uploadPrompt = document.getElementById('crop-doctor-upload-prompt');
      if (previewImg) previewImg.src = e.target.result;
      if (previewContainer) previewContainer.style.display = 'block';
      if (uploadPrompt) uploadPrompt.style.display = 'none';
    };
    reader.readAsDataURL(file);
  };

  const resetCropDoctorUpload = () => {
    cropDoctorSelectedFile = null;
    const fileInput = document.getElementById('crop-doctor-file-input');
    const previewImg = document.getElementById('crop-doctor-preview-img');
    const previewContainer = document.getElementById('crop-doctor-preview-container');
    const uploadPrompt = document.getElementById('crop-doctor-upload-prompt');
    if (fileInput) fileInput.value = '';
    if (previewImg) previewImg.src = '';
    if (previewContainer) previewContainer.style.display = 'none';
    if (uploadPrompt) uploadPrompt.style.display = 'block';
  };

  // Active Crop Doctor state for instantaneous language switching
  let currentActiveCropDiagnosis = null;
  let currentModalCropRecord = null;

  const getCropDoctorActiveLang = () => {
    return (window.I18n && typeof I18n.getLanguage === 'function' ? I18n.getLanguage() : (localStorage.getItem('farm_ledger_lang') || 'en'));
  };

  const parseDiagnosisList = (input) => {
    if (!input) return [];
    if (Array.isArray(input)) {
      return input.map(item => String(item).trim()).filter(Boolean);
    }
    const str = String(input).trim();
    if (!str) return [];
    const parts = str.split(/(?:\r?\n|\s+(?=\d+[\.\)])|•|;)/);
    return parts
      .map(p => p.replace(/^\s*\d+[\.\)]\s*/, '').replace(/^[-*•]\s*/, '').trim())
      .filter(p => p.length > 0 && !/^\d+[\.\)]?$/.test(p));
  };

  const getLocalizedDiagnosisContent = (data, targetLang) => {
    if (!data) return {};
    const lang = targetLang || getCropDoctorActiveLang();

    // Check if the record has pre-cached translation in translations[lang]
    if (data.translations && data.translations[lang] && typeof data.translations[lang] === 'object') {
      const trans = data.translations[lang];
      return {
        observations: trans.observations || data.observations || '',
        possibleIssues: trans.possibleIssues || data.possibleIssues || '',
        primaryIssue: trans.primaryIssue || data.primaryIssue || null,
        alternativeCauses: trans.alternativeCauses || data.alternativeCauses || [],
        recommendedSteps: trans.recommendedSteps || trans.recommendedNextSteps || data.recommendedSteps || data.recommendedNextSteps || [],
        preventiveMeasures: trans.preventiveMeasures || data.preventiveMeasures || [],
        disclaimer: trans.disclaimer || data.disclaimer || '',
        confidenceLevel: trans.confidenceLevel || data.confidenceLevel || (data.confidence ? `${data.confidence}%` : '85%')
      };
    }

    // Direct match if current record base language matches target language
    return {
      observations: data.observations || '',
      possibleIssues: data.possibleIssues || '',
      primaryIssue: data.primaryIssue || null,
      alternativeCauses: data.alternativeCauses || [],
      recommendedSteps: data.recommendedSteps || data.recommendedNextSteps || [],
      preventiveMeasures: data.preventiveMeasures || [],
      disclaimer: data.disclaimer || '',
      confidenceLevel: data.confidenceLevel || (data.confidence ? `${data.confidence}%` : '85%')
    };
  };

  const extractPrimaryIssue = (data, targetLang) => {
    const lang = targetLang || getCropDoctorActiveLang();
    if (!data) {
      return {
        main: lang === 'mr' ? 'रोगनिदान पूर्ण' : 'Condition Diagnosed',
        sub: '',
        english: 'Condition Diagnosed',
        marathi: ''
      };
    }

    const localized = getLocalizedDiagnosisContent(data, lang);
    let primaryEn = '';
    let primaryMr = '';

    if (localized.primaryIssue && typeof localized.primaryIssue === 'object') {
      primaryEn = localized.primaryIssue.english || localized.primaryIssue.englishName || localized.primaryIssue.name || '';
      primaryMr = localized.primaryIssue.marathi || localized.primaryIssue.name || '';
    } else if (localized.possibleIssues) {
      const str = String(localized.possibleIssues).trim();
      if (str.includes(' / ')) {
        const parts = str.split(' / ');
        primaryEn = parts[0].trim();
        primaryMr = parts.slice(1).join(' / ').trim();
      } else {
        if (lang === 'mr') {
          primaryMr = str;
        } else {
          primaryEn = str;
        }
      }
    } else if (localized.observations) {
      primaryEn = 'Observation Recorded';
      primaryMr = 'निरीक्षण नोंदवले';
    }

    if (lang === 'mr') {
      // In Marathi mode, prominent title should be Marathi
      const mainText = primaryMr || primaryEn || 'रोगनिदान पूर्ण';
      const subText = (primaryEn && primaryEn !== mainText && !mainText.includes(primaryEn))
        ? `(${primaryEn})`
        : '';
      return {
        main: mainText,
        sub: subText,
        english: primaryEn || mainText,
        marathi: primaryMr || mainText
      };
    } else {
      // In English mode, prominent title should be English
      const mainText = primaryEn || primaryMr || 'Condition Diagnosed';
      const subText = (primaryMr && primaryMr !== mainText) ? primaryMr : '';
      return {
        main: mainText,
        sub: subText,
        english: primaryEn || mainText,
        marathi: primaryMr || ''
      };
    }
  };

  const getDiagnosisStatusMeta = (data, targetLang) => {
    const lang = targetLang || getCropDoctorActiveLang();
    const isUnclear = Boolean(data && (data.isUnclearImage || data.status === 'unclear'));
    const isHealthy = !isUnclear && data && (
      (data.status && String(data.status).toLowerCase() === 'healthy') ||
      (data.possibleIssues && /healthy|निरोगी/i.test(String(data.possibleIssues)))
    );

    if (lang === 'mr') {
      if (isUnclear) {
        return { badgeClass: 'badge-warning', label: 'अस्पष्ट फोटो (UNCLEAR)', isUnclear, isHealthy };
      }
      if (isHealthy) {
        return { badgeClass: 'badge-success', label: 'निरोगी पीक (HEALTHY)', isUnclear, isHealthy };
      }
      if (data && data.severity === 'medium') {
        return { badgeClass: 'badge-warning', label: 'मध्यम संसर्ग (MODERATE)', isUnclear, isHealthy };
      }
      return { badgeClass: 'badge-danger', label: 'रोग आढळला (DIAGNOSED)', isUnclear, isHealthy };
    } else {
      if (isUnclear) {
        return { badgeClass: 'badge-warning', label: 'UNCLEAR IMAGE', isUnclear, isHealthy };
      }
      if (isHealthy) {
        return { badgeClass: 'badge-success', label: 'HEALTHY CROP', isUnclear, isHealthy };
      }
      if (data && data.severity === 'medium') {
        return { badgeClass: 'badge-warning', label: 'MODERATE SEVERITY', isUnclear, isHealthy };
      }
      return { badgeClass: 'badge-danger', label: 'DIAGNOSED', isUnclear, isHealthy };
    }
  };

  const handleCropDoctorSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();

    if (!cropDoctorSelectedFile) {
      App.showToast(
        window.I18n ? I18n.t('cropDoctorUploadPromptMsg', 'Please select or capture a crop leaf image first') : 'Please select or capture a crop leaf image first',
        'warning'
      );
      return;
    }

    const cropNameInput = document.getElementById('crop-doctor-crop-name');
    const cropStageInput = document.getElementById('crop-doctor-stage');
    const symptomsInput = document.getElementById('crop-doctor-symptoms');

    const cropName = cropNameInput ? cropNameInput.value.trim() : '';
    const growthStage = cropStageInput ? cropStageInput.value : 'Vegetative';
    const symptoms = symptomsInput ? symptomsInput.value.trim() : '';

    if (!cropName) {
      App.showToast('Please specify the crop name before analyzing', 'warning');
      if (cropNameInput) cropNameInput.focus();
      return;
    }

    const btnAnalyze = document.getElementById('crop-doctor-btn-analyze');
    const btnText = document.getElementById('crop-doctor-analyze-btn-text');
    const spinner = document.getElementById('crop-doctor-spinner');

    if (btnAnalyze) btnAnalyze.disabled = true;
    if (btnText) btnText.textContent = window.I18n ? I18n.t('cropDoctorAnalyzing', 'Analyzing crop health with Gemini...') : 'Analyzing crop health with Gemini...';
    if (spinner) spinner.style.display = 'inline-block';

    try {
      const currentLang = getCropDoctorActiveLang();
      const formData = new FormData();
      formData.append('image', cropDoctorSelectedFile);
      formData.append('cropName', cropName);
      formData.append('growthStage', growthStage);
      formData.append('language', currentLang);
      if (symptoms) formData.append('symptoms', symptoms);

      const res = await API.farmer.analyzeCropDoctor(formData);

      // Extract diagnosis data across all possible response property shapes
      const diagnosisData = (res && res.diagnosis) || (res && res.data && res.data.diagnosis) || (res && res.data && res.data.record) || (res && res.data) || (res && res.record);

      // Verify that Gemini actually returned non-empty, valid diagnostic output
      const hasValidOutput = res && res.success && diagnosisData && (
        Boolean(diagnosisData.observations && String(diagnosisData.observations).trim()) ||
        Boolean(diagnosisData.possibleIssues && String(diagnosisData.possibleIssues).trim()) ||
        Boolean(diagnosisData.primaryIssue) ||
        Boolean(diagnosisData.recommendedSteps && (
          Array.isArray(diagnosisData.recommendedSteps) ? diagnosisData.recommendedSteps.length > 0 : String(diagnosisData.recommendedSteps).trim()
        ))
      );

      if (hasValidOutput) {
        if (!API.isAuthenticated() || API.getUserRole() !== 'farmer') return;
        currentActiveCropDiagnosis = diagnosisData;
        if (diagnosisData.isUnclearImage) {
          App.showToast(
            currentLang === 'mr'
              ? 'अपलोड केलेला फोटो अस्पष्ट होता. प्राथमिक सल्ला दर्शवला आहे — कृपया स्पष्ट फोटो पुन्हा काढा.'
              : 'The uploaded photo was unclear. Displaying preliminary advisory — please retake a clear leaf photo.',
            'warning'
          );
        } else {
          App.showToast(res.message || (currentLang === 'mr' ? 'रोगनिदान यशस्वीरीत्या पूर्ण झाले' : 'Crop diagnosis completed successfully'), 'success');
        }

        renderCropDoctorActiveResult(diagnosisData);
        await loadCropDoctorHistory();
      } else {
        // Do NOT show success toast if diagnosis is empty, invalid, or failed
        const errMsg = (res && res.message) || (currentLang === 'mr'
          ? 'रोगनिदान परिणाम अस्पष्ट किंवा रिक्त आले आहेत. कृपया स्पष्ट पानाचा फोटो अपलोड करा.'
          : 'Diagnosis returned empty or inconclusive output from Gemini Vision AI. Please upload a clearer leaf photo.');
        App.showToast(errMsg, 'error');
      }
    } catch (err) {
      console.error('Crop Doctor analysis error:', err);
      App.showToast(err.message || 'Error communicating with Gemini Vision AI. Please check your network and API key.', 'error');
    } finally {
      if (btnAnalyze) btnAnalyze.disabled = false;
      if (btnText) btnText.textContent = window.I18n ? I18n.t('cropDoctorAnalyzeBtn', 'Analyze with Gemini Vision AI') : 'Analyze with Gemini Vision AI';
      if (spinner) spinner.style.display = 'none';
    }
  };

  const renderCropDoctorActiveResult = (diagnosis) => {
    if (!diagnosis) return;
    currentActiveCropDiagnosis = diagnosis;
    const currentLang = getCropDoctorActiveLang();
    const localized = getLocalizedDiagnosisContent(diagnosis, currentLang);

    const emptyResult = document.getElementById('crop-doctor-empty-result');
    const resultPanel = document.getElementById('crop-doctor-result-panel');
    if (emptyResult) emptyResult.style.display = 'none';
    if (resultPanel) resultPanel.style.display = 'block';

    const statusBadge = document.getElementById('crop-doctor-badge-status');
    const confPill = document.getElementById('crop-doctor-confidence-pill');
    const timestampEl = document.getElementById('crop-doctor-result-timestamp');
    const obsEl = document.getElementById('crop-doctor-text-observations');
    const primaryEn = document.getElementById('crop-doctor-text-primary-en');
    const primaryMr = document.getElementById('crop-doctor-text-primary-mr');
    const altWrapper = document.getElementById('crop-doctor-alt-wrapper');
    const altList = document.getElementById('crop-doctor-list-alternatives');
    const remediesList = document.getElementById('crop-doctor-list-remedies');
    const disclaimerEl = document.getElementById('crop-doctor-text-disclaimer');

    const meta = getDiagnosisStatusMeta(diagnosis, currentLang);
    if (statusBadge) {
      statusBadge.className = `badge ${meta.badgeClass}`;
      statusBadge.textContent = meta.label;
    }

    if (confPill) {
      const confVal = localized.confidenceLevel || diagnosis.confidenceLevel || (diagnosis.confidence ? `${diagnosis.confidence}%` : '85%');
      const confPrefix = currentLang === 'mr' ? 'विश्वासार्हता' : 'Confidence';
      confPill.textContent = String(confVal).includes(':') ? confVal : `${confPrefix}: ${confVal}`;
    }

    if (timestampEl) {
      timestampEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    if (obsEl) {
      obsEl.textContent = localized.observations || (currentLang === 'mr' ? 'पानांचे सविस्तर दृश्य निरीक्षण पूर्ण झाले.' : 'Detailed visual foliage examination completed.');
    }

    const { main, sub } = extractPrimaryIssue(diagnosis, currentLang);
    if (primaryEn) {
      const cropPrefix = diagnosis.cropName ? `[${diagnosis.cropName}] ` : '';
      primaryEn.textContent = cropPrefix + main;
    }

    if (primaryMr) {
      primaryMr.textContent = sub;
      primaryMr.style.display = sub ? 'block' : 'none';
    }

    const alternatives = parseDiagnosisList(localized.alternativeCauses);
    if (altList && altWrapper) {
      if (alternatives.length > 0) {
        altList.innerHTML = alternatives.map(alt => `<li>${escapeHtml(alt)}</li>`).join('');
        altWrapper.style.display = 'block';
      } else {
        altWrapper.style.display = 'none';
      }
    }

    const remedies = parseDiagnosisList(localized.recommendedSteps);
    if (remediesList) {
      if (remedies.length > 0) {
        remediesList.innerHTML = remedies.map(step => `<li>${escapeHtml(step)}</li>`).join('');
      } else {
        remediesList.innerHTML = currentLang === 'mr'
          ? '<li>झाडांचे नियमित निरीक्षण करा आणि योग्य प्रमाणात पाणी व्यवस्थापन ठेवा.</li><li>प्रयोगशाळा तपासणीसाठी जवळच्या कृषी विज्ञान केंद्राशी (KVK) संपर्क साधा.</li>'
          : '<li>Inspect plant regularly and maintain balanced irrigation.</li><li>Consult local Krishi Vigyan Kendra (KVK) for laboratory confirmation.</li>';
      }
    }

    if (disclaimerEl) {
      disclaimerEl.textContent = localized.disclaimer || (currentLang === 'mr'
        ? 'हा एआय रोगनिदान अहवाल केवळ प्राथमिक एकात्मिक कीड व्यवस्थापन (IPM) मार्गदर्शनासाठी आहे. रासायनिक फवारणीपूर्वी स्थानिक कृषी विज्ञान केंद्र (KVK) किंवा कृषी तज्ञांचा सल्ला घ्या.'
        : 'This AI diagnosis is preliminary guidance for Integrated Pest Management (IPM). Consult local Krishi Vigyan Kendra (KVK) or agricultural extension specialists before applying chemical treatments.');
    }

    if (window.I18n) I18n.applyTranslationsToDOM();
  };

  const loadCropDoctorHistory = async () => {
    const tbody = document.getElementById('crop-doctor-history-tbody');
    const countBadge = document.getElementById('crop-doctor-history-count');
    if (!tbody) return;

    try {
      const currentLang = getCropDoctorActiveLang();
      const res = await API.farmer.getCropDoctorHistory(currentLang);
      const records = (res && res.history) || (res && res.data) || [];

      if (countBadge) {
        countBadge.textContent = currentLang === 'mr'
          ? `${records.length} नोंदी`
          : `${records.length} ${records.length === 1 ? 'record' : 'records'}`;
      }

      if (!records || records.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" class="text-center" style="padding: 32px; color: var(--slate-400);" data-i18n="noRecordsFound">
              ${currentLang === 'mr' ? 'कोणत्याही रोगनिदान नोंदी सापडल्या नाहीत.' : 'No diagnosis records found yet.'}
            </td>
          </tr>
        `;
        if (window.I18n) I18n.applyTranslationsToDOM();
        return;
      }

      tbody.innerHTML = records.map(rec => {
        const dateStr = new Date(rec.createdAt).toLocaleDateString(currentLang === 'mr' ? 'mr-IN' : 'en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        });

        const { main, sub } = extractPrimaryIssue(rec, currentLang);
        const subText = sub ? `<div style="font-size: 0.75rem; color: var(--primary-700);">${sub}</div>` : '';
        const meta = getDiagnosisStatusMeta(rec, currentLang);

        const thumbSrc = rec.imageThumbnail || rec.imageUrl;
        const thumbHtml = thumbSrc
          ? `<img src="${thumbSrc}" alt="Leaf" style="width: 38px; height: 38px; object-fit: cover; border-radius: 6px; border: 1px solid var(--slate-200);">`
          : `<div style="width: 38px; height: 38px; border-radius: 6px; background: rgba(16, 185, 129, 0.1); color: var(--primary-600); display: flex; align-items: center; justify-content: center;"><i class="fas fa-leaf"></i></div>`;

        const confText = rec.confidenceLevel || (rec.confidence ? `${rec.confidence}%` : '85%');

        return `
          <tr data-record-id="${rec._id}">
            <td style="font-weight: 500; font-size: 0.82rem; white-space: nowrap;">${dateStr}</td>
            <td style="width: 50px;">${thumbHtml}</td>
            <td style="font-weight: 700; color: var(--slate-900); font-size: 0.86rem;">${rec.cropName || '-'}</td>
            <td style="font-size: 0.82rem; color: var(--slate-600);">${rec.growthStage || '-'}</td>
            <td style="font-size: 0.84rem;">
              <strong>${main}</strong>
              ${subText}
            </td>
            <td>
              <span class="badge badge-secondary" style="font-size: 0.74rem;">${confText}</span>
            </td>
            <td>
              <span class="badge ${meta.badgeClass}" style="font-size: 0.72rem;">${meta.label}</span>
            </td>
            <td style="white-space: nowrap;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="FarmerDashboard.viewCropDoctorDetail('${rec._id}')" title="View Full Report">
                <i class="fas fa-eye"></i>
              </button>
              <button type="button" class="btn btn-danger btn-sm" onclick="FarmerDashboard.deleteCropDoctorRecord('${rec._id}')" title="Delete Record" style="margin-left: 4px;">
                <i class="fas fa-trash"></i>
              </button>
            </td>
          </tr>
        `;
      }).join('');

      if (window.I18n) I18n.applyTranslationsToDOM();
    } catch (err) {
      console.error('Error loading crop doctor history:', err);
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="text-center text-danger" style="padding: 24px;">
            Error loading diagnosis history. Please refresh.
          </td>
        </tr>
      `;
    }
  };

  const renderCropDoctorModalDetail = (rec, currentLang) => {
    if (!rec) return;
    const lang = currentLang || getCropDoctorActiveLang();
    const localized = getLocalizedDiagnosisContent(rec, lang);

    const modal = document.getElementById('modal-crop-doctor-detail');
    if (!modal) return;

    const imgEl = document.getElementById('modal-cd-img');
    const badgeEl = document.getElementById('modal-cd-badge');
    const cropEl = document.getElementById('modal-cd-crop');
    const stageEl = document.getElementById('modal-cd-stage');
    const dateEl = document.getElementById('modal-cd-date');
    const confEl = document.getElementById('modal-cd-confidence');
    const sympEl = document.getElementById('modal-cd-symptoms');
    const obsEl = document.getElementById('modal-cd-observations');
    const priEn = document.getElementById('modal-cd-primary-en');
    const priMr = document.getElementById('modal-cd-primary-mr');
    const altGroup = document.getElementById('modal-cd-alt-group');
    const altList = document.getElementById('modal-cd-alternatives');
    const remList = document.getElementById('modal-cd-remedies');

    if (imgEl) imgEl.src = rec.imageUrl || rec.imageThumbnail || '';
    if (badgeEl) {
      const meta = getDiagnosisStatusMeta(rec, lang);
      badgeEl.className = `badge ${meta.badgeClass}`;
      badgeEl.textContent = meta.label;
    }
    if (cropEl) cropEl.textContent = rec.cropName || '-';
    if (stageEl) stageEl.textContent = rec.growthStage || '-';
    if (dateEl) dateEl.textContent = new Date(rec.createdAt).toLocaleString(lang === 'mr' ? 'mr-IN' : 'en-IN');
    if (confEl) confEl.textContent = localized.confidenceLevel || rec.confidenceLevel || (rec.confidence ? `${rec.confidence}%` : '85%');
    if (sympEl) sympEl.textContent = rec.symptoms || (lang === 'mr' ? 'काहीही नाही' : 'None reported');
    if (obsEl) obsEl.textContent = localized.observations || '-';

    const { main, sub } = extractPrimaryIssue(rec, lang);
    if (priEn) priEn.textContent = main || '-';
    if (priMr) {
      priMr.textContent = sub;
      priMr.style.display = sub ? 'block' : 'none';
    }

    const alternatives = parseDiagnosisList(localized.alternativeCauses);
    if (altGroup && altList) {
      if (alternatives.length > 0) {
        altList.innerHTML = alternatives.map(c => `<li>${escapeHtml(c)}</li>`).join('');
        altGroup.style.display = 'block';
      } else {
        altGroup.style.display = 'none';
      }
    }

    const remedies = parseDiagnosisList(localized.recommendedSteps);
    if (remList) {
      if (remedies.length > 0) {
        remList.innerHTML = remedies.map(s => `<li>${escapeHtml(s)}</li>`).join('');
      } else {
        remList.innerHTML = lang === 'mr'
          ? '<li>झाडांचे नियमित निरीक्षण करा आणि योग्य प्रमाणात पाणी व्यवस्थापन ठेवा.</li>'
          : '<li>Inspect plant regularly and maintain balanced irrigation.</li>';
      }
    }

    modal.style.display = 'flex';
    if (window.I18n) I18n.applyTranslationsToDOM();
  };

  const viewCropDoctorDetail = async (id) => {
    try {
      const currentLang = getCropDoctorActiveLang();
      const res = await API.farmer.getCropDoctorRecord(id, currentLang);
      const rec = (res && res.record) || (res && res.data);
      if (!rec) {
        App.showToast('Record not found or access denied', 'error');
        return;
      }

      currentModalCropRecord = rec;
      renderCropDoctorModalDetail(rec, currentLang);
    } catch (err) {
      console.error('Error fetching diagnosis detail:', err);
      App.showToast(err.message || 'Error opening diagnosis record', 'error');
    }
  };

  const closeCropDoctorDetailModal = () => {
    const modal = document.getElementById('modal-crop-doctor-detail');
    if (modal) modal.style.display = 'none';
  };

  const deleteCropDoctorRecord = async (id) => {
    if (!confirm('Are you sure you want to delete this diagnosis record? This cannot be undone.')) {
      return;
    }
    try {
      const res = await API.farmer.deleteCropDoctorRecord(id);
      App.showToast((res && res.message) || 'Record deleted successfully', 'success');
      await loadCropDoctorHistory();
    } catch (err) {
      console.error('Error deleting record:', err);
      App.showToast(err.message || 'Error deleting diagnosis record', 'error');
    }
  };

  const handleCropDoctorLanguageSwitch = async (newLang) => {
    const lang = newLang || getCropDoctorActiveLang();

    // 1. Re-render active result panel if present
    if (currentActiveCropDiagnosis) {
      if (currentActiveCropDiagnosis.translations && currentActiveCropDiagnosis.translations[lang]) {
        renderCropDoctorActiveResult(currentActiveCropDiagnosis);
      } else if (currentActiveCropDiagnosis._id) {
        try {
          const res = await API.farmer.getCropDoctorRecord(currentActiveCropDiagnosis._id, lang);
          const freshRec = (res && res.record) || (res && res.data);
          if (freshRec) {
            currentActiveCropDiagnosis = freshRec;
            renderCropDoctorActiveResult(freshRec);
          } else {
            renderCropDoctorActiveResult(currentActiveCropDiagnosis);
          }
        } catch (e) {
          console.warn('Could not fetch translated active diagnosis, using local fallback:', e);
          renderCropDoctorActiveResult(currentActiveCropDiagnosis);
        }
      } else {
        renderCropDoctorActiveResult(currentActiveCropDiagnosis);
      }
    }

    // 2. Re-render open detail modal if present
    const modal = document.getElementById('modal-crop-doctor-detail');
    if (modal && modal.style.display !== 'none' && currentModalCropRecord) {
      if (currentModalCropRecord.translations && currentModalCropRecord.translations[lang]) {
        renderCropDoctorModalDetail(currentModalCropRecord, lang);
      } else if (currentModalCropRecord._id) {
        try {
          const res = await API.farmer.getCropDoctorRecord(currentModalCropRecord._id, lang);
          const freshModalRec = (res && res.record) || (res && res.data);
          if (freshModalRec) {
            currentModalCropRecord = freshModalRec;
            renderCropDoctorModalDetail(freshModalRec, lang);
          } else {
            renderCropDoctorModalDetail(currentModalCropRecord, lang);
          }
        } catch (e) {
          console.warn('Could not fetch translated modal diagnosis, using local fallback:', e);
          renderCropDoctorModalDetail(currentModalCropRecord, lang);
        }
      } else {
        renderCropDoctorModalDetail(currentModalCropRecord, lang);
      }
    }

    // 3. Reload history table with new language
    try {
      await loadCropDoctorHistory();
    } catch (e) {
      console.warn('History reload on lang switch failed:', e);
    }
  };

  // =========================================================================
  // SMART WEATHER ALERT & CROP-BASED WEATHER ADVISORY MODULE
  // =========================================================================

  let currentWeatherData = null;
  let currentFarmLocations = [];
  let selectedLocationId = null;
  let weatherPreferences = null;
  let currentCropFilter = 'all';

  // Dual Location Weather Alert State
  let activeAlertLocationMode = 'both'; // 'farm' | 'current' | 'both'
  let activeSettingsTab = 'farm'; // 'farm' | 'current'
  let farmPreset = 'normal'; // 'normal' | 'sensitive' | 'custom'
  let currentPreset = 'normal'; // 'normal' | 'sensitive' | 'custom'
  let farmThresholds = {
    rainAlert: true,
    rainProbThreshold: 60,
    rainThresholdMm: 15,
    windAlert: true,
    windThresholdKmh: 35,
    tempHighAlert: true,
    tempHighThresholdC: 38,
    tempLowAlert: true,
    tempLowThresholdC: 12,
    severeWeatherAlert: true,
    hailAlert: true,
  };
  let currentThresholds = {
    rainAlert: true,
    rainProbThreshold: 60,
    rainThresholdMm: 15,
    windAlert: true,
    windThresholdKmh: 35,
    tempHighAlert: true,
    tempHighThresholdC: 38,
    tempLowAlert: true,
    tempLowThresholdC: 12,
    severeWeatherAlert: true,
    hailAlert: true,
  };
  let savedCurrentLocation = null;

  const PRESET_DEFINITIONS = {
    normal: {
      rainAlert: true,
      rainProbThreshold: 60,
      rainThresholdMm: 15,
      windAlert: true,
      windThresholdKmh: 35,
      tempHighAlert: true,
      tempHighThresholdC: 38,
      tempLowAlert: true,
      tempLowThresholdC: 12,
      severeWeatherAlert: true,
      hailAlert: true,
    },
    sensitive: {
      rainAlert: true,
      rainProbThreshold: 40,
      rainThresholdMm: 10,
      windAlert: true,
      windThresholdKmh: 25,
      tempHighAlert: true,
      tempHighThresholdC: 35,
      tempLowAlert: true,
      tempLowThresholdC: 15,
      severeWeatherAlert: true,
      hailAlert: true,
    },
  };

  const MAHARASHTRA_DISTRICTS_DATA = [
    {
      name: 'Chhatrapati Sambhajinagar',
      nameMr: 'छत्रपती संभाजीनगर',
      lat: 19.8762,
      lon: 75.3433,
      talukas: [
        { name: 'Vaijapur', nameMr: 'वैजापूर', lat: 19.9267, lon: 74.7275 },
        { name: 'Gangapur', nameMr: 'गंगापूर', lat: 19.6983, lon: 75.0086 },
        { name: 'Paithan', nameMr: 'पैठण', lat: 19.4795, lon: 75.3853 },
        { name: 'Sillod', nameMr: 'सिल्लोड', lat: 20.3061, lon: 75.6517 },
        { name: 'Kannad', nameMr: 'कन्नड', lat: 20.2642, lon: 75.1328 },
        { name: 'Khuldabad', nameMr: 'खुलताबाद', lat: 20.0075, lon: 75.1873 },
        { name: 'Phulambri', nameMr: 'फुलंब्री', lat: 20.0886, lon: 75.4228 },
        { name: 'Soegaon', nameMr: 'सोयगाव', lat: 20.5367, lon: 75.4667 },
      ],
    },
    {
      name: 'Nashik',
      nameMr: 'नाशिक',
      lat: 19.9975,
      lon: 73.7898,
      talukas: [
        { name: 'Nashik', nameMr: 'नाशिक', lat: 19.9975, lon: 73.7898 },
        { name: 'Niphad', nameMr: 'निफाड', lat: 20.0753, lon: 74.1086 },
        { name: 'Sinnar', nameMr: 'सिन्नर', lat: 19.8458, lon: 74.0028 },
        { name: 'Dindori', nameMr: 'दिंडोरी', lat: 20.2036, lon: 73.8322 },
        { name: 'Malegaon', nameMr: 'मालेगाव', lat: 20.5539, lon: 74.5264 },
        { name: 'Yeola', nameMr: 'येवला', lat: 20.0381, lon: 74.4842 },
        { name: 'Baglan (Satana)', nameMr: 'बागलाण (सटाणा)', lat: 20.5914, lon: 74.2028 },
        { name: 'Chandwad', nameMr: 'चांदवड', lat: 20.3275, lon: 74.2408 },
        { name: 'Kalwan', nameMr: 'कळवण', lat: 20.4908, lon: 73.9986 },
        { name: 'Deola', nameMr: 'देवळा', lat: 20.5053, lon: 74.1953 },
        { name: 'Igatpuri', nameMr: 'इगतपुरी', lat: 19.6967, lon: 73.5583 },
        { name: 'Trimbakeshwar', nameMr: 'त्र्यंबकेश्वर', lat: 19.9328, lon: 73.5297 },
      ],
    },
    {
      name: 'Pune',
      nameMr: 'पुणे',
      lat: 18.5204,
      lon: 73.8567,
      talukas: [
        { name: 'Baramati', nameMr: 'बारामती', lat: 18.1517, lon: 74.5777 },
        { name: 'Haveli', nameMr: 'हवेली', lat: 18.5204, lon: 73.8567 },
        { name: 'Shirur', nameMr: 'शिरूर', lat: 18.8258, lon: 74.3789 },
        { name: 'Daund', nameMr: 'दौंड', lat: 18.4656, lon: 74.5828 },
        { name: 'Indapur', nameMr: 'इंदापूर', lat: 18.1158, lon: 75.0294 },
        { name: 'Junnar', nameMr: 'जुन्नर', lat: 19.2081, lon: 73.8767 },
        { name: 'Khed (Chakan)', nameMr: 'खेड (चाकण)', lat: 18.8503, lon: 73.8964 },
        { name: 'Ambegaon', nameMr: 'आंबेगाव', lat: 19.0433, lon: 73.9167 },
        { name: 'Maval', nameMr: 'मावळ', lat: 18.7564, lon: 73.6739 },
        { name: 'Purandar (Saswad)', nameMr: 'पुरंदर (सासवड)', lat: 18.3444, lon: 74.0308 },
      ],
    },
    {
      name: 'Ahmednagar',
      nameMr: 'अहिल्यानगर (अहमदनगर)',
      lat: 19.0952,
      lon: 74.7496,
      talukas: [
        { name: 'Sangamner', nameMr: 'संगमनेर', lat: 19.5767, lon: 74.2094 },
        { name: 'Rahata (Shirdi)', nameMr: 'राहाता (शिर्डी)', lat: 19.6731, lon: 74.4981 },
        { name: 'Kopargaon', nameMr: 'कोपरगाव', lat: 19.8914, lon: 74.4789 },
        { name: 'Shrirampur', nameMr: 'श्रीरामपूर', lat: 19.6192, lon: 74.6592 },
        { name: 'Nevasa', nameMr: 'नेवासा', lat: 19.5519, lon: 74.9214 },
        { name: 'Shevgaon', nameMr: 'शेवगाव', lat: 19.3456, lon: 75.3089 },
        { name: 'Parner', nameMr: 'पारनेर', lat: 19.0028, lon: 74.4419 },
      ],
    },
    {
      name: 'Solapur',
      nameMr: 'सोलापूर',
      lat: 17.6599,
      lon: 75.9064,
      talukas: [
        { name: 'Pandharpur', nameMr: 'पंढरपूर', lat: 17.6778, lon: 75.3283 },
        { name: 'Barshi', nameMr: 'बार्शी', lat: 18.2325, lon: 75.6942 },
        { name: 'Karmala', nameMr: 'करमाळा', lat: 18.4117, lon: 75.1972 },
        { name: 'Malshiras', nameMr: 'माळशिरस', lat: 17.8483, lon: 74.9656 },
        { name: 'Madha', nameMr: 'माढा', lat: 18.0319, lon: 75.5217 },
      ],
    },
    {
      name: 'Satara',
      nameMr: 'सातारा',
      lat: 17.6805,
      lon: 73.9933,
      talukas: [
        { name: 'Karad', nameMr: 'कराड', lat: 17.2889, lon: 74.1844 },
        { name: 'Phaltan', nameMr: 'फलटण', lat: 17.9897, lon: 74.4336 },
        { name: 'Wai', nameMr: 'वाई', lat: 17.9497, lon: 73.8925 },
      ],
    },
    {
      name: 'Kolhapur',
      nameMr: 'कोल्हापूर',
      lat: 16.705,
      lon: 74.2433,
      talukas: [
        { name: 'Karveer', nameMr: 'करवीर', lat: 16.705, lon: 74.2433 },
        { name: 'Hatkanangle', nameMr: 'हातकणंगले', lat: 16.7467, lon: 74.4442 },
        { name: 'Shirol', nameMr: 'शिरोळ', lat: 16.7214, lon: 74.6014 },
      ],
    },
    {
      name: 'Sangli',
      nameMr: 'सांगली',
      lat: 16.8524,
      lon: 74.5815,
      talukas: [
        { name: 'Miraj', nameMr: 'मिरज', lat: 16.8286, lon: 74.6467 },
        { name: 'Tasgaon', nameMr: 'तासगाव', lat: 17.0347, lon: 74.6028 },
      ],
    },
    {
      name: 'Jalgaon',
      nameMr: 'जळगाव',
      lat: 21.0077,
      lon: 75.5626,
      talukas: [
        { name: 'Jalgaon', nameMr: 'जळगाव', lat: 21.0077, lon: 75.5626 },
        { name: 'Bhusawal', nameMr: 'भुसावळ', lat: 21.0475, lon: 75.7958 },
      ],
    },
    {
      name: 'Jalna',
      nameMr: 'जालना',
      lat: 19.8347,
      lon: 75.8816,
      talukas: [
        { name: 'Jalna', nameMr: 'जालना', lat: 19.8347, lon: 75.8816 },
        { name: 'Ambad', nameMr: 'अंबड', lat: 19.6139, lon: 75.7981 },
      ],
    },
    {
      name: 'Nagpur',
      nameMr: 'नागपूर',
      lat: 21.1458,
      lon: 79.0882,
      talukas: [
        { name: 'Nagpur Rural', nameMr: 'नागपूर ग्रामीण', lat: 21.1458, lon: 79.0882 },
        { name: 'Katol', nameMr: 'काटोल', lat: 21.2647, lon: 78.5878 },
      ],
    },
    {
      name: 'Amravati',
      nameMr: 'अमरावती',
      lat: 20.9374,
      lon: 77.7796,
      talukas: [
        { name: 'Amravati', nameMr: 'अमरावती', lat: 20.9374, lon: 77.7796 },
        { name: 'Achalpur', nameMr: 'अचलपूर', lat: 21.2575, lon: 77.5097 },
      ],
    },
    {
      name: 'Karnal (Haryana)',
      nameMr: 'कर्नाल (हरियाणा)',
      lat: 29.6919,
      lon: 76.9845,
      talukas: [
        { name: 'Karnal', nameMr: 'कर्नाल', lat: 29.6919, lon: 76.9845 },
        { name: 'Gharaunda', nameMr: 'घरौंडा', lat: 29.5392, lon: 76.9722 },
      ],
    },
  ];

  const initWeatherModule = () => {
    // 1. Setup search autocomplete
    setupLocationSearchAutocomplete();

    // 2. Populate district dropdown in modal
    populateDistrictSelect('Maharashtra');

    // 3. Listen for language changes to re-render localized UI
    window.addEventListener('languageChanged', () => {
      if (!API.isAuthenticated() || API.getUserRole() !== 'farmer') return;
      if (currentWeatherData) {
        renderWeatherDashboard(currentWeatherData);
      }
    });

    // 4. Close search dropdown on click outside
    document.addEventListener('click', (e) => {
      const searchWrap = document.getElementById('loc-search-input');
      const resultsDropdown = document.getElementById('loc-search-results');
      if (resultsDropdown && searchWrap && !searchWrap.contains(e.target) && !resultsDropdown.contains(e.target)) {
        resultsDropdown.style.display = 'none';
      }
    });

    // 5. Connect topbar notification bell to Weather & Notification center
    const bellBtn = document.getElementById('farmer-bell-btn') || document.querySelector('.btn-topbar-bell');
    if (bellBtn && !bellBtn.dataset.weatherBound) {
      bellBtn.dataset.weatherBound = 'true';
      bellBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openNotificationCenter();
      });
    }

    // 6. Register Web Push Service Worker if supported
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        console.log('[Push SW] Registered with scope:', reg.scope);
      }).catch((err) => {
        console.warn('[Push SW] Registration failed:', err);
      });
    }
  };

  /**
   * Load Weather and Forecast from Backend API
   */
  const loadWeather = async (forceRefresh = false) => {
    const refreshIcon = document.getElementById('weather-refresh-icon');
    if (refreshIcon) refreshIcon.classList.add('spin-anim');

    try {
      let query = `?forceRefresh=${forceRefresh ? 'true' : 'false'}`;
      if (selectedLocationId) {
        query += `&farmLocationId=${encodeURIComponent(selectedLocationId)}`;
      }

      const res = await API.farmer.getWeather(query);
      if (!res.success) {
        throw new Error(res.message || 'Failed to fetch weather data');
      }

      currentWeatherData = res;
      weatherPreferences = res.preferences;

      // Update sidebar alert badge
      updateWeatherSidebarBadge(res.unreadCount || res.alerts?.length || 0);

      // Render all dashboard sections
      renderWeatherDashboard(res);

      if (forceRefresh && window.App) {
        App.showToast(window.I18n ? I18n.t('weatherRefreshedSuccess', 'Live weather forecast refreshed') : 'Live weather forecast refreshed', 'success');
      }
    } catch (err) {
      console.error('[Weather Module] Load error:', err);
      const locNameEl = document.getElementById('weather-location-name');
      if (locNameEl && locNameEl.textContent === 'Loading location...') {
        const isMr = window.I18n && I18n.getLanguage() === 'mr';
        locNameEl.textContent = isMr ? 'हवामान माहिती लोड होऊ शकली नाही' : 'Location unavailable';
      }
      const staleBanner = document.getElementById('weather-stale-banner');
      if (staleBanner) {
        staleBanner.style.display = 'flex';
        const txt = document.getElementById('weather-stale-banner-text');
        if (txt) txt.textContent = err.message || 'Weather service temporarily unreachable. Showing cached forecast.';
      }
      if (window.App) {
        App.showToast(err.message || 'Could not update weather data', 'warning');
      }
    } finally {
      if (refreshIcon) {
        setTimeout(() => refreshIcon.classList.remove('spin-anim'), 600);
      }
    }
  };

  /**
   * Master render method for the Weather Dashboard
   */
  const renderWeatherDashboard = (data) => {
    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    const loc = data.farmLocation;
    const w = data.weather;
    const current = w.current;
    const daily = w.daily || [];
    const alerts = data.alerts || [];
    const advisories = data.cropAdvisories || [];

    // 1. Top Bar Information
    const locNameEl = document.getElementById('weather-location-name');
    if (locNameEl) {
      const parts = [loc.village, loc.taluka, loc.district, loc.state].filter(Boolean);
      locNameEl.textContent = `${loc.farmName ? loc.farmName + ' — ' : ''}${parts.join(', ')}`;
    }

    const coordsEl = document.getElementById('weather-coords-text');
    if (coordsEl && loc.latitude != null && loc.longitude != null) {
      coordsEl.textContent = `Lat: ${Number(loc.latitude).toFixed(4)}, Lon: ${Number(loc.longitude).toFixed(4)}`;
    }

    const updatedEl = document.getElementById('weather-last-updated-text');
    if (updatedEl && w.lastUpdated) {
      const d = new Date(w.lastUpdated);
      updatedEl.textContent = d.toLocaleTimeString(isMr ? 'mr-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' }) +
        `, ${d.toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', { day: 'numeric', month: 'short' })}`;
    }

    const cachePill = document.getElementById('weather-cache-pill');
    if (cachePill) {
      if (w.isStale) {
        cachePill.className = 'badge badge-warning';
        cachePill.textContent = isMr ? 'आउटडेटेड' : 'Stale';
      } else if (w.isCached) {
        cachePill.className = 'badge badge-secondary';
        cachePill.textContent = isMr ? 'कॅश केलेला' : 'Cached';
      } else {
        cachePill.className = 'badge badge-success';
        cachePill.textContent = isMr ? 'थेट (Live)' : 'Live';
      }
    }

    const staleBanner = document.getElementById('weather-stale-banner');
    if (staleBanner) {
      if (w.isStale) {
        staleBanner.style.display = 'flex';
        const txt = document.getElementById('weather-stale-banner-text');
        if (txt) txt.textContent = isMr ? (w.staleWarningMr || 'थेट हवामान सेवा अनुपलब्ध आहे. मागील कॅश केलेला अंदाज दाखवला जात आहे.') : (w.staleWarningEn || 'Live weather service unreachable. Showing cached forecast from last successful update.');
      } else {
        staleBanner.style.display = 'none';
      }
    }

    // Load and populate farm locations select
    loadFarmLocationsDropdown(loc._id);

    // Dual Location Monitoring Status Card
    renderDualLocationBanner(data);

    // 2. Active Alerts Section
    renderActiveAlerts(alerts, isMr);

    // 3. Current Weather Hero Card
    renderCurrentWeatherCard(current, isMr);

    // 4. 7-Day Forecast Grid
    renderSevenDayForecast(daily, isMr);

    // 5. Crop-Based Advisories
    renderCropAdvisoriesSection(advisories, isMr);

    // 6. Notification History
    loadWeatherNotifications();
  };

  /**
   * Render Active Alerts Cards
   */
  const renderActiveAlerts = (alerts, isMr) => {
    const container = document.getElementById('weather-alerts-container');
    const badgeEl = document.getElementById('weather-active-alerts-badge');
    if (!container) return;

    if (badgeEl) badgeEl.textContent = alerts.length;

    if (!alerts || alerts.length === 0) {
      container.innerHTML = `
        <div class="weather-empty-card">
          <i class="fas fa-circle-check text-success" style="font-size: 1.5rem;"></i>
          <span>${isMr ? 'सध्या कोणताही गंभीर हवामान इशारा नाही. शेतीकामासाठी वातावरण सामान्य आहे.' : 'No severe weather alerts active right now. Normal weather conditions prevail.'}</span>
        </div>
      `;
      return;
    }

    container.innerHTML = alerts
      .map((alert) => {
        const severityClass = `severity-${alert.severity || 'warning'}`;
        const sevBadgeClass = alert.severity === 'severe' ? 'badge-danger' : alert.severity === 'informational' ? 'badge-info' : 'badge-warning';
        const sevLabel = alert.severity === 'severe'
          ? (isMr ? 'अतिदक्षतेचा इशारा' : 'Severe Warning')
          : alert.severity === 'informational'
          ? (isMr ? 'माहिती' : 'Informational')
          : (isMr ? 'सावधानता इशारा' : 'Warning');

        const title = isMr ? (alert.titleMr || alert.titleEn) : alert.titleEn;
        const msg = isMr ? (alert.messageMr || alert.messageEn) : alert.messageEn;
        const precaution = isMr ? (alert.precautionMr || alert.precautionEn) : alert.precautionEn;
        const period = isMr ? (alert.expectedPeriodMr || alert.expectedPeriodEn) : alert.expectedPeriodEn;

        // Build measurement tags
        const measurements = alert.measurements || {};
        const measureTags = [];
        if (measurements.expectedPrecipitationMm != null) {
          measureTags.push(`<span class="measurement-tag"><i class="fas fa-cloud-showers-heavy text-primary"></i> ${measurements.expectedPrecipitationMm} mm</span>`);
        }
        if (measurements.rainProbabilityPercent != null) {
          measureTags.push(`<span class="measurement-tag"><i class="fas fa-droplet text-primary"></i> ${measurements.rainProbabilityPercent}%</span>`);
        }
        if (measurements.windSpeedKmh != null) {
          measureTags.push(`<span class="measurement-tag"><i class="fas fa-wind text-warning"></i> ${measurements.windSpeedKmh} km/h</span>`);
        }
        if (measurements.maxTempC != null) {
          measureTags.push(`<span class="measurement-tag"><i class="fas fa-temperature-high text-danger"></i> ${measurements.maxTempC}°C</span>`);
        }
        if (measurements.minTempC != null) {
          measureTags.push(`<span class="measurement-tag"><i class="fas fa-snowflake text-info"></i> ${measurements.minTempC}°C</span>`);
        }

        return `
          <div class="weather-alert-card ${severityClass}">
            <div class="alert-card-header">
              <div class="alert-title-group">
                <span class="badge ${sevBadgeClass}">${sevLabel}</span>
                <span class="alert-title-text">${escapeHtml(title)}</span>
              </div>
              <span class="alert-time-badge"><i class="fas fa-clock"></i> ${escapeHtml(period)}</span>
            </div>

            <p class="alert-message-text">${escapeHtml(msg)}</p>

            ${measureTags.length > 0 ? `<div class="alert-measurements-row">${measureTags.join('')}</div>` : ''}

            ${
              precaution
                ? `
              <div class="alert-precaution-box">
                <strong><i class="fas fa-shield-halved"></i> ${isMr ? 'शिफारस केलेली खबरदारी:' : 'Recommended Precaution:'}</strong>
                <div>${escapeHtml(precaution)}</div>
              </div>`
                : ''
            }

            <div class="alert-source-footer">
              <span><i class="fas fa-satellite-dish"></i> ${escapeHtml(alert.source || 'Open-Meteo & AgroMet Rules')}</span>
              <span>${isMr ? 'नूतनीकरण' : 'Generated'}: ${new Date(alert.createdAt || Date.now()).toLocaleTimeString(isMr ? 'mr-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>
        `;
      })
      .join('');
  };

  /**
   * Render Current Weather Card
   */
  const renderCurrentWeatherCard = (current, isMr) => {
    if (!current) return;

    const iconEl = document.getElementById('weather-hero-icon');
    if (iconEl) {
      iconEl.className = `${current.icon || 'fas fa-cloud-sun'}`;
      iconEl.style.color = current.color || 'var(--harvest-gold)';
    }

    const tempEl = document.getElementById('weather-hero-temp');
    if (tempEl) tempEl.textContent = current.temperatureC != null ? current.temperatureC : '--';

    const condEl = document.getElementById('weather-hero-condition');
    if (condEl) condEl.textContent = isMr ? (current.conditionMr || current.conditionEn) : current.conditionEn;

    const feelsEl = document.getElementById('weather-hero-feels-like');
    if (feelsEl) feelsEl.textContent = `${current.feelsLikeC != null ? current.feelsLikeC : '--'}°C`;

    const minEl = document.getElementById('weather-today-min');
    if (minEl) minEl.textContent = `${current.todayMinC != null ? current.todayMinC : '--'}°C`;

    const maxEl = document.getElementById('weather-today-max');
    if (maxEl) maxEl.textContent = `${current.todayMaxC != null ? current.todayMaxC : '--'}°C`;

    const rainProbEl = document.getElementById('weather-today-rain-prob');
    if (rainProbEl) rainProbEl.textContent = `${current.todayRainProbPercent ?? 0}%`;

    const rainMmEl = document.getElementById('weather-metric-rain');
    if (rainMmEl) rainMmEl.textContent = `${current.todayRainExpectedMm ?? current.precipitationMm ?? 0} mm`;

    const humEl = document.getElementById('weather-metric-humidity');
    if (humEl) humEl.textContent = `${current.humidityPercent ?? '--'}%`;

    const windEl = document.getElementById('weather-metric-wind');
    if (windEl) {
      const dir = isMr ? (current.windDirectionMr || current.windDirectionEn) : current.windDirectionEn;
      windEl.textContent = `${current.windSpeedKmh ?? '--'} km/h (${dir || ''})`;
    }

    const pressEl = document.getElementById('weather-metric-pressure');
    if (pressEl) pressEl.textContent = `${current.surfacePressureHpa ?? '--'} hPa`;

    const sunriseEl = document.getElementById('weather-metric-sunrise');
    if (sunriseEl) sunriseEl.textContent = current.todaySunrise || '--:--';

    const sunsetEl = document.getElementById('weather-metric-sunset');
    if (sunsetEl) sunsetEl.textContent = current.todaySunset || '--:--';
  };

  /**
   * Render 7-Day Forecast Grid
   */
  const renderSevenDayForecast = (daily, isMr) => {
    const container = document.getElementById('weather-forecast-container');
    if (!container) return;

    if (!daily || daily.length === 0) {
      container.innerHTML = `<div class="text-muted p-3">No forecast records available.</div>`;
      return;
    }

    container.innerHTML = daily
      .map((day, idx) => {
        const isToday = idx === 0;
        const dayTitle = isMr ? (day.dayTitleMr || day.dayTitleEn) : day.dayTitleEn;
        const condName = isMr ? (day.conditionMr || day.conditionEn) : day.conditionEn;
        const windDir = isMr ? (day.windDirectionMr || day.windDirectionEn) : day.windDirectionEn;

        const dateObj = new Date(day.date);
        const dateFormatted = dateObj.toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
          day: 'numeric',
          month: 'short',
        });

        return `
          <div class="forecast-day-card ${isToday ? 'is-today' : ''}">
            <div class="forecast-day-title">${escapeHtml(dayTitle)}</div>
            <div class="forecast-date-sub">${escapeHtml(dateFormatted)}</div>
            <div class="forecast-icon-wrap" style="color: ${day.color || 'var(--primary-600)'}">
              <i class="${day.icon || 'fas fa-cloud-sun'}"></i>
            </div>
            <div class="forecast-condition-name">${escapeHtml(condName)}</div>
            <div class="forecast-temps-row">
              <span class="forecast-temp-max">${day.maxTempC}°</span>
              <span class="forecast-temp-min">${day.minTempC}°</span>
            </div>
            <div class="forecast-rain-pill" title="Precipitation Probability & Amount">
              <i class="fas fa-droplet"></i>
              <span>${day.rainProbabilityPercent}% (${day.precipitationExpectedMm}mm)</span>
            </div>
            <div class="forecast-wind-info">
              <i class="fas fa-wind"></i> ${day.maxWindSpeedKmh} km/h ${windDir || ''}
            </div>
          </div>
        `;
      })
      .join('');
  };

  /**
   * Render Crop Advisories Section with filter chips
   */
  const renderCropAdvisoriesSection = (advisories, isMr) => {
    const container = document.getElementById('weather-crop-advisories-container');
    const badgeEl = document.getElementById('weather-advisory-count-badge');
    const filterChipsEl = document.getElementById('weather-crop-filter-chips');
    if (!container) return;

    if (badgeEl) badgeEl.textContent = `${advisories.length} ${isMr ? 'पिके' : 'Crops'}`;

    // Render Filter Chips
    if (filterChipsEl) {
      const cropNames = [...new Set(advisories.map((a) => a.cropName))];
      let chipsHtml = `
        <button type="button" class="btn btn-sm ${currentCropFilter === 'all' ? 'btn-primary' : 'btn-outline-secondary'}" onclick="FarmerDashboard.filterCropAdvisories('all')">
          ${isMr ? 'सर्व पिके' : 'All Crops'}
        </button>
      `;
      cropNames.forEach((cn) => {
        const active = currentCropFilter === cn;
        chipsHtml += `
          <button type="button" class="btn btn-sm ${active ? 'btn-primary' : 'btn-outline-secondary'}" onclick="FarmerDashboard.filterCropAdvisories('${escapeHtml(cn)}')">
            ${escapeHtml(cn)}
          </button>
        `;
      });
      filterChipsEl.innerHTML = chipsHtml;
    }

    const filtered = currentCropFilter === 'all'
      ? advisories
      : advisories.filter((a) => a.cropName === currentCropFilter);

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="weather-empty-card">
          <i class="fas fa-seedling text-success" style="font-size: 1.5rem;"></i>
          <span>${isMr ? 'सध्या पिकांसाठी कोणताही तातडीचा धोका नाही. शेतीकामासाठी वातावरण अनुकूल आहे.' : 'No urgent weather risks for your active crops. Field conditions are favorable.'}</span>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map((adv) => {
        const cropTitle = isMr ? (adv.cropNameMr || adv.cropName) : adv.cropName;
        const stage = isMr ? (adv.stageMr || adv.stageEn) : adv.stageEn;
        const title = isMr ? (adv.titleMr || adv.titleEn) : adv.titleEn;
        const msg = isMr ? (adv.messageMr || adv.messageEn) : adv.messageEn;
        const precautions = isMr ? (adv.precautionsMr || adv.precautionsEn) : adv.precautionsEn;

        return `
          <div class="crop-advisory-card">
            <div class="crop-advisory-header">
              <div class="crop-advisory-title-group">
                <span class="crop-advisory-badge">
                  <i class="${adv.icon || 'fas fa-seedling'}"></i> ${escapeHtml(cropTitle)}
                </span>
                ${stage ? `<span class="crop-advisory-stage-pill">${escapeHtml(stage)}</span>` : ''}
                ${adv.area ? `<span class="text-muted" style="font-size: 0.78rem;">(${escapeHtml(adv.area)})</span>` : ''}
              </div>
              <span class="badge badge-success" style="font-size: 0.72rem;">AgroMet Guidance</span>
            </div>

            <h4 class="crop-advisory-card-title">${escapeHtml(title)}</h4>
            <p class="crop-advisory-message">${escapeHtml(msg)}</p>

            ${
              precautions && precautions.length > 0
                ? `
              <div style="background: var(--slate-50); padding: 12px 16px; border-radius: var(--radius-sm); border: 1px solid var(--slate-200);">
                <strong style="font-size: 0.82rem; color: var(--primary-900); display: block; margin-bottom: 6px;">
                  <i class="fas fa-clipboard-check text-success"></i> ${isMr ? 'शिफारस केलेल्या कृती व सावधगिरी:' : 'Recommended Actions & Precautions:'}
                </strong>
                <ul class="crop-advisory-precautions-list">
                  ${precautions.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}
                </ul>
              </div>`
                : ''
            }

            <div class="crop-advisory-footer">
              <span><i class="fas fa-book-open"></i> ${escapeHtml(adv.source || 'Agrometeorological Principles')}</span>
              <span class="text-muted">${isMr ? 'सल्ला' : 'Advisory Suggestion'}</span>
            </div>
          </div>
        `;
      })
      .join('');
  };

  /**
   * Filter Crop Advisories by Chip Click
   */
  const filterCropAdvisories = (cropName) => {
    currentCropFilter = cropName;
    if (currentWeatherData) {
      const isMr = window.I18n && I18n.getLanguage() === 'mr';
      renderCropAdvisoriesSection(currentWeatherData.cropAdvisories || [], isMr);
    }
  };

  /**
   * Load and Render Weather Notifications
   */
  const loadWeatherNotifications = async () => {
    const container = document.getElementById('weather-notifications-container');
    const badgeEl = document.getElementById('weather-unread-history-badge');
    if (!container) return;

    try {
      const res = await API.farmer.getWeatherNotifications();
      const isMr = window.I18n && I18n.getLanguage() === 'mr';
      const notifs = res.notifications || [];
      const unreadCount = res.unreadCount || 0;

      if (badgeEl) {
        if (unreadCount > 0) {
          badgeEl.style.display = 'inline-block';
          badgeEl.textContent = `${unreadCount} ${isMr ? 'न वाचलेले' : 'unread'}`;
        } else {
          badgeEl.style.display = 'none';
        }
      }

      if (notifs.length === 0) {
        container.innerHTML = `
          <div class="text-center p-4 text-muted" style="font-size: 0.88rem;">
            <i class="fas fa-bell-slash text-slate-300" style="font-size: 2rem; margin-bottom: 8px; display: block;"></i>
            ${isMr ? 'हवामान सूचना इतिहासामध्ये कोणतीही नोंद नाही.' : 'No weather notifications recorded in history.'}
          </div>
        `;
        return;
      }

      container.innerHTML = notifs
        .map((n) => {
          const title = isMr ? (n.titleMr || n.titleEn) : n.titleEn;
          const msg = isMr ? (n.messageMr || n.messageEn) : n.messageEn;
          const icon = n.alertType === 'rain' || n.alertType === 'heavy_rain'
            ? 'fas fa-cloud-showers-heavy text-primary'
            : n.alertType === 'strong_wind'
            ? 'fas fa-wind text-warning'
            : n.alertType === 'high_temp'
            ? 'fas fa-temperature-high text-danger'
            : n.alertType === 'cold_wave'
            ? 'fas fa-snowflake text-info'
            : 'fas fa-triangle-exclamation text-warning';

          const timeStr = new Date(n.createdAt).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          });

          return `
            <div class="weather-notif-row ${!n.isRead ? 'is-unread' : ''}" id="notif-row-${n._id}">
              <div class="weather-notif-icon-col">
                <i class="${icon}"></i>
              </div>
              <div class="weather-notif-content-col">
                <div class="weather-notif-title">${escapeHtml(title)}</div>
                <p class="weather-notif-msg">${escapeHtml(msg)}</p>
              </div>
              <div class="weather-notif-actions-col">
                <span class="weather-notif-time">${timeStr}</span>
                ${
                  !n.isRead
                    ? `
                  <button type="button" class="btn btn-outline-secondary btn-xs" onclick="FarmerDashboard.markNotificationRead('${n._id}')">
                    <i class="fas fa-check"></i> ${isMr ? 'वाचले' : 'Read'}
                  </button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      console.warn('[Weather Module] Notification history error:', err);
    }
  };

  /**
   * Mark Single Notification as Read
   */
  const markNotificationRead = async (id) => {
    try {
      const res = await API.farmer.markWeatherNotificationRead(id);
      if (res.success) {
        const row = document.getElementById(`notif-row-${id}`);
        if (row) {
          row.classList.remove('is-unread');
          const btn = row.querySelector('button');
          if (btn) btn.remove();
        }
        updateWeatherSidebarBadge(res.unreadCount);
      }
    } catch (e) {
      console.error('Mark read error:', e);
    }
  };

  /**
   * Mark All Notifications as Read
   */
  const markAllNotificationsRead = async () => {
    try {
      const res = await API.farmer.markAllWeatherNotificationsRead();
      if (res.success) {
        document.querySelectorAll('.weather-notif-row').forEach((r) => {
          r.classList.remove('is-unread');
          const b = r.querySelector('button');
          if (b) b.remove();
        });
        updateWeatherSidebarBadge(0);
        const badgeEl = document.getElementById('weather-unread-history-badge');
        if (badgeEl) badgeEl.style.display = 'none';
        if (window.App) App.showToast('All notifications marked as read', 'success');
      }
    } catch (e) {
      console.error('Mark all read error:', e);
    }
  };

  /**
   * Update Sidebar & Topbar Notification Alert Badges
   */
  const updateWeatherSidebarBadge = (count) => {
    const safeCount = Number.isFinite(Number(count)) ? Math.max(0, Number(count)) : 0;
    const badge = document.getElementById('nav-weather-badge');
    if (badge) {
      if (safeCount > 0) {
        badge.textContent = safeCount;
        badge.style.display = 'inline-block';
      } else {
        badge.style.display = 'none';
      }
    }
    const bellBadge = document.getElementById('farmer-bell-badge');
    if (bellBadge) {
      if (safeCount > 0) {
        bellBadge.textContent = safeCount > 99 ? '99+' : String(safeCount);
        bellBadge.style.display = 'inline-flex';
      } else {
        bellBadge.textContent = '0';
        bellBadge.style.display = 'none';
      }
    }
    const bellDot = document.querySelector('.btn-topbar-bell .bell-dot');
    if (bellDot) {
      bellDot.style.display = !bellBadge && safeCount > 0 ? 'block' : 'none';
    }
  };

  /**
   * Fetch real unread notification count dynamically without hardcoded values
   */
  const refreshUnreadNotificationCount = async () => {
    try {
      const res = await API.farmer.getWeatherNotifications();
      if (res && res.success) {
        updateWeatherSidebarBadge(res.unreadCount || 0);
      }
    } catch (_) {
      // Non-blocking background sync
    }
  };

  /**
   * Populate and manage farm locations dropdown in topbar
   */
  const loadFarmLocationsDropdown = async (activeLocId) => {
    const select = document.getElementById('weather-farm-location-select');
    if (!select) return;

    try {
      const res = await API.farmer.getFarmLocations();
      currentFarmLocations = res.locations || [];

      select.innerHTML = currentFarmLocations
        .map((loc) => {
          const selected = (selectedLocationId && selectedLocationId === loc._id) || (!selectedLocationId && loc._id === activeLocId);
          const name = loc.farmName || `${loc.village || loc.taluka || loc.district}`;
          const isDef = loc.isDefault ? ' (Default)' : '';
          return `<option value="${loc._id}" ${selected ? 'selected' : ''}>${escapeHtml(name + isDef)}</option>`;
        })
        .join('');
    } catch (e) {
      console.warn('Could not load farm locations dropdown:', e);
    }
  };

  /**
   * Switch Active Farm Location from Dropdown
   */
  const onFarmLocationSelected = async (locationId) => {
    if (!locationId) return;
    selectedLocationId = locationId;
    const matched = (currentFarmLocations || []).find((loc) => String(loc._id) === String(locationId));
    const farmTopEl = document.getElementById('farmer-farm-name-top');
    if (matched && farmTopEl) {
      farmTopEl.textContent = matched.farmName || matched.village || matched.taluka || matched.district || farmTopEl.textContent;
    }
    renderTopbarFarmDropdownList();
    await loadWeather(false);
  };

  /**
   * Device GPS Location Detection
   */
  const detectDeviceLocation = (openModalAfter = false) => {
    const isMr = window.I18n && I18n.getLanguage() === 'mr';

    if (!navigator.geolocation) {
      alert(isMr ? 'आपल्या ब्राउझरमध्ये GPS सेवा उपलब्ध नाही.' : 'Geolocation is not supported by your browser.');
      return;
    }

    if (window.App) {
      App.showToast(isMr ? 'जीपीएस स्थान शोधत आहे...' : 'Detecting GPS location...', 'info');
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;

        try {
          const rev = await API.farmer.reverseGeocodeWeather(lat, lon);

          if (openModalAfter) {
            // Fill into Location Modal inputs
            const latInput = document.getElementById('loc-lat');
            const lonInput = document.getElementById('loc-lon');
            const stateInput = document.getElementById('loc-state');
            const distInput = document.getElementById('loc-district');
            const talukaInput = document.getElementById('loc-taluka');
            const villageInput = document.getElementById('loc-village');
            const nameInput = document.getElementById('loc-farm-name');

            if (latInput) latInput.value = lat.toFixed(5);
            if (lonInput) lonInput.value = lon.toFixed(5);
            if (stateInput && rev.state) stateInput.value = rev.state;
            if (distInput && rev.district) {
              populateDistrictSelect(rev.state || 'Maharashtra');
              distInput.value = rev.district;
              populateTalukaSelect(rev.district);
            }
            if (talukaInput && rev.taluka) talukaInput.value = rev.taluka;
            if (villageInput && rev.village) villageInput.value = rev.village;
            if (nameInput && !nameInput.value) nameInput.value = `${rev.village || rev.taluka || 'My'} Plot`;

            if (window.App) {
              App.showToast(isMr ? 'जीपीएस स्थान निश्चित झाले!' : 'GPS location identified successfully!', 'success');
            }
          } else {
            // Directly prompt or save location
            const locRes = await API.farmer.createFarmLocation({
              farmName: `${rev.village || rev.taluka || 'GPS'} Plot`,
              state: rev.state || 'Maharashtra',
              district: rev.district || 'Location',
              taluka: rev.taluka || '',
              village: rev.village || '',
              latitude: lat,
              longitude: lon,
              source: 'device_gps',
              isDefault: true,
            });

            if (locRes.success) {
              selectedLocationId = locRes.location._id;
              await loadWeather(true);
              if (window.App) {
                App.showToast(isMr ? 'जीपीएस स्थान अद्ययावत झाले!' : 'GPS location updated successfully!', 'success');
              }
            }
          }
        } catch (e) {
          console.error('Reverse geocode error:', e);
          if (window.App) {
            App.showToast(e.message || 'GPS location could not be resolved', 'warning');
          }
        }
      },
      (err) => {
        console.warn('Geolocation permission error:', err);
        const msg = isMr
          ? 'GPS परवानगी नाकारली गेली. आपण स्वतः राज्य, जिल्हा, तालुका आणि गाव निवडू शकता.'
          : 'Device location permission denied. You can manually select your State, District, Taluka and Village.';
        alert(msg);
        if (openModalAfter) {
          // Keep modal open so farmer can manually select
        }
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  /**
   * Location Modal Handlers
   */
  const openLocationModal = async () => {
    populateDistrictSelect('Maharashtra');
    await loadSavedLocationsList();
    const modal = document.getElementById('modal-farm-location');
    if (modal) modal.style.display = 'flex';
  };

  const closeLocationModal = () => {
    const modal = document.getElementById('modal-farm-location');
    if (modal) modal.style.display = 'none';
  };

  const populateDistrictSelect = (state = 'Maharashtra') => {
    const distSelect = document.getElementById('loc-district');
    if (!distSelect) return;

    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    let filtered = MAHARASHTRA_DISTRICTS_DATA;
    if (state === 'Haryana') {
      filtered = MAHARASHTRA_DISTRICTS_DATA.filter((d) => d.name.includes('Haryana'));
    } else {
      filtered = MAHARASHTRA_DISTRICTS_DATA.filter((d) => !d.name.includes('Haryana'));
    }

    distSelect.innerHTML = `<option value="">${isMr ? '-- जिल्हा निवडा --' : '-- Select District --'}</option>` +
      filtered.map((d) => `<option value="${d.name}">${isMr ? d.nameMr : d.name}</option>`).join('');
  };

  const onStateChange = (stateName) => {
    populateDistrictSelect(stateName);
    const talukaSelect = document.getElementById('loc-taluka');
    if (talukaSelect) talukaSelect.innerHTML = `<option value="">-- Select Taluka --</option>`;
  };

  const onDistrictChange = (distName) => {
    populateTalukaSelect(distName);
    const dist = MAHARASHTRA_DISTRICTS_DATA.find((d) => d.name === distName);
    if (dist) {
      const latInput = document.getElementById('loc-lat');
      const lonInput = document.getElementById('loc-lon');
      if (latInput && !latInput.value) latInput.value = dist.lat;
      if (lonInput && !lonInput.value) lonInput.value = dist.lon;
    }
  };

  const populateTalukaSelect = (distName) => {
    const talukaSelect = document.getElementById('loc-taluka');
    if (!talukaSelect) return;

    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    const dist = MAHARASHTRA_DISTRICTS_DATA.find((d) => d.name === distName);
    if (!dist || !dist.talukas) {
      talukaSelect.innerHTML = `<option value="">${isMr ? '-- तालुका निवडा --' : '-- Select Taluka --'}</option>`;
      return;
    }

    talukaSelect.innerHTML = `<option value="">${isMr ? '-- तालुका निवडा --' : '-- Select Taluka --'}</option>` +
      dist.talukas.map((t) => `<option value="${t.name}">${isMr ? t.nameMr : t.name}</option>`).join('');
  };

  const onTalukaChange = (talukaName) => {
    const distName = document.getElementById('loc-district')?.value;
    const dist = MAHARASHTRA_DISTRICTS_DATA.find((d) => d.name === distName);
    if (!dist) return;
    const taluka = dist.talukas.find((t) => t.name === talukaName);
    if (taluka) {
      const latInput = document.getElementById('loc-lat');
      const lonInput = document.getElementById('loc-lon');
      if (latInput) latInput.value = taluka.lat;
      if (lonInput) lonInput.value = taluka.lon;
      const villageInput = document.getElementById('loc-village');
      if (villageInput && !villageInput.value) villageInput.value = taluka.name;
    }
  };

  /**
   * Location search autocomplete
   */
  const setupLocationSearchAutocomplete = () => {
    const input = document.getElementById('loc-search-input');
    const dropdown = document.getElementById('loc-search-results');
    if (!input || !dropdown) return;

    input.addEventListener(
      'input',
      debounce(async () => {
        const q = input.value.trim();
        if (q.length < 2) {
          dropdown.style.display = 'none';
          dropdown.innerHTML = '';
          return;
        }

        try {
          const res = await API.farmer.searchWeatherLocation(q);
          const results = res.results || [];
          if (results.length === 0) {
            dropdown.innerHTML = `<div class="p-2 text-muted text-center" style="font-size: 0.82rem;">No matching locations found</div>`;
            dropdown.style.display = 'block';
            return;
          }

          dropdown.innerHTML = results
            .map((item) => {
              return `
              <div class="search-autocomplete-item" onclick="FarmerDashboard.selectLocationSuggestion(${item.latitude}, ${item.longitude}, '${escapeHtml(item.state || 'Maharashtra')}', '${escapeHtml(item.district || '')}', '${escapeHtml(item.taluka || '')}', '${escapeHtml(item.village || '')}', '${escapeHtml(item.name || '')}')">
                <div>
                  <strong>${escapeHtml(item.name)}</strong>
                  <div class="text-muted" style="font-size: 0.74rem;">${escapeHtml(item.district || item.state)} (${Number(item.latitude).toFixed(3)}, ${Number(item.longitude).toFixed(3)})</div>
                </div>
                <i class="fas fa-arrow-turn-down text-primary"></i>
              </div>
            `;
            })
            .join('');
          dropdown.style.display = 'block';
        } catch (e) {
          console.warn('Search geocode error:', e);
        }
      }, 300)
    );
  };

  const selectLocationSuggestion = (lat, lon, state, district, taluka, village, name) => {
    const latInput = document.getElementById('loc-lat');
    const lonInput = document.getElementById('loc-lon');
    const stateInput = document.getElementById('loc-state');
    const distInput = document.getElementById('loc-district');
    const talukaInput = document.getElementById('loc-taluka');
    const villageInput = document.getElementById('loc-village');
    const nameInput = document.getElementById('loc-farm-name');
    const dropdown = document.getElementById('loc-search-results');

    if (latInput) latInput.value = lat;
    if (lonInput) lonInput.value = lon;
    if (stateInput && state) stateInput.value = state;
    if (distInput && district) {
      populateDistrictSelect(state || 'Maharashtra');
      distInput.value = district;
      populateTalukaSelect(district);
    }
    if (talukaInput && taluka) talukaInput.value = taluka;
    if (villageInput) villageInput.value = village || taluka || '';
    if (nameInput && !nameInput.value) nameInput.value = `${village || taluka || 'Farm'} Plot`;

    if (dropdown) dropdown.style.display = 'none';
  };

  /**
   * Save Farm Location
   */
  const saveFarmLocation = async (event) => {
    event.preventDefault();
    const id = document.getElementById('loc-id')?.value;
    const farmName = document.getElementById('loc-farm-name')?.value;
    const state = document.getElementById('loc-state')?.value;
    const district = document.getElementById('loc-district')?.value;
    const taluka = document.getElementById('loc-taluka')?.value;
    const village = document.getElementById('loc-village')?.value;
    const lat = parseFloat(document.getElementById('loc-lat')?.value);
    const lon = parseFloat(document.getElementById('loc-lon')?.value);
    const isDefault = document.getElementById('loc-is-default')?.checked;

    if (isNaN(lat) || lat < -90 || lat > 90) {
      alert('Please enter a valid latitude between -90 and 90');
      return;
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      alert('Please enter a valid longitude between -180 and 180');
      return;
    }

    try {
      const payload = { farmName, state, district, taluka, village, latitude: lat, longitude: lon, isDefault };
      let res;
      if (id) {
        res = await API.farmer.updateFarmLocation(id, payload);
      } else {
        res = await API.farmer.createFarmLocation(payload);
      }

      if (res.success) {
        closeLocationModal();
        selectedLocationId = res.location._id;
        await loadWeather(true);
        if (window.App) App.showToast('Farm location saved successfully!', 'success');
      }
    } catch (e) {
      alert(e.message || 'Failed to save farm location');
    }
  };

  /**
   * Load Saved Locations List inside Modal
   */
  const loadSavedLocationsList = async () => {
    const listEl = document.getElementById('loc-saved-list');
    if (!listEl) return;

    try {
      const res = await API.farmer.getFarmLocations();
      const locs = res.locations || [];
      if (locs.length === 0) {
        listEl.innerHTML = `<div class="text-muted p-2 text-center" style="font-size: 0.8rem;">No saved locations yet</div>`;
        return;
      }

      listEl.innerHTML = locs
        .map((l) => {
          return `
          <div class="saved-location-item">
            <div>
              <strong>${escapeHtml(l.farmName || 'Farm Plot')}</strong>
              <div class="text-muted" style="font-size: 0.74rem;">${escapeHtml([l.village, l.taluka, l.district].filter(Boolean).join(', '))} (${l.latitude}, ${l.longitude})</div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
              ${
                l.isDefault
                  ? `<span class="badge badge-success" style="font-size: 0.7rem;">Primary</span>`
                  : `<button type="button" class="btn btn-outline-secondary btn-xs" onclick="FarmerDashboard.setDefaultFarmLocation('${l._id}')">Set Default</button>`
              }
              <button type="button" class="btn btn-outline-danger btn-xs" onclick="FarmerDashboard.deleteFarmLocation('${l._id}')" title="Delete">
                <i class="fas fa-trash"></i>
              </button>
            </div>
          </div>
        `;
        })
        .join('');
    } catch (e) {
      console.warn('Failed to load saved locations:', e);
    }
  };

  const deleteFarmLocation = async (locId) => {
    if (!confirm('Are you sure you want to delete this farm location?')) return;
    try {
      const res = await API.farmer.deleteFarmLocation(locId);
      if (res.success) {
        await loadSavedLocationsList();
        selectedLocationId = null;
        await loadWeather(true);
        if (window.App) App.showToast('Location removed', 'info');
      }
    } catch (e) {
      alert(e.message || 'Cannot delete farm location');
    }
  };

  const setDefaultFarmLocation = async (locId) => {
    try {
      const res = await API.farmer.setDefaultFarmLocation(locId);
      if (res.success) {
        selectedLocationId = locId;
        await loadSavedLocationsList();
        await loadWeather(true);
        if (window.App) App.showToast('Default farm location updated', 'success');
      }
    } catch (e) {
      alert(e.message || 'Failed to update default location');
    }
  };

  /**
   * Render Dual Location Monitoring Status Card on Farmer Weather Dashboard
   */
  const renderDualLocationBanner = (data) => {
    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    const pref = data.preferences || weatherPreferences || {};
    const mode = pref.alertLocationMode || activeAlertLocationMode || 'both';
    const farmLoc = data.farmLocation || {};
    const currLoc = pref.currentLocation || savedCurrentLocation || {};

    const modeBadge = document.getElementById('dual-status-mode-badge');
    if (modeBadge) {
      if (mode === 'both') {
        modeBadge.className = 'badge badge-success';
        modeBadge.textContent = isMr ? 'दोन्ही ठिकाणे सक्रिय' : 'Both Locations Active';
      } else if (mode === 'farm') {
        modeBadge.className = 'badge badge-info';
        modeBadge.textContent = isMr ? 'केवळ शेत सक्रिय' : 'Farm Location Only';
      } else {
        modeBadge.className = 'badge badge-primary';
        modeBadge.textContent = isMr ? 'केवळ सध्याचे स्थान सक्रिय' : 'Current Location Only';
      }
    }

    // Farm pill
    const farmPill = document.getElementById('dual-status-pill-farm');
    const farmName = document.getElementById('dual-farm-name');
    const farmMeta = document.getElementById('dual-farm-meta');
    const farmBadge = document.getElementById('dual-farm-preset-badge');
    if (farmPill) {
      farmPill.style.opacity = (mode === 'farm' || mode === 'both') ? '1' : '0.45';
    }
    if (farmName) {
      const parts = [farmLoc.village, farmLoc.taluka, farmLoc.district].filter(Boolean);
      farmName.textContent = farmLoc.farmName ? `${farmLoc.farmName} (${parts.join(', ')})` : (parts.join(', ') || 'My Farm Plot');
    }
    if (farmMeta) {
      const coordsStr = farmLoc.latitude != null ? `Lat: ${Number(farmLoc.latitude).toFixed(3)}, Lon: ${Number(farmLoc.longitude).toFixed(3)}` : 'Coordinates unset';
      farmMeta.textContent = `Active • ${coordsStr}`;
    }
    if (farmBadge) {
      const p = pref.farmPreset || farmPreset || 'normal';
      farmBadge.textContent = p.charAt(0).toUpperCase() + p.slice(1);
      farmBadge.className = p === 'sensitive' ? 'badge badge-warning' : (p === 'custom' ? 'badge badge-primary' : 'badge badge-success');
    }

    // Current pill
    const currPill = document.getElementById('dual-status-pill-current');
    const currName = document.getElementById('dual-current-name');
    const currMeta = document.getElementById('dual-current-meta');
    const currBadge = document.getElementById('dual-current-preset-badge');
    if (currPill) {
      currPill.style.opacity = (mode === 'current' || mode === 'both') ? '1' : '0.45';
    }
    if (currLoc && currLoc.latitude != null) {
      if (currName) currName.textContent = currLoc.name || (isMr ? 'सध्याचे स्थान' : 'Current Location');
      if (currMeta) {
        const d = currLoc.updatedAt ? new Date(currLoc.updatedAt) : null;
        const timeStr = d ? d.toLocaleTimeString(isMr ? 'mr-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Saved';
        currMeta.textContent = `Lat: ${Number(currLoc.latitude).toFixed(3)}, Lon: ${Number(currLoc.longitude).toFixed(3)} • ${timeStr}`;
      }
    } else {
      if (currName) currName.textContent = isMr ? 'स्थान सेव्ह केलेले नाही' : 'Location Not Saved Yet';
      if (currMeta) currMeta.textContent = isMr ? 'GPS स्थान सेव्ह करण्यासाठी बटण दाबा' : 'Click arrow to save current GPS';
    }
    if (currBadge) {
      const p = pref.currentPreset || currentPreset || 'normal';
      currBadge.textContent = p.charAt(0).toUpperCase() + p.slice(1);
      currBadge.className = p === 'sensitive' ? 'badge badge-warning' : (p === 'custom' ? 'badge badge-primary' : 'badge badge-success');
    }
  };

  /**
   * Update modal and dashboard current location displays
   */
  const updateCurrentLocationDisplay = (loc) => {
    if (!loc) return;
    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    const modalName = document.getElementById('modal-current-loc-name');
    const modalCoords = document.getElementById('modal-current-loc-coords');
    if (modalName) modalName.textContent = loc.name || (isMr ? 'सध्याचे ठिकाण' : 'Current Location');
    if (modalCoords && loc.latitude != null && loc.longitude != null) {
      const d = loc.updatedAt ? new Date(loc.updatedAt) : new Date();
      const timeStr = d.toLocaleTimeString(isMr ? 'mr-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
      modalCoords.textContent = `Lat: ${Number(loc.latitude).toFixed(4)}, Lon: ${Number(loc.longitude).toFixed(4)} • Updated: ${timeStr}`;
    }

    const dualName = document.getElementById('dual-current-name');
    const dualMeta = document.getElementById('dual-current-meta');
    if (dualName) dualName.textContent = loc.name || (isMr ? 'सध्याचे स्थान' : 'Current Location');
    if (dualMeta && loc.latitude != null && loc.longitude != null) {
      const d = loc.updatedAt ? new Date(loc.updatedAt) : new Date();
      const timeStr = d.toLocaleTimeString(isMr ? 'mr-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
      dualMeta.textContent = `Lat: ${Number(loc.latitude).toFixed(3)}, Lon: ${Number(loc.longitude).toFixed(3)} • ${timeStr}`;
    }
  };

  /**
   * Set Alert Location Mode ('farm', 'current', 'both')
   */
  const setAlertLocationMode = (mode) => {
    if (!['farm', 'current', 'both'].includes(mode)) mode = 'both';
    activeAlertLocationMode = mode;

    const hiddenInput = document.getElementById('pref-alert-location-mode');
    if (hiddenInput) hiddenInput.value = mode;

    ['farm', 'current', 'both'].forEach((m) => {
      const card = document.getElementById(`mode-card-${m}`);
      if (card) {
        if (m === mode) card.classList.add('active');
        else card.classList.remove('active');
      }
    });

    const locBox = document.getElementById('modal-current-loc-box');
    if (locBox) {
      locBox.style.display = (mode === 'current' || mode === 'both') ? 'flex' : 'none';
    }

    const tabsWrap = document.getElementById('dual-settings-tabs-wrap');
    if (tabsWrap) {
      tabsWrap.style.display = (mode === 'both') ? 'flex' : 'none';
    }

    if (mode === 'farm') {
      setActiveSettingsTab('farm');
    } else if (mode === 'current') {
      setActiveSettingsTab('current');
    } else {
      setActiveSettingsTab(activeSettingsTab || 'farm');
    }
  };

  /**
   * Set Active Settings Tab ('farm' or 'current') in 'Both' mode
   */
  const setActiveSettingsTab = (tab) => {
    if (!['farm', 'current'].includes(tab)) tab = 'farm';
    activeSettingsTab = tab;

    const btnFarm = document.getElementById('tab-btn-farm-settings');
    const btnCurr = document.getElementById('tab-btn-current-settings');
    if (btnFarm) btnFarm.classList.toggle('active', tab === 'farm');
    if (btnCurr) btnCurr.classList.toggle('active', tab === 'current');

    const indicator = document.getElementById('active-tab-indicator-badge');
    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    if (indicator) {
      if (tab === 'farm') {
        indicator.className = 'badge badge-success';
        indicator.textContent = isMr ? 'बदल करत आहे: शेत' : 'Editing: Farm';
      } else {
        indicator.className = 'badge badge-info';
        indicator.textContent = isMr ? 'बदल करत आहे: सध्याचे ठिकाण' : 'Editing: Current Location';
      }
    }

    renderActiveTabThresholds();
  };

  /**
   * Render Active Tab's Threshold Values to Sliders, Inputs and Displays
   */
  const renderActiveTabThresholds = () => {
    const t = activeSettingsTab === 'farm' ? farmThresholds : currentThresholds;
    const currentActivePreset = activeSettingsTab === 'farm' ? farmPreset : currentPreset;

    ['normal', 'sensitive', 'custom'].forEach((p) => {
      const btn = document.getElementById(`preset-btn-${p}`);
      if (btn) btn.classList.toggle('active', p === currentActivePreset);
    });

    // Rain Alert & Prob
    const rainAlertSwitch = document.getElementById('pref-rain-alert');
    if (rainAlertSwitch) rainAlertSwitch.checked = t.rainAlert !== false;
    const rainProb = document.getElementById('pref-rain-prob');
    const rainProbSlider = document.getElementById('pref-rain-prob-slider');
    const rainProbDisplay = document.getElementById('pref-rain-prob-display');
    const rainProbVal = t.rainProbThreshold ?? 60;
    if (rainProb) rainProb.value = rainProbVal;
    if (rainProbSlider) rainProbSlider.value = rainProbVal;
    if (rainProbDisplay) rainProbDisplay.innerHTML = `${rainProbVal}<span class="slider-display-unit">%</span>`;

    // Rain mm
    const rainMm = document.getElementById('pref-rain-mm');
    const rainMmSlider = document.getElementById('pref-rain-mm-slider');
    const rainMmDisplay = document.getElementById('pref-rain-mm-display');
    const rainMmVal = t.rainThresholdMm ?? 15;
    if (rainMm) rainMm.value = rainMmVal;
    if (rainMmSlider) rainMmSlider.value = rainMmVal;
    if (rainMmDisplay) rainMmDisplay.innerHTML = `${rainMmVal}<span class="slider-display-unit">mm</span>`;

    // Wind
    const windAlertSwitch = document.getElementById('pref-wind-alert');
    if (windAlertSwitch) windAlertSwitch.checked = t.windAlert !== false;
    const windKmh = document.getElementById('pref-wind-kmh');
    const windKmhSlider = document.getElementById('pref-wind-kmh-slider');
    const windKmhDisplay = document.getElementById('pref-wind-kmh-display');
    const windKmhVal = t.windThresholdKmh ?? 35;
    if (windKmh) windKmh.value = windKmhVal;
    if (windKmhSlider) windKmhSlider.value = windKmhVal;
    if (windKmhDisplay) windKmhDisplay.innerHTML = `${windKmhVal}<span class="slider-display-unit">km/h</span>`;

    // Temp High
    const tempHighAlertSwitch = document.getElementById('pref-temp-high-alert');
    if (tempHighAlertSwitch) tempHighAlertSwitch.checked = t.tempHighAlert !== false;
    const tempHighC = document.getElementById('pref-temp-high-c');
    const tempHighSlider = document.getElementById('pref-temp-high-slider');
    const tempHighDisplay = document.getElementById('pref-temp-high-display');
    const tempHighVal = t.tempHighThresholdC ?? 38;
    if (tempHighC) tempHighC.value = tempHighVal;
    if (tempHighSlider) tempHighSlider.value = tempHighVal;
    if (tempHighDisplay) tempHighDisplay.innerHTML = `${tempHighVal}<span class="slider-display-unit">°C</span>`;

    // Temp Low
    const tempLowAlertSwitch = document.getElementById('pref-temp-low-alert');
    if (tempLowAlertSwitch) tempLowAlertSwitch.checked = t.tempLowAlert !== false;
    const tempLowC = document.getElementById('pref-temp-low-c');
    const tempLowSlider = document.getElementById('pref-temp-low-slider');
    const tempLowDisplay = document.getElementById('pref-temp-low-display');
    const tempLowVal = t.tempLowThresholdC ?? 12;
    if (tempLowC) tempLowC.value = tempLowVal;
    if (tempLowSlider) tempLowSlider.value = tempLowVal;
    if (tempLowDisplay) tempLowDisplay.innerHTML = `${tempLowVal}<span class="slider-display-unit">°C</span>`;

    // Severe Storm & Hail
    const severeSwitch = document.getElementById('pref-severe-alert');
    if (severeSwitch) severeSwitch.checked = t.severeWeatherAlert !== false;
    const hailSwitch = document.getElementById('pref-hail-alert');
    if (hailSwitch) hailSwitch.checked = t.hailAlert !== false;

    // Disabled card styling
    updateCardDisabledState('card-pref-rain', t.rainAlert !== false);
    updateCardDisabledState('card-pref-wind', t.windAlert !== false);
    updateCardDisabledState('card-pref-temp-high', t.tempHighAlert !== false);
    updateCardDisabledState('card-pref-temp-low', t.tempLowAlert !== false);
  };

  const updateCardDisabledState = (cardId, isEnabled) => {
    const card = document.getElementById(cardId);
    if (card) {
      if (isEnabled) card.classList.remove('is-disabled');
      else card.classList.add('is-disabled');
    }
  };

  /**
   * Apply sensitivity preset ('normal', 'sensitive', 'custom') to active tab
   */
  const applyPreset = (presetName) => {
    if (!['normal', 'sensitive', 'custom'].includes(presetName)) return;

    if (activeSettingsTab === 'farm') {
      farmPreset = presetName;
      if (presetName !== 'custom') {
        farmThresholds = { ...PRESET_DEFINITIONS[presetName] };
      }
    } else {
      currentPreset = presetName;
      if (presetName !== 'custom') {
        currentThresholds = { ...PRESET_DEFINITIONS[presetName] };
      }
    }
    renderActiveTabThresholds();
  };

  /**
   * Range Slider input handler
   */
  const onSliderChange = (param, value) => {
    const num = Number(value);
    const targetObj = activeSettingsTab === 'farm' ? farmThresholds : currentThresholds;
    targetObj[param] = num;

    if (activeSettingsTab === 'farm') farmPreset = 'custom';
    else currentPreset = 'custom';

    if (param === 'rainProbThreshold') {
      const slider = document.getElementById('pref-rain-prob-slider');
      if (slider) slider.value = num;
      const el = document.getElementById('pref-rain-prob');
      if (el) el.value = num;
      const d = document.getElementById('pref-rain-prob-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">%</span>`;
    } else if (param === 'rainThresholdMm') {
      const slider = document.getElementById('pref-rain-mm-slider');
      if (slider) slider.value = num;
      const el = document.getElementById('pref-rain-mm');
      if (el) el.value = num;
      const d = document.getElementById('pref-rain-mm-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">mm</span>`;
    } else if (param === 'windThresholdKmh') {
      const slider = document.getElementById('pref-wind-kmh-slider');
      if (slider) slider.value = num;
      const el = document.getElementById('pref-wind-kmh');
      if (el) el.value = num;
      const d = document.getElementById('pref-wind-kmh-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">km/h</span>`;
    } else if (param === 'tempHighThresholdC') {
      const slider = document.getElementById('pref-temp-high-slider');
      if (slider) slider.value = num;
      const el = document.getElementById('pref-temp-high-c');
      if (el) el.value = num;
      const d = document.getElementById('pref-temp-high-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">°C</span>`;
    } else if (param === 'tempLowThresholdC') {
      const slider = document.getElementById('pref-temp-low-slider');
      if (slider) slider.value = num;
      const el = document.getElementById('pref-temp-low-c');
      if (el) el.value = num;
      const d = document.getElementById('pref-temp-low-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">°C</span>`;
    }

    ['normal', 'sensitive', 'custom'].forEach((p) => {
      const btn = document.getElementById(`preset-btn-${p}`);
      if (btn) btn.classList.toggle('active', p === 'custom');
    });
  };

  /**
   * Manual number input handler
   */
  const onManualNumberChange = (param, value) => {
    let num = Number(value);
    if (isNaN(num)) return;
    const targetObj = activeSettingsTab === 'farm' ? farmThresholds : currentThresholds;
    targetObj[param] = num;

    if (activeSettingsTab === 'farm') farmPreset = 'custom';
    else currentPreset = 'custom';

    if (param === 'rainProbThreshold') {
      const el = document.getElementById('pref-rain-prob-slider');
      if (el) el.value = num;
      const inp = document.getElementById('pref-rain-prob');
      if (inp) inp.value = num;
      const d = document.getElementById('pref-rain-prob-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">%</span>`;
    } else if (param === 'rainThresholdMm') {
      const el = document.getElementById('pref-rain-mm-slider');
      if (el) el.value = num;
      const inp = document.getElementById('pref-rain-mm');
      if (inp) inp.value = num;
      const d = document.getElementById('pref-rain-mm-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">mm</span>`;
    } else if (param === 'windThresholdKmh') {
      const el = document.getElementById('pref-wind-kmh-slider');
      if (el) el.value = num;
      const inp = document.getElementById('pref-wind-kmh');
      if (inp) inp.value = num;
      const d = document.getElementById('pref-wind-kmh-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">km/h</span>`;
    } else if (param === 'tempHighThresholdC') {
      const el = document.getElementById('pref-temp-high-slider');
      if (el) el.value = num;
      const inp = document.getElementById('pref-temp-high-c');
      if (inp) inp.value = num;
      const d = document.getElementById('pref-temp-high-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">°C</span>`;
    } else if (param === 'tempLowThresholdC') {
      const el = document.getElementById('pref-temp-low-slider');
      if (el) el.value = num;
      const inp = document.getElementById('pref-temp-low-c');
      if (inp) inp.value = num;
      const d = document.getElementById('pref-temp-low-display');
      if (d) d.innerHTML = `${num}<span class="slider-display-unit">°C</span>`;
    }

    ['normal', 'sensitive', 'custom'].forEach((p) => {
      const btn = document.getElementById(`preset-btn-${p}`);
      if (btn) btn.classList.toggle('active', p === 'custom');
    });
  };

  /**
   * Toggle ON/OFF Switch handler
   */
  const onToggleSwitch = (param, checked) => {
    const targetObj = activeSettingsTab === 'farm' ? farmThresholds : currentThresholds;
    targetObj[param] = Boolean(checked);

    if (activeSettingsTab === 'farm') farmPreset = 'custom';
    else currentPreset = 'custom';

    if (param === 'rainAlert') updateCardDisabledState('card-pref-rain', checked);
    if (param === 'windAlert') updateCardDisabledState('card-pref-wind', checked);
    if (param === 'tempHighAlert') updateCardDisabledState('card-pref-temp-high', checked);
    if (param === 'tempLowAlert') updateCardDisabledState('card-pref-temp-low', checked);

    ['normal', 'sensitive', 'custom'].forEach((p) => {
      const btn = document.getElementById(`preset-btn-${p}`);
      if (btn) btn.classList.toggle('active', p === 'custom');
    });
  };

  /**
   * Toggle Collapsible Advanced Settings section
   */
  const toggleAdvancedSettings = () => {
    const btn = document.getElementById('btn-toggle-advanced');
    const container = document.getElementById('advanced-settings-container');
    const chevron = document.getElementById('advanced-chevron');
    if (btn && container) {
      btn.classList.toggle('open');
      container.classList.toggle('open');
      if (chevron) chevron.classList.toggle('rotate');
    }
  };

  /**
   * Refresh Current Location via Browser GPS Geolocation API
   */
  const refreshCurrentLocation = async (skipModal = false) => {
    const refreshBtn = document.getElementById('btn-modal-refresh-gps');
    const refreshIcon = document.getElementById('icon-modal-refresh-gps');
    if (refreshIcon) refreshIcon.classList.add('spin-anim');
    if (refreshBtn) refreshBtn.disabled = true;

    if (!navigator.geolocation) {
      alert(window.I18n ? I18n.t('notificationStatusUnsupported', 'GPS Geolocation is not supported by your browser') : 'GPS Geolocation is not supported by your browser');
      if (refreshIcon) refreshIcon.classList.remove('spin-anim');
      if (refreshBtn) refreshBtn.disabled = false;
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          let resolvedName = `Current Location (${lat.toFixed(3)}, ${lon.toFixed(3)})`;

          try {
            const geoRes = await API.farmer.reverseGeocodeWeather(lat, lon);
            if (geoRes && geoRes.success && geoRes.location) {
              const parts = [geoRes.location.name, geoRes.location.district, geoRes.location.state].filter(Boolean);
              if (parts.length > 0) resolvedName = parts.join(', ');
            }
          } catch (geoErr) {
            console.warn('Reverse geocoding warning:', geoErr);
          }

          const saveRes = await API.farmer.saveCurrentLocation({
            latitude: lat,
            longitude: lon,
            name: resolvedName,
          });

          if (saveRes && saveRes.success) {
            savedCurrentLocation = {
              latitude: lat,
              longitude: lon,
              name: resolvedName,
              updatedAt: new Date(),
            };

            updateCurrentLocationDisplay(savedCurrentLocation);
            if (window.App) {
              App.showToast(window.I18n ? I18n.t('locationRefreshedSuccess', 'Current GPS location updated and saved!') : 'Current GPS location updated and saved!', 'success');
            }
          }
        } catch (saveErr) {
          console.error('Failed to save current location:', saveErr);
          alert(saveErr.message || 'Failed to update current location on server');
        } finally {
          if (refreshIcon) refreshIcon.classList.remove('spin-anim');
          if (refreshBtn) refreshBtn.disabled = false;
        }
      },
      (err) => {
        if (refreshIcon) refreshIcon.classList.remove('spin-anim');
        if (refreshBtn) refreshBtn.disabled = false;
        console.warn('Geolocation error:', err);
        let msg = 'Could not retrieve GPS location.';
        if (err.code === 1) msg = 'Location permission was denied. Please allow location access in your browser settings.';
        else if (err.code === 2) msg = 'Location coordinates unavailable. Ensure device GPS is enabled.';
        else if (err.code === 3) msg = 'Location request timed out. Please try again.';
        if (window.App) App.showToast(msg, 'warning');
        else alert(msg);
      },
      { timeout: 12000, enableHighAccuracy: true }
    );
  };

  /**
   * Weather Preferences Modal
   */
  const openWeatherPreferencesModal = async () => {
    // 1. Immediately open the modal using App.openModal with active state
    if (window.App && typeof App.openModal === 'function') {
      App.openModal('modal-weather-preferences');
    } else {
      const modal = document.getElementById('modal-weather-preferences');
      if (modal) {
        modal.style.display = 'flex';
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
      }
    }

    // 2. Synchronize Web Push UI status without blocking modal rendering
    syncPushSubscriptionUI().catch((e) => {
      console.warn('Non-blocking syncPushSubscriptionUI warning:', e);
    });

    // 3. Gracefully fetch saved preferences from API and populate
    try {
      const res = await API.farmer.getWeatherPreferences();
      const p = (res && res.preferences) || {};
      weatherPreferences = p;

      const langSelect = document.getElementById('pref-lang');
      if (langSelect) langSelect.value = p.preferredLanguage || (window.I18n ? I18n.getLanguage() : 'mr');

      activeAlertLocationMode = p.alertLocationMode || 'both';
      farmPreset = p.farmPreset || 'normal';
      currentPreset = p.currentPreset || 'normal';

      // Initialize farmThresholds (support fallback to root fields)
      farmThresholds = {
        rainAlert: p.farmThresholds?.rainAlert ?? (p.rainAlert !== false),
        rainProbThreshold: p.farmThresholds?.rainProbThreshold ?? (p.rainProbThreshold ?? 60),
        rainThresholdMm: p.farmThresholds?.rainThresholdMm ?? (p.rainThresholdMm ?? 15),
        windAlert: p.farmThresholds?.windAlert ?? (p.windAlert !== false),
        windThresholdKmh: p.farmThresholds?.windThresholdKmh ?? (p.windThresholdKmh ?? 35),
        tempHighAlert: p.farmThresholds?.tempHighAlert ?? (p.tempHighAlert !== false),
        tempHighThresholdC: p.farmThresholds?.tempHighThresholdC ?? (p.tempHighThresholdC ?? 38),
        tempLowAlert: p.farmThresholds?.tempLowAlert ?? (p.tempLowAlert !== false),
        tempLowThresholdC: p.farmThresholds?.tempLowThresholdC ?? (p.tempLowThresholdC ?? 12),
        severeWeatherAlert: p.farmThresholds?.severeWeatherAlert ?? (p.severeWeatherAlert !== false),
        hailAlert: p.farmThresholds?.hailAlert ?? true,
      };

      // Initialize currentThresholds (support fallback to root fields)
      currentThresholds = {
        rainAlert: p.currentThresholds?.rainAlert ?? (p.rainAlert !== false),
        rainProbThreshold: p.currentThresholds?.rainProbThreshold ?? (p.rainProbThreshold ?? 60),
        rainThresholdMm: p.currentThresholds?.rainThresholdMm ?? (p.rainThresholdMm ?? 15),
        windAlert: p.currentThresholds?.windAlert ?? (p.windAlert !== false),
        windThresholdKmh: p.currentThresholds?.windThresholdKmh ?? (p.windThresholdKmh ?? 35),
        tempHighAlert: p.currentThresholds?.tempHighAlert ?? (p.tempHighAlert !== false),
        tempHighThresholdC: p.currentThresholds?.tempHighThresholdC ?? (p.tempHighThresholdC ?? 38),
        tempLowAlert: p.currentThresholds?.tempLowAlert ?? (p.tempLowAlert !== false),
        tempLowThresholdC: p.currentThresholds?.tempLowThresholdC ?? (p.tempLowThresholdC ?? 12),
        severeWeatherAlert: p.currentThresholds?.severeWeatherAlert ?? (p.severeWeatherAlert !== false),
        hailAlert: p.currentThresholds?.hailAlert ?? true,
      };

      if (p.currentLocation) {
        savedCurrentLocation = p.currentLocation;
        updateCurrentLocationDisplay(savedCurrentLocation);
      }

      const emailCheck = document.getElementById('pref-email-notifications');
      if (emailCheck) emailCheck.checked = p.emailNotifications !== false;

      const smsCheck = document.getElementById('pref-sms-notifications');
      if (smsCheck) smsCheck.checked = p.smsNotifications !== false;

      const browserPush = document.getElementById('pref-browser-push');
      if (browserPush && p.browserNotifications !== undefined) {
        browserPush.checked = p.browserNotifications === true;
      }

      setAlertLocationMode(activeAlertLocationMode);
      setActiveSettingsTab('farm');
    } catch (e) {
      console.warn('Could not load preferences from backend, using defaults:', e);
      setAlertLocationMode('both');
      setActiveSettingsTab('farm');
    }
  };

  const closeWeatherPreferencesModal = () => {
    if (window.App && typeof App.closeModal === 'function') {
      App.closeModal('modal-weather-preferences');
    } else {
      const modal = document.getElementById('modal-weather-preferences');
      if (modal) {
        modal.classList.remove('active');
        modal.style.display = 'none';
        document.body.style.overflow = '';
      }
    }
  };

  /**
   * Open Weather Notification Center from Topbar Bell or Navigation
   */
  const openNotificationCenter = () => {
    switchTab('weather');
    setTimeout(() => {
      const notifSection = document.getElementById('weather-notifications-container');
      if (notifSection) {
        notifSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
        notifSection.classList.add('pulse-highlight');
        setTimeout(() => notifSection.classList.remove('pulse-highlight'), 2000);
      }
    }, 150);
  };

  const saveWeatherPreferences = async (event) => {
    event.preventDefault();
    try {
      const payload = {
        preferredLanguage: document.getElementById('pref-lang')?.value || 'mr',
        alertLocationMode: activeAlertLocationMode,
        farmPreset,
        currentPreset,
        farmThresholds,
        currentThresholds,
        // Legacy compatibility sync
        rainAlert: farmThresholds.rainAlert,
        rainProbThreshold: farmThresholds.rainProbThreshold,
        rainThresholdMm: farmThresholds.rainThresholdMm,
        windAlert: farmThresholds.windAlert,
        windThresholdKmh: farmThresholds.windThresholdKmh,
        tempHighAlert: farmThresholds.tempHighAlert,
        tempHighThresholdC: farmThresholds.tempHighThresholdC,
        tempLowAlert: farmThresholds.tempLowAlert,
        tempLowThresholdC: farmThresholds.tempLowThresholdC,
        severeWeatherAlert: farmThresholds.severeWeatherAlert,
        hailAlert: farmThresholds.hailAlert,
        emailNotifications: document.getElementById('pref-email-notifications')?.checked ?? true,
        smsNotifications: document.getElementById('pref-sms-notifications')?.checked ?? true,
        browserNotifications: document.getElementById('pref-browser-push')?.checked ?? false,
      };

      const res = await API.farmer.updateWeatherPreferences(payload);
      if (res && res.success) {
        weatherPreferences = res.preferences;
        closeWeatherPreferencesModal();
        await loadWeather(true);
        if (window.App) App.showToast('Weather alert preferences updated!', 'success');
      } else {
        throw new Error(res?.message || 'Failed to update alert preferences');
      }
    } catch (e) {
      alert(e.message || 'Failed to update alert preferences');
    }
  };

  /**
   * Reset Weather Preferences to Normal Defaults
   */
  const resetWeatherPreferences = async () => {
    const isMr = window.I18n && I18n.getLanguage() === 'mr';
    const confirmMsg = window.I18n ? I18n.t('resetPreferencesConfirm', 'Are you sure you want to reset all weather alert thresholds to standard defaults?') : 'Are you sure you want to reset all weather alert thresholds to standard defaults?';
    if (!confirm(confirmMsg)) return;

    try {
      const res = await API.farmer.resetWeatherPreferences();
      if (res && res.success) {
        weatherPreferences = res.preferences;
        farmPreset = 'normal';
        currentPreset = 'normal';
        farmThresholds = { ...PRESET_DEFINITIONS.normal };
        currentThresholds = { ...PRESET_DEFINITIONS.normal };
        setAlertLocationMode(res.preferences?.alertLocationMode || 'both');
        renderActiveTabThresholds();
        if (window.App) {
          App.showToast(window.I18n ? I18n.t('resetPreferencesSuccess', 'Weather alert settings reset to defaults!') : 'Weather alert settings reset to defaults!', 'success');
        }
      } else {
        throw new Error(res?.message || 'Failed to reset preferences');
      }
    } catch (e) {
      alert(e.message || 'Failed to reset alert preferences');
    }
  };

  /**
   * Helper to convert Base64 URL to Uint8Array for Web Push
   */
  const urlBase64ToUint8Array = (base64String) => {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding)
      .replace(/\-/g, '+')
      .replace(/_/g, '/');

    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  };

  /**
   * Non-blocking Service Worker registration accessor
   * Resolves with registration or null within 1.2s; never hangs indefinitely.
   */
  const getSWRegistrationSafe = async () => {
    if (!('serviceWorker' in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) return reg;
      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
    } catch (_) {
      return null;
    }
  };

  /**
   * Synchronize Web Push UI status badge, toggle, buttons, and device count
   */
  const syncPushSubscriptionUI = async () => {
    const badge = document.getElementById('push-status-badge');
    const checkbox = document.getElementById('pref-browser-push');
    const permBtn = document.getElementById('btn-toggle-push-perm');
    const permBtnText = document.getElementById('btn-toggle-push-perm-text');
    const testBtn = document.getElementById('btn-test-push');
    const deviceCountSpan = document.getElementById('push-device-count-badge');
    const isMr = window.I18n && I18n.getLanguage() === 'mr';

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      if (badge) {
        badge.textContent = isMr ? 'या साधनावर उपलब्ध नाही' : 'Not Supported on this Device';
        badge.style.background = '#f1f5f9';
        badge.style.color = '#94a3b8';
      }
      if (checkbox) { checkbox.checked = false; checkbox.disabled = true; }
      if (permBtn) permBtn.style.display = 'none';
      if (testBtn) testBtn.style.display = 'none';
      return;
    }

    if (Notification.permission === 'denied') {
      if (badge) {
        badge.textContent = isMr ? 'ब्राउझरमध्ये ब्लॉक' : 'Blocked in Browser Settings';
        badge.style.background = '#fee2e2';
        badge.style.color = '#b91c1c';
      }
      if (checkbox) checkbox.checked = false;
      if (permBtnText) permBtnText.textContent = isMr ? 'परवानगी ब्लॉक आहे' : 'Permission Blocked';
      if (permBtn) {
        permBtn.className = 'btn btn-outline-danger btn-xs';
        permBtn.style.display = 'inline-flex';
      }
      if (testBtn) testBtn.style.display = 'none';
      return;
    }

    let isSubscribed = false;
    try {
      const reg = await getSWRegistrationSafe();
      if (reg && reg.pushManager) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          isSubscribed = true;
        }
      }
    } catch (e) {
      console.warn('Error reading push subscription:', e);
    }

    if (isSubscribed) {
      if (badge) {
        badge.textContent = isMr ? 'सक्रिय व सुरू' : 'Active & Subscribed';
        badge.style.background = '#dcfce7';
        badge.style.color = '#15803d';
      }
      if (checkbox) checkbox.checked = true;
      if (permBtnText) permBtnText.textContent = isMr ? 'पुश सूचना बंद करा' : 'Disable Push Notifications';
      if (permBtn) {
        permBtn.className = 'btn btn-outline-secondary btn-xs';
        permBtn.style.display = 'inline-flex';
      }
      if (testBtn) testBtn.style.display = 'inline-flex';
    } else {
      if (badge) {
        badge.textContent = isMr ? 'सदस्यता नाही' : 'Not Subscribed';
        badge.style.background = '#f1f5f9';
        badge.style.color = '#64748b';
      }
      if (checkbox) checkbox.checked = false;
      if (permBtnText) permBtnText.textContent = isMr ? 'थेट पुश सूचना सुरू करा' : 'Enable Real-time Push Alerts';
      if (permBtn) {
        permBtn.className = 'btn btn-outline-success btn-xs';
        permBtn.style.display = 'inline-flex';
      }
      if (testBtn) testBtn.style.display = 'none';
    }

    try {
      const st = await API.farmer.getPushStatus();
      if (st && st.success && deviceCountSpan) {
        if (st.devicesCount > 0) {
          deviceCountSpan.textContent = isMr
            ? `(${st.devicesCount} साधने जोडलेली)`
            : `(${st.devicesCount} device${st.devicesCount > 1 ? 's' : ''} connected)`;
          deviceCountSpan.style.display = 'inline';
        } else {
          deviceCountSpan.style.display = 'none';
        }
      }
    } catch (_) {}
  };

  /**
   * Request Push Permission after user clicks button or toggles ON
   */
  const requestPushPermissionFromUser = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      alert('This browser does not support Web Push notifications.');
      return;
    }

    try {
      const reg = await getSWRegistrationSafe();
      if (reg && reg.pushManager) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await unsubscribePushNotification();
          return;
        }
      }
    } catch (_) {}

    if (Notification.permission === 'denied') {
      const isMr = window.I18n && I18n.getLanguage() === 'mr';
      const msg = isMr
        ? 'ब्राउझरने नोटिफिकेशन्स ब्लॉक केले आहेत. कृपया ब्राउझर सेटिंग्जमधून परवानगी सुरू करा.'
        : 'Notifications are blocked in your browser site permissions. Please allow them in your browser settings.';
      if (window.App && typeof App.showToast === 'function') {
        App.showToast(msg, 'warning', 7000);
      } else {
        alert(msg);
      }
      return;
    }

    if (Notification.permission === 'granted') {
      await subscribePushNotification();
    } else {
      if (window.App && typeof App.openModal === 'function') {
        App.openModal('modal-push-permission-explainer');
      } else {
        const explainer = document.getElementById('modal-push-permission-explainer');
        if (explainer) {
          explainer.style.display = 'flex';
          explainer.classList.add('active');
        } else {
          await subscribePushNotification();
        }
      }
    }
  };

  const closePushExplainerModal = () => {
    if (window.App && typeof App.closeModal === 'function') {
      App.closeModal('modal-push-permission-explainer');
    } else {
      const explainer = document.getElementById('modal-push-permission-explainer');
      if (explainer) {
        explainer.classList.remove('active');
        explainer.style.display = 'none';
        document.body.style.overflow = '';
      }
    }
  };

  const confirmEnablePushPermission = async () => {
    closePushExplainerModal();
    await subscribePushNotification();
  };

  const subscribePushNotification = async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('Push notifications are not supported on this browser');
      }

      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        const isMr = window.I18n && I18n.getLanguage() === 'mr';
        if (window.App) {
          App.showToast(isMr ? 'सूचना परवानगी नाकारली गेली आहे.' : 'Notification permission was denied.', 'warning');
        }
        await syncPushSubscriptionUI();
        return;
      }

      const vapidRes = await API.farmer.getVapidPublicKey();
      if (!vapidRes || !vapidRes.publicKey) {
        throw new Error('VAPID public key not configured on server');
      }

      let reg = await getSWRegistrationSafe();
      if (!reg) {
        reg = await navigator.serviceWorker.register('/sw.js');
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidRes.publicKey),
        });
      }

      await API.farmer.pushSubscribe(sub);
      await syncPushSubscriptionUI();
      const isMr = window.I18n && I18n.getLanguage() === 'mr';
      if (window.App) {
        App.showToast(isMr ? 'पुश नोटिफिकेशन्स सुरू झाले! आता आपोआप हवामान इशारे मिळतील.' : 'Push notifications enabled successfully!', 'success');
      }
    } catch (err) {
      console.error('Failed to subscribe to push:', err);
      const errMsg = err.message || 'Failed to enable notifications';
      if (window.App && typeof App.showToast === 'function') {
        App.showToast(errMsg, 'error', 6000);
      } else {
        alert(errMsg);
      }
      await syncPushSubscriptionUI();
    }
  };

  const unsubscribePushNotification = async () => {
    try {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const reg = await getSWRegistrationSafe();
        if (reg && reg.pushManager) {
          const sub = await reg.pushManager.getSubscription();
          if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe();
            await API.farmer.pushUnsubscribe(endpoint);
          }
        }
      }
      await syncPushSubscriptionUI();
      const isMr = window.I18n && I18n.getLanguage() === 'mr';
      if (window.App) {
        App.showToast(isMr ? 'पुश नोटिफिकेशन्स बंद केले आहेत.' : 'Push notifications disabled.', 'info');
      }
    } catch (err) {
      console.error('Failed to unsubscribe:', err);
      await syncPushSubscriptionUI();
    }
  };

  const toggleBrowserPush = async (checked) => {
    if (checked) {
      await requestPushPermissionFromUser();
    } else {
      await unsubscribePushNotification();
    }
  };

  const sendTestPushAlert = async () => {
    const btn = document.getElementById('btn-test-push');
    const btnIcon = document.getElementById('btn-test-push-icon');
    const btnText = document.getElementById('btn-test-push-text');
    const feedback = document.getElementById('test-push-feedback');
    const isMr = window.I18n && I18n.getLanguage() === 'mr';

    // --- Show "Sending..." state ---
    if (btn) {
      btn.disabled = true;
      btn.style.opacity = '0.75';
    }
    if (btnIcon) btnIcon.className = 'fas fa-spinner fa-spin';
    if (btnText) btnText.textContent = isMr ? 'पाठवत आहे...' : 'Sending...';
    if (feedback) {
      feedback.style.display = 'none';
    }

    console.log('[TestPush] Send Test Rain Alert clicked – calling /api/farmer/weather/send-test-push');

    try {
      const res = await API.farmer.sendTestPush();

      console.log('[TestPush] API response:', res);

      if (res && res.success) {
        // --- Success feedback inside modal ---
        if (feedback) {
          feedback.style.display = 'flex';
          feedback.style.background = '#dcfce7';
          feedback.style.color = '#15803d';
          feedback.style.border = '1px solid #bbf7d0';
          feedback.innerHTML = `<i class="fas fa-circle-check"></i> ${
            isMr
              ? 'चाचणी पाऊस इशारा पाठवला! नोटिफिकेशन ट्रे किंवा डिव्हाइस तपासा.'
              : 'Test rain alert dispatched! Check your notification tray or device.'
          }`;
          // Auto-hide after 6 seconds
          setTimeout(() => { if (feedback) feedback.style.display = 'none'; }, 6000);
        }
        // Also show global toast (outside modal stacking context) with high z-index
        if (window.App && typeof App.showToast === 'function') {
          App.showToast(
            isMr
              ? 'चाचणी पाऊस इशारा पाठवला! नोटिफिकेशन ट्रे तपासा.'
              : 'Test rain alert sent! Check your notification tray.',
            'success',
            5000
          );
        }
      } else {
        // --- Failure feedback inside modal ---
        const msg = (res && res.message) || (isMr ? 'चाचणी नोटिफिकेशन पाठवता आले नाही.' : 'Could not dispatch test notification.');
        if (feedback) {
          feedback.style.display = 'flex';
          feedback.style.background = '#fef3c7';
          feedback.style.color = '#92400e';
          feedback.style.border = '1px solid #fde68a';
          feedback.innerHTML = `<i class="fas fa-triangle-exclamation"></i> ${msg}`;
          setTimeout(() => { if (feedback) feedback.style.display = 'none'; }, 8000);
        }
        if (window.App && typeof App.showToast === 'function') {
          App.showToast(msg, 'warning', 6000);
        }
      }
    } catch (err) {
      console.error('[TestPush] Error:', err);
      const errMsg = err.message || (isMr ? 'चाचणी पुश पाठवताना त्रुटी आली.' : 'Error sending test push notification.');
      // --- Error feedback inside modal ---
      if (feedback) {
        feedback.style.display = 'flex';
        feedback.style.background = '#fee2e2';
        feedback.style.color = '#b91c1c';
        feedback.style.border = '1px solid #fca5a5';
        feedback.innerHTML = `<i class="fas fa-circle-xmark"></i> ${errMsg}`;
        setTimeout(() => { if (feedback) feedback.style.display = 'none'; }, 8000);
      }
      if (window.App && typeof App.showToast === 'function') {
        App.showToast(errMsg, 'error', 6000);
      }
    } finally {
      // --- Restore button state ---
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = '';
      }
      if (btnIcon) btnIcon.className = 'fas fa-paper-plane';
      if (btnText) btnText.textContent = isMr ? 'चाचणी पाऊस इशारा पाठवा' : 'Send Test Rain Alert';
    }
  };

  // ==========================================
  // FARMER SIDEBAR PROFILE PHOTO UPLOAD & FRAMING
  // ==========================================
  const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  let selectedProfilePhotoFile = null;
  let selectedProfilePhotoPosition = 'center';

  const setProfilePhotoError = (msg) => {
    const errEl = document.getElementById('farmer-photo-error');
    if (!errEl) return;
    if (msg) {
      errEl.textContent = msg;
      errEl.style.display = 'block';
    } else {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }
  };

  const syncProfilePhotoPosButtons = (pos) => {
    const normalized = ['center', 'center 20%', 'center 75%', 'top', 'bottom'].includes(pos) ? pos : 'center';
    selectedProfilePhotoPosition = normalized;
    document.querySelectorAll('#modal-farmer-profile-photo .farmer-photo-pos-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pos === normalized);
    });
    const previewImg = document.getElementById('farmer-photo-preview-img');
    if (previewImg) {
      previewImg.style.objectPosition = normalized;
    }
  };

  const openProfilePhotoModal = () => {
    const user = (typeof App !== 'undefined' && App.getCurrentUser ? App.getCurrentUser() : null) || API.getUser() || {};
    selectedProfilePhotoFile = null;
    setProfilePhotoError('');

    const fileInput = document.getElementById('farmer-photo-file-input');
    if (fileInput) fileInput.value = '';

    const previewImg = document.getElementById('farmer-photo-preview-img');
    const sidebarImg = document.getElementById('farmer-sidebar-avatar-img');
    if (previewImg) {
      previewImg.onerror = () => {
        previewImg.onerror = null;
        previewImg.src = 'images/farmer-man.png';
        previewImg.style.objectPosition = 'center';
      };
      previewImg.src = (sidebarImg && sidebarImg.src) ? sidebarImg.src : 'images/farmer-man.png';
    }

    syncProfilePhotoPosButtons(user.avatarPosition || 'center');
    App.openModal('modal-farmer-profile-photo');
  };

  const bindProfilePhotoModalEvents = () => {
    const trigger = document.getElementById('farmer-avatar-trigger');
    if (trigger && !trigger.dataset.photoBound) {
      trigger.dataset.photoBound = '1';
      trigger.addEventListener('click', openProfilePhotoModal);
      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openProfilePhotoModal();
        }
      });
    }

    const fileInput = document.getElementById('farmer-photo-file-input');
    if (fileInput && !fileInput.dataset.photoBound) {
      fileInput.dataset.photoBound = '1';
      fileInput.addEventListener('change', (e) => {
        setProfilePhotoError('');
        const file = e.target.files && e.target.files[0];
        if (!file) {
          selectedProfilePhotoFile = null;
          return;
        }
        if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
          selectedProfilePhotoFile = null;
          fileInput.value = '';
          setProfilePhotoError('Invalid image format. Please choose a JPG, PNG, or WebP photo.');
          return;
        }
        if (file.size > MAX_PHOTO_BYTES) {
          selectedProfilePhotoFile = null;
          fileInput.value = '';
          setProfilePhotoError('Photo size must be 5 MB or less.');
          return;
        }

        selectedProfilePhotoFile = file;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const previewImg = document.getElementById('farmer-photo-preview-img');
          if (previewImg && ev.target && typeof ev.target.result === 'string') {
            previewImg.src = ev.target.result;
          }
        };
        reader.readAsDataURL(file);
      });
    }

    document.querySelectorAll('#modal-farmer-profile-photo .farmer-photo-pos-btn').forEach((btn) => {
      if (btn.dataset.photoBound) return;
      btn.dataset.photoBound = '1';
      btn.addEventListener('click', () => {
        syncProfilePhotoPosButtons(btn.dataset.pos || 'center');
      });
    });

    const form = document.getElementById('form-farmer-profile-photo');
    if (form && !form.dataset.photoBound) {
      form.dataset.photoBound = '1';
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        setProfilePhotoError('');
        const saveBtn = document.getElementById('btn-farmer-photo-save');
        if (saveBtn) saveBtn.disabled = true;

        try {
          let res;
          if (selectedProfilePhotoFile) {
            const formData = new FormData();
            formData.append('photo', selectedProfilePhotoFile);
            formData.append('avatarPosition', selectedProfilePhotoPosition);
            res = await API.farmer.uploadProfilePhoto(formData);
          } else {
            res = await API.farmer.updateProfilePhotoPosition(selectedProfilePhotoPosition);
          }

          const existingUser = (typeof App !== 'undefined' && App.getCurrentUser ? App.getCurrentUser() : null) || API.getUser() || {};
          const updatedUser = res.user
            ? { ...existingUser, ...res.user, role: existingUser.role || 'farmer' }
            : {
                ...existingUser,
                avatar: res.avatar !== undefined ? res.avatar : existingUser.avatar,
                avatarPosition: res.avatarPosition || selectedProfilePhotoPosition,
              };

          API.setUser(updatedUser);
          if (typeof App !== 'undefined' && App.renderFarmerAvatar) {
            await App.renderFarmerAvatar(updatedUser);
          }
          syncTopbarAvatar();
          selectedProfilePhotoFile = null;
          App.closeModal('modal-farmer-profile-photo');
          App.showToast('Profile photo updated successfully', 'success');
        } catch (err) {
          setProfilePhotoError(err.message || 'Failed to save profile photo');
        } finally {
          if (saveBtn) saveBtn.disabled = false;
        }
      });
    }

    const resetBtn = document.getElementById('btn-farmer-photo-reset');
    if (resetBtn && !resetBtn.dataset.photoBound) {
      resetBtn.dataset.photoBound = '1';
      resetBtn.addEventListener('click', async () => {
        setProfilePhotoError('');
        resetBtn.disabled = true;
        try {
          const res = await API.farmer.deleteProfilePhoto();
          const existingUser = (typeof App !== 'undefined' && App.getCurrentUser ? App.getCurrentUser() : null) || API.getUser() || {};
          const updatedUser = res.user
            ? { ...existingUser, ...res.user, role: existingUser.role || 'farmer' }
            : { ...existingUser, avatar: '', avatarPosition: 'center' };

          API.setUser(updatedUser);
          selectedProfilePhotoFile = null;
          syncProfilePhotoPosButtons('center');
          const previewImg = document.getElementById('farmer-photo-preview-img');
          if (previewImg) previewImg.src = 'images/farmer-man.png';
          if (typeof App !== 'undefined' && App.renderFarmerAvatar) {
            await App.renderFarmerAvatar(updatedUser);
          }
          syncTopbarAvatar();
          App.closeModal('modal-farmer-profile-photo');
          App.showToast('Profile photo reset to default', 'info');
        } catch (err) {
          setProfilePhotoError(err.message || 'Failed to reset profile photo');
        } finally {
          resetBtn.disabled = false;
        }
      });
    }
  };


  // =========================================================================
  // FARMER TOPBAR CONTROLLER (Dynamic Greeting, Date, Farm Switcher & Menus)
  // =========================================================================
  let topbarControlsBound = false;
  let sidebarAvatarObserver = null;

  const getHeaderUser = () => {
    if (typeof App !== 'undefined' && typeof App.getCurrentUser === 'function') {
      const u = App.getCurrentUser();
      if (u) return u;
    }
    return (typeof API !== 'undefined' && typeof API.getUser === 'function' ? API.getUser() : null) || {};
  };

  const syncTopbarAvatar = () => {
    const user = getHeaderUser();
    const sidebarImg = document.getElementById('farmer-sidebar-avatar-img');
    const topImg = document.getElementById('farmer-topbar-avatar-img');
    const topIconWrap = document.getElementById('farmer-topbar-avatar-letter');
    if (!topImg || !topIconWrap) return;

    const avatarPath = (user && typeof user.avatar === 'string') ? user.avatar.trim() : '';
    const hasCustomPhoto = Boolean(
      avatarPath &&
      (avatarPath.startsWith('/api/farmer/profile-photo/') ||
        avatarPath.startsWith('http://') ||
        avatarPath.startsWith('https://'))
    );

    if (hasCustomPhoto && sidebarImg && sidebarImg.style.display !== 'none' && sidebarImg.getAttribute('src')) {
      topImg.style.objectPosition = sidebarImg.style.objectPosition || 'center';
      topImg.style.display = 'block';
      topIconWrap.style.display = 'none';
      if (topImg.src !== sidebarImg.src) {
        topImg.src = sidebarImg.src;
      }
      return;
    }

    // Default clean green user silhouette matching reference header
    topImg.style.display = 'none';
    topIconWrap.style.display = 'inline-flex';
  };

  const syncTopbarGreetingAndDate = () => {
    const user = getHeaderUser();
    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : true;
    const greetingEl = document.getElementById('farmer-header-greeting');
    const dateEl = document.getElementById('farmer-header-date');
    const menuNameEl = document.getElementById('farmer-topbar-menu-name');
    const menuFarmEl = document.getElementById('farmer-topbar-menu-farm');

    const rawName = (user && user.name) ? String(user.name).trim() : '';
    if (greetingEl) {
      greetingEl.textContent = isMr ? 'नमस्कार, शेतकरी! 👋' : 'Hello, Farmer! 👋';
      if (rawName) greetingEl.title = rawName;
    }

    if (dateEl) {
      dateEl.textContent = new Date().toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }

    if (menuNameEl) menuNameEl.textContent = rawName || (isMr ? 'शेतकरी' : 'Farmer');
    if (menuFarmEl) menuFarmEl.textContent = (user && (user.farmName || user.email)) || '';

    const farmTopEl = document.getElementById('farmer-farm-name-top');
    if (farmTopEl && !selectedLocationId) {
      farmTopEl.textContent = (user && user.farmName) ? user.farmName : (window.I18n ? I18n.t('myFarm') : 'My Farm');
    }

    syncTopbarAvatar();
  };

  const closeAllTopbarDropdowns = (exceptMenuId = '') => {
    const pairs = [
      ['farmer-nav-dropdown-menu', 'farmer-nav-pill-btn'],
      ['farmer-farm-dropdown-menu', 'farmer-farm-selector-btn'],
      ['farmer-lang-menu', 'farmer-lang-btn'],
      ['farmer-profile-dropdown-menu', 'farmer-profile-menu-btn'],
    ];
    pairs.forEach(([menuId, triggerId]) => {
      if (menuId === exceptMenuId) return;
      const menu = document.getElementById(menuId);
      const trigger = document.getElementById(triggerId);
      if (menu) menu.style.display = 'none';
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    });
  };

  const toggleTopbarDropdown = (menuId, triggerId) => {
    const menu = document.getElementById(menuId);
    const trigger = document.getElementById(triggerId);
    if (!menu || !trigger) return;
    const willOpen = menu.style.display === 'none' || !menu.style.display;
    closeAllTopbarDropdowns(willOpen ? menuId : '');
    menu.style.display = willOpen ? 'block' : 'none';
    trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  };

  const renderTopbarFarmDropdownList = () => {
    const listEl = document.getElementById('farmer-farm-dropdown-list');
    if (!listEl) return;

    const user = getHeaderUser();
    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : true;
    const primaryName = (user && user.farmName) ? user.farmName : (isMr ? 'माझे शेत' : 'My Farm');
    const items = [
      {
        id: '__primary__',
        label: primaryName,
        sub: isMr ? 'मुख्य शेत' : 'Primary Farm',
        active: !selectedLocationId,
      },
    ];

    (currentFarmLocations || []).forEach((loc) => {
      const locName = loc.farmName || [loc.village, loc.taluka, loc.district].filter(Boolean).join(', ');
      if (!locName) return;
      items.push({
        id: String(loc._id),
        label: locName,
        sub: [loc.taluka, loc.district].filter(Boolean).join(', ') || (loc.isDefault ? (isMr ? 'डीफॉल्ट स्थान' : 'Default Plot') : ''),
        active: selectedLocationId && String(selectedLocationId) === String(loc._id),
      });
    });

    listEl.innerHTML = items.map((item) => `
      <button type="button" class="topbar-dropdown-item topbar-farm-option ${item.active ? 'is-active' : ''}" data-farm-id="${escapeHtml(item.id)}" role="menuitem">
        <i class="fas fa-seedling" aria-hidden="true"></i>
        <span style="display:flex;flex-direction:column;min-width:0;">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.label)}</span>
          ${item.sub ? `<small style="font-size:0.68rem;font-weight:500;color:#64748b;">${escapeHtml(item.sub)}</small>` : ''}
        </span>
        <i class="fas fa-check topbar-check-icon" aria-hidden="true"></i>
      </button>
    `).join('');

    listEl.querySelectorAll('.topbar-farm-option').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pickedId = btn.dataset.farmId;
        const pickedItem = items.find((it) => it.id === pickedId);
        const farmTopEl = document.getElementById('farmer-farm-name-top');

        if (pickedId === '__primary__') {
          selectedLocationId = null;
          if (farmTopEl) farmTopEl.textContent = primaryName;
        } else {
          selectedLocationId = pickedId;
          if (farmTopEl && pickedItem) farmTopEl.textContent = pickedItem.label;
          const weatherSelect = document.getElementById('weather-farm-location-select');
          if (weatherSelect) weatherSelect.value = pickedId;
        }

        renderTopbarFarmDropdownList();
        closeAllTopbarDropdowns();

        if (getActiveTab() === 'weather') {
          await loadWeather(false);
        } else {
          await loadActiveTab();
        }
      });
    });
  };

  const syncTopbarFarmDropdown = async () => {
    renderTopbarFarmDropdownList();
    try {
      const res = await API.farmer.getFarmLocations();
      if (res && Array.isArray(res.locations)) {
        currentFarmLocations = res.locations;
        renderTopbarFarmDropdownList();
      }
    } catch (_) {
      // Primary farm still stays cleanly selectable
    }
  };

  const bindTopbarControls = () => {
    if (topbarControlsBound) return;
    topbarControlsBound = true;

    const navPillBtn = document.getElementById('farmer-nav-pill-btn');
    if (navPillBtn) {
      navPillBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const activeTab = getActiveTab();
        document.querySelectorAll('#farmer-nav-dropdown-menu .topbar-tab-link').forEach((item) => {
          item.classList.toggle('is-active', item.dataset.navTab === activeTab);
        });
        toggleTopbarDropdown('farmer-nav-dropdown-menu', 'farmer-nav-pill-btn');
      });
    }

    document.querySelectorAll('#farmer-nav-dropdown-menu .topbar-tab-link').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextTab = btn.dataset.navTab;
        closeAllTopbarDropdowns();
        if (nextTab) switchTab(nextTab);
      });
    });

    const farmBtn = document.getElementById('farmer-farm-selector-btn');
    if (farmBtn) {
      farmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        renderTopbarFarmDropdownList();
        toggleTopbarDropdown('farmer-farm-dropdown-menu', 'farmer-farm-selector-btn');
      });
    }

    const manageFarmsBtn = document.getElementById('farmer-farm-manage-btn');
    if (manageFarmsBtn) {
      manageFarmsBtn.addEventListener('click', () => {
        closeAllTopbarDropdowns();
        openLocationModal();
      });
    }

    const langBtn = document.getElementById('farmer-lang-btn');
    if (langBtn) {
      langBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTopbarDropdown('farmer-lang-menu', 'farmer-lang-btn');
      });
    }

    document.querySelectorAll('.topbar-lang-option').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextLang = opt.dataset.lang;
        if (nextLang && typeof I18n !== 'undefined' && typeof I18n.setLanguage === 'function') {
          I18n.setLanguage(nextLang);
        }
        closeAllTopbarDropdowns();
      });
    });

    const profileBtn = document.getElementById('farmer-profile-menu-btn');
    if (profileBtn) {
      profileBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTopbarDropdown('farmer-profile-dropdown-menu', 'farmer-profile-menu-btn');
      });
    }

    const menuProfileBtn = document.getElementById('farmer-menu-profile-btn');
    if (menuProfileBtn) {
      menuProfileBtn.addEventListener('click', () => {
        closeAllTopbarDropdowns();
        openProfilePhotoModal();
      });
    }

    const menuSettingsBtn = document.getElementById('farmer-menu-settings-btn');
    if (menuSettingsBtn) {
      menuSettingsBtn.addEventListener('click', () => {
        closeAllTopbarDropdowns();
        openWeatherPreferencesModal();
      });
    }

    const offlinePill = document.getElementById('offline-status-pill');
    if (offlinePill) {
      offlinePill.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          App.openModal('modal-offline-sync-center');
        }
      });
    }

    const globalSearch = document.getElementById('farmer-global-search');
    const clearSearchBtn = document.getElementById('farmer-global-search-clear');
    if (globalSearch && clearSearchBtn) {
      globalSearch.addEventListener('input', () => {
        clearSearchBtn.style.display = globalSearch.value ? 'inline-flex' : 'none';
      });
      clearSearchBtn.addEventListener('click', () => {
        globalSearch.value = '';
        clearSearchBtn.style.display = 'none';
        globalSearch.dispatchEvent(new Event('input', { bubbles: true }));
        globalSearch.focus();
      });
    }

    const mobileSearchToggle = document.getElementById('farmer-mobile-search-toggle');
    const topbarEl = document.getElementById('farmer-topbar');
    if (mobileSearchToggle && topbarEl) {
      mobileSearchToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = topbarEl.classList.toggle('is-mobile-search-open');
        mobileSearchToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        if (isOpen && globalSearch) {
          setTimeout(() => globalSearch.focus(), 50);
        }
      });
    }

    document.addEventListener('click', (e) => {
      if (!e.target.closest || !e.target.closest('#farmer-topbar .topbar-dropdown')) {
        closeAllTopbarDropdowns();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllTopbarDropdowns();
      }
    });

    const sidebarImg = document.getElementById('farmer-sidebar-avatar-img');
    if (sidebarImg && typeof MutationObserver !== 'undefined' && !sidebarAvatarObserver) {
      sidebarAvatarObserver = new MutationObserver(() => syncTopbarAvatar());
      sidebarAvatarObserver.observe(sidebarImg, { attributes: true, attributeFilter: ['src', 'style'] });
    }

    if (window.I18n && typeof I18n.getLanguage === 'function') {
      const langLabel = document.getElementById('farmer-lang-label');
      const cur = I18n.getLanguage();
      if (langLabel) langLabel.textContent = cur === 'mr' ? 'मराठी' : 'English';
      document.querySelectorAll('.topbar-lang-option').forEach((opt) => {
        opt.classList.toggle('is-active', opt.dataset.lang === cur);
      });
    }
  };

  return {
    init,
    resetOverviewSessionState,
    loadSummary,
    openProfilePhotoModal,
    switchTab,
    openWorkerModal,
    openCropModal,
    openAttendanceModal,
    openAttendanceForWorker,
    openPaymentModal,
    openPaymentForWorker,
    openExpenseModal,
    openSaleModal,
    openScanReceiptModal,
    openReceiptViewer,
    downloadReceipt,
    openReviewModal,
    loadCorrectionsTable,
    editWorker,
    deleteWorker,
    promptArchiveWorker,
    reactivateWorker,
    openWorkerHistory,
    loadArchivedWorkers,
    loadWorkersGrid,
    editCrop,
    deleteCrop,
    deleteAttendance,
    deletePayment,
    deleteExpense,
    deleteSale,
    openInviteWorkerModal,
    searchWorkerByEmail,
    searchWorkers,
    clearSelectedWorker,
    selectWorkerForInvite,
    handleInviteWorkerSubmit,
    openConnectionsModal,
    approveConnection,
    rejectConnection,
    revokeWorkerAccess,
    reconnectWorkerAccess,
    loadReports,
    exportFarmReportExcel,
    exportFarmReportPDF,
    initCropDoctor,
    loadCropDoctorHistory,
    viewCropDoctorDetail,
    closeCropDoctorDetailModal,
    deleteCropDoctorRecord,
    resetCropDoctorUpload,
    handleCropDoctorLanguageSwitch,
    // Weather Module
    loadWeather,
    getSelectedLocationId: () => selectedLocationId,
    getActiveAlertLocationMode: () => activeAlertLocationMode,
    detectDeviceLocation,
    openLocationModal,
    closeLocationModal,
    onStateChange,
    onDistrictChange,
    onTalukaChange,
    saveFarmLocation,
    deleteFarmLocation,
    setDefaultFarmLocation,
    onFarmLocationSelected,
    openWeatherPreferencesModal,
    closeWeatherPreferencesModal,
    openNotificationCenter,
    saveWeatherPreferences,
    resetWeatherPreferences,
    setAlertLocationMode,
    setActiveSettingsTab,
    applyPreset,
    onSliderChange,
    onManualNumberChange,
    onToggleSwitch,
    toggleAdvancedSettings,
    refreshCurrentLocation,
    toggleBrowserPush,
    requestPushPermissionFromUser,
    confirmEnablePushPermission,
    closePushExplainerModal,
    sendTestPushAlert,
    filterCropAdvisories,
    selectLocationSuggestion,
    markNotificationRead,
    markAllNotificationsRead,
    refreshCurrentView: async () => {
      try {
        await loadSummary();
        await loadAttendanceTable();
        await loadExpensesTable();
        await loadSalesTable();
      } catch (e) {
        console.error('Refresh view error:', e);
      }
    },
  };
})();
