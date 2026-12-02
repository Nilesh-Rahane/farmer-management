/**
 * Farm Ledger - Core Application Orchestrator
 */
const App = (() => {
  let currentUser = null;
  let renderedRole = null;

  const getDashboardRouteForRole = (role) => {
    if (role === 'farmer') return '#/farmer-dashboard';
    if (role === 'worker') return '#/worker-dashboard';
    if (role === 'select-role') return '#/select-role';
    return '#/login';
  };

  const detectRequestedPortalFromUrl = () => {
    const path = (window.location.pathname || '').toLowerCase();
    const hash = (window.location.hash || '').toLowerCase();
    const search = (window.location.search || '').toLowerCase();

    if (
      path.includes('worker') ||
      hash.includes('worker') ||
      search.includes('portal=worker') ||
      search.includes('role=worker')
    ) {
      return 'worker';
    }
    if (
      path.includes('farmer') ||
      hash.includes('farmer') ||
      search.includes('portal=farmer') ||
      search.includes('role=farmer')
    ) {
      return 'farmer';
    }
    return null;
  };

  const enforceRoleRoute = (actualRole, { notifyOnRedirect = false } = {}) => {
    if (actualRole !== 'farmer' && actualRole !== 'worker') return;
    const expectedHash = getDashboardRouteForRole(actualRole);
    const requestedPortal = detectRequestedPortalFromUrl();
    const wrongPortalAccessed = requestedPortal && requestedPortal !== actualRole;

    const currentPath = window.location.pathname || '/';
    const currentHash = window.location.hash || '';
    const needsCanonicalUrl = currentPath !== '/' || currentHash !== expectedHash;

    if (needsCanonicalUrl) {
      if (window.history && typeof window.history.replaceState === 'function') {
        if (currentPath === '/' && currentHash === '#/select-role' && !wrongPortalAccessed) {
          window.history.pushState(null, '', `/${expectedHash}`);
        } else {
          window.history.replaceState(null, '', `/${expectedHash}`);
        }
      } else {
        window.location.hash = expectedHash;
      }
    }

    if (wrongPortalAccessed && notifyOnRedirect) {
      const targetLabel = actualRole === 'worker' ? 'Worker Dashboard' : 'Farmer Dashboard';
      showToast(`Redirected to your ${targetLabel}.`, 'info');
    }
  };

  const switchRole = async (chosenRole) => {
    if (chosenRole !== 'farmer' && chosenRole !== 'worker') return;
    const res = await API.auth.switchRole(chosenRole);
    API.setToken(res.token);
    API.setUser(res.user);
    if (chosenRole === 'farmer') {
      localStorage.removeItem('farm_ledger_selected_farmer');
    }
    showToast(res.message || 'Switched role successfully!', 'success');
    await handleAuthStateChange();
  };

  const openRoleSelection = async () => {
    const allowedRoles = (currentUser && Array.isArray(currentUser.roles)) ? currentUser.roles : [];
    if (allowedRoles.length <= 1 || !currentUser) return;
    const pendingUser = {
      ...currentUser,
      role: null,
      activeRole: null,
      requiresRoleSelection: true,
    };
    currentUser = pendingUser;
    await renderUserRoleDashboard(pendingUser);
  };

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
      renderedRole = null;
      showToast('Your session has expired. Please sign in again.', 'warning');
      handleAuthStateChange();
    });

    // Role Selection buttons for Dual-Role accounts
    document.querySelectorAll('[data-select-role]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const chosenRole = btn.dataset.selectRole;
        if (chosenRole !== 'farmer' && chosenRole !== 'worker') return;
        const origHtml = btn.innerHTML;
        try {
          btn.disabled = true;
          await switchRole(chosenRole);
        } catch (err) {
          showToast(err.message || 'Unable to switch portal role', 'error');
        } finally {
          btn.disabled = false;
          btn.innerHTML = origHtml;
        }
      });
    });

    // Enforce role-based dashboard URL protection on manual hash/URL changes
    const handleRouteGuard = () => {
      if (!API.isAuthenticated()) return;
      const hash = (window.location.hash || '').toLowerCase();
      const userRoles = (currentUser && Array.isArray(currentUser.roles)) ? currentUser.roles : [];

      if (hash === '#/select-role' && userRoles.length > 1) {
        openRoleSelection();
        return;
      }

      if (currentUser && (currentUser.requiresRoleSelection || (userRoles.length > 1 && !currentUser.role))) {
        if (window.location.hash !== '#/select-role') {
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', '/#/select-role');
          } else {
            window.location.hash = '#/select-role';
          }
        }
        return;
      }
      const role = (currentUser && currentUser.role) || API.getUserRole();
      if (role === 'farmer' || role === 'worker') {
        const requested = detectRequestedPortalFromUrl();
        if ((requested && requested !== role) || (hash === '#/select-role' && userRoles.length <= 1)) {
          enforceRoleRoute(role, { notifyOnRedirect: true });
          if (renderedRole !== role && currentUser) {
            renderUserRoleDashboard(currentUser);
          }
        }
      }
    };
    window.addEventListener('hashchange', handleRouteGuard);
    window.addEventListener('popstate', handleRouteGuard);

    // Listen for Language Change to update welcome greeting dynamically
    window.addEventListener('languageChanged', () => {
      if (activeGoogleWelcomeUser) {
        updateGoogleWelcomeText(activeGoogleWelcomeUser);
      }
    });

    // Initialize Auth UI
    Auth.init();
  };

  let activeFarmerAvatarBlobUrl = null;
  let farmerAvatarRenderGeneration = 0;
  const DEFAULT_FARMER_AVATAR = 'images/farmer-man.png';
  const ALLOWED_AVATAR_POSITIONS = new Set(['center', 'center 20%', 'center 75%', 'top', 'bottom']);

  const revokeFarmerAvatarBlobUrl = () => {
    if (activeFarmerAvatarBlobUrl) {
      try {
        URL.revokeObjectURL(activeFarmerAvatarBlobUrl);
      } catch (e) {
        // Ignore invalid blob URL cleanup errors
      }
      activeFarmerAvatarBlobUrl = null;
    }
  };

  const renderFarmerAvatar = async (user) => {
    const gen = ++farmerAvatarRenderGeneration;
    if (user && currentUser && (!user.id || !currentUser.id || String(user.id) === String(currentUser.id))) {
      currentUser = {
        ...currentUser,
        avatar: user.avatar !== undefined ? user.avatar : (currentUser.avatar || ''),
        avatarPosition: user.avatarPosition || currentUser.avatarPosition || 'center',
      };
    }
    const imgEl = document.getElementById('farmer-sidebar-avatar-img');
    const letterEl = document.getElementById('farmer-avatar-letter');
    if (!imgEl) return;

    const initial = (user && user.name && user.name[0]) ? user.name[0].toUpperCase() : 'F';
    if (letterEl) letterEl.textContent = initial;

    const pos = (user && ALLOWED_AVATAR_POSITIONS.has(user.avatarPosition)) ? user.avatarPosition : 'center';
    imgEl.style.objectPosition = pos;
    imgEl.style.display = 'block';
    if (letterEl) letterEl.style.display = 'none';
    delete imgEl.dataset.fallbackApplied;

    imgEl.onerror = () => {
      if (!imgEl.dataset.fallbackApplied && imgEl.getAttribute('src') !== DEFAULT_FARMER_AVATAR) {
        imgEl.dataset.fallbackApplied = '1';
        imgEl.style.objectPosition = 'center';
        imgEl.src = DEFAULT_FARMER_AVATAR;
      } else {
        imgEl.style.display = 'none';
        if (letterEl) letterEl.style.display = 'flex';
      }
    };

    if (!user || !API.isAuthenticated()) {
      imgEl.src = DEFAULT_FARMER_AVATAR;
      imgEl.style.objectPosition = 'center';
      revokeFarmerAvatarBlobUrl();
      return;
    }

    const avatarPath = typeof user.avatar === 'string' ? user.avatar.trim() : '';
    if (!avatarPath) {
      imgEl.src = DEFAULT_FARMER_AVATAR;
      revokeFarmerAvatarBlobUrl();
      return;
    }

    if (avatarPath.startsWith('/api/farmer/profile-photo/')) {
      const token = API.getToken();
      if (!token) {
        imgEl.src = DEFAULT_FARMER_AVATAR;
        revokeFarmerAvatarBlobUrl();
        return;
      }

      // Reset immediately to default while authenticated photo streams to prevent previous farmer flash
      imgEl.src = DEFAULT_FARMER_AVATAR;
      revokeFarmerAvatarBlobUrl();

      try {
        const res = await fetch(avatarPath, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (gen !== farmerAvatarRenderGeneration) return;
        if (!res.ok) {
          imgEl.src = DEFAULT_FARMER_AVATAR;
          return;
        }
        const blob = await res.blob();
        if (gen !== farmerAvatarRenderGeneration) return;
        const nextBlobUrl = URL.createObjectURL(blob);
        activeFarmerAvatarBlobUrl = nextBlobUrl;
        imgEl.src = nextBlobUrl;
      } catch (err) {
        if (gen === farmerAvatarRenderGeneration) {
          imgEl.src = DEFAULT_FARMER_AVATAR;
        }
      }
      return;
    }

    if (avatarPath.startsWith('http://') || avatarPath.startsWith('https://')) {
      revokeFarmerAvatarBlobUrl();
      imgEl.src = avatarPath;
      return;
    }

    revokeFarmerAvatarBlobUrl();
    imgEl.src = DEFAULT_FARMER_AVATAR;
  };

  const renderUserRoleDashboard = async (user) => {
    const authWrapper = document.getElementById('view-auth');
    const roleSelectWrapper = document.getElementById('view-role-select');
    const farmerWrapper = document.getElementById('view-farmer');
    const workerWrapper = document.getElementById('view-worker');

    // Dual-Role account awaiting explicit portal choice -> Role Selection Page (never default to Farmer Dashboard)
    const isDualPending = Boolean(
      user &&
      (user.requiresRoleSelection ||
        (Array.isArray(user.roles) && user.roles.length > 1 && !user.role && !user.activeRole))
    );

    if (isDualPending) {
      renderedRole = 'select-role';
      if (authWrapper) authWrapper.style.display = 'none';
      if (farmerWrapper) farmerWrapper.style.display = 'none';
      if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
      if (roleSelectWrapper) roleSelectWrapper.style.display = 'flex';
      const infoEl = document.getElementById('role-select-user-info');
      if (infoEl && user.name) {
        infoEl.textContent = `Signed in as ${user.name} (${user.email}). Choose whether to open the Farmer Dashboard or Worker Dashboard.`;
      }
      if (window.location.pathname !== '/' || window.location.hash !== '#/select-role') {
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', '/#/select-role');
        } else {
          window.location.hash = '#/select-role';
        }
      }
      return;
    }

    if (roleSelectWrapper) roleSelectWrapper.style.display = 'none';

    const authoritativeRole =
      user && (user.role === 'farmer' || user.role === 'worker')
        ? user.role
        : API.getTokenRole();

    if (authoritativeRole !== 'farmer' && authoritativeRole !== 'worker') {
      API.clearAuth();
      renderedRole = null;
      document.documentElement.classList.remove('is-authenticated');
      if (authWrapper) authWrapper.style.display = 'flex';
      if (farmerWrapper) farmerWrapper.style.display = 'none';
      if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
      return;
    }

    if (authWrapper) authWrapper.style.display = 'none';
    enforceRoleRoute(authoritativeRole, { notifyOnRedirect: true });

    if (authoritativeRole === 'farmer') {
      renderedRole = 'farmer';
      if (farmerWrapper) farmerWrapper.style.display = 'flex';
      if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();

      // Update Farmer sidebar user snippet
      const nameEl = document.getElementById('farmer-user-name');
      const farmNameEl = document.getElementById('farmer-farm-name');
      const avatarEl = document.getElementById('farmer-avatar-letter');

      if (nameEl) nameEl.textContent = user.name;
      if (farmNameEl) farmNameEl.textContent = user.farmName || 'My Farm';
      const farmTopEl = document.getElementById('farmer-farm-name-top');
      if (farmTopEl) farmTopEl.textContent = user.farmName || 'My Farm';
      if (avatarEl) avatarEl.textContent = (user.name && user.name[0]) ? user.name[0].toUpperCase() : 'F';
      renderFarmerAvatar(user);

      await FarmerDashboard.init();
    } else if (authoritativeRole === 'worker') {
      renderedRole = 'worker';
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
    const roleSelectWrapper = document.getElementById('view-role-select');
    const farmerWrapper = document.getElementById('view-farmer');
    const workerWrapper = document.getElementById('view-worker');

    if (!API.isAuthenticated()) {
      currentUser = null;
      renderedRole = null;
      renderFarmerAvatar(null);
      if (typeof FarmerDashboard !== 'undefined' && typeof FarmerDashboard.resetOverviewSessionState === 'function') {
        FarmerDashboard.resetOverviewSessionState();
      }
      if (typeof VoiceManager !== 'undefined' && typeof VoiceManager.resetState === 'function') {
        VoiceManager.resetState();
      }
      if (window.MarathiAssistant && typeof MarathiAssistant.resetState === 'function') {
        MarathiAssistant.resetState();
      }
      dismissGoogleWelcome();
      activeGoogleWelcomeUser = null;
      document.documentElement.classList.remove('is-authenticated');
      if (authWrapper) authWrapper.style.display = 'flex';
      if (roleSelectWrapper) roleSelectWrapper.style.display = 'none';
      if (farmerWrapper) farmerWrapper.style.display = 'none';
      if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();

      // Redirect unauthenticated dashboard URLs cleanly back to login
      const requestedPortal = detectRequestedPortalFromUrl();
      if (requestedPortal && window.location.hash && window.location.hash.includes('dashboard')) {
        const loginHash = requestedPortal === 'worker' ? '/#/worker-login' : '/#/login';
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', loginHash);
        }
      }

      if (window.I18n) I18n.applyTranslationsToDOM();
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
      return;
    }

    // Only pre-render cached user if its role matches the JWT payload role (or dual role pending selection)
    const cachedUser = API.getUser();
    const tokenRole = API.getTokenRole();
    const cachedDualPending = Boolean(cachedUser && cachedUser.requiresRoleSelection && !tokenRole);
    const cachedRoleValid =
      cachedDualPending ||
      (cachedUser &&
        (cachedUser.role === 'farmer' || cachedUser.role === 'worker') &&
        (!tokenRole || tokenRole === cachedUser.role));

    if (cachedRoleValid) {
      currentUser = cachedUser;
      document.documentElement.classList.add('is-authenticated');
      await renderUserRoleDashboard(currentUser);
    }

    try {
      // Authoritatively verify user & role from backend /api/auth/me
      const res = await API.auth.me();
      const verifiedUser = res.user;
      const verifiedRole = res.requiresRoleSelection ? 'select-role' : (res.role || verifiedUser?.role);

      if (verifiedUser && !res.requiresRoleSelection && verifiedRole) {
        verifiedUser.role = verifiedRole;
      }

      currentUser = verifiedUser;
      API.setUser(currentUser);
      document.documentElement.classList.add('is-authenticated');

      // Re-render if no valid cached view was rendered OR if backend role differs from renderedRole
      if (!cachedRoleValid || renderedRole !== verifiedRole) {
        await renderUserRoleDashboard(currentUser);
      } else if (verifiedRole === 'farmer' || verifiedRole === 'worker') {
        enforceRoleRoute(verifiedRole, { notifyOnRedirect: true });
        if (verifiedRole === 'farmer') {
          const cachedAvatar = cachedUser?.avatar || '';
          const cachedPos = cachedUser?.avatarPosition || 'center';
          if (
            cachedAvatar !== (currentUser?.avatar || '') ||
            cachedPos !== (currentUser?.avatarPosition || 'center')
          ) {
            renderFarmerAvatar(currentUser);
          }
        }
      }
    } catch (err) {
      console.warn('Session verification notice:', err);
      // ONLY clear auth and force logout if backend explicitly returned 401/403
      if (err.status === 401 || err.status === 403) {
        API.clearAuth();
        currentUser = null;
        renderedRole = null;
        renderFarmerAvatar(null);
        document.documentElement.classList.remove('is-authenticated');
        if (authWrapper) authWrapper.style.display = 'flex';
        if (roleSelectWrapper) roleSelectWrapper.style.display = 'none';
        if (farmerWrapper) farmerWrapper.style.display = 'none';
        if (workerWrapper) workerWrapper.style.display = 'none';
      if (window.MarathiAssistant) MarathiAssistant.syncUserRole();
        showToast(err.message || 'Your session has expired. Please sign in again.', 'warning');
      }
    }
  };

  // Safe HTML escaper to prevent XSS in dynamic UI notifications
  const escapeHtml = (str) => {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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
        <div class="toast-title">${escapeHtml(titles[type] || 'Notice')}</div>
        <div class="toast-message">${escapeHtml(message)}</div>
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
    switchRole,
    openRoleSelection,
    showToast,
    openModal,
    closeModal,
    renderFarmerAvatar,
    showGoogleWelcomeBanner,
    dismissGoogleWelcome,
    getCurrentUser: () => currentUser,
  };
})();

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
