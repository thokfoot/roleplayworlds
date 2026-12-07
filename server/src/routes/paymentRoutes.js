import express from 'express';
import { config } from '../config.js';
import { isRoomExpired, expireElapsedRooms } from '../roomExpiry.js';
import { castPriceForUser } from '../verifiedGirls.js';

/**
 * Section 9 & 10: Payments, GST Breakdown, Creator Earnings Ledger & Payouts
 * Illustrative 75:25 split on net distributable revenue (after 18% GST & ~2% PG fee).
 * Actual production launch requires written Razorpay/Cashfree category approval and CA tax confirmation.
 */
export function calculateSplit(grossInr) {
  const gross = Number(grossInr);
  const gst = Number(((gross * 18) / 118).toFixed(2));
  const pgFee = Number((gross * 0.02).toFixed(2));
  const distributable = Number(Math.max(0, gross - gst - pgFee).toFixed(2));
  const masterShare = Number((distributable * 0.75).toFixed(2));
  const platformShare = Number((distributable - masterShare).toFixed(2));
  return { gross, gst, pgFee, distributable, masterShare, platformShare };
}

export function createPaymentRoutes(db, { requireAuth, requireRole, broadcastToRoom }) {
  const router = express.Router();
  // Sandbox mode enables the checkout flow for testing (no real money, no gateway).
  // Real provider modes (razorpay/cashfree/stripe) stay fail-closed until a
  // verified payment provider is integrated and approved.
  const paymentsDisabled = () => config.paymentMode !== 'sandbox';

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
    const orderRef = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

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

    const paymentId = Number(info.lastInsertRowid);
    const master = db.prepare('SELECT payout_kyc_status FROM users WHERE id = ?').get(room.master_user_id);
    const ledgerStatus = master?.payout_kyc_status === 'approved' ? 'available' : 'pending';

    db.prepare(`
      INSERT INTO creator_ledger (master_user_id, payment_id, entry_type, amount_inr, status, note)
      VALUES (?, ?, 'earning', ?, ?, ?)
    `).run(room.master_user_id, paymentId, split.masterShare, ledgerStatus, `${purchaseType} for room ${room.code}`);

    // If spectator pass, unlock spectator status immediately
    if (purchaseType === 'spectator_pass') {
      db.prepare(`
        INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at)
        VALUES (?, ?, 'paid', ?, ?)
        ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'paid', paid_at = excluded.paid_at
      `).run(roomId, req.user.id, new Date().toISOString(), new Date().toISOString());
      broadcastToRoom(roomId, 'room_updated', { roomId });
    }

    db.prepare(`
      INSERT INTO notifications (user_id, kind, title, body)
      VALUES (?, 'payment', 'Payment Confirmed', ?)
    `).run(req.user.id, `Paid ₹${grossInr} (${orderRef}) for ${purchaseType === 'cast_seat' ? 'Cast Role' : 'Spectator Pass'} in ${room.title}.`);

    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    return res.status(201).json({ ok: true, payment });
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
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount_inr ELSE 0 END), 0) AS pending_inr,
        COALESCE(SUM(CASE WHEN status = 'available' THEN amount_inr ELSE 0 END), 0) AS available_inr,
        COALESCE(SUM(CASE WHEN entry_type = 'payout' THEN ABS(amount_inr) ELSE 0 END), 0) AS paid_out_inr
      FROM creator_ledger
      WHERE master_user_id = ?
    `).get(req.user.id);

    return res.json({
      payout_kyc_status: req.user.payout_kyc_status,
      summary,
      entries
    });
  });

  router.post('/payout-request', requireAuth, requireRole('master', 'admin'), (req, res) => {
    // Payouts are never automated: no verified bank transfer exists yet.
    return res.status(503).json({ error: 'Payments and payouts are disabled during closed beta.' });
  });

  return router;
}
