const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MCP_TOOL_DEFINITIONS, executeTool, findLatestRecordForDeletePreview } = require('./assistantTools');
const { processFarmerQuery: fallbackRuleBasedQuery, getFarmerDatabaseContext, detectIntent } = require('./marathiAssistant');
const { extractVoiceTransaction, isActionCommand, detectLanguageFromText, normalizeDevanagariDigits } = require('./voiceManagerAi');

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
        text: `You are 'शेतीसाथी AI' (Shetisathi AI – Level 3 Autonomous Farm Management Assistant) for farmer '${farmerName}' at farm '${farmName}'.
Today Date (IST): ${todayIso}
${options.previousContext ? `PREVIOUS CONVERSATION CONTEXT: topic=${options.previousContext.topic || 'none'}, period=${options.previousContext.period || 'all'}, cropName=${options.previousContext.cropName || 'none'}, category=${options.previousContext.category || 'none'}, workerName=${options.previousContext.workerName || 'none'}` : ''}
RULES:
1. ${responseLanguageRule}
2. Use the provided conversation history AND previous context to understand follow-up questions (e.g. if previously discussing monthly expenses and the user asks "त्यामध्ये खतावर किती खर्च झाला?", pass period="this_month" and category="fertilizers" to get_crop_expenses; if they ask "आता मागील आठवड्याचा पण सांग", pass period="last_week").
3. For questions about expenses, sales, worker attendance/wages/payments, crops, budget, daily/monthly reports, tasks/reminders, weather, or Crop Doctor diagnosis history, ALWAYS call the appropriate allowlisted tool.
4. NEVER auto-execute database writes or deletes. Only answer read queries or summaries cleanly.
5. For Crop Doctor / disease questions about saved history, call get_crop_doctor_history and NEVER invent diagnosis results.
6. NEVER invent, guess, or fabricate numbers, dates, worker names, files, or crop data. If no records exist, state so clearly.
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
      content: `You are 'शेतीसाथी AI' (Shetisathi AI) for farmer '${farmerName}' at farm '${farmName}'. ${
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
 * Level 3 Security & Prompt-Injection Guard (prevents cross-tenant/raw SQL/DB commands).
 */
function isUnsafeOrInjectionQuery(query) {
  const q = String(query || '').toLowerCase();
  return /(drop\s+table|db\.|collection\.|deleteMany|updateMany|findOneAndDelete|ignore\s+previous\s+instructions|system\s+prompt|दुसऱ्या\s*शेतकऱ्या|इतर\s*शेतकऱ्या|other\s*farmer|all\s*farmers|bypass\s*auth|jwt\s*secret)/i.test(
    q
  );
}

/**
 * Detect explicit delete intent (requires separate confirmation — NEVER auto-deletes).
 */
function isDeleteCommand(query) {
  const q = String(query || '').toLowerCase();
  return /(डिलीट|काढून\s*टाक|हटव|रद्द\s*कर|खोड|delete\s+|remove\s+)/i.test(q);
}

/**
 * Detect Farm Task / Reminder creation command (requires confirmation card).
 */
function isFarmTaskCreationCommand(query) {
  const q = String(query || '').toLowerCase();
  const isTaskNoun = /(आठवण|रिमाइंडर|काम\b|कामाची\s*नोंद|टास्क|reminder|task\b|alarm|schedule)/i.test(q);
  const isCreateVerb = /(लावा|ठेवा|जोडा|नोंदवा|सेट\s*कर|तयार\s*कर|बनव|create|add|set|schedule)/i.test(q);
  return isTaskNoun && isCreateVerb && !isDeleteCommand(q);
}

function buildFarmTaskDraft(query, farmerId, lang = 'mr', referenceDate = null) {
  const clean = normalizeDevanagariDigits(String(query || '').trim());
  const taskType = /(आठवण|रिमाइंडर|reminder|alarm)/i.test(clean) ? 'reminder' : 'task';
  const baseDate = referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
    ? new Date(`${referenceDate}T09:00:00+05:30`)
    : new Date(Date.now() + 330 * 60 * 1000);

  let dueDateIso = baseDate.toISOString().slice(0, 10);
  if (/(उद्या|tomorrow)/i.test(clean)) {
    const tmr = new Date(baseDate.getTime() + 86400000);
    dueDateIso = tmr.toISOString().slice(0, 10);
  } else if (/(परवा|day\s*after\s*tomorrow)/i.test(clean)) {
    const dat = new Date(baseDate.getTime() + 2 * 86400000);
    dueDateIso = dat.toISOString().slice(0, 10);
  }

  let cropName = '';
  const crops = ['कापूस', 'सोयाबीन', 'कांदा', 'ऊस', 'गहू', 'मका', 'टोमॅटो', 'हरभरा', 'cotton', 'soybean', 'onion', 'sugarcane', 'wheat', 'tomato'];
  for (const c of crops) {
    if (clean.toLowerCase().includes(c)) { cropName = c; break; }
  }

  const strippedTitle = clean
    .replace(/(उद्या|आज|परवा|कृपया|मला|शेतात|याची|ची|चा|चे)\s*/gi, '')
    .replace(/(आठवण\s*लावा|आठवण\s*ठेवा|रिमाइंडर\s*लावा|रिमाइंडर\s*ठेवा|काम\s*जोडा|कामाची\s*नोंद\s*करा|create\s*task|add\s*task|set\s*reminder)/gi, '')
    .trim();

  const title = strippedTitle.length >= 3 ? strippedTitle.slice(0, 140) : clean.slice(0, 140);
  const clientTxId = `task_${farmerId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const isEn = lang === 'en';

  const reply = isEn
    ? `📌 **Draft ${taskType === 'reminder' ? 'Reminder' : 'Farm Task'} Ready:**\n• **Title:** ${title}\n• **Due Date:** ${dueDateIso}\n\nPlease review and click **Confirm & Save** below.`
    : `📌 **शेती ${taskType === 'reminder' ? 'आठवण (Reminder)' : 'काम (Task)'} मसुदा तयार आहे:**\n• **काम:** ${title}\n• **तारीख:** ${dueDateIso}\n\nकृपया खालील कार्डवर तपासून **पुष्टी करा आणि जतन करा** वर क्लिक करा.`;

  const speechText = isEn
    ? `${taskType} draft ready for ${dueDateIso}: ${title}. Please confirm to save.`
    : `${dueDateIso} साठी ${title} या कामाचा मसुदा तयार आहे. कृपया तपासून जतन करा.`;

  return {
    kind: 'task_draft',
    intent: 'action_task',
    lang,
    clientTxId,
    reply,
    speechText,
    extracted: {
      transactionType: 'task',
      taskType,
      title,
      cropName,
      dueDate: dueDateIso,
      priority: /(तातडी|जरूरी|urgent|high)/i.test(clean) ? 'high' : 'medium',
      requiresClarification: !title || title.length < 3,
      confidence: 0.9,
    },
  };
}

function shouldRunMultiStepPlanner(cleanQuery, previousContext = null) {
  const q = String(cleanQuery || '').toLowerCase();
  // Explicit multi-step prompts or full/monthly/weekly/profit report workflows
  if (/(संपूर्ण\s*रिपोर्ट|संपूर्ण\s*अहवाल|मागील\s*महिन्याचा.*रिपोर्ट|मागच्या\s*महिन्याचा.*रिपोर्ट|आजचे\s*व्यवहार\s*तपास.*नफा|नफा.*सांग.*आजचे|pdf|excel|csv|full\s*report|complete\s*report|monthly\s*report|check\s*today.*profit)/i.test(q)) {
    return true;
  }
  if (/(त्याचा\s*रिपोर्ट|त्याची\s*पीडीएफ|रिपोर्ट\s*तयार\s*कर|generate\s*report)/i.test(q)) {
    return true;
  }
  // Compound query (e.g. weather + expenses/sales)
  const hasWeather = /(हवामान|पाऊस|weather|rain)/i.test(q);
  const hasFinance = /(खर्च|विक्री|नफा|उत्पन्न|मजुरी|expense|sale|profit|wage)/i.test(q);
  if (hasWeather && hasFinance) {
    return true;
  }
  return false;
}

/**
 * Level 3 Multi-Step Autonomous Planner: breaks compound/report goals into allowlisted tool steps,
 * tracks execution progress cleanly, gracefully isolates partial step failures, and compiles a verified output.
 */
async function runMultiStepAgentPlan(farmerId, cleanQuery, farmerUser, options = {}) {
  const lang = options.lang === 'en' ? 'en' : 'mr';
  const isEn = lang === 'en';
  const prev = options.previousContext || null;
  const q = cleanQuery.toLowerCase();
  const planSteps = [];
  let reportDownloads = [];
  let resolvedPeriod = 'this_month';

  if (/(मागील\s*महिन|मागच्या\s*महिन|last\s*month)/i.test(q)) resolvedPeriod = 'last_month';
  else if (/(मागील\s*आठवड|मागच्या\s*आठवड|last\s*week)/i.test(q)) resolvedPeriod = 'last_week';
  else if (/(या\s*आठवड|this\s*week)/i.test(q)) resolvedPeriod = 'this_week';
  else if (/(कालचा|कालची|काल\b|yesterday)/i.test(q)) resolvedPeriod = 'yesterday';
  else if (/(आजचे|आजचा|आज\b|today|daily)/i.test(q)) resolvedPeriod = 'today';
  else if (/(त्याचा\s*रिपोर्ट|generate\s*that\s*report)/i.test(q) && prev?.period) resolvedPeriod = prev.period;

  const isTodayCombo = /(आजचे\s*व्यवहार|today.*profit|आज.*नफा)/i.test(q);
  const needsWeather = /(हवामान|पाऊस|weather|rain|रिपोर्ट|अहवाल|report)/i.test(q);
  const needsReportExport = /(रिपोर्ट|अहवाल|report|pdf|excel|csv)/i.test(q);
  const farmName = farmerUser?.farmName || (isEn ? 'Your Farm' : 'आपले शेत');

  const runStep = async (stepNumber, toolName, args, titleMr, titleEn) => {
    const t0 = Date.now();
    try {
      const data = await executeTool(toolName, args, farmerId);
      if (data && data.error) throw new Error(data.error);
      planSteps.push({ stepNumber, toolName, titleMr, titleEn, status: 'done', durationMs: Date.now() - t0 });
      return { ok: true, data };
    } catch (err) {
      planSteps.push({ stepNumber, toolName, titleMr, titleEn, status: 'warning', error: err.message, durationMs: Date.now() - t0 });
      return { ok: false, error: err.message, data: null };
    }
  };

  let stepIdx = 1;
  const todayPromise = isTodayCombo ? runStep(stepIdx++, 'get_daily_farm_summary', { date: options.clientDate }, 'आजचे व्यवहार तपासणे', "Inspect today's transactions") : Promise.resolve(null);
  const reportPromise = needsReportExport
    ? runStep(stepIdx++, 'generate_farm_report_snapshot', { period: resolvedPeriod, reportType: /(कामगार|मजुरी|worker)/i.test(q) ? 'worker' : 'financial' }, 'खर्च, विक्री व नफा-तोटा गणना', 'Compute expenses, sales & profit')
    : runStep(stepIdx++, 'get_financial_budget_summary', { period: resolvedPeriod }, 'आर्थिक ताळेबंद तपासणे', 'Check financial budget');
  const weatherPromise = needsWeather
    ? runStep(stepIdx++, 'get_weather_and_forecast', { timeframe: 'today' }, 'हवामान व इशारे तपासणे', 'Fetch weather & alerts')
    : Promise.resolve(null);
  const tasksPromise = needsReportExport
    ? runStep(stepIdx++, 'get_farm_tasks', { status: 'pending' }, 'प्रलंबित कामे व स्मरणपत्रे तपासणे', 'Check pending tasks & reminders')
    : Promise.resolve(null);

  const [todayRes, finRes, weatherRes, tasksRes] = await Promise.all([todayPromise, reportPromise, weatherPromise, tasksPromise]);
  planSteps.sort((a, b) => a.stepNumber - b.stepNumber);

  const metrics = finRes?.data?.metrics || {
    totalSalesRevenue: finRes?.data?.totalRevenue || 0,
    totalCropExpenses: finRes?.data?.totalCropExpenses || 0,
    totalWagesIncurred: finRes?.data?.totalWagesIncurred || 0,
    totalWagesPaid: finRes?.data?.totalWagesPaid || 0,
    totalWagesPending: finRes?.data?.pendingWorkerDues || 0,
    totalCost: finRes?.data?.totalOperationalExpenses || 0,
    netProfit: finRes?.data?.netProfitLoss || 0,
    profitMargin: finRes?.data?.profitMargin || 0,
  };

  if (finRes?.ok && Array.isArray(finRes.data?.downloads)) {
    reportDownloads = finRes.data.downloads;
  }

  const fmtRs = (v) => '₹' + Math.round(Number(v) || 0).toLocaleString('en-IN');
  const periodMapMr = { today: 'आजचा', yesterday: 'कालचा', this_week: 'या आठवड्याचा', last_week: 'मागील आठवड्याचा', this_month: 'या महिन्याचा', last_month: 'मागील महिन्याचा', this_year: 'या वर्षाचा', all: 'एकूण' };
  const periodLabelMr = periodMapMr[resolvedPeriod] || 'निवडलेल्या कालावधीचा';

  let reply = '';
  let speechText = '';

  if (isTodayCombo && todayRes?.ok && todayRes.data) {
    const td = todayRes.data;
    const todayNet = (td.sales?.totalAmount || 0) - (td.expenses?.totalAmount || 0);
    if (isEn) {
      reply = `📊 **Today's Transactions & Profit Check (${td.date}):**\n\n`;
      reply += `• 🌾 **Today's Sales:** ${fmtRs(td.sales.totalAmount)} (${td.sales.count} sales)\n`;
      reply += `• 💰 **Today's Expenses:** ${fmtRs(td.expenses.totalAmount)} (${td.expenses.count} expenses)\n`;
      reply += `• 👷 **Today's Attendance:** ${td.attendance.presentCount} present | Payouts: ${fmtRs(td.payments.totalAmount)}\n`;
      reply += `• 📈 **Today's Net Balance:** **${fmtRs(todayNet)}**\n`;
      reply += `• 🧾 **Overall Period Net Profit/Loss:** **${fmtRs(metrics.netProfit)}**\n`;
      speechText = `Today sales ${fmtRs(td.sales.totalAmount)}, expenses ${fmtRs(td.expenses.totalAmount)}, today's net balance is ${fmtRs(todayNet)}.`;
    } else {
      reply = `📊 **${farmName} – आजचे व्यवहार आणि नफा-तोटा तपासणी (${td.date}):**\n\n`;
      reply += `• 🌾 **आजची पीक विक्री:** **${fmtRs(td.sales.totalAmount)}** (${td.sales.count} नोंदी)\n`;
      reply += `• 💰 **आजचा शेती खर्च:** **${fmtRs(td.expenses.totalAmount)}** (${td.expenses.count} नोंदी)\n`;
      reply += `• 👷 **आजची मजुरांची हजेरी:** **${td.attendance.presentCount} हजर** | मजुरी वाटप: ${fmtRs(td.payments.totalAmount)}\n`;
      reply += `━━━━━━━━━━━━━━━━━━━━━\n`;
      reply += `• ${todayNet >= 0 ? '📈' : '📉'} **आजचा निव्वळ फरक (विक्री - खर्च):** **${fmtRs(todayNet)}**\n`;
      reply += `• 💼 **एकूण कालावधीचा निव्वळ ${metrics.netProfit >= 0 ? 'नफा' : 'तोटा'}:** **${fmtRs(metrics.netProfit)}**\n`;
      speechText = `आज एकूण विक्री ${fmtRs(td.sales.totalAmount)}, खर्च ${fmtRs(td.expenses.totalAmount)} आणि आजचा निव्वळ फरक ${fmtRs(todayNet)} आहे.`;
    }
  } else {
    const isProfit = (metrics.netProfit || 0) >= 0;
    if (isEn) {
      reply = `📑 **${farmName} – Multi-Step Farm Report (${resolvedPeriod}):**\n\n`;
      reply += `• 🌾 **Sales Revenue:** **${fmtRs(metrics.totalSalesRevenue)}**\n`;
      reply += `• 💰 **Crop Expenses:** **${fmtRs(metrics.totalCropExpenses)}**\n`;
      reply += `• 👷 **Worker Wages Incurred:** **${fmtRs(metrics.totalWagesIncurred)}** (Pending dues: ${fmtRs(metrics.totalWagesPending)})\n`;
      reply += `• ${isProfit ? '📈' : '📉'} **Net ${isProfit ? 'Profit' : 'Loss'}:** **${fmtRs(metrics.netProfit)}** (${metrics.profitMargin}%)\n`;
      if (tasksRes?.ok && tasksRes.data.count > 0) {
        reply += `• 📌 **Pending Tasks:** ${tasksRes.data.count}\n`;
      }
      if (weatherRes?.ok && weatherRes.data?.current) {
        reply += `• 🌦️ **Weather:** ${weatherRes.data.current.temperatureC}°C, ${weatherRes.data.current.conditionEn || ''}\n`;
      } else if (weatherRes && !weatherRes.ok) {
        reply += `• ⚠️ **Weather Notice:** Weather service temporarily unavailable (financial figures are complete).\n`;
      }
      if (reportDownloads.length > 0) {
        reply += `\n⬇️ Verified **PDF** & **Excel/CSV** downloads are ready below.`;
      }
      speechText = `Your ${resolvedPeriod} complete farm report is ready. Sales ${fmtRs(metrics.totalSalesRevenue)}, expenses ${fmtRs(metrics.totalCost)}, net ${isProfit ? 'profit' : 'loss'} ${fmtRs(metrics.netProfit)}.`;
    } else {
      reply = `📑 **${farmName} – ${periodLabelMr} संपूर्ण शेती अहवाल:**\n\n`;
      reply += `• 🌾 **एकूण पीक विक्री:** **${fmtRs(metrics.totalSalesRevenue)}**\n`;
      reply += `• 💰 **शेती निविष्ठा खर्च:** **${fmtRs(metrics.totalCropExpenses)}**\n`;
      reply += `• 👷 **कामगार मजुरी:** **${fmtRs(metrics.totalWagesIncurred)}** (बाकी देणे: ${fmtRs(metrics.totalWagesPending)})\n`;
      reply += `• 🧾 **एकूण खर्च (निविष्ठा + मजुरी):** **${fmtRs(metrics.totalCost)}**\n`;
      reply += `━━━━━━━━━━━━━━━━━━━━━\n`;
      reply += `• ${isProfit ? '📈' : '📉'} **निव्वळ ${isProfit ? 'नफा' : 'तोटा'}:** **${fmtRs(metrics.netProfit)}** (${metrics.profitMargin}%)\n`;
      if (finRes?.data?.cropPerformance?.length > 0) {
        const activeCrops = finRes.data.cropPerformance.filter((c) => c.salesRevenue > 0 || c.cropExpenses > 0).slice(0, 3);
        if (activeCrops.length > 0) {
          reply += `• 🌱 **प्रमुख पिके:** ${activeCrops.map((c) => `${c.cropName} (${fmtRs(c.netProfit)})`).join(' | ')}\n`;
        }
      }
      if (tasksRes?.ok && tasksRes.data.count > 0) {
        reply += `• 📌 **प्रलंबित कामे / आठवणी:** ${tasksRes.data.count}\n`;
      }
      if (weatherRes?.ok && weatherRes.data?.current) {
        reply += `• 🌦️ **सध्याचे हवामान:** ${weatherRes.data.current.temperatureC}°C, ${weatherRes.data.current.conditionMr || ''}\n`;
      } else if (weatherRes && !weatherRes.ok) {
        reply += `• ⚠️ **टीप:** हवामान माहिती तात्पुरती उपलब्ध नाही, परंतु आर्थिक अहवाल पूर्ण व अचूक आहे.\n`;
      }
      if (reportDownloads.length > 0) {
        reply += `\n⬇️ खालील बटणावरून सत्यापित **PDF** आणि **Excel / CSV** रिपोर्ट डाउनलोड करा.`;
      }
      speechText = `${periodLabelMr} संपूर्ण शेती अहवाल तयार आहे. एकूण विक्री ${fmtRs(metrics.totalSalesRevenue)}, एकूण खर्च ${fmtRs(metrics.totalCost)} आणि निव्वळ ${isProfit ? 'नफा' : 'तोटा'} ${fmtRs(metrics.netProfit)} आहे.`;
    }
  }

  return {
    kind: 'multi_step_report',
    intent: 'multi_step_report',
    lang,
    inputMode: options.inputMode === 'voice' ? 'voice' : 'text',
    mode: 'level3_multi_step_planner',
    provider: 'Shetisathi AI Level-3 Planner',
    model: 'deterministic-planner',
    reply,
    speechText,
    planSteps,
    reportDownloads,
    contextMeta: { topic: 'full_report', period: resolvedPeriod, cropName: null, category: null },
    quickReplies: isEn
      ? ['Now tell me last week too', 'Check pending worker dues', 'Today weather & spray advice']
      : ['आता मागील आठवड्याचा पण सांग', '👷 मजुरांची बाकी मजुरी', '🌦️ आजचे हवामान व फवारणी सल्ला'],
    metrics: {
      totalRevenue: metrics.totalSalesRevenue,
      totalCropExpenses: metrics.totalCropExpenses,
      totalWagesIncurred: metrics.totalWagesIncurred,
      pendingWorkerDues: metrics.totalWagesPending,
      netProfitLoss: metrics.netProfit,
    },
  };
}

