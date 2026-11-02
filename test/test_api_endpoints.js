const http = require('http');

async function login(email, password) {
  const res = await fetch('http://localhost:5000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function run() {
  console.log('--- 1. Farmer Login ---');
  const farmerLogin = await login('farmer@farmledger.com', 'password123');
  console.log('Farmer login status:', farmerLogin.status, 'role:', farmerLogin.data?.user?.role);
  const farmerToken = farmerLogin.data?.token;

  console.log('\n--- 2. Worker Login ---');
  const workerLogin = await login('ramesh@farmledger.com', 'password123');
  console.log('Worker login status:', workerLogin.status, 'role:', workerLogin.data?.user?.role);
  const workerToken = workerLogin.data?.token;

  console.log('\n--- 3. Worker attempts to access Farmer Crop Doctor history ---');
  const workerCropRes = await fetch('http://localhost:5000/api/farmer/crop-doctor/history', {
    headers: { 'Authorization': `Bearer ${workerToken}` }
  });
  console.log('Worker Crop Doctor History status:', workerCropRes.status);
  const workerCropData = await workerCropRes.json();
  console.log('Worker response body:', workerCropData);

  console.log('\n--- 4. Farmer accesses Crop Doctor history ---');
  const farmerCropRes = await fetch('http://localhost:5000/api/farmer/crop-doctor/history', {
    headers: { 'Authorization': `Bearer ${farmerToken}` }
  });
  console.log('Farmer Crop Doctor History status:', farmerCropRes.status);
  const farmerCropData = await farmerCropRes.json();
  console.log('Farmer history response:', farmerCropData);
}

run().catch(console.error);
