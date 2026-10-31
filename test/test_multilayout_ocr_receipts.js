const mongoose = require('mongoose');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const CropSale = require('../models/CropSale');
const { extractReceiptData, normalizeAndValidateSaleData } = require('../utils/receiptOcr');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_key_change_in_production_998877';
const BASE_URL = 'http://localhost:5000';

function buildSimplePdf(content) {
  const streamContent = `BT\n/F1 12 Tf\n50 750 Td\n${content.split('\n').map((line, i) => `${i === 0 ? '' : '0 -18 Td\n'}(${line.replace(/[()]/g, '')}) Tj`).join('\n')}\nET`;
  const pdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n5 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\nxref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000229 00000 n \n0000000306 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${450 + streamContent.length}\n%%EOF`;
  return Buffer.from(pdf, 'utf-8');
}

async function runMultiLayoutTests() {
  console.log('================================================================================');
  console.log('   CROP SALES: MULTI-LAYOUT RECEIPT SCANNING & AI EXTRACTION TEST SUITE         ');
  console.log('================================================================================\n');

  const mongoUri = process.env.MONGODB_URI;
  await mongoose.connect(mongoUri);
  console.log('✓ Connected to MongoDB');

  const uploadDir = path.join(__dirname, '..', 'uploads', 'receipts');
  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

  const createdFiles = [];
  const createdSaleIds = [];

  try {
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });

    if (!farmerA || !farmerB) throw new Error('Test farmers not found in DB');

    const tokenA = jwt.sign({ id: farmerA._id, role: farmerA.role }, JWT_SECRET, { expiresIn: '1d' });
    const tokenB = jwt.sign({ id: farmerB._id, role: farmerB.role }, JWT_SECRET, { expiresIn: '1d' });

    console.log(`✓ Farmer A (Owner): ${farmerA.name} [ID: ${farmerA._id}]`);
    console.log(`✓ Farmer B (Isolator): ${farmerB.name} [ID: ${farmerB._id}]`);

    // =========================================================================
    // LAYOUT 1: North India APMC Mandi Auction Slip (Tabular / Columnar)
    // =========================================================================
    console.log('\n--- LAYOUT 1: APMC Mandi Yard Auction Slip (Grain Mandi) ---');
    const layout1Text = `APMC Mandi Karnal Market Yard
Commission Agent: M/s Rajesh Trading APMC
Date: 2026-10-24
Crop: Basmati Rice
Variety: Grade-A Pusa
Quantity: 85 Quintal
Rate: 3850 per Quintal
Total Amount: 327250
Payment: Net settlement cleared via RTGS`;

    const pdfBuf1 = buildSimplePdf(layout1Text);
    const filename1 = `receipt_${farmerA._id}_${Date.now()}_apmc_mandi_karnal.pdf`;
    const filepath1 = path.join(uploadDir, filename1);
    fs.writeFileSync(filepath1, pdfBuf1);
    createdFiles.push(filepath1);

    const ext1 = await extractReceiptData(filepath1, 'application/pdf', filename1);
    console.log('Extracted Details:', {
      buyerName: ext1.buyerName,
      cropName: ext1.cropName,
      quantity: ext1.quantity,
      unitPrice: ext1.unitPrice,
      totalRevenue: ext1.totalRevenue,
      saleDate: ext1.saleDate,
      hasMismatch: ext1.validation.hasCalculationMismatch,
    });

    if (!ext1.buyerName || !ext1.buyerName.includes('Rajesh Trading')) {
      throw new Error(`Layout 1 Failed: Expected buyer 'Rajesh Trading', got '${ext1.buyerName}'`);
    }
    if (ext1.cropName !== 'Basmati Rice') {
      throw new Error(`Layout 1 Failed: Expected 'Basmati Rice', got '${ext1.cropName}'`);
    }
    if (ext1.quantity !== 85) {
      throw new Error(`Layout 1 Failed: Expected quantity 85, got ${ext1.quantity}`);
    }
    if (ext1.unitPrice !== 3850) {
      throw new Error(`Layout 1 Failed: Expected unitPrice 3850, got ${ext1.unitPrice}`);
    }
    if (ext1.totalRevenue !== 327250) {
      throw new Error(`Layout 1 Failed: Expected total 327250, got ${ext1.totalRevenue}`);
    }
    if (ext1.validation.hasCalculationMismatch !== false) {
      throw new Error(`Layout 1 Failed: Calculation should match exactly (85 * 3850 = 327250)`);
    }
    console.log('✓ Layout 1 successfully parsed with exact Quantity × Rate = Amount match!');

    // =========================================================================
    // LAYOUT 2: Corporate Agro Mill Tax Invoice with Calculation Discrepancy (Deductions)
    // =========================================================================
    console.log('\n--- LAYOUT 2: Corporate Agro Mill Tax Invoice (With Fee Deductions) ---');
    // Notice: 110 Qtl @ 4600 = 506000. But Net Payable is 498410 due to Mandi Cess + Weighing
    const layout2Text = `Tax Invoice
Mill: Shri Ganesh Oil Mill & Agro Processing Ltd
Date: 2026-10-28
Commodity: Soybean
Variety: JS-335 Yellow
Qty: 110 Quintal
Rate: 4600
Gross Value: 506000
Deductions: Mandi Cess 1.5% and Lab Fee
Net Total: 498410`;

    const pdfBuf2 = buildSimplePdf(layout2Text);
    const filename2 = `receipt_${farmerA._id}_${Date.now()}_ganesh_oil_mill.pdf`;
    const filepath2 = path.join(uploadDir, filename2);
    fs.writeFileSync(filepath2, pdfBuf2);
    createdFiles.push(filepath2);

    const ext2 = await extractReceiptData(filepath2, 'application/pdf', filename2);
    console.log('Extracted Details:', {
      buyerName: ext2.buyerName,
      cropName: ext2.cropName,
      quantity: ext2.quantity,
      unitPrice: ext2.unitPrice,
      totalRevenue: ext2.totalRevenue,
      hasMismatch: ext2.validation.hasCalculationMismatch,
      warningMessage: ext2.validation.warningMessage,
    });

    if (ext2.cropName !== 'Soybean') {
      throw new Error(`Layout 2 Failed: Expected 'Soybean', got '${ext2.cropName}'`);
    }
    if (ext2.quantity !== 110 || ext2.unitPrice !== 4600) {
      throw new Error(`Layout 2 Failed: Quantity or Rate incorrect`);
    }
    // Validation check: 110 * 4600 = 506000 vs totalRevenue 498410 -> MUST trigger calculation mismatch warning!
    if (!ext2.validation.hasCalculationMismatch) {
      throw new Error(`Layout 2 Failed: Discrepancy warning was NOT flagged for 506000 vs 498410!`);
    }
    console.log('✓ Layout 2 successfully detected Quantity × Rate vs Total Amount discrepancy:');
    console.log(`  Warning: "${ext2.validation.warningMessage}"`);

    // =========================================================================
    // LAYOUT 3: Regional Language Mandi Slip (Hindi / Marathi / Multilingual)
    // =========================================================================
    console.log('\n--- LAYOUT 3: Regional Language APMC Mandi Slip (Hindi/Marathi) ---');
    const layout3Text = `कृषि उपज मंडी समिति
खरेदीदार: M/s Kailash Agro Traders Mandi
जिंस / माल: कांदा
वजन: 65 क्विंटल
दर: 2400 प्रति क्विंटल
कुल देय रक्कम: 156000
तारीख: 2026-10-29`;

    const pdfBuf3 = buildSimplePdf(layout3Text);
    const filename3 = `receipt_${farmerA._id}_${Date.now()}_maharashtra_apmc.pdf`;
    const filepath3 = path.join(uploadDir, filename3);
    fs.writeFileSync(filepath3, pdfBuf3);
    createdFiles.push(filepath3);

    const ext3 = await extractReceiptData(filepath3, 'application/pdf', filename3);
    console.log('Extracted Details:', {
      buyerName: ext3.buyerName,
      cropName: ext3.cropName,
      quantity: ext3.quantity,
      unitPrice: ext3.unitPrice,
      totalRevenue: ext3.totalRevenue,
      saleDate: ext3.saleDate,
    });

    // Check normalization: 'कांदा' -> 'Onion'
    if (ext3.cropName !== 'Onion') {
      throw new Error(`Layout 3 Failed: Regional crop 'कांदा' was not normalized to 'Onion', got '${ext3.cropName}'`);
    }
    if (ext3.quantity !== 65 || ext3.unitPrice !== 2400 || ext3.totalRevenue !== 156000) {
      throw new Error(`Layout 3 Failed: Numeric extraction mismatch`);
    }
    console.log('✓ Layout 3 successfully normalized regional Marathi/Hindi receipt terms into schema!');

    // =========================================================================
    // LAYOUT 4: Incomplete / Unclear Receipt (Strict Zero-Guessing Policy)
    // =========================================================================
    console.log('\n--- LAYOUT 4: Incomplete / Partially Illegible Slip (Zero Guessing Policy) ---');
    // Notice: Missing buyer name and rate completely! Only shows Crop, Qty, Total Amount
    const layout4Text = `Produce Slip
Date: 2026-10-30
Item: Cotton
Net Wt: 40 Quintal
Total Payable Amount: 284000`;

    const pdfBuf4 = buildSimplePdf(layout4Text);
    const filename4 = `receipt_${farmerA._id}_${Date.now()}_incomplete_slip.pdf`;
    const filepath4 = path.join(uploadDir, filename4);
    fs.writeFileSync(filepath4, pdfBuf4);
    createdFiles.push(filepath4);

    const ext4 = await extractReceiptData(filepath4, 'application/pdf', filename4);
    console.log('Extracted Details:', {
      buyerName: ext4.buyerName,
      cropName: ext4.cropName,
      quantity: ext4.quantity,
      unitPrice: ext4.unitPrice,
      totalRevenue: ext4.totalRevenue,
      needsManualEntry: ext4.validation.needsManualEntry,
      missingFields: ext4.validation.missingFields,
    });

    if (ext4.cropName !== 'Cotton') {
      throw new Error(`Layout 4 Failed: Expected 'Cotton', got '${ext4.cropName}'`);
    }
    // Strict zero-guessing: unitPrice MUST be null (missing from receipt)
    if (ext4.unitPrice !== null) {
      throw new Error(`Layout 4 VIOLATION: Zero-guessing policy violated! unitPrice was guessed as ${ext4.unitPrice}`);
    }
    // Strict zero-guessing: buyerName MUST be empty/null and marked for manual entry
    if (ext4.buyerName !== '') {
      throw new Error(`Layout 4 VIOLATION: Zero-guessing policy violated! buyerName was guessed as '${ext4.buyerName}'`);
    }
    if (!ext4.validation.needsManualEntry.unitPrice || !ext4.validation.needsManualEntry.buyerName) {
      throw new Error(`Layout 4 Failed: Missing fields were not flagged for manual entry!`);
    }
    console.log('✓ Layout 4 verified zero-guessing policy: missing fields correctly flagged for manual entry!');

    // =========================================================================
    // LAYOUT 5: End-to-End Review, Edit & Save Confirmation via API
    // =========================================================================
    console.log('\n--- LAYOUT 5: Review, Edit & Save Confirmation via Backend API ---');

    // 1. Upload Layout 1 via POST /api/farmer/sales/scan-receipt
    const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
    const postBodyParts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="receipt"; filename="${filename1}"\r\nContent-Type: application/pdf\r\n\r\n`,
      pdfBuf1,
      `\r\n--${boundary}--\r\n`,
    ];
    const postBody = Buffer.concat([
      Buffer.from(postBodyParts[0], 'utf-8'),
      postBodyParts[1],
      Buffer.from(postBodyParts[2], 'utf-8'),
    ]);

    const scanApiRes = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: postBody,
    });
    const scanData = await scanApiRes.json();
    console.log(`Scan API Status: ${scanApiRes.status}, Receipt URL: ${scanData.receipt?.url}`);

    if (scanApiRes.status !== 200 || !scanData.receipt?.url) {
      throw new Error('Scan API failed');
    }

    // 2. Farmer reviews and confirms sale via POST /api/farmer/sales
    const saveRes = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cropName: scanData.extracted.cropName,
        variety: 'Export Super Fine Grade', // edited during review
        quantity: scanData.extracted.quantity,
        unit: scanData.extracted.unit,
        unitPrice: scanData.extracted.unitPrice,
        totalRevenue: scanData.extracted.totalRevenue,
        buyerName: scanData.extracted.buyerName,
        saleDate: scanData.extracted.saleDate,
        paymentStatus: 'received',
        amountReceived: scanData.extracted.totalRevenue,
        notes: 'Confirmed and saved from Mandi auction slip',
        receiptUrl: scanData.receipt.url,
        receiptOriginalName: scanData.receipt.originalName,
        receiptMimeType: scanData.receipt.mimeType,
        receiptSize: scanData.receipt.size,
        ocrExtracted: true,
      }),
    });
    const saveData = await saveRes.json();
    console.log(`Save API Status: ${saveRes.status}, Sale ID: ${saveData.sale?._id}`);
    if (saveRes.status !== 201 || !saveData.sale?._id) {
      throw new Error('Save API failed');
    }
    createdSaleIds.push(saveData.sale._id);

    // 3. Strict Farmer Isolation check: Farmer B cannot access this sale or receipt
    console.log('\nStrict Farmer Isolation Verification:');
    const viewReceiptA = await fetch(`${BASE_URL}${scanData.receipt.url}?token=${encodeURIComponent(tokenA)}`);
    console.log(`  Farmer A View Receipt Status: ${viewReceiptA.status} (Expected 200)`);
    if (viewReceiptA.status !== 200) throw new Error('Farmer A receipt view failed');

    const viewReceiptB = await fetch(`${BASE_URL}${scanData.receipt.url}?token=${encodeURIComponent(tokenB)}`);
    console.log(`  Farmer B Cross-Access Status: ${viewReceiptB.status} (Expected 403)`);
    if (viewReceiptB.status !== 403) throw new Error('Farmer B was not blocked with 403!');

    console.log('✓ Strict Farmer isolation confirmed: Farmer B blocked from viewing Farmer A receipt!');

    console.log('\n================================================================================');
    console.log('   ALL 5 MULTI-LAYOUT SCANNING & AI EXTRACTION TESTS PASSED (100%)              ');
    console.log('================================================================================');
  } finally {
    // Cleanup created test sales and files
    if (createdSaleIds.length > 0) {
      await CropSale.deleteMany({ _id: { $in: createdSaleIds } });
    }
    for (const f of createdFiles) {
      try { fs.unlinkSync(f); } catch (e) {}
    }
    await mongoose.disconnect();
  }
}

runMultiLayoutTests().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:', err);
  process.exit(1);
});
