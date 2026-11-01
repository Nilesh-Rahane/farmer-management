/**
 * Automated Verification Suite for Smart Receipt Intelligence:
 * 1. Duplicate Receipt Detection (Exact SHA-256 file hash & Similar details)
 * 2. Marathi (Devanagari) OCR Support
 * 3. English OCR Support
 * 4. Mixed Marathi + English OCR Support
 * 5. Review & Confirm / Farmer Decision (Never silently delete or overwrite)
 * 6. Zero Guessing Policy
 * 7. Strict Farmer-Wise Isolation
 */

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const User = require('../models/User');
const CropSale = require('../models/CropSale');
const {
  extractReceiptData,
  normalizeAndValidateSaleData,
  calculateFileHash,
  detectReceiptLanguage,
  normalizeDevanagariDigits,
} = require('../utils/receiptOcr');

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const JWT_SECRET = process.env.JWT_SECRET || 'secret123';

// Simple helper to create a text-based PDF buffer with custom stream text
function createPdfBuffer(textContent) {
  // Simple PDF 1.4 stream containing text
  const streamData = `BT\n/F1 12 Tf\n50 750 Td\n(${textContent.replace(/[\r\n]+/g, ') Tj\nT* (')}) Tj\nET`;
  const streamLength = Buffer.byteLength(streamData, 'utf-8');

  const pdfString = [
    '%PDF-1.4',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>\nendobj',
    `4 0 obj\n<< /Length ${streamLength} >>\nstream\n${streamData}\nendstream\nendobj`,
    'xref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000300 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n500\n%%EOF',
  ].join('\n');

  return Buffer.from(pdfString, 'utf-8');
}

