// Rupee wallet helpers. All money moves through these functions so the
// balance and the transaction history can never drift apart.

export const AUTO_WITHDRAW_MIN_INR = 100;

export function roundMoney(value) {
  return Number((Number(value || 0)).toFixed(2));
}

export function walletBalance(db, userId) {
  const row = db.prepare('SELECT balance_inr FROM wallets WHERE user_id = ?').get(userId);
  return roundMoney(row?.balance_inr || 0);
}

export function walletTransactions(db, userId, limit = 50) {
  return db.prepare(`
    SELECT id, kind, amount_inr, balance_after_inr, status, note, ref, created_at
    FROM wallet_transactions
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(userId, limit);
}

export function adjustWallet(db, userId, deltaInr, { kind, note = '', ref = '', status = 'completed' } = {}) {
  const delta = roundMoney(deltaInr);
  const next = roundMoney(walletBalance(db, userId) + delta);
  if (next < 0) {
    const err = new Error('INSUFFICIENT_WALLET');
    err.code = 'INSUFFICIENT_WALLET';
    throw err;
  }
  db.prepare(`
    INSERT INTO wallets (user_id, balance_inr, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET balance_inr = excluded.balance_inr, updated_at = datetime('now')
  `).run(userId, next);
  db.prepare(`
    INSERT INTO wallet_transactions (user_id, kind, amount_inr, balance_after_inr, status, note, ref)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, kind, delta, next, status, note, ref);
  return next;
}

export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

// A Master payout is requested as soon as the wallet holds ₹100 or more.
// It returns the payout row when one was made, or null when the balance is low.
export function autoWithdrawIfReady(db, masterUserId, note = 'Auto-withdraw at ₹100') {
  const balance = walletBalance(db, masterUserId);
  if (balance < AUTO_WITHDRAW_MIN_INR) return null;
  const amount = balance;
  const requestInfo = db.prepare(`
    INSERT INTO payout_requests (master_user_id, amount_inr, status, note)
    VALUES (?, ?, 'requested', ?)
  `).run(masterUserId, amount, note);
  const payoutId = Number(requestInfo.lastInsertRowid);
  adjustWallet(db, masterUserId, -amount, {
    kind: 'payout',
    note,
    ref: `PAYOUT-${payoutId}`,
    status: 'requested'
  });
  db.prepare(`
    INSERT INTO creator_ledger (master_user_id, payment_id, entry_type, amount_inr, status, note)
    VALUES (?, NULL, 'payout', ?, 'paid_out', ?)
  `).run(masterUserId, -amount, `${note} (#${payoutId})`);
  db.prepare(`
    INSERT INTO notifications (user_id, kind, title, body)
    VALUES (?, 'payout', 'Withdrawal requested', ?)
  `).run(masterUserId, `₹${amount.toFixed(2)} was withdrawn from your wallet (request #${payoutId}).`);
  return db.prepare('SELECT * FROM payout_requests WHERE id = ?').get(payoutId);
}
