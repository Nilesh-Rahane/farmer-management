/**
 * Farm Ledger - SMS Notification Service for Severe Weather Alerts
 * Dispatches critical SMS alerts to registered farmer mobile numbers.
 * Supports Marathi Unicode and English, with safe fallback mock logging
 * when external SMS credentials are not configured.
 */
require('dotenv').config();

/**
 * Formats a concise, urgent SMS message for a severe weather event
 */
function formatWeatherAlertSms(alertData, locationName, isMarathi = true) {
  const loc = locationName || (isMarathi ? 'आपले शेत' : 'Your Farm');
  const title = (isMarathi ? alertData.titleMr : alertData.titleEn) || 'Weather Alert';
  const precaution = (isMarathi ? (alertData.precautionMr || alertData.messageMr) : (alertData.precautionEn || alertData.messageEn)) || '';

  if (isMarathi) {
    return `[फार्म लेजर हवामान इशारा] ${loc}: ${title}। काळजी: ${precaution.slice(0, 100)}। सविस्तर माहितीसाठी farmledger.com पहा.`;
  }
  return `[Farm Ledger Weather Alert] ${loc}: ${title}. Precaution: ${precaution.slice(0, 100)}. Visit farmledger.com for details.`;
}

/**
 * Sends a severe weather SMS to a farmer's registered mobile number
 */
async function sendWeatherAlertSms(farmer, alertData, locationName, isMarathi = true) {
  const phone = (farmer && farmer.phone ? String(farmer.phone).trim() : '');
  if (!phone) {
    return {
      success: false,
      skipped: true,
      reason: 'No phone number registered for farmer',
    };
  }

  const messageText = formatWeatherAlertSms(alertData, locationName, isMarathi);

  // Check for external SMS gateway configuration (e.g. Fast2SMS / Twilio)
  const apiKey = process.env.FAST2SMS_API_KEY || process.env.SMS_API_KEY;
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = process.env.TWILIO_AUTH_TOKEN;
  const twilioPhone = process.env.TWILIO_PHONE_NUMBER;

  if (apiKey) {
    try {
      // Clean phone number: remove non-digits, keep last 10 digits for Indian numbers
      const cleanPhone = phone.replace(/\D/g, '').slice(-10);
      const response = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'q',
          message: messageText,
          language: isMarathi ? 'unicode' : 'english',
          flash: 0,
          numbers: cleanPhone,
        }),
      });
      const data = await response.json();
      console.log(`[SmsService] Fast2SMS dispatch to ${cleanPhone}:`, data.return ? 'SUCCESS' : data.message);
      return { success: Boolean(data.return), provider: 'fast2sms', data };
    } catch (err) {
      console.warn('[SmsService] Fast2SMS dispatch failed:', err.message);
      return { success: false, error: err.message };
    }
  }

  if (twilioSid && twilioToken && twilioPhone) {
    try {
      const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const params = new URLSearchParams({
        To: phone.startsWith('+') ? phone : `+91${phone.replace(/\D/g, '').slice(-10)}`,
        From: twilioPhone,
        Body: messageText,
      });

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        }
      );
      const data = await response.json();
      console.log(`[SmsService] Twilio dispatch to ${phone}:`, data.sid ? 'SUCCESS' : data.message);
      return { success: Boolean(data.sid), provider: 'twilio', sid: data.sid };
    } catch (err) {
      console.warn('[SmsService] Twilio dispatch failed:', err.message);
      return { success: false, error: err.message };
    }
  }

  // Safe fallback mock logging when external SMS API keys are not in environment
  console.log(`[SmsService:MOCK] Severe Weather SMS for ${farmer.name || 'Farmer'} (${phone}): "${messageText}"`);
  return {
    success: true,
    mock: true,
    phone,
    message: messageText,
    dispatchedAt: new Date().toISOString(),
  };
}

module.exports = {
  sendWeatherAlertSms,
  formatWeatherAlertSms,
};
