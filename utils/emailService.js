/**
 * Farm Ledger - Welcome Email Service
 * Supports English and Marathi localized templates, Gmail SMTP / standard SMTP,
 * idempotent dispatch, safe fallback logging, verification, and retry mechanisms.
 */

const dns = require('dns').promises;
const nodemailer = require('nodemailer');
const User = require('../models/User');

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NON_DELIVERABLE_DOMAINS = new Set([
  'test.com',
  'example.com',
  'example.org',
  'example.net',
  'testfarm.com',
  'testmail.com',
  'localhost',
  'invalid',
  'domain.com',
]);
const NON_DELIVERABLE_SUFFIXES = ['.test', '.example', '.invalid', '.local', '.localhost'];

const isValidEmailFormat = (email) => {
  if (!email || typeof email !== 'string') return false;
  return EMAIL_FORMAT_REGEX.test(email.trim().toLowerCase());
};

const getEmailDomain = (email) => {
  if (!email || typeof email !== 'string') return '';
  const atIdx = email.lastIndexOf('@');
  if (atIdx === -1) return '';
  return email.slice(atIdx + 1).trim().toLowerCase();
};

const isNonDeliverableDomain = (email) => {
  const domain = getEmailDomain(email);
  if (!domain) return true;
  if (NON_DELIVERABLE_DOMAINS.has(domain)) return true;
  return NON_DELIVERABLE_SUFFIXES.some((suffix) => domain.endsWith(suffix));
};

/**
 * Verifies recipient email syntax, blocks reserved/test domains, and performs
 * a fast non-blocking DNS MX/A check so live SMTP never fires guaranteed-bounce emails.
 */
const verifyRecipientDeliverability = async (rawEmail) => {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!isValidEmailFormat(email)) {
    return {
      deliverable: false,
      code: 'INVALID_EMAIL_FORMAT',
      reason: 'Recipient email address format is invalid.',
    };
  }

  const domain = getEmailDomain(email);
  if (isNonDeliverableDomain(email)) {
    return {
      deliverable: false,
      code: 'NON_DELIVERABLE_DOMAIN',
      reason: `Skipped live SMTP delivery for non-deliverable/test domain (${domain}).`,
    };
  }

  // Only run DNS MX check when a real SMTP transporter is configured
  const config = getSmtpConfig();
  if (!config.isConfigured) {
    return { deliverable: true, email };
  }

  try {
    const mxResult = await Promise.race([
      dns.resolveMx(domain),
      new Promise((resolve) => setTimeout(() => resolve({ dnsTimeout: true }), 2000)),
    ]);

    if (mxResult && mxResult.dnsTimeout) {
      return { deliverable: true, email };
    }
    if (Array.isArray(mxResult) && mxResult.length > 0) {
      return { deliverable: true, email };
    }
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'ENOTIMP') {
      // RFC 5321 fallback: check A record if no MX record exists
      try {
        const aRecords = await Promise.race([
          dns.resolve4(domain),
          new Promise((resolve) => setTimeout(() => resolve({ dnsTimeout: true }), 1500)),
        ]);
        if ((aRecords && aRecords.dnsTimeout) || (Array.isArray(aRecords) && aRecords.length > 0)) {
          return { deliverable: true, email };
        }
      } catch (aErr) {
        const aCode = aErr && aErr.code;
        if (aCode === 'ENOTFOUND' || aCode === 'ENODATA') {
          return {
            deliverable: false,
            code: 'UNDELIVERABLE_DOMAIN',
            reason: `Recipient domain "${domain}" has no valid MX or DNS mail records (${aCode}).`,
          };
        }
      }
    }
  }

  return { deliverable: true, email };
};

/**
 * Masks an email or username for safe logging without exposing credentials
 */
const maskEmail = (email) => {
  if (!email || typeof email !== 'string') return 'N/A';
  const parts = email.split('@');
  if (parts.length === 2) {
    const name = parts[0];
    const visible = name.slice(0, Math.min(2, name.length));
    return `${visible}***@${parts[1]}`;
  }
  return `${email.slice(0, 2)}***`;
};

/**
 * Resolves SMTP configuration from environment variables with robust defaults for Gmail
 */
const getSmtpConfig = () => {
  // Support standard SMTP and common Gmail-specific environment variable aliases
  const user = (process.env.SMTP_USER || process.env.GMAIL_USER || process.env.EMAIL_USER || '').trim();
  const rawPass = (process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || process.env.EMAIL_PASS || process.env.GMAIL_PASS || '').trim();
  // Strip spaces from 16-character Google App Passwords (e.g. "abcd efgh ijkl mnop" -> "abcdefghijklmnop")
  const pass = rawPass.replace(/\s+/g, '');

  let host = (process.env.SMTP_HOST || '').trim();
  if (!host && user && user.toLowerCase().endsWith('@gmail.com')) {
    host = 'smtp.gmail.com';
  }

  const port = Number(process.env.SMTP_PORT) || (process.env.SMTP_SECURE === 'true' ? 465 : (host === 'smtp.gmail.com' ? 465 : 587));
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return {
    user,
    pass,
    host,
    port,
    secure,
    isConfigured: Boolean(user && pass && host),
  };
};

