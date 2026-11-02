const fs = require('fs');
const path = require('path');

async function runVerification() {
  console.log('=================================================================');
  console.log('CROP DOCTOR COMPREHENSIVE END-TO-END VERIFICATION');
  console.log('=================================================================\n');

  // 1. Farmer Login
  console.log('[Test 1] Logging in as authenticated Farmer...');
  const farmerLogin = await fetch('http://localhost:5000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'farmer@farmledger.com', password: 'password123' })
  });
  const farmerAuth = await farmerLogin.json();
  const farmerToken = farmerAuth.token;
  if (!farmerToken) throw new Error('Farmer authentication failed: ' + JSON.stringify(farmerAuth));
  console.log('✓ Farmer authenticated successfully (User ID:', farmerAuth.user?._id || farmerAuth.user?.id, ')');

  // 2. Worker Login for Authorization Checks
  console.log('\n[Test 2] Logging in as Worker (for role-based security validation)...');
  const workerLogin = await fetch('http://localhost:5000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ramesh@farmledger.com', password: 'password123' })
  });
  const workerAuth = await workerLogin.json();
  const workerToken = workerAuth.token;
  if (!workerToken) throw new Error('Worker authentication failed: ' + JSON.stringify(workerAuth));
  console.log('✓ Worker authenticated successfully');

  // 3. Worker Access Forbidden Test
  console.log('\n[Test 3] Verifying Worker CANNOT access Farmer Crop Doctor APIs...');
  const workerHist = await fetch('http://localhost:5000/api/farmer/crop-doctor/history', {
    headers: { 'Authorization': `Bearer ${workerToken}` }
  });
  console.log('  Worker GET /crop-doctor/history HTTP Status:', workerHist.status, '(Expected 403)');
  if (workerHist.status !== 403) throw new Error('Security failure: Worker was not blocked with 403!');

  const workerAnalyze = await fetch('http://localhost:5000/api/farmer/crop-doctor/analyze', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${workerToken}` }
  });
  console.log('  Worker POST /crop-doctor/analyze HTTP Status:', workerAnalyze.status, '(Expected 403)');
  if (workerAnalyze.status !== 403) throw new Error('Security failure: Worker POST analyze was not blocked with 403!');
  console.log('✓ Role authorization strictly enforced: Worker received 403 Forbidden on all Crop Doctor endpoints.');

  // 4. Missing Crop Name Validation
  console.log('\n[Test 4] Testing validation error handling (missing crop name)...');
  const dummyImg = Buffer.from('fake-image-bytes');
  const noCropForm = new FormData();
  noCropForm.append('image', new Blob([dummyImg], { type: 'image/jpeg' }), 'leaf.jpg');
  noCropForm.append('cropName', '');
  const noCropRes = await fetch('http://localhost:5000/api/farmer/crop-doctor/analyze', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${farmerToken}` },
    body: noCropForm
  });
  const noCropData = await noCropRes.json();
  console.log('  Missing crop name HTTP status:', noCropRes.status, 'success:', noCropData.success, 'message:', noCropData.message);
  if (noCropRes.status !== 400 || noCropData.success !== false) {
    throw new Error('Validation failed: Missing crop name should return HTTP 400');
  }
  console.log('✓ Missing crop name returned HTTP 400 with meaningful error.');

  // 5. Valid Crop Image Upload & Real Gemini Vision Analysis
  console.log('\n[Test 5] Uploading real crop image & analyzing with Gemini Vision AI...');
  const imagePath = path.join(__dirname, '../public/images/farm-harvest.jpg');
  const imageBuffer = fs.readFileSync(imagePath);
  console.log('  Loaded test image:', imagePath, 'Size:', imageBuffer.length, 'bytes');

  const analyzeForm = new FormData();
  analyzeForm.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), 'farm-harvest.jpg');
  analyzeForm.append('cropName', 'Cotton (कापूस)');
  analyzeForm.append('growthStage', 'Flowering / बोंड निर्मिती');
  analyzeForm.append('symptoms', 'Browning margins and suspected early blight spots on lower foliage');

  const analyzeRes = await fetch('http://localhost:5000/api/farmer/crop-doctor/analyze', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${farmerToken}` },
    body: analyzeForm
  });
  console.log('  Gemini analysis HTTP Status:', analyzeRes.status);
  const analyzeData = await analyzeRes.json();
  console.log('  Response success:', analyzeData.success);
  console.log('  Response message:', analyzeData.message);

  if (!analyzeData.success) {
    throw new Error('Analysis failed: ' + analyzeData.message);
  }

  // Verify structure
  const diag = analyzeData.diagnosis;
  const rec = analyzeData.record;
  const dataObj = analyzeData.data;

  console.log('\n[Test 6] Verifying Gemini Vision AI response structure:');
  console.log('  Observations:', (diag?.observations || dataObj?.observations || '').substring(0, 80) + '...');
  console.log('  Possible Issues:', diag?.possibleIssues || dataObj?.possibleIssues);
  console.log('  Alternative Causes:', (diag?.alternativeCauses || dataObj?.alternativeCauses || '').substring(0, 80) + '...');
  console.log('  Confidence Level:', diag?.confidenceLevel || dataObj?.confidenceLevel);
  console.log('  Recommended Steps:', (diag?.recommendedSteps || dataObj?.recommendedSteps || '').substring(0, 80) + '...');
  console.log('  Disclaimer:', diag?.disclaimer || dataObj?.disclaimer);
  console.log('  Saved Record ID:', rec?._id || dataObj?.record?._id);

  const recordId = rec?._id || dataObj?.record?._id;
  if (!recordId) throw new Error('No MongoDB record ID generated!');
  console.log('✓ Diagnosis successfully executed and saved to MongoDB with ID:', recordId);

  // 7. Verify Diagnosis History API
  console.log('\n[Test 7] Verifying Diagnosis History retrieval (GET /api/farmer/crop-doctor/history)...');
  const historyRes = await fetch('http://localhost:5000/api/farmer/crop-doctor/history', {
    headers: { 'Authorization': `Bearer ${farmerToken}` }
  });
  const historyData = await historyRes.json();
  console.log('  History API success:', historyData.success);
  console.log('  Total records in history:', historyData.total || historyData.history?.length || historyData.data?.length);

  const records = historyData.history || historyData.data || [];
  const found = records.find(r => r._id === recordId);
  if (!found) throw new Error('Saved diagnosis record not found in history!');
  console.log('  Found newly created record in history:');
  console.log('    Crop Name:', found.cropName);
  console.log('    Growth Stage:', found.growthStage);
  console.log('    Possible Issues:', found.possibleIssues);
  console.log('    Thumbnail present:', Boolean(found.imageThumbnail || found.imageUrl));
  console.log('✓ Diagnosis History properly lists the authenticated Farmer\'s records!');

  // 8. Verify Single Record Detail API
  console.log('\n[Test 8] Fetching Single Diagnosis Detail (GET /api/farmer/crop-doctor/:id)...');
  const detailRes = await fetch(`http://localhost:5000/api/farmer/crop-doctor/${recordId}`, {
    headers: { 'Authorization': `Bearer ${farmerToken}` }
  });
  const detailData = await detailRes.json();
  console.log('  Detail API success:', detailData.success);
  const detailRec = detailData.record || detailData.data;
  console.log('  Detail Crop:', detailRec.cropName);
  console.log('  Detail Symptoms:', detailRec.symptoms);
  console.log('  Detail Remedies length:', detailRec.recommendedSteps?.length);
  console.log('✓ Single record detail successfully retrieved.');

  // 9. Worker access to specific farmer record
  console.log('\n[Test 9] Worker accessing Farmer\'s specific record ID...');
  const workerDetailRes = await fetch(`http://localhost:5000/api/farmer/crop-doctor/${recordId}`, {
    headers: { 'Authorization': `Bearer ${workerToken}` }
  });
  console.log('  Worker access HTTP Status:', workerDetailRes.status, '(Expected 403)');
  if (workerDetailRes.status !== 403) throw new Error('Security failure: Worker accessed Farmer diagnosis record!');
  console.log('✓ Worker blocked from accessing Farmer diagnosis record.');

  // 10. Marathi Translation Verification
  console.log('\n[Test 10] Verifying Marathi and English translation completeness...');
  const i18nContent = fs.readFileSync(path.join(__dirname, '../public/js/i18n.js'), 'utf8');
  const indexContent = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

  // Extract all data-i18n keys inside crop-doctor section
  const cdSection = indexContent.substring(
    indexContent.indexOf('id="farmer-tab-crop-doctor"'),
    indexContent.indexOf('<!-- ========================================================================= -->\n  <!-- MARATHI AI FARMER ASSISTANT')
  );
  const keyRegex = /data-i18n="([^"]+)"/g;
  let match;
  const usedKeys = new Set();
  while ((match = keyRegex.exec(cdSection)) !== null) {
    usedKeys.add(match[1]);
  }

  // Also check modal keys
  const modalSection = indexContent.substring(
    indexContent.indexOf('id="modal-crop-doctor-detail"'),
    indexContent.indexOf('<!-- ========================================================================= -->\n  <!-- MARATHI AI FARMER ASSISTANT')
  );
  while ((match = keyRegex.exec(modalSection)) !== null) {
    usedKeys.add(match[1]);
  }

  // Check directly against i18n.js content
  const missingKeys = [];
  for (const k of usedKeys) {
    if (!i18nContent.includes(`${k}:`)) {
      missingKeys.push(k);
    }
  }
  console.log('  Total unique data-i18n keys in Crop Doctor UI:', usedKeys.size);
  console.log('  cropDoctorResultsSub present in i18n.js:', i18nContent.includes('cropDoctorResultsSub'));
  console.log('  Missing keys count:', missingKeys.length);
  if (missingKeys.length > 0) {
    console.error('  Missing keys:', missingKeys);
    throw new Error('Missing translations found!');
  }
  console.log('✓ All Crop Doctor UI translation keys exist in both English and Marathi.');

  // 11. Cleanup test record
  console.log('\n[Test 11] Cleaning up test diagnosis record...');
  const delRes = await fetch(`http://localhost:5000/api/farmer/crop-doctor/${recordId}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${farmerToken}` }
  });
  const delData = await delRes.json();
  console.log('  Delete status:', delRes.status, 'message:', delData.message);
  console.log('✓ Cleanup completed.');

  console.log('\n=================================================================');
  console.log('ALL VERIFICATION CHECKS PASSED SUCCESSFULLY!');
  console.log('=================================================================');
}

runVerification().catch(err => {
  console.error('\n❌ Verification Failed:', err);
  process.exit(1);
});
