/**
 * TrustVault Escrow Platform — Backend Server
 * Stack: Node.js + Express + SQLite (dev) / PostgreSQL (prod)
 */

require('dotenv').config();
const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const path         = require('path');
const rateLimit    = require('express-rate-limit');

const http          = require('http');
const authRoutes   = require('./src/routes/auth');
const kycRoutes    = require('./src/routes/kyc');
const dealRoutes   = require('./src/routes/deals');
const walletRoutes = require('./src/routes/wallet');
const supportRoutes= require('./src/routes/support');
const userRoutes   = require('./src/routes/users');
const webhookRoutes= require('./src/routes/webhooks');

const { initDB }   = require('./src/models/db');
const { errorHandler } = require('./src/middleware/errorHandler');
const { requestLogger } = require('./src/middleware/logger');

const app  = express();
const PORT = process.env.PORT || 4000;

// ── Security Headers ─────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // disabled to allow frontend to load
  crossOriginEmbedderPolicy: false
}));

// ── CORS ─────────────────────────────────────────────────────────
app.use(cors({
  origin: process.env.FRONTEND_URL || '*',
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization']
}));

// ── Rate Limiting ────────────────────────────────────────────────
const globalLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  message: { success: false, message: 'Too many requests. Please try again later.' }
});
const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: 'Too many auth attempts. Try again in 15 minutes.' }
});

app.use(globalLimit);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger);

// ── Static Uploads ───────────────────────────────────────────────
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ── Serve Frontend ───────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../frontend')));

// ── Health Check ─────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'TrustVault API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()) + 's'
  });
});

// ── API Routes ───────────────────────────────────────────────────
app.use('/api/auth',    authLimit, authRoutes);
app.use('/api/kyc',     kycRoutes);
app.use('/api/deals',   dealRoutes);
app.use('/api/wallet',  walletRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/users',   userRoutes);
app.use('/api/webhooks',webhookRoutes);

// ── Serve Frontend for all non-API routes (SPA fallback) ─────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/trustvault.html'));
});

// ── Global Error Handler ─────────────────────────────────────────
app.use(errorHandler);

// ── Start ────────────────────────────────────────────────────────
async function start() {
  try {
    await initDB();
    app.listen(PORT, () => {
      console.log('\n╔══════════════════════════════════════╗');
      console.log('║   🔐 TrustVault API Server           ║');
      console.log(`║   Running on port ${PORT}               ║`);
      console.log(`║   http://localhost:${PORT}              ║`);
      console.log('║   Database: SQLite (dev mode)        ║');
      console.log('╚══════════════════════════════════════╝\n');
    });
  } catch (err) {
    console.error('❌ Server startup failed:', err);
    process.exit(1);
  }
}

start();
module.exports = app;
