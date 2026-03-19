const router = require('express').Router();
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { createNotification } = require('../services/helpers');

// ── POST /api/webhooks/razorpay ───────────────────────────────────
// Razorpay sends payment events here
router.post('/razorpay', express_raw_body, (req, res) => {
  try {
    const secret    = process.env.RAZORPAY_WEBHOOK_SECRET || 'webhook_secret';
    const signature = req.headers['x-razorpay-signature'];
    const body      = req.rawBody || JSON.stringify(req.body);

    // Verify signature
    const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
    if (signature && expected !== signature) {
      console.warn('⚠️  Razorpay webhook signature mismatch');
      return res.status(400).json({ success: false, message: 'Invalid signature' });
    }

    const event = req.body;
    console.log(`📩 Razorpay webhook: ${event.event}`);

    switch (event.event) {
      case 'payment.captured':
        handlePaymentCaptured(event.payload.payment.entity);
        break;
      case 'payment.failed':
        handlePaymentFailed(event.payload.payment.entity);
        break;
      case 'order.paid':
        handleOrderPaid(event.payload.order.entity, event.payload.payment.entity);
        break;
      case 'refund.created':
        handleRefundCreated(event.payload.refund.entity);
        break;
      default:
        console.log(`Unhandled event: ${event.event}`);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Webhook error:', err);
    res.status(500).json({ success: false });
  }
});

// ── Event Handlers ────────────────────────────────────────────────
function handlePaymentCaptured(payment) {
  const db = getDB();
  const amountInRupees = payment.amount / 100;

  // Find pending wallet top-up by order_id stored in notes
  const userId = payment.notes?.user_id;
  if (!userId) return;

  const user = db.findOne('users', u => u.id === userId);
  if (!user) return;

  const newBalance = (user.wallet_balance || 0) + amountInRupees;
  db.update('users', u => u.id === userId, { wallet_balance: newBalance });

  db.insert('wallet_transactions', {
    id: uuidv4(),
    user_id: userId,
    type: 'credit',
    amount: amountInRupees,
    balance_after: newBalance,
    description: `Money added via ${payment.method?.toUpperCase() || 'Razorpay'}`,
    reference: payment.id,
    payment_id: payment.id,
    status: 'completed',
    created_at: new Date().toISOString()
  });

  createNotification(userId, '💰 Money Added!', `₹${amountInRupees.toLocaleString('en-IN')} added to your wallet`, 'success');
  console.log(`✅ Wallet credited: ₹${amountInRupees} for user ${userId}`);
}

function handlePaymentFailed(payment) {
  const userId = payment.notes?.user_id;
  if (userId) {
    createNotification(userId, '❌ Payment Failed', `Your payment of ₹${payment.amount/100} failed. Please try again.`, 'error');
  }
  console.log(`❌ Payment failed: ${payment.id}`);
}

function handleOrderPaid(order, payment) {
  console.log(`✅ Order paid: ${order.id} via payment ${payment?.id}`);
}

function handleRefundCreated(refund) {
  const db = getDB();
  console.log(`↩️  Refund created: ${refund.id} — ₹${refund.amount/100}`);
  // In production: find the original transaction and update status
}

// Middleware to capture raw body for signature verification
function express_raw_body(req, res, next) {
  let raw = '';
  req.on('data', chunk => { raw += chunk.toString(); });
  req.on('end', () => {
    req.rawBody = raw;
    try { req.body = JSON.parse(raw); } catch(e) { req.body = {}; }
    next();
  });
}

module.exports = router;
