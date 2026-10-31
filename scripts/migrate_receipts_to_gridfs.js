require('dotenv').config();
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const CropSale = require('../models/CropSale');
const { uploadReceiptToGridFS, findReceiptFile, BUCKET_NAME } = require('../utils/gridfs');

/**
 * Migration Script: Migrate legacy local disk receipts to MongoDB GridFS 'receipts' bucket
 * - Scans all CropSale records with receiptUrl
 * - Uploads local disk files to GridFS bucket 'receipts'
 * - Updates CropSale with receiptFileId
 * - NEVER deletes original local disk files (preserves backward compatibility and safety)
 */
async function runReceiptMigration() {
  console.log('========================================================================');
  console.log('  CROP SALES: MIGRATE LOCAL RECEIPTS TO MONGODB GRIDFS (`receipts`)    ');
  console.log('========================================================================');

  try {
    await connectDB();
    console.log('✓ Connected to MongoDB');

    const uploadDir = path.join(__dirname, '..', 'uploads', 'receipts');
    console.log(`✓ Local receipt directory: ${uploadDir}`);

    const salesWithReceipts = await CropSale.find({
      receiptUrl: { $exists: true, $ne: '' },
    });

    console.log(`✓ Total CropSale records with receipts found: ${salesWithReceipts.length}`);

    let migratedCount = 0;
    let alreadyInGridFsCount = 0;
    let skippedMissingFileCount = 0;
    let errorCount = 0;

    for (const sale of salesWithReceipts) {
      const saleId = sale._id.toString();

      // Check if already has valid receiptFileId in GridFS
      if (sale.receiptFileId) {
        const existingGridFile = await findReceiptFile(sale.receiptFileId);
        if (existingGridFile) {
          alreadyInGridFsCount++;
          continue;
        }
      }

      // Check if receiptUrl already points to an ObjectId in GridFS
      const objectIdMatch = String(sale.receiptUrl).match(/\/receipts\/([a-f\d]{24})/i);
      if (objectIdMatch) {
        const gridDoc = await findReceiptFile(objectIdMatch[1]);
        if (gridDoc) {
          sale.receiptFileId = gridDoc._id;
          await sale.save();
          alreadyInGridFsCount++;
          continue;
        }
      }

      // Extract filename from receiptUrl
      const urlParts = sale.receiptUrl.split('/');
      const rawFilename = path.basename(decodeURIComponent(urlParts[urlParts.length - 1]));
      const localFilePath = path.join(uploadDir, rawFilename);

      if (!fs.existsSync(localFilePath)) {
        console.warn(`[Skip] Sale ${saleId}: Local file not found on disk (${rawFilename})`);
        skippedMissingFileCount++;
        continue;
      }

      try {
        const buffer = await fs.promises.readFile(localFilePath);
        const ext = path.extname(rawFilename).toLowerCase();
        const mimeTypes = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.gif': 'image/gif',
          '.pdf': 'application/pdf',
        };
        const mimeType = sale.receiptMimeType || mimeTypes[ext] || 'application/octet-stream';

        // Upload to GridFS
        const gridDoc = await uploadReceiptToGridFS({
          buffer,
          filename: rawFilename,
          mimetype: mimeType,
          farmerId: sale.farmer,
          originalName: sale.receiptOriginalName || rawFilename,
          size: buffer.length,
        });

        // Update CropSale record
        sale.receiptFileId = gridDoc._id;
        sale.receiptUrl = `/api/farmer/sales/receipts/${gridDoc._id}`;
        if (!sale.receiptSize || sale.receiptSize === 0) sale.receiptSize = buffer.length;
        if (!sale.receiptMimeType) sale.receiptMimeType = mimeType;

        await sale.save();
        migratedCount++;
        console.log(`✓ Migrated Sale ${saleId} (${sale.cropName}): GridFS FileID ${gridDoc._id} (local file preserved)`);
      } catch (uploadErr) {
        console.error(`✗ Error migrating receipt for Sale ${saleId}:`, uploadErr.message);
        errorCount++;
      }
    }

    console.log('------------------------------------------------------------------------');
    console.log('MIGRATION SUMMARY:');
    console.log(`  Total scanned with receipt:  ${salesWithReceipts.length}`);
    console.log(`  Successfully migrated:       ${migratedCount}`);
    console.log(`  Already in GridFS:           ${alreadyInGridFsCount}`);
    console.log(`  Missing local files (kept):  ${skippedMissingFileCount}`);
    console.log(`  Errors:                      ${errorCount}`);
    console.log('✓ Original local files retained: ZERO deleted.');
    console.log('========================================================================');

    return {
      success: true,
      migratedCount,
      alreadyInGridFsCount,
      skippedMissingFileCount,
      errorCount,
    };
  } catch (err) {
    console.error('Migration failed:', err);
    throw err;
  }
}

// Execute if run directly from CLI
if (require.main === module) {
  runReceiptMigration()
    .then(() => {
      console.log('Migration process completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Fatal migration error:', err);
      process.exit(1);
    });
}

module.exports = { runReceiptMigration };
