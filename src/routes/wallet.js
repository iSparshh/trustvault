const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate } = require('../middleware/auth');

// ── GET /api/wallet/balance ───────────────────────────────────────
router.get('/balance', authenticate, (req, res) => {
  const user = req.user;
  res.json({
    success: true,
    data: {
      available_balance: user.wallet_balance || 0,
      locked_balance:    user.locked_balance || 0,
      total_balance:    (user.wallet_balance || 0) + (user.locked_balance || 0)
    }
  });
});

// ── GET /api/wallet/transactions ──────────────────────────────────
router.get('/transactions', authenticate, (req, res) => {
  const db = getDB();
  const { limit = 20, offset = 0, type } = req.query;
  let txs = db.findMany('wallet_transactions', t => t.user_id === req.userId);
  if (type) txs = txs.filter(t => t.type === type);
  txs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  res.json({
    success: true,
    data: {
      transactions: txs.slice(parseInt(offset), parseInt(offset) + parseInt(limit)),
      total: txs.length
    }
  });
});

// ── POST /api/wallet/initiate-add-money ───────────────────────────
// Step 1: Create Razorpay order
router.post('/initiate-add-money', authenticate, (req, res, next) => {
  try {
    const { amount, payment_method } = req.body;
    if (!amount || amount < 100) {
      return res.status(400).json({ success: false, message: 'Minimum add amount is ₹100' });
    }
    if (amount > 500000) {
      return res.status(400).json({ success: false, message: 'Maximum add amount is ₹5,00,000 per transaction' });
    }

    // In production: create actual Razorpay order
    // const Razorpay = require('razorpay');
    // const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
    // const order = await razorpay.orders.create({ amount: amount * 100, currency: 'INR', receipt: uuidv4() });

    const orderId = 'order_' + uuidv4().replace(/-/g,'').substr(0,16);
    res.json({
      success: true,
      data: {
        order_id: orderId,
        amount,
        currency: 'INR',
        razorpay_key: process.env.RAZORPAY_KEY_ID || 'YOUR_RAZORPAY_KEY_ID',
        prefill: {
          name:    `${req.user.first_name} ${req.user.last_name}`,
          email:   req.user.email,
          contact: req.user.phone
        }
      }
    });
  } catch (err) { next(err); }
});

// ── POST /api/wallet/confirm-add-money ────────────────────────────
// Step 2: Verify Razorpay payment signature and credit wallet
router.post('/confirm-add-money', authenticate, (req, res, next) => {
  try {
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature, amount } = req.body;

    // In production: verify signature
    // const crypto = require('crypto');
    // const expectedSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    //   .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
    // if (expectedSig !== razorpay_signature) return res.status(400).json({ success: false, message: 'Payment verification failed' });

    if (!amount || amount < 100) {
      return res.status(400).json({ success: false, message: 'Invalid amount' });
    }

    const db = getDB();
    const user = req.user;
    const newBalance = (user.wallet_balance || 0) + amount;

    db.update('users', u => u.id === req.userId, { wallet_balance: newBalance });
    db.insert('wallet_transactions', {
      id: uuidv4(),
      user_id: req.userId,
      type: 'credit',
      amount,
      balance_after: newBalance,
      description: 'Money added via Razorpay',
      reference: razorpay_payment_id || `PAY_${Date.now()}`,
      status: 'completed',
      payment_id: razorpay_payment_id || null,
      created_at: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `₹${amount.toLocaleString('en-IN')} added to your TrustVault wallet`,
      data: { new_balance: newBalance, amount_added: amount }
    });
  } catch (err) { next(err); }
});

// ── POST /api/wallet/withdraw ─────────────────────────────────────
router.post('/withdraw', authenticate, (req, res, next) => {
  try {
    const { amount, bank_account_id } = req.body;
    const user = req.user;

    if (user.kyc_status !== 'verified') {
      return res.status(403).json({ success: false, message: 'Complete KYC before withdrawing' });
    }
    if (!amount || amount < 100) {
      return res.status(400).json({ success: false, message: 'Minimum withdrawal is ₹100' });
    }
    if (amount > (user.wallet_balance || 0)) {
      return res.status(400).json({
        success: false,
        message: `Insufficient balance. Available: ₹${user.wallet_balance || 0}`
      });
    }

    const db = getDB();
    const newBalance = (user.wallet_balance || 0) - amount;
    db.update('users', u => u.id === req.userId, { wallet_balance: newBalance });
    db.insert('wallet_transactions', {
      id: uuidv4(),
      user_id: req.userId,
      type: 'debit',
      amount,
      balance_after: newBalance,
      description: 'Withdrawal to bank account',
      reference: `WD_${Date.now()}`,
      status: 'processing', // In prod: initiate IMPS/NEFT payout
      created_at: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `₹${amount} withdrawal initiated. Will reflect in 1-2 working days.`,
      data: { new_balance: newBalance, amount_withdrawn: amount }
    });
  } catch (err) { next(err); }
});

// ── GET /api/wallet/summary ───────────────────────────────────────
router.get('/summary', authenticate, (req, res) => {
  const db = getDB();
  const txs = db.findMany('wallet_transactions', t => t.user_id === req.userId && t.status === 'completed');
  const totalIn   = txs.filter(t => t.type === 'credit').reduce((s, t) => s + t.amount, 0);
  const totalOut  = txs.filter(t => ['debit','lock'].includes(t.type)).reduce((s, t) => s + t.amount, 0);
  const released  = txs.filter(t => t.type === 'release').reduce((s, t) => s + t.amount, 0);

  res.json({
    success: true,
    data: {
      total_deposited: totalIn,
      total_withdrawn: txs.filter(t=>t.type==='debit').reduce((s,t)=>s+t.amount,0),
      total_in_escrow: req.user.locked_balance || 0,
      total_released:  released,
      transaction_count: txs.length
    }
  });
});

module.exports = router;
