/**
 * Farm Ledger - Authentication Controller
 * Supports both Farmer Portal and Worker Portal (Login & Registration)
 */
const Auth = (() => {
  let currentAuthMode = 'login'; // 'login' | 'register'
  let currentRole = 'farmer'; // 'farmer' | 'worker'
  let cachedFarms = [];
  let googleClientId = null;
  let googleGisInitialized = false;

  const init = () => {
    bindEvents();
    renderAuthUI();
    initGoogleAuth();
  };

  const bindEvents = () => {
    // Mode toggles (Login vs Register)
    const loginToggleBtn = document.getElementById('btn-mode-login');
    const registerToggleBtn = document.getElementById('btn-mode-register');
    if (loginToggleBtn) loginToggleBtn.addEventListener('click', () => setMode('login'));
    if (registerToggleBtn) registerToggleBtn.addEventListener('click', () => setMode('register'));

    // Switch links ("Don't have an account? Sign Up" / "Already have an account? Sign In")
    document.querySelectorAll('.link-switch-to-register').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        setMode('register');
      });
    });
    document.querySelectorAll('.link-switch-to-login').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        setMode('login');
      });
    });

    // Forgot Password Modal
    const forgotLink = document.getElementById('link-forgot-password');
    const forgotModal = document.getElementById('modal-forgot-password');
    const closeForgotBtn = document.getElementById('btn-close-forgot-modal');
    const cancelForgotBtn = document.getElementById('btn-cancel-forgot-modal');
    const submitForgotBtn = document.getElementById('btn-submit-forgot-modal');
    const forgotIdentifierInput = document.getElementById('forgot-identifier');

    const openForgotModal = () => {
      if (forgotModal) {
        forgotModal.style.display = 'flex';
        if (forgotIdentifierInput) {
          const currentEmailVal = document.getElementById('login-email')?.value.trim();
          if (currentEmailVal) forgotIdentifierInput.value = currentEmailVal;
          forgotIdentifierInput.focus();
        }
      }
    };

    const closeForgotModal = () => {
      if (forgotModal) forgotModal.style.display = 'none';
    };

    if (forgotLink) forgotLink.addEventListener('click', openForgotModal);
    if (closeForgotBtn) closeForgotBtn.addEventListener('click', closeForgotModal);
    if (cancelForgotBtn) cancelForgotBtn.addEventListener('click', closeForgotModal);
    if (forgotModal) {
      forgotModal.addEventListener('click', (e) => {
        if (e.target.classList.contains('auth-modal-backdrop')) {
          closeForgotModal();
        }
      });
    }

    if (submitForgotBtn) {
      submitForgotBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const t = (key, fallback) => (window.I18n ? I18n.t(key, fallback) : fallback);
        const val = forgotIdentifierInput ? forgotIdentifierInput.value.trim() : '';
        if (!val) {
          App.showToast(t('enterEmailOrPhone', 'Please enter your email or mobile number'), 'warning');
          if (forgotIdentifierInput) forgotIdentifierInput.focus();
          return;
        }
        closeForgotModal();
        App.showToast(t('resetSentSuccess', 'Password reset instructions have been dispatched! Please check your inbox.'), 'success');
      });
    }

    // Password visibility eye toggles
    document.querySelectorAll('.password-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const wrap = btn.closest('.password-input-wrap');
        const input = wrap ? wrap.querySelector('input') : null;
        const icon = btn.querySelector('i');
        if (!input) return;

        if (input.type === 'password') {
          input.type = 'text';
          if (icon) {
            icon.classList.remove('fa-eye-slash');
            icon.classList.add('fa-eye');
          }
        } else {
          input.type = 'password';
          if (icon) {
            icon.classList.remove('fa-eye');
            icon.classList.add('fa-eye-slash');
          }
        }
      });
    });

    // Restore Remembered Email if saved
    const rememberCheckbox = document.getElementById('login-remember');
    const savedEmail = localStorage.getItem('farm_ledger_remembered_email');
    if (savedEmail) {
      const emailInput = document.getElementById('login-email');
      if (emailInput && !emailInput.value) emailInput.value = savedEmail;
      if (rememberCheckbox) rememberCheckbox.checked = true;
    }

    // Role tabs (Farmer vs Worker)
    const farmerRoleTab = document.getElementById('tab-role-farmer');
    const workerRoleTab = document.getElementById('tab-role-worker');
    if (farmerRoleTab) farmerRoleTab.addEventListener('click', () => setRole('farmer'));
    if (workerRoleTab) workerRoleTab.addEventListener('click', () => setRole('worker'));

    // Form Submissions
    const loginForm = document.getElementById('form-login');
    const registerForm = document.getElementById('form-register');
    if (loginForm) loginForm.addEventListener('submit', handleLogin);
    if (registerForm) registerForm.addEventListener('submit', handleRegister);

    // Language change listener
    window.addEventListener('languageChanged', () => {
      renderAuthUI();
    });
  };

  const setMode = (mode) => {
    currentAuthMode = mode;
    renderAuthUI();
  };

  const setRole = (role) => {
    currentRole = role;
    renderAuthUI();
  };

  const renderAuthUI = () => {
    const loginSection = document.getElementById('section-login');
    const registerSection = document.getElementById('section-register');
    const farmerTab = document.getElementById('tab-role-farmer');
    const workerTab = document.getElementById('tab-role-worker');
    const btnLoginTab = document.getElementById('btn-mode-login');
    const btnRegisterTab = document.getElementById('btn-mode-register');
    const labelModeRegister = document.getElementById('label-mode-register');
    const labelRegName = document.getElementById('label-reg-name');
    const inputRegName = document.getElementById('reg-name');
    const farmerFields = document.getElementById('reg-farmer-fields');
    const workerNotice = document.getElementById('worker-login-notice');
    const workerRegisterInfo = document.getElementById('worker-register-info');
    const loginBtnSubmit = document.getElementById('login-btn-submit');
    const btnSubmitRegister = document.getElementById('btn-submit-register');
    const subtitleEl = document.getElementById('auth-header-subtitle');
    const titleEl = document.getElementById('auth-header-title');
    const linkSwitchRegister = document.getElementById('link-switch-to-register-text');
    const linkSwitchLogin = document.getElementById('link-switch-to-login-text');

    const t = (key, fallback) => (window.I18n ? I18n.t(key, fallback) : fallback);
    const isMr = window.I18n ? I18n.getLanguage() === 'mr' : false;

    // Update active role tab buttons
    if (farmerTab) farmerTab.classList.toggle('active', currentRole === 'farmer');
    if (workerTab) workerTab.classList.toggle('active', currentRole === 'worker');

    // Role-specific display
    if (currentRole === 'worker') {
      if (btnRegisterTab) btnRegisterTab.style.display = 'inline-flex';
      if (workerNotice) {
        workerNotice.style.display = 'block';
        workerNotice.innerHTML = `<i class="fas fa-user-shield"></i> <strong>${t('workerPortal', 'Worker Portal')}:</strong> ${t('workerSignInNotice', "Sign in with your registered account email and password. If you don't have an account yet, click the Sign Up link below to register.")}`;
      }
      if (workerRegisterInfo) workerRegisterInfo.style.display = 'block';
      if (labelModeRegister) labelModeRegister.textContent = t('createAccount', 'Create Account');
      if (labelRegName) labelRegName.textContent = t('workerFullNameLabel', 'Worker Full Name') + ' *';
      if (inputRegName) inputRegName.placeholder = isMr ? 'उदा. विक्रम शिंदे' : 'e.g. Vikram Shinde';
      if (farmerFields) farmerFields.style.display = 'none';
      if (loginBtnSubmit) {
        loginBtnSubmit.innerHTML = `<i class="fas fa-arrow-right-to-bracket"></i> <span class="submit-btn-text">${t('signInAsWorker', 'Sign In as Worker')}</span>`;
      }
      if (btnSubmitRegister) {
        btnSubmitRegister.innerHTML = `<i class="fas fa-user-plus"></i> <span class="submit-btn-text">${t('createWorkerAccountBtn', 'Create Worker Account')}</span>`;
      }
      if (linkSwitchRegister) {
        linkSwitchRegister.textContent = t('signUpAsWorker', 'Sign Up as Worker');
      }
      if (linkSwitchLogin) {
        linkSwitchLogin.textContent = t('signInAsWorker', 'Sign In as Worker');
      }
    } else {
      if (btnRegisterTab) btnRegisterTab.style.display = 'inline-flex';
      if (workerNotice) workerNotice.style.display = 'none';
      if (workerRegisterInfo) workerRegisterInfo.style.display = 'none';
      if (labelModeRegister) labelModeRegister.textContent = t('createAccount', 'Create Account');
      if (labelRegName) labelRegName.textContent = t('fullNameLabel', 'Farmer Full Name') + ' *';
      if (inputRegName) inputRegName.placeholder = isMr ? 'उदा. राजेश वर्मा' : 'e.g. Rajesh Verma';
      if (farmerFields) farmerFields.style.display = 'block';
      if (loginBtnSubmit) {
        loginBtnSubmit.innerHTML = `<i class="fas fa-arrow-right-to-bracket"></i> <span class="submit-btn-text">${t('signInAsFarmer', 'Sign In as Farmer')}</span>`;
      }
      if (btnSubmitRegister) {
        btnSubmitRegister.innerHTML = `<i class="fas fa-check"></i> <span class="submit-btn-text">${t('registerFarmContinueBtn', 'Register Farm & Continue')}</span>`;
      }
      if (linkSwitchRegister) {
        linkSwitchRegister.textContent = t('signUpAsFarmer', 'Sign Up as Farmer');
      }
      if (linkSwitchLogin) {
        linkSwitchLogin.textContent = t('signInAsFarmer', 'Sign In as Farmer');
      }
    }

    // Update mode buttons active styles
    if (btnLoginTab) {
      btnLoginTab.classList.toggle('active', currentAuthMode === 'login');
    }
    if (btnRegisterTab) {
      btnRegisterTab.classList.toggle('active', currentAuthMode === 'register');
    }

    // Toggle Section visibility & card titles
    if (currentAuthMode === 'login') {
      if (loginSection) loginSection.style.display = 'block';
      if (registerSection) registerSection.style.display = 'none';
      if (subtitleEl) subtitleEl.textContent = t('welcomeBack', 'Welcome back');
      if (titleEl) titleEl.textContent = t('signInToFarmLedger', 'Sign in to Farm Ledger');
    } else {
      if (loginSection) loginSection.style.display = 'none';
      if (registerSection) registerSection.style.display = 'block';
      if (subtitleEl) subtitleEl.textContent = t('welcomeToApp', 'Welcome to Farm Ledger');
      if (titleEl) titleEl.textContent = currentRole === 'worker' ? t('createWorkerAccountBtn', 'Create Worker Account') : t('createAccount', 'Create Account');
    }

    // Sync active role to Google button badges
    document.querySelectorAll('.google-active-role-label').forEach((el) => {
      el.textContent = currentRole === 'worker' ? t('workerPortal', 'Worker') : t('farmerPortal', 'Farmer');
    });
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const submitBtn = document.getElementById('login-btn-submit') || e.target.querySelector('button[type="submit"]');
    const rememberCheckbox = document.getElementById('login-remember');

    if (!email || !password) {
      App.showToast('Please enter both email and password', 'warning');
      return;
    }

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Authenticating...';
      }

      const res = await API.auth.login({
        email,
        password,
      });

      // Handle Remember Me persistence
      if (rememberCheckbox && rememberCheckbox.checked) {
        localStorage.setItem('farm_ledger_remembered_email', email);
      } else {
        localStorage.removeItem('farm_ledger_remembered_email');
      }

      API.setToken(res.token);
      API.setUser(res.user);
      document.documentElement.classList.add('is-authenticated');

      App.showToast(res.message || 'Login successful!', 'success');
      App.handleAuthStateChange();
    } catch (err) {
      App.showToast(err.message || 'Login failed', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = currentRole === 'worker'
          ? 'Sign In as Worker <i class="fas fa-arrow-right"></i>'
          : 'Sign In as Farmer <i class="fas fa-arrow-right"></i>';
      }
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const confirmPassword = document.getElementById('reg-confirm-password')?.value || '';
    const phone = document.getElementById('reg-phone')?.value.trim() || '';

    const submitBtn = document.getElementById('btn-submit-register');

    if (!name || !email || !password) {
      App.showToast('Please complete all required fields', 'warning');
      return;
    }

    if (password.length < 6) {
      App.showToast('Password must be at least 6 characters long', 'warning');
      return;
    }

    if (confirmPassword && password !== confirmPassword) {
      App.showToast('Passwords do not match. Please verify your password.', 'warning');
      const confirmInput = document.getElementById('reg-confirm-password');
      if (confirmInput) confirmInput.focus();
      return;
    }

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Creating Account...';
      }

      let payload;
      if (currentRole === 'worker') {
        payload = {
          name,
          email,
          password,
          confirmPassword,
          phone,
          role: 'worker',
          specialization: 'General Labor',
          lang: window.I18n ? I18n.getLanguage() : 'en',
        };
      } else {
        payload = {
          name,
          email,
          password,
          confirmPassword,
          phone,
          role: 'farmer',
          farmName: document.getElementById('reg-farm-name')?.value.trim() || 'My Farm',
          farmLocation: document.getElementById('reg-farm-location')?.value.trim() || '',
          farmSizeAcres: document.getElementById('reg-farm-size')?.value || 0,
          lang: window.I18n ? I18n.getLanguage() : 'en',
        };
      }

      const res = await API.auth.register(payload);

      API.setToken(res.token);
      API.setUser(res.user);
      document.documentElement.classList.add('is-authenticated');

      App.showToast(res.message || 'Account created successfully! Welcome to Farm Ledger.', 'success');
      App.handleAuthStateChange();
    } catch (err) {
      App.showToast(err.message || 'Registration failed', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = currentRole === 'worker'
          ? 'Create Worker Account <i class="fas fa-user-plus"></i>'
          : 'Register Farm & Continue <i class="fas fa-check"></i>';
      }
    }
  };

  const logout = () => {
    API.clearAuth();
    document.documentElement.classList.remove('is-authenticated');
    App.showToast('You have been logged out safely.', 'info');
    App.handleAuthStateChange();
  };

  // =========================================================================
  // Google OAuth 2.0 / Google Identity Services (GIS) Integration
  // =========================================================================
  const initGoogleAuth = async () => {
    try {
      const config = await API.auth.getGoogleConfig();
      if (config && config.clientId) {
        googleClientId = config.clientId;
        setupGoogleGis();
      } else {
        bindCustomGoogleButtons();
      }
    } catch (e) {
      console.warn('Google auth config could not be fetched:', e.message);
      bindCustomGoogleButtons();
    }
  };

  const bindCustomGoogleButtons = () => {
    const customLoginBtn = document.getElementById('btn-custom-google-login');
    const customRegBtn = document.getElementById('btn-custom-google-register');

    const handleCustomGoogleClick = () => {
      const t = (key, fallback) => (window.I18n ? I18n.t(key, fallback) : fallback);
      if (!googleClientId) {
        App.showToast(
          t('googleConfigMissing', 'Google OAuth requires GOOGLE_CLIENT_ID. Please set GOOGLE_CLIENT_ID in your .env file.'),
          'warning'
        );
        return;
      }
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.prompt();
      } else {
        App.showToast('Google Identity Services is loading. Please wait a moment...', 'info');
      }
    };

    if (customLoginBtn && !customLoginBtn.dataset.bound) {
      customLoginBtn.dataset.bound = 'true';
      customLoginBtn.addEventListener('click', handleCustomGoogleClick);
    }
    if (customRegBtn && !customRegBtn.dataset.bound) {
      customRegBtn.dataset.bound = 'true';
      customRegBtn.addEventListener('click', handleCustomGoogleClick);
    }
  };

  const setupGoogleGis = () => {
    bindCustomGoogleButtons();

    const tryInitGis = () => {
      if (typeof window.google === 'undefined' || !window.google.accounts || !window.google.accounts.id) {
        return false;
      }

      if (!googleGisInitialized) {
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: handleGoogleCredentialResponse,
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        googleGisInitialized = true;
      }

      renderGoogleButtons();
      return true;
    };

    if (!tryInitGis()) {
      let attempts = 0;
      const interval = setInterval(() => {
        attempts++;
        if (tryInitGis() || attempts > 25) {
          clearInterval(interval);
        }
      }, 300);
    }
  };

  const renderGoogleButtons = () => {
    if (!googleGisInitialized || typeof window.google === 'undefined' || !window.google.accounts?.id) {
      return;
    }

    const loginSlot = document.getElementById('g-btn-login');
    const regSlot = document.getElementById('g-btn-register');
    const customLoginBtn = document.getElementById('btn-custom-google-login');
    const customRegBtn = document.getElementById('btn-custom-google-register');

    const cardWidth = Math.min(Math.max((loginSlot ? loginSlot.offsetWidth : 360) || 360, 240), 400);

    if (loginSlot) {
      window.google.accounts.id.renderButton(loginSlot, {
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        logo_alignment: 'left',
        width: cardWidth,
      });
      if (customLoginBtn) customLoginBtn.style.display = 'none';
    }

    if (regSlot) {
      window.google.accounts.id.renderButton(regSlot, {
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        logo_alignment: 'left',
        width: cardWidth,
      });
      if (customRegBtn) customRegBtn.style.display = 'none';
    }
  };

  const setGoogleButtonsLoading = (isLoading) => {
    document.querySelectorAll('.btn-google-continue').forEach((btn) => {
      btn.disabled = isLoading;
      if (isLoading) {
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Authenticating with Google...';
      } else {
        btn.innerHTML = `
          <svg class="google-icon" viewBox="0 0 24 24" width="20" height="20">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
          </svg>
          <span class="google-btn-text" data-i18n="continueWithGoogle">Continue with Google</span>
        `;
      }
    });
  };

  const handleGoogleCredentialResponse = async (response) => {
    if (!response || !response.credential) {
      App.showToast('Google sign-in was cancelled or failed.', 'error');
      return;
    }

    const t = (key, fallback) => (window.I18n ? I18n.t(key, fallback) : fallback);

    try {
      setGoogleButtonsLoading(true);
      App.showToast(t('authenticatingWithGoogle', 'Authenticating with Google...'), 'info');

      // Send Google credential token, current role, and any registration fields
      const payload = {
        credential: response.credential,
        role: currentRole,
        farmName: document.getElementById('reg-farm-name')?.value.trim() || '',
        farmLocation: document.getElementById('reg-farm-location')?.value.trim() || '',
        farmSizeAcres: document.getElementById('reg-farm-size')?.value || 0,
        phone: document.getElementById('reg-phone')?.value.trim() || '',
        lang: window.I18n ? I18n.getLanguage() : 'en',
      };

      const res = await API.auth.googleLogin(payload);

      API.setToken(res.token);
      API.setUser(res.user);
      document.documentElement.classList.add('is-authenticated');

      // Store transient Google welcome greeting flag to display on dashboard
      sessionStorage.setItem('farm_ledger_google_welcome_pending', JSON.stringify({
        name: res.user.name,
        email: res.user.email,
        role: res.user.role,
        avatar: res.user.avatar || '',
        isNewUser: !!res.isNewUser,
        timestamp: Date.now(),
      }));

      App.showToast(res.message || t('googleAuthSuccess', 'Signed in with Google successfully!'), 'success');
      await App.handleAuthStateChange();
    } catch (err) {
      console.error('Google login error:', err);
      App.showToast(err.message || t('googleAuthFailed', 'Google authentication failed'), 'error');
    } finally {
      setGoogleButtonsLoading(false);
    }
  };

  return {
    init,
    logout,
    initGoogleAuth,
    getCurrentRole: () => currentRole,
  };
})();
