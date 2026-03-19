const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate, requireKYC } = require('../middleware/auth');
const { calculateFee, generateDealNumber, generateDealLink, createNotification } = require('../services/helpers');

// ── GET /api/deals ────────────────────────────────────────────────
router.get('/', authenticate, (req, res) => {
  const db = getDB();
  const { status, role } = req.query;
  let deals = db.findMany('deals', d =>
    d.buyer_id === req.userId || d.seller_id === req.userId
  );
  if (status) deals = deals.filter(d => d.status === status);
  deals.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  res.json({ success: true, data: { deals, total: deals.length } });
});

// ── POST /api/deals ───────────────────────────────────────────────
router.post('/', authenticate, requireKYC, (req, res, next) => {
  try {
    const { title, description, category, amount, inspection_days, milestones } = req.body;

    if (!title || !amount) {
      return res.status(400).json({ success: false, message: 'Title and amount are required' });
    }
    if (amount < 100) {
      return res.status(400).json({ success: false, message: 'Minimum deal amount is ₹100' });
    }

    const db = getDB();
    const user = req.user;

    // Check wallet balance
    if ((user.wallet_balance || 0) < amount) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Available: ₹${user.wallet_balance || 0}, Required: ₹${amount}`,
        data: { available: user.wallet_balance || 0, required: amount }
      });
    }

    const fees = calculateFee(amount);
    const dealNumber = generateDealNumber();
    const dealLink = generateDealLink(dealNumber);

    const deal = db.insert('deals', {
      id: uuidv4(),
      deal_number: dealNumber,
      title,
      description: description || '',
      category: category || 'other',
      amount,
      platform_fee: fees.platform_fee,
      seller_receives: fees.seller_receives,
      status: 'pending',
      buyer_id: req.userId,
      seller_id: null,
      seller_name: null,
      inspection_days: inspection_days || 3,
      deal_link: dealLink,
      milestones_data: JSON.stringify(milestones || []),
      dispute_id: null,
      payment_released_at: null,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 7 * 86400000).toISOString()
    });

    // Lock funds from buyer's wallet
    db.update('users', u => u.id === req.userId, {
      wallet_balance: (user.wallet_balance || 0) - amount,
      locked_balance: (user.locked_balance || 0) + amount
    });

    // Log transaction
    db.insert('wallet_transactions', {
      id: uuidv4(),
      user_id: req.userId,
      type: 'lock',
      amount,
      balance_after: (user.wallet_balance || 0) - amount,
      description: `Funds locked for deal: ${title}`,
      reference: dealNumber,
      deal_id: deal.id,
      status: 'completed',
      created_at: new Date().toISOString()
    });

    createNotification(req.userId, 'Deal Created 🎉', `Your deal "${title}" is live. Share the link to invite the seller.`, 'success', deal.id);

    res.status(201).json({
      success: true,
      message: 'Deal created successfully. Share the link with the other party.',
      data: {
        deal,
        share_link: `${process.env.BASE_URL || 'http://localhost:4000'}/deal/${dealLink}`,
        fees
      }
    });
  } catch (err) { next(err); }
});

// ── GET /api/deals/:id ────────────────────────────────────────────
router.get('/:id', authenticate, (req, res) => {
  const db = getDB();
  const deal = db.findOne('deals', d =>
    (d.id === req.params.id || d.deal_number === req.params.id) &&
    (d.buyer_id === req.userId || d.seller_id === req.userId)
  );
  if (!deal) return res.status(404).json({ success: false, message: 'Deal not found' });

  const milestones = db.findMany('deal_milestones', m => m.deal_id === deal.id);
  const evidence   = db.findMany('deal_evidence',   e => e.deal_id === deal.id);
  const buyer      = db.findOne('users', u => u.id === deal.buyer_id);
  const seller     = deal.seller_id ? db.findOne('users', u => u.id === deal.seller_id) : null;

  res.json({
    success: true,
    data: {
      deal,
      milestones,
      evidence,
      buyer:  buyer  ? { id: buyer.id,  name: `${buyer.first_name} ${buyer.last_name}`,  kyc: buyer.kyc_status }  : null,
      seller: seller ? { id: seller.id, name: `${seller.first_name} ${seller.last_name}`, kyc: seller.kyc_status } : null
    }
  });
});

// ── POST /api/deals/join/:link ────────────────────────────────────
// Seller joins via shared link
router.post('/join/:link', authenticate, requireKYC, (req, res, next) => {
  try {
    const db = getDB();
    const deal = db.findOne('deals', d => d.deal_link === req.params.link);
    if (!deal) return res.status(404).json({ success: false, message: 'Deal link invalid or expired' });
    if (deal.status !== 'pending') return res.status(400).json({ success: false, message: 'Deal is no longer open to join' });
    if (deal.buyer_id === req.userId) return res.status(400).json({ success: false, message: 'You created this deal — you are the buyer' });

    const user = req.user;
    db.update('deals', d => d.id === deal.id, {
      seller_id: req.userId,
      seller_name: `${user.first_name} ${user.last_name}`,
      status: 'active'
    });

    createNotification(deal.buyer_id, 'Seller Joined! 🤝', `${user.first_name} has joined your deal "${deal.title}". The deal is now active.`, 'success', deal.id);
    createNotification(req.userId, 'You Joined a Deal', `You joined deal: "${deal.title}" for ₹${deal.amount}`, 'info', deal.id);

    res.json({
      success: true,
      message: 'You have successfully joined this deal as the seller',
      data: { deal: db.findOne('deals', d => d.id === deal.id) }
    });
  } catch (err) { next(err); }
});

// ── GET /api/deals/public/:link ───────────────────────────────────
// Public deal preview (for seller to see before joining)
router.get('/public/:link', (req, res) => {
  const db = getDB();
  const deal = db.findOne('deals', d => d.deal_link === req.params.link);
  if (!deal) return res.status(404).json({ success: false, message: 'Deal not found or expired' });

  const buyer = db.findOne('users', u => u.id === deal.buyer_id);
  res.json({
    success: true,
    data: {
      deal_number: deal.deal_number,
      title: deal.title,
      description: deal.description,
      category: deal.category,
      amount: deal.amount,
      platform_fee: deal.platform_fee,
      seller_receives: deal.seller_receives,
      inspection_days: deal.inspection_days,
      status: deal.status,
      expires_at: deal.expires_at,
      buyer_name: buyer ? `${buyer.first_name} ${buyer.last_name[0]}.` : 'Anonymous',
      buyer_kyc: buyer?.kyc_status,
      buyer_trust_score: buyer?.trust_score
    }
  });
});

// ── POST /api/deals/:id/evidence ──────────────────────────────────
// Seller submits delivery evidence
router.post('/:id/evidence', authenticate, (req, res, next) => {
  try {
    const { type, content, description } = req.body;
    const db = getDB();
    const deal = db.findOne('deals', d => d.id === req.params.id && d.seller_id === req.userId);
    if (!deal) return res.status(404).json({ success: false, message: 'Deal not found or you are not the seller' });
    if (!['active','in_delivery'].includes(deal.status)) {
      return res.status(400).json({ success: false, message: 'Cannot add evidence in current deal state' });
    }

    const evidence = db.insert('deal_evidence', {
      id: uuidv4(),
      deal_id: deal.id,
      submitted_by: req.userId,
      type, // tracking | photo | invoice | description | video
      content,
      description: description || '',
      submitted_at: new Date().toISOString()
    });

    // Update deal status
    db.update('deals', d => d.id === deal.id, { status: 'in_delivery' });
    createNotification(deal.buyer_id, 'Seller Submitted Evidence 📦', `Evidence added to deal "${deal.title}". Please review and release payment.`, 'info', deal.id);

    res.json({ success: true, message: 'Evidence submitted', data: evidence });
  } catch (err) { next(err); }
});

// ── POST /api/deals/:id/release ───────────────────────────────────
// Buyer releases payment
router.post('/:id/release', authenticate, (req, res, next) => {
  try {
    const db = getDB();
    const deal = db.findOne('deals', d => d.id === req.params.id && d.buyer_id === req.userId);
    if (!deal) return res.status(404).json({ success: false, message: 'Deal not found or you are not the buyer' });
    if (!['active','in_delivery'].includes(deal.status)) {
      return res.status(400).json({ success: false, message: 'Deal cannot be released in its current state' });
    }
    if (!deal.seller_id) return res.status(400).json({ success: false, message: 'Seller has not joined the deal yet' });

    const seller = db.findOne('users', u => u.id === deal.seller_id);
    const buyer  = req.user;

    // Transfer funds
    db.update('users', u => u.id === buyer.id, {
      locked_balance: Math.max(0, (buyer.locked_balance || 0) - deal.amount)
    });
    db.update('users', u => u.id === seller.id, {
      wallet_balance: (seller.wallet_balance || 0) + deal.seller_receives
    });

    // Log transactions
    db.insert('wallet_transactions', {
      id: uuidv4(), user_id: buyer.id, type: 'release', amount: deal.amount,
      balance_after: buyer.wallet_balance || 0, description: `Payment released for: ${deal.title}`,
      reference: deal.deal_number, deal_id: deal.id, status: 'completed',
      created_at: new Date().toISOString()
    });
    db.insert('wallet_transactions', {
      id: uuidv4(), user_id: seller.id, type: 'credit', amount: deal.seller_receives,
      balance_after: (seller.wallet_balance || 0) + deal.seller_receives,
      description: `Payment received for: ${deal.title}`, reference: deal.deal_number,
      deal_id: deal.id, status: 'completed', created_at: new Date().toISOString()
    });

    // Update deal & trust scores
    db.update('deals', d => d.id === deal.id, { status: 'completed', payment_released_at: new Date().toISOString() });
    db.update('users', u => u.id === buyer.id, { trust_score: Math.min(5, (buyer.trust_score || 0) + 0.05) });
    db.update('users', u => u.id === seller.id, { trust_score: Math.min(5, (seller.trust_score || 0) + 0.1) });

    createNotification(seller.id, '💰 Payment Received!', `₹${deal.seller_receives} credited for deal "${deal.title}"`, 'success', deal.id);
    createNotification(buyer.id, '✅ Deal Complete', `Deal "${deal.title}" completed successfully`, 'success', deal.id);

    res.json({ success: true, message: `₹${deal.seller_receives} released to seller successfully`, data: { deal_number: deal.deal_number, amount_released: deal.seller_receives } });
  } catch (err) { next(err); }
});

// ── POST /api/deals/:id/dispute ───────────────────────────────────
router.post('/:id/dispute', authenticate, (req, res, next) => {
  try {
    const { reason, description } = req.body;
    const db = getDB();
    const deal = db.findOne('deals', d =>
      d.id === req.params.id && (d.buyer_id === req.userId || d.seller_id === req.userId)
    );
    if (!deal) return res.status(404).json({ success: false, message: 'Deal not found' });
    if (!['active','in_delivery'].includes(deal.status)) {
      return res.status(400).json({ success: false, message: 'Dispute cannot be raised in current deal state' });
    }

    const disputeId = uuidv4();
    const ticket = db.insert('support_tickets', {
      id: disputeId,
      deal_id: deal.id,
      raised_by: req.userId,
      type: 'dispute',
      reason: reason || 'Not specified',
      description: description || '',
      status: 'open',
      priority: 'high',
      mediator_id: null,
      created_at: new Date().toISOString()
    });

    db.update('deals', d => d.id === deal.id, { status: 'disputed', dispute_id: disputeId });

    const other = deal.buyer_id === req.userId ? deal.seller_id : deal.buyer_id;
    if (other) createNotification(other, '⚡ Dispute Raised', `A dispute has been raised on deal "${deal.title}". A mediator will be assigned.`, 'warning', deal.id);

    res.json({
      success: true,
      message: 'Dispute raised. A mediator will be assigned within 2 hours. Funds remain locked.',
      data: { dispute_id: disputeId, deal_status: 'disputed' }
    });
  } catch (err) { next(err); }
});

// ── POST /api/deals/:id/cancel ────────────────────────────────────
router.post('/:id/cancel', authenticate, (req, res, next) => {
  try {
    const db = getDB();
    const deal = db.findOne('deals', d => d.id === req.params.id && d.buyer_id === req.userId);
    if (!deal) return res.status(404).json({ success: false, message: 'Only the buyer can cancel' });
    if (!['pending'].includes(deal.status)) {
      return res.status(400).json({ success: false, message: 'Can only cancel deals in pending state' });
    }

    const buyer = req.user;
    // Refund buyer
    db.update('users', u => u.id === buyer.id, {
      wallet_balance: (buyer.wallet_balance || 0) + deal.amount,
      locked_balance: Math.max(0, (buyer.locked_balance || 0) - deal.amount)
    });
    db.update('deals', d => d.id === deal.id, { status: 'cancelled' });
    db.insert('wallet_transactions', {
      id: uuidv4(), user_id: buyer.id, type: 'refund', amount: deal.amount,
      balance_after: (buyer.wallet_balance || 0) + deal.amount,
      description: `Refund for cancelled deal: ${deal.title}`,
      reference: deal.deal_number, deal_id: deal.id, status: 'completed',
      created_at: new Date().toISOString()
    });

    res.json({ success: true, message: `Deal cancelled. ₹${deal.amount} refunded to your wallet.` });
  } catch (err) { next(err); }
});

module.exports = router;
