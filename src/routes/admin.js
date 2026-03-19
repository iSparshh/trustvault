/**
 * TrustVault Admin API
 * Accessible only with admin JWT role
 * Routes: users, deals, disputes, KYC review, analytics
 */

const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate, requireAdmin } = require('../middleware/auth');

// All admin routes require auth + admin role
router.use(authenticate, requireAdmin);

// ── GET /api/admin/dashboard ──────────────────────────────────────
router.get('/dashboard', (req, res) => {
  const db = getDB();
  const users = db.findMany('users', () => true);
  const deals = db.findMany('deals', () => true);
  const txs   = db.findMany('wallet_transactions', t => t.status === 'completed');

  const totalEscrow = deals
    .filter(d => ['active','in_delivery','disputed'].includes(d.status))
    .reduce((s, d) => s + d.amount, 0);

  const totalVolume = deals
    .filter(d => d.status === 'completed')
    .reduce((s, d) => s + d.amount, 0);

  const totalFees = deals
    .filter(d => d.status === 'completed')
    .reduce((s, d) => s + (d.platform_fee || 0), 0);

  const today = new Date().toDateString();
  const todayDeals = deals.filter(d => new Date(d.created_at).toDateString() === today).length;
  const todayUsers = users.filter(u => new Date(u.created_at).toDateString() === today).length;

  res.json({
    success: true,
    data: {
      overview: {
        total_users:        users.length,
        verified_users:     users.filter(u => u.kyc_status === 'verified').length,
        pending_kyc:        users.filter(u => u.kyc_status === 'pending').length,
        total_deals:        deals.length,
        active_deals:       deals.filter(d => ['active','in_delivery'].includes(d.status)).length,
        disputed_deals:     deals.filter(d => d.status === 'disputed').length,
        completed_deals:    deals.filter(d => d.status === 'completed').length,
        total_escrow_value: totalEscrow,
        total_volume:       totalVolume,
        total_fees_earned:  totalFees,
        new_users_today:    todayUsers,
        new_deals_today:    todayDeals
      },
      recent_disputes: deals.filter(d => d.status === 'disputed')
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 5),
      recent_users: users
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 5)
        .map(({ password_hash, ...u }) => u)
    }
  });
});

// ── GET /api/admin/users ──────────────────────────────────────────
router.get('/users', (req, res) => {
  const db = getDB();
  const { kyc_status, search, limit = 50, offset = 0 } = req.query;
  let users = db.findMany('users', () => true);

  if (kyc_status) users = users.filter(u => u.kyc_status === kyc_status);
  if (search) {
    const q = search.toLowerCase();
    users = users.filter(u =>
      u.email?.toLowerCase().includes(q) ||
      u.phone?.includes(q) ||
      u.first_name?.toLowerCase().includes(q) ||
      u.last_name?.toLowerCase().includes(q)
    );
  }
  users.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  res.json({
    success: true,
    data: {
      users: users.slice(+offset, +offset + +limit).map(({ password_hash, ...u }) => u),
      total: users.length
    }
  });
});

