/**
 * Farm Ledger - Centralized API Service Client
 */
const API = (() => {
  // Always use relative same-origin paths on Express/Vercel; only fall back to :5000 when opened via file:// or Live Server (:5500-5502)
  const BASE_URL = (() => {
    if (typeof window === 'undefined') return '';
    const { protocol, hostname, port } = window.location;
    if (protocol === 'file:') return 'http://localhost:5000';
    if ((hostname === 'localhost' || hostname === '127.0.0.1') && ['5500', '5501', '5502'].includes(port)) {
      return `http://${hostname}:5000`;
    }
    return '';
  })();
  const TOKEN_KEY = 'farm_ledger_token';
  const USER_KEY = 'farm_ledger_user';
  const ROLE_KEY = 'farm_ledger_user_role';
  const SELECTED_FARMER_KEY = 'farm_ledger_selected_farmer';

  const getToken = () => localStorage.getItem(TOKEN_KEY);
  const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
  const removeToken = () => localStorage.removeItem(TOKEN_KEY);

  const getTokenPayload = () => {
    try {
      const token = getToken();
      if (!token || !token.includes('.')) return null;
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      return JSON.parse(atob(padded));
    } catch (e) {
      return null;
    }
  };

  const getTokenRole = () => {
    const payload = getTokenPayload();
    if (!payload || payload.needsRoleSelection) return null;
    return payload.role === 'farmer' || payload.role === 'worker' ? payload.role : null;
  };

  const getUser = () => {
    try {
      const u = localStorage.getItem(USER_KEY);
      return u ? JSON.parse(u) : null;
    } catch (e) {
      return null;
    }
  };

  const setUser = (user) => {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    if (user && (user.role === 'farmer' || user.role === 'worker')) {
      localStorage.setItem(ROLE_KEY, user.role);
    } else {
      localStorage.removeItem(ROLE_KEY);
    }
  };
  const removeUser = () => {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(ROLE_KEY);
  };

  const getUserRole = () => {
    const tokenRole = getTokenRole();
    if (tokenRole) return tokenRole;
    const u = getUser();
    if (u && (u.role === 'farmer' || u.role === 'worker')) return u.role;
    const storedRole = localStorage.getItem(ROLE_KEY);
    return storedRole === 'farmer' || storedRole === 'worker' ? storedRole : null;
  };

  const getSelectedFarmerId = () => localStorage.getItem(SELECTED_FARMER_KEY);
  const setSelectedFarmerId = (id) => {
    if (id) localStorage.setItem(SELECTED_FARMER_KEY, id);
    else localStorage.removeItem(SELECTED_FARMER_KEY);
  };
  const removeSelectedFarmerId = () => localStorage.removeItem(SELECTED_FARMER_KEY);

  const clearAuth = () => {
    removeToken();
    removeUser();
    removeSelectedFarmerId();
  };

  const request = async (endpoint, options = {}) => {
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers = {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    };

    const token = getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    // Automatically attach active farmer context header for worker endpoints
    const activeFarmerId = getSelectedFarmerId();
    if (activeFarmerId && endpoint.startsWith('/api/worker/')) {
      headers['X-Farmer-Id'] = activeFarmerId;
    }

    let timeoutId = null;
    let controller = null;
    if (!options.signal && options.timeoutMs > 0 && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);
    }

    try {
      const fetchOptions = {
        ...options,
        headers,
      };
      if (controller) fetchOptions.signal = controller.signal;
      delete fetchOptions.timeoutMs;

      const response = await fetch(`${BASE_URL}${endpoint}`, fetchOptions);

      const rawText = await response.text();
      let data = {};
      let parseFailed = false;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          parseFailed = true;
        }
      }

      if (!response.ok) {
        if (
          response.status === 401 &&
          token &&
          getToken() === token &&
          !endpoint.includes('/login') &&
          !endpoint.includes('/register') &&
          !endpoint.includes('/forgot-password')
        ) {
          clearAuth();
          window.dispatchEvent(new CustomEvent('auth:expired'));
        }
        const error = new Error(data.message || `Request failed with status ${response.status}`);
        error.status = response.status;
        error.data = data;
        if (parseFailed) error.isInvalidResponse = true;
        throw error;
      }

      if (parseFailed) {
        const invalidErr = new Error('Invalid JSON response from server');
        invalidErr.status = response.status || 502;
        invalidErr.isInvalidResponse = true;
        throw invalidErr;
      }

      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        err.isTimeout = true;
        err.isNetworkError = true;
      } else if (err && !err.status) {
        err.isNetworkError = true;
      }
      console.error(`API Error [${endpoint}]:`, err);
      throw err;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  return {
    getToken,
    setToken,
    getTokenRole,
    getUser,
    setUser,
    getUserRole,
    clearAuth,
    isAuthenticated: () => !!getToken(),

    // Auth endpoints
    auth: {
      login: (credentials) =>
        request('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify(credentials),
        }),
      farmerLogin: (credentials) =>
        request('/api/auth/farmer/login', {
          method: 'POST',
          body: JSON.stringify(credentials),
        }),
      workerLogin: (credentials) =>
        request('/api/auth/worker/login', {
          method: 'POST',
          body: JSON.stringify(credentials),
        }),
      selectRole: (role) =>
        request('/api/auth/select-role', {
          method: 'POST',
          body: JSON.stringify({ role }),
        }),
      switchRole: (role) =>
        request('/api/auth/switch-role', {
          method: 'POST',
          body: JSON.stringify({ role }),
        }),
      logout: () =>
        request('/api/auth/logout', {
          method: 'POST',
        }),
      register: (data) =>
        request('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      me: () => request('/api/auth/me'),
      getFarms: () => request('/api/auth/farms'),
      updateProfile: (data) =>
        request('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      getGoogleConfig: () => request('/api/auth/google/config'),
      googleLogin: (data) =>
        request('/api/auth/google', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      sendResetOtp: (data) =>
        request('/api/auth/forgot-password/send-otp', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      verifyResetOtp: (data) =>
        request('/api/auth/forgot-password/verify-otp', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      resetPassword: (data) =>
        request('/api/auth/forgot-password/reset-password', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
    },

    // Farmer-specific endpoints
    farmer: {
      getDashboard: (range = '') => request(`/api/farmer/dashboard-summary${range ? `?range=${encodeURIComponent(range)}` : ''}`),
      parseVoiceCommand: (data) =>
        request('/api/farmer/voice-manager/parse', {
          method: 'POST',
          body: JSON.stringify(data),
          timeoutMs: 15000,
        }),
      getTasks: (params = '') => request(`/api/farmer/tasks${params}`),
      createTask: (data) =>
        request('/api/farmer/tasks', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateTask: (id, data) =>
        request(`/api/farmer/tasks/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(data),
        }),
      deleteTask: (id) =>
        request(`/api/farmer/tasks/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),
      uploadProfilePhoto: (formData) => request('/api/farmer/profile-photo', {
        method: 'POST',
        body: formData,
      }),
      updateProfilePhotoPosition: (avatarPosition) => request('/api/farmer/profile-photo/position', {
        method: 'PUT',
        body: JSON.stringify({ avatarPosition }),
      }),
      deleteProfilePhoto: () => request('/api/farmer/profile-photo', {
        method: 'DELETE',
      }),
      getWorkers: (params = '') => request(`/api/farmer/workers${params}`),
      getArchivedWorkers: (params = '') => request(`/api/farmer/workers/archived${params}`),
      getWorkerConnections: () => request('/api/farmer/workers/connections'),
      searchWorker: (query) => request(`/api/farmer/workers/search?query=${encodeURIComponent(query)}`),
      inviteWorker: (data) =>
        request('/api/farmer/workers/invite', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      approveConnection: (id) =>
        request(`/api/farmer/workers/connections/${id}/approve`, {
          method: 'POST',
        }),
      rejectConnection: (id) =>
        request(`/api/farmer/workers/connections/${id}/reject`, {
          method: 'POST',
        }),
      revokeWorker: (id) =>
        request(`/api/farmer/workers/${id}/revoke`, {
          method: 'POST',
        }),
      reconnectWorker: (id) =>
        request(`/api/farmer/workers/${id}/reconnect`, {
          method: 'POST',
        }),
      archiveWorker: (id, data = {}) =>
        request(`/api/farmer/workers/${id}/archive`, {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      reactivateWorker: (id, data = {}) =>
        request(`/api/farmer/workers/${id}/reactivate`, {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      getWorkerHistory: (id) => request(`/api/farmer/workers/${id}/history`),
      createWorker: (data) =>
        request('/api/farmer/workers', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateWorker: (id, data) =>
        request(`/api/farmer/workers/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteWorker: (id) =>
        request(`/api/farmer/workers/${id}`, {
          method: 'DELETE',
        }),
      getCrops: (params = '') => request(`/api/farmer/crops${params}`),
      createCrop: (data) =>
        request('/api/farmer/crops', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateCrop: (id, data) =>
        request(`/api/farmer/crops/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteCrop: (id) =>
        request(`/api/farmer/crops/${id}`, {
          method: 'DELETE',
        }),
      getAttendance: (params = '') => request(`/api/farmer/attendance${params}`),
      markAttendance: (data) =>
        request('/api/farmer/attendance', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateAttendance: (id, data) =>
        request(`/api/farmer/attendance/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteAttendance: (id) =>
        request(`/api/farmer/attendance/${id}`, {
          method: 'DELETE',
        }),
      getPayments: (params = '') => request(`/api/farmer/payments${params}`),
      createPayment: (data) =>
        request('/api/farmer/payments', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      deletePayment: (id) =>
        request(`/api/farmer/payments/${id}`, {
          method: 'DELETE',
        }),
      getExpenses: (params = '') => request(`/api/farmer/expenses${params}`),
      createExpense: (data) =>
        request('/api/farmer/expenses', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateExpense: (id, data) =>
        request(`/api/farmer/expenses/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteExpense: (id) =>
        request(`/api/farmer/expenses/${id}`, {
          method: 'DELETE',
        }),
      getSales: (params = '') => request(`/api/farmer/sales${params}`),
      scanSaleReceipt: (formData) =>
        request('/api/farmer/sales/scan-receipt', {
          method: 'POST',
          body: formData,
        }),
      createSale: (data) =>
        request('/api/farmer/sales', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateSale: (id, data) =>
        request(`/api/farmer/sales/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteSale: (id) =>
        request(`/api/farmer/sales/${id}`, {
          method: 'DELETE',
        }),
      getTransactions: (params = '') => request(`/api/farmer/transactions${params}`),
      getReports: (params = '') => request(`/api/farmer/reports${params}`),
      getCorrections: (params = '') => request(`/api/farmer/corrections${params}`),
      reviewCorrection: (id, data) =>
        request(`/api/farmer/corrections/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      // Unified Smart Farm AI Assistant 2.0
      askAssistant: (query, extra = {}) =>
        request('/api/farmer/assistant/query', {
          method: 'POST',
          body: JSON.stringify({ query, ...extra }),
          timeoutMs: 20000,
        }),
      getAssistantHistory: () => request('/api/farmer/assistant/history'),
      newAssistantConversation: () =>
        request('/api/farmer/assistant/new', {
          method: 'POST',
        }),
      getAssistantContext: () => request('/api/farmer/assistant/context'),
      confirmAssistantAction: (data) =>
        request('/api/farmer/assistant/confirm', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      // Offline Sync endpoints
      syncOfflineBatch: (entries) =>
        request('/api/farmer/sync/offline-batch', {
          method: 'POST',
          body: JSON.stringify({ entries }),
        }),
      resolveConflict: (data) =>
        request('/api/farmer/sync/resolve-conflict', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      // Crop Doctor (AI Plant Disease & Health Diagnosis - Farmer Exclusive)
      analyzeCropDoctor: (formData) =>
        request('/api/farmer/crop-doctor/analyze', {
          method: 'POST',
          body: formData,
        }),
      getCropDoctorHistory: (lang) => {
        const l = lang || (window.I18n && typeof I18n.getLanguage === 'function' ? I18n.getLanguage() : 'mr');
        return request(`/api/farmer/crop-doctor/history?lang=${encodeURIComponent(l)}`);
      },
      getCropDoctorRecord: (id, lang) => {
        const l = lang || (window.I18n && typeof I18n.getLanguage === 'function' ? I18n.getLanguage() : 'mr');
        return request(`/api/farmer/crop-doctor/${id}?lang=${encodeURIComponent(l)}`);
      },
      deleteCropDoctorRecord: (id) =>
        request(`/api/farmer/crop-doctor/${id}`, {
          method: 'DELETE',
        }),

      // Smart Weather Alert & Crop-Based Weather Advisory (Farmer Exclusive)
      getWeather: (params = '') => request(`/api/farmer/weather${params}`),
      getFarmLocations: () => request('/api/farmer/weather/locations'),
      createFarmLocation: (data) =>
        request('/api/farmer/weather/locations', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      updateFarmLocation: (id, data) =>
        request(`/api/farmer/weather/locations/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      deleteFarmLocation: (id) =>
        request(`/api/farmer/weather/locations/${id}`, {
          method: 'DELETE',
        }),
      setDefaultFarmLocation: (id) =>
        request(`/api/farmer/weather/locations/${id}/default`, {
          method: 'POST',
        }),
      searchWeatherLocation: (q) =>
        request(`/api/farmer/weather/search-location?q=${encodeURIComponent(q)}`),
      reverseGeocodeWeather: (lat, lon) =>
        request(`/api/farmer/weather/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
      getWeatherPreferences: () => request('/api/farmer/weather/preferences'),
      updateWeatherPreferences: (data) =>
        request('/api/farmer/weather/preferences', {
          method: 'PUT',
          body: JSON.stringify(data),
        }),
      saveCurrentLocation: (coords) =>
        request('/api/farmer/weather/current-location', {
          method: 'POST',
          body: JSON.stringify(coords),
        }),
      resetWeatherPreferences: () =>
        request('/api/farmer/weather/reset-preferences', {
          method: 'POST',
        }),
      getWeatherAlerts: () => request('/api/farmer/weather/alerts'),
      getWeatherNotifications: () => request('/api/farmer/weather/notifications'),
      markWeatherNotificationRead: (id) =>
        request(`/api/farmer/weather/notifications/${id}/read`, {
          method: 'PUT',
        }),
      markAllWeatherNotificationsRead: () =>
        request('/api/farmer/weather/notifications/read-all', {
          method: 'POST',
        }),
      getVapidPublicKey: () => request('/api/farmer/weather/vapid-public-key'),
      pushSubscribe: (subscription) =>
        request('/api/farmer/weather/push-subscribe', {
          method: 'POST',
          body: JSON.stringify({ subscription }),
        }),
      pushUnsubscribe: (endpoint) =>
        request('/api/farmer/weather/push-unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        }),
      getPushStatus: () => request('/api/farmer/weather/push-status'),
      sendTestPush: () =>
        request('/api/farmer/weather/send-test-push', {
          method: 'POST',
        }),
    },

    // Worker-specific endpoints
    worker: {
      getSelectedFarmerId,
      setSelectedFarmerId,
      getFarmers: (params = '') => request(`/api/worker/farmers${params}`),
      getInvitations: () => request('/api/worker/invitations'),
      acceptInvitation: (id) =>
        request(`/api/worker/invitations/${id}/accept`, {
          method: 'POST',
        }),
      rejectInvitation: (id) =>
        request(`/api/worker/invitations/${id}/reject`, {
          method: 'POST',
        }),
      requestConnection: (data) =>
        request('/api/worker/farmers/request', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      getDashboard: (params = '') => request(`/api/worker/dashboard-summary${params}`),
      getAttendance: (params = '') => request(`/api/worker/attendance${params}`),
      getPayments: (params = '') => request(`/api/worker/payments${params}`),
      getCorrections: (params = '') => request(`/api/worker/corrections${params}`),
      createCorrection: (data) =>
        request('/api/worker/corrections', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
    },

    // System endpoints
    seedDemoData: () =>
      request('/api/seed', {
        method: 'POST',
      }),
  };
})();
