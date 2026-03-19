-- ════════════════════════════════════════════════════════════════
-- TrustVault PostgreSQL Schema
-- Run: psql -U postgres -d trustvault -f schema.sql
-- ════════════════════════════════════════════════════════════════

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Users ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  first_name          VARCHAR(100) NOT NULL,
  last_name           VARCHAR(100),
  email               VARCHAR(255) UNIQUE NOT NULL,
  phone               VARCHAR(20) UNIQUE NOT NULL,
  password_hash       TEXT NOT NULL,
  kyc_status          VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending | partial | verified | rejected
  wallet_balance      DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  locked_balance      DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  trust_score         DECIMAL(3,2) NOT NULL DEFAULT 0.00,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  role                VARCHAR(20) NOT NULL DEFAULT 'user',     -- user | admin | mediator
  suspension_reason   TEXT,
  profile_photo_url   TEXT,
  referred_by         UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_phone ON users(phone);
CREATE INDEX idx_users_kyc_status ON users(kyc_status);

-- ── KYC Documents ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS kyc_docs (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type            VARCHAR(30) NOT NULL,  -- aadhaar | pan | selfie | address | bank
  doc_number          VARCHAR(100),
  doc_front_url       TEXT,                  -- S3 URL
  doc_back_url        TEXT,
  selfie_url          TEXT,
  status              VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | verified | rejected
  rejection_reason    TEXT,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at         TIMESTAMPTZ,
  reviewed_by         UUID REFERENCES users(id),
  UNIQUE(user_id, doc_type)
);

CREATE INDEX idx_kyc_user ON kyc_docs(user_id);
CREATE INDEX idx_kyc_status ON kyc_docs(status);

