import express from 'express';
import { config } from '../config.js';
import { isRoomExpired, expireElapsedRooms } from '../roomExpiry.js';
import { castPriceForUser } from '../verifiedGirls.js';
import {
  TRIAL_SIGNUP_CREDIT_INR,
  trialBalance,
  trialEarnings,
  trialTransactions
} from '../trialWallet.js';
import {
  AUTO_WITHDRAW_MIN_INR,
  adjustWallet,
  autoWithdrawIfReady,
  roundMoney,
  runInTransaction,
  walletBalance,
  walletTransactions
} from '../wallet.js';

/**
 * Wallet payments: a user adds money to their wallet, then pays a Master from
 * that wallet. The platform keeps 5% commission and the Master gets 95% in
 * their wallet. A Master wallet withdraws itself as soon as it holds ₹100.
 * Real provider modes stay fail-closed until a verified gateway is connected.
 */
export const ADMIN_COMMISSION_RATE = 0.05;

export function calculateSplit(grossInr) {
  const gross = roundMoney(grossInr);
  const platformShare = roundMoney(gross * ADMIN_COMMISSION_RATE);
  const masterShare = roundMoney(gross - platformShare);
  return { gross, gst: 0, pgFee: 0, distributable: gross, masterShare, platformShare };
}

function walletPayload(db, userId) {
  return {
    balance_inr: walletBalance(db, userId),
    transactions: walletTransactions(db, userId, 50),
    trial_balance_inr: trialBalance(db, userId),
    auto_withdraw_min_inr: AUTO_WITHDRAW_MIN_INR,
    commission_percent: ADMIN_COMMISSION_RATE * 100
  };
}

