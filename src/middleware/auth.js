const jwt = require('jsonwebtoken');
const { getDB } = require('../models/db');

const JWT_SECRET = process.env.JWT_SECRET || 'trustvault-super-secret-jwt-key-change-in-production';

function generateToken(userId, role = 'user') {
  return jwt.sign({ userId, role }, JWT_SECRET, { expiresIn: '7d' });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const token = header.split(' ')[1];
    const decoded = verifyToken(token);
    const db = getDB();
    const user = db.findOne('users', u => u.id === decoded.userId);
    if (!user || !user.is_active) {
      return res.status(401).json({ success: false, message: 'Account not found or deactivated' });
    }
    req.user = user;
    req.userId = user.id;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Session expired. Please login again.' });
    }
    return res.status(401).json({ success: false, message: 'Invalid token' });
  }
}

function requireKYC(req, res, next) {
  if (req.user.kyc_status !== 'verified') {
    return res.status(403).json({
      success: false,
      message: 'KYC verification required to perform this action',
      kyc_status: req.user.kyc_status
    });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Admin access required' });
  }
  next();
}

module.exports = { authenticate, requireKYC, requireAdmin, generateToken, verifyToken };
