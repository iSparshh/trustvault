/**
 * TrustVault — Notification Service
 * Handles: Email (SendGrid/Nodemailer) + SMS (Twilio)
 * All templates included — plug in your API keys and go live
 */

// ── Config ────────────────────────────────────────────────────────
const FROM_EMAIL   = process.env.EMAIL_FROM    || 'noreply@trustvault.in';
const FROM_NAME    = 'TrustVault';
const APP_URL      = process.env.BASE_URL       || 'http://localhost:4000';
const TWILIO_SID   = process.env.TWILIO_ACCOUNT_SID;
const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const TWILIO_PHONE = process.env.TWILIO_PHONE_NUMBER;
const SG_KEY       = process.env.SENDGRID_API_KEY;
const IS_PROD      = process.env.NODE_ENV === 'production';

// ══════════════════════════════════════════════════════════════════
// EMAIL SERVICE
// ══════════════════════════════════════════════════════════════════

async function sendEmail({ to, subject, html, text }) {
  if (!IS_PROD) {
    console.log(`\n📧 [EMAIL - DEV MODE]`);
    console.log(`   To: ${to}`);
    console.log(`   Subject: ${subject}`);
    console.log(`   Preview: ${(text || '').substr(0, 120)}...\n`);
    return { success: true, mode: 'dev' };
  }

  try {
    if (SG_KEY) {
      // SendGrid
      const sgMail = require('@sendgrid/mail');
      sgMail.setApiKey(SG_KEY);
      await sgMail.send({ to, from: { email: FROM_EMAIL, name: FROM_NAME }, subject, html, text });
    } else {
      // Nodemailer fallback (SMTP)
      const nodemailer = require('nodemailer');
      const transporter = nodemailer.createTransport({
        host:   process.env.SMTP_HOST,
        port:   parseInt(process.env.SMTP_PORT || '587'),
        secure: process.env.SMTP_SECURE === 'true',
        auth:   { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
      await transporter.sendMail({ from: `"${FROM_NAME}" <${FROM_EMAIL}>`, to, subject, html, text });
    }
    return { success: true };
  } catch (err) {
    console.error('Email send error:', err.message);
    return { success: false, error: err.message };
  }
}

// ══════════════════════════════════════════════════════════════════
// SMS SERVICE
// ══════════════════════════════════════════════════════════════════

async function sendSMS(to, message) {
  const phone = to.startsWith('+') ? to : `+91${to}`;

  if (!IS_PROD) {
    console.log(`\n📱 [SMS - DEV MODE]`);
    console.log(`   To: ${phone}`);
    console.log(`   Message: ${message}\n`);
    return { success: true, mode: 'dev' };
  }

  try {
    if (!TWILIO_SID || !TWILIO_TOKEN) throw new Error('Twilio credentials not configured');
    const twilio = require('twilio')(TWILIO_SID, TWILIO_TOKEN);
    const result = await twilio.messages.create({
      body: message, from: TWILIO_PHONE, to: phone
    });
    return { success: true, sid: result.sid };
  } catch (err) {
    console.error('SMS send error:', err.message);
    return { success: false, error: err.message };
  }
}

// ══════════════════════════════════════════════════════════════════
// EMAIL TEMPLATES
// ══════════════════════════════════════════════════════════════════

function baseLayout(content) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f0f4f8;margin:0;padding:20px}
  .wrap{max-width:560px;margin:0 auto}
  .card{background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08)}
  .header{background:linear-gradient(135deg,#0a1a35,#0d2b24);padding:32px 32px 24px;text-align:center}
  .logo{font-size:24px;font-weight:800;color:#fff;letter-spacing:-0.5px}
  .logo span{color:#00d4aa}
  .body{padding:32px}
  h2{color:#1a202c;font-size:22px;font-weight:700;margin:0 0 12px}
  p{color:#4a5568;font-size:15px;line-height:1.6;margin:0 0 16px}
  .btn{display:inline-block;background:#00d4aa;color:#0a0f1e!important;padding:14px 28px;border-radius:50px;font-weight:700;font-size:15px;text-decoration:none;margin:8px 0}
  .amount{font-size:32px;font-weight:800;color:#00d4aa;margin:16px 0}
  .deal-box{background:#f7fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:16px 0}
  .deal-row{display:flex;justify-content:space-between;padding:6px 0;font-size:14px;border-bottom:1px solid #edf2f7}
  .deal-row:last-child{border-bottom:none;font-weight:700}
  .badge{display:inline-block;padding:4px 12px;border-radius:50px;font-size:12px;font-weight:700}
  .badge-green{background:#d4edda;color:#155724}
  .badge-yellow{background:#fff3cd;color:#856404}
  .badge-red{background:#f8d7da;color:#721c24}
  .footer{padding:20px 32px;text-align:center;color:#a0aec0;font-size:12px;background:#f7fafc}
  .otp{font-size:40px;font-weight:800;letter-spacing:12px;color:#0a0f1e;text-align:center;background:#f0fff4;border:2px solid #00d4aa;border-radius:12px;padding:20px;margin:20px 0}
  .warning{background:#fff8e1;border-left:4px solid #f59e0b;padding:12px 16px;border-radius:0 8px 8px 0;font-size:14px;color:#92400e;margin:16px 0}
</style></head><body><div class="wrap"><div class="card">
  <div class="header"><div class="logo">Trust<span>Vault</span></div><p style="color:rgba(255,255,255,0.6);font-size:13px;margin:4px 0 0">Secure Escrow Platform</p></div>
  <div class="body">${content}</div>
  <div class="footer">
    <p style="margin:0">© ${new Date().getFullYear()} TrustVault · India's Safest Escrow Platform</p>
    <p style="margin:4px 0 0">Questions? <a href="mailto:support@trustvault.in" style="color:#00d4aa">support@trustvault.in</a></p>
  </div>
</div></div></body></html>`;
}

const TEMPLATES = {

  // ── OTP ──────────────────────────────────────────────────────────
  otp({ name, otp, purpose }) {
    const purposes = { login: 'sign in', registration: 'verify your account', reset: 'reset your password' };
    return {
      subject: `${otp} is your TrustVault OTP`,
      html: baseLayout(`
        <h2>Your Verification Code</h2>
        <p>Hi ${name}, use this OTP to ${purposes[purpose] || 'verify'}:</p>
        <div class="otp">${otp}</div>
        <div class="warning">⏱ This code expires in <strong>10 minutes</strong>. Never share it with anyone — TrustVault will never ask for your OTP.</div>
      `),
      text: `Your TrustVault OTP is: ${otp}. Valid for 10 minutes. Do not share.`
    };
  },

  // ── Welcome ───────────────────────────────────────────────────────
  welcome({ name, email }) {
    return {
      subject: `Welcome to TrustVault, ${name}! 🔐`,
      html: baseLayout(`
        <h2>Welcome to TrustVault! 🎉</h2>
        <p>Hi ${name}, your account is ready. You're joining thousands of Indians who trade safely every day.</p>
        <p><strong>Your next steps:</strong></p>
        <ol style="color:#4a5568;font-size:15px;line-height:2">
          <li>Complete KYC verification (takes 5 mins)</li>
          <li>Add money to your wallet</li>
          <li>Create your first escrow deal</li>
        </ol>
        <a href="${APP_URL}/kyc" class="btn">Complete KYC Now →</a>
        <p style="font-size:13px;color:#a0aec0;margin-top:16px">Registered with: ${email}</p>
      `),
      text: `Welcome to TrustVault, ${name}! Complete your KYC at ${APP_URL}/kyc to start trading safely.`
    };
  },

  // ── Deal Created (Buyer) ──────────────────────────────────────────
  dealCreated({ name, deal }) {
    return {
      subject: `Deal Created — ${deal.deal_number} · ₹${deal.amount.toLocaleString('en-IN')}`,
      html: baseLayout(`
        <h2>Your Deal is Live! 🤝</h2>
        <p>Hi ${name}, your escrow deal has been created and funds are safely locked.</p>
        <div class="deal-box">
          <div class="deal-row"><span>Deal ID</span><span><strong>#${deal.deal_number}</strong></span></div>
          <div class="deal-row"><span>Title</span><span>${deal.title}</span></div>
          <div class="deal-row"><span>Amount in Escrow</span><span><strong>₹${deal.amount.toLocaleString('en-IN')}</strong></span></div>
          <div class="deal-row"><span>Platform Fee</span><span>₹${deal.platform_fee.toLocaleString('en-IN')}</span></div>
          <div class="deal-row"><span>Inspection Window</span><span>${deal.inspection_days} days</span></div>
          <div class="deal-row"><span>Status</span><span><span class="badge badge-yellow">Awaiting Seller</span></span></div>
        </div>
        <p><strong>Share this link with the seller:</strong></p>
        <a href="${APP_URL}/deal/${deal.deal_link}" class="btn">View & Share Deal Link →</a>
        <div class="warning">🔒 Your funds are locked in escrow. They will only be released when you confirm receipt or after the inspection period.</div>
      `),
      text: `Deal created: #${deal.deal_number} for ₹${deal.amount.toLocaleString('en-IN')}. Share: ${APP_URL}/deal/${deal.deal_link}`
    };
  },

  // ── Seller Joined ─────────────────────────────────────────────────
  sellerJoined({ buyerName, sellerName, deal }) {
    return {
      subject: `Seller Joined Your Deal — #${deal.deal_number}`,
      html: baseLayout(`
        <h2>Seller Has Joined! 🎉</h2>
        <p>Hi ${buyerName}, <strong>${sellerName}</strong> has accepted the terms of your deal.</p>
        <div class="deal-box">
          <div class="deal-row"><span>Deal</span><span><strong>#${deal.deal_number}</strong></span></div>
          <div class="deal-row"><span>Seller</span><span>${sellerName} <span class="badge badge-green">✓ KYC Verified</span></span></div>
          <div class="deal-row"><span>Amount</span><span><strong>₹${deal.amount.toLocaleString('en-IN')}</strong></span></div>
          <div class="deal-row"><span>Status</span><span><span class="badge badge-green">Active</span></span></div>
        </div>
        <p>The seller will now deliver the item/service. Once you receive it, release the payment.</p>
        <a href="${APP_URL}" class="btn">View Deal →</a>
      `),
      text: `${sellerName} has joined your deal #${deal.deal_number}. Open TrustVault to track progress.`
    };
  },

  // ── Payment Released (Seller) ─────────────────────────────────────
  paymentReleased({ sellerName, buyerName, deal }) {
    return {
      subject: `💰 ₹${deal.seller_receives.toLocaleString('en-IN')} Credited to Your Wallet!`,
      html: baseLayout(`
        <h2>Payment Received! 💰</h2>
        <p>Hi ${sellerName}, great news! The buyer has confirmed receipt and released payment.</p>
        <div class="amount">₹${deal.seller_receives.toLocaleString('en-IN')}</div>
        <div class="deal-box">
          <div class="deal-row"><span>Deal</span><span><strong>#${deal.deal_number}</strong></span></div>
          <div class="deal-row"><span>Deal Amount</span><span>₹${deal.amount.toLocaleString('en-IN')}</span></div>
          <div class="deal-row"><span>Platform Fee (1.5%)</span><span>-₹${deal.platform_fee.toLocaleString('en-IN')}</span></div>
          <div class="deal-row"><span>You Received</span><span><strong style="color:#00d4aa">₹${deal.seller_receives.toLocaleString('en-IN')}</strong></span></div>
        </div>
        <p>The amount is now in your TrustVault wallet. Withdraw to your bank account anytime.</p>
        <a href="${APP_URL}" class="btn">Withdraw to Bank →</a>
      `),
      text: `₹${deal.seller_receives.toLocaleString('en-IN')} received for deal #${deal.deal_number}. Open TrustVault to withdraw.`
    };
  },

  // ── Dispute Raised ────────────────────────────────────────────────
  disputeRaised({ recipientName, raisedBy, deal, reason }) {
    return {
      subject: `⚡ Dispute Raised — Deal #${deal.deal_number}`,
      html: baseLayout(`
        <h2>Dispute Raised ⚡</h2>
        <p>Hi ${recipientName}, a dispute has been raised on deal <strong>#${deal.deal_number}</strong>.</p>
        <div class="deal-box">
          <div class="deal-row"><span>Raised by</span><span>${raisedBy}</span></div>
          <div class="deal-row"><span>Reason</span><span>${reason}</span></div>
          <div class="deal-row"><span>Amount</span><span>₹${deal.amount.toLocaleString('en-IN')}</span></div>
          <div class="deal-row"><span>Status</span><span><span class="badge badge-red">Under Review</span></span></div>
        </div>
        <div class="warning">⏱ A TrustVault mediator will be assigned within <strong>2 hours</strong>. Your funds remain locked in escrow and are completely safe.</div>
        <a href="${APP_URL}" class="btn">View Dispute →</a>
      `),
      text: `A dispute has been raised on deal #${deal.deal_number}. A mediator will be assigned within 2 hours.`
    };
  },

  // ── KYC Approved ─────────────────────────────────────────────────
  kycApproved({ name }) {
    return {
      subject: `✅ KYC Verified — You're All Set!`,
      html: baseLayout(`
        <h2>Identity Verified! ✅</h2>
        <p>Hi ${name}, your KYC verification is complete. You can now create and join deals on TrustVault.</p>
        <div style="text-align:center;padding:20px 0">
          <span style="font-size:4rem">🛡️</span>
          <div style="font-size:18px;font-weight:700;color:#00d4aa;margin-top:8px">Verified Member</div>
        </div>
        <a href="${APP_URL}" class="btn">Start Your First Deal →</a>
      `),
      text: `Your KYC is verified, ${name}! You can now create deals on TrustVault.`
    };
  },

  // ── Wallet Credited ───────────────────────────────────────────────
  walletCredited({ name, amount, newBalance, method }) {
    return {
      subject: `💰 ₹${amount.toLocaleString('en-IN')} Added to Your Wallet`,
      html: baseLayout(`
        <h2>Money Added! 💰</h2>
        <p>Hi ${name}, ₹${amount.toLocaleString('en-IN')} has been added to your TrustVault wallet via <strong>${method}</strong>.</p>
        <div class="amount">+₹${amount.toLocaleString('en-IN')}</div>
        <div class="deal-box">
          <div class="deal-row"><span>Amount Added</span><span><strong>₹${amount.toLocaleString('en-IN')}</strong></span></div>
          <div class="deal-row"><span>Payment Method</span><span>${method}</span></div>
          <div class="deal-row"><span>New Balance</span><span><strong style="color:#00d4aa">₹${newBalance.toLocaleString('en-IN')}</strong></span></div>
        </div>
        <a href="${APP_URL}" class="btn">View Wallet →</a>
      `),
      text: `₹${amount.toLocaleString('en-IN')} added to your TrustVault wallet. New balance: ₹${newBalance.toLocaleString('en-IN')}`
    };
  }
};

// ══════════════════════════════════════════════════════════════════
// SMS TEMPLATES
// ══════════════════════════════════════════════════════════════════

const SMS_TEMPLATES = {
  otp: (otp) =>
    `${otp} is your TrustVault OTP. Valid 10 min. Do NOT share with anyone. -TrustVault`,

  dealCreated: (dealNum, amount) =>
    `TrustVault: Deal #${dealNum} created. ₹${amount.toLocaleString('en-IN')} locked in escrow. Share the deal link with the seller. -TrustVault`,

  sellerJoined: (dealNum, sellerName) =>
    `TrustVault: ${sellerName} joined your deal #${dealNum}. Your escrow is active. -TrustVault`,

  paymentReleased: (amount, dealNum) =>
    `TrustVault: ₹${amount.toLocaleString('en-IN')} credited to your wallet for deal #${dealNum}. Withdraw anytime. -TrustVault`,

  disputeRaised: (dealNum) =>
    `TrustVault: A dispute was raised on deal #${dealNum}. Mediator assigned in 2 hrs. Funds safe. -TrustVault`,

  kycApproved: (name) =>
    `TrustVault: Hi ${name}, your KYC is verified! You can now create and join deals. -TrustVault`
};

// ══════════════════════════════════════════════════════════════════
// HIGH-LEVEL NOTIFICATION HELPERS
// ══════════════════════════════════════════════════════════════════

async function notifyOTP(user, otp, purpose) {
  const tmpl = TEMPLATES.otp({ name: user.first_name, otp, purpose });
  const smsText = SMS_TEMPLATES.otp(otp);
  await Promise.all([
    sendEmail({ to: user.email, ...tmpl }),
    sendSMS(user.phone, smsText)
  ]);
}

async function notifyWelcome(user) {
  const tmpl = TEMPLATES.welcome({ name: user.first_name, email: user.email });
  await sendEmail({ to: user.email, ...tmpl });
}

async function notifyDealCreated(buyerUser, deal) {
  const tmpl = TEMPLATES.dealCreated({ name: buyerUser.first_name, deal });
  await Promise.all([
    sendEmail({ to: buyerUser.email, ...tmpl }),
    sendSMS(buyerUser.phone, SMS_TEMPLATES.dealCreated(deal.deal_number, deal.amount))
  ]);
}

async function notifySellerJoined(buyerUser, sellerUser, deal) {
  const tmpl = TEMPLATES.sellerJoined({ buyerName: buyerUser.first_name, sellerName: `${sellerUser.first_name} ${sellerUser.last_name}`, deal });
  await Promise.all([
    sendEmail({ to: buyerUser.email, ...tmpl }),
    sendSMS(buyerUser.phone, SMS_TEMPLATES.sellerJoined(deal.deal_number, sellerUser.first_name))
  ]);
}

async function notifyPaymentReleased(sellerUser, buyerUser, deal) {
  const tmpl = TEMPLATES.paymentReleased({ sellerName: sellerUser.first_name, buyerName: buyerUser.first_name, deal });
  await Promise.all([
    sendEmail({ to: sellerUser.email, ...tmpl }),
    sendSMS(sellerUser.phone, SMS_TEMPLATES.paymentReleased(deal.seller_receives, deal.deal_number))
  ]);
}

async function notifyDisputeRaised(recipientUser, raisedByUser, deal, reason) {
  const tmpl = TEMPLATES.disputeRaised({ recipientName: recipientUser.first_name, raisedBy: `${raisedByUser.first_name} ${raisedByUser.last_name}`, deal, reason });
  await Promise.all([
    sendEmail({ to: recipientUser.email, ...tmpl }),
    sendSMS(recipientUser.phone, SMS_TEMPLATES.disputeRaised(deal.deal_number))
  ]);
}

async function notifyKYCApproved(user) {
  const tmpl = TEMPLATES.kycApproved({ name: user.first_name });
  await Promise.all([
    sendEmail({ to: user.email, ...tmpl }),
    sendSMS(user.phone, SMS_TEMPLATES.kycApproved(user.first_name))
  ]);
}

async function notifyWalletCredited(user, amount, method) {
  const tmpl = TEMPLATES.walletCredited({ name: user.first_name, amount, newBalance: user.wallet_balance, method });
  await sendEmail({ to: user.email, ...tmpl });
}

module.exports = {
  sendEmail, sendSMS,
  notifyOTP, notifyWelcome, notifyDealCreated, notifySellerJoined,
  notifyPaymentReleased, notifyDisputeRaised, notifyKYCApproved, notifyWalletCredited,
  TEMPLATES, SMS_TEMPLATES
};
