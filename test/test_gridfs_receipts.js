require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const connectDB = require('../config/db');
const User = require('../models/User');
const CropSale = require('../models/CropSale');
const { getGridFSBucket, findReceiptFile, BUCKET_NAME } = require('../utils/gridfs');
const { runReceiptMigration } = require('../scripts/migrate_receipts_to_gridfs');

const BASE_URL = 'http://localhost:5000';
const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_farm_ledger_jwt_key_2026_dev';

function generateToken(user) {
  return jwt.sign(
    { id: user._id.toString(), role: user.role || 'farmer' },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function createDummyPngBuffer() {
  // Minimal valid 1x1 PNG image buffer
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
    0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

function createDummyPdfBuffer(cropName = 'Wheat', total = '125000') {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n5 0 obj\n<< /Length 200 >>\nstream\nBT\n/F1 14 Tf\n50 750 Td\n(APMC Mandi GridFS Receipt) Tj\n0 -25 Td\n(Commodity: ${cropName}) Tj\n0 -25 Td\n(Quantity: 50 Quintal) Tj\n0 -25 Td\n(Rate: 2500 per Quintal) Tj\n0 -25 Td\n(Net Payable: Rs ${total}) Tj\n0 -25 Td\n(Buyer: Shri Ganesh Trading Co) Tj\n0 -25 Td\n(Date: 2026-10-31) Tj\nET\nendstream\nendobj\nxref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000214 00000 n \n0000000293 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n550\n%%EOF`
  );
}

async function runGridFSTests() {
  console.log('========================================================================');
  console.log('   MONGODB GRIDFS CROP SALES RECEIPTS VERIFICATION TEST SUITE           ');
  console.log('========================================================================\n');

  try {
    await connectDB();
    console.log('✓ Connected to MongoDB');

    // 1. Setup Test Farmers
    const farmers = await User.find({ role: 'farmer' }).limit(2);
    if (farmers.length < 2) {
      throw new Error('Test requires at least 2 farmers for cross-access isolation check');
    }
    const farmerA = farmers[0];
    const farmerB = farmers[1];
    const tokenA = generateToken(farmerA);
    const tokenB = generateToken(farmerB);

    console.log(`✓ Farmer A (Owner): ${farmerA.name} [ID: ${farmerA._id}]`);
    console.log(`✓ Farmer B (Isolator): ${farmerB.name} [ID: ${farmerB._id}]\n`);

    // 2. Direct GridFS Bucket Verification
    console.log('--- TEST 1: GridFS Bucket Initialization & Verification ---');
    const bucket = getGridFSBucket();
    if (!bucket || bucket.s.options.bucketName !== 'receipts') {
      throw new Error(`GridFS bucketName mismatch: expected 'receipts', got '${bucket?.s.options.bucketName}'`);
    }
    console.log(`✓ GridFS Bucket verified: bucketName='${bucket.s.options.bucketName}'\n`);

    // 3. Upload Receipt to GridFS via scan-receipt API
    console.log('--- TEST 2: Upload Receipt & Extract OCR (Stored in GridFS) ---');
    const pdfBuf = createDummyPdfBuffer('Mustard', '240000');
    const blob = new Blob([pdfBuf], { type: 'application/pdf' });
    const formData = new FormData();
    formData.append('receipt', blob, 'mustard_apmc_invoice.pdf');

    const scanRes = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
      },
      body: formData,
    });

    const scanJson = await scanRes.json();
    console.log(`Scan API Status: ${scanRes.status}`);
    if (scanRes.status !== 200 || !scanJson.success) {
      throw new Error('Failed to scan receipt: ' + JSON.stringify(scanJson));
    }

    const { receipt, extracted } = scanJson;
    console.log('Scan API Response Receipt Object:', receipt);
    console.log('Extracted Attributes:', {
      crop: extracted.cropName,
      qty: extracted.quantity,
      rate: extracted.unitPrice,
      total: extracted.totalRevenue,
      buyer: extracted.buyerName,
    });

    if (!receipt.fileId || !mongoose.Types.ObjectId.isValid(receipt.fileId)) {
      throw new Error('Expected receipt.fileId to be a valid MongoDB ObjectId');
    }

    // Verify file actually exists in GridFS receipts.files collection
    const gridFileDoc = await findReceiptFile(receipt.fileId);
    if (!gridFileDoc) {
      throw new Error(`GridFS document ${receipt.fileId} not found in '${BUCKET_NAME}.files'`);
    }
    console.log(`✓ GridFS file confirmed in '${BUCKET_NAME}.files': ID=${gridFileDoc._id}, size=${gridFileDoc.length} bytes`);
    console.log(`✓ Metadata farmerId: ${gridFileDoc.metadata?.farmerId} (Matches Farmer A: ${gridFileDoc.metadata?.farmerId?.toString() === farmerA._id.toString()})\n`);

    // 4. Save Confirmed CropSale with receiptFileId
    console.log('--- TEST 3: Save Confirmed CropSale with receiptFileId ---');
    const createRes = await fetch(`${BASE_URL}/api/farmer/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        cropName: extracted.cropName || 'Mustard',
        variety: 'Pusa Bold',
        quantity: extracted.quantity || 50,
        unit: 'quintal',
        unitPrice: extracted.unitPrice || 4800,
        totalRevenue: extracted.totalRevenue || 240000,
        buyerName: extracted.buyerName || 'Shri Ganesh Trading Co',
        saleDate: '2026-10-31',
        paymentStatus: 'received',
        amountReceived: extracted.totalRevenue || 240000,
        receiptUrl: receipt.url,
        receiptFileId: receipt.fileId,
        receiptOriginalName: receipt.originalName,
        receiptMimeType: receipt.mimeType,
        receiptSize: receipt.size,
        ocrExtracted: true,
      }),
    });

    const createJson = await createRes.json();
    console.log(`Create Sale Status: ${createRes.status}`);
    if (createRes.status !== 201 || !createJson.sale) {
      throw new Error('Failed to create sale: ' + JSON.stringify(createJson));
    }

    const savedSale = await CropSale.findById(createJson.sale._id);
    if (!savedSale || !savedSale.receiptFileId) {
      throw new Error('CropSale was not saved with receiptFileId');
    }
    console.log(`✓ Saved Sale ID: ${savedSale._id}`);
    console.log(`✓ Verified CropSale.receiptFileId: ${savedSale.receiptFileId} (Matches GridFS FileID)\n`);

    // 5. Preview GridFS Receipt
    console.log('--- TEST 4: Preview GridFS Receipt (Inline Streaming) ---');
    // 5A: Via Authorization header
    const previewResHeader = await fetch(`${BASE_URL}${savedSale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`Preview via Header Status: ${previewResHeader.status}`);
    const previewType = previewResHeader.headers.get('content-type');
    const previewDisp = previewResHeader.headers.get('content-disposition');
    console.log(`  Content-Type: ${previewType}`);
    console.log(`  Content-Disposition: ${previewDisp}`);
    if (previewResHeader.status !== 200 || !previewDisp.includes('inline')) {
      throw new Error('Preview streaming failed or Content-Disposition is not inline');
    }

    // 5B: Via ?token= query parameter
    const sep = savedSale.receiptUrl.includes('?') ? '&' : '?';
    const previewResQuery = await fetch(`${BASE_URL}${savedSale.receiptUrl}${sep}token=${encodeURIComponent(tokenA)}`);
    console.log(`Preview via Query Token Status: ${previewResQuery.status}`);
    if (previewResQuery.status !== 200) {
      throw new Error('Preview via ?token= query failed');
    }
    const previewBytes = await previewResQuery.arrayBuffer();
    console.log(`✓ Successfully streamed inline receipt preview (${previewBytes.byteLength} bytes)\n`);

    // 6. Download GridFS Receipt
    console.log('--- TEST 5: Download GridFS Receipt (Attachment Streaming) ---');
    const downloadRes = await fetch(`${BASE_URL}${savedSale.receiptUrl}${sep}download=1&token=${encodeURIComponent(tokenA)}`);
    console.log(`Download Status: ${downloadRes.status}`);
    const downloadDisp = downloadRes.headers.get('content-disposition');
    console.log(`  Content-Disposition: ${downloadDisp}`);
    if (downloadRes.status !== 200 || !downloadDisp.includes('attachment')) {
      throw new Error('Download streaming failed or Content-Disposition is not attachment');
    }
    const downloadBytes = await downloadRes.arrayBuffer();
    console.log(`✓ Successfully downloaded attachment stream (${downloadBytes.byteLength} bytes)\n`);

    // 7. Test Backward Compatibility: Legacy Local Disk Receipts
    console.log('--- TEST 6: Legacy Local Disk Receipts (Backward Compatibility) ---');
    const uploadDir = path.join(__dirname, '..', 'uploads', 'receipts');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

    const legacyFilename = `receipt_${farmerA._id}_${Date.now()}_legacy_disk_sample.png`;
    const legacyPath = path.join(uploadDir, legacyFilename);
    const dummyPng = createDummyPngBuffer();
    await fs.promises.writeFile(legacyPath, dummyPng);

    // Create a sale referencing the local disk file WITHOUT receiptFileId
    const legacySale = await CropSale.create({
      farmer: farmerA._id,
      cropName: 'Tomato',
      variety: 'Hybrid',
      quantity: 100,
      unit: 'crates',
      unitPrice: 400,
      totalRevenue: 40000,
      buyerName: 'Local Mandi Agent',
      saleDate: new Date(),
      paymentStatus: 'received',
      amountReceived: 40000,
      receiptUrl: `/api/farmer/sales/receipts/${legacyFilename}`,
      receiptFileId: null,
      receiptOriginalName: 'legacy_disk_sample.png',
      receiptMimeType: 'image/png',
      receiptSize: dummyPng.length,
    });
    console.log(`✓ Created legacy local CropSale: ID ${legacySale._id} (receiptFileId: null)`);

    // Attempt to view legacy local receipt before migration
    const legacyViewRes = await fetch(`${BASE_URL}${legacySale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`Legacy receipt view before migration Status: ${legacyViewRes.status}`);
    if (legacyViewRes.status !== 200) {
      throw new Error('Failed to view legacy disk receipt before migration');
    }
    console.log('✓ Successfully viewed legacy local disk receipt before migration\n');

    // 8. Execute Migration Script
    console.log('--- TEST 7: Migration Script Execution ---');
    const migrationResult = await runReceiptMigration();
    console.log('Migration execution result:', migrationResult);
    if (!migrationResult.success || migrationResult.migratedCount < 1) {
      throw new Error('Migration script did not migrate legacy receipt');
    }

    // Verify CropSale is now updated with receiptFileId
    const updatedLegacySale = await CropSale.findById(legacySale._id);
    if (!updatedLegacySale.receiptFileId) {
      throw new Error('Legacy sale receiptFileId was not updated after migration');
    }
    console.log(`✓ Legacy sale migrated! New receiptFileId: ${updatedLegacySale.receiptFileId}`);

    // Verify local disk file was NOT deleted
    if (!fs.existsSync(legacyPath)) {
      throw new Error('VIOLATION: Migration script deleted original local file! It must be preserved.');
    }
    console.log('✓ Verified original local file was NOT deleted (preserved on disk).');

    // Verify viewing migrated sale from GridFS
    const migratedViewRes = await fetch(`${BASE_URL}${updatedLegacySale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    console.log(`Migrated receipt view Status: ${migratedViewRes.status}`);
    if (migratedViewRes.status !== 200) {
      throw new Error('Failed to view receipt after migration to GridFS');
    }
    console.log('✓ Successfully viewed migrated receipt from GridFS!\n');

    // 9. Strict Farmer-Wise Access Control & Security Tests
    console.log('--- TEST 8: Strict Farmer-wise Access Control & Isolation ---');
    // Subtest 8A: Farmer B tries to access Farmer A's GridFS receipt
    const crossAccessRes = await fetch(`${BASE_URL}${savedSale.receiptUrl}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    console.log(`Subtest 8A: Farmer B cross-access to Farmer A receipt: ${crossAccessRes.status} (Expected 403)`);
    if (crossAccessRes.status !== 403) {
      throw new Error(`SECURITY VIOLATION: Expected 403 Forbidden for cross-access, got ${crossAccessRes.status}`);
    }

    // Subtest 8B: Farmer B tries to download Farmer A's receipt with token query param
    const crossDownloadRes = await fetch(`${BASE_URL}${savedSale.receiptUrl}${sep}download=1&token=${encodeURIComponent(tokenB)}`);
    console.log(`Subtest 8B: Farmer B cross-download with token: ${crossDownloadRes.status} (Expected 403)`);
    if (crossDownloadRes.status !== 403) {
      throw new Error(`SECURITY VIOLATION: Expected 403 Forbidden for cross-download, got ${crossDownloadRes.status}`);
    }

    // Subtest 8C: Unauthenticated request without token
    const unauthRes = await fetch(`${BASE_URL}${savedSale.receiptUrl}`);
    console.log(`Subtest 8C: Unauthenticated request without token: ${unauthRes.status} (Expected 401)`);
    if (unauthRes.status !== 401) {
      throw new Error(`SECURITY VIOLATION: Expected 401 Unauthorized for unauthenticated request, got ${unauthRes.status}`);
    }

    // Subtest 8D: Forged/invalid token
    const forgedRes = await fetch(`${BASE_URL}${savedSale.receiptUrl}${sep}token=invalid_forged_jwt_token_12345`);
    console.log(`Subtest 8D: Request with forged token: ${forgedRes.status} (Expected 401)`);
    if (forgedRes.status !== 401) {
      throw new Error(`SECURITY VIOLATION: Expected 401 Unauthorized for invalid token, got ${forgedRes.status}`);
    }
    console.log('✓ All 4 security isolation subtests passed with strict enforcement!\n');

    // 10. File Validation Tests
    console.log('--- TEST 9: File Type & Upload Validation ---');
    const exeBlob = new Blob([Buffer.from('MZ...fake executable')], { type: 'application/x-msdownload' });
    const invalidForm = new FormData();
    invalidForm.append('receipt', exeBlob, 'malicious.exe');

    const invalidRes = await fetch(`${BASE_URL}/api/farmer/sales/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: invalidForm,
    });
    console.log(`Invalid file type upload Status: ${invalidRes.status} (Expected 400)`);
    if (invalidRes.status !== 400) {
      throw new Error(`Expected 400 for invalid file type, got ${invalidRes.status}`);
    }
    console.log('✓ File type validation rejected disallowed MIME types!\n');

    // Clean up test database records
    await CropSale.findByIdAndDelete(savedSale._id);
    await CropSale.findByIdAndDelete(legacySale._id);
    console.log('✓ Cleaned up test database sales records.');

    console.log('========================================================================');
    console.log('   ALL 9 MONGODB GRIDFS RECEIPT TESTS PASSED (100%)                     ');
    console.log('========================================================================');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ TEST RUN FAILED:', err);
    process.exit(1);
  }
}

runGridFSTests();
