/**
 * Farm Ledger - Unified Smart Farm AI Assistant 2.0
 * Combines Shetkari Mitra AI + Marathi Voice-Based Farm Manager into ONE assistant:
 * - Bilingual Marathi / English Speech-to-Text (with editable transcript preview & retry)
 * - Modular Text-to-Speech (Marathi / English, mute & Stop Speaking controls, safe fallback)
 * - Unified per-farmer conversation history (text + voice) with follow-up context
 * - Live Farm Ledger Q&A, Daily Farm Report, Weather & Crop Doctor history
 * - Interactive Transaction Confirmation & Edit cards (NEVER auto-saves)
 */

const MarathiAssistant = (() => {
  let isOpen = false;
  let isListening = false;
  let isProcessing = false;
  let isSpeaking = false;
  let isSavingAction = false;
  let isMuted = localStorage.getItem('farm_assistant_muted') === 'true';
  let voiceLang = localStorage.getItem('farm_assistant_voice_lang') === 'en-IN' ? 'en-IN' : 'mr-IN';
  let pendingInputMode = 'text';
  let isVoiceBrandMode = false;
  let loadedFarmerId = null;
  let recognition = null;
  let speechSupported = false;
  const savedClientTxIds = new Set();

  let dom = {};

  // =========================================================================
  // MODULAR TEXT-TO-SPEECH ADAPTER (Browser Web Speech API; easily swappable)
  // =========================================================================
  const VoiceTTS = (() => {
    let voices = [];

    const refreshVoices = () => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        voices = window.speechSynthesis.getVoices() || [];
      } catch (e) {
        voices = [];
      }
    };

    const pickVoiceForLang = (targetLang) => {
      refreshVoices();
      if (!voices.length) return null;
      const isEn = String(targetLang || '').toLowerCase().startsWith('en');
      if (isEn) {
        return (
          voices.find((v) => v.lang === 'en-IN' || v.lang === 'en_IN') ||
          voices.find((v) => v.lang?.startsWith('en-')) ||
          voices[0]
        );
      }
      return (
        voices.find((v) => v.lang === 'mr-IN' || v.lang === 'mr_IN' || v.lang?.startsWith('mr')) ||
        voices.find((v) => v.lang === 'hi-IN' || v.lang === 'hi_IN' || v.lang?.startsWith('hi')) ||
        voices.find((v) => v.lang === 'en-IN' || v.lang === 'en_IN') ||
        voices[0]
      );
    };

    const isAvailable = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

    const stop = () => {
      if (!isAvailable()) return;
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
      setSpeakingState(false);
    };

    const speak = (rawText, langCode = 'mr') => {
      if (isMuted || !isAvailable()) return false;
      const cleanSpeech = cleanTextForSpeech(rawText);
      if (!cleanSpeech) return false;

      stop();
      try {
        const utterance = new SpeechSynthesisUtterance(cleanSpeech);
        const preferredVoice = pickVoiceForLang(langCode);
        utterance.lang = preferredVoice?.lang || (langCode === 'en' ? 'en-IN' : 'mr-IN');
        if (preferredVoice) utterance.voice = preferredVoice;
        utterance.rate = 0.95;
        utterance.pitch = 1.0;

        utterance.onstart = () => setSpeakingState(true);
        utterance.onend = () => setSpeakingState(false);
        utterance.onerror = () => setSpeakingState(false);

        window.speechSynthesis.speak(utterance);
        return true;
      } catch (e) {
        setSpeakingState(false);
        return false;
      }
    };

    if (isAvailable()) {
      refreshVoices();
      if (window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = refreshVoices;
      }
    }

    return { isAvailable, speak, stop };
  })();

  const isEnUi = () => {
    if (voiceLang === 'en-IN') return true;
    return typeof I18n !== 'undefined' && I18n.getLanguage() === 'en';
  };

  const getLocalTodayIso = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };

  const init = () => {
    cacheDom();
    if (!dom.fab || !dom.window) return;
    setupSpeechRecognition();
    updateVoiceLangUI();
    updateMuteUI();
    bindEvents();
    loadInitialGreeting();
  };

  const cacheDom = () => {
    dom = {
      fab: document.getElementById('marathi-assistant-fab'),
      window: document.getElementById('marathi-assistant-window'),
      headerTitle: document.getElementById('assistant-header-title'),
      closeBtn: document.getElementById('btn-assistant-close'),
      voiceLangBtn: document.getElementById('btn-assistant-voice-lang'),
      stopSpeakBtn: document.getElementById('btn-assistant-stop-speak'),
      muteBtn: document.getElementById('btn-assistant-mute-toggle'),
      clearBtn: document.getElementById('btn-assistant-clear'),
      body: document.getElementById('assistant-chat-body'),
      form: document.getElementById('assistant-input-form'),
      input: document.getElementById('assistant-text-input'),
      micBtn: document.getElementById('btn-assistant-mic'),
      sendBtn: document.getElementById('btn-assistant-send'),
      quickChips: document.getElementById('assistant-quick-chips'),
      listeningBanner: document.getElementById('assistant-listening-banner'),
      stopListenBtn: document.getElementById('btn-assistant-stop-listen'),
      processingBanner: document.getElementById('assistant-processing-banner'),
      speakingBanner: document.getElementById('assistant-speaking-banner'),
      bannerStopSpeakBtn: document.getElementById('btn-assistant-banner-stop-speak'),
      transcriptPreview: document.getElementById('assistant-transcript-preview'),
      transcriptPreviewText: document.getElementById('assistant-transcript-preview-text'),
      retryMicBtn: document.getElementById('btn-assistant-retry-mic'),
      clearInputBtn: document.getElementById('btn-assistant-clear-input'),
      confirmTranscriptBtn: document.getElementById('btn-assistant-confirm-transcript'),
      statusText: document.getElementById('assistant-status-text'),
      dashboardVoiceBtn: document.getElementById('btn-open-voice-manager'),
    };
  };

  const setSpeakingState = (speaking) => {
    isSpeaking = speaking;
    if (dom.speakingBanner) dom.speakingBanner.style.display = speaking ? 'flex' : 'none';
    if (dom.stopSpeakBtn) dom.stopSpeakBtn.style.display = speaking ? 'flex' : 'none';
    if (dom.statusText && !isListening && !isProcessing) {
      dom.statusText.textContent = speaking
        ? isEnUi() ? '🔊 Speaking...' : '🔊 बोलत आहे...'
        : isEnUi() ? 'Online' : 'ऑनलाइन';
    }
  };

  const setProcessingState = (processing) => {
    isProcessing = processing;
    if (dom.processingBanner) dom.processingBanner.style.display = processing ? 'flex' : 'none';
    if (dom.sendBtn) dom.sendBtn.disabled = processing;
    if (dom.statusText && !isListening) {
      dom.statusText.textContent = processing
        ? isEnUi() ? '⏳ Processing...' : '⏳ तपासत आहे...'
        : isEnUi() ? 'Online' : 'ऑनलाइन';
    }
  };

  const hideTranscriptPreview = () => {
    if (dom.transcriptPreview) dom.transcriptPreview.style.display = 'none';
    if (dom.transcriptPreviewText) dom.transcriptPreviewText.textContent = '';
  };

  const showTranscriptPreview = (text) => {
    if (!text) return hideTranscriptPreview();
    if (dom.transcriptPreviewText) dom.transcriptPreviewText.textContent = text;
    if (dom.transcriptPreview) dom.transcriptPreview.style.display = 'flex';
  };

  // =========================================================================
  // 1. SPEECH RECOGNITION (mr-IN / en-IN, Explicit User Trigger Only)
  // =========================================================================
  const setupSpeechRecognition = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      speechSupported = false;
      if (dom.micBtn) {
        dom.micBtn.title = 'या ब्राउझरमध्ये आवाज ओळख उपलब्ध नाही (कृपया टाइप करा)';
        dom.micBtn.style.opacity = '0.6';
      }
      return;
    }

    speechSupported = true;
    try {
      recognition = new SpeechRecognition();
      recognition.lang = voiceLang;
      recognition.continuous = false; // Never keep mic continuously listening without explicit user action
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        isListening = true;
        updateListeningUI(true);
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
        if (combined) {
          pendingInputMode = 'voice';
          if (dom.input) dom.input.value = combined;
          showTranscriptPreview(combined);
        }
        if (finalText && finalText.trim()) {
          stopListening();
          // Display recognized transcript for user review/edit/retry BEFORE processing
          if (dom.input) dom.input.focus();
        }
      };

      recognition.onerror = (event) => {
        stopListening();
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          showBotMessage(
            '⚠️ माइक वापरण्याची परवानगी नाकारली आहे. कृपया ब्राउझर सेटिंगमध्ये माइक परवानगी द्या किंवा खाली प्रश्न / व्यवहार टाइप करा.',
            null,
            [],
            { skipSpeak: true }
          );
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          showBotMessage(
            '⚠️ आवाज स्पष्ट ओळखला गेला नाही. कृपया **पुन्हा बोला** किंवा खाली मजकूर टाइप करा.',
            null,
            [],
            { skipSpeak: true }
          );
        }
      };

      recognition.onend = () => {
        stopListening();
      };
    } catch (err) {
      speechSupported = false;
      console.warn('SpeechRecognition init warning:', err.message);
    }
  };

  const startListening = () => {
    const LiveSpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!speechSupported || !recognition || !LiveSpeechRecognition) {
      showBotMessage(
        'ℹ️ या ब्राउझरमध्ये आवाज ओळख उपलब्ध नाही. कृपया खाली प्रश्न किंवा व्यवहार टाइप करा.',
        null,
        [],
        { skipSpeak: true }
      );
      if (dom.input) dom.input.focus();
      return;
    }

    VoiceTTS.stop();
    try {
      recognition.lang = voiceLang;
      pendingInputMode = 'voice';
      hideTranscriptPreview();
      if (dom.input) dom.input.value = '';
      recognition.start();
    } catch (e) {
      stopListening();
    }
  };

  const stopListening = () => {
    isListening = false;
    updateListeningUI(false);
    if (recognition) {
      try {
        recognition.stop();
      } catch (e) {}
    }
  };

  const toggleListening = () => {
    if (isListening) stopListening();
    else startListening();
  };

  const applyBrandHeading = () => {
    if (!dom.headerTitle) return;
    const isEn = typeof I18n !== 'undefined' && I18n.getLanguage() === 'en';
    dom.headerTitle.textContent = isEn ? 'Shetisathi AI' : 'शेतीसाथी AI';
  };

  const updateListeningUI = (listening) => {
    if (dom.micBtn) {
      dom.micBtn.classList.toggle('is-listening', listening);
      dom.micBtn.innerHTML = listening ? '<i class="fas fa-stop"></i>' : '<i class="fas fa-microphone"></i>';
      dom.micBtn.title = listening ? 'शेतीसाथी AI – ऐकणे थांबवा' : 'शेतीसाथी AI – माइक दाबून मराठीत बोला';
    }
    if (dom.listeningBanner) dom.listeningBanner.style.display = listening ? 'flex' : 'none';
    if (dom.statusText && !isProcessing) {
      dom.statusText.textContent = listening
        ? isEnUi() ? '🎙️ Listening...' : '🎙️ ऐकत आहे... बोला'
        : isEnUi() ? 'Online' : 'ऑनलाइन';
    }
  };

  const updateVoiceLangUI = () => {
    if (dom.voiceLangBtn) {
      dom.voiceLangBtn.textContent = voiceLang === 'en-IN' ? 'EN' : 'MR';
      dom.voiceLangBtn.title =
        voiceLang === 'en-IN' ? 'Voice: English (Click for Marathi)' : 'आवाज: मराठी (EN साठी क्लिक करा)';
    }
    if (recognition) recognition.lang = voiceLang;
  };

  const toggleVoiceLang = () => {
    voiceLang = voiceLang === 'mr-IN' ? 'en-IN' : 'mr-IN';
    localStorage.setItem('farm_assistant_voice_lang', voiceLang);
    updateVoiceLangUI();
    if (window.App && App.showToast) {
      App.showToast(
        voiceLang === 'en-IN' ? 'Speech language switched to English (en-IN)' : 'आवाज भाषा मराठी (mr-IN) निवडली आहे',
        'info',
        2000
      );
    }
  };

  const toggleMute = () => {
    isMuted = !isMuted;
    localStorage.setItem('farm_assistant_muted', String(isMuted));
    if (isMuted) VoiceTTS.stop();
    updateMuteUI();
  };

  const updateMuteUI = () => {
    if (!dom.muteBtn) return;
    dom.muteBtn.classList.toggle('is-muted', isMuted);
    dom.muteBtn.innerHTML = isMuted ? '<i class="fas fa-volume-xmark"></i>' : '<i class="fas fa-volume-high"></i>';
    dom.muteBtn.title = isMuted ? 'आवाज सुरू करा (Unmute)' : 'आवाज बंद करा (Mute)';
  };

  const cleanTextForSpeech = (text) => {
    if (!text) return '';
    return String(text)
      .replace(/[*#_~`]/g, '')
      .replace(/[🌱🌾💰👷📊💡📌✅⚠️•↳━ℹ️📋🩺🌦️🌧️📅🌿🌡️💵🟢🔴📈📉🙏🤖🎙️🔊]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // =========================================================================
  // 2. EVENT WIRING
  // =========================================================================
  const bindEvents = () => {
    dom.fab?.addEventListener('click', toggleAssistant);
    dom.dashboardVoiceBtn?.addEventListener('click', () => openAssistant({ fromVoiceButton: true }));
    dom.closeBtn?.addEventListener('click', closeAssistant);
    dom.voiceLangBtn?.addEventListener('click', toggleVoiceLang);
    dom.muteBtn?.addEventListener('click', toggleMute);
    dom.stopSpeakBtn?.addEventListener('click', () => VoiceTTS.stop());
    dom.bannerStopSpeakBtn?.addEventListener('click', () => VoiceTTS.stop());
    dom.clearBtn?.addEventListener('click', startNewConversation);
    dom.micBtn?.addEventListener('click', toggleListening);
    dom.stopListenBtn?.addEventListener('click', stopListening);

    dom.retryMicBtn?.addEventListener('click', () => {
      hideTranscriptPreview();
      startListening();
    });

    dom.clearInputBtn?.addEventListener('click', () => {
      pendingInputMode = 'text';
      if (dom.input) dom.input.value = '';
      hideTranscriptPreview();
      dom.input?.focus();
    });

    dom.confirmTranscriptBtn?.addEventListener('click', () => {
      const q = dom.input ? dom.input.value.trim() : '';
      if (q) handleSubmit(q, { inputMode: pendingInputMode || 'voice' });
    });

    dom.input?.addEventListener('input', () => {
      if (dom.transcriptPreview && dom.transcriptPreview.style.display !== 'none') {
        if (dom.transcriptPreviewText) dom.transcriptPreviewText.textContent = dom.input.value;
      }
    });

    dom.form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const query = dom.input ? dom.input.value.trim() : '';
      if (query) {
        handleSubmit(query, { inputMode: pendingInputMode === 'voice' ? 'voice' : 'text' });
      }
    });

    dom.quickChips?.addEventListener('click', (e) => {
      const btn = e.target.closest('.quick-chip-btn');
      if (btn) {
        pendingInputMode = 'text';
        handleSubmit(btn.dataset.query || btn.textContent.trim(), { inputMode: 'text' });
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) closeAssistant();
    });

    syncUserRole();
    window.addEventListener('auth:expired', resetState);
    window.addEventListener('languageChanged', applyBrandHeading);
  };

  const resetState = () => {
    stopListening();
    VoiceTTS.stop();
    setProcessingState(false);
    hideTranscriptPreview();
    pendingInputMode = 'text';
    loadedFarmerId = null;
    if (dom.input) dom.input.value = '';
    if (dom.body) {
      dom.body.innerHTML = '';
      loadInitialGreeting();
    }
    if (isOpen) {
      isOpen = false;
      dom.window?.classList.add('minimized');
    }
    syncUserRole();
  };

  const syncUserRole = () => {
    const user = API.getUser();
    const uid = user && (user._id || user.id);
    const canUse = API.isAuthenticated() && user && (user.role === 'farmer' || user.role === 'worker');
    if (dom.fab) dom.fab.style.display = canUse && !isOpen ? 'flex' : 'none';

    if (!canUse) {
      if (isOpen) closeAssistant();
      return;
    }

    if (user.role === 'farmer' && uid && loadedFarmerId !== uid) {
      loadedFarmerId = uid;
      loadConversationHistory();
    } else if (user.role === 'worker' && loadedFarmerId !== `w_${uid}`) {
      loadedFarmerId = `w_${uid}`;
      if (dom.body) {
        dom.body.innerHTML = '';
        loadInitialGreeting();
      }
    }
  };

  const toggleAssistant = () => {
    if (isOpen) closeAssistant();
    else openAssistant();
  };

  const openAssistant = (opts = {}) => {
    const user = API.getUser();
    if (!API.isAuthenticated() || !user || (user.role !== 'farmer' && user.role !== 'worker')) return;
    isOpen = true;
    isVoiceBrandMode = Boolean(opts.fromVoiceButton);
    applyBrandHeading();
    dom.window?.classList.remove('minimized');
    if (dom.fab) dom.fab.style.display = 'none';
    // If only the default greeting is visible and user launched Voice Assistant ("शेतीसाथी AI"), show Shetisathi AI greeting
    if (isVoiceBrandMode && dom.body && dom.body.children.length === 1 && dom.body.firstElementChild?.dataset?.greeting === '1') {
      dom.body.innerHTML = '';
      loadInitialGreeting();
    }
    if (opts.fromVoiceButton && !speechSupported) {
      showBotMessage(
        'ℹ️ शेतीसाथी AI: या ब्राउझरमध्ये आवाज ओळख उपलब्ध नाही. तुम्ही खाली मराठीत किंवा इंग्रजीत टाइप करू शकता.',
        null,
        [],
        { skipSpeak: true, brandVoice: true }
      );
    }
    dom.input?.focus();
    scrollToBottom();
  };

  const closeAssistant = () => {
    isOpen = false;
    stopListening();
    VoiceTTS.stop();
    dom.window?.classList.add('minimized');
    if (dom.fab) {
      const user = API.getUser();
      const canUse = API.isAuthenticated() && user && (user.role === 'farmer' || user.role === 'worker');
      dom.fab.style.display = canUse ? 'flex' : 'none';
    }
  };

  // =========================================================================
  // 3. CONVERSATION HISTORY (Persisted per Farmer, Zero Mixing)
  // =========================================================================
  const loadConversationHistory = async () => {
    try {
      const res = await API.farmer.getAssistantHistory();
      if (dom.body && (dom.body.querySelector('.chat-msg.user') || isProcessing)) {
        return;
      }
      if (!res?.success || !Array.isArray(res.messages) || res.messages.length === 0) {
        if (dom.body) {
          dom.body.innerHTML = '';
          loadInitialGreeting();
        }
        return;
      }
      if (dom.body) dom.body.innerHTML = '';
      res.messages.forEach((m) => {
        if (m.role === 'user') {
          showUserMessage(m.text, { inputMode: m.inputMode || 'text', timeOverride: m.createdAt });
        } else {
          showBotMessage(m.text, m.speechText || null, [], {
            skipSpeak: true,
            timeOverride: m.createdAt,
            inputMode: m.inputMode || 'text',
            lang: m.lang || 'mr',
          });
        }
      });
      renderQuickChips(getDefaultChipsForFarmer());
    } catch (e) {
      if (dom.body && dom.body.children.length === 0) loadInitialGreeting();
    }
  };

  const startNewConversation = async () => {
    stopListening();
    VoiceTTS.stop();
    hideTranscriptPreview();
    const user = API.getUser();
    if (user?.role === 'farmer' && API.isAuthenticated()) {
      try {
        await API.farmer.newAssistantConversation();
      } catch (e) {}
    }
    if (dom.body) {
      dom.body.innerHTML = '';
      loadInitialGreeting();
    }
  };

  const getDefaultChipsForFarmer = () => [
    '📋 माझा आजचा शेती Report सांग',
    '📑 मागील महिन्याचा संपूर्ण रिपोर्ट तयार कर',
    '💰 या महिन्यात माझा खर्च किती झाला?',
    '🌦️ आजचा हवामान अंदाज सांगा',
    '👷 मजुरांची बाकी मजुरी',
  ];

  const loadInitialGreeting = () => {
    const user = API.getUser();
    if (user?.role === 'worker') {
      const workerName = user?.name || 'कामगार मित्र';
      const greetingText = `🙏 **राम राम, ${workerName}!**\n\nमी आपला **शेतीसाथी AI (कामगार सहाय्यक)** आहे. आपली हजेरी, कामाचे दिवस आणि शिल्लक मजुरी मी मराठीत सांगू शकतो.`;
      showBotMessage(
        greetingText,
        null,
        ['👷 माझी हजेरी व कामाचे दिवस', '💰 माझी शिल्लक मजुरी किती?', '📋 हजेरी दुरुस्ती कशी करावी?'],
        { skipSpeak: true }
      );
      return;
    }

    const farmerName = user?.name || 'शेतकरी मित्र';
    const farmName = user?.farmName || 'आपले शेत';
    const greetingText = `🙏 **राम राम, ${farmerName}!**\n\nमी आपला **शेतीसाथी AI** सहाय्यक आहे. आपण **${farmName}** साठी बोलून किंवा टाइप करून खर्च, पीक विक्री, मजुरी, हजेरी, शेती कामे व आठवणी जोडू शकता, किंवा **PDF / Excel शेती रिपोर्ट** तयार करू शकता.`;
    showBotMessage(greetingText, null, getDefaultChipsForFarmer(), { skipSpeak: true, isGreeting: true });
  };

  // =========================================================================
  // 4. MESSAGE RENDERERS (With Voice Badge + Inline Transaction Cards)
  // =========================================================================
  const formatMsgTime = (dt) => {
    const d = dt ? new Date(dt) : new Date();
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('mr-IN', { hour: '2-digit', minute: '2-digit' });
  };

  const showUserMessage = (text, opts = {}) => {
    const time = formatMsgTime(opts.timeOverride);
    const isVoice = opts.inputMode === 'voice';
    const msgEl = document.createElement('div');
    msgEl.className = 'chat-msg user';
    msgEl.innerHTML = `
      <div class="msg-bubble">${escapeHtml(text)}</div>
      <div class="msg-meta">
        ${isVoice ? `<span class="msg-voice-badge"><i class="fas fa-microphone"></i> ${isEnUi() ? 'Shetisathi AI' : 'शेतीसाथी AI'}</span>` : ''}
        <span>${time}</span>
      </div>
    `;
    dom.body?.appendChild(msgEl);
    scrollToBottom();
  };

  const triggerAuthenticatedDownload = async (endpoint, filename, btnEl) => {
    const token = localStorage.getItem('farm_ledger_token');
    if (!token) return;
    if (btnEl) btnEl.disabled = true;
    try {
      const baseUrl = window.API?.BASE_URL || '';
      const res = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      if (!blob || blob.size < 20) throw new Error('Empty report file');
      const dlUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(dlUrl);
      if (window.App?.showToast) App.showToast(`✅ ${filename} downloaded`, 'success');
    } catch (e) {
      if (window.App?.showToast) App.showToast('रिपोर्ट डाउनलोड करता आला नाही.', 'error');
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  };

  const showBotMessage = (text, speechText = null, quickReplies = [], opts = {}) => {
    const time = formatMsgTime(opts.timeOverride);
    const formattedHtml = formatMarkdown(text);
    const speechToUse = speechText || cleanTextForSpeech(text);
    const langCode = opts.lang === 'en' ? 'en' : 'mr';
    const isEn = langCode === 'en';
    const botBrandLabel = opts.inputMode === 'voice'
      ? `🎙️ ${isEn ? 'Shetisathi AI' : 'शेतीसाथी AI'}`
      : `🌱 ${isEn ? 'Shetisathi AI' : 'शेतीसाथी AI'}`;

    let stepsHtml = '';
    if (Array.isArray(opts.planSteps) && opts.planSteps.length > 0) {
      stepsHtml = `<div class="assistant-plan-steps">${opts.planSteps
        .map(
          (st) =>
            `<div class="assistant-plan-step is-${st.status === 'done' ? 'done' : 'warning'}"><i class="fas fa-${
              st.status === 'done' ? 'circle-check' : 'triangle-exclamation'
            }"></i><span>${st.stepNumber}. ${escapeHtml(isEn ? st.titleEn : st.titleMr)}</span></div>`
        )
        .join('')}</div>`;
    }

    let downloadsHtml = '';
    if (Array.isArray(opts.reportDownloads) && opts.reportDownloads.length > 0) {
      downloadsHtml = `<div class="assistant-download-row">${opts.reportDownloads
        .map(
          (d, i) =>
            `<button type="button" class="btn-assistant-download" data-dl-idx="${i}"><i class="fas fa-${
              d.format === 'pdf' ? 'file-pdf' : 'file-excel'
            }"></i> ${escapeHtml(isEn ? d.labelEn || d.filename : d.labelMr || d.filename)}</button>`
        )
        .join('')}</div>`;
    }

    const msgEl = document.createElement('div');
    msgEl.className = 'chat-msg bot';
    if (opts.isGreeting) msgEl.dataset.greeting = '1';
    msgEl.innerHTML = `
      <div class="msg-bubble">${stepsHtml}${formattedHtml}${downloadsHtml}</div>
      <div class="msg-meta">
        <span>${botBrandLabel} • ${time}</span>
        <button type="button" class="btn-speak-replay" title="पुन्हा ऐका">
          <i class="fas fa-volume-high"></i> ${isEn ? 'Listen' : 'ऐका'}
        </button>
      </div>
    `;

    msgEl.querySelectorAll('.btn-assistant-download').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.dlIdx);
        const item = opts.reportDownloads?.[idx];
        if (item) triggerAuthenticatedDownload(item.endpoint, item.filename, btn);
      });
    });

    msgEl.querySelector('.btn-speak-replay')?.addEventListener('click', () => {
      VoiceTTS.speak(speechToUse, langCode);
    });

    dom.body?.appendChild(msgEl);
    scrollToBottom();

    if (Array.isArray(quickReplies) && quickReplies.length > 0) {
      renderQuickChips(quickReplies);
    }

    if (!opts.skipSpeak && !isMuted && speechToUse) {
      VoiceTTS.speak(speechToUse, langCode);
    }
  };

  const renderTaskDraftCard = (extracted, clientTxId, lang = 'mr') => {
    if (!extracted || !dom.body) return;
    const isMr = lang !== 'en';
    const cardWrap = document.createElement('div');
    cardWrap.className = 'chat-msg bot';
    cardWrap.style.maxWidth = '98%';

    const card = document.createElement('div');
    card.className = 'assistant-action-card assistant-task-draft-card';
    card.dataset.clientTxId = clientTxId;
    card.innerHTML = `
      <div class="assistant-action-card-header">
        <h4><i class="fas fa-calendar-check text-primary"></i> ${isMr ? 'काम / आठवण तपासा' : 'Review Task / Reminder'}</h4>
        <span class="action-conf-badge">${isMr ? (extracted.taskType === 'reminder' ? 'आठवण' : 'काम') : extracted.taskType}</span>
      </div>
      <div class="action-summary-rows">
        <div class="action-summary-row"><span class="action-summary-label">${isMr ? 'तपशील' : 'Title'}</span><span class="action-summary-val">${escapeHtml(extracted.title || '')}</span></div>
        ${extracted.cropName ? `<div class="action-summary-row"><span class="action-summary-label">${isMr ? 'पीक' : 'Crop'}</span><span class="action-summary-val">${escapeHtml(extracted.cropName)}</span></div>` : ''}
        <div class="action-summary-row"><span class="action-summary-label">${isMr ? 'नियोजित तारीख' : 'Due Date'}</span><span class="action-summary-val"><input type="date" class="task-due-input" value="${escapeHtml(extracted.dueDate || getLocalTodayIso())}" style="border:1px solid #cbd5e1;border-radius:6px;padding:3px 6px;font-size:0.8rem;"></span></div>
      </div>
      <div class="action-card-buttons">
        <button type="button" class="btn-card-action is-cancel">${isMr ? 'रद्द करा' : 'Cancel'}</button>
        <button type="button" class="btn-card-action is-confirm"><i class="fas fa-check"></i> ${isMr ? 'पुष्टी करा आणि जतन करा' : 'Confirm & Save'}</button>
      </div>
    `;
    cardWrap.appendChild(card);
    dom.body.appendChild(cardWrap);

    card.querySelector('.is-cancel')?.addEventListener('click', () => {
      cardWrap.remove();
      showBotMessage(isMr ? '❌ कामाची नोंद रद्द केली.' : '❌ Task draft cancelled.', null, [], { skipSpeak: true });
    });

    card.querySelector('.is-confirm')?.addEventListener('click', async () => {
      if (savedClientTxIds.has(clientTxId)) return;
      const btn = card.querySelector('.is-confirm');
      if (btn) btn.disabled = true;
      try {
        const dueDate = card.querySelector('.task-due-input')?.value || extracted.dueDate;
        await API.farmer.createTask({
          title: extracted.title,
          taskType: extracted.taskType || 'task',
          cropName: extracted.cropName || '',
          dueDate,
          priority: extracted.priority || 'medium',
          clientTxId,
        });
        savedClientTxIds.add(clientTxId);
        card.querySelector('.action-card-buttons').innerHTML = `<span class="text-success" style="font-weight:700;font-size:0.82rem;"><i class="fas fa-circle-check"></i> ${isMr ? 'जतन केले गेले' : 'Saved'}</span>`;
        showBotMessage(isMr ? '✅ शेती काम / आठवण यशस्वीरित्या जतन केली आहे!' : '✅ Farm task/reminder saved!', null, [], { lang });
      } catch (err) {
        if (btn) btn.disabled = false;
        showBotMessage(`⚠️ ${formatAssistantError(err, 'save')}`, null, [], { skipSpeak: true });
      }
    });
    scrollToBottom();
  };

  const renderDeleteConfirmCard = (deleteDraft, lang = 'mr') => {
    if (!deleteDraft || !dom.body) return;
    const isMr = lang !== 'en';
    const cardWrap = document.createElement('div');
    cardWrap.className = 'chat-msg bot';
    cardWrap.style.maxWidth = '98%';

    const card = document.createElement('div');
    card.className = 'assistant-action-card assistant-delete-confirm-card';
    card.innerHTML = `
      <div class="assistant-action-card-header">
        <h4 style="color:#b91c1c;"><i class="fas fa-trash-can"></i> ${isMr ? 'नोंद हटवण्याची पुष्टी' : 'Confirm Deletion'}</h4>
        <span class="action-conf-badge" style="background:#fee2e2;color:#991b1b;">${escapeHtml(deleteDraft.entityType)}</span>
      </div>
      <div class="action-summary-rows">
        <div class="action-summary-row"><span class="action-summary-label">${isMr ? 'नोंद' : 'Record'}</span><span class="action-summary-val">${escapeHtml(deleteDraft.label || '')}</span></div>
        ${deleteDraft.amount > 0 ? `<div class="action-summary-row"><span class="action-summary-label">${isMr ? 'रक्कम' : 'Amount'}</span><span class="action-summary-val">₹${Number(deleteDraft.amount).toLocaleString('en-IN')}</span></div>` : ''}
      </div>
      <div class="action-card-buttons">
        <button type="button" class="btn-card-action is-cancel">${isMr ? 'रद्द करा' : 'Cancel'}</button>
        <button type="button" class="btn-card-action is-danger"><i class="fas fa-trash"></i> ${isMr ? 'होय, हटवा (Confirm Delete)' : 'Confirm Delete'}</button>
      </div>
    `;
    cardWrap.appendChild(card);
    dom.body.appendChild(cardWrap);

    card.querySelector('.is-cancel')?.addEventListener('click', () => {
      cardWrap.remove();
      showBotMessage(isMr ? '✅ नोंद सुरक्षित आहे (हटवली नाही).' : '✅ Record kept safely (not deleted).', null, [], { skipSpeak: true });
    });

    card.querySelector('.is-danger')?.addEventListener('click', async () => {
      const btn = card.querySelector('.is-danger');
      if (btn) btn.disabled = true;
      try {
        const token = localStorage.getItem('farm_ledger_token');
        const baseUrl = window.API?.BASE_URL || '';
        const res = await fetch(`${baseUrl}${deleteDraft.endpoint}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.message || 'Delete failed');
        card.querySelector('.action-card-buttons').innerHTML = `<span class="text-danger" style="font-weight:700;font-size:0.82rem;"><i class="fas fa-check"></i> ${isMr ? 'हटवले गेले' : 'Deleted'}</span>`;
        if (typeof FarmerDashboard !== 'undefined') {
          if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
          if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
        }
        showBotMessage(isMr ? '🗑️ निवडलेली नोंद यशस्वीरित्या हटवली गेली.' : '🗑️ Record permanently deleted.', null, [], { lang });
      } catch (err) {
        if (btn) btn.disabled = false;
        showBotMessage(`⚠️ ${formatAssistantError(err)}`, null, [], { skipSpeak: true });
      }
    });
    scrollToBottom();
  };


  const renderUpdateConfirmCard = (updateDraft, lang = 'mr') => {
    if (!updateDraft || !dom.body) return;
    const isMr = lang !== 'en';
    const cardWrap = document.createElement('div');
    cardWrap.className = 'chat-msg bot';
    cardWrap.style.maxWidth = '98%';

    const curPairs = Object.entries(updateDraft.current || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    const updPairs = Object.entries(updateDraft.updates || {}).map(([k, v]) => `${k}: ${v}`).join(', ');

    const card = document.createElement('div');
    card.className = 'assistant-action-card assistant-update-confirm-card';
    card.innerHTML = `
      <div class="assistant-action-card-header">
        <h4 style="color:#b45309;"><i class="fas fa-pen-to-square"></i> ${isMr ? 'दुरुस्ती (Update) तपासा' : 'Confirm Update'}</h4>
        <span class="action-conf-badge" style="background:#fef3c7;color:#92400e;">${escapeHtml(updateDraft.entityType)}</span>
      </div>
      <div class="action-summary-rows">
        <div class="action-summary-row"><span class="action-summary-label">${isMr ? 'सध्याची नोंद' : 'Current'}</span><span class="action-summary-val" style="font-size:0.75rem;">${escapeHtml(curPairs || '-')}</span></div>
        <div class="action-summary-row"><span class="action-summary-label">${isMr ? 'नवीन बदल' : 'New Changes'}</span><span class="action-summary-val" style="color:#047857;font-size:0.78rem;">${escapeHtml(updPairs || '-')}</span></div>
      </div>
      <div class="action-card-buttons">
        <button type="button" class="btn-card-action is-cancel">${isMr ? 'रद्द करा' : 'Cancel'}</button>
        <button type="button" class="btn-card-action is-confirm"><i class="fas fa-check"></i> ${isMr ? 'बदल जतन करा (Confirm Update)' : 'Confirm Update'}</button>
      </div>
    `;
    cardWrap.appendChild(card);
    dom.body.appendChild(cardWrap);

    card.querySelector('.is-cancel')?.addEventListener('click', () => {
      cardWrap.remove();
      showBotMessage(isMr ? '❌ बदल रद्द केले गेले.' : '❌ Update cancelled.', null, [], { skipSpeak: true });
    });

    card.querySelector('.is-confirm')?.addEventListener('click', async () => {
      const btn = card.querySelector('.is-confirm');
      if (btn) btn.disabled = true;
      try {
        const res = await API.farmer.confirmAssistantAction({
          operation: updateDraft.operation,
          payload: { targetId: updateDraft.targetId, updates: updateDraft.updates },
        });
        if (!res?.success) throw new Error(res?.message || 'Update failed');
        card.querySelector('.action-card-buttons').innerHTML = `<span class="text-success" style="font-weight:700;font-size:0.82rem;"><i class="fas fa-circle-check"></i> ${isMr ? 'अपडेट जतन झाले' : 'Updated'}</span>`;
        if (typeof FarmerDashboard !== 'undefined') {
          if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
          if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
        }
        showBotMessage(isMr ? '✅ नोंद यशस्वीरित्या अपडेट व सत्यापित केली गेली!' : '✅ Record updated and verified!', null, [], { lang });
      } catch (err) {
        if (btn) btn.disabled = false;
        showBotMessage(`⚠️ ${formatAssistantError(err, 'save')}`, null, [], { skipSpeak: true });
      }
    });
    scrollToBottom();
  };

  const renderMultiActionBundle = (actionDrafts = [], lang = 'mr') => {
    if (!Array.isArray(actionDrafts) || actionDrafts.length === 0) return;
    actionDrafts.forEach((d) => {
      if (d.kind === 'task_draft' && d.extracted) {
        renderTaskDraftCard(d.extracted, d.clientTxId, lang);
      } else if (d.extracted) {
        renderActionDraftCard(d.extracted, d.clientTxId, lang);
      }
    });

    const readyOps = actionDrafts.filter((d) => d.extracted && !d.extracted.requiresClarification);
    if (readyOps.length >= 2 && dom.body) {
      const isMr = lang !== 'en';
      const wrap = document.createElement('div');
      wrap.className = 'chat-msg bot';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-card-action is-confirm-all';
      btn.innerHTML = `<i class="fas fa-check-double"></i> ${isMr ? `सर्व तयार नोंदी एकत्र जतन करा (${readyOps.length})` : `Confirm & Save All (${readyOps.length})`}`;
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const operations = readyOps.map((d) => ({
            operation: d.operation,
            payload: { ...d.extracted, clientTxId: d.clientTxId },
          }));
          const res = await API.farmer.confirmAssistantAction({ operations });
          readyOps.forEach((d) => savedClientTxIds.add(d.clientTxId));
          btn.outerHTML = `<span class="text-success" style="font-weight:700;font-size:0.84rem;"><i class="fas fa-circle-check"></i> ${isMr ? 'सर्व नोंदी जतन व सत्यापित झाल्या!' : 'All entries verified & saved!'}</span>`;
          if (typeof FarmerDashboard !== 'undefined') {
            if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
            if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
          }
        } catch (err) {
          btn.disabled = false;
          showBotMessage(`⚠️ ${formatAssistantError(err, 'save')}`, null, [], { skipSpeak: true });
        }
      });
      wrap.appendChild(btn);
      dom.body.appendChild(wrap);
      scrollToBottom();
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

  const renderActionDraftCard = (extracted, clientTxId, lang = 'mr') => {
    if (!extracted || !dom.body) return;
    const isMr = lang !== 'en';
    const draft = JSON.parse(JSON.stringify(extracted));
    let editOpen = Boolean(draft.requiresClarification && draft.transactionType !== 'unknown');

    const cardWrap = document.createElement('div');
    cardWrap.className = 'chat-msg bot';
    cardWrap.style.maxWidth = '98%';

    const card = document.createElement('div');
    card.className = 'assistant-action-card';
    card.dataset.clientTxId = clientTxId;
    cardWrap.appendChild(card);
    dom.body.appendChild(cardWrap);

    const catMapMr = {
      fertilizers: 'खते', seeds: 'बियाणे', pesticides: 'औषधे', irrigation: 'सिंचन',
      fuel: 'इंधन', machinery: 'यंत्रसामग्री', transport: 'वाहतूक', other: 'इतर खर्च',
    };
    const typeMapMr = {
      expense: 'शेती खर्च', sale: 'पीक विक्री', payment: 'मजुरी देयक', attendance: 'कामगार हजेरी',
    };
    const unitMapMr = { quintal: 'क्विंटल', kg: 'किलो', ton: 'टन', crates: 'क्रेट्स', bags: 'गोणी' };

    const renderCardInner = () => {
      const validation = evaluateDraftValidation(draft);
      const needsClarify = !validation.valid || Boolean(draft.requiresClarification);
      const t = draft.transactionType || 'expense';
      const existingAttConflict = t === 'attendance' && draft.existingAttendance && draft.existingAttendance.status !== (draft.attendanceStatus || 'present');
      const pct = Math.round((Number(draft.confidence) || 0.9) * 100);

      const rows = [[isMr ? 'व्यवहार' : 'Type', isMr ? (typeMapMr[t] || t) : t]];
      if (t === 'expense') {
        rows.push([isMr ? 'खर्च प्रकार' : 'Category', isMr ? (catMapMr[draft.category] || draft.category) : (draft.category || '-')]);
        rows.push([isMr ? 'रक्कम' : 'Amount', draft.amount > 0 ? `₹${Number(draft.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
      } else if (t === 'sale') {
        rows.push([isMr ? 'पीक' : 'Crop', draft.cropName || (isMr ? 'आवश्यक आहे' : 'Required')]);
        rows.push([isMr ? 'प्रमाण' : 'Quantity', draft.quantity > 0 ? `${draft.quantity} ${isMr ? (unitMapMr[draft.unit] || draft.unit) : draft.unit}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
        if (draft.rate > 0) rows.push([isMr ? 'दर' : 'Rate', `₹${Number(draft.rate).toLocaleString('en-IN')}`]);
        rows.push([isMr ? 'एकूण रक्कम' : 'Total Amount', draft.amount > 0 ? `₹${Number(draft.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
      } else if (t === 'payment') {
        rows.push([isMr ? 'कामगार' : 'Worker', draft.workerId ? draft.workerName : (isMr ? 'निवड आवश्यक' : 'Required')]);
        rows.push([isMr ? 'रक्कम' : 'Amount', draft.amount > 0 ? `₹${Number(draft.amount).toLocaleString('en-IN')}` : (isMr ? 'आवश्यक आहे' : 'Required')]);
      } else if (t === 'attendance') {
        rows.push([isMr ? 'कामगार' : 'Worker', draft.workerId ? draft.workerName : (isMr ? 'निवड आवश्यक' : 'Required')]);
        rows.push([isMr ? 'स्थिती' : 'Status', draft.attendanceStatus || 'present']);
      }
      rows.push([isMr ? 'तारीख' : 'Date', draft.transactionDate || getLocalTodayIso()]);

      const clarifyHtml = needsClarify
        ? `<div class="action-clarify-banner">
            <div><i class="fas fa-triangle-exclamation"></i> ${escapeHtml(isMr ? (draft.clarificationMessageMr || 'कृपया आवश्यक तपशील पूर्ण करा.') : (draft.clarificationMessageEn || 'Please complete missing details.'))}</div>
            ${
              validation.missing.includes('workerId')
                ? `<div class="action-worker-chips">
                    ${((draft.workerCandidates && draft.workerCandidates.length > 0 ? draft.workerCandidates : draft.availableWorkers) || [])
                      .map((w) => `<button type="button" class="action-worker-chip" data-wid="${escapeHtml(w.workerId)}" data-wname="${escapeHtml(w.name)}">${escapeHtml(w.name)}</button>`)
                      .join('')}
                  </div>`
                : ''
            }
          </div>`
        : '';

      const workersOpts = `<option value="">-- ${isMr ? 'कामगार निवडा' : 'Select Worker'} --</option>` +
        (draft.availableWorkers || []).map((w) => `<option value="${escapeHtml(w.workerId)}" ${w.workerId === draft.workerId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('');

      card.innerHTML = `
        <div class="assistant-action-card-header">
          <h4><i class="fas fa-clipboard-check text-success"></i> ${isMr ? 'तुमची नोंद तपासा' : 'Review Your Entry'}</h4>
          <span class="action-conf-badge">${isMr ? `अचूकता ${pct}%` : `${pct}% match`}</span>
        </div>
        ${clarifyHtml}
        ${existingAttConflict ? `<div class="action-clarify-banner" style="background:#fff7ed;border-color:#fb923c;color:#9a3412;"><i class="fas fa-circle-info"></i> ${isMr ? `${escapeHtml(draft.transactionDate)} साठी <strong>${escapeHtml(draft.workerName || '')}</strong> यांची हजेरी आधीच <strong>${escapeHtml(draft.existingAttendance.status)}</strong> (₹${Number(draft.existingAttendance.dailyWage || 0).toLocaleString('en-IN')}) नोंदलेली आहे.` : `Existing attendance on ${escapeHtml(draft.transactionDate)} is <strong>${escapeHtml(draft.existingAttendance.status)}</strong> (₹${Number(draft.existingAttendance.dailyWage || 0).toLocaleString('en-IN')}). Click below to update it.`}</div>` : ''}
        <div class="action-summary-rows">
          ${rows.map(([l, v]) => `<div class="action-summary-row"><span class="action-summary-label">${escapeHtml(l)}</span><span class="action-summary-val">${escapeHtml(v)}</span></div>`).join('')}
        </div>
        <div class="action-edit-fields" style="display: ${editOpen ? 'flex' : 'none'};">
          <div class="action-edit-grid">
            <div class="action-edit-field">
              <label>${isMr ? 'प्रकार' : 'Type'}</label>
              <select class="edit-type">
                <option value="expense" ${t === 'expense' ? 'selected' : ''}>${isMr ? 'शेती खर्च' : 'Expense'}</option>
                <option value="sale" ${t === 'sale' ? 'selected' : ''}>${isMr ? 'पीक विक्री' : 'Sale'}</option>
                <option value="payment" ${t === 'payment' ? 'selected' : ''}>${isMr ? 'मजुरी देयक' : 'Payment'}</option>
                <option value="attendance" ${t === 'attendance' ? 'selected' : ''}>${isMr ? 'हजेरी' : 'Attendance'}</option>
              </select>
            </div>
            <div class="action-edit-field">
              <label>${isMr ? 'तारीख' : 'Date'}</label>
              <input type="date" class="edit-date" value="${escapeHtml(draft.transactionDate || getLocalTodayIso())}">
            </div>
            <div class="action-edit-field" style="display: ${t === 'attendance' ? 'none' : 'block'};">
              <label>${isMr ? 'रक्कम (₹)' : 'Amount (₹)'}</label>
              <input type="number" class="edit-amount" min="1" step="0.01" value="${draft.amount || ''}">
            </div>
            <div class="action-edit-field" style="display: ${t === 'expense' ? 'block' : 'none'};">
              <label>${isMr ? 'खर्च प्रकार' : 'Category'}</label>
              <select class="edit-category">
                ${['fertilizers', 'seeds', 'pesticides', 'irrigation', 'fuel', 'machinery', 'transport', 'other']
                  .map((c) => `<option value="${c}" ${draft.category === c ? 'selected' : ''}>${isMr ? catMapMr[c] : c}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="action-edit-field" style="display: ${t === 'sale' ? 'block' : 'none'};">
              <label>${isMr ? 'पीक' : 'Crop'}</label>
              <input type="text" class="edit-crop" value="${escapeHtml(draft.cropName || '')}">
            </div>
            <div class="action-edit-field" style="display: ${t === 'sale' ? 'block' : 'none'};">
              <label>${isMr ? 'प्रमाण' : 'Quantity'}</label>
              <input type="number" class="edit-qty" min="0.01" step="0.01" value="${draft.quantity || ''}">
            </div>
            <div class="action-edit-field" style="display: ${t === 'payment' || t === 'attendance' ? 'block' : 'none'};">
              <label>${isMr ? 'कामगार' : 'Worker'}</label>
              <select class="edit-worker">${workersOpts}</select>
            </div>
            <div class="action-edit-field" style="display: ${t === 'attendance' ? 'block' : 'none'};">
              <label>${isMr ? 'हजेरी स्थिती' : 'Attendance'}</label>
              <select class="edit-att-status">
                ${['present', 'half_day', 'overtime', 'absent']
                  .map((st) => `<option value="${st}" ${(draft.attendanceStatus || 'present') === st ? 'selected' : ''}>${st}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
        </div>
        <div class="action-card-buttons">
          <button type="button" class="btn-card-action is-cancel">${isMr ? 'रद्द करा' : 'Cancel'}</button>
          <button type="button" class="btn-card-action is-edit-toggle">${isMr ? 'तपशील बदला' : 'Edit Details'}</button>
          <button type="button" class="btn-card-action is-confirm" ${!validation.valid || isSavingAction ? 'disabled' : ''}>
            <i class="fas fa-check"></i> ${existingAttConflict ? (isMr ? 'विद्यमान हजेरी अपडेट करा' : 'Update Existing Attendance') : (isMr ? 'पुष्टी करा आणि जतन करा' : 'Confirm & Save')}
          </button>
        </div>
      `;

      // Worker chip click
      card.querySelectorAll('.action-worker-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          draft.workerId = chip.dataset.wid;
          draft.workerName = chip.dataset.wname;
          draft.requiresClarification = false;
          renderCardInner();
        });
      });

      card.querySelector('.is-edit-toggle')?.addEventListener('click', () => {
        editOpen = !editOpen;
        renderCardInner();
      });

      card.querySelector('.is-cancel')?.addEventListener('click', () => {
        cardWrap.remove();
        showBotMessage(
          isMr ? '❌ नोंद रद्द केली गेली. डेटाबेसमध्ये कोणताही बदल केलेला नाही.' : '❌ Draft cancelled. No database changes were made.',
          isMr ? 'नोंद रद्द केली गेली.' : 'Draft cancelled.'
        );
      });

      const syncFromInputs = () => {
        draft.transactionType = card.querySelector('.edit-type')?.value || draft.transactionType;
        draft.transactionDate = card.querySelector('.edit-date')?.value || getLocalTodayIso();
        const amt = parseFloat(card.querySelector('.edit-amount')?.value);
        draft.amount = Number.isFinite(amt) && amt > 0 ? Math.round(amt * 100) / 100 : null;
        if (draft.transactionType === 'expense') {
          draft.category = card.querySelector('.edit-category')?.value || 'other';
        } else if (draft.transactionType === 'sale') {
          draft.cropName = card.querySelector('.edit-crop')?.value?.trim() || '';
          const qty = parseFloat(card.querySelector('.edit-qty')?.value);
          draft.quantity = Number.isFinite(qty) && qty > 0 ? qty : null;
          draft.rate = draft.amount && draft.quantity ? Math.round((draft.amount / draft.quantity) * 100) / 100 : null;
        } else if (draft.transactionType === 'payment' || draft.transactionType === 'attendance') {
          const sel = card.querySelector('.edit-worker');
          const nextWid = sel?.value || null;
          if (nextWid !== draft.workerId) draft.existingAttendance = null;
          draft.workerId = nextWid;
          draft.workerName = draft.workerId && sel?.selectedOptions?.[0] ? sel.selectedOptions[0].textContent : null;
          draft.attendanceStatus = card.querySelector('.edit-att-status')?.value || 'present';
        }
        draft.requiresClarification = !evaluateDraftValidation(draft).valid;
      };

      card.querySelectorAll('.edit-type, .edit-date, .edit-category, .edit-worker, .edit-att-status').forEach((el) => {
        el.addEventListener('change', () => { syncFromInputs(); renderCardInner(); });
      });
      card.querySelectorAll('.edit-amount, .edit-crop, .edit-qty').forEach((el) => {
        el.addEventListener('input', () => {
          syncFromInputs();
          const btn = card.querySelector('.is-confirm');
          if (btn) btn.disabled = !evaluateDraftValidation(draft).valid || isSavingAction;
        });
      });

      card.querySelector('.is-confirm')?.addEventListener('click', async () => {
        if (isSavingAction || savedClientTxIds.has(clientTxId)) return;
        const v = evaluateDraftValidation(draft);
        if (!v.valid) return;

        isSavingAction = true;
        const confirmBtn = card.querySelector('.is-confirm');
        if (confirmBtn) confirmBtn.disabled = true;

        try {
          const dt = draft.transactionDate || getLocalTodayIso();
          if (draft.transactionType === 'expense') {
            await API.farmer.createExpense({
              cropName: draft.cropName || 'General Farm',
              category: draft.category || 'other',
              amount: Number(draft.amount),
              date: dt,
              description: draft.description || '',
              paymentMode: 'cash',
              clientTxId,
            });
          } else if (draft.transactionType === 'sale') {
            const qty = Number(draft.quantity);
            const total = Number(draft.amount);
            const unitPrice = Number(draft.rate) > 0 ? Number(draft.rate) : Math.round((total / qty) * 100) / 100;
            await API.farmer.createSale({
              cropName: draft.cropName,
              quantity: qty,
              unit: draft.unit || 'quintal',
              unitPrice,
              totalRevenue: total,
              saleDate: dt,
              paymentStatus: 'received',
              amountReceived: total,
              clientTxId,
            });
          } else if (draft.transactionType === 'payment') {
            await API.farmer.createPayment({
              workerId: draft.workerId,
              amount: Number(draft.amount),
              date: dt,
              paymentMode: draft.paymentMode || 'cash',
              notes: 'Recorded via Unified Smart Farm AI Assistant',
              clientTxId,
            });
          } else if (draft.transactionType === 'attendance') {
            const savePayload = {
              workerId: draft.workerId,
              date: dt,
              status: draft.attendanceStatus || 'present',
              clientTxId,
            };
            if (draft.existingAttendance && draft.existingAttendance.status !== savePayload.status) {
              savePayload.resolveConflict = 'overwrite';
            }
            const attRes = await API.farmer.markAttendance(savePayload);
            if (!attRes?.success || !attRes?.attendance?._id) {
              throw new Error(attRes?.message || 'Attendance could not be verified after save');
            }
            draft.savedVerifiedAttendance = attRes.attendance;
          }

          savedClientTxIds.add(clientTxId);
          card.querySelector('.action-card-buttons').innerHTML = `<span class="text-success" style="font-weight:700;font-size:0.82rem;"><i class="fas fa-circle-check"></i> ${existingAttConflict ? (isMr ? 'अपडेट व सत्यापित' : 'Updated & Verified') : (isMr ? 'जतन केले गेले' : 'Saved')}</span>`;

          const attDoc = draft.savedVerifiedAttendance;
          const workerLabel = attDoc?.worker?.name || draft.workerName || (isMr ? 'कामगार' : 'Worker');
          const confirmTextMr = attDoc
            ? `✅ **${workerLabel}** यांची हजेरी (**${attDoc.status}**, ₹${Number(attDoc.dailyWage || 0).toLocaleString('en-IN')}) डेटाबेसमध्ये सत्यापित व जतन केली गेली!`
            : '✅ तुमची नोंद यशस्वीरित्या जतन केली गेली आणि डॅशबोर्ड अपडेट केला आहे!';
          const confirmTextEn = attDoc
            ? `✅ Attendance saved & verified for **${workerLabel}** (${attDoc.status}, ₹${Number(attDoc.dailyWage || 0).toLocaleString('en-IN')})!`
            : '✅ Your entry has been saved and your dashboard has been updated!';
          showBotMessage(
            isMr ? confirmTextMr : confirmTextEn,
            isMr ? 'हजेरी यशस्वीरित्या जतन व सत्यापित केली गेली.' : 'Your entry has been saved.',
            [],
            { lang }
          );

          if (typeof FarmerDashboard !== 'undefined') {
            if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
            if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
          }
        } catch (err) {
          if (Number(err?.status) === 409 && err?.data?.conflict && draft.transactionType === 'attendance') {
            const ex = err.data.existingRecord || {};
            draft.existingAttendance = {
              id: ex._id || null,
              status: ex.status || 'present',
              dailyWage: ex.dailyWage || 0,
              date: draft.transactionDate || getLocalTodayIso(),
            };
            renderCardInner();
            showBotMessage(
              isMr
                ? `ℹ️ **${draft.workerName || ''}** यांची **${draft.existingAttendance.date}** ची हजेरी आधीच **${draft.existingAttendance.status}** म्हणून नोंदलेली आहे. ती **${draft.attendanceStatus || 'present'}** वर अपडेट करण्यासाठी वरील **विद्यमान हजेरी अपडेट करा** बटणावर क्लिक करा.`
                : `ℹ️ Attendance already exists for **${draft.workerName || ''}** on ${draft.existingAttendance.date} as **${draft.existingAttendance.status}**. Click **Update Existing Attendance** above to update it.`,
              null,
              [],
              { skipSpeak: true }
            );
          } else {
            showBotMessage(`⚠️ ${formatAssistantError(err, 'save')}`, null, [], { skipSpeak: true });
          }
        } finally {
          isSavingAction = false;
          if (confirmBtn && !savedClientTxIds.has(clientTxId)) confirmBtn.disabled = false;
        }
      });
    };

    renderCardInner();
    scrollToBottom();
  };

  // =========================================================================
  // 5. ERROR HANDLING (No raw "Failed to fetch")
  // =========================================================================
  const formatAssistantError = (err, context = 'query') => {
    const isEn = isEnUi();
    const rawMsg = String(err?.message || '').trim();
    const status = Number(err?.status || 0);

    if (err?.isTimeout || status === 408 || status === 504 || /timeout|timed out|abort/i.test(rawMsg)) {
      return isEn
        ? 'Server took too long to respond. Please try again.'
        : 'सर्व्हरकडून प्रतिसाद मिळण्यास वेळ लागला. कृपया पुन्हा प्रयत्न करा.';
    }
    if (
      err?.isNetworkError ||
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /failed to fetch|networkerror|load failed|err_connection/i.test(rawMsg)
    ) {
      return isEn
        ? 'Unable to connect to the server. Please check your connection and try again.'
        : 'सर्व्हरशी संपर्क होत नाही. कृपया पुन्हा प्रयत्न करा.';
    }
    if (status === 401) {
      return isEn ? 'Session expired. Please log in again.' : 'लॉगिन सत्र संपले आहे. कृपया पुन्हा लॉगिन करा.';
    }
    if (status === 503) {
      return isEn ? 'AI service is currently unavailable.' : 'AI सेवा सध्या उपलब्ध नाही.';
    }
    if (status === 409 && rawMsg) {
      return rawMsg;
    }
    if (status === 403) {
      return rawMsg || (isEn ? 'You are not authorized to perform this action.' : 'ही क्रिया करण्याची परवानगी नाही.');
    }
    if ((status === 400 || status === 404 || status === 422) && rawMsg) {
      return rawMsg;
    }
    if (err?.isInvalidResponse || status === 502 || status === 500) {
      return isEn
        ? 'Server error while saving details. Please try again.'
        : 'सर्व्हर त्रुटी आली आहे. कृपया पुन्हा प्रयत्न करा.';
    }
    return context === 'save'
      ? isEn ? 'Failed to save entry. Please try again.' : 'नोंद जतन करताना त्रुटी आली.'
      : isEn ? 'Failed to process your request. Please try again.' : 'माहिती तपासताना त्रुटी आली.';
  };

  // =========================================================================
  // 6. SUBMIT TO UNIFIED BACKEND (OR WORKER PORTAL)
  // =========================================================================
  const handleWorkerQuery = async (query) => {
    const q = query.toLowerCase();
    let reply = '';
    let speech = '';
    const quickReplies = ['👷 माझी हजेरी व कामाचे दिवस', '💰 माझी शिल्लक मजुरी किती?', '📋 हजेरी दुरुस्ती कशी करावी?'];
    try {
      const dash = await API.worker.getDashboard().catch(() => null);
      const m = dash?.metrics || {};
      const w = dash?.worker || {};

      if (q.includes('मजुरी') || q.includes('पैसे') || q.includes('शिल्लक') || q.includes('बाकी') || q.includes('पगार') || q.includes('payment') || q.includes('earning')) {
        const earned = m.totalEarned || 0;
        const received = m.totalReceived || 0;
        const pending = m.pendingWages || 0;
        reply = `💰 **आपला मजुरी ताळेबंद:**\n\n• **एकूण मजुरी:** ₹${earned.toLocaleString('en-IN')}\n• **मिळालेले पैसे:** ₹${received.toLocaleString('en-IN')}\n• **बाकी मजुरी:** ₹${pending.toLocaleString('en-IN')}\n• **दैनिक दर:** ₹${w.dailyWageRate || 0}/दिवस`;
        speech = `आपली एकूण मजुरी रुपये ${earned} असून रुपये ${pending} बाकी आहेत.`;
      } else if (q.includes('हजेरी') || q.includes('दिवस') || q.includes('काम') || q.includes('attendance') || q.includes('hours')) {
        const days = m.totalWorkdays || 0;
        const hours = m.totalHours || 0;
        reply = `👷 **आपली हजेरी माहिती:**\n\n• **कामाचे दिवस:** ${days} दिवस\n• **एकूण तास:** ${hours} तास`;
        speech = `आपण एकूण ${days} दिवस आणि ${hours} तास काम केले आहे.`;
      } else if (q.includes('दुरुस्ती') || q.includes('correction')) {
        reply = `📋 **हजेरी दुरुस्ती विनंती:** 'Personal Ledger' टॅबमधील "+ New Correction Request" बटणावरून विनंती पाठवा.`;
        speech = `हजेरी दुरुस्तीसाठी पर्सनल लेजर टॅबमधून विनंती पाठवा.`;
      } else {
        reply = `🙏 **कामगार सहाय्यक:** आपण मला हजेरी किंवा मजुरीविषयी प्रश्न विचारू शकता.`;
        speech = `मी कामगार सहाय्यक आहे. आपण हजेरी किंवा मजुरीबद्दल विचारू शकता.`;
      }
      showBotMessage(reply, speech, quickReplies);
    } catch (e) {
      showBotMessage(`⚠️ ${formatAssistantError(e)}`, null, [], { skipSpeak: true });
    }
  };

  const showTypingIndicator = () => {
    const typingEl = document.createElement('div');
    typingEl.id = 'assistant-typing-indicator';
    typingEl.className = 'chat-msg bot';
    typingEl.innerHTML = `<div class="typing-dots"><div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div></div>`;
    dom.body?.appendChild(typingEl);
    scrollToBottom();
  };

  const removeTypingIndicator = () => document.getElementById('assistant-typing-indicator')?.remove();

  const renderQuickChips = (chips) => {
    if (!dom.quickChips) return;
    dom.quickChips.innerHTML = '';
    chips.forEach((chip) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-chip-btn';
      btn.textContent = chip;
      btn.dataset.query = chip;
      dom.quickChips.appendChild(btn);
    });
  };

  const scrollToBottom = () => {
    if (dom.body) {
      setTimeout(() => { dom.body.scrollTop = dom.body.scrollHeight; }, 40);
    }
  };

  const handleSubmit = async (queryText, opts = {}) => {
    const query = String(queryText || '').trim();
    if (!query || isProcessing) return;

    const inputMode = opts.inputMode || pendingInputMode || 'text';
    pendingInputMode = 'text';
    hideTranscriptPreview();
    if (dom.input) dom.input.value = '';

    showUserMessage(query, { inputMode });
    showTypingIndicator();
    setProcessingState(true);

    try {
      const user = API.getUser();
      if (user && user.role === 'worker') {
        removeTypingIndicator();
        await handleWorkerQuery(query);
        return;
      }

      let locationId = null;
      let alertLocationMode = null;
      if (window.FarmerDashboard) {
        if (typeof window.FarmerDashboard.getSelectedLocationId === 'function') locationId = window.FarmerDashboard.getSelectedLocationId();
        if (typeof window.FarmerDashboard.getActiveAlertLocationMode === 'function') alertLocationMode = window.FarmerDashboard.getActiveAlertLocationMode();
      }

      const response = await API.farmer.askAssistant(query, {
        locationId,
        alertLocationMode,
        inputMode,
        lang: voiceLang === 'en-IN' ? 'en' : 'mr',
        clientDate: getLocalTodayIso(),
      });

      removeTypingIndicator();

      if (response && response.success && response.data) {
        const {
          kind,
          reply,
          speechText,
          quickReplies,
          extracted,
          clientTxId,
          lang,
          planSteps,
          reportDownloads,
          deleteDraft,
          updateDraft,
          actionDrafts,
          confirmedOperations,
        } = response.data;
        showBotMessage(reply, speechText, quickReplies, { lang, inputMode, planSteps, reportDownloads });
        if ((kind === 'action_draft' || kind === 'clarification') && extracted && extracted.transactionType !== 'unknown') {
          renderActionDraftCard(extracted, clientTxId || `voice_${Date.now()}`, lang || 'mr');
        } else if (kind === 'task_draft' && extracted) {
          renderTaskDraftCard(extracted, clientTxId || `task_${Date.now()}`, lang || 'mr');
        } else if (kind === 'delete_confirm' && deleteDraft) {
          renderDeleteConfirmCard(deleteDraft, lang || 'mr');
        } else if (kind === 'update_confirm' && updateDraft) {
          renderUpdateConfirmCard(updateDraft, lang || 'mr');
        } else if (kind === 'multi_action_draft' && Array.isArray(actionDrafts)) {
          renderMultiActionBundle(actionDrafts, lang || 'mr');
        }
        if (Array.isArray(confirmedOperations) && confirmedOperations.some((op) => op.success)) {
          if (typeof FarmerDashboard !== 'undefined') {
            if (typeof FarmerDashboard.loadSummary === 'function') await FarmerDashboard.loadSummary();
            if (typeof FarmerDashboard.refreshCurrentView === 'function') await FarmerDashboard.refreshCurrentView();
          }
        }
      } else {
        showBotMessage('माहिती तपासताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.', null, [], { skipSpeak: true });
      }
    } catch (err) {
      removeTypingIndicator();
      console.error('[Unified Assistant] Error:', err);
      showBotMessage(`⚠️ ${formatAssistantError(err)}`, null, [], { skipSpeak: true });
    } finally {
      setProcessingState(false);
    }
  };

  const escapeHtml = (str) => {
    const div = document.createElement('div');
    div.textContent = String(str ?? '');
    return div.innerHTML;
  };

  const formatMarkdown = (text) => {
    if (!text) return '';
    let html = escapeHtml(text);
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/•\s*(.*?)(?=(\n|$))/g, '<div style="margin-left: 6px; margin-bottom: 3px;">• $1</div>');
    html = html.replace(/━+/g, '<hr style="border: none; border-top: 1px dashed #cbd5e1; margin: 8px 0;">');
    html = html.replace(/\n/g, '<br>');
    return html;
  };

  return {
    init,
    open: openAssistant,
    close: closeAssistant,
    ask: handleSubmit,
    syncUserRole,
    resetState,
    stopSpeaking: () => VoiceTTS.stop(),
    startListening,
    stopListening,
    newConversation: startNewConversation,
  };
})();

if (typeof window !== 'undefined') {
  window.MarathiAssistant = MarathiAssistant;
}

document.addEventListener('DOMContentLoaded', () => {
  MarathiAssistant.init();
});
