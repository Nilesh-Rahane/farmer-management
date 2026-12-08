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
    // Allow deep-linking directly to Worker or Farmer login tab via URL path/hash/query
    const urlCheck = `${window.location.pathname} ${window.location.hash} ${window.location.search}`.toLowerCase();
    if (urlCheck.includes('worker')) {
      currentRole = 'worker';
    } else if (urlCheck.includes('farmer')) {
      currentRole = 'farmer';
    }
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

    // Forgot Password Modal (Multi-step Email OTP Verification -> Password Reset Flow)
    const forgotLink = document.getElementById('link-forgot-password');
    const forgotModal = document.getElementById('modal-forgot-password');
    const closeForgotBtn = document.getElementById('btn-close-forgot-modal');
    const cancelForgotBtn = document.getElementById('btn-cancel-forgot-modal');
    const cancelForgotOtpBtn = document.getElementById('btn-cancel-forgot-otp');
    const cancelForgotPassBtn = document.getElementById('btn-cancel-forgot-password');
    const submitForgotBtn = document.getElementById('btn-submit-forgot-modal');
    const verifyOtpBtn = document.getElementById('btn-verify-otp-modal');
    const resendOtpBtn = document.getElementById('btn-resend-forgot-otp');
    const backToEmailBtn = document.getElementById('btn-back-to-email-step');
    const resetPasswordBtn = document.getElementById('btn-reset-password-modal');
    const gotoLoginBtn = document.getElementById('btn-forgot-goto-login');

    const forgotIdentifierInput = document.getElementById('forgot-identifier');
    const forgotOtpInput = document.getElementById('forgot-otp-input');
    const forgotNewPasswordInput = document.getElementById('forgot-new-password');
    const forgotConfirmPasswordInput = document.getElementById('forgot-confirm-password');

    const stepEmailEl = document.getElementById('forgot-step-email');
    const stepOtpEl = document.getElementById('forgot-step-otp');
    const stepPasswordEl = document.getElementById('forgot-step-password');
    const stepSuccessEl = document.getElementById('forgot-step-success');
    const stepsBarEl = document.getElementById('forgot-steps-bar');
    const inlineAlertEl = document.getElementById('forgot-inline-alert');
    const otpEmailDisplayEl = document.getElementById('forgot-otp-email-display');
    const otpTimerEl = document.getElementById('forgot-otp-timer');
    const successMsgEl = document.getElementById('forgot-success-message');

    let forgotEmail = '';
    let forgotResetToken = '';
    let forgotResolvedRole = '';
    let otpExpiryInterval = null;
    let resendCooldownInterval = null;
    let redirectTimeout = null;

    const clearForgotTimers = () => {
      if (otpExpiryInterval) {
        clearInterval(otpExpiryInterval);
        otpExpiryInterval = null;
      }
      if (resendCooldownInterval) {
        clearInterval(resendCooldownInterval);
        resendCooldownInterval = null;
      }
      if (redirectTimeout) {
        clearTimeout(redirectTimeout);
        redirectTimeout = null;
      }
    };

    const showForgotAlert = (message, type = 'error') => {
      if (!inlineAlertEl) return;
      if (!message) {
        inlineAlertEl.style.display = 'none';
        inlineAlertEl.textContent = '';
        inlineAlertEl.className = 'forgot-inline-alert';
        return;
      }
      inlineAlertEl.textContent = message;
      inlineAlertEl.className = `forgot-inline-alert is-${type}`;
      inlineAlertEl.style.display = 'block';
    };

    const setForgotStep = (stepNumber) => {
      if (stepEmailEl) stepEmailEl.style.display = stepNumber === 1 ? 'block' : 'none';
      if (stepOtpEl) stepOtpEl.style.display = stepNumber === 2 ? 'block' : 'none';
      if (stepPasswordEl) stepPasswordEl.style.display = stepNumber === 3 ? 'block' : 'none';
      if (stepSuccessEl) stepSuccessEl.style.display = stepNumber === 4 ? 'block' : 'none';
      if (stepsBarEl) {
        stepsBarEl.style.display = stepNumber === 4 ? 'none' : 'flex';
        stepsBarEl.querySelectorAll('.forgot-step-pill').forEach((pill) => {
          const s = Number(pill.dataset.step);
          pill.classList.toggle('active', s === stepNumber);
          pill.classList.toggle('completed', s < stepNumber);
        });
      }
    };

    const startOtpCountdown = (seconds = 300) => {
      if (otpExpiryInterval) clearInterval(otpExpiryInterval);
      let remaining = Number(seconds) || 300;
      const timerWrap = otpTimerEl ? otpTimerEl.closest('.forgot-timer-badge') : null;

      const renderTime = () => {
        if (!otpTimerEl) return;
        const mins = Math.floor(remaining / 60);
        const secs = remaining % 60;
        otpTimerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        if (timerWrap) timerWrap.classList.toggle('is-expired', remaining <= 0);
      };

      renderTime();
      otpExpiryInterval = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          remaining = 0;
          renderTime();
          clearInterval(otpExpiryInterval);
          otpExpiryInterval = null;
          showForgotAlert('OTP expired (5 minutes elapsed). Please click Resend OTP to get a new code.', 'error');
        } else {
          renderTime();
        }
      }, 1000);
    };

    const startResendCooldown = (seconds = 60) => {
      if (resendCooldownInterval) clearInterval(resendCooldownInterval);
      let remaining = Number(seconds) || 60;
      const updateBtn = () => {
        if (!resendOtpBtn) return;
        if (remaining <= 0) {
          resendOtpBtn.disabled = false;
          resendOtpBtn.textContent = window.I18n ? I18n.t('resendOtpBtn', 'Resend OTP') : 'Resend OTP';
          clearInterval(resendCooldownInterval);
          resendCooldownInterval = null;
        } else {
          resendOtpBtn.disabled = true;
          resendOtpBtn.textContent = `Resend OTP (${remaining}s)`;
        }
      };
      updateBtn();
      resendCooldownInterval = setInterval(() => {
        remaining -= 1;
        updateBtn();
      }, 1000);
    };

    const openForgotModal = () => {
      if (!forgotModal) return;
      clearForgotTimers();
      forgotResetToken = '';
      forgotResolvedRole = '';
      showForgotAlert('');
      setForgotStep(1);
      if (forgotOtpInput) forgotOtpInput.value = '';
      if (forgotNewPasswordInput) forgotNewPasswordInput.value = '';
      if (forgotConfirmPasswordInput) forgotConfirmPasswordInput.value = '';

      forgotModal.style.display = 'flex';
      if (forgotIdentifierInput) {
        const currentEmailVal = document.getElementById('login-email')?.value.trim();
        if (currentEmailVal && currentEmailVal.includes('@')) {
          forgotIdentifierInput.value = currentEmailVal;
        }
        forgotIdentifierInput.focus();
      }
    };

    const closeForgotModal = () => {
      clearForgotTimers();
      forgotResetToken = '';
      if (forgotOtpInput) forgotOtpInput.value = '';
      if (forgotNewPasswordInput) forgotNewPasswordInput.value = '';
      if (forgotConfirmPasswordInput) forgotConfirmPasswordInput.value = '';
      showForgotAlert('');
      if (forgotModal) forgotModal.style.display = 'none';
    };

    const finishResetToLogin = () => {
      const targetEmail = forgotEmail;
      const targetRole = forgotResolvedRole;
      closeForgotModal();
      if (targetRole === 'farmer' || targetRole === 'worker') {
        setRole(targetRole);
      }
      setMode('login');
      const loginEmailEl = document.getElementById('login-email');
      const loginPassEl = document.getElementById('login-password');
      if (loginEmailEl && targetEmail) loginEmailEl.value = targetEmail;
      if (loginPassEl) {
        loginPassEl.value = '';
        loginPassEl.focus();
      }
    };

    const requestOtpForEmail = async (triggerBtn, isResend = false) => {
      const t = (key, fallback) => (window.I18n ? I18n.t(key, fallback) : fallback);
      const emailVal = (isResend ? forgotEmail : (forgotIdentifierInput ? forgotIdentifierInput.value : '')).trim().toLowerCase();

      if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
        showForgotAlert(t('enterRegisteredEmail', 'Please enter a valid registered email address.'), 'error');
        if (forgotIdentifierInput) forgotIdentifierInput.focus();
        return;
      }

      const origText = triggerBtn ? triggerBtn.innerHTML : '';
      let otpSentSuccess = false;
      try {
        showForgotAlert('');
        if (triggerBtn) {
          triggerBtn.disabled = true;
          triggerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending OTP...';
        }

        const res = await API.auth.sendResetOtp({
          email: emailVal,
          lang: window.I18n ? I18n.getLanguage() : 'en',
        });

        otpSentSuccess = true;
        forgotEmail = emailVal;
        forgotResolvedRole = res.role || '';
        if (otpEmailDisplayEl) otpEmailDisplayEl.textContent = emailVal;
        if (forgotOtpInput) forgotOtpInput.value = '';

        setForgotStep(2);
        startOtpCountdown(res.expiresInSeconds || 300);
        startResendCooldown(res.resendCooldownSeconds || 60);
        showForgotAlert(res.message || t('resetSentSuccess', 'A 6-digit verification OTP has been sent to your registered email address.'), 'success');
        App.showToast(t('resetSentSuccess', 'A 6-digit verification OTP has been sent to your registered email address.'), 'success');
        if (forgotOtpInput) forgotOtpInput.focus();
      } catch (err) {
        const msg = err.message || 'Failed to send OTP. Please try again.';
        showForgotAlert(msg, 'error');
        if (err.data && err.data.retryAfterSeconds && isResend) {
          startResendCooldown(err.data.retryAfterSeconds);
          otpSentSuccess = true;
        }
      } finally {
        if (triggerBtn && !(isResend && otpSentSuccess)) {
          triggerBtn.disabled = false;
          triggerBtn.innerHTML = origText;
        }
      }
    };

    if (forgotLink) forgotLink.addEventListener('click', openForgotModal);
    if (closeForgotBtn) closeForgotBtn.addEventListener('click', closeForgotModal);
    if (cancelForgotBtn) cancelForgotBtn.addEventListener('click', closeForgotModal);
    if (cancelForgotOtpBtn) cancelForgotOtpBtn.addEventListener('click', closeForgotModal);
    if (cancelForgotPassBtn) cancelForgotPassBtn.addEventListener('click', closeForgotModal);
    if (gotoLoginBtn) gotoLoginBtn.addEventListener('click', finishResetToLogin);
    if (backToEmailBtn) {
      backToEmailBtn.addEventListener('click', () => {
        clearForgotTimers();
        showForgotAlert('');
        setForgotStep(1);
        if (forgotIdentifierInput) forgotIdentifierInput.focus();
      });
    }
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
        requestOtpForEmail(submitForgotBtn, false);
      });
    }

    if (resendOtpBtn) {
      resendOtpBtn.addEventListener('click', (e) => {
        e.preventDefault();
        requestOtpForEmail(resendOtpBtn, true);
      });
    }

    if (forgotOtpInput) {
      forgotOtpInput.addEventListener('input', () => {
        forgotOtpInput.value = forgotOtpInput.value.replace(/\D/g, '').slice(0, 6);
      });
    }

    if (verifyOtpBtn) {
      verifyOtpBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        const otpVal = forgotOtpInput ? forgotOtpInput.value.trim() : '';
        if (!/^\d{6}$/.test(otpVal)) {
          showForgotAlert('Please enter the 6-digit numeric OTP sent to your email.', 'error');
          if (forgotOtpInput) forgotOtpInput.focus();
          return;
        }

        const origHtml = verifyOtpBtn.innerHTML;
        try {
          showForgotAlert('');
          verifyOtpBtn.disabled = true;
          verifyOtpBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Verifying...';

          const res = await API.auth.verifyResetOtp({
            email: forgotEmail,
            otp: otpVal,
          });

          forgotResetToken = res.resetToken;
          if (res.role) forgotResolvedRole = res.role;
          clearForgotTimers();
          setForgotStep(3);
          showForgotAlert(res.message || 'OTP verified! Please enter your new password.', 'success');
          if (forgotNewPasswordInput) forgotNewPasswordInput.focus();
        } catch (err) {
          showForgotAlert(err.message || 'OTP verification failed.', 'error');
        } finally {
          verifyOtpBtn.disabled = false;
          verifyOtpBtn.innerHTML = origHtml;
        }
      });
    }

    if (resetPasswordBtn) {
      resetPasswordBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        const newPassword = forgotNewPasswordInput ? forgotNewPasswordInput.value : '';
        const confirmPassword = forgotConfirmPasswordInput ? forgotConfirmPasswordInput.value : '';

        if (!newPassword || newPassword.length < 6) {
          showForgotAlert('New password must be at least 6 characters long.', 'error');
          if (forgotNewPasswordInput) forgotNewPasswordInput.focus();
          return;
        }

        if (newPassword !== confirmPassword) {
          showForgotAlert('Passwords do not match. Please re-enter carefully.', 'error');
          if (forgotConfirmPasswordInput) forgotConfirmPasswordInput.focus();
          return;
        }

        const origHtml = resetPasswordBtn.innerHTML;
        try {
          showForgotAlert('');
          resetPasswordBtn.disabled = true;
          resetPasswordBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Updating Password...';

          const res = await API.auth.resetPassword({
            email: forgotEmail,
            resetToken: forgotResetToken,
            newPassword,
            confirmPassword,
          });

          if (res.role) forgotResolvedRole = res.role;
          clearForgotTimers();
          setForgotStep(4);
          if (successMsgEl && res.message) {
            successMsgEl.textContent = `${res.message} Redirecting to Login Page...`;
          }
          App.showToast(res.message || 'Password updated successfully! Please sign in.', 'success');

          redirectTimeout = setTimeout(() => {
            finishResetToLogin();
          }, 2200);
        } catch (err) {
          showForgotAlert(err.message || 'Failed to update password.', 'error');
        } finally {
          resetPasswordBtn.disabled = false;
          resetPasswordBtn.innerHTML = origHtml;
        }
      });
    }

    // Enter key convenience across Forgot Password steps
    if (forgotIdentifierInput) {
      forgotIdentifierInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (submitForgotBtn) submitForgotBtn.click();
        }
      });
    }
    if (forgotOtpInput) {
      forgotOtpInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (verifyOtpBtn) verifyOtpBtn.click();
        }
      });
    }
    if (forgotConfirmPasswordInput) {
      forgotConfirmPasswordInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (resetPasswordBtn) resetPasswordBtn.click();
        }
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
    const loginErrEl = document.getElementById('login-inline-error');
    if (loginErrEl) {
      loginErrEl.style.display = 'none';
      loginErrEl.textContent = '';
    }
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
    const loginErrEl = document.getElementById('login-inline-error');

    const showLoginError = (msg) => {
      if (loginErrEl) {
        if (msg) {
          loginErrEl.textContent = msg;
          loginErrEl.style.display = 'block';
        } else {
          loginErrEl.textContent = '';
          loginErrEl.style.display = 'none';
        }
      }
    };

    showLoginError('');

    if (!email || !password) {
      showLoginError('Please enter both email and password');
      App.showToast('Please enter both email and password', 'warning');
      return;
    }

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Authenticating...';
      }

      const res =
        currentRole === 'worker'
          ? await API.auth.workerLogin({ email, password })
          : await API.auth.farmerLogin({ email, password });

      // Handle Remember Me persistence
      if (rememberCheckbox && rememberCheckbox.checked) {
        localStorage.setItem('farm_ledger_remembered_email', email);
      } else {
        localStorage.removeItem('farm_ledger_remembered_email');
      }

      API.setToken(res.token);
      API.setUser(res.user);
      if (res.user && res.user.role === 'farmer') {
        localStorage.removeItem('farm_ledger_selected_farmer');
      }
      document.documentElement.classList.add('is-authenticated');

      App.showToast(res.message || 'Login successful!', 'success');
      await App.handleAuthStateChange();
    } catch (err) {
      // Never allow stale cached auth on failed/rejected portal login
      if (err.status === 403) {
        API.clearAuth();
        document.documentElement.classList.remove('is-authenticated');
      }
      const errMsg = err.message || 'Login failed';
      showLoginError(errMsg);
      App.showToast(errMsg, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        renderAuthUI();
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

    const cleanEmail = email.toLowerCase();
    const emailInputEl = document.getElementById('reg-email');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      App.showToast('Please enter a valid email address.', 'warning');
      if (emailInputEl) emailInputEl.focus();
      return;
    }

    const emailDomain = cleanEmail.split('@')[1] || '';
    const blockedDummyDomains = ['test.com', 'example.com', 'example.org', 'example.net', 'testfarm.com', 'testmail.com', 'localhost', 'invalid'];
    const blockedDummySuffixes = ['.test', '.example', '.invalid', '.local', '.localhost'];
    if (blockedDummyDomains.includes(emailDomain) || blockedDummySuffixes.some((s) => emailDomain.endsWith(s))) {
      App.showToast('Please enter your real email address (test or placeholder domains cannot receive emails).', 'warning');
      if (emailInputEl) emailInputEl.focus();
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
      if (res.user && res.user.role === 'farmer') {
        localStorage.removeItem('farm_ledger_selected_farmer');
      }
      document.documentElement.classList.add('is-authenticated');

      App.showToast(res.message || 'Account created successfully! Welcome to Farm Ledger.', 'success');
      await App.handleAuthStateChange();
    } catch (err) {
      App.showToast(err.message || 'Registration failed', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        renderAuthUI();
      }
    }
  };

  const logout = () => {
    const activeToken = API.getToken();
    if (activeToken && typeof API.auth.logout === 'function') {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => {});
    }
    API.clearAuth();
    document.documentElement.classList.remove('is-authenticated');
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(null, '', '/#/login');
    } else {
      window.location.hash = '#/login';
    }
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