-- ── Deals ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS deals (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  deal_number         VARCHAR(30) UNIQUE NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  category            VARCHAR(50) NOT NULL DEFAULT 'other',
  amount              DECIMAL(14,2) NOT NULL,
  platform_fee        DECIMAL(10,2) NOT NULL,
  seller_receives     DECIMAL(14,2) NOT NULL,
  status              VARCHAR(30) NOT NULL DEFAULT 'pending',
  -- pending | active | in_delivery | completed | disputed | cancelled
  buyer_id            UUID NOT NULL REFERENCES users(id),
  seller_id           UUID REFERENCES users(id),
  seller_name         VARCHAR(200),
  inspection_days     INT NOT NULL DEFAULT 3,
  deal_link           VARCHAR(100) UNIQUE NOT NULL,
  milestones_data     JSONB DEFAULT '[]',
  dispute_id          UUID,
  payment_released_at TIMESTAMPTZ,
  cancelled_at        TIMESTAMPTZ,
  cancel_reason       TEXT,
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_deals_buyer ON deals(buyer_id);
CREATE INDEX idx_deals_seller ON deals(seller_id);
CREATE INDEX idx_deals_status ON deals(status);
CREATE INDEX idx_deals_link ON deals(deal_link);
CREATE INDEX idx_deals_created ON deals(created_at DESC);

-- ── Deal Milestones ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS deal_milestones (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  deal_id             UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  step_number         INT NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  amount_percent      DECIMAL(5,2) NOT NULL DEFAULT 0,
  status              VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | completed
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Deal Evidence ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS deal_evidence (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  deal_id             UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  submitted_by        UUID NOT NULL REFERENCES users(id),
  type                VARCHAR(30) NOT NULL, -- tracking | photo | invoice | description | video
  content             TEXT NOT NULL,
  description         TEXT,
  file_url            TEXT,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_evidence_deal ON deal_evidence(deal_id);

-- ── Deal Messages (real-time chat) ────────────────────────────────
CREATE TABLE IF NOT EXISTS deal_messages (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  deal_id             UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  sender_id           UUID NOT NULL REFERENCES users(id),
  sender_name         VARCHAR(200) NOT NULL,
  sender_role         VARCHAR(20) NOT NULL,  -- buyer | seller | admin
  message             TEXT NOT NULL,
  type                VARCHAR(20) NOT NULL DEFAULT 'text', -- text | image | file | evidence_link | system
  read                BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_messages_deal ON deal_messages(deal_id);
CREATE INDEX idx_messages_created ON deal_messages(created_at);

-- ── Wallet Transactions ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID NOT NULL REFERENCES users(id),
  type                VARCHAR(20) NOT NULL,
  -- credit | debit | lock | release | refund | fee | withdrawal
  amount              DECIMAL(14,2) NOT NULL,
  balance_after       DECIMAL(14,2) NOT NULL,
  description         TEXT NOT NULL,
  reference           VARCHAR(200),
  deal_id             UUID REFERENCES deals(id),
  payment_id          VARCHAR(200),   -- Razorpay payment ID
  order_id            VARCHAR(200),   -- Razorpay order ID
  status              VARCHAR(20) NOT NULL DEFAULT 'completed',
  -- completed | processing | failed | reversed
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_txn_user ON wallet_transactions(user_id);
CREATE INDEX idx_txn_deal ON wallet_transactions(deal_id);
CREATE INDEX idx_txn_created ON wallet_transactions(created_at DESC);
CREATE INDEX idx_txn_type ON wallet_transactions(type);

-- ── OTPs ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS otps (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  identifier          VARCHAR(255) NOT NULL,
  otp                 VARCHAR(10) NOT NULL,
  purpose             VARCHAR(30) NOT NULL,  -- login | registration | reset | withdraw
  expires_at          TIMESTAMPTZ NOT NULL,
  used                BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_otp_identifier ON otps(identifier, purpose);

-- ── Support Tickets ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS support_tickets (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  raised_by           UUID NOT NULL REFERENCES users(id),
  deal_id             UUID REFERENCES deals(id),
  type                VARCHAR(30) NOT NULL DEFAULT 'general',
  -- general | dispute | kyc | payment | technical
  subject             TEXT NOT NULL,
  description         TEXT,
  reason              TEXT,
  status              VARCHAR(20) NOT NULL DEFAULT 'open',
  -- open | in_progress | resolved | closed
  priority            VARCHAR(20) NOT NULL DEFAULT 'normal',
  -- low | normal | high | urgent
  mediator_id         UUID REFERENCES users(id),
  resolution          TEXT,
  resolution_notes    TEXT,
  resolved_by         UUID REFERENCES users(id),
  resolved_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tickets_user ON support_tickets(raised_by);
CREATE INDEX idx_tickets_deal ON support_tickets(deal_id);
CREATE INDEX idx_tickets_status ON support_tickets(status);

-- ── Support Messages ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS support_messages (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  ticket_id           UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id           VARCHAR(100) NOT NULL,  -- user UUID or 'system'
  sender_name         VARCHAR(200) NOT NULL,
  message             TEXT NOT NULL,
  is_agent            BOOLEAN NOT NULL DEFAULT false,
  attachments         JSONB DEFAULT '[]',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_support_msg_ticket ON support_messages(ticket_id);

-- ── Notifications ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               VARCHAR(200) NOT NULL,
  body                TEXT NOT NULL,
  type                VARCHAR(20) NOT NULL DEFAULT 'info',
  -- info | success | warning | error
  deal_id             UUID REFERENCES deals(id),
  read                BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notif_user ON notifications(user_id);
CREATE INDEX idx_notif_read ON notifications(user_id, read);

-- ── Referrals ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS referrals (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  referrer_id         UUID NOT NULL REFERENCES users(id),
  referred_id         UUID NOT NULL REFERENCES users(id),
  status              VARCHAR(20) NOT NULL DEFAULT 'pending',
  -- pending | qualified | rewarded
  reward_amount       DECIMAL(10,2) DEFAULT 100.00,
  rewarded_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(referred_id)
);

-- ── Admin Audit Log ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  admin_id            UUID NOT NULL REFERENCES users(id),
  action              VARCHAR(100) NOT NULL,
  target_type         VARCHAR(50),   -- user | deal | dispute | kyc
  target_id           UUID,
  details             JSONB DEFAULT '{}',
  ip_address          VARCHAR(50),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_admin ON admin_audit_log(admin_id);
CREATE INDEX idx_audit_created ON admin_audit_log(created_at DESC);

-- ── Updated_at triggers ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER deals_updated_at BEFORE UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER tickets_updated_at BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── Seed admin user ───────────────────────────────────────────────
-- Password: Admin@TrustVault2024 (change immediately!)
INSERT INTO users (first_name, last_name, email, phone, password_hash, kyc_status, role, is_active)
VALUES (
  'Admin', 'TrustVault',
  'admin@trustvault.in',
  '0000000000',
  '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewdBPj4tbSMmqXCy', -- Admin@TrustVault2024
  'verified', 'admin', true
) ON CONFLICT (email) DO NOTHING;

-- ── Views ─────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW deal_summary AS
SELECT
  d.*,
  u1.first_name || ' ' || COALESCE(u1.last_name,'') AS buyer_name,
  u1.email AS buyer_email,
  u1.kyc_status AS buyer_kyc,
  u2.first_name || ' ' || COALESCE(u2.last_name,'') AS seller_full_name,
  u2.email AS seller_email,
  u2.kyc_status AS seller_kyc
FROM deals d
LEFT JOIN users u1 ON u1.id = d.buyer_id
LEFT JOIN users u2 ON u2.id = d.seller_id;

COMMENT ON TABLE users IS 'TrustVault registered users';
COMMENT ON TABLE deals IS 'Escrow deals between buyers and sellers';
COMMENT ON TABLE wallet_transactions IS 'All wallet movements — credit, debit, lock, release';
COMMENT ON TABLE deal_messages IS 'Real-time chat messages within each deal';

-- Done!
SELECT 'TrustVault schema created successfully!' AS status;
