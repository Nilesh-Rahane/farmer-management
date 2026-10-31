/**
 * Farm Ledger - Authentication Controller
 * Supports both Farmer Portal and Worker Portal (Login & Registration)
 */
const Auth = (() => {
  let currentAuthMode = 'login'; // 'login' | 'register'
  let currentRole = 'farmer'; // 'farmer' | 'worker'
  let cachedFarms = [];

  const init = () => {
    bindEvents();
    renderAuthUI();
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
      if (loginBtnSubmit) loginBtnSubmit.innerHTML = `${t('signInAsWorker', 'Sign In as Worker')} <i class="fas fa-arrow-right"></i>`;
      if (btnSubmitRegister) btnSubmitRegister.innerHTML = `${t('createWorkerAccountBtn', 'Create Worker Account')} <i class="fas fa-user-plus"></i>`;
    } else {
      if (btnRegisterTab) btnRegisterTab.style.display = 'inline-flex';
      if (workerNotice) workerNotice.style.display = 'none';
      if (workerRegisterInfo) workerRegisterInfo.style.display = 'none';
      if (labelModeRegister) labelModeRegister.textContent = t('createAccount', 'Create Account');
      if (labelRegName) labelRegName.textContent = t('fullNameLabel', 'Farmer Full Name') + ' *';
      if (inputRegName) inputRegName.placeholder = isMr ? 'उदा. राजेश वर्मा' : 'e.g. Rajesh Verma';
      if (farmerFields) farmerFields.style.display = 'block';
      if (loginBtnSubmit) loginBtnSubmit.innerHTML = `${t('signInAsFarmer', 'Sign In as Farmer')} <i class="fas fa-arrow-right"></i>`;
      if (btnSubmitRegister) btnSubmitRegister.innerHTML = `${t('registerFarmContinueBtn', 'Register Farm & Continue')} <i class="fas fa-check"></i>`;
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
      if (titleEl) titleEl.textContent = t('signInAccount', 'Sign in Account');
    } else {
      if (loginSection) loginSection.style.display = 'none';
      if (registerSection) registerSection.style.display = 'block';
      if (subtitleEl) subtitleEl.textContent = t('welcomeToApp', 'Welcome to Farm Ledger');
      if (titleEl) titleEl.textContent = t('createAccount', 'Create Account');
    }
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

  return {
    init,
    logout,
    getCurrentRole: () => currentRole,
  };
})();
