/**
 * Farm Ledger - Worker Dashboard Controller
 */
const WorkerDashboard = (() => {
  let workerChartInstance = null;
  let farmConnections = [];
  let currentActiveFarmerId = null;
  let eventsBound = false;

  const escapeHtml = (str) => {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const init = async () => {
    bindEvents();
    await loadWorkerInvitations();
    await loadFarmerConnections();
    await loadWorkerData();
  };

  const bindEvents = () => {
    if (eventsBound) return;
    eventsBound = true;
    // Worker navigation tabs
    document.querySelectorAll('.worker-nav-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const tab = e.currentTarget.dataset.tab;
        switchTab(tab);
      });
    });

    // Worker Live Sync Button
    const refreshBtn = document.getElementById('worker-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.classList.add('spin-anim');
        await loadWorkerInvitations();
        await loadFarmerConnections();
        await loadActiveTab();
        setTimeout(() => refreshBtn.classList.remove('spin-anim'), 600);
        App.showToast('Your attendance & wage balance synced with MongoDB', 'success');
      });
    }

    // Farm Switcher Dropdown Listener
    const farmSelect = document.getElementById('worker-farm-select');
    if (farmSelect) {
      farmSelect.addEventListener('change', async (e) => {
        const farmerId = e.target.value;
        if (farmerId && farmerId !== currentActiveFarmerId) {
          await switchFarmer(farmerId);
        }
      });
    }

    // Connect to Farm Modals
    const btnRequestFarm = document.getElementById('btn-worker-request-farm');
    if (btnRequestFarm) {
      btnRequestFarm.addEventListener('click', () => openRequestFarmModal());
    }

    const btnRequestFarmAlert = document.getElementById('btn-worker-request-farm-alert');
    if (btnRequestFarmAlert) {
      btnRequestFarmAlert.addEventListener('click', () => openRequestFarmModal());
    }

    const formRequestFarm = document.getElementById('form-worker-request-farm');
    if (formRequestFarm) {
      formRequestFarm.addEventListener('submit', handleRequestFarmSubmit);
    }

    // Attendance Filters
    const attStatusFilter = document.getElementById('worker-filter-att-status');
    if (attStatusFilter) attStatusFilter.addEventListener('change', loadWorkerAttendance);

    // Payments Filters
    const payModeFilter = document.getElementById('worker-filter-pay-mode');
    if (payModeFilter) payModeFilter.addEventListener('change', loadWorkerPayments);

    // Correction Requests
    const btnOpenCorrection = document.getElementById('btn-open-worker-correction');
    if (btnOpenCorrection) btnOpenCorrection.addEventListener('click', () => openCorrectionModal());

    const corrStatusFilter = document.getElementById('worker-filter-corr-status');
    if (corrStatusFilter) corrStatusFilter.addEventListener('change', loadWorkerCorrections);

    const corrTypeSelect = document.getElementById('modal-correction-type');
    if (corrTypeSelect) {
      corrTypeSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        const attFields = document.getElementById('correction-attendance-fields');
        const salFields = document.getElementById('correction-salary-fields');
        if (attFields) attFields.style.display = val === 'attendance' ? 'block' : 'none';
        if (salFields) salFields.style.display = val === 'salary' ? 'block' : 'none';
      });
    }

    const formCorrection = document.getElementById('form-modal-worker-correction');
    if (formCorrection) formCorrection.addEventListener('submit', handleCorrectionSubmit);

    window.addEventListener('languageChanged', async () => {
      if (!API.isAuthenticated() || API.getUserRole() !== 'worker') return;
      await loadFarmerConnections();
      await loadWorkerInvitations();
      await loadActiveTab();
      if (window.I18n && typeof I18n.applyTranslationsToDOM === 'function') {
        I18n.applyTranslationsToDOM();
      }
    });
  };

  const loadFarmerConnections = async () => {
    try {
      const res = await API.worker.getFarmers();
      farmConnections = res.connections || [];
      currentActiveFarmerId = res.activeFarmerId || API.worker.getSelectedFarmerId();

      const approved = res.approvedFarms || [];
      const pending = res.pendingFarms || [];
      const revoked = res.revokedFarms || [];

      const selectEl = document.getElementById('worker-farm-select');
      const chipsEl = document.getElementById('worker-farm-chips');
      const alertEl = document.getElementById('worker-no-farm-alert');
      const emailEl = document.getElementById('worker-alert-email');

      if (emailEl && App.currentUser) {
        emailEl.textContent = App.currentUser.email || '';
      }

      const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;

      if (approved.length === 0) {
        if (alertEl) alertEl.style.display = 'block';
        if (selectEl) {
          selectEl.innerHTML = `<option value="">${isMr ? 'कोणतेही मंजूर शेत नाही' : 'No Approved Farms'}</option>`;
          selectEl.disabled = true;
        }
        if (chipsEl) {
          chipsEl.innerHTML = `
            <div style="font-size:0.82rem; color:var(--slate-500); padding: 4px 8px;">
              ${pending.length > 0 ? `<i class="fas fa-clock text-warning"></i> ${pending.length} ${isMr ? 'प्रलंबित विनंत्या शेतकरी मंजुरीच्या प्रतीक्षेत' : 'pending connection request(s) awaiting farmer approval'}` : (isMr ? 'अद्याप कोणतेही शेत जोडलेले नाही. विनंती पाठवण्यासाठी "शेत जोडा" वर क्लिक करा.' : 'No farm connections yet. Click "Connect Farm" to send a request.')}
            </div>`;
        }
        return false;
      }

      if (alertEl) alertEl.style.display = 'none';

      // Ensure active farmer is one of the approved
      const hasActive = approved.some((c) => String(c.farmer._id) === String(currentActiveFarmerId));
      if (!hasActive && approved.length > 0) {
        currentActiveFarmerId = String(approved[0].farmer._id);
        API.worker.setSelectedFarmerId(currentActiveFarmerId);
      }

      // Populate Select
      if (selectEl) {
        selectEl.disabled = false;
        selectEl.innerHTML = approved
          .map((c) => {
            const f = c.farmer;
            const isSelected = String(f._id) === String(currentActiveFarmerId) ? 'selected' : '';
            return `<option value="${f._id}" ${isSelected}>${f.farmName || f.name} (${f.name}) - ₹${c.dailyWageRate}/${isMr ? 'दिवस' : 'day'}</option>`;
          })
          .join('');
      }

      // Populate Chips
      if (chipsEl) {
        let chipsHtml = approved
          .map((c) => {
            const f = c.farmer;
            const isActive = String(f._id) === String(currentActiveFarmerId);
            return `
              <div class="farm-chip ${isActive ? 'active' : ''}" data-farmer-id="${f._id}">
                <div class="farm-chip-thumb">
                  <img src="images/farm-aerial.jpg" alt="${f.farmName || f.name}">
                </div>
                <div class="farm-chip-info">
                  <div class="farm-chip-name">${f.farmName || f.name}</div>
                  <div class="farm-chip-loc">${f.farmLocation || f.location || f.address || (isMr ? 'गाव: कराड, जि: सातारा' : 'Village: Karad, Dist: Satara')}</div>
                </div>
                <div class="farm-chip-status">
                  <span class="dot"></span> ${isMr ? 'सक्रिय' : 'Active'}
                </div>
              </div>
            `;
          })
          .join('');

        if (pending.length > 0) {
          chipsHtml += pending
            .map((c) => `
              <div class="farm-chip" style="opacity:0.75; border-style:dashed; cursor:default;" title="${isMr ? 'मंजुरी प्रलंबित' : 'Pending Approval'}">
                <div class="farm-chip-thumb">
                  <img src="images/farm-aerial.jpg" alt="Pending Farm">
                </div>
                <div class="farm-chip-info">
                  <div class="farm-chip-name">${c.farmer?.farmName || c.farmer?.name || (isMr ? 'शेत' : 'Farm')}</div>
                  <div class="farm-chip-loc">${isMr ? 'शेतकरी मंजुरीच्या प्रतीक्षेत' : 'Awaiting Farmer Approval'}</div>
                </div>
                <span class="badge badge-warning" style="font-size:0.7rem;">${isMr ? 'प्रलंबित' : 'Pending'}</span>
              </div>
            `)
            .join('');
        }

        chipsEl.innerHTML = chipsHtml;

        // Bind chip click events
        chipsEl.querySelectorAll('.farm-chip[data-farmer-id]').forEach((chip) => {
          chip.addEventListener('click', async (e) => {
            const farmerId = chip.dataset.farmerId;
            if (farmerId && farmerId !== currentActiveFarmerId) {
              await switchFarmer(farmerId);
            }
          });
        });
      }

      return true;
    } catch (err) {
      console.error('Error loading farmer connections:', err);
      return false;
    }
  };

  const switchFarmer = async (farmerId) => {
    currentActiveFarmerId = farmerId;
    API.worker.setSelectedFarmerId(farmerId);
    App.showToast('Switching farm view...', 'info');

    // Update select dropdown
    const selectEl = document.getElementById('worker-farm-select');
    if (selectEl) selectEl.value = farmerId;

    // Update active chip classes
    document.querySelectorAll('.farm-chip[data-farmer-id]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.farmerId === farmerId);
    });

    await loadActiveTab();
  };

  const openRequestFarmModal = () => {
    const input = document.getElementById('request-farmer-email');
    const notes = document.getElementById('request-farm-notes');
    if (input) input.value = '';
    if (notes) notes.value = '';
    App.openModal('modal-worker-request-farm');
  };

  const handleRequestFarmSubmit = async (e) => {
    e.preventDefault();
    const farmerEmail = document.getElementById('request-farmer-email')?.value.trim();
    const notes = document.getElementById('request-farm-notes')?.value.trim();

    if (!farmerEmail) {
      App.showToast('Please enter the farmer email', 'warning');
      return;
    }

    try {
      const res = await API.worker.requestConnection(farmerEmail, notes);
      App.closeModal('modal-worker-request-farm');
      App.showToast(res.message || 'Connection request sent successfully!', 'success');
      await loadFarmerConnections();
    } catch (err) {
      App.showToast(err.message || 'Error sending request', 'error');
    }
  };

  const switchTab = (tabId) => {
    document.querySelectorAll('.worker-nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabId);
    });

    document.querySelectorAll('.worker-tab-pane').forEach((pane) => {
      pane.style.display = pane.id === `worker-tab-${tabId}` ? 'block' : 'none';
    });

    if (window.innerWidth <= 992) {
      const workerSidebar = document.getElementById('worker-sidebar');
      const workerMenuBtn = document.getElementById('worker-menu-toggle');
      const sidebarOverlay = document.getElementById('sidebar-overlay');
      if (workerSidebar) {
        workerSidebar.classList.remove('mobile-open', 'active');
      }
      if (workerMenuBtn) {
        workerMenuBtn.setAttribute('aria-expanded', 'false');
      }
      if (sidebarOverlay) {
        sidebarOverlay.classList.remove('active');
      }
    }

    loadActiveTab();
  };

  const getActiveTab = () => {
    const activeBtn = document.querySelector('.worker-nav-btn.active');
    return activeBtn ? activeBtn.dataset.tab : 'overview';
  };

  const loadActiveTab = async () => {
    const active = getActiveTab();
    if (active === 'overview') await loadWorkerData();
    else if (active === 'attendance') await loadWorkerAttendance();
    else if (active === 'payments') await loadWorkerPayments();
    else if (active === 'corrections') await loadWorkerCorrections();
    else if (active === 'settings') loadWorkerSettings();
    else if (active === 'help') loadWorkerHelp();
  };

  const loadWorkerSettings = () => {
    const user = (window.Auth && Auth.getUser) ? Auth.getUser() : null;
    const heroName = document.getElementById('worker-hero-name')?.textContent;
    const nameInput = document.getElementById('worker-settings-name');
    const emailInput = document.getElementById('worker-settings-email');
    if (nameInput) {
      if (user && user.name) nameInput.value = user.name;
      else if (heroName && heroName !== 'Worker Name') nameInput.value = heroName;
    }
    if (emailInput && user && user.email) {
      emailInput.value = user.email;
    }
    const langSelect = document.getElementById('worker-settings-lang');
    if (langSelect && window.I18n) {
      langSelect.value = I18n.getLanguage();
    }
  };

  const loadWorkerHelp = () => {
    const farmNameEl = document.getElementById('worker-help-farm-name');
    const heroFarm = document.getElementById('worker-hero-farm');
    if (farmNameEl && heroFarm) {
      farmNameEl.textContent = heroFarm.textContent.trim() || 'Current Connected Farm';
    }
  };

  const loadWorkerData = async () => {
    try {
      const res = await API.worker.getDashboard();
      const m = res.metrics || { totalEarned: 0, totalReceived: 0, pendingWages: 0, totalWorkdays: 0, totalHours: 0, overtimeDays: 0 };
      const w = res.worker || {};
      const f = res.farmInfo || null;

      const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);
      const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;

      // Populate Worker Hero Card
      const nameEl = document.getElementById('worker-hero-name');
      const specEl = document.getElementById('worker-hero-spec');
      const farmEl = document.getElementById('worker-hero-farm');
      const avatarEl = document.getElementById('worker-hero-avatar');

      if (nameEl && w.name) nameEl.textContent = w.name;
      if (specEl) specEl.textContent = `${w.specialization || t('workerSpecializationFallback', 'Farm Worker')} • ${t('dailyWageRateLabel', 'Daily Wage Rate')}: ₹${w.dailyWageRate || 0}/${isMr ? 'दिवस' : 'day'}`;
      if (farmEl) {
        if (f) {
          farmEl.innerHTML = `<i class="fas fa-tractor"></i> <strong>${escapeHtml(f.farmName)}</strong> (${escapeHtml(f.farmLocation || (isMr ? 'शेत' : 'Farm'))}) • ${isMr ? 'शेतकरी' : 'Farmer'}: <strong>${escapeHtml(f.farmerName)}</strong>`;
        } else {
          farmEl.innerHTML = `<i class="fas fa-tractor"></i> <em>${t('noApprovedFarmSelected', 'No approved farm selected')}</em>`;
        }
      }
      if (avatarEl && w.name) {
        avatarEl.textContent = w.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
      }

      // Populate Metric Cards
      document.getElementById('worker-kpi-earned').textContent = `₹${m.totalEarned.toLocaleString('en-IN')}`;
      document.getElementById('worker-kpi-received').textContent = `₹${m.totalReceived.toLocaleString('en-IN')}`;

      const pendingEl = document.getElementById('worker-kpi-pending');
      const pendingBox = document.getElementById('worker-pending-box');
      if (pendingEl) pendingEl.textContent = `₹${m.pendingWages.toLocaleString('en-IN')}`;
      if (pendingBox) {
        if (m.pendingWages > 0) pendingBox.classList.add('highlight');
        else pendingBox.classList.remove('highlight');
      }

      document.getElementById('worker-kpi-days').textContent = `${m.totalWorkdays} ${isMr ? 'दिवस' : 'Days'}`;
      document.getElementById('worker-kpi-hours').textContent = `${m.totalHours} ${isMr ? 'तास नोंदवले' : 'hrs logged'} (${m.overtimeDays} ${isMr ? 'ओव्हरटाईम' : 'overtime'})`;

      // Next Payment Expected card
      const nextPayEl = document.getElementById('worker-next-payment-val');
      if (nextPayEl) {
        nextPayEl.textContent = `₹${m.pendingWages.toLocaleString('en-IN')}`;
      }

      // Render Worker Monthly Chart
      renderWorkerChart(res.monthlyTrends);

      // Render Recent Attendance
      renderRecentAttendance(res.recentAttendance);

      // Render Recent Payments
      renderRecentPayments(res.recentPayments);

      if (window.I18n && typeof I18n.applyTranslationsToDOM === 'function') {
        I18n.applyTranslationsToDOM();
      }
    } catch (err) {
      console.error('Error loading worker dashboard:', err);
      if (err.message && err.message.includes('No approved farm connection')) {
        document.getElementById('worker-no-farm-alert').style.display = 'block';
      } else {
        App.showToast('Failed to load worker dashboard details', 'error');
      }
    }
  };

  const renderWorkerChart = (trends) => {
    const canvas = document.getElementById('chart-worker-trends');
    if (!canvas || !trends) return;

    if (workerChartInstance) {
      workerChartInstance.destroy();
    }

    const labels = trends.map((t) => t.label);
    const earnedData = trends.map((t) => t.earned);
    const receivedData = trends.map((t) => t.received);

    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    workerChartInstance = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: `${t('workerWagesEarned', 'Wage Earned')} (₹)`,
            data: earnedData,
            backgroundColor: 'rgba(16, 185, 129, 0.95)',
            borderColor: '#10b981',
            borderRadius: 6,
            borderWidth: 1,
            maxBarThickness: 36,
          },
          {
            label: `${t('workerPaymentsReceived', 'Payment Received')} (₹)`,
            data: receivedData,
            backgroundColor: 'rgba(59, 130, 246, 0.95)',
            borderColor: '#3b82f6',
            borderRadius: 6,
            borderWidth: 1,
            maxBarThickness: 36,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            backgroundColor: 'rgba(15, 23, 42, 0.92)',
            padding: 12,
            titleFont: { family: 'Plus Jakarta Sans', weight: '700', size: 13 },
            bodyFont: { family: 'Plus Jakarta Sans', size: 12 },
            cornerRadius: 8,
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ₹${ctx.parsed.y.toLocaleString('en-IN')}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              font: { family: 'Plus Jakarta Sans', weight: '600' },
              color: '#64748b',
              callback: (val) => `₹${val.toLocaleString('en-IN')}`,
            },
            grid: { color: 'rgba(226, 232, 240, 0.7)' },
          },
          x: {
            ticks: {
              font: { family: 'Plus Jakarta Sans', weight: '600' },
              color: '#475569',
            },
            grid: { display: false },
          },
        },
      },
    });
  };

  const renderRecentAttendance = (records) => {
    const tbody = document.getElementById('worker-recent-att-tbody');
    if (!tbody) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    if (!records || records.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px 20px; color:var(--wp-slate-500);"><i class="fas fa-calendar-xmark fa-2x" style="margin-bottom:8px; display:block; color:var(--wp-slate-400);"></i>${t('noAttendanceMarked', 'No attendance marked yet.')}</td></tr>`;
      return;
    }

    tbody.innerHTML = records
      .map((r) => {
        const dateStr = new Date(r.date).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });

        const statusLabel = window.I18n ? I18n.formatStatus(r.status) : r.status;
        let statusBadge = `<span class="status-pill-ref present"><span class="status-dot-mini"></span> ${statusLabel}</span>`;
        if (r.status === 'half_day') statusBadge = `<span class="status-pill-ref half_day"><span class="status-dot-mini"></span> ${statusLabel}</span>`;
        else if (r.status === 'overtime') statusBadge = `<span class="status-pill-ref overtime"><i class="fas fa-bolt" style="font-size:0.65rem;"></i> ${statusLabel}</span>`;
        else if (r.status === 'absent') statusBadge = `<span class="status-pill-ref absent"><span class="status-dot-mini"></span> ${statusLabel}</span>`;

        return `
          <tr>
            <td><strong>${dateStr}</strong></td>
            <td>${statusBadge}</td>
            <td><strong>${r.hoursWorked} ${isMr ? 'तास' : 'hrs'}</strong></td>
            <td><div><strong>${r.cropField || (isMr ? 'शेत' : 'Field')}</strong></div><div style="font-size:0.75rem; color:var(--wp-slate-500);">${r.activity || ''}</div></td>
            <td><strong style="color:var(--wp-green-700); font-size:1.02rem;">₹${r.dailyWage.toLocaleString('en-IN')}</strong></td>
          </tr>
        `;
      })
      .join('');
  };

  const renderRecentPayments = (records) => {
    const tbody = document.getElementById('worker-recent-pay-tbody');
    if (!tbody) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    if (!records || records.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:32px 20px; color:var(--wp-slate-500);"><i class="fas fa-receipt fa-2x" style="margin-bottom:8px; display:block; color:var(--wp-slate-400);"></i>${t('noPaymentsReceived', 'No payments received yet.')}</td></tr>`;
      return;
    }

    tbody.innerHTML = records
      .map((p) => {
        const dateStr = new Date(p.date).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });

        const modeLabel = window.I18n ? I18n.formatPaymentMode(p.paymentMode) : p.paymentMode;
        let modeBadge = `<span class="mode-badge-cash"><i class="fas fa-money-bill-wave"></i> ${modeLabel}</span>`;
        if (p.paymentMode === 'upi') {
          modeBadge = `<span class="mode-badge-upi"><i class="fas fa-mobile-screen"></i> ${modeLabel}</span>`;
        } else if (p.paymentMode === 'bank_transfer') {
          modeBadge = `<span class="mode-badge-bank"><i class="fas fa-building-columns"></i> ${modeLabel}</span>`;
        } else if (p.paymentMode === 'cheque') {
          modeBadge = `<span class="mode-badge-bank"><i class="fas fa-money-check"></i> ${modeLabel}</span>`;
        }

        return `
          <tr>
            <td><strong>${dateStr}</strong></td>
            <td><strong style="color:var(--wp-green-700); font-size:1.02rem;">₹${p.amount.toLocaleString('en-IN')}</strong></td>
            <td>${modeBadge}</td>
            <td><code style="background:#f1f5f9; padding:2px 6px; border-radius:4px; font-size:0.75rem; color:var(--wp-slate-600);">${p.referenceNumber || (isMr ? 'रोख पावती' : 'Cash Payout')}</code></td>
          </tr>
        `;
      })
      .join('');
  };

  // Full Attendance History
  const loadWorkerAttendance = async () => {
    const tbody = document.getElementById('worker-full-att-tbody');
    if (!tbody) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> ${t('loadingAttendanceLogs', 'Loading attendance logs...')}</td></tr>`;

    try {
      const status = document.getElementById('worker-filter-att-status')?.value || '';
      let query = status ? `?status=${status}` : '';

      const res = await API.worker.getAttendance(query);
      const records = res.attendance || [];

      // Update Tally badge
      document.getElementById('worker-att-days-tally').textContent = `${res.daysWorked || 0} ${isMr ? 'कामाचे दिवस' : 'Workdays'}`;
      document.getElementById('worker-att-earned-tally').textContent = `₹${(res.totalEarned || 0).toLocaleString('en-IN')}`;

      if (records.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:36px 20px; color:var(--wp-slate-500);"><i class="fas fa-calendar-xmark fa-2x" style="margin-bottom:8px; display:block; color:var(--wp-slate-400);"></i>${t('noRecordsMatchingFilters', 'No records found matching filters.')}</td></tr>`;
        return;
      }

      tbody.innerHTML = records
        .map((r) => {
          const dateStr = new Date(r.date).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          const statusLabel = window.I18n ? I18n.formatStatus(r.status) : r.status;
          let statusBadge = `<span class="badge badge-success"><i class="fas fa-circle-check"></i> ${statusLabel}</span>`;
          if (r.status === 'half_day') statusBadge = `<span class="badge badge-warning"><i class="fas fa-clock"></i> ${statusLabel}</span>`;
          else if (r.status === 'overtime') statusBadge = `<span class="badge badge-info"><i class="fas fa-bolt"></i> ${statusLabel}</span>`;
          else if (r.status === 'absent') statusBadge = `<span class="badge badge-danger"><i class="fas fa-circle-xmark"></i> ${statusLabel}</span>`;

          const isoDate = r.date ? new Date(r.date).toISOString().slice(0, 10) : '';

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>${statusBadge}</td>
              <td><strong>${r.hoursWorked} ${isMr ? 'तास' : 'hrs'}</strong></td>
              <td>₹${r.wageRate}</td>
              <td><strong style="color:var(--wp-forest-800, #065f46); font-size:1.05rem;">₹${r.dailyWage.toLocaleString('en-IN')}</strong></td>
              <td>
                <div>${r.cropField}</div>
                <div style="font-size:0.75rem; color:var(--wp-slate-500);">${r.activity}${r.notes ? ` • ${r.notes}` : ''}</div>
              </td>
              <td>
                <button class="btn btn-xs btn-outline-primary" onclick="WorkerDashboard.requestAttendanceCorrection('${r._id}', '${isoDate}', '${r.status}', ${r.hoursWorked})">
                  <i class="fas fa-edit"></i> <span>${t('requestCorrectionBtn', 'Request Correction')}</span>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');

      if (window.I18n && typeof I18n.applyTranslationsToDOM === 'function') {
        I18n.applyTranslationsToDOM();
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // Full Payment Receipts History
  const loadWorkerPayments = async () => {
    const tbody = document.getElementById('worker-full-pay-tbody');
    if (!tbody) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> ${t('loadingPaymentVouchers', 'Loading payment vouchers...')}</td></tr>`;

    try {
      const mode = document.getElementById('worker-filter-pay-mode')?.value || '';
      let query = mode ? `?paymentMode=${mode}` : '';

      const res = await API.worker.getPayments(query);
      const records = res.payments || [];

      // Update Tally badge
      document.getElementById('worker-pay-tally').textContent = `₹${(res.totalPaid || 0).toLocaleString('en-IN')}`;

      if (records.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:36px 20px; color:var(--wp-slate-500);"><i class="fas fa-receipt fa-2x" style="margin-bottom:8px; display:block; color:var(--wp-slate-400);"></i>${t('noPaymentsFound', 'No payment records found.')}</td></tr>`;
        return;
      }

      tbody.innerHTML = records
        .map((p) => {
          const dateStr = new Date(p.date).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });

          let modeBadgeClass = 'badge-secondary';
          let modeIcon = 'fa-money-bill-wave';
          if (p.paymentMode === 'upi') { modeBadgeClass = 'badge-primary'; modeIcon = 'fa-mobile-screen'; }
          else if (p.paymentMode === 'bank_transfer') { modeBadgeClass = 'badge-info'; modeIcon = 'fa-building-columns'; }
          else if (p.paymentMode === 'cash') { modeBadgeClass = 'badge-success'; modeIcon = 'fa-money-bill-wave'; }
          else if (p.paymentMode === 'cheque') { modeBadgeClass = 'badge-warning'; modeIcon = 'fa-money-check'; }

          const modeLabel = window.I18n ? I18n.formatPaymentMode(p.paymentMode) : p.paymentMode.toUpperCase();

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td><strong style="color:var(--wp-emerald-600, #059669); font-size:1.15rem;">₹${p.amount.toLocaleString('en-IN')}</strong></td>
              <td><span class="badge ${modeBadgeClass}"><i class="fas ${modeIcon}"></i> ${modeLabel}</span></td>
              <td><code>${escapeHtml(p.referenceNumber || (isMr ? 'पावती स्लिप' : 'Voucher Slip'))}</code></td>
              <td>${escapeHtml(p.notes || (isMr ? 'मजुरी जमा' : 'Wage Settlement'))}</td>
            </tr>
          `;
        })
        .join('');

      if (window.I18n && typeof I18n.applyTranslationsToDOM === 'function') {
        I18n.applyTranslationsToDOM();
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  // ==========================================
  // 4. WORKER CORRECTION REQUESTS
  // ==========================================
  const loadWorkerCorrections = async () => {
    const tbody = document.getElementById('worker-corrections-tbody');
    if (!tbody) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:30px;"><i class="fas fa-spinner fa-spin"></i> ${t('loadingCorrectionClaims', 'Loading correction claims...')}</td></tr>`;

    try {
      const status = document.getElementById('worker-filter-corr-status')?.value || '';
      const query = status ? `?status=${status}` : '';

      const res = await API.worker.getCorrections(query);
      const list = res.corrections || [];

      // Count tallies
      const total = list.length;
      const pending = list.filter((c) => c.status === 'pending').length;
      const approved = list.filter((c) => c.status === 'approved').length;
      const rejected = list.filter((c) => c.status === 'rejected').length;

      const elTotal = document.getElementById('worker-corr-total');
      const elPending = document.getElementById('worker-corr-pending');
      const elApproved = document.getElementById('worker-corr-approved');
      const elRejected = document.getElementById('worker-corr-rejected');
      const badgeNav = document.getElementById('nav-worker-corrections-badge');

      if (elTotal) elTotal.textContent = total;
      if (elPending) elPending.textContent = pending;
      if (elApproved) elApproved.textContent = approved;
      if (elRejected) elRejected.textContent = rejected;
      if (badgeNav) {
        badgeNav.textContent = pending;
        badgeNav.style.display = pending > 0 ? 'inline-block' : 'none';
      }

      if (list.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" style="text-align:center; padding:40px; color:var(--slate-500);">
              <i class="fas fa-clipboard-check fa-2x" style="margin-bottom:8px; display:block; color:var(--slate-400);"></i>
              ${t('noCorrectionsFoundDesc', 'No correction requests found. You can submit one using the button above.')}
            </td>
          </tr>`;
        return;
      }

      tbody.innerHTML = list
        .map((c) => {
          const dateStr = new Date(c.targetDate).toLocaleDateString(isMr ? 'mr-IN' : 'en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          });

          const typeBadge = c.requestType === 'attendance'
            ? `<span class="badge badge-primary"><i class="fas fa-calendar-check"></i> ${isMr ? 'हजेरी' : 'Attendance'}</span>`
            : `<span class="badge badge-warning"><i class="fas fa-coins"></i> ${isMr ? 'पगार/मजुरी' : 'Salary'}</span>`;

          const statusBadge = c.status === 'approved'
            ? `<span class="badge badge-success"><i class="fas fa-check-circle"></i> ${isMr ? 'मंजूर' : 'Approved'}</span>`
            : c.status === 'rejected'
            ? `<span class="badge badge-danger"><i class="fas fa-times-circle"></i> ${isMr ? 'नाकारले' : 'Rejected'}</span>`
            : `<span class="badge badge-warning"><i class="fas fa-clock"></i> ${isMr ? 'प्रलंबित पुनरावलोकन' : 'Pending Review'}</span>`;

          let currText = '';
          let reqText = '';

          if (c.requestType === 'attendance') {
            const currStatusText = c.currentStatus ? (window.I18n ? I18n.formatStatus(c.currentStatus) : c.currentStatus) : (isMr ? 'नोंद नाही' : 'Not Recorded');
            const reqStatusText = window.I18n ? I18n.formatStatus(c.requestedStatus) : c.requestedStatus;
            currText = c.currentStatus ? `${currStatusText} (${c.currentHours || 0} ${isMr ? 'तास' : 'hrs'})` : (isMr ? 'नोंद नाही' : 'Not Recorded');
            reqText = `<strong>${reqStatusText}</strong> (${c.requestedHours || 8} ${isMr ? 'तास' : 'hrs'})`;
          } else {
            currText = `₹${(c.currentAmount || 0).toLocaleString('en-IN')}`;
            reqText = `<strong style="color:var(--primary-700);">₹${(c.requestedAmount || 0).toLocaleString('en-IN')}</strong>`;
          }

          return `
            <tr>
              <td><strong>${dateStr}</strong></td>
              <td>${typeBadge}</td>
              <td style="color:var(--slate-600);">${currText}</td>
              <td>${reqText}</td>
              <td style="max-width:240px; font-size:0.84rem;">${escapeHtml(c.reason)}</td>
              <td>${statusBadge}</td>
              <td style="font-size:0.82rem; color:var(--slate-700); max-width:180px;">
                ${c.farmerRemarks ? escapeHtml(c.farmerRemarks) : `<em style="color:var(--slate-400);">${isMr ? 'पुनरावलोकनाची वाट पाहत आहे' : 'Awaiting review'}</em>`}
              </td>
            </tr>
          `;
        })
        .join('');

      if (window.I18n && typeof I18n.applyTranslationsToDOM === 'function') {
        I18n.applyTranslationsToDOM();
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-danger" style="text-align:center; padding:20px;">Error: ${err.message}</td></tr>`;
    }
  };

  const openCorrectionModal = (prefill = {}) => {
    const form = document.getElementById('form-modal-worker-correction');
    if (form) form.reset();

    const typeSelect = document.getElementById('modal-correction-type');
    const dateInput = document.getElementById('modal-correction-date');
    const attIdInput = document.getElementById('modal-correction-att-id');
    const currStatusSelect = document.getElementById('modal-correction-curr-status');
    const reqStatusSelect = document.getElementById('modal-correction-req-status');
    const reqHoursInput = document.getElementById('modal-correction-req-hours');

    if (typeSelect) typeSelect.value = prefill.type || 'attendance';
    if (dateInput) dateInput.value = prefill.date || new Date().toISOString().slice(0, 10);
    if (attIdInput) attIdInput.value = prefill.attendanceId || '';
    if (currStatusSelect && prefill.currentStatus) currStatusSelect.value = prefill.currentStatus;
    if (reqStatusSelect && prefill.requestedStatus) reqStatusSelect.value = prefill.requestedStatus;
    if (reqHoursInput && prefill.hours) reqHoursInput.value = prefill.hours;

    const attFields = document.getElementById('correction-attendance-fields');
    const salFields = document.getElementById('correction-salary-fields');
    if (attFields) attFields.style.display = (prefill.type || 'attendance') === 'attendance' ? 'block' : 'none';
    if (salFields) salFields.style.display = (prefill.type || 'attendance') === 'salary' ? 'block' : 'none';

    App.openModal('modal-worker-correction');
  };

  const requestAttendanceCorrection = (attId, date, status, hours) => {
    openCorrectionModal({
      type: 'attendance',
      attendanceId: attId,
      date: date || new Date().toISOString().slice(0, 10),
      currentStatus: status,
      requestedStatus: status === 'absent' ? 'present' : (status === 'half_day' ? 'present' : 'overtime'),
      hours: hours || 8,
    });
  };

  const handleCorrectionSubmit = async (e) => {
    e.preventDefault();
    const requestType = document.getElementById('modal-correction-type')?.value;
    const targetDate = document.getElementById('modal-correction-date')?.value;
    const attendanceId = document.getElementById('modal-correction-att-id')?.value || null;
    const reason = document.getElementById('modal-correction-reason')?.value.trim();

    if (!targetDate || !reason) {
      App.showToast('Please provide target date and reason', 'warning');
      return;
    }

    const payload = {
      requestType,
      targetDate,
      attendanceId,
      reason,
    };

    if (requestType === 'attendance') {
      payload.currentStatus = document.getElementById('modal-correction-curr-status')?.value || 'absent';
      payload.requestedStatus = document.getElementById('modal-correction-req-status')?.value || 'present';
      payload.requestedHours = document.getElementById('modal-correction-req-hours')?.value || 8;
    } else {
      payload.currentAmount = document.getElementById('modal-correction-curr-amount')?.value || 0;
      payload.requestedAmount = document.getElementById('modal-correction-req-amount')?.value || 0;
    }

    try {
      const res = await API.worker.createCorrection(payload);
      App.closeModal('modal-worker-correction');
      App.showToast(res.message || 'Correction request submitted successfully!', 'success');
      await loadWorkerCorrections();
    } catch (err) {
      App.showToast(err.message || 'Error submitting request', 'error');
    }
  };

  const loadWorkerInvitations = async () => {
    const cardEl = document.getElementById('worker-invitations-card');
    const listEl = document.getElementById('worker-invitations-list');
    const countEl = document.getElementById('worker-invitations-count');
    if (!cardEl || !listEl) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const t = (k, f) => (window.I18n ? I18n.t(k, f) : f);

    try {
      const res = await API.worker.getInvitations();
      const invitations = res.invitations || [];

      if (countEl) countEl.textContent = invitations.length;

      if (invitations.length === 0) {
        cardEl.style.display = 'none';
        listEl.innerHTML = '';
        return;
      }

      cardEl.style.display = 'block';
      listEl.innerHTML = invitations
        .map((inv) => {
          return `
            <div class="invitation-card">
              <div class="invitation-info">
                <h5><i class="fas fa-tractor text-primary"></i> ${inv.farmName} ${inv.farmLocation ? `(${inv.farmLocation})` : ''}</h5>
                <div class="invitation-meta">
                  <span><strong>${isMr ? 'शेतकरी:' : 'Farmer:'}</strong> ${inv.farmerName}</span>
                  <span class="invitation-rate"><i class="fas fa-money-bill-wave"></i> ₹${inv.dailyWageRate}/${isMr ? 'दिवस' : 'day'}</span>
                  <span><strong>${isMr ? 'भूमिका:' : 'Role:'}</strong> ${inv.specialization || (isMr ? 'शेतात कामगार' : 'General Labor')}</span>
                  ${inv.farmerPhone ? `<span><i class="fas fa-phone fa-xs"></i> ${inv.farmerPhone}</span>` : ''}
                </div>
                ${inv.notes ? `<div style="font-size:0.8rem; color:var(--slate-600); margin-top:6px; font-style:italic;">"${inv.notes}"</div>` : ''}
              </div>
              <div class="invitation-actions">
                <button type="button" class="btn btn-sm btn-success" onclick="WorkerDashboard.acceptInvitation('${inv.connectionId}', '${inv.farmName}')">
                  <i class="fas fa-check"></i> ${isMr ? 'निमंत्रण स्वीकारा' : 'Accept Invitation'}
                </button>
                <button type="button" class="btn btn-sm btn-outline-danger" onclick="WorkerDashboard.rejectInvitation('${inv.connectionId}', '${inv.farmName}')">
                  <i class="fas fa-times"></i> ${isMr ? 'नाकारा' : 'Reject'}
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      console.error('Error loading worker invitations:', err);
    }
  };

  const acceptInvitation = async (connectionId, farmName) => {
    try {
      const res = await API.worker.acceptInvitation(connectionId);
      const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
      App.showToast(res.message || (isMr ? `निमंत्रण स्वीकारले! ${farmName} शी जोडले गेले.` : `Invitation accepted! Connected to ${farmName}.`), 'success');
      await loadWorkerInvitations();
      await loadFarmerConnections();
      await loadWorkerData();
    } catch (err) {
      App.showToast(err.message || 'Error accepting invitation', 'error');
    }
  };

  const rejectInvitation = async (connectionId, farmName) => {
    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    if (!confirm(isMr ? `तुम्हाला खात्री आहे का की तुम्ही "${farmName}" कडून आलेले निमंत्रण नाकारू इच्छिता?` : `Are you sure you want to decline the invitation from "${farmName}"?`)) return;

    try {
      const res = await API.worker.rejectInvitation(connectionId);
      App.showToast(res.message || (isMr ? `${farmName} कडून आलेले निमंत्रण नाकारले.` : `Invitation from ${farmName} declined.`), 'info');
      await loadWorkerInvitations();
    } catch (err) {
      App.showToast(err.message || 'Error rejecting invitation', 'error');
    }
  };

  return {
    init,
    loadWorkerData,
    switchTab,
    openCorrectionModal,
    requestAttendanceCorrection,
    loadWorkerCorrections,
    loadWorkerInvitations,
    acceptInvitation,
    rejectInvitation,
  };
})();