// ── GET /api/admin/users/:id ──────────────────────────────────────
router.get('/users/:id', (req, res) => {
  const db = getDB();
  const user = db.findOne('users', u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const deals = db.findMany('deals', d => d.buyer_id === user.id || d.seller_id === user.id);
  const txs   = db.findMany('wallet_transactions', t => t.user_id === user.id);
  const kyc   = db.findMany('kyc_docs', k => k.user_id === user.id);

  const { password_hash, ...safe } = user;
  res.json({ success: true, data: { user: safe, deals, transactions: txs, kyc_docs: kyc } });
});

// ── PUT /api/admin/users/:id/kyc ──────────────────────────────────
// Manually approve/reject KYC
router.put('/users/:id/kyc', (req, res, next) => {
  try {
    const { action, rejection_reason } = req.body; // approve | reject
    if (!['approve','reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Action must be approve or reject' });
    }
    const db = getDB();
    const user = db.findOne('users', u => u.id === req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const newStatus = action === 'approve' ? 'verified' : 'rejected';
    db.update('users', u => u.id === user.id, { kyc_status: newStatus });

    // Update all pending docs
    db.findMany('kyc_docs', k => k.user_id === user.id && k.status === 'pending')
      .forEach(doc => db.update('kyc_docs', k => k.id === doc.id, {
        status: action === 'approve' ? 'verified' : 'rejected',
        rejection_reason: rejection_reason || null,
        reviewed_at: new Date().toISOString(),
        reviewed_by: req.userId
      }));

    // Notify user
    const { createNotification } = require('../services/helpers');
    if (action === 'approve') {
      createNotification(user.id, '✅ KYC Approved!', 'Your identity has been verified. You can now create and join deals.', 'success');
    } else {
      createNotification(user.id, '❌ KYC Rejected', `Reason: ${rejection_reason || 'Please resubmit with clearer documents'}`, 'error');
    }

    res.json({ success: true, message: `KYC ${action}d for ${user.first_name} ${user.last_name}` });
  } catch (err) { next(err); }
});

// ── PUT /api/admin/users/:id/suspend ─────────────────────────────
router.put('/users/:id/suspend', (req, res, next) => {
  try {
    const { reason } = req.body;
    const db = getDB();
    const user = db.findOne('users', u => u.id === req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ success: false, message: 'Cannot suspend admin' });

    db.update('users', u => u.id === user.id, {
      is_active: !user.is_active,
      suspension_reason: reason || null
    });

    res.json({ success: true, message: `User ${user.is_active ? 'suspended' : 'reactivated'}` });
  } catch (err) { next(err); }
});

// ── GET /api/admin/deals ──────────────────────────────────────────
router.get('/deals', (req, res) => {
  const db = getDB();
  const { status, limit = 50, offset = 0 } = req.query;
  let deals = db.findMany('deals', () => true);
  if (status) deals = deals.filter(d => d.status === status);
  deals.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  res.json({
    success: true,
    data: { deals: deals.slice(+offset, +offset + +limit), total: deals.length }
  });
});

// ── GET /api/admin/disputes ───────────────────────────────────────
router.get('/disputes', (req, res) => {
  const db = getDB();
  const tickets = db.findMany('support_tickets', t => t.type === 'dispute' && t.status !== 'closed');
  tickets.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const enriched = tickets.map(t => {
    const deal = t.deal_id ? db.findOne('deals', d => d.id === t.deal_id) : null;
    const user = db.findOne('users', u => u.id === t.raised_by);
    return { ...t, deal, raised_by_user: user ? `${user.first_name} ${user.last_name}` : 'Unknown' };
  });

  res.json({ success: true, data: { disputes: enriched, total: enriched.length } });
});

