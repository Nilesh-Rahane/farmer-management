/**
 * Farm Ledger - Voice Manager Compatibility Bridge
 * Routes Dashboard "Voice Assistant" button directly into the Unified Smart Farm AI Assistant 2.0
 * (zero duplicate AI logic or duplicate modals).
 */
const VoiceManager = (() => {
  const open = () => {
    if (typeof MarathiAssistant !== 'undefined' && typeof MarathiAssistant.open === 'function') {
      MarathiAssistant.open({ fromVoiceButton: true });
    }
  };

  const resetState = () => {
    if (typeof MarathiAssistant !== 'undefined' && typeof MarathiAssistant.resetState === 'function') {
      MarathiAssistant.resetState();
    }
  };

  const analyzeTranscript = (text) => {
    if (typeof MarathiAssistant !== 'undefined' && typeof MarathiAssistant.ask === 'function') {
      MarathiAssistant.open({ fromVoiceButton: true });
      return MarathiAssistant.ask(text, { inputMode: 'voice' });
    }
  };

  return {
    init: () => {},
    open,
    resetState,
    analyzeTranscript,
  };
})();

if (typeof window !== 'undefined') {
  window.VoiceManager = VoiceManager;
}