async function runSmartReceiptIntelligenceTests() {
  console.log('='.repeat(80));
  console.log('   SMART RECEIPT INTELLIGENCE & DUPLICATE DETECTION TEST SUITE');
  console.log('='.repeat(80));

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      console.log(`  ✓ ${message}`);
      passedTests++;
    } else {
      console.error(`  ✗ FAILED: ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
  }

  try {
    if (mongoose.connection.readyState !== 1) {
      const uri = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/farm_ledger';
      await mongoose.connect(uri);
    }
    console.log('✓ Connected to MongoDB');

    // 1. Fetch Farmer A (Owner) and Farmer B (Isolator)
    const farmers = await User.find({ role: 'farmer' }).limit(2);
    assert(farmers.length >= 2, 'Farmer A and Farmer B found in database');
    const farmerA = farmers[0];
    const farmerB = farmers[1];

    const tokenA = jwt.sign({ id: farmerA._id, role: farmerA.role || 'farmer' }, JWT_SECRET, { expiresIn: '1d' });
    const tokenB = jwt.sign({ id: farmerB._id, role: farmerB.role || 'farmer' }, JWT_SECRET, { expiresIn: '1d' });

    // Clean up test sales from previous runs
    await CropSale.deleteMany({
      $or: [
        { cropName: { $in: ['Test Onion Marathi', 'Test Basmati English', 'Test Soybean Mixed', 'Test Duplicate Wheat'] } },
        { receiptNumber: { $in: ['TEST-MR-742', 'TEST-EN-884', 'TEST-MIX-552', 'TEST-DUP-101'] } },
      ],
    });

    // =========================================================================
    // SECTION 1: UNIT TESTS FOR OCR & LANGUAGE DETECTION & NUMERALS
    // =========================================================================
    console.log('\n--- SECTION 1: Unit Tests: Devanagari Digits & Language Detection ---');

    // 1A. Devanagari digit normalization
    const devanagariSample = 'पावती क्र: १२३४, वजन: ५० क्विंटल, दर: २५००, रक्कम: १२५०००';
    const normalizedDigits = normalizeDevanagariDigits(devanagariSample);
    assert(
      normalizedDigits.includes('1234') &&
      normalizedDigits.includes('50') &&
      normalizedDigits.includes('2500') &&
      normalizedDigits.includes('125000'),
      'Devanagari numerals (०-९) correctly normalized to standard digits (0-9)'
    );

    // 1B. Language detection: Marathi
    const mrSample = 'कृषी उत्पन्न बाजार समिती नाशिक पावती क्र ७४२ शेतकरी माल विक्री पावती एकूण रक्कम';
    const detectedMr = detectReceiptLanguage(mrSample);
    assert(detectedMr === 'mr', `Pure Marathi text detected as "mr" (got: ${detectedMr})`);

    // 1C. Language detection: English
    const enSample = 'APMC Sangli Grain Market Tax Invoice Bill No 884 Total Payable Amount';
    const detectedEn = detectReceiptLanguage(enSample);
    assert(detectedEn === 'en', `Pure English text detected as "en" (got: ${detectedEn})`);

    // 1D. Language detection: Mixed
    const mixedSample = 'APMC Market Yard Pune (पुणे कृषी उत्पन्न बाजार समिती) Bill No / पावती क्र PUNE-552';
    const detectedMixed = detectReceiptLanguage(mixedSample);
    assert(detectedMixed === 'mixed', `Mixed Marathi-English text detected as "mixed" (got: ${detectedMixed})`);

    // 1E. SHA-256 Hashing helper
    const testBuf = Buffer.from('SmartReceiptTestPayload2026', 'utf-8');
    const hash = calculateFileHash(testBuf);
    const expectedHash = crypto.createHash('sha256').update(testBuf).digest('hex');
    assert(hash === expectedHash && hash.length === 64, 'SHA-256 file hashing calculated accurately');

    // =========================================================================
    // SECTION 2: MARATHI (DEVANAGARI) RECEIPT EXTRACTION
    // =========================================================================
    console.log('\n--- SECTION 2: Pure Marathi (Devanagari) Receipt OCR ---');

    const marathiReceiptText = `
कृषी उत्पन्न बाजार समिती नाशिक
पावती क्र.: TEST-MR-742
दिनांक: 2026-10-15
व्यापारी: मे. शिवकृपा ट्रेडर्स
जिन्नस: कांदा
वजन: 50 क्विंटल
दर: 2200 प्रति क्विंटल
एकूण रक्कम: 110000
`.trim();

    const marathiPdfBuf = createPdfBuffer(marathiReceiptText);
    const marathiExtracted = await extractReceiptData(marathiPdfBuf, 'application/pdf', 'marathi_mandi_receipt.pdf');

    assert(marathiExtracted.detectedLanguage === 'mr' || marathiExtracted.detectedLanguage === 'mixed', `Marathi receipt language auto-detected (got: ${marathiExtracted.detectedLanguage})`);
    assert(marathiExtracted.cropName === 'Onion', `Marathi crop "कांदा" normalized to English "Onion" (got: ${marathiExtracted.cropName})`);
    assert(marathiExtracted.quantity === 50, `Marathi quantity extracted as 50 (got: ${marathiExtracted.quantity})`);
    assert(marathiExtracted.unit === 'quintal', `Marathi unit "क्विंटल" normalized to "quintal" (got: ${marathiExtracted.unit})`);
    assert(marathiExtracted.unitPrice === 2200, `Marathi rate "दर" extracted as 2200 (got: ${marathiExtracted.unitPrice})`);
    assert(marathiExtracted.totalRevenue === 110000, `Marathi total "एकूण रक्कम" extracted as 110000 (got: ${marathiExtracted.totalRevenue})`);
    assert(marathiExtracted.receiptNumber === 'TEST-MR-742', `Marathi receipt number "पावती क्र." extracted as TEST-MR-742 (got: ${marathiExtracted.receiptNumber})`);

    // =========================================================================
    // SECTION 3: ENGLISH RECEIPT EXTRACTION
    // =========================================================================
    console.log('\n--- SECTION 3: Pure English Receipt OCR ---');

    const englishReceiptText = `
APMC Yard Sangli
Receipt No: TEST-EN-884
Date: 2026-10-18
Buyer: Sangli Grain Merchants Ltd
Crop: Wheat
Quantity: 60 Quintal
Rate: 2450
Total: 147000
`.trim();

    const englishPdfBuf = createPdfBuffer(englishReceiptText);
    const englishExtracted = await extractReceiptData(englishPdfBuf, 'application/pdf', 'english_mandi_receipt.pdf');

    assert(englishExtracted.detectedLanguage === 'en', `English receipt language auto-detected as "en" (got: ${englishExtracted.detectedLanguage})`);
    assert(englishExtracted.cropName === 'Wheat', `Crop extracted as "Wheat" (got: ${englishExtracted.cropName})`);
    assert(englishExtracted.quantity === 60, `Quantity extracted as 60 (got: ${englishExtracted.quantity})`);
    assert(englishExtracted.unitPrice === 2450, `Rate extracted as 2450 (got: ${englishExtracted.unitPrice})`);
    assert(englishExtracted.totalRevenue === 147000, `Total extracted as 147000 (got: ${englishExtracted.totalRevenue})`);
    assert(englishExtracted.receiptNumber === 'TEST-EN-884', `Receipt number extracted as TEST-EN-884 (got: ${englishExtracted.receiptNumber})`);

    // =========================================================================
    // SECTION 4: MIXED MARATHI + ENGLISH RECEIPT EXTRACTION
    // =========================================================================
    console.log('\n--- SECTION 4: Mixed Marathi + English Receipt OCR ---');

    const mixedReceiptText = `
APMC Market Yard Pune (पुणे कृषी उत्पन्न बाजार समिती)
Bill No / पावती क्र: TEST-MIX-552
Date / दिनांक: 2026-10-22
Trader / व्यापारी: Shri Ganesh Agro Mill
Crop: Soybean (सोयाबीन)
Net Wt / वजन: 40 Quintal
Rate / दर: 4800
Total / एकूण रक्कम: 192000
`.trim();

    const mixedPdfBuf = createPdfBuffer(mixedReceiptText);
    const mixedExtracted = await extractReceiptData(mixedPdfBuf, 'application/pdf', 'mixed_apmc_receipt.pdf');

    assert(mixedExtracted.detectedLanguage === 'mixed', `Mixed receipt language auto-detected as "mixed" (got: ${mixedExtracted.detectedLanguage})`);
    assert(mixedExtracted.cropName === 'Soybean', `Crop extracted as "Soybean" (got: ${mixedExtracted.cropName})`);
    assert(mixedExtracted.quantity === 40, `Quantity extracted as 40 (got: ${mixedExtracted.quantity})`);
    assert(mixedExtracted.unitPrice === 4800, `Rate extracted as 4800 (got: ${mixedExtracted.unitPrice})`);
    assert(mixedExtracted.totalRevenue === 192000, `Total revenue extracted as 192000 (got: ${mixedExtracted.totalRevenue})`);
    assert(mixedExtracted.receiptNumber === 'TEST-MIX-552', `Receipt number extracted as TEST-MIX-552 (got: ${mixedExtracted.receiptNumber})`);

    // =========================================================================
    // SECTION 5: EXACT DUPLICATE DETECTION (SHA-256 FILE HASH)
    // =========================================================================
    console.log('\n--- SECTION 5: Exact Duplicate Receipt Detection (SHA-256) ---');

    const dupFilePayload = `
Kisan Mandi Yard Nashik
Receipt No: TEST-DUP-101
Date: 2026-10-25
Buyer: Nashik Agro Traders
Crop: Wheat
Quantity: 50 Quintal
Rate: 2500
Total: 125000
PayloadNonce: ${Date.now()}_exact_duplicate_test
`.trim();

    const dupPdfBuffer = createPdfBuffer(dupFilePayload);
    const dupHash = calculateFileHash(dupPdfBuffer);

    // 5A. Scan File 1 (First time upload)
    const formData1 = new FormData();
    formData1.append('receipt', new Blob([dupPdfBuffer], { type: 'application/pdf' }), 'original_receipt.pdf');

    const scanRes1 = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formData1,
    });
    const scanData1 = await scanRes1.json();
    assert(scanRes1.status === 200 && scanData1.success, 'First receipt scan succeeded with 200');
    assert(scanData1.duplicateDetection.isDuplicate === false, 'First scan correctly reported isDuplicate: false');
    assert(scanData1.fileHash === dupHash, 'Scan response returned exact SHA-256 fileHash');

    // 5B. Save File 1 as confirmed CropSale
    const saveRes1 = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cropName: 'Test Duplicate Wheat',
        quantity: 50,
        unit: 'quintal',
        unitPrice: 2500,
        totalRevenue: 125000,
        buyerName: 'Nashik Agro Traders',
        saleDate: '2026-10-25',
        receiptUrl: scanData1.receipt.url,
        receiptFileId: scanData1.receipt.fileId,
        receiptHash: dupHash,
        receiptNumber: 'TEST-DUP-101',
      }),
    });
    const saveData1 = await saveRes1.json();
    assert(saveRes1.status === 201 && saveData1.success, 'Saved first crop sale record with receiptHash');

    // 5C. Scan File 1 AGAIN (Exact Duplicate Upload)
    const formData2 = new FormData();
    formData2.append('receipt', new Blob([dupPdfBuffer], { type: 'application/pdf' }), 'duplicate_copy.pdf');

    const scanRes2 = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formData2,
    });
    const scanData2 = await scanRes2.json();

    assert(scanRes2.status === 200, 'Duplicate scan request succeeded with 200');
    assert(scanData2.duplicateDetection.isDuplicate === true, 'Duplicate receipt correctly detected (isDuplicate: true)');
    assert(scanData2.duplicateDetection.duplicateType === 'exact', 'Duplicate type correctly classified as "exact"');
    assert(scanData2.duplicateDetection.existingReceipt.cropName === 'Test Duplicate Wheat', 'Existing receipt crop details returned');
    assert(scanData2.duplicateDetection.existingReceipt.totalRevenue === 125000, 'Existing receipt amount returned (125000)');

    // 5D. Attempt to save duplicate without confirmDuplicate -> HTTP 409 Conflict
    const dupSaveAttempt = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cropName: 'Test Duplicate Wheat',
        quantity: 50,
        unit: 'quintal',
        unitPrice: 2500,
        totalRevenue: 125000,
        buyerName: 'Nashik Agro Traders',
        saleDate: '2026-10-25',
        receiptHash: dupHash,
        receiptNumber: 'TEST-DUP-101',
        confirmDuplicate: false, // Farmer has not overridden
      }),
    });
    const dupSaveData = await dupSaveAttempt.json();
    assert(dupSaveAttempt.status === 409, 'Pre-save duplicate check rejected unconfirmed duplicate with HTTP 409 Conflict');
    assert(dupSaveData.isDuplicate === true && dupSaveData.duplicateType === 'exact', 'Conflict response contains isDuplicate: true and duplicateType: "exact"');

    // 5E. Farmer chooses "Continue & Save Anyway" -> confirmDuplicate: true
    const overrideSave = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cropName: 'Test Duplicate Wheat',
        quantity: 50,
        unit: 'quintal',
        unitPrice: 2500,
        totalRevenue: 125000,
        buyerName: 'Nashik Agro Traders',
        saleDate: '2026-10-25',
        receiptHash: dupHash,
        receiptNumber: 'TEST-DUP-101',
        confirmDuplicate: true, // Farmer explicitly overrides
      }),
    });
    const overrideData = await overrideSave.json();
    assert(overrideSave.status === 201 && overrideData.success, 'Save with confirmDuplicate: true succeeded with 201 without silent deletion');

    // Verify both records exist and neither was deleted or overwritten
    const matchingSalesCount = await CropSale.countDocuments({
      farmer: farmerA._id,
      cropName: 'Test Duplicate Wheat',
    });
    assert(matchingSalesCount === 2, `Both receipt sales safely preserved in database (count: ${matchingSalesCount})`);

    // =========================================================================
    // SECTION 6: SIMILAR RECEIPT DETECTION (BY EXTRACTED DETAILS / RECEIPT #)
    // =========================================================================
    console.log('\n--- SECTION 6: Similar Receipt Duplicate Detection ---');

    // Upload a DIFFERENT file (different hash) but with the same Receipt Number "TEST-DUP-101"
    const differentFileSameDetails = `
DIFFERENT FILE LAYOUT
Weighbridge Ticket
Receipt Number: TEST-DUP-101
Date: 2026-10-25
Customer: Nashik Agro Traders
Commodity: Test Duplicate Wheat
Weight: 50 Quintal
Price: 2500
Amount: 125000
ExtraNonce: ${Date.now()}_different_file_content
`.trim();

    const diffPdfBuf = createPdfBuffer(differentFileSameDetails);
    const diffHash = calculateFileHash(diffPdfBuf);
    assert(diffHash !== dupHash, 'Verified test file has a different SHA-256 hash');

    const formData3 = new FormData();
    formData3.append('receipt', new Blob([diffPdfBuf], { type: 'application/pdf' }), 'rephotographed_slip.pdf');

    const scanRes3 = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formData3,
    });
    const scanData3 = await scanRes3.json();

    assert(scanRes3.status === 200, 'Scan for similar receipt returned 200');
    assert(scanData3.duplicateDetection.isDuplicate === true, 'Similar receipt correctly detected (isDuplicate: true)');
    assert(scanData3.duplicateDetection.duplicateType === 'similar', 'Duplicate type correctly classified as "similar"');
    assert(scanData3.duplicateDetection.existingReceipt.receiptNumber === 'TEST-DUP-101', 'Existing receipt number returned in duplicate warning');

    // =========================================================================
    // SECTION 7: STRICT FARMER-WISE ISOLATION
    // =========================================================================
    console.log('\n--- SECTION 7: Strict Farmer-Wise Data Isolation ---');

    // Farmer B uploads the exact same receipt file (dupPdfBuffer)
    // Because Farmer B has NOT saved this receipt, it should NOT flag as a duplicate for Farmer B!
    const formDataFarmerB = new FormData();
    formDataFarmerB.append('receipt', new Blob([dupPdfBuffer], { type: 'application/pdf' }), 'farmer_b_upload.pdf');

    const scanResB = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: formDataFarmerB,
    });
    const scanDataB = await scanResB.json();

    assert(scanResB.status === 200, 'Farmer B scan request succeeded with 200');
    assert(scanDataB.duplicateDetection.isDuplicate === false, 'Strict farmer-wise isolation confirmed: Farmer B upload does NOT trigger duplicate for Farmer A file');

    // Clean up test sales records
    await CropSale.deleteMany({
      $or: [
        { cropName: { $in: ['Test Onion Marathi', 'Test Basmati English', 'Test Soybean Mixed', 'Test Duplicate Wheat'] } },
        { receiptNumber: { $in: ['TEST-MR-742', 'TEST-EN-884', 'TEST-MIX-552', 'TEST-DUP-101'] } },
      ],
    });

    console.log('\n' + '='.repeat(80));
    console.log(`   ALL ${totalTests} SMART RECEIPT INTELLIGENCE TESTS PASSED (100%)`);
    console.log('='.repeat(80));
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Smart Receipt Intelligence Test Error:', err);
    process.exit(1);
  }
}

runSmartReceiptIntelligenceTests();