export function createPaymentRoutes(db, { requireAuth, requireRole, broadcastToRoom }) {
  const router = express.Router();
  // Sandbox mode enables the checkout flow for testing (no real money, no gateway).
  // Real provider modes (razorpay/cashfree/stripe) stay fail-closed until a
  // verified payment provider is integrated and approved.
  const paymentsDisabled = () => config.paymentMode !== 'sandbox';

  router.get('/wallet', requireAuth, (req, res) => {
    return res.json(walletPayload(db, req.user.id));
  });

  // Trial balance: virtual money only. Real payments stay separate.
  router.get('/trial-wallet', requireAuth, (req, res) => {
    return res.json({
      virtual: true,
      trial_balance_inr: trialBalance(db, req.user.id),
      trial_transactions: trialTransactions(db, req.user.id, 50),
      signup_credit_inr: TRIAL_SIGNUP_CREDIT_INR
    });
  });

  router.post('/wallet/topup', requireAuth, (req, res) => {
    if (paymentsDisabled()) {
      return res.status(503).json({ error: 'Wallet top-up is disabled for this deployment.' });
    }
    const amount = roundMoney(req.body.amount_inr);
    if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
      return res.status(400).json({ error: 'Enter an amount between ₹1 and ₹1,00,000.' });
    }
    const ref = `TOPUP-${Date.now().toString(36).toUpperCase()}`;
    try {
      runInTransaction(db, () => {
        adjustWallet(db, req.user.id, amount, { kind: 'topup', note: 'Money added to wallet', ref });
        db.prepare(`
          INSERT INTO notifications (user_id, kind, title, body)
          VALUES (?, 'payment', 'Wallet topped up', ?)
        `).run(req.user.id, `₹${amount.toFixed(2)} added to your wallet (${ref}).`);
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(201).json({ ok: true, ...walletPayload(db, req.user.id) });
  });

  router.post('/checkout', requireAuth, (req, res) => {
    if (paymentsDisabled()) {
      return res.status(503).json({ error: 'Payments are disabled for this deployment.' });
    }
    const roomId = Number(req.body.room_id);
    const purchaseType = req.body.purchase_type === 'spectator_pass' ? 'spectator_pass' : 'cast_seat';
    const seatNumber = req.body.seat_number ? Number(req.body.seat_number) : null;
    const characterId = req.body.character_id ? Number(req.body.character_id) : null;
    const disclosureAccepted = Boolean(req.body.disclosure_accepted);

    if (!disclosureAccepted) {
      return res.status(400).json({
        error: 'Please acknowledge that this is a Bold Romantic Non-Explicit group story (no nudity, no private DMs).'
      });
    }

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room || isRoomExpired(room)) {
      expireElapsedRooms(db, broadcastToRoom);
      return res.status(404).json({ error: 'Live room not found or already ended.' });
    }

    if (purchaseType === 'cast_seat') {
      const existingSeat = db.prepare('SELECT id FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
      if (existingSeat) {
        return res.status(409).json({ error: 'You already occupy a cast seat in this room.' });
      }
      if (!seatNumber || seatNumber < 2 || seatNumber > 6 || !characterId) {
        return res.status(400).json({ error: 'Select an available role seat and Character Passport.' });
      }
      const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
      if (!seat || (seat.occupant_type !== 'empty' && seat.occupant_type !== 'ai_npc')) {
        return res.status(409).json({ error: 'Selected role seat is no longer available.' });
      }
      const charRow = db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?').get(characterId, req.user.id);
      if (!charRow) {
        return res.status(400).json({ error: 'Invalid Character Passport.' });
      }
    }

    // Verified Girls pay half of the Master's cast price. The price is always
    // recomputed on the server; the browser cannot choose what it pays.
    const grossInr = purchaseType === 'cast_seat'
      ? castPriceForUser(db, room.cast_price_inr, req.user.id)
      : room.spectator_price_inr;
    const split = calculateSplit(grossInr);
    const balanceNow = walletBalance(db, req.user.id);
    if (split.gross > 0 && balanceNow < split.gross) {
      return res.status(402).json({
        error: `Not enough wallet balance. Add money to your wallet first. Needed ₹${split.gross.toFixed(2)}, available ₹${balanceNow.toFixed(2)}.`,
        wallet_balance: balanceNow,
        needed_inr: split.gross
      });
    }

    const orderRef = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    let paymentId;
    let walletAfter;
    let autoWithdraw = null;

    try {
      runInTransaction(db, () => {
        const info = db.prepare(`
          INSERT INTO payments (order_ref, user_id, room_id, master_user_id, purchase_type, seat_number, character_id, gross_inr, gst_inr, pg_fee_inr, distributable_inr, master_share_inr, platform_share_inr, provider, status, disclosure_accepted)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', 1)
        `).run(
          orderRef,
          req.user.id,
          roomId,
          room.master_user_id,
          purchaseType,
          seatNumber,
          characterId,
          split.gross,
          split.gst,
          split.pgFee,
          split.distributable,
          split.masterShare,
          split.platformShare,
          config.paymentMode
        );
        paymentId = Number(info.lastInsertRowid);

        if (split.gross > 0) {
          walletAfter = adjustWallet(db, req.user.id, -split.gross, {
            kind: 'payment',
            note: `${purchaseType === 'cast_seat' ? 'Cast seat' : 'Spectator pass'} in ${room.title}`,
            ref: orderRef
          });
        } else {
          walletAfter = walletBalance(db, req.user.id);
        }

        if (split.masterShare > 0 && room.master_user_id !== req.user.id) {
          adjustWallet(db, room.master_user_id, split.masterShare, {
            kind: 'earning',
            note: `${purchaseType === 'cast_seat' ? 'Cast seat' : 'Spectator pass'} in ${room.title} (5% platform fee)`,
            ref: orderRef
          });
          db.prepare(`
            INSERT INTO creator_ledger (master_user_id, payment_id, entry_type, amount_inr, status, note)
            VALUES (?, ?, 'earning', ?, 'available', ?)
          `).run(room.master_user_id, paymentId, split.masterShare, `${purchaseType} for room ${room.code}`);
          autoWithdraw = autoWithdrawIfReady(db, room.master_user_id);
        }

        // If spectator pass, unlock spectator status immediately
        if (purchaseType === 'spectator_pass') {
          db.prepare(`
            INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at)
            VALUES (?, ?, 'paid', ?, ?)
            ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'paid', paid_at = excluded.paid_at
          `).run(roomId, req.user.id, new Date().toISOString(), new Date().toISOString());
        }

        db.prepare(`
          INSERT INTO notifications (user_id, kind, title, body)
          VALUES (?, 'payment', 'Payment Confirmed', ?)
        `).run(req.user.id, `Paid ₹${grossInr} from wallet (${orderRef}) for ${purchaseType === 'cast_seat' ? 'Cast Role' : 'Spectator Pass'} in ${room.title}.`);
      });
    } catch (err) {
      if (err.code === 'INSUFFICIENT_WALLET') {
        return res.status(402).json({ error: 'Not enough wallet balance. Add money to your wallet first.' });
      }
      return res.status(500).json({ error: 'Payment could not be completed. Try again.' });
    }

    if (purchaseType === 'spectator_pass') {
      broadcastToRoom(roomId, 'room_updated', { roomId });
    }

    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    return res.status(201).json({
      ok: true,
      payment,
      wallet_balance: walletAfter,
      master_credit_inr: split.masterShare,
      platform_commission_inr: split.platformShare,
      auto_withdraw: autoWithdraw
    });
  });

  router.get('/my-transactions', requireAuth, (req, res) => {
    const payments = db.prepare(`
      SELECT p.*, r.title AS room_title, r.code AS room_code
      FROM payments p
      JOIN rooms r ON r.id = p.room_id
      WHERE p.user_id = ?
      ORDER BY p.id DESC LIMIT 50
    `).all(req.user.id);
    return res.json({ payments });
  });

  router.get('/creator-ledger', requireAuth, requireRole('master', 'admin'), (req, res) => {
    const entries = db.prepare(`
      SELECT cl.*, p.order_ref, p.gross_inr, p.gst_inr, p.pg_fee_inr
      FROM creator_ledger cl
      LEFT JOIN payments p ON p.id = cl.payment_id
      WHERE cl.master_user_id = ?
      ORDER BY cl.id DESC LIMIT 100
    `).all(req.user.id);

    const summary = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN entry_type = 'earning' THEN amount_inr ELSE 0 END), 0) AS total_earned_inr,
        COALESCE(SUM(CASE WHEN entry_type = 'payout' THEN ABS(amount_inr) ELSE 0 END), 0) AS paid_out_inr
      FROM creator_ledger
      WHERE master_user_id = ?
    `).get(req.user.id);

    const payouts = db.prepare(`
      SELECT id, amount_inr, status, note, created_at, paid_at
      FROM payout_requests
      WHERE master_user_id = ?
      ORDER BY id DESC LIMIT 50
    `).all(req.user.id);

    return res.json({
      payout_kyc_status: req.user.payout_kyc_status,
      wallet_balance: walletBalance(db, req.user.id),
      trial_balance_inr: trialBalance(db, req.user.id),
      trial_earnings_inr: trialEarnings(db, req.user.id),
      trial_transactions: trialTransactions(db, req.user.id, 25),
      auto_withdraw_min_inr: AUTO_WITHDRAW_MIN_INR,
      summary,
      entries,
      payouts
    });
  });

  router.post('/payout-request', requireAuth, requireRole('master', 'admin'), (req, res) => {
    if (paymentsDisabled()) {
      return res.status(503).json({ error: 'Payments and payouts are disabled during closed beta.' });
    }
    const balance = walletBalance(db, req.user.id);
    if (balance < AUTO_WITHDRAW_MIN_INR) {
      return res.status(400).json({
        error: `Minimum withdrawal is ₹${AUTO_WITHDRAW_MIN_INR}. Your wallet has ₹${balance.toFixed(2)}.`,
        wallet_balance: balance
      });
    }
    const payout = runInTransaction(db, () => autoWithdrawIfReady(db, req.user.id, 'Manual wallet withdrawal'));
    return res.status(201).json({ ok: true, payout, wallet_balance: walletBalance(db, req.user.id) });
  });

  return router;
}
