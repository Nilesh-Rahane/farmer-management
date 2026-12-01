const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MCP_TOOL_DEFINITIONS, executeTool } = require('./assistantTools');
const { processFarmerQuery: fallbackRuleBasedQuery, getFarmerDatabaseContext } = require('./marathiAssistant');
const { extractVoiceTransaction, isActionCommand, detectLanguageFromText } = require('./voiceManagerAi');

/**
 * Dynamically resolves environment variables from process.env or .env cleanly (server-side only).
 */
function getEnvVar(keyName) {
  if (process.env[keyName] && process.env[keyName].trim() && !process.env[keyName].includes('your_')) {
    return process.env[keyName].trim();
  }
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const match = content.match(new RegExp(`^\\s*${keyName}\\s*=\\s*(.*)$`, 'm'));
      if (match && match[1]) {
        const val = match[1].trim().replace(/^['"](.*)['"]$/, '$1');
        if (val && !val.includes('your_') && val.length > 5) {
          process.env[keyName] = val;
          return val;
        }
      }
    }
  } catch (e) {}
  return null;
}

function cleanTextForSpeech(text) {
  if (!text) return '';
  return String(text)
    .replace(/[*#_~`]/g, '')
    .replace(/[🌱🌾💰👷📊💡📌✅⚠️•↳━ℹ️📋🩺🌦️🌧️📅🌿🌡️💵🟢🔴📈📉🙏🤖🎙️🔊]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Build a concise spoken summary (never speaks huge tables or long historical lists verbatim).
 */
function extractConciseSpeech(replyText, lang = 'mr') {
  const withoutNotice = String(replyText || '').split(/━+/)[0] || String(replyText || '');
  const lines = withoutNotice
    .split('\n')
    .map((l) => cleanTextForSpeech(l))
    .filter(Boolean);

  if (lines.length === 0) return '';
  const summary = lines.slice(0, 4).join('. ');
  if (summary.length <= 320) return summary;
  return summary.slice(0, 315).trim() + (lang === 'en' ? '.' : '.');
}

function isWeatherQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase();
  const weatherKeywords = [
    'हवामान', 'अंदाज', 'पाऊस', 'पावसाची', 'तापमान', 'वारा', 'वाऱ्याचा',
    'आर्द्रता', 'गारपीट', 'वादळ', 'ढग', 'फवारणी', 'सिंचन', 'थंडी', 'उष्णता',
    'weather', 'forecast', 'rain', 'temperature', 'wind', 'humidity', 'spray', 'storm', 'report', 'रिपोर्ट', 'अहवाल',
  ];
  return weatherKeywords.some((kw) => q.includes(kw));
}

function getGeminiFunctionDeclarations() {
  return MCP_TOOL_DEFINITIONS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: {
      type: 'OBJECT',
      properties: Object.entries(tool.inputSchema.properties || {}).reduce((acc, [key, prop]) => {
        acc[key] = {
          type: prop.type === 'string' ? 'STRING' : prop.type === 'number' ? 'NUMBER' : 'STRING',
          description: prop.description,
        };
        return acc;
      }, {}),
      required: tool.inputSchema.required || [],
    },
  }));
}

function getOpenAITools() {
  return MCP_TOOL_DEFINITIONS.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}

/**
 * Derive conversation continuity metadata from previous turns cleanly.
 */
function derivePreviousContext(options = {}) {
  if (options.previousContext && (options.previousContext.topic || options.previousContext.period)) {
    return options.previousContext;
  }
  const history = Array.isArray(options.conversationHistory) ? options.conversationHistory : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const item = history[i];
    if (item?.contextMeta && (item.contextMeta.topic || item.contextMeta.period)) {
      return item.contextMeta;
    }
  }
  return null;
}

/**
 * Format validated transaction draft cleanly for Unified Chat + Voice UI.
 * NEVER auto-saves — requires explicit confirmation button press.
 */
