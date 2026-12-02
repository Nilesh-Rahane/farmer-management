/**
 * Farm Ledger - Marathi Voice-Based Farm Manager Extraction & Validation Engine
 * Converts Marathi / Marathi-English voice transcripts into validated structured
 * farm transaction drafts WITHOUT saving any record to MongoDB.
 */
const fs = require('fs');
const path = require('path');
const Crop = require('../models/Crop');
const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');
const Attendance = require('../models/Attendance');
const { syncLegacyConnections } = require('./connectionHelper');

const VALID_EXPENSE_CATEGORIES = new Set([
  'seeds',
  'fertilizers',
  'pesticides',
  'irrigation',
  'fuel',
  'machinery',
  'labor_misc',
  'transport',
  'other',
]);

const VALID_ATTENDANCE_STATUSES = new Set(['present', 'half_day', 'absent', 'overtime']);
const VALID_SALE_UNITS = new Set(['kg', 'quintal', 'ton', 'crates', 'bags']);

function resolveEnvVar(keyName) {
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

/**
 * Convert Marathi Devanagari numerals (०-९) to ASCII digits (0-9)
 */
function normalizeDevanagariDigits(str) {
  if (!str) return '';
  const map = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
  return String(str).replace(/[०-९]/g, (ch) => map[ch] ?? ch);
}

/**
 * Phonetic Devanagari -> Latin transliterator for matching Marathi spoken worker/crop names
 * against English/Devanagari MongoDB names cleanly.
 */
function transliterateDevanagari(input) {
  if (!input) return '';
  const s = normalizeDevanagariDigits(String(input).toLowerCase().trim());
  const vowels = {
    'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u',
    'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'अं': 'am', 'अः': 'ah',
  };
  const matras = {
    'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
    'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ः': 'h', 'ँ': 'n', '्': '',
  };
  const consonants = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
    'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
    'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
    'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
    'ळ': 'l', 'क्ष': 'ksh', 'ज्ञ': 'dny',
  };

  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (vowels[ch] !== undefined) {
      out += vowels[ch];
    } else if (consonants[ch] !== undefined) {
      out += consonants[ch];
      if (next && matras[next] !== undefined) {
        out += matras[next];
        i++;
      } else if (next && consonants[next] !== undefined) {
        out += 'a';
      }
    } else if (matras[ch] !== undefined) {
      out += matras[ch];
    } else {
      out += ch;
    }
  }
  return out
    .replace(/w/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTodayIsoIST(refDateInput) {
  if (refDateInput && /^\d{4}-\d{2}-\d{2}$/.test(String(refDateInput).trim())) {
    return String(refDateInput).trim();
  }
  // Use IST (+05:30) date for Maharashtra farmers
  const now = new Date();
  const istMs = now.getTime() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function shiftIsoDate(isoDate, deltaDays) {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function extractRelativeDate(text, refDateInput) {
  const base = getTodayIsoIST(refDateInput);
  const norm = normalizeDevanagariDigits(text).toLowerCase();

  if (/\b(आज|today)\b/.test(norm) || norm.includes('आज')) {
    return base;
  }
  if (norm.includes('परवा') || norm.includes('day before yesterday')) {
    return shiftIsoDate(base, -2);
  }
  if (norm.includes('काल') || norm.includes('yesterday')) {
    return shiftIsoDate(base, -1);
  }

  const isoMatch = norm.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return isoMatch[0];

  const dmyMatch = norm.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\b/);
  if (dmyMatch) {
    const [, dd, mm, yyyy] = dmyMatch;
    const candidate = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    if (!Number.isNaN(new Date(`${candidate}T00:00:00.000Z`).getTime())) {
      return candidate;
    }
  }
  return base;
}

const MARATHI_WORD_NUMBERS = {
  एक: 1, दोन: 2, तीन: 3, चार: 4, पाच: 5, सहा: 6, सात: 7, आठ: 8, नऊ: 9, दहा: 10,
  अकरा: 11, बारा: 12, तेरा: 13, चौदा: 14, पंधरा: 15, सोळा: 16, सतरा: 17, अठरा: 18, एकोणीस: 19,
  वीस: 20, पंचवीस: 25, तीस: 30, चाळीस: 40, पन्नास: 50, साठ: 60, सत्तर: 70, ऐंशी: 80, नव्वद: 90,
  शंभर: 100, दीड: 1.5, अडीच: 2.5, सव्वा: 1.25, साडे: 0.5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};

function parseNumberToken(tokenRaw) {
  if (!tokenRaw) return null;
  const cleaned = normalizeDevanagariDigits(String(tokenRaw)).replace(/,/g, '').trim();
  if (/^\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  return MARATHI_WORD_NUMBERS[cleaned.toLowerCase()] ?? null;
}

/**
 * Parse spoken rupee/number phrases from text: e.g.
 * "5 हजार रुपयांचे", "20 हजार रुपयांना", "दीड हजार रुपये", "5000", "2.5 लाख"
 */
function parseNumericOccurrences(text) {
  const norm = normalizeDevanagariDigits(text);
  const results = [];

  // Handle "दीड हजार", "अडीच हजार", "5 हजार", "20 हजार", "1.5 लाख", "500 रुपये"
  const numWordKeys = Object.keys(MARATHI_WORD_NUMBERS).join('|');
  const pattern = new RegExp(
    `(\\d+(?:[.,]\\d+)*|\\b(?:${numWordKeys})\\b)(?:\\s*(हजार|लाख|शंभर|शे|thousand|lakh|lac|hundred|k)(?![a-z\\u0900-\\u097F]))?`,
    'gi'
  );

  let match;
  while ((match = pattern.exec(norm)) !== null) {
    const rawNum = match[1].replace(/,(?=\d{3})/g, '');
    const baseVal = parseNumberToken(rawNum);
    if (baseVal === null || Number.isNaN(baseVal)) continue;

    const unitMod = (match[2] || '').toLowerCase();
    let mult = 1;
    if (unitMod === 'हजार' || unitMod === 'thousand' || unitMod === 'k') mult = 1000;
    else if (unitMod === 'लाख' || unitMod === 'lakh' || unitMod === 'lac') mult = 100000;
    else if (unitMod === 'शंभर' || unitMod === 'शे' || unitMod === 'hundred') mult = 100;

    const value = Math.round(baseVal * mult * 100) / 100;
    const rawAfter = norm.slice(match.index + match[0].length, match.index + match[0].length + 25);
    const nextNumIdx = rawAfter.search(new RegExp(`\\d|\\b(?:${numWordKeys})\\b`, 'i'));
    const after = nextNumIdx >= 0 ? rawAfter.slice(0, nextNumIdx) : rawAfter;
    const rawBefore = norm.slice(Math.max(0, match.index - 15), match.index);
    const beforeParts = rawBefore.split(/\d/);
    const before = beforeParts[beforeParts.length - 1];
    const isCurrency = /रुप|₹|rs|rupee|पावती/i.test(after) || /₹|rs\.?/i.test(before) || mult >= 100;
    const isQty = /क्विंटल|किलो|टन|क्रेट|गोणी|बॅग|quintal|kg|ton|crate|bag/i.test(after);

    results.push({
      value,
      index: match.index,
      isCurrency,
      isQty,
      raw: match[0],
    });
  }
  return results;
}

/**
 * Strip common Marathi case suffixes cleanly when matching worker names
 * e.g. "गणेशला" -> "गणेश", "रमेशची" -> "रमेश", "रमेशचा" -> "रमेश", "सुनीताला" -> "सुनीता"
 */
function stripMarathiCaseSuffix(word) {
  if (!word) return '';
  return String(word)
    .trim()
    .replace(/(ला|ची|चा|चे|च्या|ना|ने|नी|कडून|साठी|बद्दल)$/u, '')
    .trim();
}

/**
 * Fetch farmer-scoped connected workers and active crop names
 */
async function getFarmerVoiceContext(farmerId) {
  try {
    await syncLegacyConnections(farmerId);
  } catch (syncErr) {
    console.warn('[VoiceManager] Legacy worker sync skipped:', syncErr.message);
  }
  const [connections, crops] = await Promise.all([
    WorkerConnection.find({
      farmer: farmerId,
      status: 'approved',
      isArchived: { $ne: true },
    })
      .populate('worker', '_id name email role roles specialization dailyWageRate isArchived status')
      .lean(),
    Crop.find({ farmer: farmerId }, { cropName: 1 }).lean(),
  ]);

  const workers = [];
  const seen = new Set();
  for (const conn of connections) {
    const w = conn.worker;
    if (!w || !w._id || w.isArchived) continue;
    const isWorker = w.role === 'worker' || (Array.isArray(w.roles) && w.roles.includes('worker'));
    if (!isWorker) continue;
    const idStr = w._id.toString();
    if (seen.has(idStr)) continue;
    seen.add(idStr);
    workers.push({
      workerId: idStr,
      name: w.name || '',
      latinName: transliterateDevanagari(w.name || '').toLowerCase(),
      specialization: w.specialization || 'General Labor',
      dailyWageRate: Number(conn.dailyWageRate || w.dailyWageRate || 500),
    });
  }

  // Also include legacy direct workers not yet in WorkerConnection
  const legacyDirect = await User.find(
    {
      farmerId,
      $or: [{ role: 'worker' }, { roles: 'worker' }],
      isArchived: { $ne: true },
    },
    { _id: 1, name: 1, specialization: 1, dailyWageRate: 1 }
  ).lean();

  for (const w of legacyDirect) {
    const idStr = w._id.toString();
    if (seen.has(idStr)) continue;
    seen.add(idStr);
    workers.push({
      workerId: idStr,
      name: w.name || '',
      latinName: transliterateDevanagari(w.name || '').toLowerCase(),
      specialization: w.specialization || 'General Labor',
      dailyWageRate: Number(w.dailyWageRate || 500),
    });
  }

  const cropNames = [...new Set(crops.map((c) => c.cropName).filter(Boolean))];
  return { workers, cropNames };
}

/**
 * Resolve worker strictly against authenticated farmer's worker list.
 * NEVER guesses if multiple workers match!
 */
function resolveWorkerFromList(spokenName, fullTranscript, workers) {
  if (!workers || workers.length === 0) {
    return { status: 'no_workers', matches: [] };
  }

  const candidatesToProbe = [];
  if (spokenName && typeof spokenName === 'string') {
    candidatesToProbe.push(stripMarathiCaseSuffix(spokenName));
    candidatesToProbe.push(spokenName.trim());
  }

  // Also scan individual cleaned tokens from transcript if spokenName is absent/unmatched
  const tokens = String(fullTranscript || '')
    .split(/[\s,।.!?]+/)
    .map(stripMarathiCaseSuffix)
    .filter((tok) => tok.length >= 2);
  tokens.forEach((tok) => candidatesToProbe.push(tok));

  const tryMatchProbe = (probe) => {
    const cleanProbeRaw = String(probe || '').toLowerCase().trim();
    const cleanProbeLatin = transliterateDevanagari(cleanProbeRaw);
    if (!cleanProbeRaw && !cleanProbeLatin) return [];

    // 1. Exact full-name match
    const exact = workers.filter((w) => {
      const wLatin = w.latinName || transliterateDevanagari(w.name || '');
      return (
        (w.name || '').toLowerCase().trim() === cleanProbeRaw ||
        (cleanProbeLatin && wLatin === cleanProbeLatin)
      );
    });
    if (exact.length > 0) return exact;

    // 2. First-name or word-boundary match (for probes >= 3 latin chars or >= 2 devanagari chars)
    if (cleanProbeRaw.length < 2 && cleanProbeLatin.length < 3) return [];
    const wordMatches = workers.filter((w) => {
      const nameParts = (w.name || '').toLowerCase().trim().split(/\s+/);
      const latinParts = (w.latinName || transliterateDevanagari(w.name || '')).split(/\s+/);
      const directMatch = nameParts.some((p) => p === cleanProbeRaw || (cleanProbeRaw.length >= 3 && p.startsWith(cleanProbeRaw)));
      const latinMatch =
        cleanProbeLatin.length >= 3 &&
        latinParts.some(
          (lp) =>
            lp === cleanProbeLatin ||
            lp.startsWith(cleanProbeLatin) ||
            (lp.length >= 3 && cleanProbeLatin.startsWith(lp))
        );
      return directMatch || latinMatch;
    });
    return wordMatches;
  };

  // First prefer explicit spokenName if provided
  if (spokenName && spokenName.trim()) {
    const explicitMatches = tryMatchProbe(stripMarathiCaseSuffix(spokenName)) ;
    if (explicitMatches.length === 1) return { status: 'matched', matches: explicitMatches };
    if (explicitMatches.length > 1) return { status: 'ambiguous', matches: explicitMatches };
  }

  // Otherwise scan tokens (longest matches preferred)
  const uniqueTokens = [...new Set(tokens)].sort((a, b) => b.length - a.length);
  for (const tok of uniqueTokens) {
    // Skip common Marathi stop/command words
    if (
      /^(आज|काल|परवा|मजुरी|पगार|रुपये|रुपया|हजार|हजेरी|लावा|दिली|दिला|घेतले|विकले|कामगार|लाख|खर्च|खत|शेती)$/.test(tok)
    ) {
      continue;
    }
    const m = tryMatchProbe(tok);
    if (m.length === 1) return { status: 'matched', matches: m };
    if (m.length > 1) return { status: 'ambiguous', matches: m };
  }

  return { status: 'not_found', matches: [] };
}

/**
 * Deterministic Marathi + Mixed-Speech Transaction Parser (offline & validation backbone)
 */
function deterministicParseVoice(transcript, context, referenceDate) {
  const raw = String(transcript || '').trim();
  const norm = normalizeDevanagariDigits(raw).toLowerCase();
  const txDate = extractRelativeDate(raw, referenceDate);
  const nums = parseNumericOccurrences(raw);

  const isAttendance = /(हजेरी|आला|आली|गैरहजर|अर्धा\s*दिवस|अर्धी\s*हजेरी|ओव्हरटाईम|attendance|present|absent|half\s*day|overtime)/i.test(norm);
  const explicitWorkerMatch = resolveWorkerFromList(null, raw, context.workers);
  const hasExplicitWorker = explicitWorkerMatch.status === 'matched' || /([^\s,।.!?]+)(?:ला|ना)\b/u.test(raw);
  const isPayment = /(मजुरी\s*दिल|पगार\s*दिल|पैसे\s*दिल|मजुरी\s*देयक|पेमेंट|उचल\s*दिल|salary|paid\s*wage|wage\s*payout)/i.test(norm) ||
    (/(मजुरी|पगार|payment|wage)/i.test(norm) && !isAttendance && hasExplicitWorker && !/(मजुरीसाठी.*नोंदव|मजुरी\s*खर्च)/i.test(norm) && nums.some((n) => n.isCurrency || n.value >= 50));
  const isSale = /(विकले|विकली|विकला|विक्री|मंडी|बाजार|sold|sale|revenue|mandi)/i.test(norm);
  const isExpense = !isSale && !isPayment && !isAttendance &&
    (/(खर्च|घेतले|घेतली|घेतला|आणले|भरले|खरेदी|खत|युरिया|डीएपी|बियाणे|औषध|फवारणी|इंधन|डिझेल|पेट्रोल|सिंचन|ट्रॅक्टर|यंत्र|वाहतूक|भाडे|मजुरीसाठी|मजुरी\s*खर्च|expense|fertilizer|seed|pesticide|diesel|fuel|irrigation|machinery|bought|purchased|labor\s*cost)/i.test(norm) || (/(नोंदव|जोड|add\s+)/i.test(norm) && nums.some((n) => n.isCurrency || n.value >= 50)));

  let transactionType = 'unknown';
  if (isSale) transactionType = 'sale';
  else if (isPayment) transactionType = 'payment';
  else if (isAttendance) transactionType = 'attendance';
  else if (isExpense) transactionType = 'expense';

  const result = {
    transactionType,
    amount: null,
    cropName: null,
    quantity: null,
    unit: null,
    rate: null,
    workerName: null,
    workerId: null,
    category: null,
    description: null,
    attendanceStatus: null,
    paymentMode: 'cash',
    transactionDate: txDate,
    confidence: transactionType === 'unknown' ? 0.15 : 0.85,
  };

  if (transactionType === 'expense') {
    const currencyNums = nums.filter((n) => n.isCurrency);
    const chosenAmt = currencyNums.length > 0 ? currencyNums[0].value : (nums[0]?.value ?? null);
    result.amount = chosenAmt && chosenAmt > 0 ? chosenAmt : null;

    if (/(खत|खता|युरिया|डीएपी|dap|npk|पालाश|सुपर|fertilizer|compost)/i.test(norm)) {
      result.category = 'fertilizers';
      result.description = norm.includes('युरिया') ? 'युरिया खत खरेदी' : norm.includes('डीएपी') || norm.includes('dap') ? 'डी.ए.पी खत खरेदी' : 'खत खरेदी';
    } else if (/(बियाणे|बियाण्या|बी\b|रोप|seed)/i.test(norm)) {
      result.category = 'seeds';
      result.description = 'बियाणे खरेदी';
    } else if (/(औषध|कीटकनाशक|फवारणी|तणनाशक|बुरशीनाशक|pesticide|insecticide|spray)/i.test(norm)) {
      result.category = 'pesticides';
      result.description = 'पीक औषध खरेदी';
    } else if (/(डिझेल|पेट्रोल|इंधन|diesel|petrol|fuel)/i.test(norm)) {
      result.category = 'fuel';
      result.description = 'इंधन / डिझेल खर्च';
    } else if (/(सिंचन|पाणी|ठिबक|तुषार|मोटार|पंप|irrigation|drip|pump)/i.test(norm)) {
      result.category = 'irrigation';
      result.description = 'सिंचन / पाणी खर्च';
    } else if (/(ट्रॅक्टर|यंत्र|नांगरणी|रोटाव्हेटर|मळणी|दुरुस्ती|machinery|tractor)/i.test(norm)) {
      result.category = 'machinery';
      result.description = 'यंत्रसामग्री / ट्रॅक्टर खर्च';
    } else if (/(वाहतूक|टेम्पो|गाडी|भाडे|transport|freight)/i.test(norm)) {
      result.category = 'transport';
      result.description = 'वाहतूक खर्च';
    } else if (/(मजुरी|निंदणी|खुरपणी|तोडणी|श्रम|labor|weeding)/i.test(norm)) {
      result.category = 'labor_misc';
      result.description = 'शेती मजुरी / श्रम खर्च';
    } else {
      result.category = 'other';
      result.description = 'इतर शेती खर्च';
    }

    // Try detecting optional crop mention
    const cropHint = detectCropName(norm, context.cropNames);
    if (cropHint) result.cropName = cropHint;
  } else if (transactionType === 'sale') {
    result.cropName = detectCropName(norm, context.cropNames);

    // Detect unit
    if (/(क्विंटल|quintal)/i.test(norm)) result.unit = 'quintal';
    else if (/(किलो|kg|kilogram)/i.test(norm)) result.unit = 'kg';
    else if (/(टन|ton)/i.test(norm)) result.unit = 'ton';
    else if (/(क्रेट|crate)/i.test(norm)) result.unit = 'crates';
    else if (/(गोणी|बॅग|पिशवी|bag)/i.test(norm)) result.unit = 'bags';
    else result.unit = 'quintal';

    const qtyItem = nums.find((n) => n.isQty);
    const currencyItem = nums.find((n) => n.isCurrency && n !== qtyItem);
    result.quantity = qtyItem ? qtyItem.value : null;
    result.amount = currencyItem ? currencyItem.value : null;

    // Fallback if numbers present without explicit keywords
    if (result.amount === null && result.quantity !== null && nums.length >= 2) {
      const other = nums.find((n) => n !== qtyItem);
      if (other) result.amount = other.value;
    } else if (result.amount === null && result.quantity === null && nums.length === 1) {
      if (nums[0].isCurrency) result.amount = nums[0].value;
    }

    if (result.amount > 0 && result.quantity > 0) {
      const computedRate = Math.round((result.amount / result.quantity) * 100) / 100;
      if (Number.isFinite(computedRate) && computedRate > 0) {
        result.rate = computedRate;
      }
    }
  } else if (transactionType === 'payment') {
    const currencyItem = nums.find((n) => n.isCurrency) || nums[0];
    result.amount = currencyItem && currencyItem.value > 0 ? currencyItem.value : null;
    if (/upi|फोनपे|phonepe|गूगल पे|gpay|ऑनलाईन/i.test(norm)) result.paymentMode = 'upi';
    else if (/बँक|bank|नेफ्ट|neft|rtgs/i.test(norm)) result.paymentMode = 'bank_transfer';
    else if (/चेक|cheque/i.test(norm)) result.paymentMode = 'cheque';
    else result.paymentMode = 'cash';

    const resolved = resolveWorkerFromList(null, raw, context.workers);
    if (resolved.status === 'matched') {
      result.workerId = resolved.matches[0].workerId;
      result.workerName = resolved.matches[0].name;
    } else {
      result.spokenWorkerHint = extractUnknownWorkerHint(raw);
    }
  } else if (transactionType === 'attendance') {
    if (/(अर्धा\s*दिवस|अर्धी\s*हजेरी|half\s*day)/i.test(norm)) result.attendanceStatus = 'half_day';
    else if (/(ओव्हरटाईम|जास्त\s*तास|overtime)/i.test(norm)) result.attendanceStatus = 'overtime';
    else if (/(गैरहजर|रजा|नाही\s*आल|absent)/i.test(norm)) result.attendanceStatus = 'absent';
    else result.attendanceStatus = 'present';

    const resolved = resolveWorkerFromList(null, raw, context.workers);
    if (resolved.status === 'matched') {
      result.workerId = resolved.matches[0].workerId;
      result.workerName = resolved.matches[0].name;
    } else {
      result.spokenWorkerHint = extractUnknownWorkerHint(raw);
    }
  }

  return result;
}

const KNOWN_CROP_ALIASES = [
  { re: /(सोयाबीन|सोया|soybean|soyabean)/i, mr: 'सोयाबीन', en: 'Soybean' },
  { re: /(कांदा|कांदे|onion)/i, mr: 'कांदा', en: 'Onion' },
  { re: /(टोमॅटो|टमाटर|tomato)/i, mr: 'टोमॅटो', en: 'Tomato' },
  { re: /(कापूस|कपास|cotton)/i, mr: 'कापूस', en: 'Cotton' },
  { re: /(ऊस|उस|sugarcane)/i, mr: 'ऊस', en: 'Sugarcane' },
  { re: /(गहू|गहु|wheat)/i, mr: 'गहू', en: 'Wheat' },
  { re: /(मका|maize|corn)/i, mr: 'मका', en: 'Maize' },
  { re: /(तूर|तुरी|tur|pigeon\s*pea)/i, mr: 'तूर', en: 'Tur' },
  { re: /(हरभरा|चणा|gram|chickpea)/i, mr: 'हरभरा', en: 'Gram' },
  { re: /(ज्वारी|jowar)/i, mr: 'ज्वारी', en: 'Jowar' },
  { re: /(बाजरी|bajra)/i, mr: 'बाजरी', en: 'Bajra' },
  { re: /(भुईमूग|शेंगदाणे|groundnut)/i, mr: 'भुईमूग', en: 'Groundnut' },
  { re: /(द्राक्षे|द्राक्ष|grapes)/i, mr: 'द्राक्षे', en: 'Grapes' },
  { re: /(डाळिंब|pomegranate)/i, mr: 'डाळिंब', en: 'Pomegranate' },
  { re: /(केळी|केळे|banana)/i, mr: 'केळी', en: 'Banana' },
  { re: /(हळद|turmeric)/i, mr: 'हळद', en: 'Turmeric' },
  { re: /(आले|अद्रक|ginger)/i, mr: 'आले', en: 'Ginger' },
  { re: /(तांदूळ|भात|rice|paddy)/i, mr: 'भात', en: 'Rice' },
  { re: /(मिरची|chili|chilli)/i, mr: 'मिरची', en: 'Chili' },
  { re: /(बटाटा|potato)/i, mr: 'बटाटा', en: 'Potato' },
];

function detectCropName(text, dbCrops = [], preferredLang = 'mr') {
  const norm = normalizeDevanagariDigits(text || '').toLowerCase();
  for (const crop of dbCrops) {
    if (crop && (norm.includes(crop.toLowerCase()) || transliterateDevanagari(norm).includes(transliterateDevanagari(crop)))) {
      return crop;
    }
  }
  for (const entry of KNOWN_CROP_ALIASES) {
    if (entry.re.test(norm)) {
      return preferredLang === 'en' ? entry.en : entry.mr;
    }
  }
  return null;
}

function extractUnknownWorkerHint(transcript) {
  const m = String(transcript || '').match(/([^\s,।.!?]+)(?:ला|ची|चा|चे|ना|कडून)\b/u);
  if (m && m[1]) {
    const clean = stripMarathiCaseSuffix(m[1]);
    if (!/^(आज|काल|परवा|रुपया|रुपये|मजुरी|पगार|हजेरी|शेती|खत|ट्रॅक्टर)$/.test(clean)) {
      return clean;
    }
  }
  return null;
}

/**
 * Optional Gemini Structured JSON Extractor (returns null smoothly if unavailable/error)
 */
async function callGeminiVoiceExtractor(transcript, context, refIsoDate) {
  const apiKey = resolveEnvVar('GEMINI_API_KEY');
  if (!apiKey) return null;

  const configured = resolveEnvVar('GEMINI_MODEL');
  const candidateModels = [
    configured || 'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
  ].filter((v, i, a) => v && a.indexOf(v) === i);

  const workerNamesList = context.workers.map((w) => w.name).slice(0, 30);
  const cropsList = context.cropNames.slice(0, 20);

  const prompt = `You are a Marathi agricultural ledger transaction extractor for Maharashtra farmers.
Reference Today Date (IST): ${refIsoDate}
Farmer's registered workers: ${workerNamesList.length ? workerNamesList.join(', ') : 'None'}
Farmer's registered crops: ${cropsList.length ? cropsList.join(', ') : 'General'}

Extract ONLY explicit facts from the farmer's Marathi/English mixed sentence below. NEVER invent or guess missing values.
Sentence: "${String(transcript).replace(/"/g, '\\"')}"

Return strict JSON matching this schema:
{
  "transactionType": "expense" | "sale" | "payment" | "attendance" | "unknown",
  "amount": number | null,
  "cropName": string | null,
  "quantity": number | null,
  "unit": "kg" | "quintal" | "ton" | "crates" | "bags" | null,
  "rate": number | null,
  "workerName": string | null,
  "category": "fertilizers" | "seeds" | "pesticides" | "irrigation" | "fuel" | "machinery" | "labor_misc" | "transport" | "other" | null,
  "description": string | null,
  "attendanceStatus": "present" | "half_day" | "absent" | "overtime" | null,
  "paymentMode": "cash" | "upi" | "bank_transfer" | "cheque" | null,
  "transactionDate": "YYYY-MM-DD" | null,
  "confidence": number
}

Rules:
- For "आज" use "${refIsoDate}", "काल" use previous day, "परवा" use 2 days before. If date not mentioned, use "${refIsoDate}".
- If the farmer names a specific worker receiving wages (e.g. "रामला मजुरी दिली"), classify as transactionType = "payment". If general labor cost with no worker name (e.g. "मजुरीसाठी 1500 रुपये नोंदव"), classify as transactionType = "expense" with category = "labor_misc".
- For Crop Sale ("विकले"): "amount" is ALWAYS the total money received in rupees (e.g., "20 हजार रुपयांना" -> amount: 20000), and "quantity" is ALWAYS the produce weight/count (e.g., "10 क्विंटल" -> quantity: 10). Only compute rate = amount / quantity if both amount and quantity are explicitly stated.
- For worker names, extract ONLY the exact name spoken in the sentence (do NOT invent or complete a surname from the registered workers list if the farmer only said a first name).
- If the sentence is unclear or not one of the 4 farm actions, set transactionType = "unknown".
- Do NOT return markdown formatting, return valid JSON only.`;

  for (const modelName of candidateModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
      const generationConfig = {
        temperature: 0.1,
        responseMimeType: 'application/json',
      };
      if (/^gemini-3/i.test(modelName)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
        signal: AbortSignal.timeout(4500),
      });

      if (!res.ok) {
        if (res.status === 404 || res.status === 429) continue;
        throw new Error(`Gemini HTTP ${res.status}`);
      }

      const data = await res.json();
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleanJson);
      return { parsed, provider: 'Google Gemini', model: modelName };
    } catch (err) {
      console.warn(`[VoiceManager AI] Model ${modelName} fallback:`, err.message);
      if (err.name === 'AbortError' || err.name === 'TimeoutError') break;
    }
  }
  return null;
}

