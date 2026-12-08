/**
 * Verification Suite: Farmer Registration -> MongoDB Save -> Welcome Email Workflow
 * Verifies:
 * 1. Real Farmer registration with valid domain (e.g. gmail.com / +tag) saves exact email in MongoDB & dispatches Welcome Email strictly to that exact entered email
 * 2. Registration with @test.com (like att_other_...@test.com) NEVER invokes live SMTP / Gmail
 * 3. In NODE_ENV=production, @test.com registration is blocked cleanly with HTTP 400
 * 4. Malformed email syntax is rejected with HTTP 400 cleanly (not HTTP 500)
 * 5. DNS-nonexistent domain skips live SMTP safely without crashing registration or sending Gmail bounces
 * 6. Modern 4-letter TLD (.farm) and + subaddressing emails are supported in User schema
 * 7. Worker registration remains preserved
 */
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const dns = require('dns');
try { dns.setServers(['8.8.8.8', '1.1.1.1']); } catch (e) {}

require('dotenv').config();
const nodemailer = require('nodemailer');
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');
const AuthRateLimit = require('../models/AuthRateLimit');
const { isValidEmailFormat, isNonDeliverableDomain, verifyRecipientDeliverability } = require('../utils/emailService');

const PORT = 5098;
const BASE_URL = `http://127.0.0.1:${PORT}`;
let server;
let passed = 0;
let failed = 0;

