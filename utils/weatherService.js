const mongoose = require('mongoose');
const WeatherCache = require('../models/WeatherCache');
const WeatherAlert = require('../models/WeatherAlert');
const WeatherPreference = require('../models/WeatherPreference');
const FarmLocation = require('../models/FarmLocation');

/**
 * WMO Weather Interpretation Codes (WW)
 * Standard meteorological codes mapped to English, Marathi, and FontAwesome icons
 */
const WMO_CODES = {
  0: { en: 'Clear sky', mr: 'निरभ्र आकाश', icon: 'fas fa-sun', color: '#f59e0b' },
  1: { en: 'Mainly clear', mr: 'प्रामुख्याने निरभ्र', icon: 'fas fa-cloud-sun', color: '#f59e0b' },
  2: { en: 'Partly cloudy', mr: 'अंशतः ढगाळ', icon: 'fas fa-cloud-sun', color: '#0284c7' },
  3: { en: 'Overcast', mr: 'पूर्णपणे ढगाळ', icon: 'fas fa-cloud', color: '#64748b' },
  45: { en: 'Foggy', mr: 'धुके', icon: 'fas fa-smog', color: '#94a3b8' },
  48: { en: 'Depositing rime fog', mr: 'दाट धुके', icon: 'fas fa-smog', color: '#94a3b8' },
  51: { en: 'Light drizzle', mr: 'हलकी रिमझिम', icon: 'fas fa-cloud-rain', color: '#0284c7' },
  53: { en: 'Moderate drizzle', mr: 'मध्यम रिमझिम', icon: 'fas fa-cloud-rain', color: '#0284c7' },
  55: { en: 'Dense drizzle', mr: 'जोरदार रिमझिम', icon: 'fas fa-cloud-showers-heavy', color: '#0369a1' },
  56: { en: 'Light freezing drizzle', mr: 'अतिथंड रिमझिम', icon: 'fas fa-icicles', color: '#38bdf8' },
  57: { en: 'Dense freezing drizzle', mr: 'अतिथंड जोरदार रिमझिम', icon: 'fas fa-icicles', color: '#38bdf8' },
  61: { en: 'Slight rain', mr: 'हलका पाऊस', icon: 'fas fa-cloud-rain', color: '#0284c7' },
  63: { en: 'Moderate rain', mr: 'मध्यम पाऊस', icon: 'fas fa-cloud-showers-heavy', color: '#0369a1' },
  65: { en: 'Heavy rain', mr: 'मुसळधार पाऊस', icon: 'fas fa-cloud-showers-water', color: '#1d4ed8' },
  66: { en: 'Light freezing rain', mr: 'अतिथंड हलका पाऊस', icon: 'fas fa-cloud-meatball', color: '#38bdf8' },
  67: { en: 'Heavy freezing rain', mr: 'अतिथंड मुसळधार पाऊस', icon: 'fas fa-cloud-meatball', color: '#38bdf8' },
  71: { en: 'Slight snow fall', mr: 'हलकी बर्फवृष्टी', icon: 'fas fa-snowflake', color: '#38bdf8' },
  73: { en: 'Moderate snow fall', mr: 'मध्यम बर्फवृष्टी', icon: 'fas fa-snowflake', color: '#38bdf8' },
  75: { en: 'Heavy snow fall', mr: 'जोरदार बर्फवृष्टी', icon: 'fas fa-snowflake', color: '#38bdf8' },
  77: { en: 'Snow grains', mr: 'बर्फाचे कण', icon: 'fas fa-snowflake', color: '#38bdf8' },
  80: { en: 'Slight rain showers', mr: 'हलक्या पावसाच्या सरी', icon: 'fas fa-cloud-sun-rain', color: '#0284c7' },
  81: { en: 'Moderate rain showers', mr: 'मध्यम पावसाच्या सरी', icon: 'fas fa-cloud-sun-rain', color: '#0369a1' },
  82: { en: 'Violent rain showers', mr: 'जोरदार पावसाच्या सरी', icon: 'fas fa-cloud-showers-water', color: '#1d4ed8' },
  85: { en: 'Slight snow showers', mr: 'हलक्या बर्फाच्या सरी', icon: 'fas fa-snowflake', color: '#38bdf8' },
  86: { en: 'Heavy snow showers', mr: 'जोरदार बर्फाच्या सरी', icon: 'fas fa-snowflake', color: '#38bdf8' },
  95: { en: 'Thunderstorm', mr: 'वादळी पाऊस (मेघगर्जना)', icon: 'fas fa-cloud-bolt', color: '#dc2626' },
  96: { en: 'Thunderstorm with slight hail', mr: 'गारपिटीसह वादळी पाऊस', icon: 'fas fa-cloud-bolt', color: '#dc2626' },
  99: { en: 'Thunderstorm with heavy hail', mr: 'जोरदार गारपिटीसह वादळी पाऊस', icon: 'fas fa-cloud-bolt', color: '#b91c1c' },
};

/**
 * Degrees to Compass Direction helper (English & Marathi)
 */
function getCompassDirection(degrees) {
  const deg = (degrees % 360 + 360) % 360;
  const sectors = [
    { en: 'N', mr: 'उत्तर', min: 337.5, max: 360 },
    { en: 'N', mr: 'उत्तर', min: 0, max: 22.5 },
    { en: 'NE', mr: 'ईशान्य', min: 22.5, max: 67.5 },
    { en: 'E', mr: 'पूर्व', min: 67.5, max: 112.5 },
    { en: 'SE', mr: 'आग्नेय', min: 112.5, max: 157.5 },
    { en: 'S', mr: 'दक्षिण', min: 157.5, max: 202.5 },
    { en: 'SW', mr: 'नैऋत्य', min: 202.5, max: 247.5 },
    { en: 'W', mr: 'पश्चिम', min: 247.5, max: 292.5 },
    { en: 'NW', mr: 'वायव्य', min: 292.5, max: 337.5 },
  ];
  const found = sectors.find((s) => deg >= s.min && deg < s.max);
  return found || { en: 'N', mr: 'उत्तर' };
}

/**
 * Built-in directory of Maharashtra districts & talukas with known coordinates
 * Ensures fast, 100% reliable local lookups for agricultural locations.
 */
