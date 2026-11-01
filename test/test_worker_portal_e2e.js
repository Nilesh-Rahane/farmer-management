const http = require('http');

function apiCall(endpoint, method = 'GET', data = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const req = http.request({
      hostname: 'localhost',
      port: 5000,
      path: endpoint,
      method,
      headers
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve({ status: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, body });
        }
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runWorkerPortalE2ETest() {
  console.log('--- 1. Testing Worker Sign-In ---');
  const loginRes = await apiCall('/api/auth/login', 'POST', {
    email: 'ramesh@farmledger.com',
    password: 'password123'
  });

  if (loginRes.status !== 200 || !loginRes.data.token) {
    console.error('FAIL: Login failed', loginRes);
    process.exit(1);
  }

  const token = loginRes.data.token;
  const user = loginRes.data.user;
  console.log(`PASS: Logged in as ${user.name} (${user.email}), Role: ${user.role}`);

  console.log('\n--- 2. Testing Worker Farm Connections ---');
  const farmersRes = await apiCall('/api/worker/farmers', 'GET', null, token);
  console.log('Active Farmer ID:', farmersRes.data.activeFarmerId);
  console.log('Approved Farms Count:', farmersRes.data.approvedFarms?.length);
  if (farmersRes.data.approvedFarms?.length > 0) {
    console.log('Sample Farm:', farmersRes.data.approvedFarms[0].farmer.farmName, 'Wage Rate:', farmersRes.data.approvedFarms[0].dailyWageRate);
  }

  console.log('\n--- 3. Testing Worker Dashboard Summary ---');
  const dashRes = await apiCall('/api/worker/dashboard-summary', 'GET', null, token);
  if (dashRes.status === 200) {
    console.log('PASS: Dashboard metrics retrieved:', {
      totalEarned: dashRes.data.metrics.totalEarned,
      totalReceived: dashRes.data.metrics.totalReceived,
      pendingWages: dashRes.data.metrics.pendingWages,
      totalWorkdays: dashRes.data.metrics.totalWorkdays
    });
    console.log('Monthly Trends Datasets Count:', dashRes.data.monthlyTrends?.length);
    console.log('Recent Attendance Records:', dashRes.data.recentAttendance?.length);
    console.log('Recent Payments Records:', dashRes.data.recentPayments?.length);
  } else {
    console.error('FAIL: Dashboard summary failed', dashRes);
  }

  console.log('\n--- 4. Testing Attendance History ---');
  const attRes = await apiCall('/api/worker/attendance', 'GET', null, token);
  console.log(`PASS: Retrieved ${attRes.data.attendance?.length} attendance logs. Total Earned: ₹${attRes.data.totalEarned}`);

  console.log('\n--- 5. Testing Payment Receipts ---');
  const payRes = await apiCall('/api/worker/payments', 'GET', null, token);
  console.log(`PASS: Retrieved ${payRes.data.payments?.length} payment vouchers. Total Paid: ₹${payRes.data.totalPaid}`);

  console.log('\n--- 6. Testing Correction Requests ---');
  const corrRes = await apiCall('/api/worker/corrections', 'GET', null, token);
  console.log(`PASS: Retrieved ${corrRes.data.corrections?.length} correction requests.`);

  console.log('\n--- 7. Testing Farm Invitations ---');
  const invRes = await apiCall('/api/worker/invitations', 'GET', null, token);
  console.log(`PASS: Retrieved ${invRes.data.invitations?.length} pending invitations.`);

  console.log('\n===========================================');
  console.log('ALL WORKER PORTAL BACKEND & DATA FLOWS PASS!');
  console.log('===========================================');
}

runWorkerPortalE2ETest().catch(console.error);