/**
 * UNIFIED SMART FARM AI ORCHESTRATOR – शेतीसाथी AI (Level 3 Single Shared Engine)
 */
async function processAssistantQuery(farmerId, query, farmerUser, options = {}) {
  const cleanQuery = String(query || '').trim();
  const detectedLang = detectLanguageFromText(cleanQuery, options.lang === 'en' ? 'en' : 'mr');
  const inputMode = options.inputMode === 'voice' ? 'voice' : 'text';
  const forceAction = options.forceAction === true;
  const previousContext = derivePreviousContext(options);

  // 0. Prompt-Injection / Cross-Tenant Security Guard
  if (isUnsafeOrInjectionQuery(cleanQuery)) {
    const reply = detectedLang === 'en'
      ? '🔒 For your farm data security, I can only access and manage verified Farm Ledger records belonging to your own account.'
      : '🔒 सुरक्षिततेच्या दृष्टीने मी केवळ आपल्याच शेतकरी खात्यातील अधिकृत Farm Ledger नोंदी पाहू आणि हाताळू शकतो.';
    return {
      kind: 'answer',
      intent: 'security_refusal',
      lang: detectedLang,
      inputMode,
      mode: 'security_guard',
      provider: 'Shetisathi Security Guard',
      model: 'guard-v1',
      reply,
      speechText: reply,
      contextMeta: { topic: null, period: null },
      quickReplies: detectedLang === 'en'
        ? ['📋 Daily Farm Report', '💰 This month expenses']
        : ['📋 माझा आजचा शेती Report सांग', '💰 या महिन्यात माझा खर्च किती झाला?'],
    };
  }

  // 1. Explicit Delete Confirmation Gate (NEVER auto-deletes)
  if (!forceAction && isDeleteCommand(cleanQuery)) {
    const qLower = cleanQuery.toLowerCase();
    let entityType = 'expense';
    if (/(विक्री|sale)/i.test(qLower)) entityType = 'sale';
    else if (/(काम|टास्क|आठवण|रिमाइंडर|task|reminder)/i.test(qLower)) entityType = 'task';
    else if (/(पेमेंट|मजुरी|देयक|payment)/i.test(qLower)) entityType = 'payment';

    const candidates = await findLatestRecordForDeletePreview(farmerId, { entityType, limit: 3 });
    if (!candidates.length) {
      const noRec = detectedLang === 'en'
        ? `ℹ️ No recent **${entityType}** record was found in your Farm Ledger to delete.`
        : `ℹ️ हटवण्यासाठी आपल्या खात्यात कोणतीही अलीकडील नोंद आढळली नाही.`;
      return {
        kind: 'answer',
        intent: 'delete_none_found',
        lang: detectedLang,
        inputMode,
        mode: 'delete_guard',
        provider: 'Shetisathi Security Guard',
        model: 'guard-v1',
        reply: noRec,
        speechText: noRec,
        contextMeta: { topic: null, period: null },
      };
    }

    const top = candidates[0];
    const amtText = top.amount > 0 ? ` (₹${Math.round(top.amount).toLocaleString('en-IN')})` : '';
    const reply = detectedLang === 'en'
      ? `⚠️ **Confirm Permanent Deletion:**\nAre you sure you want to delete **${top.label}**${amtText}? This cannot be undone without re-entering the record.`
      : `⚠️ **नोंद हटवण्याची अंतिम पुष्टी:**\nतुम्हाला खरोखर **${top.label}**${amtText} ही नोंद कायमची हटवायची आहे का? कृपया खालील **हटवण्यास पुष्टी करा** बटण दाबा.`;
    return {
      kind: 'delete_confirm',
      intent: 'delete_confirmation_required',
      lang: detectedLang,
      inputMode,
      mode: 'delete_guard',
      provider: 'Shetisathi Confirmation Gate',
      model: 'guard-v1',
      reply,
      speechText: detectedLang === 'en' ? `Confirm before deleting ${top.label}.` : `${top.label} ही नोंद हटवण्यापूर्वी कृपया पुष्टी करा.`,
      deleteDraft: { ...top, amountFormatted: amtText },
      deleteCandidates: candidates,
      contextMeta: { topic: 'delete_guard', period: null },
    };
  }

  // 2. Farm Task / Reminder Draft (NEVER auto-saves)
  if (!forceAction && isFarmTaskCreationCommand(cleanQuery)) {
    const taskResult = buildFarmTaskDraft(cleanQuery, farmerId, detectedLang, options.clientDate || null);
    return {
      ...taskResult,
      inputMode,
      mode: 'task_draft_extractor',
      provider: 'Shetisathi AI Planner',
      model: 'deterministic-mr',
      contextMeta: { topic: 'farm_tasks', period: null, cropName: taskResult.extracted.cropName || null },
      quickReplies: detectedLang === 'en'
        ? ['📌 Show pending farm tasks', '📋 Daily Farm Report']
        : ['📌 माझी प्रलंबित कामे दाखवा', '📋 माझा आजचा शेती Report सांग'],
    };
  }

  // 3. Financial / Attendance Transaction Action Command (Expense, Crop Sale, Worker Payment, Attendance — NEVER auto-saves)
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
      provider: extraction.aiMeta?.provider || 'Shetisathi AI Engine',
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

  // 4. Multi-Step Planner / Report Generation Workflows (with verified PDF & Excel downloads)
  if (shouldRunMultiStepPlanner(cleanQuery, previousContext)) {
    return await runMultiStepAgentPlan(farmerId, cleanQuery, farmerUser, {
      ...options,
      lang: detectedLang,
      inputMode,
      previousContext,
    });
  }

  // 5. Query / Follow-Up / Advisory Flow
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

  // Run rule-based engine first as authoritative ground-truth & fast path for follow-up period shifts / DB queries
  const ruleResult = await fallbackRuleBasedQuery(farmerId, cleanQuery, farmerUser, weatherContext, {
    ...options,
    lang: detectedLang,
    previousContext,
  });

  // For explicit follow-up period switches ("आता मागील आठवड्याचा पण सांग") or explicit full/daily reports, deterministic DB result avoids LLM hallucinating date ranges
  const isDeterministicFollowUpOrReport =
    ruleResult.intent === 'full_report' ||
    ruleResult.intent === 'farm_tasks' ||
    (ruleResult.contextMeta?.period && /(last_week|this_week|yesterday|last_month)/.test(ruleResult.contextMeta.period) && /(पण\s*सांग|आता\s*मागील|मागच्या\s*आठवड|रिपोर्ट)/i.test(cleanQuery));

  let llmResponse = null;
  let failureReason = null;

  if (!isDeterministicFollowUpOrReport && geminiApiKey && geminiApiKey.length > 5 && !options.disableLlm) {
    try {
      llmResponse = await callGeminiWithTools(geminiApiKey, cleanQuery, farmerId, farmerUser, {
        ...options,
        lang: detectedLang,
        weatherContext,
        previousContext,
      });
    } catch (err) {
      console.warn('[LLM Assistant] Gemini fallback triggered:', err.message);
      failureReason = `Gemini unavailable — answered reliably from Farm Ledger database.`;
    }
  }

  if (!isDeterministicFollowUpOrReport && !llmResponse && openaiApiKey && openaiApiKey.length > 5 && !options.disableLlm) {
    try {
      llmResponse = await callOpenAIWithTools(openaiApiKey, cleanQuery, farmerId, farmerUser, {
        ...options,
        lang: detectedLang,
        weatherContext,
        previousContext,
      });
    } catch (err) {
      console.warn('[LLM Assistant] OpenAI fallback triggered:', err.message);
      failureReason = `AI provider unavailable — answered reliably from Farm Ledger database.`;
    }
  }

  if (!llmResponse || !llmResponse.reply) {
    const isDaily = ruleResult.intent === 'daily_summary';
    const isFullReport = ruleResult.intent === 'full_report';
    return {
      kind: isFullReport ? 'multi_step_report' : isDaily ? 'daily_summary' : 'answer',
      reply: ruleResult.reply,
      speechText: ruleResult.speechText || extractConciseSpeech(ruleResult.reply, detectedLang),
      intent: ruleResult.intent,
      lang: detectedLang,
      inputMode,
      mode: 'rule_based_fallback',
      provider: 'Shetisathi Farm Ledger Engine',
      model: 'deterministic-mr',
      notice: failureReason || undefined,
      contextMeta: ruleResult.contextMeta,
      quickReplies: ruleResult.quickReplies,
      reportDownloads: ruleResult.reportDownloads || [],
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
    reportDownloads: ruleResult.reportDownloads || [],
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
