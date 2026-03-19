const router = require('express').Router();
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../models/db');
const { authenticate } = require('../middleware/auth');

// ── GET /api/support/tickets ──────────────────────────────────────
router.get('/tickets', authenticate, (req, res) => {
  const db = getDB();
  const tickets = db.findMany('support_tickets', t => t.raised_by === req.userId);
  tickets.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json({ success: true, data: { tickets, total: tickets.length } });
});

// ── POST /api/support/tickets ─────────────────────────────────────
router.post('/tickets', authenticate, (req, res, next) => {
  try {
    const { subject, message, type, deal_id, priority } = req.body;
    if (!subject || !message) {
      return res.status(400).json({ success: false, message: 'Subject and message required' });
    }

    const db = getDB();
    const ticket = db.insert('support_tickets', {
      id: uuidv4(),
      raised_by: req.userId,
      deal_id: deal_id || null,
      type: type || 'general',
      subject,
      description: message,
      status: 'open',
      priority: priority || 'normal',
      mediator_id: null,
      created_at: new Date().toISOString()
    });

    // Auto-reply
    db.insert('support_messages', {
      id: uuidv4(),
      ticket_id: ticket.id,
      sender_id: 'system',
      sender_name: 'TrustVault Support',
      message: `Hi ${req.user.first_name}! Your ticket #${ticket.id.substr(0,8)} has been received. Our team will respond within 2 hours. For urgent deal issues, your funds remain protected in escrow.`,
      is_agent: true,
      created_at: new Date().toISOString()
    });

    res.status(201).json({ success: true, message: 'Support ticket created', data: ticket });
  } catch (err) { next(err); }
});

// ── GET /api/support/tickets/:id/messages ─────────────────────────
router.get('/tickets/:id/messages', authenticate, (req, res) => {
  const db = getDB();
  const ticket = db.findOne('support_tickets', t => t.id === req.params.id && t.raised_by === req.userId);
  if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });

  const messages = db.findMany('support_messages', m => m.ticket_id === req.params.id);
  messages.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  res.json({ success: true, data: { ticket, messages } });
});

// ── POST /api/support/tickets/:id/messages ────────────────────────
router.post('/tickets/:id/messages', authenticate, (req, res, next) => {
  try {
    const { message } = req.body;
    if (!message) return res.status(400).json({ success: false, message: 'Message required' });

    const db = getDB();
    const ticket = db.findOne('support_tickets', t => t.id === req.params.id && t.raised_by === req.userId);
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });

    const msg = db.insert('support_messages', {
      id: uuidv4(),
      ticket_id: ticket.id,
      sender_id: req.userId,
      sender_name: `${req.user.first_name} ${req.user.last_name}`,
      message,
      is_agent: false,
      created_at: new Date().toISOString()
    });

    // Smart auto-responses
    const lowerMsg = message.toLowerCase();
    let autoReply = null;
    if (lowerMsg.includes('dispute') || lowerMsg.includes('scam') || lowerMsg.includes('fraud')) {
      autoReply = '⚡ I see this is related to a dispute. Your funds are safe in escrow. I\'m escalating this to our dispute resolution team. A mediator will join this chat within 30 minutes.';
    } else if (lowerMsg.includes('kyc') || lowerMsg.includes('verify')) {
      autoReply = '🪪 For KYC issues, please ensure your Aadhaar photo is clear and all details are visible. Our verification team reviews documents within 2-4 hours.';
    } else if (lowerMsg.includes('payment') || lowerMsg.includes('money')) {
      autoReply = '💰 All payments are secured in our escrow system. Once a deal is completed, funds are released within minutes. Can you share the deal number for faster assistance?';
    } else if (lowerMsg.includes('cancel') || lowerMsg.includes('refund')) {
      autoReply = '↩️ Cancellations are possible if the seller hasn\'t joined yet. If the deal is active, you can raise a dispute and we\'ll mediate. Your money is always protected.';
    } else {
      autoReply = 'Thank you for your message! Our support agent will respond shortly. Your ticket priority has been set to high. Is there any urgent action needed on your deal?';
    }

    setTimeout(() => {
      db.insert('support_messages', {
        id: uuidv4(),
        ticket_id: ticket.id,
        sender_id: 'system',
        sender_name: 'TrustVault Support',
        message: autoReply,
        is_agent: true,
        created_at: new Date().toISOString()
      });
    }, 1500);

    res.json({ success: true, data: msg });
  } catch (err) { next(err); }
});

// ── GET /api/support/notifications ───────────────────────────────
router.get('/notifications', authenticate, (req, res) => {
  const db = getDB();
  const notifs = db.findMany('notifications', n => n.user_id === req.userId);
  notifs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json({
    success: true,
    data: {
      notifications: notifs.slice(0, 20),
      unread_count: notifs.filter(n => !n.read).length
    }
  });
});

// ── PUT /api/support/notifications/read ──────────────────────────
router.put('/notifications/read', authenticate, (req, res) => {
  const db = getDB();
  db.findMany('notifications', n => n.user_id === req.userId && !n.read)
    .forEach(n => db.update('notifications', x => x.id === n.id, { read: true }));
  res.json({ success: true, message: 'All notifications marked as read' });
});

module.exports = router;
