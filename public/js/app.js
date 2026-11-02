/**
 * Farm Ledger - Core Application Orchestrator
 */
const App = (() => {
  let currentUser = null;

  const init = async () => {
    if (window.I18n) I18n.init();
    bindGlobalEvents();
    await handleAuthStateChange();
  };

  const bindGlobalEvents = () => {
    // Logout buttons
    document.querySelectorAll('.btn-logout').forEach((btn) => {
      btn.addEventListener('click', () => Auth.logout());
    });

    // Mobile sidebar toggle and overlay elements
    const farmerMenuBtn = document.getElementById('farmer-menu-toggle');
    const workerMenuBtn = document.getElementById('worker-menu-toggle');
    const farmerSidebar = document.getElementById('farmer-sidebar');
    const workerSidebar = document.getElementById('worker-sidebar');
    const sidebarOverlay = document.getElementById('sidebar-overlay');

    const closeMobileSidebar = () => {
      if (farmerSidebar) {
        farmerSidebar.classList.remove('mobile-open', 'active');
        if (farmerMenuBtn) farmerMenuBtn.setAttribute('aria-expanded', 'false');
      }
      if (workerSidebar) {
        workerSidebar.classList.remove('mobile-open', 'active');
        if (workerMenuBtn) workerMenuBtn.setAttribute('aria-expanded', 'false');
      }
      if (sidebarOverlay) sidebarOverlay.classList.remove('active');
    };

    if (farmerMenuBtn && farmerSidebar) {
      farmerMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = farmerSidebar.classList.toggle('mobile-open');
        farmerSidebar.classList.toggle('active', isOpen);
        farmerMenuBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        if (sidebarOverlay) sidebarOverlay.classList.toggle('active', isOpen);
      });
    }

    if (workerMenuBtn && workerSidebar) {
      workerMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = workerSidebar.classList.toggle('mobile-open');
        workerSidebar.classList.toggle('active', isOpen);
        workerMenuBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        if (sidebarOverlay) sidebarOverlay.classList.toggle('active', isOpen);
      });
    }

    const workerSidebarCloseBtn = document.getElementById('worker-sidebar-close');
    if (workerSidebarCloseBtn) {
      workerSidebarCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMobileSidebar();
      });
    }

    if (sidebarOverlay) {
      sidebarOverlay.addEventListener('click', () => {
        closeMobileSidebar();
      });
    }

    // Auto-close sidebar on mobile when a nav item is clicked
    document.querySelectorAll('.sidebar-nav .nav-link').forEach((link) => {
      link.addEventListener('click', () => {
        if (window.innerWidth <= 992) {
          closeMobileSidebar();
        }
      });
    });

    // Close sidebar when clicking outside on mobile
    document.addEventListener('click', (e) => {
      if (window.innerWidth <= 992) {
        if (farmerSidebar && (farmerSidebar.classList.contains('mobile-open') || farmerSidebar.classList.contains('active')) && !farmerSidebar.contains(e.target) && !farmerMenuBtn.contains(e.target)) {
          closeMobileSidebar();
        }
        if (workerSidebar && (workerSidebar.classList.contains('mobile-open') || workerSidebar.classList.contains('active')) && !workerSidebar.contains(e.target) && !workerMenuBtn.contains(e.target)) {
          closeMobileSidebar();
        }
      }
    });

    // Language Toggle Buttons are bound via I18n.init() safely

    // Global Modal Backdrop Click / Close Button handling
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          closeModal(backdrop.id);
        }
      });
    });

    document.querySelectorAll('.modal-close-btn, .btn-modal-cancel').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const modal = e.target.closest('.modal-backdrop');
        if (modal) closeModal(modal.id);
      });
    });

    // Global Seed Demo Data Button
    document.querySelectorAll('.btn-trigger-seed').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('This will populate the MongoDB database with realistic farm demo data (Farmer, Workers, Attendance logs, Expenses & Sales). Proceed?')) {
          return;
        }

        try {
          btn.disabled = true;
          const oldText = btn.innerHTML;
          btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Seeding MongoDB...';

          const res = await API.seedDemoData();
          showToast(res.message || 'Demo data generated!', 'success');

          // If currently authenticated, reload data
          if (API.isAuthenticated()) {
            await handleAuthStateChange();
          }
        } catch (err) {
          showToast(err.message || 'Seeding failed', 'error');
        } finally {
          btn.disabled = false;
          btn.innerHTML = '<i class="fas fa-database"></i> Seed Demo Data';
        }
      });
    });

    // Listen for Auth Expired event
    window.addEventListener('auth:expired', () => {
      showToast('Your session has expired. Please sign in again.', 'warning');
      handleAuthStateChange();
    });

    // Listen for Language Change to update welcome greeting dynamically
    window.addEventListener('languageChanged', () => {
      if (activeGoogleWelcomeUser) {
        updateGoogleWelcomeText(activeGoogleWelcomeUser);
      }
    });

    // Initialize Auth UI
    Auth.init();
  };

  const renderUserRoleDashboard = async (user) => {
    const authWrapper = document.getElementById('view-auth');
    const farmerWrapper = document.getElementById('view-farmer');
    const workerWrapper = document.getElementById('view-worker');

    if (authWrapper) authWrapper.style.display = 'none';

    if (user.role === 'farmer') {
      if (farmerWrapper) farmerWrapper.style.display = 'flex';
      if (workerWrapper) workerWrapper.style.display = 'none';

      // Update Farmer sidebar user snippet
      const nameEl = document.getElementById('farmer-user-name');
      const farmNameEl = document.getElementById('farmer-farm-name');
      const avatarEl = document.getElementById('farmer-avatar-letter');

      if (nameEl) nameEl.textContent = user.name;
      if (farmNameEl) farmNameEl.textContent = user.farmName || 'My Farm';
      const farmTopEl = document.getElementById('farmer-farm-name-top');
      if (farmTopEl) farmTopEl.textContent = user.farmName || 'My Farm';
      if (avatarEl) avatarEl.textContent = (user.name && user.name[0]) ? user.name[0].toUpperCase() : 'F';

      await FarmerDashboard.init();
    } else if (user.role === 'worker') {
      if (farmerWrapper) farmerWrapper.style.display = 'none';
      if (workerWrapper) workerWrapper.style.display = 'flex';

      // Update Worker sidebar user snippet
      const nameEl = document.getElementById('worker-user-name');
      const avatarEl = document.getElementById('worker-avatar-letter');

      if (nameEl) nameEl.textContent = user.name;
      if (avatarEl) avatarEl.textContent = (user.name && user.name[0]) ? user.name[0].toUpperCase() : 'W';

      await WorkerDashboard.init();
    }

    if (window.I18n) I18n.applyTranslationsToDOM();
    if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
    checkAndShowGoogleWelcome(user);
  };

  const handleAuthStateChange = async () => {
    const authWrapper = document.getElementById('view-auth');
    const farmerWrapper = document.getElementById('view-farmer');
    const workerWrapper = document.getElementById('view-worker');

    if (!API.isAuthenticated()) {
      currentUser = null;
      dismissGoogleWelcome();
      activeGoogleWelcomeUser = null;
      document.documentElement.classList.remove('is-authenticated');
      if (authWrapper) authWrapper.style.display = 'flex';
      if (farmerWrapper) farmerWrapper.style.display = 'none';
      if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.I18n) I18n.applyTranslationsToDOM();
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
      return;
    }

    // Immediately render with cached user if present so refresh is instant and seamless
    const cachedUser = API.getUser();
    if (cachedUser && cachedUser.role) {
      currentUser = cachedUser;
      document.documentElement.classList.add('is-authenticated');
      await renderUserRoleDashboard(currentUser);
    }

    try {
      // Validate token with backend in background
      const res = await API.auth.me();
      currentUser = res.user;
      API.setUser(currentUser);
      document.documentElement.classList.add('is-authenticated');

      // If no cached user was present, render now
      if (!cachedUser || !cachedUser.role) {
        await renderUserRoleDashboard(currentUser);
      }
    } catch (err) {
      console.warn('Session verification notice:', err);
      // ONLY clear auth and force logout if backend explicitly returned 401 Unauthorized
      if (err.status === 401) {
        API.clearAuth();
        currentUser = null;
        document.documentElement.classList.remove('is-authenticated');
        if (authWrapper) authWrapper.style.display = 'flex';
        if (farmerWrapper) farmerWrapper.style.display = 'none';
        if (workerWrapper) workerWrapper.style.display = 'none';
        showToast('Your session has expired. Please sign in again.', 'warning');
      }
    }
  };

  // Toast Notification System
  const showToast = (message, type = 'info', duration = 3800) => {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    const icons = {
      success: 'fa-circle-check',
      error: 'fa-circle-xmark',
      warning: 'fa-triangle-exclamation',
      info: 'fa-circle-info',
    };

    const titles = {
      success: 'Success',
      error: 'Notice',
      warning: 'Attention',
      info: 'Information',
    };

    toast.innerHTML = `
      <div class="toast-icon text-${type}">
        <i class="fas ${icons[type] || 'fa-bell'}"></i>
      </div>
      <div class="toast-content">
        <div class="toast-title">${titles[type] || 'Notice'}</div>
        <div class="toast-message">${message}</div>
      </div>
      <button class="toast-close">&times;</button>
    `;

    container.appendChild(toast);

    const closeBtn = toast.querySelector('.toast-close');
    closeBtn.addEventListener('click', () => removeToast(toast));

    const autoTimer = setTimeout(() => {
      removeToast(toast);
    }, duration);

    function removeToast(el) {
      clearTimeout(autoTimer);
      el.style.opacity = '0';
      el.style.transform = 'translateX(40px)';
      setTimeout(() => el.remove(), 250);
    }
  };

  // Modal Dialog Utilities
  const openModal = (modalId) => {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.style.display = 'flex';
      // Force reflow for smooth transition
      void modal.offsetWidth;
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    }
  };

  const closeModal = (modalId) => {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('active');
      modal.style.display = 'none';
      document.body.style.overflow = '';
    }
  };

  // =========================================================================
  // Personalized Google Welcome Banner Controller
  // =========================================================================
  let activeGoogleWelcomeUser = null;
  let googleWelcomeTimer = null;

  const getFirstName = (fullName) => {
    if (!fullName) return '';
    const trimmed = fullName.trim();
    return trimmed.split(/\s+/)[0] || trimmed;
  };

  const checkAndShowGoogleWelcome = (user) => {
    try {
      const pendingRaw = sessionStorage.getItem('farm_ledger_google_welcome_pending');
      if (!pendingRaw) return;

      // Consume the flag immediately so refresh never shows it again
      sessionStorage.removeItem('farm_ledger_google_welcome_pending');

      const pending = JSON.parse(pendingRaw);
      const targetUser = { ...pending, ...(user || {}) };
      showGoogleWelcomeBanner(targetUser);
    } catch (e) {
      console.warn('Error checking Google welcome greeting:', e);
    }
  };

  const showGoogleWelcomeBanner = (user) => {
    if (!user) return;
    activeGoogleWelcomeUser = user;

    const banner = document.getElementById('google-welcome-banner');
    const avatarEl = document.getElementById('google-welcome-avatar');
    const titleEl = document.getElementById('google-welcome-title');

    if (!banner || !titleEl) return;

    // Set Avatar (Profile image or stylized letter)
    if (avatarEl) {
      if (user.avatar) {
        avatarEl.innerHTML = `<img src="${user.avatar}" alt="${user.name}" onerror="this.parentElement.textContent='🌱'">`;
      } else {
        const initial = user.name ? user.name[0].toUpperCase() : '🌱';
        avatarEl.textContent = initial;
      }
    }

    // Set text according to current language
    updateGoogleWelcomeText(user);

    // Show banner with slide-down animation
    if (googleWelcomeTimer) {
      clearTimeout(googleWelcomeTimer);
      googleWelcomeTimer = null;
    }

    banner.classList.remove('hide');
    banner.style.display = 'block';

    // Auto-dismiss after 6.5 seconds
    googleWelcomeTimer = setTimeout(() => {
      dismissGoogleWelcome();
    }, 6500);
  };

  const updateGoogleWelcomeText = (user) => {
    const targetUser = user || activeGoogleWelcomeUser;
    if (!targetUser) return;

    const titleEl = document.getElementById('google-welcome-title');
    const subtitleEl = document.getElementById('google-welcome-subtitle');
    if (!titleEl || !subtitleEl) return;

    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;
    const firstName = getFirstName(targetUser.name);

    if (isMr) {
      titleEl.textContent = `नमस्कार ${firstName}! Farm Ledger मध्ये तुमचे स्वागत आहे. 🌱`;
      subtitleEl.textContent = targetUser.role === 'worker'
        ? 'Google सह यशस्वीरित्या प्रमाणीकृत • कामगार पोर्टल डॅशबोर्ड'
        : 'Google सह यशस्वीरित्या प्रमाणीकृत • शेतकरी प्रशासक डॅशबोर्ड';
    } else {
      titleEl.textContent = `Welcome, ${firstName}! We're glad to have you back. 🌱`;
      subtitleEl.textContent = targetUser.role === 'worker'
        ? 'Authenticated with Google • Worker Portal Dashboard'
        : 'Authenticated with Google • Farmer Admin Dashboard';
    }
  };

  const dismissGoogleWelcome = () => {
    const banner = document.getElementById('google-welcome-banner');
    if (!banner) return;
    if (googleWelcomeTimer) {
      clearTimeout(googleWelcomeTimer);
      googleWelcomeTimer = null;
    }
    banner.classList.add('hide');
    setTimeout(() => {
      banner.style.display = 'none';
      banner.classList.remove('hide');
    }, 350);
  };

  return {
    init,
    handleAuthStateChange,
    showToast,
    openModal,
    closeModal,
    showGoogleWelcomeBanner,
    dismissGoogleWelcome,
    getCurrentUser: () => currentUser,
  };
})();

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
