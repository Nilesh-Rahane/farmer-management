/**
 * Farm Ledger - Non-Destructive Farmer Data Export & Database Backup Utility
 * Exports strictly scoped JSON backups without modifying or deleting existing records.
 */
const Crop = require('../models/Crop');
const CropExpense = require('../models/CropExpense');
const CropSale = require('../models/CropSale');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const WorkerConnection = require('../models/WorkerConnection');
const FarmLocation = require('../models/FarmLocation');
const WeatherPreference = require('../models/WeatherPreference');

async function exportFarmerBackup(farmerId) {
  if (!farmerId) {
    throw new Error('farmerId is required for scoped backup export');
  }

  const [
    crops,
    expenses,
    sales,
    attendance,
    payments,
    workerConnections,
    farmLocations,
    weatherPreferences,
  ] = await Promise.all([
    Crop.find({ farmer: farmerId }).lean(),
    CropExpense.find({ farmer: farmerId }).lean(),
    CropSale.find({ farmer: farmerId }).lean(),
    Attendance.find({ farmer: farmerId }).lean(),
    Payment.find({ farmer: farmerId }).lean(),
    WorkerConnection.find({ farmer: farmerId }).lean(),
    FarmLocation.find({ farmer: farmerId }).lean(),
    WeatherPreference.findOne({ farmer: farmerId }).lean(),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    farmerId: farmerId.toString(),
    schemaVersion: '1.0',
    counts: {
      crops: crops.length,
      expenses: expenses.length,
      sales: sales.length,
      attendance: attendance.length,
      payments: payments.length,
      workerConnections: workerConnections.length,
      farmLocations: farmLocations.length,
    },
    data: {
      crops,
      expenses,
      sales,
      attendance,
      payments,
      workerConnections,
      farmLocations,
      weatherPreferences: weatherPreferences || null,
    },
  };
}

module.exports = { exportFarmerBackup };