function formatActionDraftReply(extracted, lang = 'mr') {
  const isEn = lang === 'en';
  const type = extracted.transactionType;
  const amt = extracted.amount ? `₹${Number(extracted.amount).toLocaleString('en-IN')}` : null;

  if (extracted.requiresClarification) {
    const msg = isEn
      ? extracted.clarificationMessageEn || 'Please review and complete the missing details before saving.'
      : extracted.clarificationMessageMr || 'कृपया अपूर्ण किंवा अस्पष्ट तपशील पूर्ण करून जतन करा.';
    return {
      reply: `📝 **${isEn ? 'Review Required Before Saving' : 'नोंद तपासा आणि पूर्ण करा'}:**\n\n${msg}`,
      speechText: msg,
    };
  }

  if (type === 'expense') {
    const reply = isEn
      ? `📝 **Draft Expense Ready (${amt}):** Please review the confirmation card below and click **Confirm & Save** to record this expense.`
      : `📝 **खर्च नोंद मसुदा तयार आहे (${amt}):** कृपया खालील कार्डमध्ये तपशील तपासा आणि **पुष्टी करा आणि जतन करा** बटणावर क्लिक करा.`;
    const speechText = isEn
      ? `Draft ready for ${amt} expense. Please review and confirm to save.`
      : `${amt} रुपयांच्या खर्चाचा मसुदा तयार आहे. कृपया तपासून जतन करा.`;
    return { reply, speechText };
  }

  if (type === 'sale') {
    const crop = extracted.cropName || (isEn ? 'crop' : 'पीक');
    const reply = isEn
      ? `📝 **Draft Crop Sale Ready (${crop}, ${amt}):** Please verify and click **Confirm & Save**.`
      : `📝 **पीक विक्री मसुदा तयार आहे (${crop}, ${amt}):** कृपया खाली तपशील तपासा आणि **पुष्टी करा आणि जतन करा** वर क्लिक करा.`;
    const speechText = isEn
      ? `Draft crop sale ready for ${crop}, total ${amt}. Please confirm to save.`
      : `${crop} विक्रीचा ${amt} रुपयांचा मसुदा तयार आहे. कृपया पुष्टी करा.`;
    return { reply, speechText };
  }

  if (type === 'payment') {
    const wName = extracted.workerName || (isEn ? 'worker' : 'कामगार');
    const reply = isEn
      ? `📝 **Draft Worker Payment Ready (${wName}, ${amt}):** Please verify and click **Confirm & Save**.`
      : `📝 **मजुरी देयक मसुदा तयार आहे (${wName}, ${amt}):** कृपया खाली तपासा आणि **पुष्टी करा आणि जतन करा** वर क्लिक करा.`;
    const speechText = isEn
      ? `Draft payment of ${amt} for ${wName} is ready. Please confirm to save.`
      : `${wName} यांना ${amt} रुपये मजुरीचा मसुदा तयार आहे. कृपया पुष्टी करा.`;
    return { reply, speechText };
  }

  if (type === 'attendance') {
    const wName = extracted.workerName || (isEn ? 'worker' : 'कामगार');
    const st = extracted.attendanceStatus || 'present';
    const reply = isEn
      ? `📝 **Draft Attendance Ready (${wName} - ${st}):** Please verify and click **Confirm & Save**.`
      : `📝 **हजेरी मसुदा तयार आहे (${wName}):** कृपया खाली तपासा आणि **पुष्टी करा आणि जतन करा** वर क्लिक करा.`;
    const speechText = isEn
      ? `Attendance draft ready for ${wName}. Please confirm to save.`
      : `${wName} यांच्या हजेरीचा मसुदा तयार आहे. कृपया पुष्टी करा.`;
    return { reply, speechText };
  }

  return {
    reply: isEn ? 'Please review the draft below.' : 'कृपया खालील मसुदा तपासा.',
    speechText: isEn ? 'Please review the draft.' : 'कृपया मसुदा तपासा.',
  };
}

/**
 * Execute a specific Gemini model with conversation history + controlled allowlisted tool calling
 */
