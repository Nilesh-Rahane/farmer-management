const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Tesseract = require('tesseract.js');

const DEFAULT_TESSERACT_CACHE_DIR = path.join(os.tmpdir(), 'farm-ledger-tesseract');

/**
 * Resolve a filesystem path to its real canonical target by resolving the nearest existing
 * ancestor via fs.realpathSync (resolving symlinks and Windows junctions before creating dirs).
 */
function resolveRealPathWithAncestors(targetPath) {
  let current = path.resolve(targetPath);
  const trailing = [];

  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error('No existing filesystem ancestor found');
    }
    trailing.unshift(path.basename(current));
    current = parent;
  }

  const realBase = typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native(current)
    : fs.realpathSync(current);

  return trailing.length > 0 ? path.join(realBase, ...trailing) : realBase;
}

/**
 * Returns true if candidatePath equals basePath or is contained anywhere inside basePath.
 */
function isPathInsideOrEqual(candidatePath, basePath) {
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = path.relative(norm(basePath), norm(candidatePath));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Prepare a writable Tesseract cache directory (using os.tmpdir(), i.e. /tmp on Linux/Vercel)
 * strictly verified to resolve outside the repository root and current working directory.
 * Returns null if validation or directory creation fails (never falls back to '.' or repo root).
 */
function prepareTesseractCacheDir(langs) {
  const configuredPath = (process.env.TESSERACT_CACHE_PATH || '').trim();
  const rawDir = configuredPath || DEFAULT_TESSERACT_CACHE_DIR;

  try {
    if (rawDir === '.') {
      console.warn('[Local OCR] Refusing relative "." as Tesseract cache path.');
      return null;
    }

    const appRootReal = resolveRealPathWithAncestors(path.resolve(__dirname, '..'));
    const cwdReal = resolveRealPathWithAncestors(process.cwd());
    const candidateReal = resolveRealPathWithAncestors(rawDir);

    if (isPathInsideOrEqual(candidateReal, appRootReal) || isPathInsideOrEqual(candidateReal, cwdReal)) {
      console.warn('[Local OCR] Refusing Tesseract cache path inside repository or working directory.');
      return null;
    }

    fs.mkdirSync(candidateReal, { recursive: true });
    fs.accessSync(candidateReal, fs.constants.R_OK | fs.constants.W_OK);

    // Re-verify post-creation canonical path to close any symlink race
    const verifiedReal = typeof fs.realpathSync.native === 'function'
      ? fs.realpathSync.native(candidateReal)
      : fs.realpathSync(candidateReal);

    if (isPathInsideOrEqual(verifiedReal, appRootReal) || isPathInsideOrEqual(verifiedReal, cwdReal)) {
      console.warn('[Local OCR] Refusing post-creation Tesseract cache path inside repository.');
      return null;
    }

    for (const lang of String(langs || '').split('+').filter(Boolean)) {
      const targetFile = path.join(verifiedReal, `${lang}.traineddata`);
      if (!fs.existsSync(targetFile)) {
        const bundledFile = path.join(appRootReal, `${lang}.traineddata`);
        if (fs.existsSync(bundledFile)) {
          try {
            fs.copyFileSync(bundledFile, targetFile);
          } catch (copyErr) {
            console.warn(`[Local OCR] Unable to copy bundled ${lang}.traineddata:`, copyErr?.message || copyErr);
          }
        }
      }
    }
    return verifiedReal;
  } catch (err) {
    console.warn('[Local OCR] Safe Tesseract cache directory unavailable:', err?.message || err);
    return null;
  }
}

/**
 * Calculate SHA-256 hash of file buffer or file path
 * @param {Buffer|string} bufferOrPath
 * @returns {string} Hex SHA-256 hash
 */
function calculateFileHash(bufferOrPath) {
  if (!bufferOrPath) return '';
  if (Buffer.isBuffer(bufferOrPath)) {
    return crypto.createHash('sha256').update(bufferOrPath).digest('hex');
  }
  if (typeof bufferOrPath === 'string') {
    try {
      if (fs.existsSync(bufferOrPath)) {
        const buf = fs.readFileSync(bufferOrPath);
        return crypto.createHash('sha256').update(buf).digest('hex');
      }
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Mapping of Devanagari numerals (० १ २ ३ ४ ५ ६ ७ ८ ९) to Arabic digits (0-9)
 */
const DEVANAGARI_DIGITS_MAP = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

/**
 * Convert Devanagari digits to standard digits
 * @param {string} text
 * @returns {string}
 */
function normalizeDevanagariDigits(text) {
  if (!text || typeof text !== 'string') return text || '';
  return text.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS_MAP[ch] || ch);
}

/**
 * Detect language of receipt text: Marathi ('mr'), English ('en'), or Mixed ('mixed')
 * @param {string} text
 * @returns {'mr'|'en'|'mixed'}
 */
function detectReceiptLanguage(text) {
  if (!text || typeof text !== 'string') return 'en';

  const devanagariCount = (text.match(/[\u0900-\u097F]/g) || []).length;
  const latinCount = (text.match(/[A-Za-z]/g) || []).length;

  if (devanagariCount === 0 && latinCount === 0) return 'en';

  // Mixed Marathi-English if both scripts are substantially present
  if (devanagariCount >= 6 && latinCount >= 6) {
    return 'mixed';
  }

  const total = devanagariCount + latinCount;
  const devRatio = devanagariCount / total;

  if (devRatio >= 0.6 || (devanagariCount >= 8 && latinCount < 6)) {
    return 'mr';
  }
  if (devRatio <= 0.2 || (latinCount >= 8 && devanagariCount < 6)) {
    return 'en';
  }

  return 'mixed';
}

/**
 * Universal Intelligent Receipt OCR Extractor
 * Designed to extract crop sale details from ANY agricultural market, APMC Mandi,
 * private trader, mill, weighbridge slip, or commission agent invoice in English,
 * Hindi, Marathi, or mixed regional languages.
 * 
 * Rules:
 * - Reads full receipt text and visual layout using AI / OCR.
 * - Identifies Buyer Name, Crop, Quantity, Rate, Amount, Date, and Receipt Number.
 * - Auto-detects language (English, Marathi, or Mixed).
 * - Identifies file SHA-256 hash for exact duplicate detection.
 * - NEVER guesses missing or unclear values; marks them for farmer manual entry.
 * - Validates Quantity × Rate against Amount and provides structured warning flags.
 * - Normalizes extracted values into the existing database schema.
 */

// Multilingual Crop Dictionary (Mapping regional / localized names to standard English)
const CROP_NAME_MAP = {
  // Cereals & Grains
  'wheat': 'Wheat',
  'gehun': 'Wheat',
  'gehu': 'Wheat',
  'गेहूं': 'Wheat',
  'गेहूँ': 'Wheat',
  'गहू': 'Wheat',
  'paddy': 'Paddy',
  'dhaan': 'Paddy',
  'धान': 'Paddy',
  'भात': 'Paddy',
  'rice': 'Rice',
  'chawal': 'Rice',
  'तांदूळ': 'Rice',
  'चावल': 'Rice',
  'basmati': 'Basmati Rice',
  'basmati rice': 'Basmati Rice',
  'बासमती': 'Basmati Rice',
  'maize': 'Maize',
  'makka': 'Maize',
  'मक्का': 'Maize',
  'मका': 'Maize',
  'corn': 'Maize',
  'bajra': 'Bajra',
  'pearl millet': 'Bajra',
  'बाजरी': 'Bajra',
  'बाजरा': 'Bajra',
  'jowar': 'Jowar',
  'sorghum': 'Jowar',
  'ज्वारी': 'Jowar',
  'ज्वार': 'Jowar',

  // Pulses
  'gram': 'Gram',
  'chana': 'Gram',
  'चना': 'Gram',
  'हरभरा': 'Gram',
  'chickpea': 'Gram',
  'tur': 'Tur / Arhar',
  'arhar': 'Tur / Arhar',
  'तूर': 'Tur / Arhar',
  'अरहर': 'Tur / Arhar',
  'moong': 'Moong',
  'मूंग': 'Moong',
  'मूग': 'Moong',
  'urad': 'Urad',
  'उडद': 'Urad',
  'उड़द': 'Urad',

  // Oilseeds & Commercial
  'soybean': 'Soybean',
  'soya': 'Soybean',
  'सोयाबीन': 'Soybean',
  'cotton': 'Cotton',
  'kapas': 'Cotton',
  'कापूस': 'Cotton',
  'कपास': 'Cotton',
  'mustard': 'Mustard',
  'sarson': 'Mustard',
  'सरसों': 'Mustard',
  'मोहरी': 'Mustard',
  'rai': 'Mustard',
  'groundnut': 'Groundnut',
  'peanut': 'Groundnut',
  'moongfali': 'Groundnut',
  'मूंगफली': 'Groundnut',
  'भुईमूग': 'Groundnut',
  'शेंगदाणा': 'Groundnut',
  'sugarcane': 'Sugarcane',
  'ganna': 'Sugarcane',
  'गन्ना': 'Sugarcane',
  'ऊस': 'Sugarcane',

  // Vegetables
  'onion': 'Onion',
  'pyaz': 'Onion',
  'kanda': 'Onion',
  'कांदा': 'Onion',
  'प्याज': 'Onion',
  'tomato': 'Tomato',
  'tamatar': 'Tomato',
  'टोमॅटो': 'Tomato',
  'टमाटर': 'Tomato',
  'potato': 'Potato',
  'aloo': 'Potato',
  'batata': 'Potato',
  'बटाटा': 'Potato',
  'आलू': 'Potato',
  'garlic': 'Garlic',
  'lahsun': 'Garlic',
  'लसूण': 'Garlic',
  'लहसुन': 'Garlic',
  'ginger': 'Ginger',
  'adrak': 'Ginger',
  'आले': 'Ginger',
  'अदरक': 'Ginger',
  'chilli': 'Chilli',
  'mirchi': 'Chilli',
  'मिरची': 'Chilli',
  'मिर्च': 'Chilli',

  // Fruits
  'pomegranate': 'Pomegranate',
  'anar': 'Pomegranate',
  'डाळिंब': 'Pomegranate',
  'अनार': 'Pomegranate',
  'mango': 'Mango',
  'aam': 'Mango',
  'आंबा': 'Mango',
  'आम': 'Mango',
  'grapes': 'Grapes',
  'angur': 'Grapes',
  'द्राक्षे': 'Grapes',
  'अंगूर': 'Grapes',
  'banana': 'Banana',
  'kela': 'Banana',
  'केळी': 'Banana',
  'केला': 'Banana',
  'sweet lime': 'Sweet Lime',
  'mosambi': 'Sweet Lime',
  'मोसंबी': 'Sweet Lime',

  // Other Regional Crops
  'turmeric': 'Turmeric',
  'haldi': 'Turmeric',
  'हळद': 'Turmeric',
  'हल्दी': 'Turmeric',
  'sunflower': 'Sunflower',
  'surajmukhi': 'Sunflower',
  'सूर्यफूल': 'Sunflower',
  'brinjal': 'Brinjal',
  'baingan': 'Brinjal',
  'vangi': 'Brinjal',
  'वांगी': 'Brinjal',
  'वांगे': 'Brinjal',
  'बैंगन': 'Brinjal',
  'coriander': 'Coriander',
  'dhaniya': 'Coriander',
  'kothimbir': 'Coriander',
  'कोथिंबीर': 'Coriander',
  'धनिया': 'Coriander',
  'fenugreek': 'Fenugreek',
  'methi': 'Fenugreek',
  'मेथी': 'Fenugreek',
  'cucumber': 'Cucumber',
  'kakdi': 'Cucumber',
  'काकडी': 'Cucumber',
  'खीरा': 'Cucumber',
};

/**
 * Normalizes extracted raw fields and runs strict validation against Quantity × Rate = Amount.
 * Never guesses missing or unclear fields; marks them in `validation.needsManualEntry`.
 */
function normalizeAndValidateSaleData(raw, extractionEngine = 'gemini-vision') {
  const missingFields = [];
  const needsManualEntry = {
    cropName: false,
    variety: false,
    quantity: false,
    unitPrice: false,
    totalRevenue: false,
    buyerName: false,
    saleDate: false,
  };

  // 1. Crop Name Normalization
  let cropName = '';
  let variety = (raw.variety || '').trim();

  if (raw.cropName && typeof raw.cropName === 'string') {
    const rawClean = raw.cropName.trim();
    const lower = rawClean.toLowerCase();

    // Check against dictionary
    if (CROP_NAME_MAP[lower]) {
      cropName = CROP_NAME_MAP[lower];
    } else {
      // Check partial match in dictionary
      for (const [key, stdName] of Object.entries(CROP_NAME_MAP)) {
        if (lower.includes(key)) {
          cropName = stdName;
          break;
        }
      }
      if (!cropName) {
        // If not a placeholder like 'Agricultural Produce', keep the extracted crop name
        if (!/^(unknown|produce|agricultural produce|produce sale|n\/a|none|null|-)$/i.test(rawClean)) {
          cropName = rawClean;
        }
      }
    }
  }

  if (!cropName) {
    missingFields.push('Crop Name');
    needsManualEntry.cropName = true;
  }

  // 2. Quantity (Must be a positive number; never guess or default to 1)
  let quantity = null;
  if (raw.quantity !== null && raw.quantity !== undefined && raw.quantity !== '') {
    const q = parseFloat(String(raw.quantity).replace(/,/g, ''));
    if (!isNaN(q) && q > 0) {
      quantity = Math.round(q * 100) / 100;
    }
  }
  if (quantity === null) {
    missingFields.push('Quantity');
    needsManualEntry.quantity = true;
  }

  // 3. Unit Normalization
  let unit = 'quintal';
  if (raw.unit && typeof raw.unit === 'string') {
    const u = raw.unit.toLowerCase().trim();
    if (u.includes('kg') || u.includes('किलो') || u.includes('kilo')) unit = 'kg';
    else if (u.includes('ton') || u.includes('टन') || u.includes('tonne')) unit = 'ton';
    else if (u.includes('crate') || u.includes('क्रेट')) unit = 'crates';
    else if (u.includes('bag') || u.includes('बोरी') || u.includes('कट्टे') || u.includes('कट्टा') || u.includes('पोते')) unit = 'bags';
    else unit = 'quintal'; // standard APMC Mandi bulk unit
  }

  // 4. Rate / Unit Price (Must be positive; never guess)
  let unitPrice = null;
  if (raw.unitPrice !== null && raw.unitPrice !== undefined && raw.unitPrice !== '') {
    const p = parseFloat(String(raw.unitPrice).replace(/,/g, ''));
    if (!isNaN(p) && p > 0) {
      unitPrice = Math.round(p * 100) / 100;
    }
  }
  if (unitPrice === null) {
    missingFields.push('Rate / Unit Price');
    needsManualEntry.unitPrice = true;
  }

  // 5. Total Amount / Revenue (Must be positive; never guess)
  let totalRevenue = null;
  if (raw.totalRevenue !== null && raw.totalRevenue !== undefined && raw.totalRevenue !== '') {
    const t = parseFloat(String(raw.totalRevenue).replace(/,/g, ''));
    if (!isNaN(t) && t > 0) {
      totalRevenue = Math.round(t * 100) / 100;
    }
  }
  if (totalRevenue === null) {
    missingFields.push('Total Amount');
    needsManualEntry.totalRevenue = true;
  }

  // 6. Buyer Name Normalization (Never guess default 'Local Mandi')
  let buyerName = '';
  if (raw.buyerName && typeof raw.buyerName === 'string') {
    const b = raw.buyerName.trim();
    if (!/^(unknown|local apmc mandi|n\/a|none|null|-|buyer name)$/i.test(b)) {
      buyerName = b;
    }
  }
  if (!buyerName) {
    missingFields.push('Buyer / Mandi Name');
    needsManualEntry.buyerName = true;
  }

  // 7. Sale Date Normalization
  let saleDate = '';
  if (raw.saleDate) {
    const parsed = new Date(raw.saleDate);
    if (!isNaN(parsed.getTime())) {
      saleDate = parsed.toISOString().split('T')[0];
    }
  }
  if (!saleDate) {
    missingFields.push('Sale Date');
    needsManualEntry.saleDate = true;
  }

  // 8. Payment Status & Amount Received
  let paymentStatus = 'received';
  if (raw.paymentStatus && ['received', 'pending', 'partial'].includes(raw.paymentStatus.toLowerCase())) {
    paymentStatus = raw.paymentStatus.toLowerCase();
  }

  let amountReceived = 0;
  if (raw.amountReceived !== null && raw.amountReceived !== undefined && raw.amountReceived !== '') {
    const ar = parseFloat(String(raw.amountReceived).replace(/,/g, ''));
    if (!isNaN(ar) && ar >= 0) {
      amountReceived = Math.round(ar * 100) / 100;
    }
  } else if (totalRevenue !== null) {
    amountReceived = paymentStatus === 'pending' ? 0 : totalRevenue;
  }

  // 9. VALIDATION: Quantity × Rate vs Total Amount Check
  let isValidCalculation = true;
  let hasCalculationMismatch = false;
  let expectedTotal = null;
  let calculationDifference = 0;
  let warningMessage = null;

  if (quantity !== null && unitPrice !== null) {
    expectedTotal = Math.round(quantity * unitPrice * 100) / 100;

    if (totalRevenue !== null) {
      calculationDifference = Math.abs(expectedTotal - totalRevenue);
      const percentageDiff = totalRevenue > 0 ? (calculationDifference / totalRevenue) * 100 : 0;

      // Flag mismatch if difference is more than ₹2 and > 0.8% of total (allow small paise rounding)
      if (calculationDifference > 2.0 && percentageDiff > 0.8) {
        hasCalculationMismatch = true;
        isValidCalculation = false;
        warningMessage = `Calculation Warning: Quantity (${quantity} ${unit}) × Rate (₹${unitPrice}) = ₹${expectedTotal.toLocaleString('en-IN')}, but receipt Total Amount is ₹${totalRevenue.toLocaleString('en-IN')} (Difference: ₹${calculationDifference.toLocaleString('en-IN')}). This may be due to mandi cess, commission, weighing charges, or deductions. Please verify and adjust before saving.`;
      }
    }
  }

  // 10. Receipt Number & Language Detection
  let receiptNumber = '';
  if (raw.receiptNumber !== undefined && raw.receiptNumber !== null) {
    receiptNumber = String(raw.receiptNumber).trim();
  }

  let detectedLanguage = raw.detectedLanguage;
  if (!detectedLanguage || !['mr', 'en', 'mixed'].includes(detectedLanguage)) {
    const rawCorpus = `${raw._rawText || ''} ${buyerName} ${cropName} ${variety} ${raw.notes || ''}`;
    detectedLanguage = detectReceiptLanguage(rawCorpus);
  }

  return {
    cropName,
    variety,
    quantity,
    unit,
    unitPrice,
    totalRevenue,
    amountReceived,
    buyerName,
    buyerContact: raw.buyerContact || '',
    saleDate,
    paymentStatus,
    receiptNumber,
    detectedLanguage,
    receiptHash: raw.receiptHash || '',
    notes: raw.notes || '',
    validation: {
      isValidCalculation,
      hasCalculationMismatch,
      expectedTotal,
      actualTotal: totalRevenue,
      difference: Math.round(calculationDifference * 100) / 100,
      warningMessage,
      missingFields,
      hasMissingFields: missingFields.length > 0,
      needsManualEntry,
    },
    extractionEngine,
  };
}

/**
 * Main Extract Entrypoint
 * @param {string|Buffer} filePath Absolute path or Buffer of uploaded receipt
 * @param {string} mimeType File MIME type
 * @param {string} originalName Original filename
 * @returns {Promise<Object>} Normalized extracted data with validation
 */
async function extractReceiptData(filePath, mimeType, originalName = '') {
  const apiKey = process.env.GEMINI_API_KEY;
  const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const fileHash = calculateFileHash(filePath);

  // 1. Primary: AI-based field extraction using Google Gemini Vision (Multimodal)
  if (apiKey && apiKey.length > 5) {
    const candidateModels = [modelName, 'gemini-3.8-flash', 'gemini-3.1-flash-lite'].filter(Boolean);
    const uniqueModels = [...new Set(candidateModels)];

    for (const m of uniqueModels) {
      try {
        console.log(`[Receipt OCR] Attempting AI multimodal extraction via Google Gemini (${m})...`);
        const rawExtracted = await extractWithGemini(filePath, mimeType, apiKey, m);
        if (rawExtracted) {
          rawExtracted.receiptHash = fileHash;
          const normalized = normalizeAndValidateSaleData(rawExtracted, 'gemini-vision');
          console.log('[Receipt OCR] Gemini AI extraction & normalization successful:', {
            cropName: normalized.cropName,
            buyerName: normalized.buyerName,
            receiptNumber: normalized.receiptNumber,
            detectedLanguage: normalized.detectedLanguage,
            quantity: normalized.quantity,
            unitPrice: normalized.unitPrice,
            totalRevenue: normalized.totalRevenue,
            hasMismatch: normalized.validation.hasCalculationMismatch,
          });
          return {
            ...normalized,
            fileHash,
            success: true,
          };
        }
      } catch (geminiError) {
        console.warn(`[Receipt OCR] Gemini (${m}) failed, trying fallback:`, geminiError.message);
      }
    }
  }

  // 2. Universal Local OCR & Heuristic Engine (Fallback for offline/dev)
  try {
    console.log('[Receipt OCR] Running universal local OCR & text extraction engine...');
    const rawLocal = await extractWithLocalOcr(filePath, mimeType, originalName);
    rawLocal.receiptHash = fileHash;
    const normalized = normalizeAndValidateSaleData(rawLocal, 'tesseract-local');
    return {
      ...normalized,
      fileHash,
      success: true,
    };
  } catch (ocrError) {
    console.warn('[Receipt OCR] Local OCR engine encountered an error:', ocrError.message);
    // Never guess values! Return unpopulated fields flagged for manual entry
    return normalizeAndValidateSaleData({
      cropName: '',
      variety: '',
      quantity: null,
      unit: 'quintal',
      unitPrice: null,
      totalRevenue: null,
      amountReceived: null,
      buyerName: '',
      saleDate: '',
      receiptNumber: '',
      detectedLanguage: 'en',
      receiptHash: fileHash,
      notes: 'Receipt attached (manual entry required)',
    }, 'fallback-manual');
  }
}

/**
 * Multimodal AI Extraction with Google Gemini Vision
 */
async function extractWithGemini(filePathOrBuffer, mimeType, apiKey, modelName) {
  const targetModel = modelName.includes('gemini') ? modelName : 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`;

  const fileBuffer = Buffer.isBuffer(filePathOrBuffer)
    ? filePathOrBuffer
    : await fs.promises.readFile(filePathOrBuffer);
  const base64Data = fileBuffer.toString('base64');

  let cleanMime = mimeType || 'image/jpeg';
  if (cleanMime === 'application/pdf') {
    cleanMime = 'application/pdf';
  } else if (!cleanMime.startsWith('image/')) {
    cleanMime = 'image/jpeg';
  }

  const prompt = `You are a universal agricultural receipt intelligence AI for Indian farm produce sales.
You must analyze receipts from ANY market, APMC Mandi yard, food processing mill, private trader, weighbridge, commission agent (Arthiya/Adat), or cooperative society.
The receipt can be in English, Marathi (Devanagari script), Hindi, or mixed regional languages, and may use tabular, columnar, stamp, invoice, or handwritten memo layouts.

Examine the full receipt and extract the following agricultural sale fields:

1. Language Detection:
   - Detect the language of the receipt: "mr" (Marathi), "en" (English), or "mixed" (Mixed Marathi and English).

2. Receipt / Bill Number:
   - Extract the receipt number, bill number, slip number, or invoice number (e.g. "पावती क्र. 1849", "Bill No: 492", "Slip # 102", "Inv No: 881").
   - If missing, unreadable, or not stated, return null. DO NOT guess!

3. Buyer Name:
   - Identify who purchased the produce or issued the receipt (e.g. Mandi name, Commission agent, Trader firm, Agro mill, Private buyer).
   - Labels may include: Buyer, Purchaser, M/s, Trader, Vyapari, Arthiya, Adat, Mandi Samiti, Kretar, Kharedidar, Firm, कृषी उत्पन्न बाजार समिती, अडत, अडत्या, व्यापारी, etc.
   - If not mentioned or unclear, return null. DO NOT guess or invent a buyer!

4. Crop Name & Variety:
   - Identify the agricultural commodity sold (e.g. Wheat, Basmati Rice, Paddy, Soybean, Cotton, Onion, Tomato, Potato, Gram/Chana, Maize, Sugarcane, Mustard, etc.).
   - Translate regional Marathi/Hindi names (e.g. कांदा -> Onion, गहू/गेहूँ -> Wheat, कापूस -> Cotton, सोयाबीन -> Soybean, हरभरा -> Gram, तूर -> Tur / Arhar, डाळिंब -> Pomegranate) to standard English crop name.
   - Extract variety/hybrid/grade if present (e.g. Sharbati, 1121, JS-335, Desi, Grade A).
   - If crop name is not found or unclear, return null. DO NOT guess!

5. Quantity & Unit:
   - Extract the numeric quantity sold (net weight or bag count). Must be a positive number.
   - Extract the unit: "quintal", "kg", "ton", "crates", "bags".
   - If quantity is missing or unclear, return null. DO NOT guess or default to 1!

6. Rate / Unit Price:
   - Extract the rate/price per unit in Indian Rupees (₹). Must be a positive number explicitly printed/written on the receipt (e.g. दर / भाव).
   - If missing, torn, unreadable, obscured, or not clearly printed, return null.
   - STRICT RULE: NEVER calculate or deduce Rate by dividing Total Amount by Quantity! If Rate is not explicitly stated on the paper, return null!

7. Total Amount:
   - Extract the total gross or net payable amount in Indian Rupees (₹) explicitly printed/written on the receipt (e.g. एकूण रक्कम / निव्वळ देय).
   - If missing, torn, unreadable, obscured, or not clearly printed, return null.
   - STRICT RULE: NEVER calculate or deduce Total Amount by multiplying Quantity by Rate! If Total is not explicitly stated on the paper, return null!

8. Sale Date:
   - Extract the transaction date in YYYY-MM-DD format explicitly printed/written on the receipt (दिनांक / तारीख).
   - If missing or unreadable, return null. DO NOT invent dates!

9. Payment Status & Amount Received:
   - If marked paid, cleared, cash, or RTGS, paymentStatus="received", amountReceived=total.
   - If advance or balance mentioned, set paymentStatus="partial" or "pending" and amountReceived accordingly.

10. Notes:
    - Any weighbridge slip number, fee deductions (cess, labor, commission).

CRITICAL INSTRUCTIONS:
- ZERO GUESSING POLICY: NEVER guess, invent, hallucinate, or calculate missing or unclear values.
- NEVER perform arithmetic or solve algebraic equations. If a field is not explicitly printed or is torn/unclear, you MUST return null.
- Quantities, unitPrice, and totalRevenue MUST be numbers (without currency symbols or commas).
- Return ONLY a single raw JSON object matching this schema without markdown fences:
{
  "detectedLanguage": "mr" | "en" | "mixed",
  "receiptNumber": string | null,
  "buyerName": string | null,
  "cropName": string | null,
  "variety": string | null,
  "quantity": number | null,
  "unit": string,
  "unitPrice": number | null,
  "totalRevenue": number | null,
  "amountReceived": number | null,
  "saleDate": "YYYY-MM-DD" | null,
  "paymentStatus": "received" | "pending" | "partial",
  "notes": string
}`;

  const requestBody = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: cleanMime,
              data: base64Data,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
    },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API HTTP ${response.status}: ${errorText}`);
  }

  const responseData = await response.json();
  const textOutput = responseData.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!textOutput) {
    throw new Error('No text generated by Gemini');
  }

  let cleaned = textOutput.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.replace(/^```json\s*/, '');
  if (cleaned.startsWith('```')) cleaned = cleaned.replace(/^```\s*/, '');
  if (cleaned.endsWith('```')) cleaned = cleaned.replace(/\s*```$/, '');

  return JSON.parse(cleaned);
}

/**
 * Universal Local OCR & Heuristic Parser (Supports Marathi, English, Mixed layouts, text/image/PDF)
 */
async function extractWithLocalOcr(filePathOrBuffer, mimeType, originalName) {
  let text = '';
  const isBuffer = Buffer.isBuffer(filePathOrBuffer);

  if (mimeType === 'application/pdf' || (originalName && originalName.toLowerCase().endsWith('.pdf'))) {
    // Extract text from PDF buffer
    try {
      const pdfBuf = isBuffer ? filePathOrBuffer : await fs.promises.readFile(filePathOrBuffer);
      const str = pdfBuf.toString('utf-8');
      const textMatches = str.match(/\(([^)]+)\)\s*Tj/g) || [];
      if (textMatches.length > 0) {
        text = textMatches.map((m) => m.replace(/^\(|\)\s*Tj$/g, '')).join('\n');
      } else {
        // Retain ASCII, Devanagari script (\u0900-\u097F), and standard whitespace
        text = str.replace(/[^\x20-\x7E\u0900-\u097F\n\r]/g, ' ');
      }
    } catch (e) {
      console.warn('[PDF Text Extraction Warning]', e.message);
    }
  } else {
    // Image OCR with Tesseract (accepts either string path or Buffer)
    // Supply errorHandler so tesseract.js worker rejections reject the Promise cleanly
    // instead of throwing uncaught exceptions from the worker message listener.
    const recognizeSafe = async (lang) => {
      const cachePath = prepareTesseractCacheDir(lang);
      if (!cachePath) {
        throw new Error(`Safe Tesseract cache directory unavailable for ${lang}`);
      }
      const { data } = await Tesseract.recognize(filePathOrBuffer, lang, {
        cachePath,
        logger: () => {},
        errorHandler: (err) => {
          console.warn(`[Local OCR] Tesseract (${lang}) worker error:`, err?.message || err);
        },
      });
      return data?.text || '';
    };

    // Try mar+eng first; gracefully fall back to eng if Marathi traineddata fails
    try {
      text = await recognizeSafe('mar+eng');
    } catch {
      text = await recognizeSafe('eng');
    }
  }

  console.log(`[Local OCR] Extracted text length: ${text.length} chars`);

  // Detect script and language
  const detectedLanguage = detectReceiptLanguage(text);

  // Normalize Devanagari numerals (० १ २ ३ ४ ५ ६ ७ ८ ९) to (0-9) for regex numeric matching
  const normText = normalizeDevanagariDigits(text);

  // 1. Identify Receipt / Bill Number (Marathi & English)
  let detectedReceiptNumber = '';
  const receiptNumMatch = normText.match(/(?:पावती\s*(?:क्र\.?|नं\.?|नंबर)|बिल\s*(?:क्र\.?|नं\.?|नंबर)|रसीद\s*(?:क्र\.?|नं\.?)|चलन\s*क्र\.?|receipt\s*(?:no\.?|#|num|number)|bill\s*(?:no\.?|#|num|number)|invoice\s*(?:no\.?|#|num|number)|slip\s*(?:no\.?|#|num|number))\s*[:.-]?\s*([A-Za-z0-9\/-]+)/i);
  if (receiptNumMatch) {
    detectedReceiptNumber = receiptNumMatch[1].trim();
  }

  // 2. Identify Crop Name (Sort keys by descending length so 'basmati rice' or 'basmati' matches before 'rice')
  let detectedCrop = null;
  let detectedVariety = '';

  const sortedCropKeys = Object.keys(CROP_NAME_MAP).sort((a, b) => b.length - a.length);

  for (const key of sortedCropKeys) {
    const stdName = CROP_NAME_MAP[key];
    const regex = new RegExp(`(^|[^a-zA-Z0-9\u0900-\u097F])${key}([^a-zA-Z0-9\u0900-\u097F]|$)`, 'i');
    if (regex.test(text) || regex.test(normText) || (originalName && regex.test(originalName))) {
      detectedCrop = stdName;
      break;
    }
  }

  // Look for variety / grade
  const varietyMatch = normText.match(/(?:variety|grade|hybrid|प्रत|किस्म|जात)\s*[:.-]?\s*([A-Za-z0-9-]{2,20})/i);
  if (varietyMatch) {
    detectedVariety = varietyMatch[1].trim();
  }

  // 3. Identify Quantity & Unit (Marathi & English)
  let detectedQuantity = null;
  let detectedUnit = 'quintal';

  // Pattern A: Number directly followed by unit (e.g. "50 Quintal", "120.5 Qtl", "45 बोरी", "३० क्विंटल")
  const directQtyMatch = normText.match(/(\d+(?:\.\d+)?)\s*(qtl|quintal|क्विंटल|क्विं|kgs?|किलो|कि\.ग्रा|किग्रा|केजी|ton|टन|bags?|बोरी|कट्टे|कट्टा|गोणी|बॅग|पोते|crates?|कॅरेट|क्रेट)\b/i);
  if (directQtyMatch) {
    detectedQuantity = parseFloat(directQtyMatch[1]);
    const u = directQtyMatch[2].toLowerCase();
    if (u.includes('kg') || u.includes('किलो') || u.includes('कि.ग्रा') || u.includes('केजी')) detectedUnit = 'kg';
    else if (u.includes('ton') || u.includes('टन')) detectedUnit = 'ton';
    else if (u.includes('crate') || u.includes('क्रेट') || u.includes('कॅरेट')) detectedUnit = 'crates';
    else if (u.includes('bag') || u.includes('बोरी') || u.includes('कट्टे') || u.includes('कट्टा') || u.includes('गोणी') || u.includes('पोते')) detectedUnit = 'bags';
    else detectedUnit = 'quintal';
  } else {
    // Pattern B: Labeled quantity (e.g. "Qty: 50", "वजन: 40.50", "Net Wt: 80")
    const labeledQty = normText.match(/(?:qty|quantity|net\s*wt|weight|वजन|निव्वळ\s*वजन|काटा\s*वजन|मात्रा|आवक|प्रमाण)\s*[:.-]?\s*(\d+(?:\.\d+)?)/i);
    if (labeledQty) {
      detectedQuantity = parseFloat(labeledQty[1]);
    }
  }

  // 4. Identify Rate / Unit Price (Marathi & English)
  let detectedRate = null;
  const rateMatch = normText.match(/(?:rate|bhav|dar|prati|per\s*(?:qtl|kg|quintal)?|भाव|दर|रेट|प्रति\s*(?:क्विंटल|किलो)?)\s*[:.-]?\s*(?:rs\.?|₹|रु\.?)?\s*([\d,]+(?:\.\d+)?)/i);
  if (rateMatch) {
    const r = parseFloat(rateMatch[1].replace(/,/g, ''));
    if (!isNaN(r) && r > 0) detectedRate = r;
  }

  // 5. Identify Total Amount (Marathi & English)
  let detectedTotal = null;
  const totalMatch = normText.match(/(?:total|amount|net\s*payable|gross|ekun|rakam|निव्वळ\s*रक्कम|एकूण\s*रक्कम|एकूण\s*देय|देय\s*रक्कम|रक्कम|कुल|एकूण|देय)\s*[:.-]?\s*(?:rs\.?|₹|रु\.?)?\s*([\d,]+(?:\.\d+)?)/i);
  if (totalMatch) {
    const t = parseFloat(totalMatch[1].replace(/,/g, ''));
    if (!isNaN(t) && t > 0) detectedTotal = t;
  }

  // 6. Identify Buyer / Mandi / Trader Name (Check both unicode Marathi and normalized text)
  let detectedBuyer = null;
  const buyerPatterns = [
    /(?:Commission\s*Agent|Arthiya|Adat|Vyapari|Buyer|Purchaser|M\/s|Trader|Merchant|Agent|क्रेता|व्यापारी|फर्म|खरेदीदार|आढ़ती|आढ़तिया|अडत्या|अडत)\s*[:.-]?\s*([^\r\n,]{3,45})/i,
    /(?:APMC|Mandi|Market\s*Yard|कृषि\s*उपज\s*मंडी|कृषी\s*उत्पन्न\s*बाजार\s*समिती|बाजार\s*समिती)\s+([^\r\n,]{3,40})/i,
    /(?:Mill|Millers|Depot|Processing\s*Unit|Export|Syndicate)\s+([^\r\n,]{3,40})/i,
  ];

  for (const bp of buyerPatterns) {
    const match = text.match(bp) || normText.match(bp);
    if (match && match[0]) {
      const cleanB = match[0].replace(/^(?:Commission\s*Agent|Arthiya|Adat|Vyapari|Buyer|Purchaser|क्रेता|व्यापारी|खरेदीदार|आढ़ती|आढ़तिया|अडत्या|अडत)\s*[:.-]?\s*/i, '').trim();
      const firstLine = cleanB.split(/\r?\n/)[0].trim();
      if (firstLine.length >= 3 && !/^(total|amount|date|rate|दर|भाव|रक्कम|एकूण)/i.test(firstLine)) {
        detectedBuyer = firstLine;
        break;
      }
    }
  }

  // 7. Identify Date (Timezone-safe YYYY-MM-DD formatting)
  let detectedDate = null;
  const labeledDateMatch = normText.match(/(?:दिनांक|तारीख|दि\.|date|dt)\s*[:.-]?\s*(\d{1,2}[-/.][\d]{1,2}[-/.][\d]{2,4}|\d{4}[-/.][\d]{1,2}[-/.][\d]{1,2})/i);
  const targetDateStr = labeledDateMatch ? labeledDateMatch[1] : normText;
  const dateMatch = targetDateStr.match(/\b(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4}))\b/);
  if (dateMatch) {
    try {
      if (dateMatch[1]) {
        // YYYY-MM-DD
        const y = parseInt(dateMatch[1]);
        const m = String(parseInt(dateMatch[2])).padStart(2, '0');
        const d = String(parseInt(dateMatch[3])).padStart(2, '0');
        detectedDate = `${y}-${m}-${d}`;
      } else if (dateMatch[4]) {
        // DD-MM-YYYY
        const d = String(parseInt(dateMatch[4])).padStart(2, '0');
        const m = String(parseInt(dateMatch[5])).padStart(2, '0');
        let y = parseInt(dateMatch[6]);
        if (y < 100) y += 2000;
        detectedDate = `${y}-${m}-${d}`;
      }
    } catch {
      // ignore
    }
  }

  return {
    buyerName: detectedBuyer,
    cropName: detectedCrop,
    variety: detectedVariety,
    quantity: detectedQuantity,
    unit: detectedUnit,
    unitPrice: detectedRate,
    totalRevenue: detectedTotal,
    amountReceived: detectedTotal,
    saleDate: detectedDate,
    paymentStatus: 'received',
    receiptNumber: detectedReceiptNumber,
    detectedLanguage,
    notes: 'Scanned via universal OCR engine',
    _rawText: text,
  };
}

module.exports = {
  extractReceiptData,
  normalizeAndValidateSaleData,
  prepareTesseractCacheDir,
  CROP_NAME_MAP,
  calculateFileHash,
  detectReceiptLanguage,
  normalizeDevanagariDigits,
};
