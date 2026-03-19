const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate, generateToken } = require('../middleware/auth');
const { sendOTP, verifyOTP } = require('../services/helpers');

// ── POST /api/auth/register ───────────────────────────────────────
router.post('/register', async (req, res, next) => {
  try {
    const { first_name, last_name, email, phone, password } = req.body;

    if (!first_name || !email || !phone || !password) {
      return res.status(400).json({ success: false, message: 'All fields are required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    const db = getDB();
    const existing = db.findOne('users', u => u.email === email || u.phone === phone);
    if (existing) {
      return res.status(409).json({ success: false, message: 'Account with this email or phone already exists' });
    }

    const password_hash = await bcrypt.hash(password, 12);
    const userId = uuidv4();
    const user = db.insert('users', {
      id: userId,
      first_name,
      last_name: last_name || '',
      email,
      phone,
      password_hash,
      kyc_status: 'pending', // must complete KYC
      trust_score: 0,
      wallet_balance: 0,
      locked_balance: 0,
      is_active: true,
      role: 'user',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });

    // Send OTP for phone verification
    await sendOTP(phone, 'registration');

    res.status(201).json({
      success: true,
      message: 'Account created! Please verify your phone number.',
      data: {
        user_id: userId,
        requires_otp: true,
        otp_sent_to: phone.replace(/(\d{2})\d+(\d{3})/, '$1•••$2')
      }
    });
  } catch (err) { next(err); }
});

// ── POST /api/auth/login ──────────────────────────────────────────
router.post('/login', async (req, res, next) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: 'Email/phone and password required' });
    }

    const db = getDB();
    const user = db.findOne('users', u =>
      u.email === identifier || u.phone === identifier
    );

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    if (!user.is_active) {
      return res.status(403).json({ success: false, message: 'Account suspended. Contact support.' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    // Send OTP for 2FA
    await sendOTP(user.phone, 'login');

    res.json({
      success: true,
      message: 'Password verified. OTP sent for 2-factor authentication.',
      data: {
        user_id: user.id,
        requires_otp: true,
        otp_sent_to: user.phone.replace(/(\d{2})\d+(\d{3})/, '$1•••$2')
      }
    });
  } catch (err) { next(err); }
});

// ── POST /api/auth/verify-otp ─────────────────────────────────────
router.post('/verify-otp', async (req, res, next) => {
  try {
    const { user_id, otp, purpose } = req.body;
    if (!user_id || !otp) {
      return res.status(400).json({ success: false, message: 'user_id and otp required' });
    }

    const db = getDB();
    const user = db.findOne('users', u => u.id === user_id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const result = await verifyOTP(user.phone, otp, purpose || 'login');
    if (!result.valid) {
      return res.status(400).json({ success: false, message: result.message });
    }

    const token = generateToken(user.id, user.role);

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        token,
        user: sanitizeUser(user)
      }
    });
  } catch (err) { next(err); }
});

// ── POST /api/auth/resend-otp ─────────────────────────────────────
router.post('/resend-otp', async (req, res, next) => {
  try {
    const { user_id } = req.body;
    const db = getDB();
    const user = db.findOne('users', u => u.id === user_id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    await sendOTP(user.phone, 'login');
    res.json({ success: true, message: 'OTP resent' });
  } catch (err) { next(err); }
});

// ── GET /api/auth/me ──────────────────────────────────────────────
router.get('/me', authenticate, (req, res) => {
  res.json({ success: true, data: { user: sanitizeUser(req.user) } });
});

// ── POST /api/auth/change-password ───────────────────────────────
router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;
    const valid = await bcrypt.compare(current_password, req.user.password_hash);
    if (!valid) return res.status(400).json({ success: false, message: 'Current password incorrect' });
    if (new_password.length < 8) return res.status(400).json({ success: false, message: 'Password must be 8+ chars' });

    const hash = await bcrypt.hash(new_password, 12);
    getDB().update('users', u => u.id === req.userId, { password_hash: hash });
    res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) { next(err); }
});

// ── Helpers ───────────────────────────────────────────────────────
function sanitizeUser(user) {
  const { password_hash, ...safe } = user;
  return safe;
}

module.exports = router;
