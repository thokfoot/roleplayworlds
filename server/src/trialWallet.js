// Trial balance (virtual money). It lives in its own tables and never touches
// the real wallet, payments, creator ledger or payout tables, so real money
// can be added later without a migration.
import { roundMoney } from './wallet.js';

export const TRIAL_SIGNUP_CREDIT_INR = 100;

export function trialBalance(db, userId) {
  const row = db.prepare('SELECT balance_inr FROM trial_wallets WHERE user_id = ?').get(userId);
  return roundMoney(row?.balance_inr || 0);
}

export function trialTransactions(db, userId, limit = 50) {
  return db.prepare(`
    SELECT id, kind, amount_inr, balance_after_inr, note, ref, counterparty_user_id, created_at
    FROM trial_transactions
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(userId, limit);
}

export function trialEarnings(db, userId) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(amount_inr), 0) AS total
    FROM trial_transactions
    WHERE user_id = ? AND kind = 'earning'
  `).get(userId);
  return roundMoney(row?.total || 0);
}

function applyTrialDelta(db, userId, deltaInr, { kind, note = '', ref = '', counterpartyUserId = null } = {}) {
  const delta = roundMoney(deltaInr);
  const next = roundMoney(trialBalance(db, userId) + delta);
  if (next < 0) {
    const err = new Error('INSUFFICIENT_TRIAL_BALANCE');
    err.code = 'INSUFFICIENT_TRIAL_BALANCE';
    throw err;
  }
  db.prepare(`
    INSERT INTO trial_wallets (user_id, balance_inr, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET balance_inr = excluded.balance_inr, updated_at = datetime('now')
  `).run(userId, next);
  db.prepare(`
    INSERT INTO trial_transactions (user_id, kind, amount_inr, balance_after_inr, note, ref, counterparty_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, kind, delta, next, note, ref, counterpartyUserId);
  return next;
}

// New Google accounts get the trial credit exactly once. A second login, or a
// repeated call, returns granted: false and changes nothing.
export function grantTrialCreditOnce(db, userId, { note = 'Welcome trial balance (virtual)' } = {}) {
  const existing = db.prepare("SELECT id FROM trial_transactions WHERE user_id = ? AND kind = 'grant'").get(userId);
  if (existing) {
    return { granted: false, amount_inr: 0, balance: trialBalance(db, userId) };
  }
  const balance = applyTrialDelta(db, userId, TRIAL_SIGNUP_CREDIT_INR, {
    kind: 'grant',
    note,
    ref: `TRIAL-GRANT-${userId}`
  });
  return { granted: true, amount_inr: TRIAL_SIGNUP_CREDIT_INR, balance };
}

// Virtual cast seat purchase: the buyer pays the full price from trial balance
// and the Master receives the same full price as trial earnings. The ref makes
// the charge idempotent (same room, buyer and seat is never charged twice).
export function chargeTrialEntry(db, {
  roomId, buyerId, masterId, seatNumber, priceInr, note = 'Cast seat (trial)'
}) {
  const price = roundMoney(priceInr);
  const ref = `TRIAL-ROOM-${roomId}-${buyerId}-${seatNumber}`;
  if (price <= 0) return { charged: false, price_inr: 0 };
  const existing = db.prepare(
    "SELECT id FROM trial_transactions WHERE user_id = ? AND kind = 'spend' AND ref = ?"
  ).get(buyerId, ref);
  if (existing) {
    return { charged: false, already: true, price_inr: price, balance: trialBalance(db, buyerId) };
  }
  const giveMaster = masterId && Number(masterId) !== Number(buyerId);
  const balance = applyTrialDelta(db, buyerId, -price, {
    kind: 'spend',
    note,
    ref,
    counterpartyUserId: giveMaster ? masterId : null
  });
  if (giveMaster) {
    applyTrialDelta(db, masterId, price, {
      kind: 'earning',
      note: 'Cast seat earning (trial)',
      ref,
      counterpartyUserId: buyerId
    });
  }
  return { charged: true, price_inr: price, balance };
}

export function trialAdminTotals(db) {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN kind = 'grant' THEN amount_inr ELSE 0 END), 0) AS issued_inr,
      COALESCE(SUM(CASE WHEN kind = 'spend' THEN ABS(amount_inr) ELSE 0 END), 0) AS spent_inr,
      COALESCE(SUM(CASE WHEN kind = 'earning' THEN amount_inr ELSE 0 END), 0) AS earned_inr
    FROM trial_transactions
  `).get();
  return {
    issued_inr: roundMoney(row?.issued_inr || 0),
    spent_inr: roundMoney(row?.spent_inr || 0),
    earned_inr: roundMoney(row?.earned_inr || 0)
  };
}
