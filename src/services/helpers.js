const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');

// In production: use Twilio for SMS, SendGrid/Nodemailer for email
// For demo: OTP is always 123456 or logged to console

const OTP_EXPIRY_MINUTES = 10;

function generateOTP() {
  // In production: crypto.randomInt(100000, 999999).toString()
  return process.env.NODE_ENV === 'production'
    ? Math.floor(100000 + Math.random() * 900000).toString()
    : '123456'; // Demo OTP — always works
}

async function sendOTP(identifier, purpose = 'login') {
  const db = getDB();
  const otp = generateOTP();
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();

  // Invalidate old OTPs for same identifier
  db.delete('otps', o => o.identifier === identifier && o.purpose === purpose);

  db.insert('otps', {
    id: uuidv4(),
    identifier,
    otp,
    purpose,
    expires_at: expiresAt,
    used: false,
    created_at: new Date().toISOString()
  });

  // Log to console in dev (in prod: send via Twilio/SendGrid)
  console.log(`\n📱 OTP for ${identifier}: \x1b[33m${otp}\x1b[0m (demo mode — always 123456)\n`);

  // In production, uncomment:
  // if (identifier.includes('@')) await sendEmailOTP(identifier, otp);
  // else await sendSMSOTP(identifier, otp);

  return { success: true, message: `OTP sent to ${identifier}` };
}

async function verifyOTP(identifier, otp, purpose = 'login') {
  const db = getDB();
  const record = db.findOne('otps', o =>
    o.identifier === identifier &&
    o.purpose === purpose &&
    !o.used
  );

  if (!record) return { valid: false, message: 'OTP not found. Please request a new one.' };
  if (new Date() > new Date(record.expires_at)) {
    db.delete('otps', o => o.id === record.id);
    return { valid: false, message: 'OTP expired. Please request a new one.' };
  }
  if (record.otp !== otp) return { valid: false, message: 'Incorrect OTP.' };

  // Mark as used
  db.update('otps', o => o.id === record.id, { used: true });
  return { valid: true };
}

// ── Platform Fee Calculator ────────────────────────────────────
function calculateFee(amount) {
  const feeRate = 0.015; // 1.5%
  const maxFee  = 500;
  const fee = Math.min(amount * feeRate, maxFee);
  return {
    amount,
    platform_fee: Math.round(fee * 100) / 100,
    seller_receives: Math.round((amount - fee) * 100) / 100,
    fee_percent: ((fee / amount) * 100).toFixed(2) + '%'
  };
}

// ── Deal Number Generator ─────────────────────────────────────
function generateDealNumber() {
  const year = new Date().getFullYear();
  const seq  = Math.floor(1000 + Math.random() * 8999);
  return `TV-${year}-${seq}`;
}

// ── Deal Link Token ───────────────────────────────────────────
function generateDealLink(dealNumber) {
  const token = Math.random().toString(36).substr(2, 5).toUpperCase();
  return `${dealNumber}-${token}`;
}

// ── Notifications ─────────────────────────────────────────────
function createNotification(userId, title, body, type = 'info', dealId = null) {
  const db = getDB();
  db.insert('notifications', {
    id: uuidv4(),
    user_id: userId,
    title,
    body,
    type,
    deal_id: dealId,
    read: false,
    created_at: new Date().toISOString()
  });
}

module.exports = { sendOTP, verifyOTP, calculateFee, generateDealNumber, generateDealLink, createNotification };