/**
 * Validate, reconcile, and normalize extracted transaction draft on the backend.
 */
async function extractVoiceTransaction({ transcript, farmerId, lang = 'mr', referenceDate = null }) {
  const cleanTranscript = String(transcript || '').trim();
  if (!cleanTranscript) {
    return {
      success: true,
      extracted: {
        transactionType: 'unknown',
        amount: null,
        cropName: null,
        quantity: null,
        rate: null,
        workerName: null,
        workerId: null,
        category: null,
        description: null,
        transactionDate: getTodayIsoIST(referenceDate),
        missingFields: ['transcript'],
        requiresClarification: true,
        confidence: 0,
        clarificationMessageMr: 'कृपया मराठीत व्यवहार बोला किंवा टाइप करा.',
        clarificationMessageEn: 'Please speak or type your farm transaction.',
        workerCandidates: [],
        availableWorkers: [],
      },
      aiMeta: { provider: 'Validation', model: null },
    };
  }

  const refIsoDate = getTodayIsoIST(referenceDate);
  const context = await getFarmerVoiceContext(farmerId);
  const ruleDraft = deterministicParseVoice(cleanTranscript, context, refIsoDate);

  // Try Gemini AI extraction, gracefully falling back to deterministic Marathi parser
  const aiResult = await callGeminiVoiceExtractor(cleanTranscript, context, refIsoDate);
  const aiParsed = aiResult?.parsed || null;

  const allowedTypes = new Set(['expense', 'sale', 'payment', 'attendance', 'unknown']);
  let transactionType = allowedTypes.has(aiParsed?.transactionType)
    ? aiParsed.transactionType
    : ruleDraft.transactionType;

  // Preserve strong deterministic transaction intents (e.g. "मजुरी दिली" -> payment even when farmer has 0 workers)
  if (
    ruleDraft.transactionType !== 'unknown' &&
    (transactionType === 'unknown' ||
      (['payment', 'attendance', 'sale'].includes(ruleDraft.transactionType) && transactionType === 'expense') ||
      (ruleDraft.transactionType === 'expense' && ruleDraft.category === 'labor_misc' && transactionType === 'payment'))
  ) {
    transactionType = ruleDraft.transactionType;
  }

  let amount = Number(aiParsed?.amount) > 0 ? Number(aiParsed.amount) : ruleDraft.amount;
  if (amount !== null) amount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) amount = null;

  let quantity = Number(aiParsed?.quantity) > 0 ? Number(aiParsed.quantity) : ruleDraft.quantity;
  if (!Number.isFinite(quantity) || quantity <= 0) quantity = null;

  let unit = VALID_SALE_UNITS.has(aiParsed?.unit) ? aiParsed.unit : (ruleDraft.unit || 'quintal');
  let rate = Number(aiParsed?.rate) > 0 ? Number(aiParsed.rate) : ruleDraft.rate;

  // Guard Crop Sale against LLM swapping currency amount vs unit-tagged quantity
  if (transactionType === 'sale') {
    if (ruleDraft.amount > 0 && ruleDraft.quantity > 0) {
      amount = ruleDraft.amount;
      quantity = ruleDraft.quantity;
      if (ruleDraft.unit) unit = ruleDraft.unit;
    } else if (
      ruleDraft.quantity > 0 &&
      ruleDraft.amount > 0 === false &&
      amount === ruleDraft.quantity
    ) {
      amount = null;
      quantity = ruleDraft.quantity;
    }
  }

  let cropName = (aiParsed?.cropName && String(aiParsed.cropName).trim()) || ruleDraft.cropName || null;
  let category = VALID_EXPENSE_CATEGORIES.has(aiParsed?.category) ? aiParsed.category : ruleDraft.category;
  let description = (aiParsed?.description && String(aiParsed.description).trim()) || ruleDraft.description || null;

  let attendanceStatus = VALID_ATTENDANCE_STATUSES.has(aiParsed?.attendanceStatus)
    ? aiParsed.attendanceStatus
    : ruleDraft.attendanceStatus;

  const validModes = new Set(['cash', 'upi', 'bank_transfer', 'cheque']);
  const paymentMode = validModes.has(aiParsed?.paymentMode) ? aiParsed.paymentMode : (ruleDraft.paymentMode || 'cash');

  let transactionDate = refIsoDate;
  const aiDate = aiParsed?.transactionDate;
  if (aiDate && /^\d{4}-\d{2}-\d{2}$/.test(aiDate) && !Number.isNaN(new Date(`${aiDate}T00:00:00.000Z`).getTime())) {
    transactionDate = aiDate;
  } else if (ruleDraft.transactionDate) {
    transactionDate = ruleDraft.transactionDate;
  }

  // Strictly resolve Crop Sale calculations (no invalid or zero rate)
  if (transactionType === 'sale') {
    if (amount && quantity && (!rate || Math.abs(quantity * rate - amount) > 1)) {
      const calcRate = Math.round((amount / quantity) * 100) / 100;
      rate = Number.isFinite(calcRate) && calcRate > 0 ? calcRate : null;
    } else if (!amount && quantity && rate) {
      amount = Math.round(quantity * rate * 100) / 100;
    }
  }

  // Strict worker disambiguation & farmer isolation for Payment and Attendance
  let workerId = null;
  let workerName = null;
  let workerRate = null;
  let workerCandidates = [];
  let workerResolutionStatus = null;

  if (transactionType === 'payment' || transactionType === 'attendance') {
    const aiWorkerHint = aiParsed?.workerName ? String(aiParsed.workerName).trim() : null;
    // Check raw spoken transcript FIRST so ambiguous short names (e.g. "सुनील") are never silently guessed by LLM
    const transcriptResolution = resolveWorkerFromList(null, cleanTranscript, context.workers);
    const resolution =
      transcriptResolution.status === 'ambiguous' || transcriptResolution.status === 'matched'
        ? transcriptResolution
        : resolveWorkerFromList(aiWorkerHint, cleanTranscript, context.workers);
    workerResolutionStatus = resolution.status;

    if (resolution.status === 'matched') {
      workerId = resolution.matches[0].workerId;
      workerName = resolution.matches[0].name;
      workerRate = resolution.matches[0].dailyWageRate;
    } else if (resolution.status === 'ambiguous') {
      workerCandidates = resolution.matches.map((m) => ({
        workerId: m.workerId,
        name: m.name,
        dailyWageRate: m.dailyWageRate,
      }));
      workerName = ruleDraft.spokenWorkerHint || aiWorkerHint || null;
    } else {
      workerName = ruleDraft.spokenWorkerHint || aiWorkerHint || null;
    }
  }

  // Missing-field audit & strict clarification gate
  const missingFields = [];
  let clarificationMessageMr = '';
  let clarificationMessageEn = '';

  if (transactionType === 'unknown') {
    missingFields.push('transactionType');
    clarificationMessageMr = 'हे वाक्य स्पष्ट समजले नाही. कृपया खर्च, पीक विक्री, मजुरी किंवा हजेरीबद्दल स्पष्ट बोला किंवा संपादन करा.';
    clarificationMessageEn = 'Could not understand this command clearly. Please speak or type a farm expense, crop sale, worker payment, or attendance entry.';
  } else if (transactionType === 'expense') {
    if (!amount) missingFields.push('amount');
    if (!category) missingFields.push('category');
    if (missingFields.length > 0) {
      clarificationMessageMr = 'कृपया खर्चाची अचूक रक्कम (₹) किंवा प्रकार स्पष्ट करा.';
      clarificationMessageEn = 'Please specify the expense amount (₹) or category clearly.';
    }
  } else if (transactionType === 'sale') {
    if (!cropName) missingFields.push('cropName');
    if (!quantity) missingFields.push('quantity');
    if (!amount && !rate) missingFields.push('amount');
    if (missingFields.length > 0) {
      clarificationMessageMr = 'कृपया पिकाचे नाव, प्रमाण आणि एकूण रक्कम (₹) स्पष्ट करा.';
      clarificationMessageEn = 'Please specify the crop name, quantity, and total sale amount (₹).';
    }
  } else if (transactionType === 'payment') {
    if (!workerId) missingFields.push('workerId');
    if (!amount) missingFields.push('amount');
    if (workerResolutionStatus === 'ambiguous') {
      clarificationMessageMr = `"${workerName || ''}" नावाचे एकापेक्षा जास्त कामगार सापडले. कृपया खालील यादीतून योग्य कामगार निवडा.`;
      clarificationMessageEn = `Multiple workers match "${workerName || ''}". Please select the exact worker below.`;
    } else if (!workerId) {
      clarificationMessageMr = workerName
        ? `"${workerName}" हा कामगार तुमच्या शेताच्या यादीत सापडला नाही. कृपया यादीतून कामगार निवडा.`
        : 'कृपया कोणत्या कामगाराला मजुरी दिली ते स्पष्ट करा.';
      clarificationMessageEn = workerName
        ? `Worker "${workerName}" was not found on your farm. Please select a connected worker below.`
        : 'Please specify which worker received the payment.';
    } else if (!amount) {
      clarificationMessageMr = 'कृपया दिलेली मजुरी रक्कम (₹) सांगा.';
      clarificationMessageEn = 'Please specify the wage payment amount (₹).';
    }
  } else if (transactionType === 'attendance') {
    if (!workerId) missingFields.push('workerId');
    if (!attendanceStatus) missingFields.push('attendanceStatus');
    if (workerResolutionStatus === 'ambiguous') {
      clarificationMessageMr = `"${workerName || ''}" नावाचे एकापेक्षा जास्त कामगार सापडले. कृपया अचूक कामगार निवडा.`;
      clarificationMessageEn = `Multiple workers match "${workerName || ''}". Please select the exact worker below.`;
    } else if (!workerId) {
      clarificationMessageMr = workerName
        ? `"${workerName}" हा कामगार तुमच्या शेताच्या यादीत सापडला नाही. कृपया यादीतून कामगार निवडा.`
        : 'कृपया कोणत्या कामगाराची हजेरी नोंदवायची ते सांगा.';
      clarificationMessageEn = workerName
        ? `Worker "${workerName}" was not found on your farm. Please select a connected worker below.`
        : 'Please specify the worker name for attendance.';
    }
  }

  let existingAttendance = null;
  if (transactionType === 'attendance' && workerId && transactionDate && /^\d{4}-\d{2}-\d{2}$/.test(transactionDate)) {
    try {
      const existingAtt = await Attendance.findOne({
        farmer: farmerId,
        worker: workerId,
        date: {
          $gte: new Date(`${transactionDate}T00:00:00.000+05:30`),
          $lte: new Date(`${transactionDate}T23:59:59.999+05:30`),
        },
      }).lean();
      if (existingAtt) {
        existingAttendance = {
          id: existingAtt._id.toString(),
          status: existingAtt.status,
          dailyWage: existingAtt.dailyWage,
          hoursWorked: existingAtt.hoursWorked,
          date: transactionDate,
        };
      }
    } catch (e) {}
  }

  const requiresClarification = missingFields.length > 0;
  let confidence = Number(aiParsed?.confidence);
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence > 1) {
    confidence = transactionType === 'unknown' ? 0.15 : requiresClarification ? 0.6 : 0.92;
  }

  return {
    success: true,
    extracted: {
      transactionType,
      amount: transactionType === 'attendance' ? null : amount,
      cropName: transactionType === 'sale' || transactionType === 'expense' ? cropName : null,
      quantity: transactionType === 'sale' ? quantity : null,
      unit: transactionType === 'sale' ? unit : null,
      rate: transactionType === 'sale' ? rate : null,
      workerName: transactionType === 'payment' || transactionType === 'attendance' ? workerName : null,
      workerId: transactionType === 'payment' || transactionType === 'attendance' ? workerId : null,
      workerRate: transactionType === 'attendance' ? workerRate : null,
      category: transactionType === 'expense' ? category : null,
      description: transactionType === 'expense' ? description : null,
      attendanceStatus: transactionType === 'attendance' ? attendanceStatus : null,
      paymentMode: transactionType === 'payment' ? paymentMode : null,
      transactionDate,
      missingFields,
      requiresClarification,
      confidence,
      clarificationMessageMr,
      clarificationMessageEn,
      existingAttendance,
      workerCandidates,
      availableWorkers: context.workers.map((w) => ({
        workerId: w.workerId,
        name: w.name,
        dailyWageRate: w.dailyWageRate,
      })),
    },
    aiMeta: {
      provider: aiResult ? aiResult.provider : 'Marathi Rule Engine',
      model: aiResult ? aiResult.model : 'deterministic-mr',
    },
  };
}