// ── PUT /api/admin/disputes/:id/resolve ───────────────────────────
router.put('/disputes/:id/resolve', (req, res, next) => {
  try {
    const { resolution, refund_buyer, notes } = req.body;
    const db = getDB();
    const ticket = db.findOne('support_tickets', t => t.id === req.params.id);
    if (!ticket) return res.status(404).json({ success: false, message: 'Dispute not found' });

    const deal = ticket.deal_id ? db.findOne('deals', d => d.id === ticket.deal_id) : null;

    if (deal) {
      if (refund_buyer) {
        // Refund buyer
        const buyer = db.findOne('users', u => u.id === deal.buyer_id);
        if (buyer) {
          db.update('users', u => u.id === buyer.id, {
            wallet_balance: (buyer.wallet_balance || 0) + deal.amount,
            locked_balance: Math.max(0, (buyer.locked_balance || 0) - deal.amount)
          });
          db.insert('wallet_transactions', {
            id: uuidv4(), user_id: buyer.id, type: 'refund', amount: deal.amount,
            balance_after: (buyer.wallet_balance || 0) + deal.amount,
            description: `Admin refund — Dispute #${ticket.id.substr(0,8)} resolved`,
            reference: deal.deal_number, deal_id: deal.id, status: 'completed',
            created_at: new Date().toISOString()
          });
        }
        db.update('deals', d => d.id === deal.id, { status: 'cancelled' });
      } else {
        // Release to seller
        const seller = db.findOne('users', u => u.id === deal.seller_id);
        if (seller) {
          db.update('users', u => u.id === seller.id, {
            wallet_balance: (seller.wallet_balance || 0) + deal.seller_receives
          });
        }
        const buyer = db.findOne('users', u => u.id === deal.buyer_id);
        if (buyer) {
          db.update('users', u => u.id === buyer.id, {
            locked_balance: Math.max(0, (buyer.locked_balance || 0) - deal.amount)
          });
        }
        db.update('deals', d => d.id === deal.id, { status: 'completed' });
      }
    }

    db.update('support_tickets', t => t.id === ticket.id, {
      status: 'closed',
      resolution,
      resolution_notes: notes,
      resolved_by: req.userId,
      resolved_at: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `Dispute resolved. ${refund_buyer ? 'Buyer refunded.' : 'Payment released to seller.'}`
    });
  } catch (err) { next(err); }
});

// ── GET /api/admin/analytics ──────────────────────────────────────
router.get('/analytics', (req, res) => {
  const db = getDB();
  const deals = db.findMany('deals', () => true);
  const users = db.findMany('users', () => true);

  // Daily deal volume (last 7 days)
  const dailyVolume = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const dayStr = date.toDateString();
    const dayDeals = deals.filter(d => new Date(d.created_at).toDateString() === dayStr);
    dailyVolume.push({
      date: date.toLocaleDateString('en-IN', { day:'numeric', month:'short' }),
      deals: dayDeals.length,
      volume: dayDeals.reduce((s, d) => s + d.amount, 0),
      fees:   dayDeals.filter(d => d.status === 'completed').reduce((s, d) => s + (d.platform_fee || 0), 0)
    });
  }

  // Category breakdown
  const catMap = {};
  deals.forEach(d => { catMap[d.category] = (catMap[d.category] || 0) + 1; });
  const categoryBreakdown = Object.entries(catMap)
    .map(([cat, count]) => ({ category: cat, count, percent: Math.round((count/deals.length)*100) }))
    .sort((a, b) => b.count - a.count);

  // User growth (last 7 days)
  const userGrowth = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const dayStr = date.toDateString();
    userGrowth.push({
      date: date.toLocaleDateString('en-IN', { day:'numeric', month:'short' }),
      new_users: users.filter(u => new Date(u.created_at).toDateString() === dayStr).length
    });
  }

  res.json({
    success: true,
    data: {
      daily_volume: dailyVolume,
      category_breakdown: categoryBreakdown,
      user_growth: userGrowth,
      conversion_rate: {
        deals_created:   deals.length,
        deals_completed: deals.filter(d => d.status === 'completed').length,
        rate: deals.length ? Math.round((deals.filter(d=>d.status==='completed').length / deals.length) * 100) : 0
      }
    }
  });
});

// ── GET /api/admin/kyc-queue ──────────────────────────────────────
router.get('/kyc-queue', (req, res) => {
  const db = getDB();
  const pendingDocs = db.findMany('kyc_docs', k => k.status === 'pending');
  const enriched = pendingDocs.map(doc => {
    const user = db.findOne('users', u => u.id === doc.user_id);
    return { ...doc, user: user ? { id: user.id, name: `${user.first_name} ${user.last_name}`, email: user.email, phone: user.phone } : null };
  });
  enriched.sort((a, b) => new Date(a.submitted_at) - new Date(b.submitted_at));
  res.json({ success: true, data: { queue: enriched, total: enriched.length } });
});

module.exports = router;
