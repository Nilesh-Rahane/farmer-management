const mongoose = require('mongoose');
const { Readable } = require('stream');

const BUCKET_NAME = 'receipts';
const PROFILE_BUCKET_NAME = 'profile_photos';
let gridfsBucket = null;
let profileGridfsBucket = null;

/**
 * Get or initialize GridFSBucket instance with bucket name 'receipts'
 * @returns {mongoose.mongo.GridFSBucket}
 */
function getGridFSBucket() {
  if (!mongoose.connection || !mongoose.connection.db) {
    throw new Error('Database connection is not established yet');
  }
  if (!gridfsBucket || gridfsBucket.s.db !== mongoose.connection.db) {
    gridfsBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: BUCKET_NAME,
    });
  }
  return gridfsBucket;
}

function getProfilePhotoBucket() {
  if (!mongoose.connection || !mongoose.connection.db) {
    throw new Error('Database connection is not established yet');
  }
  if (!profileGridfsBucket || profileGridfsBucket.s.db !== mongoose.connection.db) {
    profileGridfsBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: PROFILE_BUCKET_NAME,
    });
  }
  return profileGridfsBucket;
}

/**
 * Upload a receipt file buffer into MongoDB GridFS bucket 'receipts'
 * @param {Object} options
 * @param {Buffer} options.buffer - File buffer
 * @param {string} [options.filename] - Target filename in GridFS
 * @param {string} options.mimetype - MIME type of the file
 * @param {string|mongoose.Types.ObjectId} options.farmerId - Owning farmer ID for strict data isolation
 * @param {string} [options.originalName] - Original filename submitted by user
 * @param {number} [options.size] - Size in bytes
 * @param {string} [options.fileHash] - SHA-256 hash of file
 * @returns {Promise<Object>} Stored GridFS file document
 */
async function uploadReceiptToGridFS({ buffer, filename, mimetype, farmerId, originalName, size, fileHash }) {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('Valid file buffer is required for GridFS upload');
  }

  const bucket = getGridFSBucket();
  const fileId = new mongoose.Types.ObjectId();
  const cleanOriginal = (originalName || filename || 'receipt').replace(/[^\w.-]/g, '_');
  const storedFilename = filename || `receipt_${farmerId}_${Date.now()}_${cleanOriginal}`;
  const cleanMime = mimetype || 'application/octet-stream';
  const fileSize = size !== undefined && size !== null ? Number(size) : buffer.length;

  const metadata = {
    farmerId: new mongoose.Types.ObjectId(farmerId),
    originalName: cleanOriginal,
    mimeType: cleanMime,
    size: fileSize,
    fileHash: fileHash || '',
    uploadedAt: new Date(),
  };

  return new Promise((resolve, reject) => {
    const readableStream = Readable.from(buffer);
    const uploadStream = bucket.openUploadStreamWithId(fileId, storedFilename, {
      contentType: cleanMime,
      metadata,
    });

    uploadStream.on('error', (err) => {
      reject(new Error('Failed to upload receipt to GridFS: ' + err.message));
    });

    uploadStream.on('finish', async (fileDoc) => {
      try {
        const found = await findReceiptFile(fileId);
        resolve(found || {
          _id: fileId,
          filename: storedFilename,
          contentType: cleanMime,
          length: fileSize,
          metadata,
        });
      } catch (e) {
        resolve({
          _id: fileId,
          filename: storedFilename,
          contentType: cleanMime,
          length: fileSize,
          metadata,
        });
      }
    });

    readableStream.pipe(uploadStream);
  });
}

/**
 * Find receipt file document in GridFS 'receipts.files' by ObjectId or filename
 * @param {string|mongoose.Types.ObjectId} identifier
 * @returns {Promise<Object|null>}
 */
async function findReceiptFile(identifier) {
  if (!identifier) return null;
  const filesColl = mongoose.connection.db.collection(`${BUCKET_NAME}.files`);

  if (mongoose.Types.ObjectId.isValid(identifier)) {
    const byId = await filesColl.findOne({ _id: new mongoose.Types.ObjectId(identifier) });
    if (byId) return byId;
  }

  // Also query by filename
  const byName = await filesColl.findOne({ filename: String(identifier) });
  return byName;
}

