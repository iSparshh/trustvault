const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate } = require('../middleware/auth');

// ── GET /api/kyc/status ───────────────────────────────────────────
router.get('/status', authenticate, (req, res) => {
  const db = getDB();
  const docs = db.findMany('kyc_docs', d => d.user_id === req.userId);
  const steps = {
    aadhaar:  docs.find(d => d.doc_type === 'aadhaar')  || null,
    selfie:   docs.find(d => d.doc_type === 'selfie')   || null,
    address:  docs.find(d => d.doc_type === 'address')  || null,
    bank:     docs.find(d => d.doc_type === 'bank')     || null,
    pan:      docs.find(d => d.doc_type === 'pan')      || null,
  };
  res.json({
    success: true,
    data: {
      kyc_status: req.user.kyc_status,
      steps,
      completion_percent: calcCompletion(steps)
    }
  });
});

// ── POST /api/kyc/submit ─────────────────────────────────────────
router.post('/submit', authenticate, async (req, res, next) => {
  try {
    const { doc_type, doc_number, doc_data } = req.body;
    const VALID_TYPES = ['aadhaar','pan','selfie','address','bank'];

    if (!VALID_TYPES.includes(doc_type)) {
      return res.status(400).json({ success: false, message: 'Invalid document type' });
    }

    const db = getDB();

    // Remove existing doc of same type
    db.delete('kyc_docs', d => d.user_id === req.userId && d.doc_type === doc_type);

    const doc = db.insert('kyc_docs', {
      id: uuidv4(),
      user_id: req.userId,
      doc_type,
      doc_number: doc_number || null,
      doc_data: doc_data || null, // base64 in real impl; store S3 URL in prod
      status: 'pending', // pending → verified/rejected
      submitted_at: new Date().toISOString(),
      reviewed_at: null,
      rejection_reason: null
    });

    // Auto-approve in demo after 2 seconds (in prod: manual/automated review)
    setTimeout(() => {
      db.update('kyc_docs', d => d.id === doc.id, { status: 'verified', reviewed_at: new Date().toISOString() });
      checkAndUpdateKYCStatus(req.userId, db);
    }, 2000);

    res.json({
      success: true,
      message: `${doc_type} document submitted for verification`,
      data: { doc_id: doc.id, status: 'pending' }
    });
  } catch (err) { next(err); }
});

// ── POST /api/kyc/verify-aadhaar-otp ─────────────────────────────
router.post('/verify-aadhaar-otp', authenticate, (req, res) => {
  // In production: integrate with UIDAI / DigiLocker API
  res.json({ success: true, message: 'Aadhaar OTP verified (demo)', data: { verified: true } });
});

// ── GET /api/kyc/digilocker ───────────────────────────────────────
router.get('/digilocker', authenticate, (req, res) => {
  // In production: redirect to DigiLocker OAuth flow
  res.json({
    success: true,
    message: 'DigiLocker integration',
    data: {
      redirect_url: `https://digilocker.gov.in/oauth2/1/authorize?response_type=code&client_id=YOUR_CLIENT_ID&redirect_uri=${process.env.BASE_URL}/api/kyc/digilocker/callback`
    }
  });
});

// ── Helpers ───────────────────────────────────────────────────────
function calcCompletion(steps) {
  const required = ['aadhaar','selfie'];
  const done = Object.entries(steps).filter(([k,v]) => required.includes(k) && v?.status === 'verified').length;
  return Math.round((done / required.length) * 100);
}

function checkAndUpdateKYCStatus(userId, db) {
  const docs = db.findMany('kyc_docs', d => d.user_id === userId && d.status === 'verified');
  const hasAadhaar = docs.some(d => d.doc_type === 'aadhaar');
  const hasSelfie  = docs.some(d => d.doc_type === 'selfie');
  if (hasAadhaar || hasSelfie) {
    db.update('users', u => u.id === userId, {
      kyc_status: hasAadhaar && hasSelfie ? 'verified' : 'partial'
    });
  }
}

module.exports = router;