function detectLanguageFromText(text, fallbackLang = 'mr') {
  const s = String(text || '').trim();
  if (!s) return fallbackLang === 'en' ? 'en' : 'mr';
  if (/[\u0900-\u097F]/.test(s)) return 'mr';
  if (/[a-zA-Z]/.test(s)) {
    // Check Romanized Marathi words
    if (/\b(aaj|kal|parwa|kit[iī]|kharch|majuri|hajeri|vikri|sheta|pik|khat|biyane|shetkari|taleband|paus|havaman|favarni|sanga)\b/i.test(s)) {
      return 'mr';
    }
    return 'en';
  }
  return fallbackLang === 'en' ? 'en' : 'mr';
}

/**
 * Determine whether the user's sentence is a write action request (expense, sale, payment, attendance)
 * rather than a question, report request, or advisory query.
 */
function isActionCommand(transcript) {
  const raw = String(transcript || '').trim();
  if (!raw) return false;
  const norm = normalizeDevanagariDigits(raw).toLowerCase();

  // Explicit question / report / advice markers -> always treat as Query/Summary, NEVER write draft
  if (
    /[?？]/.test(raw) ||
    /(किती|कोण|कोणाचे|कोणत्या|केव्हा|कधी|कुठे|कसे|कसा|कशी|का\b|सांगा|सांग\b|दाखवा|यादी|तपशील|अहवाल|रिपोर्ट|report|summary|history|how\s+much|how\s+many|what\s+is|show\s+me|tell\s+me|compare|when\s|who\s|which\s|remaining|pending|due|balance|weather|forecast|पाऊस|हवामान|तापमान|फवारणी|रोग|लक्षणे|पीक\s*डॉक्टर|crop\s*doctor)/i.test(
      norm
    )
  ) {
    return false;
  }

  const nums = parseNumericOccurrences(raw);
  const hasAnyNumber = nums.length > 0;

  // Attendance write command: "रमेशची हजेरी लावा", "mark Ramesh present", "सुनील आज गैरहजर आहे", "काल प्रणव गैरहजर होता त्याची नोंद करा"
  if (
    /(हजेरी\s*(लावा|लाव|नोंदवा|नोंद|करा)|mark\s+.*\s*(present|absent|half\s*day|overtime)|(?:गैरहजर|अर्धा\s*दिवस|ओव्हरटाईम|हजर)\s*(?:लावा|आहे|होता|होती|होते|नोंदवा)|(?:गैरहजर|अर्धा\s*दिवस|ओव्हरटाईम).*(?:नोंद\s*करा|नोंदवा|लावा))/i.test(
      norm
    )
  ) {
    return true;
  }

  // Worker wage payment write command: "रामला आज 500 रुपये मजुरी दिली", "paid Ram 500"
  if (
    hasAnyNumber &&
    /(मजुरी\s*(दिली|दिला|दिले|देयक\s*करा|जमा\s*करा|नोंदवा)|पगार\s*(दिला|दिली|दिले|नोंदवा)|पैसे\s*(दिले|दिली)|उचल\s*(दिली|दिला)|paid\s+.*(wage|salary|rs|rupee|₹)|record\s+payment|pay\s+\w+)/i.test(
      norm
    )
  ) {
    return true;
  }

  // Crop sale write command: "आज 20 क्विंटल सोयाबीन विकले", "sold 10 quintal soybean for 20000"
  if (/(विकले|विकली|विकला|sold\s+\d+|record\s+sale|add\s+sale)/i.test(norm) && (hasAnyNumber || /(क्विंटल|किलो|टन|क्रेट|गोणी|quintal|kg|ton)/i.test(norm))) {
    return true;
  }

  // Expense write command: "आज खतावर 5 हजार रुपये खर्च झाले", "आज 5 हजार रुपयांचे खत घेतले", "spent 5000 on fertilizer"
  if (
    hasAnyNumber &&
    /(खर्च\s*(झाले|झाला|झाली|करा|नोंदवा|नोंदव)|मजुरीसाठी.*(?:नोंदवा|नोंदव|करा)|(?:रुपये|₹|rs\.?).*?(?:नोंदवा|नोंदव)|घेतले|घेतली|घेतला|आणले|आणली|भरले|भरली|खरेदी\s*(केले|केली|केला)|bought|purchased|spent\s+|add\s+expense|record\s+expense)/i.test(
      norm
    )
  ) {
    return true;
  }

  // Incomplete write declarations without amounts (triggers safe clarification instead of auto-saving or summarizing)
  if (
    /^(?:आज|काल)?\s*(?:[\w\u0900-\u097F]+\s+){0,3}(?:खर्च\s*(?:झाला|झाली|झाले)|विकले|विकली|विकला|मजुरी\s*(?:दिली|दिला))\s*\.?$/i.test(
      norm
    )
  ) {
    return true;
  }

  return false;
}


