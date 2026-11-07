require('dotenv').config();
const mongoose = require('mongoose');

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null };
}

// Reset cache if connection is closed or disconnected
mongoose.connection.on('disconnected', () => {
  if (cached) {
    cached.conn = null;
    cached.promise = null;
  }
});

const connectDB = async () => {
  // Return active connection if already connected (readyState 1 = connected)
  if (cached.conn && cached.conn.readyState === 1) {
    return cached.conn;
  }

  // If connection is in broken/disconnected state, reset
  if (cached.conn && cached.conn.readyState !== 1) {
    cached.conn = null;
    cached.promise = null;
  }

  if (!cached.promise) {
    const mongoURI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/farm_ledger';
    const isDev = process.env.NODE_ENV !== 'production';

    const opts = {
      bufferCommands: false,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10,
      // On localhost/dev machines where local antivirus/firewall (e.g. Avast SSL Shield)
      // inspects port 27017 TLS, allow local TLS certificate tolerance. In production, standard strict validation applies.
      ...(isDev ? { tlsAllowInvalidCertificates: true } : {}),
    };

    cached.promise = mongoose.connect(mongoURI, opts).then((conn) => {
      console.log(` MongoDB Connected: ${conn.connection.host} / ${conn.connection.name}`);
      return conn;
    });
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (error) {
    cached.promise = null;
    cached.conn = null;
    console.error(` MongoDB Connection Error: ${error.message}`);
    throw error;
  }
};

module.exports = connectDB;
