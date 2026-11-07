const mongoose = require('mongoose');
require('dotenv').config();
const {
  fetchWeatherData,
  searchLocations,
  generateSmartAlerts,
  generateCropAdvisories,
} = require('../utils/weatherService');

async function test() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Testing weather fetch for Vaijapur (19.9267, 74.7275)...');
  const res = await fetchWeatherData(19.9267, 74.7275);
  console.log('Success!', {
    temp: res.current.temperatureC,
    feels: res.current.feelsLikeC,
    condEn: res.current.conditionEn,
    condMr: res.current.conditionMr,
    dailyCount: res.daily.length,
    cached: res.isCached,
  });

  console.log('Testing searchLocations("Baramati")...');
  const locs = await searchLocations('Baramati');
  console.log('Locations found:', locs.length, locs[0]);

  console.log('Testing Crop Advisories...');
  const fakeCrops = [
    { cropName: 'Onion', status: 'growing', sowingDate: new Date('2026-09-20') },
    { cropName: 'Soybean', status: 'harvested', sowingDate: new Date('2026-07-01') },
    { cropName: 'Sugarcane', status: 'growing', sowingDate: new Date('2026-07-15') },
  ];
  const advs = generateCropAdvisories(res, fakeCrops);
  console.log('Advisories generated:', advs.length);
  advs.forEach((a) =>
    console.log('Crop:', a.cropName, '| Title:', a.titleEn, '| TitleMR:', a.titleMr)
  );

  console.log('Weather service test completed successfully!');
  process.exit(0);
}

test().catch((e) => {
  console.error('Error in test:', e);
  process.exit(1);
});

