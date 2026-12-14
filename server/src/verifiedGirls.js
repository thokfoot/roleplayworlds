/**
 * Entry-fee rule for Verified Girls.
 *
 * A "Verified Girl" is a female account whose profile photo an Admin approved:
 * the platform has checked that the face photo is really hers, which is the
 * only verification signal this deployment collects. Such participants pay
 * half of whatever cast seat price the Story Master set for the room; the
 * Master still decides the normal price.
 */
export function isVerifiedGirl(db, userId) {
  if (!userId) return false;
  try {
    const row = db.prepare(`
      SELECT 1 AS ok
      FROM users u
      WHERE u.id = ?
        AND lower(coalesce(u.gender, '')) = 'female'
        AND EXISTS (
          SELECT 1 FROM profile_avatar_requests p
          WHERE p.user_id = u.id AND p.status = 'approved'
        )
    `).get(userId);
    return Boolean(row);
  } catch {
    return false;
  }
}

/** Half of the Master's cast price, in whole rupees. A free seat stays free. */
export function verifiedGirlCastPrice(castPrice) {
  const price = Math.max(0, Number(castPrice) || 0);
  return price > 0 ? Math.round(price / 2) : 0;
}

/** The price this user actually pays for a cast seat in this room. */
export function castPriceForUser(db, castPrice, userId) {
  const base = Math.max(0, Number(castPrice) || 0);
  if (base === 0) return 0;
  return isVerifiedGirl(db, userId) ? verifiedGirlCastPrice(base) : base;
}
