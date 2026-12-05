import express from 'express';
import { normalizeLanguageCode } from '../language.js';

export function createThemeRoutes(db, { requireAuth, requireRole }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const rows = db.prepare('SELECT * FROM themes ORDER BY is_curated DESC, id ASC').all();
    const themes = rows.map((t) => ({
      ...t,
      roles: JSON.parse(t.roles_json || '[]'),
      polls: JSON.parse(t.polls_json || '[]')
    }));
    return res.json({ themes });
  });

  router.post('/', requireAuth, requireRole('master', 'admin'), (req, res) => {
    const title = String(req.body.title || '').trim().slice(0, 70);
    const category = String(req.body.category || 'Bold Romance').trim().slice(0, 40);
    const requestedLanguage = req.body.language_code == null ? '' : String(req.body.language_code).trim();
    const languageCode = requestedLanguage ? normalizeLanguageCode(requestedLanguage) : null;
    if (requestedLanguage && !languageCode) {
      return res.status(400).json({ error: 'language_code must be an ISO 639-1 code such as en or hi.' });
    }
    const description = String(req.body.description || '').trim().slice(0, 240);
    const ambientLabel = String(req.body.ambient_label || 'Atmospheric Mood').trim().slice(0, 50);
    const backdropGradient = String(req.body.backdrop_gradient || 'linear-gradient(135deg, #2e1065 0%, #831843 55%, #0f172a 100%)');
    const openingPrompt = String(req.body.opening_prompt || '').trim().slice(0, 400);
    const rolesInput = Array.isArray(req.body.roles) ? req.body.roles.slice(0, 5) : [];
    const pollsInput = Array.isArray(req.body.polls) ? req.body.polls.slice(0, 3) : [];

    if (!title || !description || !openingPrompt || rolesInput.length !== 5) {
      return res.status(400).json({ error: 'Title, description, opening prompt, and exactly 5 unique roles are required.' });
    }

    const roleFallbackPool = [
      '/avatars/role-lead-stranger.jpg?v=1',
      '/avatars/role-confidant.jpg?v=1',
      '/avatars/role-troublemaker.jpg?v=1',
      '/avatars/role-secret-admirer.jpg?v=1',
      '/avatars/role-wildcard-guest.jpg?v=1',
    ];
    const formattedRoles = rolesInput.map((r, idx) => {
      const roleName = typeof r === 'string' ? r.trim() : String(r.role || '').trim();
      const rawAvatar = typeof r === 'object' ? r.avatar : '';
      return {
        role: roleName || `Role ${idx + 1}`,
        avatar: (rawAvatar && !rawAvatar.includes('api.dicebear.com'))
          ? rawAvatar
          : roleFallbackPool[idx % roleFallbackPool.length]
      };
    });

    const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 35)}-${Date.now().toString(36)}`;
    const defaultPolls = pollsInput.length
      ? pollsInput
      : [{ question: 'Agla scene kis mod par le jayein?', options: ['Romantic Twist', 'Deep Secret', 'Dramatic Confrontation'] }];

    const info = db.prepare(`
      INSERT INTO themes (slug, title, category, description, backdrop_gradient, ambient_label, roles_json, opening_prompt, polls_json, created_by_user_id, is_curated, language_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      slug,
      title,
      category,
      description,
      backdropGradient,
      ambientLabel,
      JSON.stringify(formattedRoles),
      openingPrompt,
      JSON.stringify(defaultPolls),
      req.user.id,
      languageCode
    );

    const created = db.prepare('SELECT * FROM themes WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({
      theme: {
        ...created,
        roles: JSON.parse(created.roles_json),
        polls: JSON.parse(created.polls_json)
      }
    });
  });

  return router;
}
