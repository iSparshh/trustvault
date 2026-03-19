const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const { getDB } = require('../models/db');
const { authenticate } = require('../middleware/auth');

// ── GET /api/users/profile ────────────────────────────────────────
router.get('/profile', authenticate, (req, res) => {
  const db = getDB();
  const user = req.user;
  const deals = db.findMany('deals', d => d.buyer_id === user.id || d.seller_id === user.id);
  const completed = deals.filter(d => d.status === 'completed');
  const totalVolume = completed.reduce((s, d) => s + d.amount, 0);
  const successRate = deals.length ? Math.round((completed.length / deals.length) * 100) : 100;

  const { password_hash, ...safe } = user;
  res.json({
    success: true,
    data: {
      user: safe,
      stats: {
        total_deals: deals.length,
        completed_deals: completed.length,
        active_deals: deals.filter(d => ['active','in_delivery'].includes(d.status)).length,
        disputed_deals: deals.filter(d => d.status === 'disputed').length,
        total_volume: totalVolume,
        success_rate: successRate
      }
    }
  });
});

// ── PUT /api/users/profile ────────────────────────────────────────
router.put('/profile', authenticate, (req, res, next) => {
  try {
    const { first_name, last_name, email } = req.body;
    const db = getDB();

    if (email && email !== req.user.email) {
      const existing = db.findOne('users', u => u.email === email && u.id !== req.userId);
      if (existing) return res.status(409).json({ success: false, message: 'Email already in use' });
    }

    const updated = db.update('users', u => u.id === req.userId, {
      ...(first_name && { first_name }),
      ...(last_name  && { last_name }),
      ...(email      && { email })
    });

    const { password_hash, ...safe } = updated;
    res.json({ success: true, message: 'Profile updated', data: { user: safe } });
  } catch (err) { next(err); }
});

// ── GET /api/users/trust-score ────────────────────────────────────
router.get('/trust-score', authenticate, (req, res) => {
  const db = getDB();
  const deals = db.findMany('deals', d => d.buyer_id === req.userId || d.seller_id === req.userId);
  const completed = deals.filter(d => d.status === 'completed').length;
  const disputed  = deals.filter(d => d.status === 'disputed').length;
  const score     = req.user.trust_score || 0;

  const factors = [
    { label: 'KYC Verified',       weight: 2.0, achieved: req.user.kyc_status === 'verified' },
    { label: 'Deals Completed',    weight: 1.5, achieved: completed >= 1 },
    { label: 'No Disputes',        weight: 1.0, achieved: disputed === 0 },
    { label: 'Phone Verified',     weight: 0.5, achieved: true },
    { label: '5+ Deals Done',      weight: 0.5, achieved: completed >= 5 },
    { label: 'Bank Account Linked',weight: 0.5, achieved: false }
  ];

  res.json({
    success: true,
    data: {
      score,
      tier: score >= 4.5 ? 'platinum' : score >= 3.5 ? 'gold' : score >= 2 ? 'silver' : 'bronze',
      factors,
      percentile: score >= 4.5 ? 'Top 5%' : score >= 3.5 ? 'Top 20%' : 'Building reputation'
    }
  });
});

// ── GET /api/users/notifications ──────────────────────────────────
router.get('/notifications', authenticate, (req, res) => {
  const db = getDB();
  const notifs = db.findMany('notifications', n => n.user_id === req.userId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 30);
  res.json({
    success: true,
    data: { notifications: notifs, unread: notifs.filter(n => !n.read).length }
  });
});

// ── PUT /api/users/notifications/read-all ─────────────────────────
router.put('/notifications/read-all', authenticate, (req, res) => {
  const db = getDB();
  db.findMany('notifications', n => n.user_id === req.userId && !n.read)
    .forEach(n => db.update('notifications', x => x.id === n.id, { read: true }));
  res.json({ success: true, message: 'All notifications marked read' });
});

// ── GET /api/users/dashboard-summary ─────────────────────────────
router.get('/dashboard-summary', authenticate, (req, res) => {
  const db   = getDB();
  const user = req.user;
  const deals = db.findMany('deals', d => d.buyer_id === user.id || d.seller_id === user.id);
  const txs   = db.findMany('wallet_transactions', t => t.user_id === user.id && t.status === 'completed');

  res.json({
    success: true,
    data: {
      wallet: {
        available: user.wallet_balance  || 0,
        locked:    user.locked_balance  || 0
      },
      deals: {
        total:     deals.length,
        active:    deals.filter(d => ['active','in_delivery'].includes(d.status)).length,
        pending:   deals.filter(d => d.status === 'pending').length,
        completed: deals.filter(d => d.status === 'completed').length,
        disputed:  deals.filter(d => d.status === 'disputed').length
      },
      trust_score: user.trust_score || 0,
      kyc_status:  user.kyc_status,
      recent_deals: deals
        .sort((a,b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 3)
    }
  });
});

// ── DELETE /api/users/account ─────────────────────────────────────
router.delete('/account', authenticate, async (req, res, next) => {
  try {
    const { password } = req.body;
    const valid = await bcrypt.compare(password, req.user.password_hash);
    if (!valid) return res.status(401).json({ success: false, message: 'Incorrect password' });

    const db = getDB();
    const activeDeals = db.findMany('deals', d =>
      (d.buyer_id === req.userId || d.seller_id === req.userId) &&
      ['active','in_delivery','pending','disputed'].includes(d.status)
    );
    if (activeDeals.length) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete account with ${activeDeals.length} active deal(s). Resolve them first.`
      });
    }

    db.update('users', u => u.id === req.userId, { is_active: false, email: `deleted_${Date.now()}@trustvault.in` });
    res.json({ success: true, message: 'Account deactivated successfully' });
  } catch (err) { next(err); }
});

module.exports = router;
