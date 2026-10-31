const fs = require('fs');
const path = require('path');
const Tesseract = require('tesseract.js');

/**
 * Universal Intelligent Receipt OCR Extractor
 * Designed to extract crop sale details from ANY agricultural market, APMC Mandi,
 * private trader, mill, weighbridge slip, or commission agent invoice in English,
 * Hindi, Marathi, or mixed regional languages.
 * 
 * Rules:
 * - Reads full receipt text and visual layout using AI / OCR.
 * - Identifies Buyer Name, Crop, Quantity, Rate, Amount, and Date regardless of positions or labels.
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
 * @param {string} filePath Absolute path of uploaded receipt on disk
 * @param {string} mimeType File MIME type
 * @param {string} originalName Original filename
 * @returns {Promise<Object>} Normalized extracted data with validation
 */
async function extractReceiptData(filePath, mimeType, originalName = '') {
  const apiKey = process.env.GEMINI_API_KEY;
  const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  // 1. Primary: AI-based field extraction using Google Gemini Vision (Multimodal)
  if (apiKey && apiKey.length > 5) {
    const candidateModels = [modelName, 'gemini-3.8-flash', 'gemini-3.1-flash-lite'].filter(Boolean);
    const uniqueModels = [...new Set(candidateModels)];

    for (const m of uniqueModels) {
      try {
        console.log(`[Receipt OCR] Attempting AI multimodal extraction via Google Gemini (${m})...`);
        const rawExtracted = await extractWithGemini(filePath, mimeType, apiKey, m);
        if (rawExtracted) {
          const normalized = normalizeAndValidateSaleData(rawExtracted, 'gemini-vision');
          console.log('[Receipt OCR] Gemini AI extraction & normalization successful:', {
            cropName: normalized.cropName,
            buyerName: normalized.buyerName,
            quantity: normalized.quantity,
            unitPrice: normalized.unitPrice,
            totalRevenue: normalized.totalRevenue,
            hasMismatch: normalized.validation.hasCalculationMismatch,
          });
          return {
            ...normalized,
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
    const normalized = normalizeAndValidateSaleData(rawLocal, 'tesseract-local');
    return {
      ...normalized,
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
The receipt can be in English, Hindi, Marathi, or mixed regional languages, and may use tabular, columnar, stamp, invoice, or handwritten memo layouts.

Examine the full receipt and extract the following agricultural sale fields:

1. Buyer Name:
   - Identify who purchased the produce or issued the receipt (e.g. Mandi name, Commission agent, Trader firm, Agro mill, Private buyer).
   - Labels may include: Buyer, Purchaser, M/s, Trader, Vyapari, Arthiya, Adat, Mandi Samiti, Kretar, Kharedidar, Firm, etc.
   - If not mentioned or unclear, return null. DO NOT guess or invent a buyer!

2. Crop Name & Variety:
   - Identify the agricultural commodity sold (e.g. Wheat, Basmati Rice, Paddy, Soybean, Cotton, Onion, Tomato, Potato, Gram/Chana, Maize, Sugarcane, Mustard, etc.).
   - Translate regional names (e.g. कांदा -> Onion, गेहूँ/गहू -> Wheat, कापूस -> Cotton, सोयाबीन -> Soybean, हरभरा -> Gram) to standard English crop name.
   - Extract variety/hybrid/grade if present (e.g. Sharbati, 1121, JS-335, Desi, Grade A).
   - If crop name is not found or unclear, return null. DO NOT guess!

3. Quantity & Unit:
   - Extract the numeric quantity sold (net weight or bag count). Must be a positive number.
   - Extract the unit: "quintal", "kg", "ton", "crates", "bags".
   - If quantity is missing or unclear, return null. DO NOT guess or default to 1!

4. Rate / Unit Price:
   - Extract the rate/price per unit in Indian Rupees (₹). Must be a positive number explicitly printed/written on the receipt.
   - If missing, torn, unreadable, obscured, or not clearly printed, return null.
   - STRICT RULE: NEVER calculate or deduce Rate by dividing Total Amount by Quantity! If Rate is not explicitly stated on the paper, return null!

5. Total Amount:
   - Extract the total gross or net payable amount in Indian Rupees (₹) explicitly printed/written on the receipt.
   - If missing, torn, unreadable, obscured, or not clearly printed, return null.
   - STRICT RULE: NEVER calculate or deduce Total Amount by multiplying Quantity by Rate! If Total is not explicitly stated on the paper, return null!

6. Sale Date:
   - Extract the transaction date in YYYY-MM-DD format explicitly printed/written on the receipt.
   - If missing or unreadable, return null. DO NOT invent dates!

7. Payment Status & Amount Received:
   - If marked paid, cleared, cash, or RTGS, paymentStatus="received", amountReceived=total.
   - If advance or balance mentioned, set paymentStatus="partial" or "pending" and amountReceived accordingly.

8. Notes:
   - Any weighbridge slip number, bill number, or fee deductions (cess, labor, commission).

CRITICAL INSTRUCTIONS:
- ZERO GUESSING POLICY: NEVER guess, invent, hallucinate, or calculate missing or unclear values.
- NEVER perform arithmetic or solve algebraic equations (e.g. NEVER compute unitPrice = Total / Quantity or total = Quantity * Rate). If a field is not explicitly printed or is torn/unclear, you MUST return null.
- Quantities, unitPrice, and totalRevenue MUST be numbers (without currency symbols or commas).
- Return ONLY a single raw JSON object matching this schema without markdown fences:
{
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
 * Universal Local OCR & Heuristic Parser (Supports any layout, text/image/PDF)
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
        text = str.replace(/[^\x20-\x7E\n\r]/g, ' ');
      }
    } catch (e) {
      console.warn('[PDF Text Extraction Warning]', e.message);
    }
  } else {
    // Image OCR with Tesseract (accepts either string path or Buffer)
    const { data } = await Tesseract.recognize(filePathOrBuffer, 'eng', {
      logger: () => {},
    });
    text = data.text || '';
  }

  console.log(`[Local OCR] Extracted text length: ${text.length} chars`);

  // 1. Identify Crop Name (Sort keys by descending length so 'basmati rice' or 'basmati' matches before 'rice')
  let detectedCrop = null;
  let detectedVariety = '';

  const sortedCropKeys = Object.keys(CROP_NAME_MAP).sort((a, b) => b.length - a.length);

  for (const key of sortedCropKeys) {
    const stdName = CROP_NAME_MAP[key];
    const regex = new RegExp(`(^|[^a-zA-Z0-9\u0900-\u097F])${key}([^a-zA-Z0-9\u0900-\u097F]|$)`, 'i');
    if (regex.test(text) || (originalName && regex.test(originalName))) {
      detectedCrop = stdName;
      break;
    }
  }

  // Look for variety / grade
  const varietyMatch = text.match(/(?:variety|grade|hybrid|प्रत|किस्म)\s*[:.-]?\s*([A-Za-z0-9-]{2,20})/i);
  if (varietyMatch) {
    detectedVariety = varietyMatch[1].trim();
  }

  // 2. Identify Quantity & Unit
  let detectedQuantity = null;
  let detectedUnit = 'quintal';

  // Pattern A: Number directly followed by unit (e.g. "50 Quintal", "120.5 Qtl", "45 बोरी")
  const directQtyMatch = text.match(/(\d+(?:\.\d+)?)\s*(qtl|quintal|क्विंटल|kgs?|किलो|ton|टन|bags?|बोरी|कट्टे|crates?|क्रेट)\b/i);
  if (directQtyMatch) {
    detectedQuantity = parseFloat(directQtyMatch[1]);
    const u = directQtyMatch[2].toLowerCase();
    if (u.includes('kg') || u.includes('किलो')) detectedUnit = 'kg';
    else if (u.includes('ton') || u.includes('टन')) detectedUnit = 'ton';
    else if (u.includes('crate') || u.includes('क्रेट')) detectedUnit = 'crates';
    else if (u.includes('bag') || u.includes('बोरी') || u.includes('कट्टे')) detectedUnit = 'bags';
    else detectedUnit = 'quintal';
  } else {
    // Pattern B: Labeled quantity (e.g. "Qty: 50", "वजन: 40.50", "Net Wt: 80")
    const labeledQty = text.match(/(?:qty|quantity|net\s*wt|weight|वजन|मात्रा|आवक)\s*[:.-]?\s*(\d+(?:\.\d+)?)/i);
    if (labeledQty) {
      detectedQuantity = parseFloat(labeledQty[1]);
    }
  }

  // 3. Identify Rate / Unit Price
  let detectedRate = null;
  const rateMatch = text.match(/(?:rate|bhav|dar|prati|per\s*(?:qtl|kg|quintal)?|भाव|दर|रेट)\s*[:.-]?\s*(?:rs\.?|₹|रु\.?)?\s*([\d,]+(?:\.\d+)?)/i);
  if (rateMatch) {
    const r = parseFloat(rateMatch[1].replace(/,/g, ''));
    if (!isNaN(r) && r > 0) detectedRate = r;
  }

  // 4. Identify Total Amount
  let detectedTotal = null;
  const totalMatch = text.match(/(?:total|amount|net\s*payable|gross|ekun|rakam|रक्कम|कुल|एकूण|देय)\s*[:.-]?\s*(?:rs\.?|₹|रु\.?)?\s*([\d,]+(?:\.\d+)?)/i);
  if (totalMatch) {
    const t = parseFloat(totalMatch[1].replace(/,/g, ''));
    if (!isNaN(t) && t > 0) detectedTotal = t;
  }

  // 5. Identify Buyer / Mandi / Trader Name (Never cross newline into next field label)
  let detectedBuyer = null;
  const buyerPatterns = [
    /(?:Commission\s*Agent|Arthiya|Adat|Vyapari|Buyer|Purchaser|M\/s|Trader|Merchant|Agent|क्रेता|व्यापारी|फर्म|खरेदीदार|आढ़ती|आढ़तिया)\s*[:.-]?\s*([^\r\n,]{3,45})/i,
    /(?:APMC|Mandi|Market\s*Yard|कृषि\s*उपज\s*मंडी)\s+([^\r\n,]{3,40})/i,
    /(?:Mill|Millers|Depot|Processing\s*Unit|Export|Syndicate)\s+([^\r\n,]{3,40})/i,
  ];

  for (const bp of buyerPatterns) {
    const match = text.match(bp);
    if (match && match[0]) {
      const cleanB = match[0].replace(/^(?:Commission\s*Agent|Arthiya|Adat|Vyapari|Buyer|Purchaser|क्रेता|व्यापारी|खरेदीदार|आढ़ती|आढ़तिया)\s*[:.-]?\s*/i, '').trim();
      const firstLine = cleanB.split(/\r?\n/)[0].trim();
      if (firstLine.length >= 3 && !/^(total|amount|date|rate)/i.test(firstLine)) {
        detectedBuyer = firstLine;
        break;
      }
    }
  }

  // 6. Identify Date (Timezone-safe YYYY-MM-DD formatting)
  let detectedDate = null;
  const dateMatch = text.match(/\b(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4}))\b/);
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
    notes: 'Scanned via universal OCR engine',
  };
}

module.exports = {
  extractReceiptData,
  normalizeAndValidateSaleData,
  CROP_NAME_MAP,
};