async function executeGeminiModelWithTools(apiKey, modelName, query, farmerId, farmerUser, options = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
  const farmerName = farmerUser?.name || 'शेतकरी मित्र';
  const farmName = farmerUser?.farmName || 'आपले शेत';
  const lang = options.lang === 'en' ? 'en' : 'mr';
  const weatherContext = options.weatherContext || null;

  let weatherPromptContext = '';
  if (weatherContext && weatherContext.location) {
    const wLoc = weatherContext.location;
    const wCur = weatherContext.current || {};
    const wTod = weatherContext.today || {};
    const wTom = weatherContext.tomorrow || {};
    weatherPromptContext = `\n\nLIVE WEATHER CONTEXT:
- Location: ${wLoc.name}, Temp: ${wCur.temperatureC}°C, Humidity: ${wCur.humidityPercent}%, Wind: ${wCur.windSpeedKmh} km/h, Sky: ${wCur.conditionMr} (${wCur.conditionEn})
- Today (${wTod.date}): Rain Chance ${wTod.rainProbabilityPercent}%, Expected Rain ${wTod.precipitationExpectedMm} mm
- Tomorrow (${wTom.date}): Rain Chance ${wTom.rainProbabilityPercent}%, Sky: ${wTom.conditionMr}
- Active Alerts: ${weatherContext.activeAlerts?.length > 0 ? weatherContext.activeAlerts.map((a) => `${a.titleMr} (${a.severity})`).join('; ') : 'None'}`;
  }

  const todayIso = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const responseLanguageRule =
    lang === 'en'
      ? 'Respond in clear, polite English.'
      : 'ALWAYS respond in natural, polite, respectful Marathi (Devanagari script).';

  const systemInstruction = {
    role: 'user',
    parts: [
      {
        text: `You are 'शेतकरी मित्र AI 2.0' (Unified Smart Farm AI Assistant) for farmer '${farmerName}' at farm '${farmName}'.
Today Date (IST): ${todayIso}
RULES:
1. ${responseLanguageRule}
2. Use the provided conversation history to understand follow-up questions (for example, if the user previously asked about "या महिन्यात माझा खर्च किती झाला?" and next asks "त्यामध्ये खतावर किती खर्च झाला?", pass period="this_month" and category="fertilizers" to get_crop_expenses).
3. For questions about expenses, sales, worker attendance/wages/payments, crops, budget, daily farm report, weather, or Crop Doctor diagnosis history, ALWAYS call the appropriate allowlisted tool.
4. For "माझा आजचा शेती Report सांग" or daily summary requests, ALWAYS call get_daily_farm_summary.
5. For Crop Doctor / disease questions about saved history, call get_crop_doctor_history and NEVER invent diagnosis results.
6. NEVER invent, guess, or fabricate numbers, dates, worker names, or crop data. If no records exist, state so clearly.
7. Keep answers concise, warm, and well-structured with ₹ formatting (e.g. ₹25,000) so text and Marathi TTS audio sound natural.${weatherPromptContext}`,
      },
    ],
  };

  const functionDeclarations = getGeminiFunctionDeclarations();
  const contents = [];

  const history = Array.isArray(options.conversationHistory) ? options.conversationHistory.slice(-8) : [];
  for (const h of history) {
    if (!h || !h.text) continue;
    contents.push({
      role: h.role === 'assistant' || h.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(h.text).slice(0, 1200) }],
    });
  }

  contents.push({ role: 'user', parts: [{ text: query }] });

  const generationConfig = { temperature: 0.2 };
  if (/^gemini-3/i.test(modelName)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  for (let turn = 0; turn < 5; turn++) {
    const payload = {
      systemInstruction,
      contents,
      tools: [{ functionDeclarations }],
      generationConfig,
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5500),
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Gemini API error (${res.status}): ${errBody}`);
    }

    const data = await res.json();
    const candidate = data.candidates?.[0];
    if (!candidate || !candidate.content) {
      throw new Error('Gemini API returned empty candidate content');
    }

    const modelParts = candidate.content.parts || [];
    contents.push(candidate.content);

    const functionCallParts = modelParts.filter((p) => p.functionCall);
    if (functionCallParts.length > 0) {
      const responseParts = [];
      for (const fcp of functionCallParts) {
        const { name, args, id } = fcp.functionCall;
        const toolResult = await executeTool(name, args || {}, farmerId);
        const fnResponse = { name, response: toolResult };
        if (id) fnResponse.id = id;
        responseParts.push({ functionResponse: fnResponse });
      }
      contents.push({ role: 'user', parts: responseParts });
    } else {
      const textPart = modelParts.find((p) => p.text);
      if (textPart && textPart.text) {
        return {
          reply: textPart.text,
          modelUsed: modelName,
          provider: 'Google Gemini',
        };
      }
    }
  }

  throw new Error('Exceeded maximum tool calling turns');
}

async function callGeminiWithTools(apiKey, query, farmerId, farmerUser, options = {}) {
  const configured = getEnvVar('GEMINI_MODEL');
  const candidateModels = [
    configured || 'gemini-3.1-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
  ].filter((val, idx, self) => val && self.indexOf(val) === idx);

  let lastError = null;
  for (const modelName of candidateModels) {
    try {
      return await executeGeminiModelWithTools(apiKey, modelName, query, farmerId, farmerUser, options);
    } catch (err) {
      lastError = err;
      console.warn(`[LLM Assistant] Model ${modelName} fallback:`, err.message);
      if (err.name === 'AbortError' || err.name === 'TimeoutError' || /timeout|aborted/i.test(err.message || '')) {
        break;
      }
      if (/404|429|503/i.test(err.message || '')) {
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function callOpenAIWithTools(apiKey, query, farmerId, farmerUser, options = {}) {
  const modelName = getEnvVar('OPENAI_MODEL') || 'gpt-4o-mini';
  const url = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/chat/completions';
  const farmerName = farmerUser?.name || 'शेतकरी मित्र';
  const farmName = farmerUser?.farmName || 'आपले शेत';
  const lang = options.lang === 'en' ? 'en' : 'mr';

  const messages = [
    {
      role: 'system',
      content: `You are 'शेतकरी मित्र AI 2.0' for farmer '${farmerName}' at farm '${farmName}'. ${
        lang === 'en' ? 'Respond in clear English.' : 'Respond in respectful Marathi (Devanagari script).'
      } Always call tools for live Farm Ledger data and never fabricate numbers.`,
    },
  ];
  const history = Array.isArray(options.conversationHistory) ? options.conversationHistory.slice(-8) : [];
  for (const h of history) {
    if (!h || !h.text) continue;
    messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text).slice(0, 1200) });
  }
  messages.push({ role: 'user', content: query });

  const tools = getOpenAITools();
  for (let turn = 0; turn < 5; turn++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: modelName, messages, tools, tool_choice: 'auto' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`OpenAI API error (${res.status})`);
    const data = await res.json();
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('OpenAI returned empty message');
    messages.push(message);

    if (message.tool_calls && message.tool_calls.length > 0) {
      for (const tc of message.tool_calls) {
        let fnArgs = {};
        try { fnArgs = JSON.parse(tc.function.arguments || '{}'); } catch (e) {}
        const toolResult = await executeTool(tc.function.name, fnArgs, farmerId);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(toolResult) });
      }
    } else {
      return { reply: message.content || '', modelUsed: modelName, provider: 'OpenAI' };
    }
  }
  throw new Error('Exceeded maximum OpenAI turns');
}

/**
 * UNIFIED SMART FARM AI ORCHESTRATOR (Single Shared Entry Point for Text Chat & Voice Assistant)
 */
async function processAssistantQuery(farmerId, query, farmerUser, options = {}) {
  const cleanQuery = String(query || '').trim();
  const detectedLang = detectLanguageFromText(cleanQuery, options.lang === 'en' ? 'en' : 'mr');
  const inputMode = options.inputMode === 'voice' ? 'voice' : 'text';
  const forceAction = options.forceAction === true;

  // 1. Check if input is a supported Farm Action write command (Expense, Crop Sale, Worker Payment, Attendance)
  if (forceAction || isActionCommand(cleanQuery)) {
    const extraction = await extractVoiceTransaction({
      transcript: cleanQuery,
      farmerId,
      lang: detectedLang,
      referenceDate: options.clientDate || null,
    });

    const clientTxId = `voice_${farmerId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const formatted = formatActionDraftReply(extraction.extracted, detectedLang);
    const kind = extraction.extracted.requiresClarification ? 'clarification' : 'action_draft';

    return {
      kind,
      intent: `action_${extraction.extracted.transactionType}`,
      lang: detectedLang,
      inputMode,
      mode: 'unified_action_extractor',
      provider: extraction.aiMeta?.provider || 'Unified AI Engine',
      model: extraction.aiMeta?.model || 'deterministic-mr',
      reply: formatted.reply,
      speechText: formatted.speechText,
      extracted: extraction.extracted,
      clientTxId,
      aiMeta: extraction.aiMeta,
      contextMeta: { topic: 'action', period: null, cropName: extraction.extracted.cropName || null, category: extraction.extracted.category || null },
      quickReplies: detectedLang === 'en'
        ? ['📋 Daily Farm Report', '💰 This month expenses', '👷 Pending worker dues']
        : ['📋 माझा आजचा शेती Report सांग', '💰 या महिन्यात माझा खर्च किती झाला?', '👷 मजुरांची बाकी मजुरी'],
    };
  }

  // 2. Query / Report / Follow-Up / Advisory flow
  const previousContext = derivePreviousContext(options);
  const geminiApiKey = getEnvVar('GEMINI_API_KEY');
  const openaiApiKey = getEnvVar('OPENAI_API_KEY');

  let weatherContext = options.weatherContext || null;
  if (!weatherContext && isWeatherQuery(cleanQuery)) {
    try {
      const { getFarmerWeatherContext } = require('./weatherService');
      weatherContext = await getFarmerWeatherContext(farmerId, options);
    } catch (wErr) {
      console.warn('[LLM Assistant] Could not pre-fetch weather context:', wErr.message);
    }
  }

  let llmResponse = null;
  let failureReason = null;

  if (geminiApiKey && geminiApiKey.length > 5 && !options.disableLlm) {
    try {
      llmResponse = await callGeminiWithTools(geminiApiKey, cleanQuery, farmerId, farmerUser, {
        ...options,
        lang: detectedLang,
        weatherContext,
      });
    } catch (err) {
      console.warn('[LLM Assistant] Gemini fallback triggered:', err.message);
      failureReason = `Gemini: ${err.message}`;
    }
  }

  if (!llmResponse && openaiApiKey && openaiApiKey.length > 5 && !options.disableLlm) {
    try {
      llmResponse = await callOpenAIWithTools(openaiApiKey, cleanQuery, farmerId, farmerUser, {
        ...options,
        lang: detectedLang,
        weatherContext,
      });
    } catch (err) {
      console.warn('[LLM Assistant] OpenAI fallback triggered:', err.message);
      failureReason = `OpenAI: ${err.message}`;
    }
  }

  // Run rule-based engine both as fallback and for clean contextMeta / metrics / concise speechText
  const ruleResult = await fallbackRuleBasedQuery(farmerId, cleanQuery, farmerUser, weatherContext, {
    ...options,
    lang: detectedLang,
    previousContext,
  });

  if (!llmResponse || !llmResponse.reply) {
    const isDaily = ruleResult.intent === 'daily_summary';
    return {
      kind: isDaily ? 'daily_summary' : 'answer',
      reply: ruleResult.reply,
      speechText: ruleResult.speechText || extractConciseSpeech(ruleResult.reply, detectedLang),
      intent: ruleResult.intent,
      lang: detectedLang,
      inputMode,
      mode: 'rule_based_fallback',
      provider: 'Farm Ledger Rule Engine',
      model: 'deterministic-mr',
      notice: failureReason || undefined,
      contextMeta: ruleResult.contextMeta,
      quickReplies: ruleResult.quickReplies,
      metrics: ruleResult.metrics,
    };
  }

  const conciseSpeech = extractConciseSpeech(llmResponse.reply, detectedLang);
  const context = await getFarmerDatabaseContext(farmerId);
  const isDaily = /(report|अहवाल|रिपोर्ट|आजचा शेती)/i.test(cleanQuery);

  return {
    kind: isDaily ? 'daily_summary' : 'answer',
    reply: llmResponse.reply,
    speechText: conciseSpeech || ruleResult.speechText,
    intent: isDaily ? 'daily_summary' : ruleResult.intent || 'llm_tool_assisted',
    lang: detectedLang,
    inputMode,
    mode: 'llm_tool_calling',
    provider: llmResponse.provider,
    model: llmResponse.modelUsed,
    contextMeta: ruleResult.contextMeta,
    quickReplies: ruleResult.quickReplies,
    metrics: {
      totalRevenue: context.totalRevenue,
      totalCropExpenses: context.totalCropExpenses,
      totalWagesIncurred: context.totalWagesIncurred,
      pendingWorkerDues: context.pendingWorkerDues,
      netProfitLoss: context.netProfitLoss,
    },
  };
}

module.exports = {
  processAssistantQuery,
  cleanTextForSpeech,
  extractConciseSpeech,
};