function isUpdateCommand(transcript) {
  const norm = normalizeDevanagariDigits(String(transcript || '')).toLowerCase();
  return /(अपडेट\s*कर|बदलून|बदल\s*कर|दुरुस्त\s*कर|सुधार\s*कर|update\s+|change\s+|modify\s+|edit\s+|(?:अर्धा\s*दिवस|गैरहजर|ओव्हरटाईम|हजर)\s*कर|रक्कम\s*\d+\s*कर|दर\s*\d+\s*कर|प्रमाण\s*\d+\s*कर)/i.test(norm);
}

function extractUpdateCommandSpec(transcript, workers = [], crops = []) {
  const raw = String(transcript || '').trim();
  const norm = normalizeDevanagariDigits(raw).toLowerCase();
  const nums = parseNumericOccurrences(raw);

  if (/(हजेरी|attendance|present|absent|half\s*day|overtime|अर्धा\s*दिवस|गैरहजर)/i.test(norm)) {
    let nextStatus = null;
    if (/(अर्धा\s*दिवस|half\s*day)/i.test(norm)) nextStatus = 'half_day';
    else if (/(ओव्हरटाईम|overtime)/i.test(norm)) nextStatus = 'overtime';
    else if (/(गैरहजर|absent)/i.test(norm)) nextStatus = 'absent';
    else if (/(हजर|present)/i.test(norm)) nextStatus = 'present';

    const resolved = resolveWorkerFromList(null, raw, workers);
    return {
      entityType: 'attendance',
      workerId: resolved.status === 'matched' ? (resolved.matches[0].workerId || resolved.matches[0]._id?.toString() || null) : null,
      workerName: resolved.status === 'matched' ? resolved.matches[0].name : null,
      updates: { status: nextStatus },
      date: extractRelativeDate(raw),
      missing: !nextStatus ? ['status'] : (resolved.status !== 'matched' ? ['worker'] : []),
    };
  }

  if (/(विक्री|sale|दर|rate|price|quantity|प्रमाण)/i.test(norm)) {
    const cropName = detectCropName(norm, crops);
    const val = nums.length > 0 ? nums[nums.length - 1].value : null;
    const isRate = /(दर|भाव|rate|price)/i.test(norm);
    const isQty = /(प्रमाण|क्विंटल|किलो|qty|quantity)/i.test(norm);
    const updates = {};
    if (val > 0) {
      if (isRate) updates.unitPrice = val;
      else if (isQty) updates.quantity = val;
      else updates.amount = val;
    }
    return {
      entityType: 'sale',
      cropName,
      updates,
      missing: val > 0 ? [] : ['amount'],
    };
  }

  // Expense update
  let category = null;
  if (/(खत|युरिया|डीएपी|fertilizer)/i.test(norm)) category = 'fertilizers';
  else if (/(बियाणे|seed)/i.test(norm)) category = 'seeds';
  else if (/(औषध|कीटकनाशक|pesticide)/i.test(norm)) category = 'pesticides';
  else if (/(डिझेल|इंधन|fuel)/i.test(norm)) category = 'fuel';
  else if (/(मजुरी|labor)/i.test(norm)) category = 'labor_misc';

  const cropName = detectCropName(norm, crops);
  const val = nums.length > 0 ? nums[nums.length - 1].value : null;
  return {
    entityType: 'expense',
    category,
    cropName,
    updates: val > 0 ? { amount: val } : {},
    missing: val > 0 ? [] : ['amount'],
  };
}

