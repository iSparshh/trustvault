/**
 * TrustVault — Real-time Chat & Notifications
 * Socket.io server — runs alongside Express
 * Features:
 *   - Buyer ↔ Seller live chat within each deal
 *   - Real-time deal status push notifications
 *   - Support agent chat
 *   - Typing indicators
 *   - Online presence
 */

const { Server } = require('socket.io');
const jwt        = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getDB }  = require('../models/db');

const JWT_SECRET = process.env.JWT_SECRET || 'trustvault-super-secret-jwt-key-change-in-production';

// Connected users: userId → Set of socketIds
const onlineUsers = new Map();

function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || '*',
      methods: ['GET', 'POST'],
      credentials: true
    },
    pingTimeout: 60000,
    pingInterval: 25000
  });

  // ── Auth Middleware ─────────────────────────────────────────────
  io.use((socket, next) => {
    const token = socket.handshake.auth.token || socket.handshake.query.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      const db = getDB();
      const user = db.findOne('users', u => u.id === decoded.userId);
      if (!user || !user.is_active) return next(new Error('User not found'));
      socket.userId   = user.id;
      socket.userName = `${user.first_name} ${user.last_name}`;
      socket.userRole = user.role;
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  // ── Connection ──────────────────────────────────────────────────
  io.on('connection', (socket) => {
    console.log(`🔌 Socket connected: ${socket.userName} (${socket.userId})`);

    // Track online users
    if (!onlineUsers.has(socket.userId)) onlineUsers.set(socket.userId, new Set());
    onlineUsers.get(socket.userId).add(socket.id);

    // Auto-join user's personal room for notifications
    socket.join(`user:${socket.userId}`);

    // Broadcast online status to all rooms this user is in
    socket.broadcast.emit('user:online', { userId: socket.userId, name: socket.userName });

    // ── Join deal room ────────────────────────────────────────────
    socket.on('deal:join', ({ dealId }) => {
      const db = getDB();
      const deal = db.findOne('deals', d =>
        d.id === dealId && (d.buyer_id === socket.userId || d.seller_id === socket.userId)
      );
      if (!deal) {
        socket.emit('error', { message: 'Deal not found or access denied' });
        return;
      }
      socket.join(`deal:${dealId}`);
      socket.currentDealId = dealId;

      // Send message history
      const messages = db.findMany('deal_messages', m => m.deal_id === dealId)
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
        .slice(-50); // last 50 messages

      socket.emit('deal:history', { dealId, messages });

      // Notify other party
      const otherUserId = deal.buyer_id === socket.userId ? deal.seller_id : deal.buyer_id;
      if (otherUserId) {
        io.to(`user:${otherUserId}`).emit('deal:party_joined', {
          dealId,
          user: { id: socket.userId, name: socket.userName },
          online: true
        });
      }

      console.log(`📋 ${socket.userName} joined deal room: ${deal.deal_number}`);
    });

    // ── Send deal message ─────────────────────────────────────────
    socket.on('deal:message', ({ dealId, message, type = 'text' }) => {
      if (!message?.trim()) return;
      if (message.length > 2000) {
        socket.emit('error', { message: 'Message too long (max 2000 chars)' });
        return;
      }

      const db = getDB();
      const deal = db.findOne('deals', d =>
        d.id === dealId && (d.buyer_id === socket.userId || d.seller_id === socket.userId)
      );
      if (!deal) { socket.emit('error', { message: 'Not authorized for this deal' }); return; }
      if (deal.status === 'completed' || deal.status === 'cancelled') {
        socket.emit('error', { message: 'Cannot send messages to a closed deal' });
        return;
      }

      const msg = {
        id: uuidv4(),
        deal_id: dealId,
        sender_id: socket.userId,
        sender_name: socket.userName,
        sender_role: deal.buyer_id === socket.userId ? 'buyer' : 'seller',
        message: message.trim(),
        type,       // text | image | file | evidence_link
        read: false,
        created_at: new Date().toISOString()
      };

      // Persist (init table if needed)
      if (!db.data.deal_messages) db.data.deal_messages = [];
      db.insert('deal_messages', msg);

      // Broadcast to everyone in the deal room
      io.to(`deal:${dealId}`).emit('deal:message', msg);

      // Push notification to offline user
      const otherUserId = deal.buyer_id === socket.userId ? deal.seller_id : deal.buyer_id;
      if (otherUserId && !isOnline(otherUserId)) {
        const { createNotification } = require('../services/helpers');
        createNotification(
          otherUserId,
          `💬 New message in deal #${deal.deal_number}`,
          `${socket.userName}: ${message.trim().substr(0, 80)}`,
          'info',
          dealId
        );
      }
    });

    // ── Typing indicator ──────────────────────────────────────────
    socket.on('deal:typing', ({ dealId, isTyping }) => {
      socket.to(`deal:${dealId}`).emit('deal:typing', {
        userId: socket.userId,
        name: socket.userName,
        isTyping
      });
    });

    // ── Mark messages as read ─────────────────────────────────────
    socket.on('deal:read', ({ dealId }) => {
      const db = getDB();
      if (!db.data.deal_messages) return;
      db.data.deal_messages
        .filter(m => m.deal_id === dealId && m.sender_id !== socket.userId && !m.read)
        .forEach(m => { m.read = true; });
      db.data._save?.();
      io.to(`deal:${dealId}`).emit('deal:read_receipt', {
        dealId, readBy: socket.userId, readAt: new Date().toISOString()
      });
    });

    // ── Deal status update (server → clients push) ─────────────────
    // Called from REST routes via emitDealUpdate()
    socket.on('deal:subscribe', ({ dealId }) => {
      socket.join(`deal_status:${dealId}`);
    });

    // ── Support chat ──────────────────────────────────────────────
    socket.on('support:join', ({ ticketId }) => {
      socket.join(`support:${ticketId}`);
    });

    socket.on('support:message', ({ ticketId, message }) => {
      if (!message?.trim()) return;
      const db = getDB();
      const ticket = db.findOne('support_tickets', t =>
        t.id === ticketId && (t.raised_by === socket.userId || socket.userRole === 'admin')
      );
      if (!ticket) return;

      const msg = db.insert('support_messages', {
        id: uuidv4(),
        ticket_id: ticketId,
        sender_id: socket.userId,
        sender_name: socket.userName,
        message: message.trim(),
        is_agent: socket.userRole === 'admin',
        created_at: new Date().toISOString()
      });

      io.to(`support:${ticketId}`).emit('support:message', msg);
    });

    // ── Ping / keep-alive ─────────────────────────────────────────
    socket.on('ping', () => socket.emit('pong', { ts: Date.now() }));

    // ── Disconnect ────────────────────────────────────────────────
    socket.on('disconnect', (reason) => {
      const userSockets = onlineUsers.get(socket.userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          onlineUsers.delete(socket.userId);
          socket.broadcast.emit('user:offline', { userId: socket.userId });
        }
      }
      console.log(`🔌 Socket disconnected: ${socket.userName} (${reason})`);
    });
  });

  // ── Helper: push deal status change to all subscribers ──────────
  function emitDealUpdate(dealId, updateData) {
    io.to(`deal_status:${dealId}`).emit('deal:status_update', {
      dealId,
      ...updateData,
      timestamp: new Date().toISOString()
    });
    // Also push to deal chat room
    io.to(`deal:${dealId}`).emit('deal:status_update', {
      dealId,
      ...updateData,
      timestamp: new Date().toISOString()
    });
  }

  function emitUserNotification(userId, notification) {
    io.to(`user:${userId}`).emit('notification', notification);
  }

  function isOnline(userId) {
    return onlineUsers.has(userId) && onlineUsers.get(userId).size > 0;
  }

  function getOnlineCount() {
    return onlineUsers.size;
  }

  // Attach helpers to io for use in routes
  io.emitDealUpdate       = emitDealUpdate;
  io.emitUserNotification = emitUserNotification;
  io.isOnline             = isOnline;
  io.getOnlineCount       = getOnlineCount;

  console.log('✅ Socket.io initialized');
  return io;
}

module.exports = { initSocket };