/**
 * Creates and configures Nodemailer transport
 */
const createTransporter = () => {
  const config = getSmtpConfig();

  if (config.isConfigured) {
    const isGmail = config.host === 'smtp.gmail.com' || config.user.toLowerCase().endsWith('@gmail.com');
    if (isGmail) {
      return nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: config.user,
          pass: config.pass,
        },
        tls: {
          rejectUnauthorized: false,
        },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 5000,
      });
    }

    return nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure, // true for 465 (SSL), false for 587 (STARTTLS)
      auth: {
        user: config.user,
        pass: config.pass,
      },
      tls: {
        rejectUnauthorized: process.env.NODE_ENV === 'production',
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  // Development/Test mock transporter that safely logs to console
  return {
    isMock: true,
    sendMail: async (options) => {
      console.log('--------------------------------------------------');
      console.log(`[EmailService MOCK] Sending email to: ${options.to}`);
      console.log(`[EmailService MOCK] Subject: ${options.subject}`);
      console.log('--------------------------------------------------');
      return {
        messageId: `mock_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        accepted: [options.to],
      };
    },
    verify: async () => true,
  };
};

/**
 * Verifies transporter connection to SMTP host using transporter.verify()
 */
const verifyTransporter = async () => {
  const config = getSmtpConfig();

  if (!config.isConfigured) {
    return {
      success: false,
      configured: false,
      message: 'SMTP credentials (SMTP_USER/SMTP_PASS) not configured. Using safe mock transporter.',
    };
  }

  try {
    const transporter = createTransporter();
    if (transporter.isMock) {
      return { success: false, configured: false, message: 'Running with mock transporter.' };
    }

    await transporter.verify();
    console.log(`[EmailService] SMTP Connection verified successfully (${config.host}:${config.port}, secure=${config.secure}, user=${maskEmail(config.user)})`);
    return {
      success: true,
      configured: true,
      host: config.host,
      port: config.port,
      secure: config.secure,
      user: maskEmail(config.user),
      message: 'SMTP server is ready to deliver messages.',
    };
  } catch (error) {
    console.error(`[EmailService] SMTP Verification failed for ${config.host}:${config.port} (${maskEmail(config.user)}):`, error.message);
    return {
      success: false,
      configured: true,
      error: error.message,
      code: error.code || 'UNKNOWN',
    };
  }
};

/**
 * Returns safe diagnostic status without exposing passwords
 */
const getSmtpStatus = () => {
  const config = getSmtpConfig();
  return {
    configured: config.isConfigured,
    host: config.host || 'Not set (defaulting to smtp.gmail.com when user is gmail)',
    port: config.port,
    secure: config.secure,
    user: maskEmail(config.user),
    provider: config.host.includes('gmail') ? 'Gmail SMTP' : (config.isConfigured ? 'Custom SMTP' : 'Mock Transporter'),
  };
};

/**
 * Resolves appropriate sender address according to Gmail policies
 */
const getSenderAddress = (smtpUser) => {
  const envFrom = (process.env.EMAIL_FROM || '').trim();
  if (envFrom && !envFrom.includes('no-reply@farmledger.com')) {
    return envFrom;
  }
  // If authenticated with Gmail, use authenticated account as email with Farm Ledger display name
  if (smtpUser) {
    return `"Farm Ledger" <${smtpUser}>`;
  }
  return '"Farm Ledger" <no-reply@farmledger.com>';
};

/**
 * Generates responsive branded HTML email template in English or Marathi.
 * Designed with table-based layout and inline CSS for 100% compatibility across
 * Gmail, Apple Mail, Outlook, Android, iOS, and webmail clients.
 */
const buildWelcomeEmailTemplate = ({ name, email, role, lang = 'en' }) => {
  const isMr = lang === 'mr';
  const roleLabel = role === 'worker'
    ? (isMr ? 'शेती कामगार (Worker)' : 'Agricultural Worker')
    : (isMr ? 'शेतकरी प्रशासक (Farmer)' : 'Farm Owner / Farmer');

  const subject = isMr
    ? 'फार्म लेजर मध्ये आपले स्वागत आहे! 🌱'
    : 'Welcome to Farm Ledger! 🌱';

  const greeting = isMr ? `नमस्कार ${name},` : `Hello ${name},`;
  const welcomeText = isMr
    ? 'फार्म लेजर मध्ये आपले स्वागत आहे! आपण आमच्या कृषी व्यवस्थापन मंचावर जोडले गेल्याचा आम्हाला मनापासून आनंद आहे.'
    : "Welcome to Farm Ledger! We're happy to have you with us.";

  const introText = isMr
    ? 'फार्म लेजर हे आपल्या शेतीचे दैनंदिन कामकाज, कामगारांची हजेरी, शेती निविष्ठा खर्च आणि पीक विक्रीचे अचूक हिशोब ठेवण्यास मदत करते.'
    : 'Farm Ledger helps you easily manage daily farm activities, worker attendance, crop expenses, and harvest sales all in one unified system.';

  const feature1Title = isMr ? 'पीक नोंदी व शेती व्यवस्थापन' : 'Crop Records & Farm Management';
  const feature1Desc = isMr ? 'पेरणीपासून काढणीपर्यंतच्या सर्व नोंदी ठेवा' : 'Track crop life cycle, planting, and yield';

  const feature2Title = isMr ? 'कामगार हजेरी व मजुरी वाटप' : 'Worker Attendance & Wages';
  const feature2Desc = isMr ? 'दैनंदिन हजेरी आणि थेट मजुरी खात्याचे सुलभ वाटप' : 'Manage attendance, daily wage rates, and payouts';

  const feature3Title = isMr ? 'खर्च, विक्री व नफा-तोटा' : 'Expenses & Produce Sales';
  const feature3Desc = isMr ? 'खते, बियाणे, डिझेल खर्च व बाजार समिती विक्री' : 'Monitor input costs, mandi sales, and net farm profit';

  const ctaText = isMr ? 'फार्म लेजर डॅशबोर्ड उघडा →' : 'Open Farm Ledger Dashboard →';
  const closing = isMr ? 'यशस्वी आणि समृद्ध शेती! 🌾' : 'Happy Farming! 🌾';
  const footerText = isMr
    ? 'फार्म लेजर - आधुनिक शेतकरी व शेतमजूर व्यवस्थापन प्रणाली • सर्व हक्क राखीव'
    : 'Farm Ledger - Agricultural ERP & Wage Management System • All Rights Reserved';

  const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 5000}`;

  const html = `
<!DOCTYPE html>
<html lang="${isMr ? 'mr' : 'en'}">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f0fdf4; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;">
  <table border="0" cellpadding="0" cellspacing="0" width="100%" style="table-layout: fixed; background-color: #f0fdf4; padding: 32px 12px;">
    <tr>
      <td align="center">
        <!-- Main Email Container -->
        <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 30px rgba(6, 78, 59, 0.08); border: 1px solid #dcfce7;">
          
          <!-- Green Header Banner -->
          <tr>
            <td align="center" style="background: linear-gradient(135deg, #059669 0%, #047857 50%, #064e3b 100%); padding: 38px 24px 34px 24px; text-align: center;">
              <table border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td align="center">
                    <div style="font-size: 44px; line-height: 44px; margin-bottom: 10px; display: inline-block;">🌱</div>
                    <h1 style="color: #ffffff; font-size: 28px; font-weight: 800; margin: 0 0 6px 0; letter-spacing: -0.02em;">Farm Ledger</h1>
                    <p style="color: #a7f3d0; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.12em; margin: 0;">
                      ${isMr ? 'डिजिटल शेती व कामगार हिशोब प्रणाली' : 'Modern Farm Management System'}
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Email Body Content -->
          <tr>
            <td style="padding: 36px 32px 28px 32px;">
              
              <!-- Personalized Greeting -->
              <h2 style="color: #064e3b; font-size: 22px; font-weight: 800; margin: 0 0 14px 0; letter-spacing: -0.01em;">
                ${greeting}
              </h2>

              <!-- Welcome Paragraph -->
              <p style="color: #1e293b; font-size: 16px; line-height: 1.6; font-weight: 600; margin: 0 0 14px 0;">
                ${welcomeText}
              </p>

              <!-- Intro Description -->
              <p style="color: #475569; font-size: 14px; line-height: 1.65; margin: 0 0 20px 0;">
                ${introText}
              </p>

              <!-- Account Role Badge -->
              <table border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 26px;">
                <tr>
                  <td style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 50px; padding: 7px 18px;">
                    <span style="color: #065f46; font-size: 13px; font-weight: 700; display: inline-block;">
                      🌾 ${roleLabel} • ${email}
                    </span>
                  </td>
                </tr>
              </table>

              <!-- Highlights Section Card -->
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; margin-bottom: 28px; padding: 20px 18px;">
                <tr>
                  <td>
                    <p style="color: #059669; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; margin: 0 0 14px 0;">
                      ${isMr ? 'फार्म लेजर मुख्य वैशिष्ट्ये' : 'Farm Ledger Highlights'}
                    </p>

                    <!-- Feature 1 -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 12px;">
                      <tr>
                        <td valign="top" width="28" style="font-size: 18px; line-height: 22px;">🌾</td>
                        <td valign="top">
                          <p style="color: #0f172a; font-size: 14px; font-weight: 700; margin: 0;">${feature1Title}</p>
                          <p style="color: #64748b; font-size: 12px; margin: 2px 0 0 0; line-height: 1.4;">${feature1Desc}</p>
                        </td>
                      </tr>
                    </table>

                    <!-- Feature 2 -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 12px;">
                      <tr>
                        <td valign="top" width="28" style="font-size: 18px; line-height: 22px;">👥</td>
                        <td valign="top">
                          <p style="color: #0f172a; font-size: 14px; font-weight: 700; margin: 0;">${feature2Title}</p>
                          <p style="color: #64748b; font-size: 12px; margin: 2px 0 0 0; line-height: 1.4;">${feature2Desc}</p>
                        </td>
                      </tr>
                    </table>

                    <!-- Feature 3 -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%">
                      <tr>
                        <td valign="top" width="28" style="font-size: 18px; line-height: 22px;">📊</td>
                        <td valign="top">
                          <p style="color: #0f172a; font-size: 14px; font-weight: 700; margin: 0;">${feature3Title}</p>
                          <p style="color: #64748b; font-size: 12px; margin: 2px 0 0 0; line-height: 1.4;">${feature3Desc}</p>
                        </td>
                      </tr>
                    </table>

                  </td>
                </tr>
              </table>

              <!-- CTA Button -->
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 28px;">
                <tr>
                  <td align="center">
                    <a href="${appUrl}" target="_blank" style="display: inline-block; background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 12px; box-shadow: 0 4px 14px rgba(5, 150, 105, 0.35); text-align: center;">
                      ${ctaText}
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Friendly Closing -->
              <p style="color: #15803d; font-size: 18px; font-weight: 800; margin: 0 0 4px 0;">
                ${closing}
              </p>
              <p style="color: #64748b; font-size: 13px; font-weight: 600; margin: 0;">
                Team Farm Ledger
              </p>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 22px 32px; text-align: center;">
              <p style="color: #94a3b8; font-size: 12px; line-height: 1.5; margin: 0 0 6px 0;">
                ${footerText}
              </p>
              <p style="color: #cbd5e1; font-size: 11px; margin: 0;">
                ${isMr ? 'हा ईमेल स्वयंचलित आहे, कृपया थेट उत्तर देऊ नका.' : 'This is an automated welcome email. Please do not reply directly.'}
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = isMr
    ? `${greeting}\n\n${welcomeText}\n\n${introText}\n\n• ${feature1Title}: ${feature1Desc}\n• ${feature2Title}: ${feature2Desc}\n• ${feature3Title}: ${feature3Desc}\n\n${ctaText}: ${appUrl}\n\n${closing}\n\nTeam Farm Ledger\n${footerText}`
    : `${greeting}\n\n${welcomeText}\n\n${introText}\n\n• ${feature1Title}: ${feature1Desc}\n• ${feature2Title}: ${feature2Desc}\n• ${feature3Title}: ${feature3Desc}\n\n${ctaText}: ${appUrl}\n\n${closing}\n\nTeam Farm Ledger\n${footerText}`;

  return { subject, html, text };
};

/**
 * Sends a welcome email to a newly created user account.
 * Idempotent: checks welcomeEmailSent flag first to prevent duplicate emails.
 * Safe: catches and logs any transport errors without interrupting account registration.
 *
 * @param {Object} user - The mongoose User document or user object
 * @param {Object} options - Options including language { lang: 'en' | 'mr' }
 * @returns {Promise<{success: boolean, messageId?: string, alreadySent?: boolean, error?: string}>}
 */
const sendWelcomeEmail = async (user, options = {}) => {
  if (!user || !user.email) {
    return { success: false, code: 'NO_EMAIL', error: 'No user email provided' };
  }

  let recipientEmail = String(user.email).trim().toLowerCase();

  try {
    // 1. Check if user already received welcome email (Prevent duplicate emails!)
    if (user.welcomeEmailSent) {
      console.log(`[EmailService] User ${maskEmail(recipientEmail)} already received welcome email. Skipping.`);
      return { success: true, alreadySent: true, message: 'Welcome email was already sent.' };
    }

    // 2. Fetch fresh user from MongoDB when _id is provided so we strictly use the persisted registered email
    let userDoc = user;
    if (user._id) {
      const dbUser = typeof user.save === 'function' ? user : await User.findById(user._id);
      if (dbUser) {
        userDoc = dbUser;
        if (dbUser.email) {
          recipientEmail = String(dbUser.email).trim().toLowerCase();
        }
      }
    }
    if (userDoc && userDoc.welcomeEmailSent) {
      console.log(`[EmailService] User ${maskEmail(recipientEmail)} already marked as sent in DB. Skipping.`);
      return { success: true, alreadySent: true, message: 'Welcome email was already sent.' };
    }

    // 3. Validate email format and ensure recipient domain is deliverable before touching SMTP
    const deliverability = await verifyRecipientDeliverability(recipientEmail);
    if (!deliverability.deliverable) {
      console.warn(`[EmailService] Skipping welcome email for ${maskEmail(recipientEmail)}: ${deliverability.reason}`);
      try {
        if (userDoc && userDoc._id) {
          await User.findByIdAndUpdate(userDoc._id, {
            welcomeEmailSent: false,
            welcomeEmailError: `[${deliverability.code}] ${deliverability.reason}`,
          });
        }
      } catch (dbErr) {
        console.error('[EmailService] Failed to record validation skip in user doc:', dbErr.message);
      }
      return {
        success: false,
        skipped: true,
        code: deliverability.code,
        error: deliverability.reason,
      };
    }

    const lang = options.lang || 'en';
    const { subject, html, text } = buildWelcomeEmailTemplate({
      name: (userDoc && userDoc.name) || user.name || 'Farmer',
      email: recipientEmail,
      role: (userDoc && userDoc.role) || user.role || 'farmer',
      lang,
    });

    const config = getSmtpConfig();
    const transporter = createTransporter();
    const fromAddress = getSenderAddress(config.user);

    const mailOptions = {
      from: fromAddress,
      to: recipientEmail,
      subject,
      text,
      html,
    };

    console.log(`[EmailService] Delivering Welcome Email to ${maskEmail(recipientEmail)} using ${config.isConfigured ? `${config.host}:${config.port}` : 'Mock Transport'} (From: ${maskEmail(config.user || 'no-reply@farmledger.com')})...`);

    const info = await transporter.sendMail(mailOptions);
    console.log(`[EmailService] Welcome Email sent successfully to ${maskEmail(recipientEmail)}! Message ID: ${info.messageId}`);

    // 4. Mark as sent in database to prevent duplicates
    if (userDoc && typeof userDoc.save === 'function') {
      userDoc.welcomeEmailSent = true;
      userDoc.welcomeEmailSentAt = new Date();
      userDoc.welcomeEmailError = null;
      await userDoc.save();
    } else if (user._id) {
      await User.findByIdAndUpdate(user._id, {
        welcomeEmailSent: true,
        welcomeEmailSentAt: new Date(),
        welcomeEmailError: null,
      });
    }

    return {
      success: true,
      recipient: recipientEmail,
      messageId: info.messageId,
      message: 'Welcome email sent successfully.',
    };
  } catch (error) {
    console.error(`[EmailService] Failed to send welcome email to ${maskEmail(recipientEmail)}:`);
    console.error(`   - Error Message: ${error.message}`);
    console.error(`   - Error Code: ${error.code || 'N/A'}`);
    if (error.response) {
      console.error(`   - SMTP Server Response: ${error.response}`);
    }
    if (error.message.includes('534') || error.message.includes('Application-specific password')) {
      console.error('   [Google SMTP Notice] Google requires a 16-character App Password instead of your normal account password.');
    }

    // Record error in database safely without crashing registration
    try {
      if (user._id) {
        await User.findByIdAndUpdate(user._id, {
          welcomeEmailError: `${error.code ? `[${error.code}] ` : ''}${error.message}`,
        });
      }
    } catch (dbErr) {
      console.error('[EmailService] Failed to record email error in user doc:', dbErr.message);
    }

    return {
      success: false,
      error: error.message,
      code: error.code || null,
    };
  }
};

/**
 * Retries sending welcome email for an existing user whose email previously failed
 */
const resendWelcomeEmail = async (userIdOrEmail, options = {}) => {
  const query = typeof userIdOrEmail === 'string' && userIdOrEmail.includes('@')
    ? { email: userIdOrEmail.toLowerCase().trim() }
    : { _id: userIdOrEmail };

  const user = await User.findOne(query);
  if (!user) {
    return { success: false, error: 'User not found' };
  }

  // Force re-send by resetting flag
  user.welcomeEmailSent = false;
  return await sendWelcomeEmail(user, options);
};

/**
 * Builds HTML template for Weather Alert Email
 */
const buildWeatherAlertEmailTemplate = (farmer, alertData, locationName, isMarathi = true) => {
  const isSevere = alertData.severity === 'severe';
  const headerColor = isSevere ? '#dc2626' : '#15803d';
  const severityBadgeBg = isSevere ? '#fee2e2' : '#fef3c7';
  const severityBadgeText = isSevere ? '#b91c1c' : '#92400e';
  const severityLabel = isMarathi
    ? (isSevere ? 'अतिदक्षतेचा इशारा (Severe Alert)' : 'हवामान इशारा (Weather Warning)')
    : (isSevere ? 'Severe Alert' : 'Weather Warning');

  const loc = locationName || (isMarathi ? 'आपले शेत' : 'Your Farm');
  const title = isMarathi ? alertData.titleMr : alertData.titleEn;
  const message = isMarathi ? alertData.messageMr : alertData.messageEn;
  const precaution = isMarathi ? alertData.precautionMr : alertData.precautionEn;
  const dateStr = new Date().toLocaleString(isMarathi ? 'mr-IN' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return `
    <div style="font-family: 'Segoe UI', Tahoma, Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.06);">
      <div style="background: ${headerColor}; padding: 22px 24px; color: #ffffff;">
        <h2 style="margin: 0 0 6px 0; font-size: 20px; font-weight: 700;">${isMarathi ? '🌾 फार्म लेजर – हवामान इशारा' : '🌾 Farm Ledger – Weather Alert'}</h2>
        <p style="margin: 0; font-size: 13px; opacity: 0.95;">${isMarathi ? 'स्मार्ट शेती हवामान पूर्वसूचना' : 'Smart Agricultural Weather Warning'}</p>
      </div>
      
      <div style="padding: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
          <span style="display: inline-block; background: ${severityBadgeBg}; color: ${severityBadgeText}; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 9999px;">
            ${severityLabel}
          </span>
          <span style="font-size: 12px; color: #64748b;">${dateStr}</span>
        </div>

        <div style="background: #f8fafc; border-left: 4px solid ${headerColor}; padding: 14px 16px; border-radius: 6px; margin-bottom: 18px;">
          <h3 style="margin: 0 0 6px 0; font-size: 17px; color: #0f172a;">${title}</h3>
          <p style="margin: 0; font-size: 13px; color: #334155; font-weight: 600;">
            📍 ${isMarathi ? 'स्थान' : 'Location'}: ${loc}
          </p>
        </div>

        <div style="margin-bottom: 18px;">
          <h4 style="margin: 0 0 8px 0; font-size: 14px; color: #1e293b;">${isMarathi ? 'हवामान तपशील' : 'Weather Condition'}:</h4>
          <p style="margin: 0; font-size: 14px; color: #475569; line-height: 1.6;">${message}</p>
        </div>

        ${precaution ? `
        <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 14px 16px; margin-bottom: 22px;">
          <h4 style="margin: 0 0 6px 0; font-size: 13px; color: #065f46; font-weight: 700;">
            🛡️ ${isMarathi ? 'शेतीसाठी महत्त्वाची खबरदारी' : 'Recommended Farm Precautions'}:
          </h4>
          <p style="margin: 0; font-size: 13px; color: #047857; line-height: 1.5;">${precaution}</p>
        </div>
        ` : ''}

        <div style="text-align: center; margin-top: 24px; padding-top: 18px; border-top: 1px solid #f1f5f9;">
          <a href="https://farmledger.com/#weather" style="display: inline-block; background: #15803d; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 10px 22px; border-radius: 8px;">
            ${isMarathi ? 'तपशीलवार अंदाज पहा' : 'View Full Forecast'}
          </a>
        </div>
      </div>
      
      <div style="background: #f8fafc; padding: 14px; text-align: center; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0;">
        ${isMarathi ? 'हा संदेश आपल्या शेतजमिनीच्या सुरक्षिततेसाठी स्वयंचलित प्रणालीद्वारे पाठवला आहे.' : 'Automated message dispatched by Farm Ledger for your agricultural safety.'}
      </div>
    </div>
  `;
};

/**
 * Sends a Weather Alert email to the farmer
 */
const sendWeatherAlertEmail = async (farmer, alertData, locationName, isMarathi = true) => {
  const email = (farmer && farmer.email ? String(farmer.email).trim().toLowerCase() : '');
  if (!email) {
    return { success: false, skipped: true, reason: 'Farmer has no email registered' };
  }

  const deliverability = await verifyRecipientDeliverability(email);
  if (!deliverability.deliverable) {
    console.warn(`[EmailService] Skipping weather alert email for ${maskEmail(email)}: ${deliverability.reason}`);
    return { success: false, skipped: true, code: deliverability.code, reason: deliverability.reason };
  }

  const isSevere = alertData.severity === 'severe';
  const subjectPrefix = isSevere
    ? (isMarathi ? '⚠️ [अतिदक्षतेचा इशारा] ' : '⚠️ [Severe Alert] ')
    : (isMarathi ? '🌧️ [हवामान पूर्वसूचना] ' : '🌧️ [Weather Warning] ');
  const subject = `${subjectPrefix}${isMarathi ? alertData.titleMr : alertData.titleEn} (${locationName})`;

  const smtpConfig = getSmtpConfig();
  if (!smtpConfig.isConfigured) {
    console.log(`[EmailService:MOCK] Weather Alert Email to ${maskEmail(email)}: "${subject}"`);
    return {
      success: true,
      mock: true,
      email: maskEmail(email),
      subject,
      dispatchedAt: new Date().toISOString(),
    };
  }

  try {
    const transporter = createTransporter();
    const fromAddress = process.env.EMAIL_FROM || `"Farm Ledger" <${smtpConfig.user}>`;
    const html = buildWeatherAlertEmailTemplate(farmer, alertData, locationName, isMarathi);

    const info = await transporter.sendMail({
      from: fromAddress,
      to: email,
      subject,
      html,
    });

    console.log(`[EmailService] Weather alert email sent to ${maskEmail(email)} (ID: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.warn(`[EmailService] Failed to send weather alert email to ${maskEmail(email)}:`, err.message);
    return { success: false, error: err.message };
  }
};

/**
 * Builds branded HTML & plain-text email template for 6-digit Password Reset OTP
 */
const buildPasswordResetOtpTemplate = ({ name, email, role, otp, lang = 'en', expiresMinutes = 5 }) => {
  const isMr = lang === 'mr';
  const roleLabel = role === 'worker'
    ? (isMr ? 'कामगार पोर्टल (Worker)' : 'Worker Portal')
    : (isMr ? 'शेतकरी पोर्टल (Farmer)' : 'Farmer Portal');

  const subject = isMr
    ? `Farm Ledger - पासवर्ड रीसेट OTP: ${otp}`
    : `Farm Ledger - Your Password Reset OTP: ${otp}`;

  const greeting = isMr ? `नमस्कार ${name || 'वापरकर्ता'},` : `Hello ${name || 'User'},`;
  const heading = isMr ? 'पासवर्ड रीसेट पडताळणी कोड' : 'Password Reset Verification Code';
  const bodyMsg = isMr
    ? 'आपल्या Farm Ledger खात्याचा पासवर्ड रीसेट करण्याची विनंती प्राप्त झाली आहे. कृपया खालील ६-अंकी OTP कोड वापरा:'
    : 'We received a request to reset the password for your Farm Ledger account. Please use the 6-digit verification code below:';
  const expiryMsg = isMr
    ? `हा OTP फक्त ${expiresMinutes} मिनिटांसाठी वैध आहे.`
    : `This OTP expires in ${expiresMinutes} minutes.`;
  const securityWarning = isMr
    ? 'सुरक्षिततेची सूचना: हा OTP कोणाशीही शेअर करू नका. जर तुम्ही ही विनंती केली नसेल, तर कृपया हा ईमेल दुर्लक्षित करा.'
    : 'Security Notice: Never share this OTP with anyone. If you did not request a password reset, you can safely ignore this email.';
  const footerText = isMr
    ? 'फार्म लेजर - आधुनिक शेतकरी व शेतमजूर व्यवस्थापन प्रणाली'
    : 'Farm Ledger - Smart Agricultural Management System';

  const html = `
<!DOCTYPE html>
<html lang="${isMr ? 'mr' : 'en'}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f0fdf4; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
  <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #f0fdf4; padding: 28px 12px;">
    <tr>
      <td align="center">
        <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 540px; background-color: #ffffff; border-radius: 18px; overflow: hidden; box-shadow: 0 10px 28px rgba(6, 78, 59, 0.08); border: 1px solid #dcfce7;">
          <tr>
            <td align="center" style="background: linear-gradient(135deg, #15803d 0%, #059669 100%); padding: 28px 24px;">
              <div style="font-size: 36px; line-height: 36px; margin-bottom: 8px;">🔐</div>
              <h1 style="color: #ffffff; font-size: 24px; font-weight: 800; margin: 0 0 4px 0;">Farm Ledger</h1>
              <p style="color: #bbf7d0; font-size: 13px; font-weight: 600; margin: 0;">${heading}</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 30px 28px;">
              <h2 style="color: #064e3b; font-size: 19px; font-weight: 700; margin: 0 0 12px 0;">${greeting}</h2>
              <p style="color: #334155; font-size: 14px; line-height: 1.6; margin: 0 0 16px 0;">${bodyMsg}</p>

              <div style="margin-bottom: 14px;">
                <span style="display: inline-block; background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 50px; padding: 5px 14px; color: #065f46; font-size: 12px; font-weight: 700;">
                  🌾 ${roleLabel} • ${email}
                </span>
              </div>

              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin: 22px 0;">
                <tr>
                  <td align="center" style="background-color: #f8fafc; border: 2px dashed #16a34a; border-radius: 14px; padding: 20px;">
                    <span style="display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b; margin-bottom: 8px;">
                      ${isMr ? '६-अंकी पडताळणी OTP' : '6-DIGIT VERIFICATION OTP'}
                    </span>
                    <span style="font-family: 'Courier New', Courier, monospace; font-size: 34px; font-weight: 800; letter-spacing: 10px; color: #14532d; display: inline-block;">
                      ${otp}
                    </span>
                    <span style="display: block; margin-top: 10px; font-size: 12px; font-weight: 700; color: #dc2626;">
                      ⏱️ ${expiryMsg}
                    </span>
                  </td>
                </tr>
              </table>

              <div style="background-color: #fffbeb; border-left: 4px solid #f59e0b; border-radius: 6px; padding: 12px 14px;">
                <p style="color: #92400e; font-size: 12px; line-height: 1.5; margin: 0;">
                  ⚠️ ${securityWarning}
                </p>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 16px 24px; text-align: center;">
              <p style="color: #94a3b8; font-size: 11px; margin: 0;">${footerText}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = `${greeting}\n\n${bodyMsg}\n\nOTP: ${otp}\n${expiryMsg}\n(${roleLabel} - ${email})\n\n${securityWarning}\n\n${footerText}`;

  return { subject, html, text };
};

/**
 * Sends a real 6-digit Password Reset OTP email via configured SMTP.
 * Requires live SMTP configuration (never fakes OTP delivery).
 */
const sendPasswordResetOtpEmail = async (user, otp, options = {}) => {
  const email = user && user.email ? String(user.email).trim().toLowerCase() : '';
  if (!email) {
    return { success: false, error: 'Recipient email address is required' };
  }

  const deliverability = await verifyRecipientDeliverability(email);
  if (!deliverability.deliverable) {
    return {
      success: false,
      code: deliverability.code,
      error: deliverability.reason,
    };
  }

  const smtpConfig = getSmtpConfig();
  if (!smtpConfig.isConfigured) {
    console.error('[EmailService] Password Reset OTP cannot be sent: SMTP credentials are not configured.');
    return {
      success: false,
      notConfigured: true,
      error: 'Email service is not configured on the server. Please configure SMTP_USER and SMTP_PASS.',
    };
  }

  try {
    const transporter = createTransporter();
    if (transporter.isMock) {
      return {
        success: false,
        notConfigured: true,
        error: 'Email service is not configured on the server.',
      };
    }

    const lang = options.lang || 'en';
    const expiresMinutes = options.expiresMinutes || 5;
    const { subject, html, text } = buildPasswordResetOtpTemplate({
      name: user.name,
      email,
      role: user.role || 'farmer',
      otp,
      lang,
      expiresMinutes,
    });

    const fromAddress = getSenderAddress(smtpConfig.user);
    console.log(`[EmailService] Sending Password Reset OTP email to ${maskEmail(email)} via ${smtpConfig.host}:${smtpConfig.port}...`);

    const sendPromise = transporter.sendMail({
      from: fromAddress,
      to: email,
      subject,
      text,
      html,
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('SMTP email delivery timed out. Please try again.')), 12000)
    );

    const info = await Promise.race([sendPromise, timeoutPromise]);
    console.log(`[EmailService] Password Reset OTP sent to ${maskEmail(email)} (ID: ${info.messageId})`);

    return {
      success: true,
      messageId: info.messageId,
    };
  } catch (err) {
    console.error(`[EmailService] Failed to send Password Reset OTP to ${maskEmail(email)}:`, err.message);
    return {
      success: false,
      error: err.message || 'Failed to send OTP email',
    };
  }
};

module.exports = {
  sendWelcomeEmail,
  resendWelcomeEmail,
  buildWelcomeEmailTemplate,
  buildWeatherAlertEmailTemplate,
  sendWeatherAlertEmail,
  buildPasswordResetOtpTemplate,
  sendPasswordResetOtpEmail,
  createTransporter,
  verifyTransporter,
  getSmtpStatus,
  isValidEmailFormat,
  isNonDeliverableDomain,
  verifyRecipientDeliverability,
};