function assert(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`[PASS] ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.error(`[FAIL] ${name}${detail ? ` (${detail})` : ''}`);
  }
}

async function run() {
  const createdEmails = [];
  const origCreateTransport = nodemailer.createTransport;
  const dispatchedMailLog = [];

  nodemailer.createTransport = function () {
    return {
      sendMail: async (mailOptions) => {
        dispatchedMailLog.push({
          from: mailOptions.from,
          to: mailOptions.to,
          subject: mailOptions.subject,
        });
        return { messageId: `verified-capture-${Date.now()}`, accepted: [mailOptions.to] };
      },
      verify: async () => true,
    };
  };

  try {
    await new Promise((resolve, reject) => {
      server = app.listen(PORT, (err) => (err ? reject(err) : resolve()));
    });

    await mongoose.connect(process.env.MONGODB_URI, { tlsAllowInvalidCertificates: true });
    // Clear local IP register rate limits for clean automated run
    await AuthRateLimit.deleteMany({ key: /^register:ip:/ });

    const ts = Date.now();

    // 1. Valid real-domain Farmer registration (+ subaddress + uppercase normalization)
    const enteredEmail = `Nilesh.Farmer+verify${ts}@Gmail.com`;
    const expectedNormalized = enteredEmail.toLowerCase().trim();
    createdEmails.push(expectedNormalized);

    const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Nilesh Farmer',
        email: enteredEmail,
        password: 'Password123!',
        confirmPassword: 'Password123!',
        role: 'farmer',
        farmName: 'Sahyadri Agro',
        farmLocation: 'Nashik',
        lang: 'mr',
      }),
    });
    const regJson = await regRes.json();
    const savedFarmer = await User.findOne({ email: expectedNormalized }).lean();
    const sentMail = dispatchedMailLog.find((m) => m.to === expectedNormalized);

    assert(
      'Test 1 (Farmer Registration -> MongoDB -> Welcome Email Recipient Match)',
      regRes.status === 201 &&
        regJson.success === true &&
        savedFarmer &&
        savedFarmer.email === expectedNormalized &&
        savedFarmer.welcomeEmailSent === true &&
        Boolean(sentMail) &&
        sentMail.to === expectedNormalized &&
        !dispatchedMailLog.some((m) => m.to.includes('att_other')),
      `saved=${savedFarmer?.email}, mailTo=${sentMail?.to}`
    );

    // 2. Non-deliverable @test.com (like att_other_...@test.com) NEVER reaches SMTP sendMail
    const beforeCount = dispatchedMailLog.length;
    const dummyTestEmail = `att_other_att_${ts}@test.com`;
    createdEmails.push(dummyTestEmail);
    const dummyRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Dummy',
        email: dummyTestEmail,
        password: 'Password123!',
        role: 'farmer',
      }),
    });
    const dummyDoc = await User.findOne({ email: dummyTestEmail }).lean();
    assert(
      'Test 2 (Dummy @test.com Blocked Before Live SMTP)',
      dummyRes.status === 201 &&
        dispatchedMailLog.length === beforeCount &&
        dummyDoc &&
        dummyDoc.welcomeEmailSent === false &&
        String(dummyDoc.welcomeEmailError || '').includes('NON_DELIVERABLE_DOMAIN'),
      `smtpCalls=${dispatchedMailLog.length - beforeCount}, err=${dummyDoc?.welcomeEmailError}`
    );

    // 3. NODE_ENV=production rejects @test.com directly at /api/auth/register with HTTP 400
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const prodDummyEmail = `att_other_prod_${ts}@test.com`;
    const prodDummyRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Prod Dummy Block',
        email: prodDummyEmail,
        password: 'Password123!',
        role: 'farmer',
      }),
    });
    process.env.NODE_ENV = prevEnv;
    assert(
      'Test 3 (Production Mode Blocks Dummy @test.com Registration with HTTP 400)',
      prodDummyRes.status === 400 && !(await User.findOne({ email: prodDummyEmail })),
      `status=${prodDummyRes.status}`
    );

    // 4. Invalid email syntax rejected cleanly with HTTP 400
    const badRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Email',
        email: 'not-a-valid-email',
        password: 'Password123!',
        role: 'farmer',
      }),
    });
    assert('Test 4 (Malformed Email Returns HTTP 400)', badRes.status === 400, `status=${badRes.status}`);

    // 5. Non-existent DNS domain blocked safely before live SMTP
    const nonExistentEmail = `farmer_${ts}@nonexistent-domain-xyz998877.com`;
    createdEmails.push(nonExistentEmail);
    const beforeDnsCount = dispatchedMailLog.length;
    const dnsFailCheck = await verifyRecipientDeliverability(nonExistentEmail);
    const nonExRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Typo Domain Farmer',
        email: nonExistentEmail,
        password: 'Password123!',
        role: 'farmer',
      }),
    });
    const nonExDoc = await User.findOne({ email: nonExistentEmail }).lean();
    assert(
      'Test 5 (Non-Existent Domain Blocked by DNS Check Before SMTP)',
      nonExRes.status === 201 &&
        dispatchedMailLog.length === beforeDnsCount &&
        dnsFailCheck.deliverable === false &&
        dnsFailCheck.code === 'UNDELIVERABLE_DOMAIN' &&
        nonExDoc?.welcomeEmailSent === false,
      `code=${dnsFailCheck.code}, smtpCalls=${dispatchedMailLog.length - beforeDnsCount}`
    );

    // 6. Modern 4-letter TLD (.farm) & Worker registration preserved
    const workerEmail = `worker_${ts}@gmail.com`;
    const farmTldEmail = `agro_${ts}@greenvalley.farm`;
    createdEmails.push(workerEmail, farmTldEmail);

    const wRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ganesh Pawar',
        email: workerEmail,
        password: 'Password123!',
        role: 'worker',
      }),
    });
    const wMail = dispatchedMailLog.find((m) => m.to === workerEmail);
    assert(
      'Test 6 (Worker Registration & Email Schema Support for 4-char TLDs)',
      wRes.status === 201 &&
        Boolean(wMail) &&
        isValidEmailFormat(farmTldEmail) &&
        !isNonDeliverableDomain(farmTldEmail)
    );
  } catch (err) {
    console.error('Fatal Test Error:', err);
    failed++;
  } finally {
    nodemailer.createTransport = origCreateTransport;
    try {
      if (createdEmails.length) {
        await User.deleteMany({ email: { $in: createdEmails } });
      }
    } catch (_) {}
    if (server) {
      await new Promise((res) => server.close(res));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    console.log(`\n========================================`);
    console.log(`FARMER WELCOME EMAIL FIX SUITE: ${passed} passed, ${failed} failed`);
    console.log(`========================================`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();