const MAHARASHTRA_DISTRICTS = [
  {
    name: 'Chhatrapati Sambhajinagar',
    nameMr: 'छत्रपती संभाजीनगर',
    lat: 19.8762,
    lon: 75.3433,
    talukas: [
      { name: 'Vaijapur', nameMr: 'वैजापूर', lat: 19.9267, lon: 74.7275 },
      { name: 'Gangapur', nameMr: 'गंगापूर', lat: 19.6983, lon: 75.0086 },
      { name: 'Paithan', nameMr: 'पैठण', lat: 19.4795, lon: 75.3853 },
      { name: 'Sillod', nameMr: 'सिल्लोड', lat: 20.3061, lon: 75.6517 },
      { name: 'Kannad', nameMr: 'कन्नड', lat: 20.2642, lon: 75.1328 },
      { name: 'Khuldabad', nameMr: 'खुलताबाद', lat: 20.0075, lon: 75.1873 },
      { name: 'Phulambri', nameMr: 'फुलंब्री', lat: 20.0886, lon: 75.4228 },
      { name: 'Soegaon', nameMr: 'सोयगाव', lat: 20.5367, lon: 75.4667 },
    ],
  },
  {
    name: 'Nashik',
    nameMr: 'नाशिक',
    lat: 19.9975,
    lon: 73.7898,
    talukas: [
      { name: 'Nashik', nameMr: 'नाशिक', lat: 19.9975, lon: 73.7898 },
      { name: 'Niphad', nameMr: 'निफाड', lat: 20.0753, lon: 74.1086 },
      { name: 'Sinnar', nameMr: 'सिन्नर', lat: 19.8458, lon: 74.0028 },
      { name: 'Dindori', nameMr: 'दिंडोरी', lat: 20.2036, lon: 73.8322 },
      { name: 'Malegaon', nameMr: 'मालेगाव', lat: 20.5539, lon: 74.5264 },
      { name: 'Yeola', nameMr: 'येवला', lat: 20.0381, lon: 74.4842 },
      { name: 'Baglan (Satana)', nameMr: 'बागलाण (सटाणा)', lat: 20.5914, lon: 74.2028 },
      { name: 'Chandwad', nameMr: 'चांदवड', lat: 20.3275, lon: 74.2408 },
      { name: 'Kalwan', nameMr: 'कळवण', lat: 20.4908, lon: 73.9986 },
      { name: 'Deola', nameMr: 'देवळा', lat: 20.5053, lon: 74.1953 },
      { name: 'Igatpuri', nameMr: 'इगतपुरी', lat: 19.6967, lon: 73.5583 },
      { name: 'Trimbakeshwar', nameMr: 'त्र्यंबकेश्वर', lat: 19.9328, lon: 73.5297 },
    ],
  },
  {
    name: 'Pune',
    nameMr: 'पुणे',
    lat: 18.5204,
    lon: 73.8567,
    talukas: [
      { name: 'Baramati', nameMr: 'बारामती', lat: 18.1517, lon: 74.5777 },
      { name: 'Haveli', nameMr: 'हवेली', lat: 18.5204, lon: 73.8567 },
      { name: 'Shirur', nameMr: 'शिरूर', lat: 18.8258, lon: 74.3789 },
      { name: 'Daund', nameMr: 'दौंड', lat: 18.4656, lon: 74.5828 },
      { name: 'Indapur', nameMr: 'इंदापूर', lat: 18.1158, lon: 75.0294 },
      { name: 'Junnar', nameMr: 'जुन्नर', lat: 19.2081, lon: 73.8767 },
      { name: 'Khed (Chakan)', nameMr: 'खेड (चाकण)', lat: 18.8503, lon: 73.8964 },
      { name: 'Ambegaon', nameMr: 'आंबेगाव', lat: 19.0433, lon: 73.9167 },
      { name: 'Maval', nameMr: 'मावळ', lat: 18.7564, lon: 73.6739 },
      { name: 'Purandar (Saswad)', nameMr: 'पुरंदर (सासवड)', lat: 18.3444, lon: 74.0308 },
    ],
  },
  {
    name: 'Ahmednagar',
    nameMr: 'अहिल्यानगर (अहमदनगर)',
    lat: 19.0952,
    lon: 74.7496,
    talukas: [
      { name: 'Sangamner', nameMr: 'संगमनेर', lat: 19.5767, lon: 74.2094 },
      { name: 'Rahata (Shirdi)', nameMr: 'राहाता (शिर्डी)', lat: 19.6731, lon: 74.4981 },
      { name: 'Kopargaon', nameMr: 'कोपरगाव', lat: 19.8914, lon: 74.4789 },
      { name: 'Shrirampur', nameMr: 'श्रीरामपूर', lat: 19.6192, lon: 74.6592 },
      { name: 'Nevasa', nameMr: 'नेवासा', lat: 19.5519, lon: 74.9214 },
      { name: 'Shevgaon', nameMr: 'शेवगाव', lat: 19.3456, lon: 75.3089 },
      { name: 'Parner', nameMr: 'पारनेर', lat: 19.0028, lon: 74.4419 },
      { name: 'Pathardi', nameMr: 'पाथर्डी', lat: 19.1764, lon: 75.1825 },
    ],
  },
  {
    name: 'Solapur',
    nameMr: 'सोलापूर',
    lat: 17.6599,
    lon: 75.9064,
    talukas: [
      { name: 'Pandharpur', nameMr: 'पंढरपूर', lat: 17.6778, lon: 75.3283 },
      { name: 'Barshi', nameMr: 'बार्शी', lat: 18.2325, lon: 75.6942 },
      { name: 'Karmala', nameMr: 'करमाळा', lat: 18.4117, lon: 75.1972 },
      { name: 'Malshiras', nameMr: 'माळशिरस', lat: 17.8483, lon: 74.9656 },
      { name: 'Madha', nameMr: 'माढा', lat: 18.0319, lon: 75.5217 },
      { name: 'Sangola', nameMr: 'सांगोला', lat: 17.4361, lon: 75.1953 },
      { name: 'Mangalwedha', nameMr: 'मंगळवेढा', lat: 17.5117, lon: 75.4417 },
    ],
  },
  {
    name: 'Satara',
    nameMr: 'सातारा',
    lat: 17.6805,
    lon: 73.9933,
    talukas: [
      { name: 'Karad', nameMr: 'कराड', lat: 17.2889, lon: 74.1844 },
      { name: 'Phaltan', nameMr: 'फलटण', lat: 17.9897, lon: 74.4336 },
      { name: 'Wai', nameMr: 'वाई', lat: 17.9497, lon: 73.8925 },
      { name: 'Koregaon', nameMr: 'कोरेगाव', lat: 17.6978, lon: 74.1683 },
      { name: 'Khandala', nameMr: 'खंडाळा', lat: 18.0567, lon: 74.0256 },
    ],
  },
  {
    name: 'Kolhapur',
    nameMr: 'कोल्हापूर',
    lat: 16.705,
    lon: 74.2433,
    talukas: [
      { name: 'Karveer', nameMr: 'करवीर', lat: 16.705, lon: 74.2433 },
      { name: 'Hatkanangle', nameMr: 'हातकणंगले', lat: 16.7467, lon: 74.4442 },
      { name: 'Shirol', nameMr: 'शिरोळ', lat: 16.7214, lon: 74.6014 },
      { name: 'Radhanagari', nameMr: 'राधानगरी', lat: 16.4172, lon: 74.0044 },
      { name: 'Kagal', nameMr: 'कागल', lat: 16.5778, lon: 74.3167 },
    ],
  },
  {
    name: 'Sangli',
    nameMr: 'सांगली',
    lat: 16.8524,
    lon: 74.5815,
    talukas: [
      { name: 'Miraj', nameMr: 'मिरज', lat: 16.8286, lon: 74.6467 },
      { name: 'Tasgaon', nameMr: 'तासगाव', lat: 17.0347, lon: 74.6028 },
      { name: 'Walwa (Islampur)', nameMr: 'वाळवा (इस्लामपूर)', lat: 17.0494, lon: 74.2636 },
      { name: 'Jat', nameMr: 'जत', lat: 17.0442, lon: 75.3283 },
      { name: 'Khanapur (Vita)', nameMr: 'खानापूर (विटा)', lat: 17.2731, lon: 74.5369 },
    ],
  },
  {
    name: 'Jalgaon',
    nameMr: 'जळगाव',
    lat: 21.0077,
    lon: 75.5626,
    talukas: [
      { name: 'Jalgaon', nameMr: 'जळगाव', lat: 21.0077, lon: 75.5626 },
      { name: 'Bhusawal', nameMr: 'भुसावळ', lat: 21.0475, lon: 75.7958 },
      { name: 'Raver', nameMr: 'रावेर', lat: 21.2483, lon: 76.0306 },
      { name: 'Chopda', nameMr: 'चोपडा', lat: 21.2503, lon: 75.2975 },
      { name: 'Pachora', nameMr: 'पाचोरा', lat: 20.6692, lon: 75.3528 },
      { name: 'Amalner', nameMr: 'अमळनेर', lat: 21.0461, lon: 75.0617 },
      { name: 'Jamner', nameMr: 'जामनेर', lat: 20.8117, lon: 75.7833 },
    ],
  },
  {
    name: 'Jalna',
    nameMr: 'जालना',
    lat: 19.8347,
    lon: 75.8816,
    talukas: [
      { name: 'Jalna', nameMr: 'जालना', lat: 19.8347, lon: 75.8816 },
      { name: 'Ambad', nameMr: 'अंबड', lat: 19.6139, lon: 75.7981 },
      { name: 'Partur', nameMr: 'परतूर', lat: 19.5967, lon: 76.2167 },
      { name: 'Bhokardan', nameMr: 'भोकरदन', lat: 20.2567, lon: 75.7719 },
      { name: 'Ghansawangi', nameMr: 'घनसावंगी', lat: 19.5317, lon: 75.9875 },
    ],
  },
  {
    name: 'Nagpur',
    nameMr: 'नागपूर',
    lat: 21.1458,
    lon: 79.0882,
    talukas: [
      { name: 'Nagpur Rural', nameMr: 'नागपूर ग्रामीण', lat: 21.1458, lon: 79.0882 },
      { name: 'Katol', nameMr: 'काटोल', lat: 21.2647, lon: 78.5878 },
      { name: 'Narkhed', nameMr: 'नरखेड', lat: 21.3667, lon: 78.5333 },
      { name: 'Saoner', nameMr: 'सावनेर', lat: 21.3853, lon: 78.9167 },
      { name: 'Umred', nameMr: 'उमरेड', lat: 20.8525, lon: 79.3275 },
    ],
  },
  {
    name: 'Amravati',
    nameMr: 'अमरावती',
    lat: 20.9374,
    lon: 77.7796,
    talukas: [
      { name: 'Amravati', nameMr: 'अमरावती', lat: 20.9374, lon: 77.7796 },
      { name: 'Achalpur', nameMr: 'अचलपूर', lat: 21.2575, lon: 77.5097 },
      { name: 'Morshi', nameMr: 'मोर्शी', lat: 21.3167, lon: 78.0167 },
      { name: 'Warud', nameMr: 'वरुड', lat: 21.4667, lon: 78.2667 },
      { name: 'Chandur Bazar', nameMr: 'चांदूर बाजार', lat: 21.2403, lon: 77.7472 },
    ],
  },
  {
    name: 'Karnal (Haryana)',
    nameMr: 'कर्नाल (हरियाणा)',
    lat: 29.6919,
    lon: 76.9845,
    talukas: [
      { name: 'Karnal', nameMr: 'कर्नाल', lat: 29.6919, lon: 76.9845 },
      { name: 'Gharaunda', nameMr: 'घरौंडा', lat: 29.5392, lon: 76.9722 },
      { name: 'Nilokheri', nameMr: 'नीलोखेड़ी', lat: 29.8333, lon: 76.9167 },
      { name: 'Assandh', nameMr: 'असंध', lat: 29.5217, lon: 76.6056 },
    ],
  },
];

/**
 * Fetch real weather data from Open-Meteo API
 * Includes server-side MongoDB caching, request timeout, stale fallback, and unit normalization.
 */
