const mongoose = require('mongoose');
const User = require('../models/User');
const WorkerConnection = require('../models/WorkerConnection');

/**
 * Ensures legacy workers with User.farmerId have a corresponding WorkerConnection document
 */
const syncLegacyConnections = async (farmerId = null) => {
  try {
    const query = { $or: [{ role: 'worker' }, { roles: 'worker' }], farmerId: { $ne: null } };
    if (farmerId) {
      query.farmerId = farmerId;
    }

    const legacyWorkers = await User.find(query).lean();
    if (!legacyWorkers || legacyWorkers.length === 0) return;

    for (const worker of legacyWorkers) {
      await WorkerConnection.findOneAndUpdate(
        { farmer: worker.farmerId, worker: worker._id },
        {
          $setOnInsert: {
            farmer: worker.farmerId,
            worker: worker._id,
            status: worker.status === 'inactive' ? 'revoked' : 'approved',
            dailyWageRate: worker.dailyWageRate || 500,
            specialization: worker.specialization || 'General Labor',
            isArchived: !!worker.isArchived,
            archivedAt: worker.archivedAt || null,
            archiveReason: worker.archiveReason || '',
            initiatedBy: 'farmer',
          },
        },
        { upsert: true, new: true }
      );
    }
  } catch (err) {
    console.error('Error syncing legacy worker connections:', err);
  }
};

/**
 * Checks if a worker has an approved and active connection with a farmer
 */
const isWorkerConnected = async (farmerId, workerId) => {
  if (!farmerId || !workerId) return false;

  const connection = await WorkerConnection.findOne({
    farmer: farmerId,
    worker: workerId,
    status: 'approved',
    isArchived: { $ne: true },
  });

  if (connection) return true;

  // Fallback to legacy User model if connection has not yet been migrated
  const user = await User.findOne({
    _id: workerId,
    farmerId: farmerId,
    $or: [{ role: 'worker' }, { roles: 'worker' }],
    isArchived: { $ne: true },
  });

  return !!user;
};

/**
 * Get specific connection between farmer and worker
 */
const getWorkerFarmConnection = async (farmerId, workerId) => {
  if (!farmerId || !workerId) return null;

  return await WorkerConnection.findOne({
    farmer: farmerId,
    worker: workerId,
  });
};

module.exports = {
  syncLegacyConnections,
  isWorkerConnected,
  getWorkerFarmConnection,
};
