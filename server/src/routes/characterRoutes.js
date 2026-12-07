import express from 'express';

// Ready-made portraits a player can pick for a character passport. Choosing a
// face never depends on the image provider being reachable, so this list is
// served straight from the curated art shipped in client/public/avatars.
const READY_AVATARS = [
  ['role-lead-stranger', 'Lead Stranger'],
  ['role-confidant', 'Confidant'],
  ['role-co-passenger', 'Co-Passenger'],
  ['role-mystery-stranger', 'Mystery Stranger'],
  ['role-secret-admirer', 'Secret Admirer'],
  ['role-ex-flame', 'Ex-Flame'],
  ['role-corporate-boss', 'Corporate Boss'],
  ['role-journalist', 'Journalist'],
  ['role-artist', 'Artist'],
  ['role-barista', 'Barista'],
  ['role-chaiwala', 'Chaiwala'],
  ['role-cab-driver', 'Cab Driver'],
  ['role-cab-corider', 'Co-Rider'],
  ['role-night-guard', 'Night Guard'],
  ['role-tte-officer', 'TTE Officer'],
  ['role-bride-bestie', "Bride's Bestie"],
  ['role-dulha-bhai', 'Dulha Bhai'],
  ['role-runaway-bride', 'Runaway Bride'],
  ['role-troublemaker', 'Troublemaker'],
  ['role-wildcard-guest', 'Wildcard Guest'],
  ['char-vikram', 'Vikram'],
  ['char-inspector-dev', 'Inspector Dev'],
  ['discussion-guest', 'Guest']
].map(([slug, label]) => ({ url: `/avatars/${slug}.jpg`, label }));

export function createCharacterRoutes(db, { requireAuth }) {
  const router = express.Router();

  router.get('/avatar-options', requireAuth, (req, res) => res.json({ avatars: READY_AVATARS }));

  router.get('/', requireAuth, (req, res) => {
    const rows = db.prepare('SELECT * FROM characters WHERE user_id = ? ORDER BY id ASC').all(req.user.id);
    const characters = rows.map((c) => ({
      ...c,
      badges: JSON.parse(c.badges_json || '[]')
    }));
    return res.json({ characters });
  });

  router.post('/', requireAuth, (req, res) => {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM characters WHERE user_id = ?').get(req.user.id);
    if (countRow.count >= 3) {
      return res.status(400).json({ error: 'Maximum 3 persistent fictional characters allowed per account.' });
    }
    const name = String(req.body.name || '').trim().slice(0, 40);
    if (name.length < 2) {
      return res.status(400).json({ error: 'Character name must be at least 2 characters.' });
    }
    const bio = String(req.body.bio || '').trim().slice(0, 180);
    const personality = String(req.body.personality || '').trim().slice(0, 100);
    const charPool = [
      '/avatars/role-lead-stranger.jpg?v=1',
      '/avatars/role-confidant.jpg?v=1',
      '/avatars/role-co-passenger.jpg?v=1',
      '/avatars/char-vikram.jpg?v=1',
      '/avatars/role-secret-admirer.jpg?v=1',
    ];
    const requestedAvatar = String(req.body.avatar_url || '').trim();
    const avatarUrl = (requestedAvatar && !requestedAvatar.includes('/api/auth/profile-image/'))
      ? requestedAvatar
      : charPool[name.length % charPool.length];

    const info = db.prepare(`
      INSERT INTO characters (user_id, name, avatar_url, bio, personality, badges_json)
      VALUES (?, ?, ?, ?, ?, '["New Character"]')
    `).run(req.user.id, name, avatarUrl, bio, personality);

    const created = db.prepare('SELECT * FROM characters WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({
      character: { ...created, badges: JSON.parse(created.badges_json || '[]') }
    });
  });

  router.patch('/:id', requireAuth, (req, res) => {
    const charId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(charId, req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'Character not found.' });
    }
    const name = String(req.body.name || existing.name).trim().slice(0, 40);
    const bio = String(req.body.bio ?? existing.bio).trim().slice(0, 180);
    const personality = String(req.body.personality ?? existing.personality).trim().slice(0, 100);
    const requestedAvatar = String(req.body.avatar_url || existing.avatar_url).trim();
    const avatarUrl = requestedAvatar.includes('/api/auth/profile-image/') ? existing.avatar_url : requestedAvatar;
    // AI portraits are generated files under /generated/avatars. A character
    // may switch back to curated art, but a real person's profile photo is
    // never copied onto a character (the branch above keeps the existing one).
    const isAiAvatar = avatarUrl.startsWith('/generated/avatars/');
    const aiFlag = avatarUrl === existing.avatar_url
      ? Number(existing.avatar_ai_generated || 0)
      : (isAiAvatar ? 1 : 0);

    db.prepare('UPDATE characters SET name = ?, bio = ?, personality = ?, avatar_url = ?, avatar_ai_generated = ? WHERE id = ?')
      .run(name, bio, personality, avatarUrl, aiFlag, charId);

    const updated = db.prepare('SELECT * FROM characters WHERE id = ?').get(charId);
    return res.json({
      character: { ...updated, badges: JSON.parse(updated.badges_json || '[]') }
    });
  });

  router.delete('/:id', requireAuth, (req, res) => {
    const charId = Number(req.params.id);
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM characters WHERE user_id = ?').get(req.user.id);
    if (countRow.count <= 1) {
      return res.status(400).json({ error: 'Keep at least 1 character passport.' });
    }
    const activeSeat = db.prepare(`
      SELECT rs.id FROM room_seats rs
      JOIN rooms r ON r.id = rs.room_id
      WHERE rs.character_id = ? AND r.status = 'live'
    `).get(charId);
    if (activeSeat) {
      return res.status(400).json({ error: 'Cannot delete a character currently inside a live room.' });
    }
    const result = db.prepare('DELETE FROM characters WHERE id = ? AND user_id = ?').run(charId, req.user.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Character not found.' });
    return res.json({ ok: true });
  });

  return router;
}
