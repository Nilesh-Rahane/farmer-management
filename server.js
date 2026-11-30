require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const morgan = require('morgan');
const connectDB = require('./config/db');
const {
  sanitizeInputMiddleware,
  securityHeadersMiddleware,
  getCorsOptions,
} = require('./middleware/security');

const app = express();
app.set('trust proxy', 1);

// Security & Core Middlewares
app.use(securityHeadersMiddleware);
app.use(cors(getCorsOptions()));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(sanitizeInputMiddleware);

if (process.env.NODE_ENV !== 'production') {
  app.use(morgan('dev'));
  // On local dev environments with antivirus/firewall HTTPS inspection (e.g. Avast Web Shield),
  // tolerate intercepted certificates so outbound Open-Meteo API calls succeed locally.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

// Serve static assets from public directory
app.use(express.static(path.join(__dirname, 'public')));

// Database connection middleware for API requests
app.use('/api', async (req, res, next) => {
  if (req.path === '/health') return next();
  try {
    await connectDB();
    next();
  } catch (err) {
    console.error('Database connection error in request:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Database connection failed. Please check MONGODB_URI environment variable and MongoDB Atlas network access.',
    });
  }
});

// API Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/farmer', require('./routes/farmer'));
app.use('/api/worker', require('./routes/worker'));
app.use('/api/seed', require('./routes/seed'));
app.use('/api/cron', require('./routes/cron'));

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    system: 'Farm Ledger Management System',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// Fallback to index.html for SPA client navigation
app.use((req, res, next) => {
  // If request is for an API route that wasn't handled, return 404 JSON
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, message: 'API route not found' });
  }
  // Otherwise serve SPA index.html
  if (req.method === 'GET') {
    const indexPath = path.join(__dirname, 'public', 'index.html');
    if (fs.existsSync(indexPath)) {
      return res.sendFile(indexPath);
    }
    return res.status(404).send('Not Found');
  }
  next();
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);

  if (err.message && err.message.startsWith('CORS policy:')) {
    return res.status(403).json({ success: false, message: 'Cross-origin request denied by CORS policy.' });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((val) => val.message);
    return res.status(400).json({ success: false, message: messages.join(', ') });
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return res.status(400).json({
      success: false,
      message: `An account or record with this ${field} already exists.`,
    });
  }

  // CastError (invalid ObjectId)
  if (err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      message: `Invalid format for resource identifier: ${err.value}`,
    });
  }

  const isProd = process.env.NODE_ENV === 'production';
  const statusCode = err.status || 500;
  res.status(statusCode).json({
    success: false,
    message: isProd && statusCode >= 500 ? 'Internal Server Error' : (err.message || 'Internal Server Error'),
  });
});

let server;
if (require.main === module) {
  const PORT = process.env.PORT || 5000;

  (async () => {
    try {
      // Connect to MongoDB first; only start accepting HTTP requests once DB connection is established
      await connectDB();
      server = app.listen(PORT, () => {
        console.log(`Farm Ledger running on port ${PORT}`);
      });
    } catch (err) {
      console.error('Fatal: Failed to connect to database. Server will not start accepting requests until database is reachable:', err.message);
      process.exit(1);
    }
  })();
}

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  if (server) {
    server.close(() => {
      console.log('HTTP server closed');
    });
  }
});

module.exports = app;
