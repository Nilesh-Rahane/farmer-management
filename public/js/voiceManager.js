/**
 * Farm Ledger - Marathi Voice-Based Farm Manager UI Controller
 * Allows Maharashtra farmers to log Expenses, Crop Sales, Worker Payments,
 * and Worker Attendance using mr-IN speech recognition (with typed fallback)
 * and a mandatory confirmation/edit step before calling existing save APIs.
 */
const VoiceManager = (() => {
  let recognition = null;
  let speechSupported = false;
  let isListening = false;
  let isAnalyzing = false;
  let isSaving = false;
  let currentDraft = null;
  let currentClientTxId = null;
  let editOpen = false;
  const savedClientTxIds = new Set();

  const el = (id) => document.getElementById(id);
  const isMrLang = () => typeof I18n === 'undefined' || I18n.getLanguage() === 'mr';
  const tr = (k, fallback) => (typeof I18n !== 'undefined' ? I18n.t(k, fallback) : fallback);

  const getLocalTodayIso = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const escapeHtml = (str) =>
    String(str ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  const init = () => {
    if (!el('modal-voice-manager')) return;
    setupSpeechRecognition();
    bindEvents();
  };

  const setupSpeechRecognition = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const noticeEl = el('voice-mgr-browser-notice');
    const startBtn = el('btn-voice-mgr-start');
    const micBtn = el('voice-mgr-mic-btn');

    if (!SpeechRecognition) {
      speechSupported = false;
      if (noticeEl) noticeEl.style.display = 'flex';
      if (startBtn) startBtn.disabled = true;
      if (micBtn) {
        micBtn.style.opacity = '0.65';
        micBtn.title = tr('voiceMgrUnsupportedNotice', 'या ब्राउझरमध्ये आवाज ओळख उपलब्ध नाही.');
      }
      return;
    }

    speechSupported = true;
    if (noticeEl) noticeEl.style.display = 'none';

    try {
      recognition = new SpeechRecognition();
      recognition.lang = 'mr-IN';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        isListening = true;
        clearAlerts();
        updateListeningVisuals(true);
      };

      recognition.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (item.isFinal) finalText += item[0].transcript;
          else interim += item[0].transcript;
        }
        const combined = (finalText || interim).trim();
        const inputEl = el('voice-mgr-transcript');
        if (inputEl && combined) {
          inputEl.value = combined;
        }
        if (finalText && finalText.trim()) {
          stopListening();
          // Extract for confirmation preview ONLY — NEVER saves automatically
          analyzeTranscript(finalText.trim());
        }
      };

      recognition.onerror = (event) => {
        stopListening();
        const isMr = isMrLang();
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          showError(
            isMr
              ? 'मायक्रोफोन परवानगी नाकारली आहे. कृपया ब्राउझर सेटिंगमध्ये माइक परवानगी द्या किंवा खाली व्यवहार टाइप करा.'
              : 'Microphone permission denied. Please allow mic access in browser settings or type your command below.'
          );
        } else if (event.error === 'network') {
          showError(
            isMr
              ? 'आवाज ओळखण्यासाठी नेटवर्क कनेक्शन आवश्यक आहे. कृपया इंटरनेट तपासा किंवा खाली टाइप करा.'
              : 'Network error during speech recognition. Please check your internet or type below.'
          );
        } else if (event.error === 'audio-capture') {
          showError(
            isMr
              ? 'डिव्हाइसवर मायक्रोफोन आढळला नाही. कृपया खाली व्यवहार टाइप करा.'
              : 'No microphone was detected on this device. Please type your command below.'
          );
        } else if (event.error === 'no-speech') {
          showError(
            isMr
              ? 'आवाज ऐकू आला नाही. कृपया "पुन्हा बोला" दाबून माइकजवळ स्पष्ट बोला.'
              : 'No speech detected. Please tap Retry and speak clearly into your microphone.'
          );
        } else if (event.error !== 'aborted') {
          showError(
            isMr
              ? 'आवाज ओळखण्यात अडचण आली. कृपया पुन्हा बोला किंवा टाइप करा.'
              : 'Speech recognition encountered an error. Please retry or type your entry.'
          );
        }
      };

      recognition.onend = () => {
        isListening = false;
        updateListeningVisuals(false);
      };
    } catch (err) {
      speechSupported = false;
      if (noticeEl) noticeEl.style.display = 'flex';
    }
  };

  const updateListeningVisuals = (listening) => {
    const micBtn = el('voice-mgr-mic-btn');
    const micIcon = el('voice-mgr-mic-icon');
    const wave = el('voice-mgr-listening-wave');
    const statusLabel = el('voice-mgr-status-label');
    const startBtn = el('btn-voice-mgr-start');
    const stopBtn = el('btn-voice-mgr-stop');

    if (micBtn) micBtn.classList.toggle('is-listening', listening);
    if (micIcon) micIcon.className = listening ? 'fas fa-stop' : 'fas fa-microphone';
    if (wave) wave.style.display = listening ? 'flex' : 'none';
    if (startBtn) startBtn.disabled = listening || !speechSupported;
    if (stopBtn) stopBtn.disabled = !listening;
    if (statusLabel) {
      statusLabel.textContent = listening
        ? tr('voiceMgrListeningNow', 'ऐकत आहे... कृपया मराठीत स्पष्ट बोला')
        : isMrLang()
        ? 'माइक बटण दाबून मराठीत बोला'
        : 'Press microphone and speak in Marathi';
    }
  };

  const startListening = () => {
    clearAlerts();
    if (!speechSupported || !recognition) {
      const noticeEl = el('voice-mgr-browser-notice');
      if (noticeEl) noticeEl.style.display = 'flex';
      el('voice-mgr-transcript')?.focus();
      return;
    }
    if (isListening) return;
    try {
      recognition.lang = 'mr-IN';
      recognition.start();
    } catch (err) {
      stopListening();
    }
  };

  const stopListening = () => {
    isListening = false;
    updateListeningVisuals(false);
    if (recognition) {
      try {
        recognition.stop();
      } catch (e) {}
    }
  };

  const clearAlerts = () => {
    const errEl = el('voice-mgr-error');
    const okEl = el('voice-mgr-success');
    if (errEl) {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }
    if (okEl) {
      okEl.textContent = '';
      okEl.style.display = 'none';
    }
  };

  const showError = (msg) => {
    const errEl = el('voice-mgr-error');
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.style.display = 'block';
  };

  const showSuccess = (msg) => {
    const okEl = el('voice-mgr-success');
    if (!okEl) return;
    okEl.textContent = msg;
    okEl.style.display = 'block';
  };

  const resetDraftPanels = () => {
    currentDraft = null;
    currentClientTxId = null;
    editOpen = false;
    const clarEl = el('voice-mgr-clarification');
    const confEl = el('voice-mgr-confirm-card');
    const editEl = el('voice-mgr-edit-panel');
    const pickerEl = el('voice-mgr-worker-picker');
    if (clarEl) clarEl.style.display = 'none';
    if (confEl) confEl.style.display = 'none';
    if (editEl) editEl.style.display = 'none';
    if (pickerEl) {
      pickerEl.style.display = 'none';
      pickerEl.innerHTML = '';
    }
  };

  const resetState = () => {
    stopListening();
    clearAlerts();
    resetDraftPanels();
    const inputEl = el('voice-mgr-transcript');
    if (inputEl) inputEl.value = '';
  };

  const open = () => {
    resetState();
    App.openModal('modal-voice-manager');
  };

  const bindEvents = () => {
    el('btn-open-voice-manager')?.addEventListener('click', open);

    el('voice-mgr-mic-btn')?.addEventListener('click', () => {
      if (isListening) stopListening();
      else startListening();
    });

    el('btn-voice-mgr-start')?.addEventListener('click', startListening);
    el('btn-voice-mgr-stop')?.addEventListener('click', stopListening);

    el('btn-voice-mgr-clear')?.addEventListener('click', () => {
      resetState();
      el('voice-mgr-transcript')?.focus();
    });

    el('btn-voice-mgr-retry')?.addEventListener('click', () => {
      resetState();
      if (speechSupported) startListening();
      else el('voice-mgr-transcript')?.focus();
    });

    el('btn-voice-mgr-analyze')?.addEventListener('click', () => {
      const text = el('voice-mgr-transcript')?.value?.trim() || '';
      analyzeTranscript(text);
    });

    document.querySelectorAll('#voice-mgr-samples .voice-sample-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = chip.dataset.text || '';
        const inputEl = el('voice-mgr-transcript');
        if (inputEl) inputEl.value = text;
        analyzeTranscript(text);
      });
    });

    el('btn-voice-mgr-cancel')?.addEventListener('click', () => {
      resetDraftPanels();
      clearAlerts();
    });

    el('btn-voice-mgr-edit')?.addEventListener('click', () => {
      editOpen = !editOpen;
      const editPanel = el('voice-mgr-edit-panel');
      if (editPanel) editPanel.style.display = editOpen ? 'block' : 'none';
      if (editOpen && currentDraft) {
        syncDraftToEditInputs();
      }
    });

    // Live edit field sync listeners
    [
      'voice-edit-type',
      'voice-edit-date',
      'voice-edit-amount',
      'voice-edit-category',
      'voice-edit-crop',
      'voice-edit-qty',
      'voice-edit-unit',
      'voice-edit-worker',
      'voice-edit-att-status',
      'voice-edit-payment-mode',
      'voice-edit-description',
    ].forEach((fieldId) => {
      const node = el(fieldId);
      if (!node) return;
      node.addEventListener('change', applyEditInputsToDraft);
      node.addEventListener('input', applyEditInputsToDraft);
    });

    el('btn-voice-mgr-confirm')?.addEventListener('click', handleConfirmAndSave);

    // Clear on language toggle so labels inside confirmation card re-render cleanly
    window.addEventListener('languageChanged', () => {
      if (currentDraft && el('modal-voice-manager')?.classList.contains('active')) {
        renderDraftReview();
      }
      updateListeningVisuals(isListening);
    });
  };

  const formatVoiceError = (err, fallbackType = 'analyze') => {
    const isMr = isMrLang();
    const rawMsg = String(err?.message || '').trim();
    const status = Number(err?.status || 0);

    if (
      err?.isTimeout ||
      status === 408 ||
      status === 504 ||
      /timeout|timed out|abort/i.test(rawMsg)
    ) {
      return isMr
        ? 'सर्व्हरकडून प्रतिसाद मिळण्यास वेळ लागला. कृपया पुन्हा प्रयत्न करा.'
        : 'Server took too long to respond. Please try again.';
    }

    if (
      err?.isNetworkError ||
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /failed to fetch|networkerror|load failed|err_connection/i.test(rawMsg)
    ) {
      return isMr
        ? 'सर्व्हरशी संपर्क होत नाही. कृपया पुन्हा प्रयत्न करा.'
        : 'Unable to connect to the server. Please try again.';
    }

    if (status === 401) {
      return isMr
        ? 'लॉगिन सत्र संपले आहे. कृपया पुन्हा लॉगिन करा.'
        : 'Your session has expired. Please log in again.';
    }

    if (status === 503) {
      return isMr ? 'AI सेवा सध्या उपलब्ध नाही.' : 'AI service is currently unavailable.';
    }

    if (err?.isInvalidResponse || status === 502 || status === 500 || status === 404) {
      return isMr
        ? 'माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
        : 'An error occurred while checking details. Please try again.';
    }

    if (status === 400) {
      if (rawMsg && /[^\u0000-\u007F]/.test(rawMsg)) return rawMsg;
      if (/amount|price|quantity|worker|date/i.test(rawMsg)) {
        return isMr ? 'कृपया व्यवहाराची रक्कम व तपशील तपासा.' : rawMsg;
      }
      return rawMsg || (isMr ? 'कृपया व्यवहाराची आवश्यक माहिती तपासा.' : 'Please verify the transaction details.');
    }

    if (rawMsg && !/^Request failed with status \d+$/i.test(rawMsg)) {
      return rawMsg;
    }

    return fallbackType === 'save'
      ? isMr
        ? 'नोंद जतन करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
        : 'Failed to save entry. Please try again.'
      : isMr
        ? 'माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
        : 'Failed to review transaction. Please try again.';
  };

  const analyzeTranscript = async (transcriptText) => {
    const clean = String(transcriptText || '').trim();
    clearAlerts();
    if (!clean) {
      showError(isMrLang() ? 'कृपया मराठीत व्यवहार बोला किंवा टाइप करा.' : 'Please speak or type your farm command.');
      return;
    }
    if (isAnalyzing) return;
    resetDraftPanels();
    isAnalyzing = true;

    const analyzeBtn = el('btn-voice-mgr-analyze');
    if (analyzeBtn) analyzeBtn.disabled = true;

    try {
      const res = await API.farmer.parseVoiceCommand({
        transcript: clean,
        lang: isMrLang() ? 'mr' : 'en',
        clientDate: getLocalTodayIso(),
      });
      currentDraft = res.extracted;
      currentClientTxId = res.clientTxId || `voice_${Date.now()}`;
      editOpen = Boolean(currentDraft.requiresClarification && currentDraft.transactionType !== 'unknown');
      renderDraftReview();
    } catch (err) {
      console.error('[VoiceManager] Analyze failed:', err);
      showError(formatVoiceError(err, 'analyze'));
    } finally {
      isAnalyzing = false;
      if (analyzeBtn) analyzeBtn.disabled = false;
    }
  };

  const evaluateDraftValidation = (draft) => {
    if (!draft) return { valid: false, missing: ['transcript'] };
    const missing = [];
    if (!draft.transactionType || draft.transactionType === 'unknown') {
      missing.push('transactionType');
    } else if (draft.transactionType === 'expense') {
      if (!(Number(draft.amount) > 0)) missing.push('amount');
      if (!draft.category) missing.push('category');
    } else if (draft.transactionType === 'sale') {
      if (!draft.cropName || !String(draft.cropName).trim()) missing.push('cropName');
      if (!(Number(draft.quantity) > 0)) missing.push('quantity');
      if (!(Number(draft.amount) > 0)) missing.push('amount');
    } else if (draft.transactionType === 'payment') {
      if (!draft.workerId) missing.push('workerId');
      if (!(Number(draft.amount) > 0)) missing.push('amount');
    } else if (draft.transactionType === 'attendance') {
      if (!draft.workerId) missing.push('workerId');
      if (!draft.attendanceStatus) missing.push('attendanceStatus');
    }
    return { valid: missing.length === 0, missing };
  };

  const renderDraftReview = () => {
    if (!currentDraft) return;
    const isMr = isMrLang();
    const clarBox = el('voice-mgr-clarification');
    const clarMsg = el('voice-mgr-clarify-msg');
    const workerPicker = el('voice-mgr-worker-picker');
    const confirmCard = el('voice-mgr-confirm-card');
    const confirmBtn = el('btn-voice-mgr-confirm');
    const editPanel = el('voice-mgr-edit-panel');
    const summaryRows = el('voice-mgr-summary-rows');
    const confBadge = el('voice-mgr-confidence-badge');

    const validation = evaluateDraftValidation(currentDraft);
    const needsClarification = !validation.valid || Boolean(currentDraft.requiresClarification);

    if (clarBox && clarMsg) {
      if (needsClarification) {
        const msg = isMr
          ? currentDraft.clarificationMessageMr || 'कृपया अपूर्ण किंवा अस्पष्ट माहिती तपासून पूर्ण करा.'
          : currentDraft.clarificationMessageEn || 'Please clarify or complete the missing details below.';
        clarMsg.textContent = msg;
        clarBox.style.display = 'block';

        // Show worker disambiguation candidates or farm worker selector pills when worker is missing/ambiguous
        if (workerPicker && validation.missing.includes('workerId')) {
          const candidates =
            currentDraft.workerCandidates && currentDraft.workerCandidates.length > 0
              ? currentDraft.workerCandidates
              : currentDraft.availableWorkers || [];
          if (candidates.length > 0) {
            workerPicker.innerHTML = candidates
              .map(
                (w) => `
                <button type="button" class="voice-worker-pick-btn" data-worker-id="${escapeHtml(w.workerId)}" data-worker-name="${escapeHtml(w.name)}">
                  <i class="fas fa-user-check"></i> ${escapeHtml(w.name)}
                </button>`
              )
              .join('');
            workerPicker.style.display = 'flex';
            workerPicker.querySelectorAll('.voice-worker-pick-btn').forEach((btn) => {
              btn.addEventListener('click', () => {
                currentDraft.workerId = btn.dataset.workerId;
                currentDraft.workerName = btn.dataset.workerName;
                currentDraft.requiresClarification = false;
                currentDraft.missingFields = (currentDraft.missingFields || []).filter((f) => f !== 'workerId');
                currentDraft.clarificationMessageMr = '';
                currentDraft.clarificationMessageEn = '';
                renderDraftReview();
              });
            });
          } else {
            workerPicker.style.display = 'none';
          }
        } else if (workerPicker) {
          workerPicker.style.display = 'none';
        }
      } else {
        clarBox.style.display = 'none';
        if (workerPicker) workerPicker.style.display = 'none';
      }
    }

    if (currentDraft.transactionType === 'unknown') {
      if (confirmCard) confirmCard.style.display = 'none';
      return;
    }

    if (confirmCard) confirmCard.style.display = 'block';
    if (confBadge) {
      const pct = Math.round((Number(currentDraft.confidence) || 0.85) * 100);
      confBadge.textContent = isMr ? `अचूकता ${pct}%` : `${pct}% match`;
    }

    if (editPanel) editPanel.style.display = editOpen ? 'block' : 'none';
    syncDraftToEditInputs();

    const rows = buildSummaryRows(currentDraft, isMr);
    if (summaryRows) {
      summaryRows.innerHTML = rows
        .map(
          ([label, val]) => `
            <div class="voice-confirm-row">
              <span class="voice-confirm-row-label">${escapeHtml(label)}</span>
              <span class="voice-confirm-row-val">${escapeHtml(val)}</span>
            </div>`
        )
        .join('');
    }

    if (confirmBtn) {
      confirmBtn.disabled = !validation.valid || isSaving;
    }
  };

  const buildSummaryRows = (d, isMr) => {
    const typeMap = {
      expense: isMr ? 'शेती खर्च' : 'Farm Expense',
      sale: isMr ? 'पीक विक्री' : 'Crop Sale',
      payment: isMr ? 'मजुरी देयक' : 'Worker Payment',
      attendance: isMr ? 'कामगार हजेरी' : 'Worker Attendance',
    };
    const catMapMr = {
      fertilizers: 'खत',
      seeds: 'बियाणे',
      pesticides: 'औषधे',
      irrigation: 'सिंचन',
      fuel: 'इंधन',
      machinery: 'यंत्रसामग्री',
      transport: 'वाहतूक',
      other: 'इतर खर्च',
    };
    const unitMapMr = {
      quintal: 'क्विंटल',
      kg: 'किलो',
      ton: 'टन',
      crates: 'क्रेट्स',
      bags: 'गोणी',
    };
    const attMapMr = {
      present: 'हजर (Present)',
      half_day: 'अर्धा दिवस (Half Day)',
      absent: 'गैरहजर (Absent)',
      overtime: 'ओव्हरटाईम (Overtime)',
    };

    const rows = [[isMr ? 'व्यवहार' : 'Transaction', typeMap[d.transactionType] || d.transactionType]];

    if (d.transactionType === 'expense') {
      const catLabel = isMr ? (catMapMr[d.category] || d.category) : (d.category || '-');
      rows.push([isMr ? 'वस्तू / प्रकार' : 'Category / Item', `${catLabel}${d.description ? ` (${d.description})` : ''}`]);
      rows.push([isMr ? 'रक्कम' : 'Amount', d.amount > 0 ? `₹${Number(d.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
    } else if (d.transactionType === 'sale') {
      const uLabel = isMr ? (unitMapMr[d.unit] || d.unit || 'क्विंटल') : (d.unit || 'quintal');
      rows.push([isMr ? 'पीक' : 'Crop', d.cropName || (isMr ? 'आवश्यक आहे' : 'Required')]);
      rows.push([isMr ? 'प्रमाण' : 'Quantity', d.quantity > 0 ? `${d.quantity} ${uLabel}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
      if (d.rate > 0) {
        rows.push([isMr ? 'दर' : 'Rate', `₹${Number(d.rate).toLocaleString('en-IN')} / ${uLabel}`]);
      }
      rows.push([isMr ? 'एकूण रक्कम' : 'Total Amount', d.amount > 0 ? `₹${Number(d.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
    } else if (d.transactionType === 'payment') {
      rows.push([isMr ? 'कामगार' : 'Worker', d.workerId ? d.workerName : (isMr ? 'निवड आवश्यक आहे' : 'Selection Required')]);
      rows.push([isMr ? 'रक्कम' : 'Amount', d.amount > 0 ? `₹${Number(d.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
      rows.push([
        isMr ? 'देयक स्थिती' : 'Payment Status',
        isMr ? 'जतन केल्यानंतर पेड नोंदवले जाईल' : 'Will be marked Paid after Confirm & Save',
      ]);
    } else if (d.transactionType === 'attendance') {
      rows.push([isMr ? 'कामगार' : 'Worker', d.workerId ? d.workerName : (isMr ? 'निवड आवश्यक आहे' : 'Selection Required')]);
      rows.push([isMr ? 'हजेरी स्थिती' : 'Attendance Status', isMr ? (attMapMr[d.attendanceStatus] || d.attendanceStatus) : (d.attendanceStatus || 'present')]);
    }

    rows.push([isMr ? 'तारीख' : 'Date', d.transactionDate || getLocalTodayIso()]);
    return rows;
  };

  const syncDraftToEditInputs = () => {
    if (!currentDraft) return;
    const type = currentDraft.transactionType || 'expense';
    if (el('voice-edit-type')) el('voice-edit-type').value = type;
    if (el('voice-edit-date')) el('voice-edit-date').value = currentDraft.transactionDate || getLocalTodayIso();
    if (el('voice-edit-amount')) el('voice-edit-amount').value = currentDraft.amount || '';
    if (el('voice-edit-category')) el('voice-edit-category').value = currentDraft.category || 'fertilizers';
    if (el('voice-edit-crop')) el('voice-edit-crop').value = currentDraft.cropName || '';
    if (el('voice-edit-qty')) el('voice-edit-qty').value = currentDraft.quantity || '';
    if (el('voice-edit-unit')) el('voice-edit-unit').value = currentDraft.unit || 'quintal';
    if (el('voice-edit-att-status')) el('voice-edit-att-status').value = currentDraft.attendanceStatus || 'present';
    if (el('voice-edit-payment-mode')) el('voice-edit-payment-mode').value = currentDraft.paymentMode || 'cash';
    if (el('voice-edit-description')) el('voice-edit-description').value = currentDraft.description || '';

    const workerSelect = el('voice-edit-worker');
    if (workerSelect) {
      const workers = currentDraft.availableWorkers || [];
      workerSelect.innerHTML =
        `<option value="">-- कामगार निवडा / Select Worker --</option>` +
        workers.map((w) => `<option value="${escapeHtml(w.workerId)}">${escapeHtml(w.name)}</option>`).join('');
      workerSelect.value = currentDraft.workerId || '';
    }

    // Show only type-relevant edit fields
    if (el('voice-edit-amount-wrap')) el('voice-edit-amount-wrap').style.display = type === 'attendance' ? 'none' : 'block';
    if (el('voice-edit-category-wrap')) el('voice-edit-category-wrap').style.display = type === 'expense' ? 'block' : 'none';
    if (el('voice-edit-sale-wrap')) el('voice-edit-sale-wrap').style.display = type === 'sale' ? 'grid' : 'none';
    if (el('voice-edit-worker-wrap')) el('voice-edit-worker-wrap').style.display = type === 'payment' || type === 'attendance' ? 'grid' : 'none';
    if (el('voice-edit-att-wrap')) el('voice-edit-att-wrap').style.display = type === 'attendance' ? 'block' : 'none';
    if (el('voice-edit-mode-wrap')) el('voice-edit-mode-wrap').style.display = type === 'payment' ? 'block' : 'none';
    if (el('voice-edit-desc-wrap')) el('voice-edit-desc-wrap').style.display = type === 'expense' ? 'block' : 'none';
  };

  const applyEditInputsToDraft = () => {
    if (!currentDraft) return;
    const type = el('voice-edit-type')?.value || currentDraft.transactionType;
    currentDraft.transactionType = type;
    currentDraft.transactionDate = el('voice-edit-date')?.value || getLocalTodayIso();

    const amtVal = parseFloat(el('voice-edit-amount')?.value);
    currentDraft.amount = Number.isFinite(amtVal) && amtVal > 0 ? Math.round(amtVal * 100) / 100 : null;

    if (type === 'expense') {
      currentDraft.category = el('voice-edit-category')?.value || 'other';
      currentDraft.description = el('voice-edit-description')?.value?.trim() || '';
    } else if (type === 'sale') {
      currentDraft.cropName = el('voice-edit-crop')?.value?.trim() || '';
      const qtyVal = parseFloat(el('voice-edit-qty')?.value);
      currentDraft.quantity = Number.isFinite(qtyVal) && qtyVal > 0 ? qtyVal : null;
      currentDraft.unit = el('voice-edit-unit')?.value || 'quintal';
      if (currentDraft.amount > 0 && currentDraft.quantity > 0) {
        currentDraft.rate = Math.round((currentDraft.amount / currentDraft.quantity) * 100) / 100;
      } else {
        currentDraft.rate = null;
      }
    } else if (type === 'payment' || type === 'attendance') {
      const workerSel = el('voice-edit-worker');
      currentDraft.workerId = workerSel?.value || null;
      currentDraft.workerName =
        currentDraft.workerId && workerSel?.selectedOptions?.[0]
          ? workerSel.selectedOptions[0].textContent
          : null;
      if (type === 'attendance') {
        currentDraft.attendanceStatus = el('voice-edit-att-status')?.value || 'present';
      } else {
        currentDraft.paymentMode = el('voice-edit-payment-mode')?.value || 'cash';
      }
    }

    const validation = evaluateDraftValidation(currentDraft);
    currentDraft.requiresClarification = !validation.valid;
    currentDraft.missingFields = validation.missing;
    renderDraftReview();
  };

  const handleConfirmAndSave = async () => {
    if (!currentDraft || isSaving) return;
    const validation = evaluateDraftValidation(currentDraft);
    if (!validation.valid) {
      showError(isMrLang() ? 'कृपया सर्व आवश्यक माहिती तपासा आणि भरा.' : 'Please complete all required fields before saving.');
      return;
    }

    // Duplicate transaction guard against rapid repeated clicks / duplicate confirms
    if (currentClientTxId && savedClientTxIds.has(currentClientTxId)) {
      return;
    }

    clearAlerts();
    isSaving = true;
    const confirmBtn = el('btn-voice-mgr-confirm');
    if (confirmBtn) confirmBtn.disabled = true;

    try {
      const type = currentDraft.transactionType;
      const dateStr = currentDraft.transactionDate || getLocalTodayIso();

      if (type === 'expense') {
        await API.farmer.createExpense({
          cropName: currentDraft.cropName || 'General Farm',
          category: currentDraft.category,
          amount: Number(currentDraft.amount),
          date: dateStr,
          description: currentDraft.description || '',
          paymentMode: 'cash',
          clientTxId: currentClientTxId,
        });
      } else if (type === 'sale') {
        const qty = Number(currentDraft.quantity);
        const total = Number(currentDraft.amount);
        const unitPrice = Number(currentDraft.rate) > 0 ? Number(currentDraft.rate) : Math.round((total / qty) * 100) / 100;
        await API.farmer.createSale({
          cropName: currentDraft.cropName,
          quantity: qty,
          unit: currentDraft.unit || 'quintal',
          unitPrice,
          totalRevenue: total,
          saleDate: dateStr,
          paymentStatus: 'received',
          amountReceived: total,
          clientTxId: currentClientTxId,
        });
      } else if (type === 'payment') {
        await API.farmer.createPayment({
          workerId: currentDraft.workerId,
          amount: Number(currentDraft.amount),
          date: dateStr,
          paymentMode: currentDraft.paymentMode || 'cash',
          notes: 'Recorded via Marathi Voice Farm Manager',
          clientTxId: currentClientTxId,
        });
      } else if (type === 'attendance') {
        await API.farmer.markAttendance({
          workerId: currentDraft.workerId,
          date: dateStr,
          status: currentDraft.attendanceStatus || 'present',
          clientTxId: currentClientTxId,
        });
      }

      if (currentClientTxId) savedClientTxIds.add(currentClientTxId);

      // Refresh Farmer Dashboard summary cards, charts, Live Activity, and active tab
      if (typeof FarmerDashboard !== 'undefined') {
        if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
        if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
      }

      const okMsg = tr('voiceMgrSaveSuccess', 'तुमची नोंद यशस्वीरित्या जतन केली गेली!');
      resetDraftPanels();
      const inputEl = el('voice-mgr-transcript');
      if (inputEl) inputEl.value = '';
      showSuccess(`✅ ${okMsg}`);
      if (typeof App !== 'undefined' && typeof App.showToast === 'function') {
        App.showToast(okMsg, 'success');
      }
    } catch (err) {
      console.error('[VoiceManager] Save failed:', err);
      showError(formatVoiceError(err, 'save'));
    } finally {
      isSaving = false;
      if (confirmBtn && currentDraft) {
        const check = evaluateDraftValidation(currentDraft);
        confirmBtn.disabled = !check.valid;
      }
    }
  };

  return {
    init,
    open,
    resetState,
    analyzeTranscript,
    handleConfirmAndSave,
  };
})();

if (typeof window !== 'undefined') {
  window.VoiceManager = VoiceManager;
}

document.addEventListener('DOMContentLoaded', () => {
  VoiceManager.init();
});