/**
 * Open download stream for GridFS file
 * @param {mongoose.Types.ObjectId|string} fileId
 * @returns {GridFSBucketReadStream}
 */
function openDownloadStream(fileId) {
  const bucket = getGridFSBucket();
  return bucket.openDownloadStream(new mongoose.Types.ObjectId(fileId));
}

/**
 * Read the entire contents of a GridFS file into a Buffer
 * @param {mongoose.Types.ObjectId|string} fileId
 * @returns {Promise<Buffer>}
 */
async function getReceiptBuffer(fileId) {
  const stream = openDownloadStream(fileId);
  const chunks = [];
  return new Promise((resolve, reject) => {
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('error', (err) => reject(err));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/**
 * Safely delete a file from GridFS 'receipts' bucket
 * @param {mongoose.Types.ObjectId|string} fileId
 * @returns {Promise<boolean>}
 */
async function deleteReceiptFile(fileId) {
  if (!fileId || !mongoose.Types.ObjectId.isValid(fileId)) return false;
  try {
    const bucket = getGridFSBucket();
    await bucket.delete(new mongoose.Types.ObjectId(fileId));
    return true;
  } catch (err) {
    console.warn(`[GridFS Delete Warning] Could not delete receipt ${fileId}:`, err.message);
    return false;
  }
}

async function uploadProfilePhotoToGridFS({ buffer, mimetype, farmerId, originalName, size }) {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('Valid image buffer is required for profile photo upload');
  }
  const bucket = getProfilePhotoBucket();
  const fileId = new mongoose.Types.ObjectId();
  const cleanOriginal = (originalName || 'profile_photo').replace(/[^\w.-]/g, '_');
  const storedFilename = `avatar_${farmerId}_${Date.now()}_${cleanOriginal}`;
  const cleanMime = mimetype || 'image/jpeg';
  const fileSize = size !== undefined && size !== null ? Number(size) : buffer.length;

  const metadata = {
    farmerId: new mongoose.Types.ObjectId(farmerId),
    type: 'profile_photo',
    originalName: cleanOriginal,
    mimeType: cleanMime,
    size: fileSize,
    uploadedAt: new Date(),
  };

  return new Promise((resolve, reject) => {
    const readableStream = Readable.from(buffer);
    const uploadStream = bucket.openUploadStreamWithId(fileId, storedFilename, {
      contentType: cleanMime,
      metadata,
    });
    uploadStream.on('error', (err) => {
      reject(new Error('Failed to upload profile photo to GridFS: ' + err.message));
    });
    uploadStream.on('finish', async () => {
      try {
        const found = await findProfilePhotoFile(fileId);
        resolve(found || { _id: fileId, filename: storedFilename, contentType: cleanMime, length: fileSize, metadata });
      } catch (e) {
        resolve({ _id: fileId, filename: storedFilename, contentType: cleanMime, length: fileSize, metadata });
      }
    });
    readableStream.pipe(uploadStream);
  });
}

async function findProfilePhotoFile(fileId) {
  if (!fileId || !mongoose.Types.ObjectId.isValid(fileId)) return null;
  const filesColl = mongoose.connection.db.collection(`${PROFILE_BUCKET_NAME}.files`);
  return await filesColl.findOne({ _id: new mongoose.Types.ObjectId(fileId) });
}

function openProfilePhotoStream(fileId) {
  const bucket = getProfilePhotoBucket();
  return bucket.openDownloadStream(new mongoose.Types.ObjectId(fileId));
}

async function deleteProfilePhotoFile(fileId) {
  if (!fileId || !mongoose.Types.ObjectId.isValid(fileId)) return false;
  try {
    const bucket = getProfilePhotoBucket();
    await bucket.delete(new mongoose.Types.ObjectId(fileId));
    return true;
  } catch (err) {
    console.warn(`[GridFS Delete Warning] Could not delete profile photo ${fileId}:`, err.message);
    return false;
  }
}

module.exports = {
  BUCKET_NAME,
  PROFILE_BUCKET_NAME,
  getGridFSBucket,
  uploadReceiptToGridFS,
  findReceiptFile,
  openDownloadStream,
  getReceiptBuffer,
  deleteReceiptFile,
  uploadProfilePhotoToGridFS,
  findProfilePhotoFile,
  openProfilePhotoStream,
  deleteProfilePhotoFile,
};
