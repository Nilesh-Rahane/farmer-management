const http = require('http');
const assert = require('assert');

function apiCall(path, method = 'GET', data = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(
      {
        hostname: 'localhost',
        port: 5000,
        path,
        method,
        headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('   Farm Ledger - Authentication System Test Suite   ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function record(desc, ok) {
    total++;
    if (ok) {
      passed++;
      console.log(`[PASS] ${desc}`);
    } else {
      console.error(`[FAIL] ${desc}`);
    }
  }

  // 1. Farmer login with valid credentials
  try {
    const res = await apiCall('/api/auth/login', 'POST', {
      email: 'farmer@farmledger.com',
      password: 'password123',
    });
    record(
      '1. Farmer login with valid credentials',
      res.status === 200 && res.data.success === true && res.data.user.role === 'farmer' && !!res.data.token
    );
  } catch (err) {
    record('1. Farmer login with valid credentials: ' + err.message, false);
  }

  // 2. Worker login with valid credentials
  try {
    const res = await apiCall('/api/auth/login', 'POST', {
      email: 'ramesh@farmledger.com',
      password: 'password123',
    });
    record(
      '2. Worker login with valid credentials',
      res.status === 200 && res.data.success === true && res.data.user.role === 'worker' && !!res.data.token
    );
  } catch (err) {
    record('2. Worker login with valid credentials: ' + err.message, false);
  }

  // 3. Invalid login and error messages
  try {
    const res = await apiCall('/api/auth/login', 'POST', {
      email: 'farmer@farmledger.com',
      password: 'incorrectPassword999',
    });
    record(
      '3. Invalid login returns 401 and error message',
      res.status === 401 && res.data.success === false && res.data.message.includes('Invalid')
    );
  } catch (err) {
    record('3. Invalid login: ' + err.message, false);
  }

  // 4. Farmer registration
  const uniqueId = Date.now();
  const testFarmerEmail = `testfarmer_${uniqueId}@farmledger.com`;
  const testPhone = `9822${String(uniqueId).slice(-6)}`;
  try {
    const res = await apiCall('/api/auth/register', 'POST', {
      name: 'Rameshwar Patil',
      email: testFarmerEmail,
      password: 'password123',
      confirmPassword: 'password123',
      phone: testPhone,
      role: 'farmer',
      farmName: 'Sahyadri Agro Estate',
      farmSizeAcres: 25,
      farmLocation: 'Nashik, Maharashtra',
      lang: 'mr',
    });
    record(
      '4. Farmer registration creates account and returns token',
      res.status === 201 && res.data.success === true && res.data.user.role === 'farmer' && !!res.data.token
    );
  } catch (err) {
    record('4. Farmer registration: ' + err.message, false);
  }

  // 5. Worker registration
  const testWorkerEmail = `testworker_${uniqueId}@farmledger.com`;
  const testWorkerPhone = `9922${String(uniqueId).slice(-6)}`;
  try {
    const res = await apiCall('/api/auth/register', 'POST', {
      name: 'Tukaram Shinde',
      email: testWorkerEmail,
      password: 'password123',
      confirmPassword: 'password123',
      phone: testWorkerPhone,
      role: 'worker',
      specialization: 'Irrigation & Pruning',
      lang: 'mr',
    });
    record(
      '5. Worker registration creates account and returns token',
      res.status === 201 && res.data.success === true && res.data.user.role === 'worker' && !!res.data.token
    );
  } catch (err) {
    record('5. Worker registration: ' + err.message, false);
  }

  // 6. Mobile number login verification (supports "Email Address / मोबाईल नंबर")
  try {
    const res = await apiCall('/api/auth/login', 'POST', {
      email: testPhone,
      password: 'password123',
    });
    record(
      '6. Login using mobile number identifier',
      res.status === 200 && res.data.success === true && res.data.user.email === testFarmerEmail
    );
  } catch (err) {
    record('6. Mobile number login: ' + err.message, false);
  }

  // 7. Google OAuth configuration endpoint
  try {
    const res = await apiCall('/api/auth/google/config', 'GET');
    record(
      '7. Google OAuth config endpoint operational',
      res.status === 200 && typeof res.data.clientId !== 'undefined'
    );
  } catch (err) {
    record('7. Google OAuth config endpoint: ' + err.message, false);
  }

  console.log(`\n====================================================`);
  console.log(`Test Result: ${passed}/${total} passed`);
  console.log(`====================================================`);

  if (passed === total) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runTests();
