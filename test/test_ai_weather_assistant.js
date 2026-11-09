const mongoose = require('mongoose');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const { getFarmerWeatherContext, formatWeatherExplanationMarathi } = require('../utils/weatherService');
const { processAssistantQuery } = require('../utils/llmAssistant');
const { processFarmerQuery } = require('../utils/marathiAssistant');

async function runTests() {
  console.log('=====================================================');
  console.log('Testing Marathi AI Assistant - Weather Understanding');
  console.log('=====================================================');

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('MONGODB_URI not found in environment');
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  console.log('✓ Connected to MongoDB');

  const farmer = await User.findOne({ role: 'farmer' });
  if (!farmer) {
    console.error('No farmer found in database');
    process.exit(1);
  }
  console.log(`✓ Using Farmer: ${farmer.name} (${farmer._id})`);

  // Test 1: Fetch Weather Context
  console.log('\n--- 1. Testing Weather Context Retrieval ---');
  const wContext = await getFarmerWeatherContext(farmer._id);
  console.log('Active Location:', wContext.activeLocation?.displayName || wContext.activeLocation?.name);
  console.log('Current Temp:', wContext.current?.temperature, '°C');
  console.log('Current Rain Prob:', wContext.current?.precipitationProbability, '%');
  console.log('Current Wind:', wContext.current?.windSpeed, 'km/h');
  console.log('Registered Crops:', wContext.registeredCrops?.map(c => c.cropName).join(', ') || 'None');

  if (wContext.current?.temperature === undefined) {
    throw new Error('Failed to fetch real weather data');
  }
  console.log('✓ Weather Context Successfully Retrieved!');

  // Test 2: Test Rule-Based Engine for all 6 queries
  console.log('\n--- 2. Testing Rule-Based Engine for all 6 Queries ---');
  const testQueries = [
    { q: 'मला हा आलेला हवामान अंदाज समजून सांग.', sub: 'general' },
    { q: 'आज पाऊस पडण्याची शक्यता किती आहे?', sub: 'rain' },
    { q: 'उद्याचे हवामान कसे असेल?', sub: 'tomorrow' },
    { q: 'आज तापमान किती आहे?', sub: 'temperature' },
    { q: 'या हवामानाचा माझ्या पिकावर काय परिणाम होऊ शकतो?', sub: 'crops' },
    { q: 'आज फवारणी करणे योग्य आहे का?', sub: 'spray' },
  ];

  for (const item of testQueries) {
    console.log(`\n[Query]: "${item.q}"`);
    const res = await processFarmerQuery(farmer._id, item.q, farmer, { weatherContext: wContext });
    if (!res.reply || res.reply.includes('साधन उपलब्ध नाही') || res.reply.includes('IMD')) {
      throw new Error(`Query failed or returned tool rejection: ${res.reply}`);
    }
    console.log(`[Intent]: ${res.intent}`);
    console.log(`[Reply Preview]:\n${res.reply.substring(0, 220)}...`);
    console.log(`[Speech Preview]: ${res.speechText}`);
    console.log('✓ Query handled cleanly by rule-based engine');
  }

  // Test 3: Test Full Assistant Pipeline (LLM or Tool-assisted Mode)
  console.log('\n--- 3. Testing Full Assistant Pipeline (processAssistantQuery) ---');
  const promptQuery = 'मला हा आलेला हवामान अंदाज समजून सांग';
  console.log(`[User Query]: "${promptQuery}"`);
  const assistantRes = await processAssistantQuery(farmer._id, promptQuery, farmer);
  
  console.log(`[Mode Used]: ${assistantRes.mode}`);
  console.log(`[Provider]: ${assistantRes.provider || 'N/A'}`);
  console.log(`[Model]: ${assistantRes.model || 'N/A'}`);
  console.log(`[Full Reply]:\n${assistantRes.reply}`);
  console.log(`[Speech Text]: ${assistantRes.speechText}`);

  if (assistantRes.reply.includes('साधन उपलब्ध नाही')) {
    throw new Error('Assistant still says it does not have a weather forecast tool!');
  }

  console.log('\n=====================================================');
  console.log('✓ ALL TESTS PASSED SUCCESSFULLY!');
  console.log('=====================================================');

  await mongoose.disconnect();
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test Failed:', err);
  process.exit(1);
});