async function fetchWeatherData(latitude, longitude, forceRefresh = false) {
  const lat = Number(latitude);
  const lon = Number(longitude);

  if (isNaN(lat) || lat < -90 || lat > 90) {
    throw new Error('Invalid latitude: must be a decimal between -90 and 90');
  }
  if (isNaN(lon) || lon < -180 || lon > 180) {
    throw new Error('Invalid longitude: must be a decimal between -180 and 180');
  }

  const cacheKey = `${lat.toFixed(2)}_${lon.toFixed(2)}`;
  const now = new Date();

  // 1. Check server-side MongoDB cache (valid for 20 minutes)
  if (!forceRefresh) {
    try {
      const cached = await WeatherCache.findOne({ cacheKey });
      if (cached && cached.expiresAt > now) {
        return {
          success: true,
          isCached: true,
          isStale: false,
          current: cached.current,
          daily: cached.daily,
          hourly: cached.hourly,
          source: cached.source || 'Open-Meteo High Resolution Weather API',
          lastUpdated: cached.fetchedAt,
          expiresAt: cached.expiresAt,
          coordinates: { latitude: lat, longitude: lon },
        };
      }
    } catch (cacheErr) {
      console.warn('[WeatherService] Cache lookup warning:', cacheErr.message);
    }
  }

  // 2. Fetch fresh weather from Open-Meteo API
  const openMeteoUrl =
    `https://api.open-meteo.com/v1/forecast?` +
    `latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,uv_index_max,precipitation_sum,rain_sum,showers_sum,precipitation_hours,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant` +
    `&timezone=auto`;

  try {
    const response = await fetch(openMeteoUrl, {
      signal: AbortSignal.timeout(15000), // 15 second timeout for network resilience
    });

    if (!response.ok) {
      throw new Error(`Open-Meteo API returned status ${response.status}`);
    }

    const raw = await response.json();

    if (!raw.current || !raw.daily) {
      throw new Error('Open-Meteo returned incomplete weather structure');
    }

    // 3. Normalize & Format Current Weather
    const currentCode = raw.current.weather_code ?? 0;
    const currentMeta = WMO_CODES[currentCode] || { en: 'Fair', mr: 'सामान्य', icon: 'fas fa-cloud', color: '#0284c7' };
    const windDir = getCompassDirection(raw.current.wind_direction_10m ?? 0);

    const formattedCurrent = {
      time: raw.current.time,
      temperatureC: Math.round(raw.current.temperature_2m * 10) / 10,
      feelsLikeC: Math.round((raw.current.apparent_temperature ?? raw.current.temperature_2m) * 10) / 10,
      humidityPercent: raw.current.relative_humidity_2m ?? 0,
      weatherCode: currentCode,
      conditionEn: currentMeta.en,
      conditionMr: currentMeta.mr,
      icon: currentMeta.icon,
      color: currentMeta.color,
      isDay: raw.current.is_day === 1,
      precipitationMm: raw.current.precipitation ?? 0,
      rainMm: raw.current.rain ?? 0,
      cloudCoverPercent: raw.current.cloud_cover ?? 0,
      surfacePressureHpa: Math.round(raw.current.surface_pressure ?? 1013),
      windSpeedKmh: Math.round((raw.current.wind_speed_10m ?? 0) * 10) / 10,
      windGustsKmh: Math.round((raw.current.wind_gusts_10m ?? 0) * 10) / 10,
      windDirectionDeg: raw.current.wind_direction_10m ?? 0,
      windDirectionEn: windDir.en,
      windDirectionMr: windDir.mr,
      // Daily aggregates for today (index 0)
      todayMinC: raw.daily.temperature_2m_min?.[0] != null ? Math.round(raw.daily.temperature_2m_min[0] * 10) / 10 : null,
      todayMaxC: raw.daily.temperature_2m_max?.[0] != null ? Math.round(raw.daily.temperature_2m_max[0] * 10) / 10 : null,
      todayRainProbPercent: raw.daily.precipitation_probability_max?.[0] ?? 0,
      todayRainExpectedMm: raw.daily.precipitation_sum?.[0] ?? 0,
      todaySunrise: raw.daily.sunrise?.[0] ? raw.daily.sunrise[0].split('T')[1] : null,
      todaySunset: raw.daily.sunset?.[0] ? raw.daily.sunset[0].split('T')[1] : null,
      todayUvIndex: raw.daily.uv_index_max?.[0] ?? null,
    };

    // 4. Format 7-Day Daily Forecast
    const daysCount = Math.min(raw.daily.time?.length || 0, 7);
    const forecastDays = [];

    const weekDaysEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weekDaysMr = ['रविवार', 'सोमवार', 'मंगळवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
    const shortDaysEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const shortDaysMr = ['रवि', 'सोम', 'मंगळ', 'बुध', 'गुरु', 'शुक्र', 'शनि'];

    for (let i = 0; i < daysCount; i++) {
      const dateStr = raw.daily.time[i];
      const d = new Date(dateStr);
      const dayIdx = d.getDay();
      const code = raw.daily.weather_code[i] ?? 0;
      const meta = WMO_CODES[code] || { en: 'Fair', mr: 'सामान्य', icon: 'fas fa-cloud', color: '#0284c7' };
      const dominantWind = getCompassDirection(raw.daily.wind_direction_10m_dominant?.[i] ?? 0);

      const isToday = i === 0;
      const isTomorrow = i === 1;

      const dayTitleEn = isToday ? 'Today' : isTomorrow ? 'Tomorrow' : weekDaysEn[dayIdx];
      const dayTitleMr = isToday ? 'आज' : isTomorrow ? 'उद्या' : weekDaysMr[dayIdx];

      forecastDays.push({
        index: i,
        date: dateStr,
        dayTitleEn,
        dayTitleMr,
        shortDayEn: isToday ? 'Today' : shortDaysEn[dayIdx],
        shortDayMr: isToday ? 'आज' : shortDaysMr[dayIdx],
        weatherCode: code,
        conditionEn: meta.en,
        conditionMr: meta.mr,
        icon: meta.icon,
        color: meta.color,
        minTempC: Math.round(raw.daily.temperature_2m_min[i] * 10) / 10,
        maxTempC: Math.round(raw.daily.temperature_2m_max[i] * 10) / 10,
        apparentMinC: Math.round(raw.daily.apparent_temperature_min[i] * 10) / 10,
        apparentMaxC: Math.round(raw.daily.apparent_temperature_max[i] * 10) / 10,
        rainProbabilityPercent: raw.daily.precipitation_probability_max[i] ?? 0,
        precipitationExpectedMm: raw.daily.precipitation_sum[i] ?? 0,
        rainHours: raw.daily.precipitation_hours?.[i] ?? 0,
        maxWindSpeedKmh: Math.round((raw.daily.wind_speed_10m_max[i] ?? 0) * 10) / 10,
        maxWindGustsKmh: Math.round((raw.daily.wind_gusts_10m_max?.[i] ?? 0) * 10) / 10,
        windDirectionEn: dominantWind.en,
        windDirectionMr: dominantWind.mr,
        sunrise: raw.daily.sunrise?.[i] ? raw.daily.sunrise[i].split('T')[1] : null,
        sunset: raw.daily.sunset?.[i] ? raw.daily.sunset[i].split('T')[1] : null,
        uvIndex: raw.daily.uv_index_max?.[i] ?? null,
      });
    }

    // 5. Format Hourly for the next 24 hours
    const next24Hours = [];
    if (raw.hourly && raw.hourly.time) {
      const currentIsoHour = raw.current.time.slice(0, 13);
      const startIdx = raw.hourly.time.findIndex((t) => t.startsWith(currentIsoHour));
      const effectiveStart = startIdx >= 0 ? startIdx : 0;
      for (let h = effectiveStart; h < Math.min(effectiveStart + 24, raw.hourly.time.length); h++) {
        const timeStr = raw.hourly.time[h];
        const hCode = raw.hourly.weather_code[h] ?? 0;
        const hMeta = WMO_CODES[hCode] || { en: 'Fair', mr: 'सामान्य', icon: 'fas fa-cloud' };
        next24Hours.push({
          time: timeStr.split('T')[1],
          fullTime: timeStr,
          tempC: Math.round(raw.hourly.temperature_2m[h]),
          humidity: raw.hourly.relative_humidity_2m[h],
          rainProb: raw.hourly.precipitation_probability[h] ?? 0,
          rainMm: raw.hourly.precipitation[h] ?? 0,
          windKmh: Math.round(raw.hourly.wind_speed_10m[h]),
          icon: hMeta.icon,
          conditionEn: hMeta.en,
          conditionMr: hMeta.mr,
        });
      }
    }

    const resultPayload = {
      success: true,
      isCached: false,
      isStale: false,
      current: formattedCurrent,
      daily: forecastDays,
      hourly: next24Hours,
      source: 'Open-Meteo High Resolution Weather Model (ECMWF & IMD Alignment)',
      lastUpdated: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
      coordinates: { latitude: lat, longitude: lon },
    };

    // 6. Update cache asynchronously
    WeatherCache.findOneAndUpdate(
      { cacheKey },
      {
        cacheKey,
        latitude: lat,
        longitude: lon,
        current: formattedCurrent,
        daily: forecastDays,
        hourly: next24Hours,
        source: resultPayload.source,
        fetchedAt: new Date(),
        expiresAt: new Date(Date.now() + 20 * 60 * 1000),
      },
      { upsert: true, returnDocument: 'after' }
    ).catch((err) => console.warn('[WeatherService] Cache update error:', err.message));

    return resultPayload;
  } catch (apiError) {
    console.error('[WeatherService] Live weather API error:', apiError.message);

    // Stale Cache Fallback: If network failed, look for ANY previously cached record
    try {
      const staleCache = await WeatherCache.findOne({ cacheKey });
      if (staleCache && staleCache.current) {
        return {
          success: true,
          isCached: true,
          isStale: true,
          staleWarningEn: 'Live weather service unreachable. Displaying cached forecast from last successful update.',
          staleWarningMr: 'थेट हवामान सेवा अनुपलब्ध आहे. मागील यशस्वी अपडेटचा कॅश केलेला अंदाज दाखवत आहे.',
          current: staleCache.current,
          daily: staleCache.daily,
          hourly: staleCache.hourly,
          source: staleCache.source,
          lastUpdated: staleCache.fetchedAt,
          expiresAt: staleCache.expiresAt,
          coordinates: { latitude: lat, longitude: lon },
        };
      }
    } catch (e) {}

    // Never return fake data: propagate error clearly
    throw new Error(`Real-time weather data could not be fetched: ${apiError.message}. Please check network connection or retry shortly.`);
  }
}

/**
 * Search locations via Open-Meteo Geocoding API + Local Maharashtra Agricultural Directory
 */
async function searchLocations(query) {
  if (!query || typeof query !== 'string' || query.trim().length < 2) {
    return [];
  }

  const cleanQuery = query.trim().toLowerCase();
  const results = [];

  // 1. Search local high-precision Maharashtra directory first
  for (const dist of MAHARASHTRA_DISTRICTS) {
    if (dist.name.toLowerCase().includes(cleanQuery) || dist.nameMr.includes(cleanQuery)) {
      results.push({
        name: dist.name,
        nameMr: dist.nameMr,
        state: 'Maharashtra',
        district: dist.name,
        taluka: '',
        village: '',
        latitude: dist.lat,
        longitude: dist.lon,
        type: 'district',
      });
    }

    for (const tal of dist.talukas) {
      if (tal.name.toLowerCase().includes(cleanQuery) || tal.nameMr.includes(cleanQuery)) {
        results.push({
          name: `${tal.name}, ${dist.name}`,
          nameMr: `${tal.nameMr}, ${dist.nameMr}`,
          state: dist.name.includes('Haryana') ? 'Haryana' : 'Maharashtra',
          district: dist.name,
          taluka: tal.name,
          village: '',
          latitude: tal.lat,
          longitude: tal.lon,
          type: 'taluka',
        });
      }
    }
  }

  // 2. Query Open-Meteo Geocoding API for exact village or town
  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanQuery)}&count=10&language=en&format=json`;
    const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(5000) });
    if (geoRes.ok) {
      const geoData = await geoRes.json();
      if (geoData.results && Array.isArray(geoData.results)) {
        for (const item of geoData.results) {
          // Avoid duplicate coordinates
          const already = results.some(
            (r) => Math.abs(r.latitude - item.latitude) < 0.05 && Math.abs(r.longitude - item.longitude) < 0.05
          );
          if (!already) {
            results.push({
              name: `${item.name}${item.admin1 ? ', ' + item.admin1 : ''}`,
              nameMr: `${item.name}${item.admin1 ? ', ' + item.admin1 : ''}`,
              state: item.admin1 || 'Maharashtra',
              district: item.admin2 || item.admin1 || item.name,
              taluka: item.name,
              village: item.name,
              latitude: Math.round(item.latitude * 100000) / 100000,
              longitude: Math.round(item.longitude * 100000) / 100000,
              elevation: item.elevation || null,
              country: item.country || 'India',
              type: 'geocoded',
            });
          }
        }
      }
    }
  } catch (geoErr) {
    console.warn('[WeatherService] Geocoding API lookup warning:', geoErr.message);
  }

  return results.slice(0, 15);
}

/**
 * Reverse Geocode coordinates from device GPS
 */
async function reverseGeocodeCoordinates(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);

  if (isNaN(lat) || isNaN(lon)) {
    throw new Error('Valid latitude and longitude are required for reverse geocoding');
  }

  try {
    const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;
    const res = await fetch(bdcUrl, { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const data = await res.json();
      const village = data.locality || data.localityInfo?.administrative?.[3]?.name || '';
      const taluka = data.city || data.localityInfo?.administrative?.[2]?.name || '';
      const district = data.localityInfo?.administrative?.[2]?.name || data.city || '';
      const state = data.principalSubdivision || 'Maharashtra';

      return {
        success: true,
        latitude: lat,
        longitude: lon,
        state,
        district,
        taluka,
        village,
        displayName: [village, taluka, district, state].filter(Boolean).join(', '),
      };
    }
  } catch (err) {
    console.warn('[WeatherService] Reverse geocode network error, finding closest local centroid:', err.message);
  }

  // Fallback: Find closest known Maharashtra taluka by euclidean distance
  let closest = null;
  let minDistance = Infinity;

  for (const dist of MAHARASHTRA_DISTRICTS) {
    for (const tal of dist.talukas) {
      const distSq = Math.pow(tal.lat - lat, 2) + Math.pow(tal.lon - lon, 2);
      if (distSq < minDistance) {
        minDistance = distSq;
        closest = {
          state: dist.name.includes('Haryana') ? 'Haryana' : 'Maharashtra',
          district: dist.name,
          taluka: tal.name,
          village: tal.name,
          latitude: lat,
          longitude: lon,
          displayName: `${tal.name}, ${dist.name}`,
        };
      }
    }
  }

  return closest || {
    success: true,
    latitude: lat,
    longitude: lon,
    state: 'Maharashtra',
    district: 'Farm Location',
    taluka: '',
    village: '',
    displayName: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
  };
}

/**
 * Generate Smart Weather Alerts based on real meteorological measurements & farmer thresholds
 * Prevents duplicate alerts and guarantees data source attribution.
 */
/**
 * Generate Smart Weather Alerts based on real meteorological measurements & farmer thresholds.
 * Supports independent thresholds for Farm Location and Current Device Location.
 * Prevents duplicate alerts and guarantees data source attribution.
 */
async function generateSmartAlerts(
  weatherData,
  farmerId,
  farmLocationId = null,
  locationType = 'farm',
  locationName = '',
  customThresholds = null
) {
  if (!weatherData || !weatherData.current || !weatherData.daily) {
    return [];
  }

  // Load farmer preferences and pick the correct threshold set
  let pref = await WeatherPreference.findOne({ farmer: farmerId });
  let thresholds = customThresholds;

  if (!thresholds) {
    if (pref) {
      thresholds = locationType === 'current'
        ? (pref.currentThresholds || pref)
        : (pref.farmThresholds || pref);
    } else {
      thresholds = {
        rainAlert: true,
        rainProbThreshold: 60,
        rainThresholdMm: 15,
        windAlert: true,
        windThresholdKmh: 35,
        tempHighAlert: true,
        tempHighThresholdC: 38,
        tempLowAlert: true,
        tempLowThresholdC: 12,
        severeWeatherAlert: true,
        hailAlert: true,
      };
    }
  }

  const locLabelMr = locationType === 'current'
    ? (locationName ? `[सध्याचे ठिकाण – ${locationName}]` : '[सध्याचे ठिकाण]')
    : (locationName ? `[माझे शेत – ${locationName}]` : '[माझे शेत]');
  const locLabelEn = locationType === 'current'
    ? (locationName ? `[Current Location – ${locationName}]` : '[Current Location]')
    : (locationName ? `[My Farm – ${locationName}]` : '[My Farm]');

  const generatedAlerts = [];
  const today = weatherData.daily[0];
  const tomorrow = weatherData.daily[1] || today;
  const current = weatherData.current;

  const dateKey = today.date; // e.g. "2026-11-09"

  // 1. Heavy Rainfall / Rain Alert
  const maxRainProb = Math.max(today.rainProbabilityPercent, tomorrow.rainProbabilityPercent);
  const maxRainMm = Math.max(today.precipitationExpectedMm, tomorrow.precipitationExpectedMm);

  if (thresholds.rainAlert && (maxRainProb >= thresholds.rainProbThreshold || maxRainMm >= thresholds.rainThresholdMm)) {
    const isSevere = maxRainMm >= 35 || today.weatherCode === 65 || today.weatherCode === 82;
    const rainType = isSevere ? 'heavy_rain' : 'rain';
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_${rainType}_${dateKey}`;

    const titleEn = isSevere
      ? `${locLabelEn} Heavy Rainfall Warning (${maxRainMm} mm expected)`
      : `${locLabelEn} Rain Forecast (${maxRainProb}% Probability, ${maxRainMm} mm)`;
    const titleMr = isSevere
      ? `${locLabelMr} मुसळधार पावसाचा इशारा (${maxRainMm} मिमी पाऊस अपेक्षित)`
      : `${locLabelMr} पावसाचा अंदाज (${maxRainProb}% शक्यता, ${maxRainMm} मिमी)`;

    const messageEn = `Meteorological models forecast ${maxRainMm} mm rainfall with a peak probability of ${maxRainProb}% over the next 24-48 hours.`;
    const messageMr = `हवामान मॉडेलनुसार पुढील २४-४८ तासांत ${maxRainProb}% शक्यतेसह ${maxRainMm} मिमी पावसाची शक्यता आहे.`;

    const precautionEn =
      'Immediately halt scheduled field irrigation. Check drainage trenches to avoid waterlogging in sensitive crops. Safely cover harvested produce, grains, or onion heaps with waterproof tarpaulins.';
    const precautionMr =
      'शेतजमिनीतील सिंचन तात्काळ थांबवा. सखल भागातील अतिरिक्त पाण्याचा निचरा करण्यासाठी चर मोकळे करा. काढणी झालेला शेतमाल किंवा कांदा ताडपत्रीने सुरक्षित झाकून ठेवा.';

    generatedAlerts.push({
      alertKey,
      alertType: rainType,
      severity: isSevere ? 'severe' : 'warning',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        rainProbabilityPercent: maxRainProb,
        expectedPrecipitationMm: maxRainMm,
        weatherCode: today.weatherCode,
      },
      source: 'Open-Meteo High Resolution AgroMet Forecast',
      expectedPeriodEn: 'Next 24 to 48 Hours',
      expectedPeriodMr: 'पुढील २४ ते ४८ तास',
      expiryTime: new Date(Date.now() + 48 * 60 * 60 * 1000),
    });
  }

  // 2. Strong Wind Warning
  const maxWindSpeed = Math.max(current.windSpeedKmh, today.maxWindSpeedKmh, tomorrow.maxWindSpeedKmh);
  const maxGusts = Math.max(current.windGustsKmh, today.maxWindGustsKmh || 0);

  if (thresholds.windAlert && (maxWindSpeed >= thresholds.windThresholdKmh || maxGusts >= 45)) {
    const isSevere = maxWindSpeed >= 50 || maxGusts >= 60;
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_strong_wind_${dateKey}`;

    const titleEn = `${locLabelEn} Strong Wind Alert (${maxWindSpeed} km/h, Gusts up to ${maxGusts} km/h)`;
    const titleMr = `${locLabelMr} जोरदार वादळी वाऱ्याचा इशारा (${maxWindSpeed} किमी/तास, झोके ${maxGusts} किमी/तास)`;

    const messageEn = `Sustained high winds (${maxWindSpeed} km/h) from ${today.windDirectionEn || 'variable'} directions detected.`;
    const messageMr = `${today.windDirectionMr || 'दिशा बदलणारे'} वाऱ्याचे जोरदार प्रवाह (${maxWindSpeed} किमी/तास) वाहण्याची शक्यता आहे.`;

    const precautionEn =
      'Inspect support structures, bamboo props, and trellises in orchards (pomegranate, grapes, banana) and tall crops (sugarcane). Secure shade nets and polyhouse plastic sheets.';
    const precautionMr =
      'फळबागा (डाळिंब, द्राक्ष, केळी) आणि उंच पिकांचे (ऊस) आधार खांब व तारा तपासा. शेडनेट आणि पॉलीहाऊसचे प्लॅस्टिक घट्ट बांधून सुरक्षित करा.';

    generatedAlerts.push({
      alertKey,
      alertType: 'strong_wind',
      severity: isSevere ? 'severe' : 'warning',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        windSpeedKmh: maxWindSpeed,
        windGustsKmh: maxGusts,
        direction: today.windDirectionEn,
      },
      source: 'Open-Meteo High Resolution AgroMet Forecast',
      expectedPeriodEn: 'Today & Tomorrow',
      expectedPeriodMr: 'आज आणि उद्या',
      expiryTime: new Date(Date.now() + 36 * 60 * 60 * 1000),
    });
  }

  // 3. High Temperature / Heat Stress Warning
  const maxTemp = Math.max(today.maxTempC, tomorrow.maxTempC);
  if (thresholds.tempHighAlert && maxTemp >= thresholds.tempHighThresholdC) {
    const isSevere = maxTemp >= 41;
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_high_temp_${dateKey}`;

    const titleEn = `${locLabelEn} High Temperature & Heat Risk (${maxTemp}°C)`;
    const titleMr = `${locLabelMr} उष्णतेची लाट व उच्च तापमानाचा इशारा (${maxTemp}°C)`;

    const messageEn = `Maximum temperature is forecast to reach ${maxTemp}°C. High heat conditions can induce soil moisture evaporation and crop stress.`;
    const messageMr = `कमाल तापमान ${maxTemp}°C पर्यंत जाण्याची शक्यता आहे. तीव्र उन्हामुळे जमिनीतील ओलावा लवकर उडून पिकांवर पाण्याचा ताण पडू शकतो.`;

    const precautionEn =
      'Provide light irrigation during early morning or evening hours. Avoid spraying foliar tonics during peak noon sun (11 AM to 4 PM). Consider organic crop residue mulching to retain root moisture.';
    const precautionMr =
      'सकाळी लवकर किंवा संध्याकाळी थंड वातावरणात हलके पाणी द्या. दुपारी ११ ते ४ या कडक उन्हाच्या वेळेत फवारणी पूर्णपणे टाळा. ओलावा टिकवण्यासाठी आच्छादन (मल्चिंग) वापरा.';

    generatedAlerts.push({
      alertKey,
      alertType: 'high_temp',
      severity: isSevere ? 'severe' : 'warning',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        maxTempC: maxTemp,
        currentTempC: current.temperatureC,
      },
      source: 'Open-Meteo High Resolution AgroMet Forecast',
      expectedPeriodEn: 'Peak Daytime Hours',
      expectedPeriodMr: 'दुपारची कडक वेळ',
      expiryTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  }

  // 4. Cold Wave / Frost Risk Warning
  const minTemp = Math.min(today.minTempC, tomorrow.minTempC);
  if (thresholds.tempLowAlert && minTemp <= thresholds.tempLowThresholdC) {
    const isSevere = minTemp <= 7;
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_cold_wave_${dateKey}`;

    const titleEn = `${locLabelEn} Cold Wave & Low Temperature Warning (${minTemp}°C)`;
    const titleMr = `${locLabelMr} थंडीची लाट व कमी तापमानाचा इशारा (${minTemp}°C)`;

    const messageEn = `Night temperatures are expected to drop to ${minTemp}°C, creating chill stress for sensitive young seedlings and fruit orchards.`;
    const messageMr = `रात्रीचे तापमान ${minTemp}°C पर्यंत घसरण्याची शक्यता असून लहान रोपे आणि फळबागांवर थंडीचा परिणाम होऊ शकतो.`;

    const precautionEn =
      'Provide light evening irrigation to maintain root zone warmth. Protect young saplings and nursery beds from cold night drafts.';
    const precautionMr =
      'मुळांच्या कार्यक्षेत्रातील तापमान उबदार ठेवण्यासाठी संध्याकाळी हलके सिंचन करा. रोपवाटिकेत थंडीच्या वाऱ्यापासून संरक्षणासाठी आडोसा करा.';

    generatedAlerts.push({
      alertKey,
      alertType: 'cold_wave',
      severity: isSevere ? 'severe' : 'informational',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        minTempC: minTemp,
      },
      source: 'Open-Meteo High Resolution AgroMet Forecast',
      expectedPeriodEn: 'Night & Early Morning',
      expectedPeriodMr: 'रात्र आणि पहाटेची वेळ',
      expiryTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  }

  // 5. Hailstorm Specific Alert (WMO Codes 96, 99)
  const isHail = [96, 99].includes(today.weatherCode);
  if (thresholds.hailAlert && isHail) {
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_hail_${dateKey}`;

    const titleEn = `${locLabelEn} Hailstorm Warning (IMD / Met Criteria)`;
    const titleMr = `${locLabelMr} गारपिटीचा गंभीर इशारा (हवामान निकष)`;

    const messageEn = 'Severe convective clouds with verified hailstone potential detected in meteorological models.';
    const messageMr = 'हवामान मॉडेलनुसार गारपिटीसह तीव्र वादळी पावसाची शक्यता निर्माण झाली आहे.';

    const precautionEn =
      'Safeguard sensitive fruit orchards (grapes, pomegranate) using anti-hail nets. Keep livestock inside secure shelters. Delay outdoor operations.';
    const precautionMr =
      'द्राक्ष, डाळिंब या फळबागांचे गारपीटविरोधी जाळ्यांनी (Anti-hail nets) संरक्षण करा. जनावरांना पक्क्या गोठ्यात ठेवा.';

    generatedAlerts.push({
      alertKey,
      alertType: 'hail',
      severity: 'severe',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        weatherCode: today.weatherCode,
        hailRisk: true,
      },
      source: 'Open-Meteo & IMD Severe Weather Alert System',
      expectedPeriodEn: 'Next 12-24 Hours',
      expectedPeriodMr: 'पुढील १२-२४ तास',
      expiryTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  }

  // 6. Severe Thunderstorm & Lightning Warning (WMO Code 95 or unhandled 96/99)
  if (thresholds.severeWeatherAlert && [95, 96, 99].includes(today.weatherCode) && !thresholds.hailAlert) {
    const alertKey = `${farmerId}_${locationType}_${farmLocationId || 'loc'}_severe_storm_${dateKey}`;

    const titleEn = `${locLabelEn} Thunderstorm & Lightning Warning`;
    const titleMr = `${locLabelMr} विजांच्या कडकडाटासह वादळी पावसाचा इशारा`;

    const messageEn =
      'Convective storm cells detected in meteorological models with risk of lightning strikes and strong convective gusts.';
    const messageMr =
      'हवामान मॉडेलनुसार विजांचा कडकडाट आणि सोसाट्याच्या वादळी वाऱ्यासह पावसाची शक्यता निर्माण झाली आहे.';

    const precautionEn =
      'Do not shelter under lone trees or near metal poles during lightning. Keep farm livestock sheltered in sturdy cattle sheds. Stay indoors during active thunder.';
    const precautionMr =
      'विजा चमकत असताना शेतात झाडांखाली किंवा धातूच्या खांबाजवळ उभे राहू नका. जनावरांना सुरक्षित गोठ्यात बांधा आणि वादळाच्या वेळी सुरक्षित ठिकाणी राहा.';

    generatedAlerts.push({
      alertKey,
      alertType: 'severe',
      severity: 'severe',
      locationType,
      locationName,
      titleEn,
      titleMr,
      messageEn,
      messageMr,
      precautionEn,
      precautionMr,
      measurements: {
        weatherCode: today.weatherCode,
      },
      source: 'Open-Meteo & IMD Severe Weather Alert System',
      expectedPeriodEn: 'Next 12-24 Hours',
      expectedPeriodMr: 'पुढील १२-२४ तास',
      expiryTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  }

  // 7. Save or update generated alerts in MongoDB (prevent duplicate inserts for the same day/event)
  const savedAlerts = [];
  for (const item of generatedAlerts) {
    try {
      const existing = await WeatherAlert.findOne({
        farmer: farmerId,
        alertKey: item.alertKey,
      });

      if (existing) {
        // Update measurements, location and expiry without unmarking read status
        existing.measurements = item.measurements;
        existing.expiryTime = item.expiryTime;
        existing.locationType = item.locationType;
        existing.locationName = item.locationName;
        await existing.save();
        savedAlerts.push(existing);
      } else {
        const created = await WeatherAlert.create({
          farmer: farmerId,
          farmLocation: (farmLocationId && mongoose.Types.ObjectId.isValid(farmLocationId)) ? farmLocationId : null,
          locationType: item.locationType,
          locationName: item.locationName,
          alertKey: item.alertKey,
          alertType: item.alertType,
          severity: item.severity,
          titleEn: item.titleEn,
          titleMr: item.titleMr,
          messageEn: item.messageEn,
          messageMr: item.messageMr,
          precautionEn: item.precautionEn,
          precautionMr: item.precautionMr,
          measurements: item.measurements,
          source: item.source,
          expectedPeriodEn: item.expectedPeriodEn,
          expectedPeriodMr: item.expectedPeriodMr,
          expiryTime: item.expiryTime,
          isRead: false,
        });
        savedAlerts.push(created);
      }
    } catch (saveErr) {
      console.warn('[WeatherService] Alert persistence warning:', saveErr.message);
    }
  }

  return savedAlerts;
}

/**
 * Generate Crop-Based Weather Advisory
 * Connects verified weather forecast data with Farmer's existing crops from MongoDB.
 * Strictly adheres to agronomic guidelines:
 * - Practical precautions (irrigation, drainage, propping, aeration).
 * - NEVER prescribes chemical dosages or blindly recommends pesticide spraying.
 * - Clearly identifies recommendations as advisory suggestions.
 */
function generateCropAdvisories(weatherData, crops = [], farmerLocation = null) {
  if (!weatherData || !weatherData.current || !weatherData.daily) {
    return [];
  }

  const advisories = [];
  const current = weatherData.current;
  const today = weatherData.daily[0];
  const tomorrow = weatherData.daily[1] || today;

  const rainExpected = Math.max(today.precipitationExpectedMm, tomorrow.precipitationExpectedMm) > 5;
  const rainProb = Math.max(today.rainProbabilityPercent, tomorrow.rainProbabilityPercent);
  const highWind = Math.max(current.windSpeedKmh, today.maxWindSpeedKmh) > 28;
  const highTemp = today.maxTempC >= 36;
  const highHumidity = current.humidityPercent >= 75;
  const dryClearWindow = today.precipitationExpectedMm === 0 && rainProb < 20 && today.maxWindSpeedKmh < 22;

  // If farmer has no crops entered yet, provide a general farm advisory
  if (!crops || crops.length === 0) {
    advisories.push({
      cropName: 'General Farm Operations',
      cropNameMr: 'सर्वसाधारण शेती कामे',
      status: 'active',
      stageEn: 'Field Management',
      stageMr: 'शेत व्यवस्थापन',
      advisoryType: rainExpected ? 'rain_management' : highWind ? 'wind_protection' : highTemp ? 'heat_stress' : 'field_window',
      icon: rainExpected ? 'fas fa-cloud-showers-heavy' : highWind ? 'fas fa-wind' : highTemp ? 'fas fa-temperature-arrow-up' : 'fas fa-seedling',
      titleEn: rainExpected
        ? 'Pre-Rain Precautions for Agricultural Land'
        : highWind
        ? 'Wind Gust Protection for Farm Structures'
        : 'Optimal Field Work Weather Window',
      titleMr: rainExpected
        ? 'पावसापूर्वी शेतजमिनीची घ्यावयाची काळजी'
        : highWind
        ? 'वादळी वाऱ्यापासून शेतीचे संरक्षण'
        : 'शेती कामांसाठी अनुकूल हवामान',
      messageEn: rainExpected
        ? `Rain forecast (${today.precipitationExpectedMm} mm, ${rainProb}% probability). Review irrigation plans and safeguard stored agricultural produce.`
        : highWind
        ? `Brisk winds (${today.maxWindSpeedKmh} km/h). Inspect nursery covers and equipment.`
        : 'Clear, stable weather allows scheduled weeding, land preparation, and farm upkeep.',
      messageMr: rainExpected
        ? `पावसाची शक्यता (${today.precipitationExpectedMm} मिमी, ${rainProb}% शक्यता). सिंचन थांबवा आणि साठवून ठेवलेला शेतमाल सुरक्षित करा.`
        : highWind
        ? `जोरदार वारे (${today.maxWindSpeedKmh} किमी/तास). शेडनेट व अवजारे सुरक्षित ठेवा.`
        : 'निरभ्र आणि स्थिर हवामानामुळे खुरपणी, मशागत व शेतीतील दैनंदिन कामे वेळेवर करता येतील.',
      precautionsEn: [
        'Postpone scheduled flood or drip irrigation until rain ceases.',
        'Ensure open water drainage pathways from flat fields.',
        'Consult your local Krishi Vigyan Kendra (KVK) for specific field queries.',
      ],
      precautionsMr: [
        'पाऊस थांबेपर्यंत पाटपाणी अथवा ठिबक सिंचन देणे पुढे ढकला.',
        'शेतातून जास्तीचे पाणी वाहून जाण्यासाठी चर व्यवस्थित मोकळे ठेवा.',
        'विशिष्ट पीक शंकांसाठी नजीकच्या कृषी विज्ञान केंद्राचा (KVK) सल्ला घ्या.',
      ],
      confidence: 'High',
      source: 'Agro-Meteorological Advisory Principles',
    });
    return advisories;
  }

  // Iterate over each crop of the farmer
  for (const crop of crops) {
    const name = (crop.cropName || '').trim().toLowerCase();
    const status = crop.status || 'growing';
    const area = crop.areaAcres ? `${crop.areaAcres} Acres` : '';

    // Calculate approximate crop age in days
    let ageDays = 0;
    if (crop.sowingDate) {
      ageDays = Math.max(0, Math.round((Date.now() - new Date(crop.sowingDate).getTime()) / (1000 * 60 * 60 * 24)));
    }

    // Determine tailored advice based on crop type and current weather conditions
    if (name.includes('onion') || name.includes('कांदा')) {
      if (status === 'harvested' || status === 'harvesting') {
        advisories.push({
          cropId: crop._id,
          cropName: 'Onion (कांदा)',
          cropNameMr: 'कांदा',
          stageEn: 'Harvested / Stored Produce',
          stageMr: 'काढणी झालेला / साठवणूक',
          area,
          icon: 'fas fa-box-archive',
          titleEn: rainExpected ? 'Urgent Protection for Harvested Onion' : 'Onion Curing & Ventilation',
          titleMr: rainExpected ? 'काढणी केलेल्या कांद्याचे पावसात तातडीचे संरक्षण' : 'कांदा सुकवणे आणि वायुविजन',
          messageEn: rainExpected
            ? `Expected rainfall (${today.precipitationExpectedMm} mm). Harvested onions exposed in fields risk fungal rotting and neck rot if dampened.`
            : 'Maintain dry, well-ventilated storage sheds. Avoid stacking onion sacks too densely.',
          messageMr: rainExpected
            ? `पावसाचा अंदाज (${today.precipitationExpectedMm} मिमी). शेतात उघड्यावर ठेवलेला कांदा ओला झाल्यास सडण्याची दाट शक्यता असते.`
            : 'कांदा चाळीत किंवा गोदामात हवा खेळती राहील याची काळजी घ्या. पोत्यांची अतिउंच थप्पी लावणे टाळा.',
          precautionsEn: [
            'Cover onion heaps immediately with waterproof tarpaulins with adequate base elevation.',
            'Shift bagged produce to dry, raised pucca store sheds.',
            'Do not pack damp bulbs in sealed plastic bags.',
          ],
          precautionsMr: [
            'शेतातील कांद्याच्या पट्ट्या किंवा ढीग खाली प्लास्टिक टाकून वरून ताडपत्रीने व्यवस्थित झाका.',
            'काढलेला कांदा कोरड्या, उंच आणि हवेशीर चाळीत हलवा.',
            'ओले झालेले कांदे प्लॅस्टिकच्या गोणीत अजिबात बांधू नका.',
          ],
          source: 'Agro-Meteorological Advisory Principles',
        });
      } else {
        advisories.push({
          cropId: crop._id,
          cropName: 'Onion (कांदा)',
          cropNameMr: 'कांदा',
          stageEn: status === 'sown' ? 'Seedling / Sown' : 'Bulb Development',
          stageMr: status === 'sown' ? 'रोपवाटिका / पुनर्लागवड' : 'कांदा पोसण्याची अवस्था',
          area,
          icon: 'fas fa-circle-dot',
          titleEn: rainExpected
            ? 'Drainage & Irrigation Management for Onion'
            : highHumidity
            ? 'High Humidity Fungal Vigilance (Purple Blotch Watch)'
            : 'Irrigation & Field Care for Onion',
          titleMr: rainExpected
            ? 'कांदा पिकातील पाणी व निचरा व्यवस्थापन'
            : highHumidity
            ? 'जांभळा करपा रोग देखरेख (सावधगिरी सूचना)'
            : 'कांदा पिकासाठी सिंचन व निगा',
          messageEn: rainExpected
            ? `Rainfall expected (${today.precipitationExpectedMm} mm). Standing water causes root asphyxiation in onion beds.`
            : highHumidity
            ? `High humidity (${current.humidityPercent}%). Favorable for fungal spore germination. Scout foliage regularly.`
            : 'Favorable condition for vegetative development. Maintain balanced moisture.',
          messageMr: rainExpected
            ? `पावसाची शक्यता (${today.precipitationExpectedMm} मिमी). कांद्याच्या वाफ्यात पाणी साचल्यास मुळे कुजण्याचा धोका असतो.`
            : highHumidity
            ? `हवेतील आर्द्रता (${current.humidityPercent}%) जास्त आहे. पानांवर करप्याचे ठिपके दिसतात का यावर नियमित लक्ष ठेवा.`
            : 'पिकाच्या वाढीसाठी वातावरण अनुकूल आहे. जमिनीनुसार नियमित ओलावा टिकवून ठेवा.',
          precautionsEn: [
            'Halt fresh irrigation until soil top layer dries.',
            'Open drainage channels at bed edges to eliminate standing water.',
            'Do not spray foliar chemicals right before rain; wash-off wastes inputs.',
            'If disease symptoms appear, consult agricultural extension officers before choosing organic or approved treatments.',
          ],
          precautionsMr: [
            'जमिनीतील वरचा थर कोरडा होईपर्यंत नवे पाणी देणे थांबवा.',
            'वाफ्यातील साचलेले पाणी बाहेर काढण्यासाठी चारी तयार ठेवा.',
            'पावसापूर्वी कोणतीही फवारणी करू नका; औषध वाहून जाऊन नुकसान होते.',
            'रोगाची लक्षणे आढळल्यास योग्य मार्गदर्शनासाठी कृषी सहाय्यक किंवा तज्ज्ञांशी संपर्क साधा.',
          ],
          source: 'Agro-Meteorological Advisory Principles',
        });
      }
    } else if (name.includes('sugarcane') || name.includes('ऊस')) {
      advisories.push({
        cropId: crop._id,
        cropName: 'Sugarcane (ऊस)',
        cropNameMr: 'ऊस',
        stageEn: ageDays > 120 ? 'Grand Growth / Maturation' : 'Tillering / Early Growth',
        stageMr: ageDays > 120 ? 'मोठी वाढ / कांड्या सुटणे' : 'फुटवे व प्राथमिक वाढ',
        area,
        icon: 'fas fa-seedling',
        titleEn: highWind
          ? 'Sugarcane Wind Lodging Prevention'
          : rainExpected
          ? 'Sugarcane Furrow Drainage'
          : 'Sugarcane Irrigation & Cane Health',
        titleMr: highWind
          ? 'वाऱ्यापासून ऊस लोळणे (लॉजिंग) रोखणे'
          : rainExpected
          ? 'उसाच्या सरीतील पाण्याचा निचरा'
          : 'उसाचे सिंचन व पीक आरोग्य',
        messageEn: highWind
          ? `Forecast wind gusts (${today.maxWindSpeedKmh} km/h). Tall canes are vulnerable to lodging if the root zone is saturated.`
          : rainExpected
          ? `Expected precipitation ${today.precipitationExpectedMm} mm. Delay scheduled irrigation cycles.`
          : 'Optimal growth period. Monitor for stem borer or white grub in light soils.',
        messageMr: highWind
          ? `वाऱ्याचा वेग ${today.maxWindSpeedKmh} किमी/तास. जमिनीत पाणी जास्त असल्यास मोठा ऊस वाऱ्याने लोळण्याचा धोका असतो.`
          : rainExpected
          ? `पावसाचा अंदाज ${today.precipitationExpectedMm} मिमी. पाटपाण्याचे नियोजन पुढे ढकला.`
          : 'उसाच्या जोमदार वाढीसाठी हवामान अनुकूल आहे. खतांचा संतुलित वापर ठेवा.',
        precautionsEn: [
          'Perform earthing-up (मातीची भर) if not done, to strengthen root anchorage.',
          'Avoid heavy irrigation during high-wind forecasts to prevent root loosening.',
          'Tie cane bunches together in wind-prone boundary rows if canes exceed 8-10 feet.',
        ],
        precautionsMr: [
          'उसाला दोन्ही बाजूने योग्य मातीची भर लावा, ज्यामुळे खोड घट्ट राहील.',
          'सोसाट्याचा वारा सुटलेला असताना उसाला भरमसाठ पाणी देणे टाळा.',
          'शेताच्या बांधावरील उसाची एकमेकांशी जुळवणी (बांधणी) करा.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    } else if (name.includes('pomegranate') || name.includes('डाळिंब')) {
      advisories.push({
        cropId: crop._id,
        cropName: 'Pomegranate (डाळिंब)',
        cropNameMr: 'डाळिंब',
        stageEn: 'Orchard Canopy Management',
        stageMr: 'बागेचे व्यवस्थापन',
        area,
        icon: 'fas fa-apple-whole',
        titleEn: rainExpected
          ? 'Rain & Humidity Precautions for Pomegranate Orchard'
          : highWind
          ? 'Orchard Trellis & Pruning Support'
          : 'Orchard Soil Moisture & Canopy Aeration',
        titleMr: rainExpected
          ? 'डाळिंब बागेत पावसादरम्यान घ्यावयाची काळजी'
          : highWind
          ? 'डाळिंब आधार यंत्रणा व झाडांची पाहणी'
          : 'डाळिंब बागेत ओलावा व हवा खेळती ठेवणे',
        messageEn: rainExpected
          ? `Rain (${today.precipitationExpectedMm} mm) and high humidity (${current.humidityPercent}%) create conducive conditions for bacterial and fungal proliferation.`
          : 'Maintain balanced irrigation. Avoid moisture stress fluctuations that can cause fruit cracking.',
        messageMr: rainExpected
          ? `पाऊस (${today.precipitationExpectedMm} मिमी) आणि वाढती आर्द्रता (${current.humidityPercent}%) यामुळे बागेत बुरशीजन्य रोगांचा प्रादुर्भाव वाढू शकतो.`
          : 'सिंचनामध्ये नियमितता ठेवा. पाण्याचा ताण पडून नंतर एकदम पाणी दिल्यास फळे तडकण्याची शक्यता असते.',
        precautionsEn: [
          'Clear orchard floor trenches to ensure zero standing water around tree trunks.',
          'Keep tree canopy aerated through light thinning of water sprouts.',
          'Scout for bacterial blight (Telya) or fruit spots; consult local university guidelines before spraying.',
        ],
        precautionsMr: [
          'झाडांच्या खोडाजवळ पाणी साचू न देता चर काढून पाण्याचा तातडीने निचरा करा.',
          'झाडामध्ये हवा व सूर्यप्रकाश खेळता राहील अशा प्रकारे अतिरिक्त फुटवे काढा.',
          'पानांवर किंवा फळांवर डाग दिसल्यास कृषी विज्ञान केंद्राच्या शास्त्रज्ञांचा सल्ला घ्या.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    } else if (name.includes('wheat') || name.includes('गहू')) {
      advisories.push({
        cropId: crop._id,
        cropName: 'Wheat (गहू)',
        cropNameMr: 'गहू',
        stageEn: ageDays > 60 ? 'Heading / Grain Filling' : 'Crown Root / Tillering',
        stageMr: ageDays > 60 ? 'लोंब्या भरण्याची अवस्था' : 'मुकुट मुळे व फुटवे फुटणे',
        area,
        icon: 'fas fa-wheat-awn',
        titleEn: highTemp
          ? 'Heat Stress Precaution for Wheat'
          : highWind
          ? 'Wheat Lodging Alert'
          : 'Wheat Irrigation Schedule',
        titleMr: highTemp
          ? 'गव्हावरील उष्णतेचा ताण नियंत्रण'
          : highWind
          ? 'गहू लोळण्यापासून संरक्षण'
          : 'गहू सिंचन वेळापत्रक',
        messageEn: highTemp
          ? `High daytime temp (${today.maxTempC}°C) may accelerate maturity and cause shriveled grains.`
          : highWind
          ? `Strong winds (${today.maxWindSpeedKmh} km/h) can cause wheat to lodge if the field is freshly flooded.`
          : 'Critical growth phase. Crown root initiation and flowering require adequate soil moisture.',
        messageMr: highTemp
          ? `कडक ऊन (${today.maxTempC}°C) असल्यामुळे दाणे बारीक राहण्याचा धोका उद्भवू शकतो.`
          : highWind
          ? `जोरदार वाऱ्यामुळे (${today.maxWindSpeedKmh} किमी/तास) ओलीत केलेला गहू जमिनीवर आडवा होण्याची शक्यता असते.`
          : 'गव्हाच्या वाढीसाठी मुकुट मुळे व लोंब्या निघताना जमिनीत योग्य ओलावा असणे गरजेचे आहे.',
        precautionsEn: [
          'Do not irrigate during windy afternoon hours to avoid lodging.',
          'If daytime temperatures are unseasonably high, apply light sprinkler irrigation in the evening.',
        ],
        precautionsMr: [
          'वारा वाहत असताना दुपारी पाणी देणे टाळा, अन्यथा गहू भुईसपाट होऊ शकतो.',
          'तापमान जास्त वाटल्यास संध्याकाळच्या वेळी हलके पाणी द्या.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    } else if (name.includes('cotton') || name.includes('कापूस')) {
      advisories.push({
        cropId: crop._id,
        cropName: 'Cotton (कापूस)',
        cropNameMr: 'कापूस',
        stageEn: 'Boll Opening / Picking',
        stageMr: 'बोंडे भरणे व वेचणी',
        area,
        icon: 'fas fa-spa',
        titleEn: rainExpected ? 'Protect Open Cotton Bolls from Rain' : 'Cotton Picking & Field Care',
        titleMr: rainExpected ? 'उघड्या कापसाच्या बोंडांचे पावसापासून रक्षण' : 'कापूस वेचणी व शेतीची काळजी',
        messageEn: rainExpected
          ? `Rain forecast (${today.precipitationExpectedMm} mm). Water drops directly hitting open bolls cause discoloration and fiber grade drop.`
          : 'Dry weather is ideal for picking mature clean cotton and sun-drying harvested pickings.',
        messageMr: rainExpected
          ? `पावसाचा अंदाज (${today.precipitationExpectedMm} मिमी). पाऊस पडल्यास उघडलेली बोंडे ओली होऊन रुई पिवळी पडण्याचा धोका असतो.`
          : 'कोरडे हवामान कापूस वेचणीसाठी आणि वेचलेला कापूस उन्हात सुकवण्यासाठी अतिशय उत्तम आहे.',
        precautionsEn: [
          'Pick all mature opened bolls immediately before rain starts.',
          'Store picked seed-cotton in dry covered rooms on wooden slats or tarpaulins.',
          'Do not compress moist cotton into tight sacks.',
        ],
        precautionsMr: [
          'पाऊस सुरू होण्यापूर्वी फुटलेला पांढरा कापूस वेचून सुरक्षित करा.',
          'वेचलेला कापूस कोरड्या जागेत ताडपत्रीवर किंवा लाकडी फळीवर ठेवा.',
          'ओला कापूस गोणपाटात दाबून भरू नका.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    } else if (name.includes('soybean') || name.includes('सोयाबीन')) {
      advisories.push({
        cropId: crop._id,
        cropName: 'Soybean (सोयाबीन)',
        cropNameMr: 'सोयाबीन',
        stageEn: status === 'harvested' ? 'Post-Harvest Threshing' : 'Pod Filling / Maturity',
        stageMr: status === 'harvested' ? 'काढणीपश्चात मळणी' : 'शेंगा भरणे व परिपक्वता',
        area,
        icon: 'fas fa-leaf',
        titleEn: rainExpected ? 'Safeguard Soybean Pods / Grain from Moisture' : 'Soybean Harvest & Storage',
        titleMr: rainExpected ? 'सोयाबीनचे पावसात ओलावा व बुरशीपासून रक्षण' : 'सोयाबीन मळणी व साठवणूक',
        messageEn: rainExpected
          ? `Rain (${today.precipitationExpectedMm} mm). Damp soybean grain loses germination quality and fetches lower market rates.`
          : 'Good conditions for harvest, mechanical threshing, and bagging.',
        messageMr: rainExpected
          ? `पाऊस (${today.precipitationExpectedMm} मिमी). सोयाबीन ओले झाल्यास दाण्यांची उगवण क्षमता घटते व बाजारात भाव कमी मिळतो.`
          : 'सोयाबीनची मळणी करण्यासाठी आणि धान्य सुकवण्यासाठी सध्याचे हवामान उत्तम आहे.',
        precautionsEn: [
          'Keep harvested swaths off low ground; cover with poly sheets.',
          'Ensure threshed grain moisture is below 10-12% before long-term storage.',
        ],
        precautionsMr: [
          'कापणी करून ठेवलेले सोयाबीन लगेच ताडपत्रीने झाका, बांधावर पाणी साचू देऊ नका.',
          'साठवणुकीपूर्वी सोयाबीनमध्ये १० ते १२ टक्क्यांपेक्षा कमी ओलावा असावा.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    } else {
      // Generic crop handling
      advisories.push({
        cropId: crop._id,
        cropName: crop.cropName,
        cropNameMr: crop.cropName,
        stageEn: status.toUpperCase(),
        stageMr: status === 'growing' ? 'वाढीची अवस्था' : status === 'harvesting' ? 'काढणीची अवस्था' : 'पिकाची अवस्था',
        area,
        icon: 'fas fa-seedling',
        titleEn: rainExpected
          ? `Rain Advisory for ${crop.cropName}`
          : highWind
          ? `Wind Advisory for ${crop.cropName}`
          : `Weather Advisory for ${crop.cropName}`,
        titleMr: rainExpected
          ? `${crop.cropName} पिकासाठी पावसाचा सल्ला`
          : highWind
          ? `${crop.cropName} पिकासाठी वाऱ्याचा सल्ला`
          : `${crop.cropName} पिकासाठी हवामान सल्ला`,
        messageEn: rainExpected
          ? `Forecast rain (${today.precipitationExpectedMm} mm). Adjust water management and clear field drains.`
          : `Normal conditions. Monitor crop health and soil moisture.`,
        messageMr: rainExpected
          ? `पावसाचा अंदाज (${today.precipitationExpectedMm} मिमी). पाण्याचे नियोजन बदला व चर मोकळे करा.`
          : `हवामान सामान्य आहे. पिकाची वाढ व ओलावा यावर लक्ष ठेवा.`,
        precautionsEn: [
          'Do not apply chemical fertilizers immediately before heavy rain.',
          'Observe field for initial pest/disease signs; avoid indiscriminate spraying.',
        ],
        precautionsMr: [
          'मुसळधार पावसाची शक्यता असताना खतांचा वापर करू नका.',
          'किडी व रोगांच्या लक्षणांवर बारीक लक्ष ठेवा; विनाकारण रासायनिक फवारणी टाळा.',
        ],
        source: 'Agro-Meteorological Advisory Principles',
      });
    }
  }

  return advisories;
}

/**
 * Helper: Find or initialize default farm location for an authenticated farmer
 */
async function resolveFarmerLocation(farmerUser, specificLocationId = null) {
  const farmerId = farmerUser._id;

  // 1. If a specific farm location ID was requested, verify ownership
  if (specificLocationId && mongoose.Types.ObjectId.isValid(specificLocationId)) {
    const specific = await FarmLocation.findOne({ _id: specificLocationId, farmer: farmerId });
    if (specific) return specific;
  }

  // 2. Check for farmer's default saved farm location
  const defaultLoc = await FarmLocation.findOne({ farmer: farmerId, isDefault: true });
  if (defaultLoc) return defaultLoc;

  // 3. Check for any saved farm location
  const anyLoc = await FarmLocation.findOne({ farmer: farmerId }).sort({ createdAt: -1 });
  if (anyLoc) return anyLoc;

  // 4. Initialize from Farmer profile metadata (farmLocation / farmName)
  const profileLocationStr = farmerUser.farmLocation || '';
  const farmName = farmerUser.farmName || 'Main Farm';

  let initialLat = 19.9267; // Default: Vaijapur, Chhatrapati Sambhajinagar
  let initialLon = 74.7275;
  let state = 'Maharashtra';
  let district = 'Chhatrapati Sambhajinagar';
  let taluka = 'Vaijapur';
  let village = 'Vaijapur';

  if (profileLocationStr) {
    const lower = profileLocationStr.toLowerCase();
    for (const dist of MAHARASHTRA_DISTRICTS) {
      if (lower.includes(dist.name.toLowerCase())) {
        district = dist.name;
        state = dist.name.includes('Haryana') ? 'Haryana' : 'Maharashtra';
        initialLat = dist.lat;
        initialLon = dist.lon;
        for (const tal of dist.talukas) {
          if (lower.includes(tal.name.toLowerCase())) {
            taluka = tal.name;
            village = tal.name;
            initialLat = tal.lat;
            initialLon = tal.lon;
            break;
          }
        }
        break;
      }
    }
  }

  const created = await FarmLocation.create({
    farmer: farmerId,
    farmName,
    state,
    district,
    taluka,
    village,
    latitude: initialLat,
    longitude: initialLon,
    source: 'geocoded',
    isDefault: true,
  });

  return created;
}

/**
 * Retrieve comprehensive, real-time weather context for an authenticated farmer.
 * Integrates live forecast, preferences, active alerts, and registered crops.
 */
async function getFarmerWeatherContext(farmerId, options = {}) {
  const User = require('../models/User');
  const FarmLocation = require('../models/FarmLocation');
  const WeatherPreference = require('../models/WeatherPreference');
  const WeatherAlert = require('../models/WeatherAlert');
  const Crop = require('../models/Crop');

  const farmer = await User.findById(farmerId);
  if (!farmer) throw new Error('Farmer not found');

  const pref = await WeatherPreference.findOne({ farmer: farmerId });
  const alertMode = options.alertLocationMode || pref?.alertLocationMode || 'both';

  let locationType = options.locationType || (alertMode === 'current' ? 'current' : 'farm');
  let lat, lon, locName, farmLocationDoc = null;

  if (locationType === 'current' && pref?.currentLocation?.latitude != null && pref?.currentLocation?.longitude != null) {
    lat = pref.currentLocation.latitude;
    lon = pref.currentLocation.longitude;
    locName = pref.currentLocation.name || 'Current Device Location';
  } else {
    locationType = 'farm';
    farmLocationDoc = await resolveFarmerLocation(farmer, options.locationId || options.farmLocationId);
    lat = farmLocationDoc.latitude;
    lon = farmLocationDoc.longitude;
    const parts = [farmLocationDoc.village, farmLocationDoc.taluka, farmLocationDoc.district].filter(Boolean);
    locName = farmLocationDoc.farmName ? `${farmLocationDoc.farmName} (${parts.join(', ')})` : (parts.join(', ') || 'माझे शेत');
  }

  // Fetch real weather data from Open-Meteo via caching layer
  const weatherRes = await fetchWeatherData(lat, lon, false);
  const current = weatherRes.current || {};
  const daily = weatherRes.daily || [];
  const hourly = weatherRes.hourly || [];
  const today = daily[0] || {};
  const tomorrow = daily[1] || {};

  // Fetch active alerts for this farmer
  const activeAlerts = await WeatherAlert.find({
    farmer: farmerId,
    expiryTime: { $gte: new Date() },
  }).sort({ severity: -1, createdAt: -1 }).limit(5);

  // Fetch active crops
  const activeCrops = await Crop.find({
    farmer: farmerId,
    status: { $ne: 'harvested' },
  }).select('cropName variety acreage sowingDate').limit(10);

  const rainProbToday = today.rainProbabilityPercent ?? (current.precipitation ? 80 : 0);
  const rainMmToday = today.precipitationExpectedMm ?? today.precipitationSumMm ?? 0;
  const tempCurrent = current.temperature != null ? Math.round(current.temperature) : (today.tempMaxC ? Math.round(today.tempMaxC) : 32);
  const tempMax = today.tempMaxC != null ? Math.round(today.tempMaxC) : 34;
  const tempMin = today.tempMinC != null ? Math.round(today.tempMinC) : 20;
  const humidity = current.relativeHumidity ?? 65;
  const windSpeed = current.windSpeedKmh != null ? Math.round(current.windSpeedKmh) : (today.windSpeedMaxKmh ? Math.round(today.windSpeedMaxKmh) : 15);
  const windDir = current.windDirectionCompass || 'नैऋत्य';
  const weatherDescMr = current.weatherDescriptionMr || today.weatherDescriptionMr || 'अंशतः ढगाळ';
  const weatherDescEn = current.weatherDescriptionEn || today.weatherDescriptionEn || 'Partly cloudy';

  const rainProbTomorrow = tomorrow.rainProbabilityPercent ?? 0;
  const rainMmTomorrow = tomorrow.precipitationExpectedMm ?? tomorrow.precipitationSumMm ?? 0;
  const tempMaxTomorrow = tomorrow.tempMaxC != null ? Math.round(tomorrow.tempMaxC) : null;
  const tempMinTomorrow = tomorrow.tempMinC != null ? Math.round(tomorrow.tempMinC) : null;
  const weatherDescTomorrowMr = tomorrow.weatherDescriptionMr || 'हवामान अनुकूल';

  return {
    success: true,
    location: {
      name: locName,
      type: locationType,
      latitude: lat,
      longitude: lon,
      farmId: farmLocationDoc?._id || null,
    },
    activeLocation: {
      name: locName,
      displayName: locName,
      type: locationType,
      latitude: lat,
      longitude: lon,
      farmId: farmLocationDoc?._id || null,
    },
    lastUpdated: weatherRes.lastUpdated || new Date(),
    isCached: weatherRes.isCached || false,
    isStale: weatherRes.isStale || false,
    current: {
      temperature: tempCurrent,
      temperatureC: tempCurrent,
      apparentTemperatureC: current.apparentTemperature,
      humidityPercent: humidity,
      windSpeed: windSpeed,
      windSpeedKmh: windSpeed,
      windDirection: windDir,
      precipitationProbability: rainProbToday,
      conditionMr: weatherDescMr,
      conditionEn: weatherDescEn,
      isDay: current.isDay,
    },
    today: {
      date: today.date || new Date().toISOString().split('T')[0],
      tempMaxC: tempMax,
      tempMinC: tempMin,
      rainProbabilityPercent: rainProbToday,
      precipitationExpectedMm: rainMmToday,
      windSpeedMaxKmh: today.windSpeedMaxKmh,
      uvIndexMax: today.uvIndexMax,
      conditionMr: today.weatherDescriptionMr || weatherDescMr,
      conditionEn: today.weatherDescriptionEn || weatherDescEn,
      sunrise: today.sunrise,
      sunset: today.sunset,
    },
    tomorrow: {
      date: tomorrow.date,
      tempMaxC: tempMaxTomorrow,
      tempMinC: tempMinTomorrow,
      rainProbabilityPercent: rainProbTomorrow,
      precipitationExpectedMm: rainMmTomorrow,
      windSpeedMaxKmh: tomorrow.windSpeedMaxKmh,
      conditionMr: weatherDescTomorrowMr,
    },
    hourlyUpcoming: (hourly || []).slice(0, 12).map((h) => ({
      time: h.time,
      tempC: h.temperature_2m,
      rainProb: h.precipitation_probability,
      rainMm: h.precipitation,
      windKmh: h.wind_speed_10m,
    })),
    dailyForecast: (daily || []).slice(0, 7).map((d) => ({
      date: d.date,
      tempMaxC: d.tempMaxC,
      tempMinC: d.tempMinC,
      rainProb: d.rainProbabilityPercent,
      rainMm: d.precipitationExpectedMm,
      conditionMr: d.weatherDescriptionMr,
    })),
    activeAlerts: activeAlerts.map((a) => ({
      titleMr: a.titleMr,
      titleEn: a.titleEn,
      severity: a.severity,
      messageMr: a.messageMr,
      precautionMr: a.precautionMr,
      locationName: a.locationName,
    })),
    registeredCrops: activeCrops.map((c) => ({
      name: c.cropName,
      variety: c.variety,
      acreage: c.acreage,
    })),
  };
}

/**
 * Format human-friendly Marathi agricultural weather explanation
 */
function formatWeatherExplanationMarathi(wContext, queryIntent = 'general') {
  if (!wContext || !wContext.location) {
    return 'सध्या हवामान माहिती उपलब्ध नाही. कृपया इंटरनेट तपासा.';
  }

  const loc = wContext.location.name || 'आपले शेत';
  const c = wContext.current || {};
  const t = wContext.today || {};
  const tm = wContext.tomorrow || {};

  const rainProb = t.rainProbabilityPercent ?? 0;
  const rainMm = t.precipitationExpectedMm ?? 0;
  const temp = c.temperatureC ?? t.tempMaxC ?? 32;
  const tempMax = t.tempMaxC ?? temp;
  const tempMin = t.tempMinC ?? 20;
  const humidity = c.humidityPercent ?? 65;
  const wind = c.windSpeedKmh ?? 15;
  const crops = (wContext.registeredCrops || []).map((cr) => cr.name).filter(Boolean);

  // Spraying advice
  const sprayFeasible = rainProb < 40 && wind < 18;
  const sprayReason = !sprayFeasible
    ? (rainProb >= 40 ? 'पावसाची शक्यता असल्याने फवारणीचे औषध वाहून जाण्याचा धोका आहे.' : 'वाऱ्याचा वेग जास्त असल्याने फवारा उडून औषध वाया जाऊ शकते.')
    : 'वातावरण शांत असून पाऊस व वाऱ्याचा अडथळा नाही.';

  if (queryIntent === 'spray') {
    return `🌿 **${loc} — आज फवारणी करावी का? कृषी सल्ला:**\n\n` +
      `${sprayFeasible ? '✅ **आज फवारणीसाठी हवामान सर्वसाधारणपणे अनुकूल आहे:**' : '⚠️ **आज फवारणी करणे टाळावे किंवा काळजीपूर्वक विचार करावा:**'}\n\n` +
      `• **वाऱ्याचा वेग:** ${wind} km/h (${wind > 15 ? '⚠️ वारा जास्त आहे' : '✅ वारा शांत आहे'})\n` +
      `• **पावसाची शक्यता:** ${rainProb}% (${rainProb > 40 ? '⚠️ पावसाची शक्यता आहे' : '✅ पावसाचा धोका कमी आहे'})\n` +
      `• **आर्द्रता:** ${humidity}%\n` +
      `• **तापमान:** ${temp}°C\n\n` +
      `🌱 **महत्त्वाच्या सूचना:**\n` +
      `१. दुपारी ११ ते ४ या कडक उन्हाच्या वेळेत फवारणी पूर्णपणे टाळा.\n` +
      `२. फवारणी सकाळी लवकर (७ ते १०) किंवा संध्याकाळी थंड वेळेत (४ ते ६) करावी.\n` +
      `३. फवारणी द्रावणात चांगल्या दर्जाचे स्टिकर/स्प्रेडर वापरावे.\n\n` +
      `⚠️ *टीप: कीटकनाशक वापरण्यापूर्वी स्थानिक कृषी विज्ञान केंद्र (KVK) चा अधिकृत सल्ला घ्या.*`;
  }

  if (queryIntent === 'rain') {
    return `🌧️ **${loc} — आज पावसाचा अंदाज:**\n\n` +
      `• **पावसाची शक्यता:** ${rainProb}%\n` +
      `• **अपेक्षित पाऊस:** ${rainMm} मिमी\n` +
      `• **हवामानाची स्थिती:** ${t.conditionMr || c.conditionMr || 'ढगाळ'}\n\n` +
      `${rainProb >= 60 ? `⚠️ **जोरदार पावसाची शक्यता (${rainProb}%):** शेतात पाणी साचणार नाही यासाठी चर मोकळे ठेवा आणि काढणी केलेला माल सुरक्षित शेडमध्ये ठेवा.` : (rainProb >= 35 ? `⛅ **हलक्या ते मध्यम पावसाची शक्यता (${rainProb}%):** फवारणी किंवा सिंचनाचे काम करताना स्थानिक ढगांची स्थिती तपासा.` : `☀️ **पाऊस पडण्याची शक्यता कमी (${rainProb}%):** हवामान मुख्यतः कोरडे राहू शकते, शेतीची दैनंदिन कामे चालू ठेवता येतील.`)}\n\n` +
      `💡 *टीप: ${rainProb}% शक्यता म्हणजे त्या संपूर्ण भागात पाऊस पडण्याची शक्यता ${rainProb}% आहे. याचा अर्थ शेताच्या ${rainProb}% क्षेत्रावर पाऊस असा नाही.*`;
  }

  if (queryIntent === 'tomorrow') {
    return `📅 **${loc} — उद्याचा हवामान अंदाज (${tm.date || 'उद्या'}):**\n\n` +
      `• **हवामानाची स्थिती:** ${tm.conditionMr || 'हवामान अनुकूल'}\n` +
      `• **तापमान:** किमान ${tm.tempMinC ?? '--'}°C ते कमाल ${tm.tempMaxC ?? '--'}°C\n` +
      `• **पावसाची शक्यता:** ${tm.rainProbabilityPercent ?? 0}%\n` +
      `• **अपेक्षित पाऊस:** ${tm.precipitationExpectedMm ?? 0} मिमी\n` +
      `• **वाऱ्याचा वेग:** ${tm.windSpeedMaxKmh ?? '--'} km/h\n\n` +
      `🌱 **उद्यासाठी शेती सल्ला:**\n` +
      `${(tm.rainProbabilityPercent ?? 0) >= 50 ? 'पावसाचा अंदाज लक्षात घेऊन खते किंवा फवारणीचे नियोजन पुढे ढकलावे.' : 'उद्याचे हवामान शेतीकामांसाठी अनुकूल राहण्याचा अंदाज आहे.'}\n\n` +
      `💡 *टीप: प्रत्यक्ष शेतातील हवामान परिस्थिती व स्थानिक कृषी सल्ला तपासा.*`;
  }

  if (queryIntent === 'temperature') {
    return `🌡️ **${loc} — आजचे तापमान तपशील:**\n\n` +
      `• **सध्याचे तापमान:** ${temp}°C\n` +
      `• **कमाल तापमान (दिवसा):** ${tempMax}°C\n` +
      `• **किमान तापमान (रात्री):** ${tempMin}°C\n` +
      `• **हवेतील आर्द्रता:** ${humidity}%\n\n` +
      `🌱 **पिकांसाठी स्थिती:**\n` +
      `${tempMax >= 38 ? '🔥 कडक उन्हामुळे बाष्पीभवन वेगाने होते. पिकांना हलके व नियमित पाणी द्यावे आणि ओलावा टिकवण्यासाठी आच्छादन वापरावे.' : 'सध्याचे तापमान पिकांच्या सामान्य वाढीसाठी योग्य आहे.'}\n\n` +
      `💡 *टीप: तापमानानुसार सिंचनाची वेळ सकाळी किंवा संध्याकाळी ठेवावी.*`;
  }

  if (queryIntent === 'crops') {
    return `🌾 **${loc} — पिकांवर हवामानाचा संभाव्य परिणाम:**\n\n` +
      `सध्याचे हवामान: तापमान ${temp}°C, पाऊस शक्यता ${rainProb}%, आर्द्रता ${humidity}%, वारा ${wind} km/h.\n` +
      `${crops.length > 0 ? `तुमची नोंदणीकृत पिके: **${crops.join(', ')}**\n\n` : '\n'}` +
      `🌱 **संभाव्य परिणाम व घ्यावयाची काळजी:**\n` +
      `• **आर्द्रता (${humidity}%):** ${humidity >= 70 ? 'हवेत ओलावा जास्त असल्याने बुरशीजन्य रोगांचा प्रादुर्भाव होऊ शकतो; पानांवर लक्ष ठेवा.' : 'आर्द्रता सामान्य असल्याने बुरशीचा धोका मर्यादित आहे.'}\n` +
      `• **पाऊस (${rainProb}%):** ${rainProb >= 50 ? 'पाऊस झाल्यास शेतात पाणी साचणार नाही याची खबरदारी घ्या.' : 'जमिनीतील ओलावा तपासूनच सिंचन द्या.'}\n` +
      `• **वारा (${wind} km/h):** ${wind >= 25 ? 'वाऱ्याचा वेग जास्त असल्याने उंच पिकांची आधार बांधणी तपासा.' : 'वारा मर्यादित असल्याने पिकांना धोका नाही.'}\n\n` +
      `⚠️ *टीप: हे सामान्य हवामानशास्त्रीय मार्गदर्शन आहे. प्रत्यक्ष कृषी निर्णयांसाठी कृषी विज्ञान केंद्र (KVK) चा सल्ला घ्या.*`;
  }

  // Default: General explanation matching Section 3 of prompt
  return `नक्की! तुमच्या **${loc}** ठिकाणचा सध्याचा हवामान अंदाज सोप्या भाषेत समजावून सांगतो:\n\n` +
    `🌧️ **पावसाची शक्यता: ${rainProb}%**\n` +
    `${rainProb >= 50 ? `याचा अर्थ त्या ठिकाणी पाऊस पडण्याची शक्यता जास्त आहे. याचा अर्थ ${rainProb}% शेतावर पाऊस पडेल असा नाही, तर अनुकूल वातावरणामुळे पावसाची शक्यता ${rainProb}% आहे.` : `आज पाऊस पडण्याची शक्यता कमी (${rainProb}%) आहे.`}\n\n` +
    `🌡️ **तापमान: ${temp}°C** (कमाल ${tempMax}°C / किमान ${tempMin}°C)\n` +
    `${tempMax >= 36 ? `आज वातावरण उष्ण राहण्याची शक्यता आहे.` : `आज हवामान पिकांसाठी सर्वसाधारणपणे अनुकूल आहे.`}\n\n` +
    `💧 **आर्द्रता: ${humidity}%**\n` +
    `${humidity >= 70 ? `हवेत ओलावा जास्त आहे.` : `हवेत ओलावा मध्यम आहे.`}\n\n` +
    `🌬️ **वाऱ्याचा वेग: ${wind} km/h (${c.windDirection || 'नैऋत्य'})**\n` +
    `${wind >= 25 ? `वारा वेगाने वाहण्याची शक्यता आहे.` : (wind >= 15 ? `वारा मध्यम वेगाने वाहण्याची शक्यता आहे.` : `वारा शांत व मंद गतीने वाहत आहे.`)}\n\n` +
    `🌱 **शेतीसाठी सूचना:**\n` +
    `${sprayReason} पावसाचा अंदाज लक्षात घेऊन फवारणी किंवा सिंचनाचे नियोजन करा. प्रत्यक्ष परिस्थिती आणि अधिकृत कृषी सल्लाही तपासा.`;
}

module.exports = {
  WMO_CODES,
  MAHARASHTRA_DISTRICTS,
  fetchWeatherData,
  searchLocations,
  reverseGeocodeCoordinates,
  generateSmartAlerts,
  generateCropAdvisories,
  getCompassDirection,
  resolveFarmerLocation,
  getFarmerWeatherContext,
  formatWeatherExplanationMarathi,
};
