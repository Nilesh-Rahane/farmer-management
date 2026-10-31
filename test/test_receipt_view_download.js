const mongoose = require('mongoose');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const CropSale = require('../models/CropSale');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_key_change_in_production_998877';
const BASE_URL = 'http://localhost:5000';

async function verifyReceiptViewAndDownload() {
  console.log('========================================================================');
  console.log('   VERIFY CROP SALES RECEIPT VIEW & DOWNLOAD WITH STRICT ISOLATION     ');
  console.log('========================================================================\n');

  const mongoUri = process.env.MONGODB_URI;
  await mongoose.connect(mongoUri);
  console.log('✓ Connected to MongoDB');

  try {
    // 1. Locate test farmers
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });

    if (!farmerA || !farmerB) {
      throw new Error('Test farmers (farmer@farmledger.com, sanjay@farmledger.com) not found in database.');
    }

    console.log(`✓ Farmer A (Authorized Owner): ${farmerA.name} [ID: ${farmerA._id}]`);
    console.log(`✓ Farmer B (Unauthorized Cross-Farmer): ${farmerB.name} [ID: ${farmerB._id}]`);

    const tokenA = jwt.sign({ id: farmerA._id, role: farmerA.role }, JWT_SECRET, { expiresIn: '1d' });
    const tokenB = jwt.sign({ id: farmerB._id, role: farmerB.role }, JWT_SECRET, { expiresIn: '1d' });

    // 2. Ensure test receipt files exist in uploads/receipts
    const uploadDir = path.join(__dirname, '..', 'uploads', 'receipts');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    // A. Image receipt
    const imageFilename = `receipt_${farmerA._id}_${Date.now()}_test_mandi_receipt.png`;
    const imagePath = path.join(uploadDir, imageFilename);
    const pngSample = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    fs.writeFileSync(imagePath, pngSample);

    // B. PDF receipt
    const pdfFilename = `receipt_${farmerA._id}_${Date.now()}_test_invoice_slip.pdf`;
    const pdfPath = path.join(uploadDir, pdfFilename);
    const pdfSample = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n180\n%%EOF', 'utf-8');
    fs.writeFileSync(pdfPath, pdfSample);

    // 3. Create CropSale records in database for Farmer A
    const saleWithImage = await CropSale.create({
      farmer: farmerA._id,
      cropName: 'Alphonso Mango Export Grade',
      variety: 'Ratnagiri GI',
      saleDate: new Date('2026-10-25'),
      quantity: 50,
      unit: 'crates',
      unitPrice: 2800,
      totalRevenue: 140000,
      buyerName: 'Global Fresh Exporters APMC',
      buyerContact: '+91 98220 11223',
      paymentStatus: 'received',
      amountReceived: 140000,
      receiptUrl: `/api/farmer/sales/receipts/${imageFilename}`,
      receiptOriginalName: 'official_mandi_receipt.png',
      receiptMimeType: 'image/png',
      receiptSize: pngSample.length,
      notes: 'Sale with PNG image receipt document',
    });

    const saleWithPdf = await CropSale.create({
      farmer: farmerA._id,
      cropName: 'Basmati Rice Premium',
      variety: '1121 Extra Long',
      saleDate: new Date('2026-10-28'),
      quantity: 120,
      unit: 'quintal',
      unitPrice: 3850,
      totalRevenue: 462000,
      buyerName: 'Haryana Grain Corporation Mandi',
      buyerContact: '+91 94160 55667',
      paymentStatus: 'received',
      amountReceived: 462000,
      receiptUrl: `/api/farmer/sales/receipts/${pdfFilename}`,
      receiptOriginalName: 'apmc_tax_invoice.pdf',
      receiptMimeType: 'application/pdf',
      receiptSize: pdfSample.length,
      notes: 'Sale with PDF document invoice receipt',
    });

    console.log(`✓ Created test sale with Image receipt: ID ${saleWithImage._id}`);
    console.log(`✓ Created test sale with PDF receipt: ID ${saleWithPdf._id}`);

    // =========================================================================
    // TEST 1: VIEW RECEIPT - Image with Authorization Header
    // =========================================================================
    console.log('\n--- TEST 1: View Image Receipt via Authorization Header (Farmer A) ---');
    const viewImgHeaderRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`  Status: ${viewImgHeaderRes.status} (Expected 200)`);
    console.log(`  Content-Type: ${viewImgHeaderRes.headers.get('content-type')}`);
    console.log(`  Content-Disposition: ${viewImgHeaderRes.headers.get('content-disposition')}`);
    if (viewImgHeaderRes.status !== 200) {
      throw new Error(`Test 1 Failed: Expected 200, got ${viewImgHeaderRes.status}`);
    }
    const imgBuffer = await viewImgHeaderRes.arrayBuffer();
    if (imgBuffer.byteLength !== pngSample.length) {
      throw new Error(`Test 1 Failed: Byte length mismatch (${imgBuffer.byteLength} vs ${pngSample.length})`);
    }
    console.log('  ✓ Image preview via Bearer header rendered successfully!');

    // =========================================================================
    // TEST 2: VIEW RECEIPT - Image with Query Param Token (Browser img / tab)
    // =========================================================================
    console.log('\n--- TEST 2: View Image Receipt via Query Param ?token= (Farmer A) ---');
    const viewImgQueryRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}?token=${encodeURIComponent(tokenA)}`);
    console.log(`  Status: ${viewImgQueryRes.status} (Expected 200)`);
    console.log(`  Content-Type: ${viewImgQueryRes.headers.get('content-type')}`);
    if (viewImgQueryRes.status !== 200) {
      throw new Error(`Test 2 Failed: Expected 200, got ${viewImgQueryRes.status}`);
    }
    console.log('  ✓ Image preview via query param token rendered successfully!');

    // =========================================================================
    // TEST 3: VIEW RECEIPT - PDF with Query Param Token (Browser iframe / tab)
    // =========================================================================
    console.log('\n--- TEST 3: View PDF Receipt via Query Param ?token= (Farmer A) ---');
    const viewPdfQueryRes = await fetch(`${BASE_URL}${saleWithPdf.receiptUrl}?token=${encodeURIComponent(tokenA)}`);
    console.log(`  Status: ${viewPdfQueryRes.status} (Expected 200)`);
    console.log(`  Content-Type: ${viewPdfQueryRes.headers.get('content-type')}`);
    console.log(`  Content-Disposition: ${viewPdfQueryRes.headers.get('content-disposition')}`);
    if (viewPdfQueryRes.status !== 200) {
      throw new Error(`Test 3 Failed: Expected 200, got ${viewPdfQueryRes.status}`);
    }
    const pdfBuffer = await viewPdfQueryRes.arrayBuffer();
    if (pdfBuffer.byteLength !== pdfSample.length) {
      throw new Error(`Test 3 Failed: Byte length mismatch (${pdfBuffer.byteLength} vs ${pdfSample.length})`);
    }
    console.log('  ✓ PDF document preview rendered successfully!');

    // =========================================================================
    // TEST 4: DOWNLOAD RECEIPT - Image via ?download=1&token=
    // =========================================================================
    console.log('\n--- TEST 4: Download Image Receipt via ?download=1&token= (Farmer A) ---');
    const downloadImgRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}?download=1&token=${encodeURIComponent(tokenA)}`);
    console.log(`  Status: ${downloadImgRes.status} (Expected 200)`);
    const imgDisp = downloadImgRes.headers.get('content-disposition');
    console.log(`  Content-Disposition: ${imgDisp}`);
    if (downloadImgRes.status !== 200) {
      throw new Error(`Test 4 Failed: Expected 200, got ${downloadImgRes.status}`);
    }
    if (!imgDisp || !imgDisp.includes('attachment')) {
      throw new Error(`Test 4 Failed: Expected attachment disposition, got "${imgDisp}"`);
    }
    if (!imgDisp.includes('official_mandi_receipt.png')) {
      throw new Error(`Test 4 Failed: Expected filename in disposition to match originalName, got "${imgDisp}"`);
    }
    console.log('  ✓ Image download successfully served with Content-Disposition: attachment!');

    // =========================================================================
    // TEST 5: DOWNLOAD RECEIPT - PDF via ?download=1 and Bearer Header
    // =========================================================================
    console.log('\n--- TEST 5: Download PDF Receipt via ?download=1 & Bearer Header (Farmer A) ---');
    const downloadPdfRes = await fetch(`${BASE_URL}${saleWithPdf.receiptUrl}?download=1`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`  Status: ${downloadPdfRes.status} (Expected 200)`);
    const pdfDisp = downloadPdfRes.headers.get('content-disposition');
    console.log(`  Content-Disposition: ${pdfDisp}`);
    if (downloadPdfRes.status !== 200) {
      throw new Error(`Test 5 Failed: Expected 200, got ${downloadPdfRes.status}`);
    }
    if (!pdfDisp || !pdfDisp.includes('attachment') || !pdfDisp.includes('apmc_tax_invoice.pdf')) {
      throw new Error(`Test 5 Failed: Disposition mismatch: "${pdfDisp}"`);
    }
    console.log('  ✓ PDF download successfully served with Content-Disposition: attachment!');

    // =========================================================================
    // TEST 6: STRICT FARMER ISOLATION - Cross-Farmer Access Denied
    // =========================================================================
    console.log('\n--- TEST 6: Strict Farmer-wise Access Control Checks ---');

    // 6A: Farmer B attempts to view Farmer A's receipt with Bearer header
    console.log('Subtest 6A: Farmer B with Bearer header accessing Farmer A receipt:');
    const crossViewRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    console.log(`  Status: ${crossViewRes.status} (Expected 403)`);
    if (crossViewRes.status !== 403) {
      throw new Error(`SECURITY BREACH: Cross-farmer view got ${crossViewRes.status}, expected 403!`);
    }
    const crossViewData = await crossViewRes.json();
    console.log(`  Message: "${crossViewData.message}"`);
    console.log('  ✓ Cross-farmer view blocked with 403 Forbidden!');

    // 6B: Farmer B attempts to download Farmer A's receipt via ?download=1&token=
    console.log('Subtest 6B: Farmer B with ?download=1&token= accessing Farmer A receipt:');
    const crossDownRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}?download=1&token=${encodeURIComponent(tokenB)}`);
    console.log(`  Status: ${crossDownRes.status} (Expected 403)`);
    if (crossDownRes.status !== 403) {
      throw new Error(`SECURITY BREACH: Cross-farmer download got ${crossDownRes.status}, expected 403!`);
    }
    console.log('  ✓ Cross-farmer download blocked with 403 Forbidden!');

    // 6C: Unauthenticated access without token
    console.log('Subtest 6C: Unauthenticated request without token:');
    const noAuthRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}`);
    console.log(`  Status: ${noAuthRes.status} (Expected 401)`);
    if (noAuthRes.status !== 401) {
      throw new Error(`SECURITY BREACH: Unauthenticated access got ${noAuthRes.status}, expected 401!`);
    }
    console.log('  ✓ Unauthenticated access blocked with 401 Unauthorized!');

    // 6D: Invalid token request
    console.log('Subtest 6D: Request with forged/invalid token:');
    const invalidAuthRes = await fetch(`${BASE_URL}${saleWithImage.receiptUrl}?token=invalid.token.here`);
    console.log(`  Status: ${invalidAuthRes.status} (Expected 401)`);
    if (invalidAuthRes.status !== 401) {
      throw new Error(`SECURITY BREACH: Invalid token got ${invalidAuthRes.status}, expected 401!`);
    }
    console.log('  ✓ Invalid token blocked with 401 Unauthorized!');

    // =========================================================================
    // CLEANUP
    // =========================================================================
    await CropSale.deleteMany({ _id: { $in: [saleWithImage._id, saleWithPdf._id] } });
    try { fs.unlinkSync(imagePath); } catch (e) {}
    try { fs.unlinkSync(pdfPath); } catch (e) {}
    console.log('\n✓ Cleaned up test files and database records');

    console.log('\n========================================================================');
    console.log('   ALL 6 RECEIPT VIEW & DOWNLOAD SECURITY TESTS PASSED (100%)           ');
    console.log('========================================================================');
  } finally {
    await mongoose.disconnect();
  }
}

verifyReceiptViewAndDownload().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:', err);
  process.exit(1);
});
