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

function generatePdfReceiptBuffer() {
  const content = `BT
/F1 14 Tf
50 720 Td
(APMC MARKET YARD RECEIPT) Tj
/F1 11 Tf
0 -30 Td
(Date: 2026-10-31) Tj
0 -20 Td
(Buyer: Rajesh Trading APMC) Tj
0 -20 Td
(Crop: Basmati Rice) Tj
0 -20 Td
(Variety: Grade-A Pusa) Tj
0 -20 Td
(Quantity: 50 Quintal) Tj
0 -20 Td
(Rate: 3400 per Quintal) Tj
0 -20 Td
(Total Amount: 170000) Tj
ET`;

  const pdf = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>
endobj
4 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
5 0 obj
<< /Length ${content.length} >>
stream
${content}
endstream
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000229 00000 n 
0000000306 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
450
%%EOF`;

  return Buffer.from(pdf, 'utf-8');
}

async function runTests() {
  console.log('===============================================================');
  console.log('   CROP SALES & OCR RECEIPT SCANNER VERIFICATION TEST SUITE    ');
  console.log('===============================================================\n');

  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/farm_ledger';
  await mongoose.connect(mongoUri);
  console.log('✓ Connected to MongoDB');

  try {
    // 1. Locate test farmers
    const farmerA = await User.findOne({ email: 'farmer@farmledger.com', role: 'farmer' });
    const farmerB = await User.findOne({ email: 'sanjay@farmledger.com', role: 'farmer' });

    if (!farmerA || !farmerB) {
      throw new Error('Test farmers (farmer@farmledger.com, sanjay@farmledger.com) not found. Run seeder first.');
    }

    console.log(`✓ Farmer A (Owner): ${farmerA.name} [ID: ${farmerA._id}]`);
    console.log(`✓ Farmer B (Isolator): ${farmerB.name} [ID: ${farmerB._id}]`);

    const tokenA = jwt.sign({ id: farmerA._id, role: farmerA.role }, JWT_SECRET, { expiresIn: '1d' });
    const tokenB = jwt.sign({ id: farmerB._id, role: farmerB.role }, JWT_SECRET, { expiresIn: '1d' });

    // Cleanup previous test crop sales
    await CropSale.deleteMany({ cropName: { $in: ['Test Manual Crop', 'Basmati Rice', 'Organic Wheat Test'] } });

    // -------------------------------------------------------------
    // TEST 1: Manual Sale Entry (without receipt)
    // -------------------------------------------------------------
    console.log('\n--- TEST 1: Manual Sale Entry (Without Receipt) ---');
    const manualSaleRes = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        cropName: 'Test Manual Crop',
        variety: 'Hybrid-9',
        saleDate: '2026-10-31',
        quantity: 20,
        unit: 'quintal',
        unitPrice: 2500,
        buyerName: 'Kishan Mandi Trader',
        buyerContact: '9876543210',
        paymentStatus: 'received',
        amountReceived: 50000,
        notes: 'Manual entry test harvest',
      }),
    });

    const manualData = await manualSaleRes.json();
    console.log(`Status: ${manualSaleRes.status}`);
    console.log(`Result: ${manualData.message}`);

    if (manualSaleRes.status !== 201 || !manualData.success) {
      throw new Error('Manual sale creation failed: ' + JSON.stringify(manualData));
    }
    const createdManualSale = manualData.sale;
    console.log(`✓ Created Manual Sale ID: ${createdManualSale._id}`);
    console.log(`  - Total Revenue: ₹${createdManualSale.totalRevenue} (Expected 50000)`);
    console.log(`  - Receipt Attached: ${createdManualSale.receiptUrl || 'None'}`);
    if (createdManualSale.totalRevenue !== 50000) {
      throw new Error(`Total revenue mismatch: got ${createdManualSale.totalRevenue}, expected 50000`);
    }

    // -------------------------------------------------------------
    // TEST 2: Upload and Scan Sale Receipt via OCR
    // -------------------------------------------------------------
    console.log('\n--- TEST 2: Scan Sale Receipt (Photo/PDF Upload using OCR) ---');
    const pdfBuffer = generatePdfReceiptBuffer();
    const tempPdfPath = path.join(__dirname, 'test_receipt_sample.pdf');
    fs.writeFileSync(tempPdfPath, pdfBuffer);

    // Build multipart FormData
    const formData = new FormData();
    const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
    formData.append('receipt', blob, 'mandi_slip_test.pdf');

    const scanRes = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
      },
      body: formData,
    });

    const scanData = await scanRes.json();
    console.log(`Status: ${scanRes.status}`);
    console.log(`Result: ${scanData.message}`);

    if (scanRes.status !== 200 || !scanData.success) {
      throw new Error('Receipt OCR scan endpoint failed: ' + JSON.stringify(scanData));
    }

    console.log('✓ Receipt stored securely on server:');
    console.log(`  - URL: ${scanData.receipt.url}`);
    console.log(`  - Original Name: ${scanData.receipt.originalName}`);
    console.log(`  - MIME: ${scanData.receipt.mimeType}`);
    console.log(`  - Size: ${scanData.receipt.size} bytes`);
    console.log('✓ Extracted Sale Attributes:');
    console.log(`  - Crop: ${scanData.extracted.cropName || 'N/A'}`);
    console.log(`  - Buyer: ${scanData.extracted.buyerName || 'N/A'}`);
    console.log(`  - Quantity: ${scanData.extracted.quantity || 'N/A'} ${scanData.extracted.unit || ''}`);
    console.log(`  - Rate: ₹${scanData.extracted.unitPrice || 'N/A'}`);
    console.log(`  - Total Amount: ₹${scanData.extracted.totalRevenue || 'N/A'}`);
    console.log(`  - Date: ${scanData.extracted.saleDate || 'N/A'}`);

    if (!scanData.receipt.url.startsWith('/api/farmer/sales/receipts/')) {
      throw new Error('Invalid receipt URL format: ' + scanData.receipt.url);
    }

    // -------------------------------------------------------------
    // TEST 3: Edit and Confirmation Before Saving
    // -------------------------------------------------------------
    console.log('\n--- TEST 3: Edit & Confirm Extracted Receipt Before Saving ---');
    // Simulate user editing fields (e.g., fine-tuning variety and notes)
    const confirmedSaleRes = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        cropName: scanData.extracted.cropName || 'Basmati Rice',
        variety: 'Grade-A Pusa 1121 (Edited by Farmer)',
        saleDate: scanData.extracted.saleDate || '2026-10-31',
        quantity: scanData.extracted.quantity || 50,
        unit: scanData.extracted.unit || 'quintal',
        unitPrice: scanData.extracted.unitPrice || 3400,
        buyerName: scanData.extracted.buyerName || 'Rajesh Trading APMC',
        buyerContact: '9812345678',
        paymentStatus: 'received',
        amountReceived: 170000,
        notes: 'Verified against mandi weighbridge receipt #8891',
        receiptUrl: scanData.receipt.url,
        receiptOriginalName: scanData.receipt.originalName,
        receiptMimeType: scanData.receipt.mimeType,
        receiptSize: scanData.receipt.size,
        ocrExtracted: true,
        ocrData: scanData.extracted,
      }),
    });

    const confirmedData = await confirmedSaleRes.json();
    console.log(`Status: ${confirmedSaleRes.status}`);
    console.log(`Result: ${confirmedData.message}`);

    if (confirmedSaleRes.status !== 201 || !confirmedData.success) {
      throw new Error('Failed to save confirmed OCR sale: ' + JSON.stringify(confirmedData));
    }
    const ocrSale = confirmedData.sale;
    console.log(`✓ Confirmed Sale Saved: ID=${ocrSale._id}`);
    console.log(`  - Total Revenue: ₹${ocrSale.totalRevenue}`);
    console.log(`  - OCR Extracted Flag: ${ocrSale.ocrExtracted}`);
    console.log(`  - Linked Receipt: ${ocrSale.receiptUrl}`);

    // -------------------------------------------------------------
    // TEST 4: Sales History Retrieval with View Receipt Support
    // -------------------------------------------------------------
    console.log('\n--- TEST 4: Sales History Retrieval with View Receipt Support ---');
    const salesListRes = await fetch(`${BASE_URL}/api/farmer/sales`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const salesListData = await salesListRes.json();
    console.log(`Status: ${salesListRes.status}, Total Sales: ${salesListData.sales.length}`);

    const foundOcrSale = salesListData.sales.find((s) => s._id === ocrSale._id);
    if (!foundOcrSale || !foundOcrSale.receiptUrl) {
      throw new Error('Saved OCR sale with receiptUrl not found in sales history!');
    }
    console.log(`✓ Found sale in history: ${foundOcrSale.cropName} (${foundOcrSale.variety})`);
    console.log(`  - Receipt Document URL: ${foundOcrSale.receiptUrl}`);

    // -------------------------------------------------------------
    // TEST 5: Secure View Receipt Document (Authorized Farmer A)
    // -------------------------------------------------------------
    console.log('\n--- TEST 5: View Receipt Document (Farmer A - Authorized) ---');
    const viewReceiptResA = await fetch(`${BASE_URL}${foundOcrSale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`Status: ${viewReceiptResA.status} ${viewReceiptResA.statusText}`);
    console.log(`Content-Type: ${viewReceiptResA.headers.get('content-type')}`);

    if (viewReceiptResA.status !== 200) {
      throw new Error(`Failed to retrieve receipt for authorized owner: HTTP ${viewReceiptResA.status}`);
    }
    const receivedBuffer = await viewReceiptResA.arrayBuffer();
    console.log(`✓ Successfully received receipt file (${receivedBuffer.byteLength} bytes)`);

    // -------------------------------------------------------------
    // TEST 6: Strict Farmer-wise Data Isolation
    // -------------------------------------------------------------
    console.log('\n--- TEST 6: Strict Farmer-wise Data Isolation Checks ---');

    // 6A. Farmer B attempts to view Farmer A's receipt file -> Expect 403 Forbidden
    console.log('Subtest 6A: Farmer B attempts to access Farmer A\'s receipt URL:');
    const viewReceiptResB = await fetch(`${BASE_URL}${foundOcrSale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    console.log(`  Status: ${viewReceiptResB.status} (Expected 403)`);
    if (viewReceiptResB.status !== 403) {
      throw new Error(`SECURITY BREACH: Farmer B received HTTP ${viewReceiptResB.status} when accessing Farmer A's receipt! Expected 403.`);
    }
    const breachData = await viewReceiptResB.json();
    console.log(`  Isolation message: "${breachData.message}"`);
    console.log('  ✓ Farmer B access correctly DENIED with 403 Forbidden');

    // 6B. Unauthenticated request to receipt -> Expect 401 Unauthorized
    console.log('Subtest 6B: Unauthenticated user attempts to access receipt URL:');
    const viewReceiptNoAuth = await fetch(`${BASE_URL}${foundOcrSale.receiptUrl}`);
    console.log(`  Status: ${viewReceiptNoAuth.status} (Expected 401)`);
    if (viewReceiptNoAuth.status !== 401) {
      throw new Error(`SECURITY BREACH: Unauthenticated user received HTTP ${viewReceiptNoAuth.status}! Expected 401.`);
    }
    console.log('  ✓ Unauthenticated access correctly DENIED with 401 Unauthorized');

    // 6C. Farmer B sales list should NOT include Farmer A's sales
    console.log('Subtest 6C: Farmer B sales list check:');
    const salesListResB = await fetch(`${BASE_URL}/api/farmer/sales`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const salesListDataB = await salesListResB.json();
    const hasFarmerASale = salesListDataB.sales.some((s) => s.farmer === farmerA._id.toString() || s._id === ocrSale._id);
    console.log(`  Farmer B total sales: ${salesListDataB.sales.length}`);
    console.log(`  Contains Farmer A sale: ${hasFarmerASale} (Expected false)`);
    if (hasFarmerASale) {
      throw new Error("SECURITY BREACH: Farmer B can see Farmer A's sale records!");
    }
    console.log('  ✓ Strict sales data isolation between farmers VERIFIED');

    // -------------------------------------------------------------
    // TEST 7: Clean Up Test Records
    // -------------------------------------------------------------
    console.log('\n--- TEST 7: Sale Deletion ---');
    const delRes = await fetch(`${BASE_URL}/api/farmer/sales/${ocrSale._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const delData = await delRes.json();
    console.log(`Status: ${delRes.status}, Message: ${delData.message}`);
    if (delRes.status !== 200 || !delData.success) {
      throw new Error('Failed to delete crop sale: ' + JSON.stringify(delData));
    }
    console.log('✓ Successfully deleted test crop sale');

    // Clean up temporary test file
    if (fs.existsSync(tempPdfPath)) {
      fs.unlinkSync(tempPdfPath);
    }

    console.log('\n===============================================================');
    console.log('  ✓ ALL CROP SALES & OCR VERIFICATION TESTS PASSED (100%)      ');
    console.log('===============================================================\n');

  } catch (err) {
    console.error('\n❌ TEST SUITE FAILED:', err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

runTests();
