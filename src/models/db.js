/**
 * Database Layer
 * Uses SQLite in development (no setup needed),
 * swap DATABASE_URL to PostgreSQL in production.
 */

const path = require('path');
const fs   = require('fs');

// Simple in-memory + file-based store (works without any DB install)
// In production, replace with pg (node-postgres) using same query interface

let db;

const DB_PATH = path.join(__dirname, '../../trustvault.db');

async function initDB() {
  // We use a pure-JS lightweight store for zero-config demo
  // In production: npm install pg and use Pool from 'pg'
  db = new LocalDB(DB_PATH);
  await db.init();
  console.log('✅ Database initialized');
}

function getDB() {
  return db;
}

// ─── Lightweight file-based DB (for demo / development) ──────────
class LocalDB {
  constructor(filePath) {
    this.path = filePath;
    this.data = {
      users: [],
      kyc_docs: [],
      deals: [],
      deal_milestones: [],
      deal_evidence: [],
      wallet_transactions: [],
      support_tickets: [],
      support_messages: [],
      otps: [],
      notifications: []
    };
  }

  async init() {
    try {
      if (fs.existsSync(this.path)) {
        const raw = fs.readFileSync(this.path, 'utf8');
        this.data = JSON.parse(raw);
      } else {
        await this._seed();
        this._save();
      }
    } catch (e) {
      console.warn('DB init warning:', e.message);
      await this._seed();
    }
  }

  _save() {
    try {
      fs.writeFileSync(this.path, JSON.stringify(this.data, null, 2));
    } catch(e) { /* ignore in sandbox */ }
  }

  async _seed() {
    const bcrypt = require('bcryptjs');
    const { v4: uuidv4 } = require('uuid');
    const hash = await bcrypt.hash('Test@1234', 10);
    
    // Seed demo user
    const userId = uuidv4();
    this.data.users.push({
      id: userId,
      first_name: 'Rahul',
      last_name: 'Sharma',
      email: 'rahul@trustvault.in',
      phone: '9876543210',
      password_hash: hash,
      kyc_status: 'verified',
      trust_score: 4.9,
      is_active: true,
      role: 'user',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });

    // Seed wallet
    this.data.wallet_transactions.push(
      { id: uuidv4(), user_id: userId, type: 'credit', amount: 50000, balance_after: 50000, description: 'Initial deposit via UPI', reference: 'UPI123456', status: 'completed', created_at: new Date(Date.now() - 86400000*3).toISOString() },
      { id: uuidv4(), user_id: userId, type: 'lock', amount: 5000, balance_after: 45000, description: 'Locked for Deal #TV-2024-0831', reference: 'TV-2024-0831', status: 'completed', created_at: new Date(Date.now() - 86400000*2).toISOString() },
      { id: uuidv4(), user_id: userId, type: 'credit', amount: 30000, balance_after: 75000, description: 'Added via Net Banking', reference: 'NB789012', status: 'completed', created_at: new Date(Date.now() - 86400000).toISOString() }
    );

    // Seed demo deals
    const deal1Id = uuidv4();
    this.data.deals.push({
      id: deal1Id,
      deal_number: 'TV-2024-0847',
      title: 'MacBook Pro M3 Purchase',
      description: 'Brand new MacBook Pro M3, 16GB RAM, 512GB SSD from authorized dealer',
      category: 'electronics',
      amount: 125000,
      platform_fee: 1875,
      seller_receives: 123125,
      status: 'active',
      buyer_id: userId,
      seller_id: null,
      seller_name: 'Priya Electronics',
      inspection_days: 3,
      deal_link: 'TV-2024-0847-x9K2m',
      created_at: new Date(Date.now() - 86400000).toISOString(),
      expires_at: new Date(Date.now() + 86400000*7).toISOString()
    });

    this.data.deals.push({
      id: uuidv4(),
      deal_number: 'TV-2024-0831',
      title: 'Freelance Logo Design',
      description: 'Complete brand identity package including logo, colors, typography',
      category: 'freelance',
      amount: 8500,
      platform_fee: 127.5,
      seller_receives: 8372.5,
      status: 'pending',
      buyer_id: userId,
      seller_id: null,
      seller_name: null,
      inspection_days: 7,
      deal_link: 'TV-2024-0831-k3L8n',
      created_at: new Date(Date.now() - 86400000*2).toISOString(),
      expires_at: new Date(Date.now() + 86400000*5).toISOString()
    });

    console.log('✅ Demo data seeded (rahul@trustvault.in / Test@1234)');
  }

  // ── CRUD helpers ─────────────────────────────────────────────
  findOne(table, predicate) {
    return this.data[table]?.find(predicate) || null;
  }
  findMany(table, predicate) {
    return predicate ? this.data[table]?.filter(predicate) : [...(this.data[table] || [])];
  }
  insert(table, record) {
    if (!this.data[table]) this.data[table] = [];
    this.data[table].push(record);
    this._save();
    return record;
  }
  update(table, predicate, updates) {
    const idx = this.data[table]?.findIndex(predicate);
    if (idx === -1 || idx === undefined) return null;
    this.data[table][idx] = { ...this.data[table][idx], ...updates, updated_at: new Date().toISOString() };
    this._save();
    return this.data[table][idx];
  }
  delete(table, predicate) {
    const before = this.data[table]?.length;
    this.data[table] = this.data[table]?.filter(r => !predicate(r));
    this._save();
    return (this.data[table]?.length !== before);
  }
  count(table, predicate) {
    return predicate ? this.data[table]?.filter(predicate).length : this.data[table]?.length;
  }
}

module.exports = { initDB, getDB };