function isWeatherSettingsCommand(transcript) {
  const norm = normalizeDevanagariDigits(String(transcript || '')).toLowerCase();
  const hasWeatherAlertTopic = /(पावसाचा\s*अलर्ट|वाऱ्याचा\s*अलर्ट|तापमान\s*अलर्ट|हवामान\s*अलर्ट|अलर्ट\s*सेटिंग|rain\s*alert|wind\s*alert|weather\s*alert|alert\s*setting|notification|sms\s*alert|email\s*alert)/i.test(norm);
  const hasAction = /(सेट\s*कर|बदल|बंद\s*कर|सुरू\s*कर|चालू\s*कर|ठेव|अपडेट|sensitive|normal|set|enable|disable|turn\s*off|turn\s*on|update)/i.test(norm);
  return hasWeatherAlertTopic && hasAction;
}

function extractWeatherSettingsUpdate(transcript) {
  const norm = normalizeDevanagariDigits(String(transcript || '')).toLowerCase();
  const nums = parseNumericOccurrences(norm);
  const updates = {};

  if (/sensitive|संवेदनशील/i.test(norm)) updates.farmPreset = 'sensitive';
  else if (/normal|सामान्य/i.test(norm)) updates.farmPreset = 'normal';

  const turnOff = /(बंद\s*कर|disable|turn\s*off|mute)/i.test(norm);
  const turnOn = /(सुरू\s*कर|चालू\s*कर|enable|turn\s*on)/i.test(norm);

  if (/(पाऊस|पावसाचा|rain)/i.test(norm)) {
    if (turnOff) updates.rainAlert = false;
    if (turnOn) updates.rainAlert = true;
    if (nums.length > 0) updates.rainProbThreshold = Math.max(10, Math.min(100, nums[0].value));
  }
  if (/(वारा|वाऱ्याचा|wind)/i.test(norm)) {
    if (turnOff) updates.windAlert = false;
    if (turnOn) updates.windAlert = true;
    if (nums.length > 0 && !updates.rainProbThreshold) updates.windThresholdKmh = Math.max(10, Math.min(120, nums[0].value));
  }
  if (/sms/i.test(norm)) updates.smsNotifications = turnOff ? false : true;
  if (/email|ईमेल/i.test(norm)) updates.emailNotifications = turnOff ? false : true;
  if (/browser|push/i.test(norm)) updates.browserNotifications = turnOff ? false : true;

  return updates;
}

module.exports = {
  extractVoiceTransaction,
  isActionCommand,
  detectLanguageFromText,
  normalizeDevanagariDigits,
  transliterateDevanagari,
  isUpdateCommand,
  extractUpdateCommandSpec,
  isWeatherSettingsCommand,
  extractWeatherSettingsUpdate,
};
