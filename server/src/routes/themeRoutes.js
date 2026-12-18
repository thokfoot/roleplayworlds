import express from 'express';
import { normalizeLanguageCode } from '../language.js';
import { PRIMARY_GENRES } from '../taxonomy.js';
import { ROLEPLAY_THEME_LIMIT, SUBGENRES, defaultAmbientLabel, isKnownSubgenre } from '../roleplayThemes.js';
import {
  generateAvatarOptions,
  generateThemeVisualAssets,
  imageProviderConfig,
  VisualGenerationFailedError,
  VisualProviderNotConfiguredError
} from '../imageGeneration.js';
import { resolveThemeVisuals } from '../themeVisuals.js';
import { publicStoryOptions } from '../storyVariants.js';
import { existingGeneratedAsset } from '../publicAssets.js';
import { generateThemeCast } from '../aiChat.js';

// Cast used only when the AI provider is off or fails, so a story saved from
// just a topic and description still opens with six named characters.
const FALLBACK_CAST = [
  { name: 'Aarav Malhotra', role: 'Lead Stranger', description: 'Arrives with one secret and a reason to stay close to the group.' },
  { name: 'Meera Kapoor', role: 'Secret Crush', description: 'Smiles at everyone and hides the one message that started it all.' },
  { name: 'Rohan Verma', role: 'Best Friend', description: 'Knows the truth first and cannot decide whose side to take.' },
  { name: 'Sana Sheikh', role: 'Rival', description: 'Wants the same thing and will use every secret to get it.' },
  { name: 'Vikram Joshi', role: 'Bartender', description: 'Hears every confession and remembers who paid the tab.' },
  { name: 'Neha Raut', role: 'Night Guard', description: 'Sees who leaves at night and who never comes back.' }
];

// Shipped role portraits used whenever a catalogue character's generated
// portrait was never produced on this install; a missing file would otherwise
// render as a broken image on every cast list.
const ROLE_AVATAR_FALLBACKS = [
  '/avatars/role-lead-stranger.jpg?v=1',
  '/avatars/role-confidant.jpg?v=1',
  '/avatars/role-troublemaker.jpg?v=1',
  '/avatars/role-secret-admirer.jpg?v=1',
  '/avatars/role-wildcard-guest.jpg?v=1'
];

function withExistingRoleAvatars(roles) {
  return roles.map((role, idx) => ({
    ...role,
    avatar: existingGeneratedAsset(role?.avatar)
      || ROLE_AVATAR_FALLBACKS[idx % ROLE_AVATAR_FALLBACKS.length]
  }));
}

function persistThemeAssets(db, themeId, result) {
  const upsert = db.prepare(`
    INSERT INTO theme_assets (theme_id, kind, asset_key, url, provider, model, prompt, seed, is_ai_generated, width, height)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(theme_id, kind, asset_key) DO UPDATE SET
      url = excluded.url,
      provider = excluded.provider,
      model = excluded.model,
      prompt = excluded.prompt,
      seed = excluded.seed,
      is_ai_generated = excluded.is_ai_generated,
      width = excluded.width,
      height = excluded.height,
      created_at = datetime('now')
  `);
  for (const asset of result.assets) {
    upsert.run(
      themeId,
      asset.kind,
      asset.asset_key || '',
      asset.url,
      asset.provider || result.provider,
      asset.model || result.model || '',
      asset.prompt || '',
      Number(asset.seed || 0),
      1,
      Number(asset.width || 0),
      Number(asset.height || 0)
    );
  }
}

// Writes one finished generation run onto its theme: the stored asset rows, the
// cover pair and the portrait avatars of the cast.
function applyGeneratedVisuals(db, theme, result) {
  const roles = JSON.parse(theme.roles_json || '[]');
  const portraitByRole = new Map(result.portraits.map((p) => [String(p.role).toLowerCase(), p.url]));
  const updatedRoles = roles.map((role) => {
    const key = String(role.name || role.role || '').toLowerCase();
    const matched = portraitByRole.get(key);
    return matched ? { ...role, avatar: matched } : role;
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    persistThemeAssets(db, theme.id, result);
    db.prepare(`
      UPDATE themes SET thumbnail_url = ?, background_url = ?, visual_status = ?,
        visual_provider = ?, visual_prompt = ?, visual_seed = ?,
        visual_generated_at = datetime('now'), roles_json = ?
      WHERE id = ?
    `).run(
      result.thumbnail_url,
      result.background_url,
      result.partial ? 'partial' : 'generated',
      result.provider,
      result.assets.find((a) => a.kind === 'thumbnail')?.prompt || '',
      result.seed,
      JSON.stringify(updatedRoles),
      theme.id
    );
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

// A theme a Master creates should get its front page without a second button
// press. Runs are queued one at a time because the keyless image queues reject
// bursts, and every run is best-effort: a failure leaves the theme usable with
// its gradient card and is recorded as `failed` so the client stops waiting.
let visualQueue = Promise.resolve();

function autoVisualsEnabled(env = process.env) {
  const raw = String(env.THEME_AUTO_VISUALS ?? '').trim().toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(raw);
}

async function runCoverGeneration(db, themeId) {
  const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
  if (!theme || theme.is_system) return null;
  if (['generated', 'partial', 'failed'].includes(theme.visual_status)) return null;
  try {
    const result = await generateThemeVisualAssets({
      ...theme,
      roles: JSON.parse(theme.roles_json || '[]')
    }, {
      db,
      coverOnly: true,
      timeoutMs: Number(process.env.IMAGE_AUTO_TIMEOUT_MS || 1_800_000)
    });
    applyGeneratedVisuals(db, theme, result);
    return result;
  } catch {
    // Best-effort: keep the theme, stop the client from waiting on it.
    try {
      db.prepare(`UPDATE themes SET visual_status = 'failed' WHERE id = ? AND visual_status = 'pending'`).run(themeId);
    } catch { /* theme may have been removed mid-run */ }
    return null;
  }
}

export function serialiseTheme(theme) {
  const visuals = resolveThemeVisuals(theme);
  return {
    ...theme,
    primary_genre: theme.primary_genre || 'roleplay',
    subgenre: theme.subgenre || theme.genre || '',
    // Kept for older clients: `genre` is now only the subgenre tag.
    genre: theme.subgenre || theme.genre || '',
    is_listed: theme.is_listed == null ? 1 : Number(theme.is_listed),
    roles: withExistingRoleAvatars(JSON.parse(theme.roles_json || '[]')),
    polls: JSON.parse(theme.polls_json || '[]'),
    // The book shows how many versions of a title exist, main story included.
    story_versions: publicStoryOptions(theme).length,
    ...visuals
  };
}

export function createThemeRoutes(db, { requireAuth, requireRole, optionalAuth }) {
  const router = express.Router();
  const maybeAuth = typeof optionalAuth === 'function' ? optionalAuth : (req, res, next) => next();

  // The public catalogue (curated twenty) is identical for every visitor and
  // changes only on admin/master writes, so cache its serialised form and drop
  // it whenever a theme is created or its visuals are regenerated.
  let catalogueCache = null;
  const invalidateCatalogue = () => { catalogueCache = null; };

  function queueCoverGeneration(themeId) {
    if (!autoVisualsEnabled()) return;
    visualQueue = visualQueue
      .then(() => runCoverGeneration(db, themeId))
      .then(() => invalidateCatalogue())
      .catch(() => {});
  }

  // A restart in the middle of a run must not leave a theme pending forever.
  if (autoVisualsEnabled() && imageProviderConfig().configured) {
    const pending = db.prepare(`SELECT id FROM themes WHERE visual_status = 'pending' AND is_system = 0`).all();
    for (const row of pending) queueCoverGeneration(row.id);
  }

  router.get('/visual-provider', (req, res) => {
    const config = imageProviderConfig();
    return res.json({
      provider: config.provider,
      configured: config.configured,
      needs_key: !['aihorde', 'pollinations'].includes(config.provider),
      anonymous: config.anonymous,
      model: config.model || (config.provider === 'aihorde' ? 'aihorde-default' : ''),
      output: 'server-side'
    });
  });

  // The public catalogue is exactly the curated Roleplay twenty. A signed-in
  // Master also gets their own unlisted themes back so they can host with them.
  router.get('/', maybeAuth, (req, res) => {
    if (!catalogueCache) {
      const rows = db.prepare(`
        SELECT * FROM themes
        WHERE is_listed = 1 AND is_system = 0 AND primary_genre = 'roleplay'
        ORDER BY sort_order ASC, id ASC
      `).all();
      catalogueCache = { themes: rows.map(serialiseTheme) };
    }
    const themes = catalogueCache.themes;
    // How many times each story has already been run. Room rows change with
    // every episode, so this is attached per request instead of being cached.
    const runCounts = new Map(
      db.prepare('SELECT theme_id, COUNT(*) AS count FROM rooms GROUP BY theme_id').all()
        .map((row) => [row.theme_id, Number(row.count)])
    );
    const withRuns = (theme) => ({ ...theme, run_count: runCounts.get(theme.id) || 0 });
    let myThemes = [];
    if (req.user) {
      myThemes = db.prepare(`
        SELECT * FROM themes
        WHERE is_curated = 0 AND is_system = 0 AND created_by_user_id = ?
        ORDER BY id DESC
      `).all(req.user.id).map(serialiseTheme);
    }
    return res.json({
      themes: themes.map(withRuns),
      my_themes: myThemes.map(withRuns),
      primary_genres: PRIMARY_GENRES,
      subgenres: SUBGENRES,
      roleplay_theme_limit: ROLEPLAY_THEME_LIMIT
    });
  });

  // A Master's own theme is a private world for their rooms: it never enters the
  // curated catalogue, so the twenty-theme catalogue stays curated.
  router.post('/', requireAuth, requireRole('master', 'admin'), async (req, res) => {
    const title = String(req.body.title || '').trim().slice(0, 70);
    const category = String(req.body.category || 'Custom Story').trim().slice(0, 40);
    const requestedSubgenre = String(req.body.subgenre || req.body.genre || 'drama').trim().toLowerCase();
    if (requestedSubgenre && !isKnownSubgenre(requestedSubgenre)) {
      return res.status(400).json({ error: 'subgenre must be one of the catalogue subgenres.' });
    }
    const subgenre = requestedSubgenre || 'drama';
    const requestedLanguage = req.body.language_code == null ? '' : String(req.body.language_code).trim();
    const languageCode = requestedLanguage ? normalizeLanguageCode(requestedLanguage) : null;
    if (requestedLanguage && !languageCode) {
      return res.status(400).json({ error: 'language_code must be an ISO 639-1 code such as en or hi.' });
    }
    const description = String(req.body.description || '').trim().slice(0, 240);
    const requestedAmbient = String(req.body.ambient_label || '').trim().slice(0, 50);
    const ambientLabel = (!requestedAmbient || requestedAmbient.toLowerCase() === 'atmospheric mood')
      ? defaultAmbientLabel(subgenre)
      : requestedAmbient;
    const backdropGradient = String(req.body.backdrop_gradient || 'linear-gradient(135deg, #2e1065 0%, #831843 55%, #0f172a 100%)');
    const manualOpening = String(req.body.opening_prompt || '').trim().slice(0, 400);
    let rolesInput = Array.isArray(req.body.roles) ? req.body.roles.slice(0, 6) : [];
    const pollsInput = Array.isArray(req.body.polls) ? req.body.polls.slice(0, 3) : [];

    if (!title || !description) {
      return res.status(400).json({ error: 'Story topic and a short description are required.' });
    }

    // A Master can write only the topic and a short description: the AI builds
    // the cast (names, roles, motives) and the opening scene from them.
    let generatedOpening = '';
    if (rolesInput.length < 5 || !manualOpening) {
      const generated = await generateThemeCast({
        title,
        description,
        category,
        subgenre,
        languageCode: languageCode || ''
      }).catch(() => null);
      if (generated) {
        rolesInput = generated.roles.slice(0, 6);
        generatedOpening = generated.opening_prompt;
      } else {
        rolesInput = FALLBACK_CAST;
      }
    }
    const openingPrompt = manualOpening || generatedOpening || description;

    if (rolesInput.length < 5) {
      return res.status(400).json({ error: 'The AI could not build the cast. Try again.' });
    }

    const roleFallbackPool = ROLE_AVATAR_FALLBACKS;
    const formattedRoles = rolesInput.map((r, idx) => {
      const name = typeof r === 'string' ? r.trim() : String(r.name || r.role || '').trim();
      const part = typeof r === 'object' && r ? String(r.role || 'Cast').trim().slice(0, 40) : 'Cast';
      const detail = typeof r === 'object' && r ? String(r.description || '').trim().slice(0, 160) : '';
      const rawAvatar = typeof r === 'object' ? r.avatar : '';
      return {
        name: name || `Character ${idx + 1}`,
        role: part || 'Cast',
        description: detail,
        avatar: (rawAvatar && !rawAvatar.includes('api.dicebear.com'))
          ? rawAvatar
          : roleFallbackPool[idx % roleFallbackPool.length]
      };
    });

    // Every story room shows six equal characters. A theme written with five
    // names gains one wildcard guest, so no room ever seats five.
    if (formattedRoles.length === 5) {
      formattedRoles.push({
        name: 'Mystery Guest',
        role: 'Wildcard Guest',
        description: 'Arrives with no invitation and knows the story better than the room does.',
        avatar: '/generated/characters/mystery-guest.jpg?v=1'
      });
    }

    const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 35)}-${Date.now().toString(36)}`;
    const defaultPolls = pollsInput.length
      ? pollsInput
      : [{ question: 'Where should the next scene go?', options: ['Romantic Twist', 'Deep Secret', 'Dramatic Confrontation'] }];

    const info = db.prepare(`
      INSERT INTO themes (
        slug, title, category, genre, description, backdrop_gradient, ambient_label,
        roles_json, opening_prompt, polls_json, created_by_user_id, is_curated,
        language_code, primary_genre, subgenre, is_listed, is_system, sort_order
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'roleplay', ?, 0, 0, 999)
    `).run(
      slug,
      title,
      category,
      subgenre,
      description,
      backdropGradient,
      ambientLabel,
      JSON.stringify(formattedRoles.map((role) => ({
        ...role,
        avatar: role.avatar || `/generated/themes/${slug}/${String(role.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.jpg?v=1`
      }))),
      openingPrompt,
      JSON.stringify(defaultPolls),
      req.user.id,
      languageCode,
      subgenre
    );

    // The cover is generated after the response: a shared free queue can take
    // minutes, and the Studio must not sit on a spinner that long.
    let autoQueued = false;
    if (autoVisualsEnabled() && imageProviderConfig().configured) {
      db.prepare(`UPDATE themes SET visual_status = 'pending' WHERE id = ?`).run(info.lastInsertRowid);
      autoQueued = true;
    }
    const created = db.prepare('SELECT * FROM themes WHERE id = ?').get(info.lastInsertRowid);
    if (autoQueued) queueCoverGeneration(Number(info.lastInsertRowid));
    invalidateCatalogue();
    return res.status(201).json({ theme: serialiseTheme(created) });
  });

  // Generation is explicit. Opening a theme never regenerates or re-bills an
  // image: a generated theme returns its stored assets. Only an admin may force
  // a fresh generation; a Story Master may generate their own theme once.
  router.post('/:id/visuals', requireAuth, requireRole('master', 'admin'), async (req, res) => {
    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(req.params.id);
    if (!theme) return res.status(404).json({ error: 'Theme not found.' });
    if (theme.is_system) {
      return res.status(400).json({ error: 'Discussion rooms use the neutral surface and have no artwork.' });
    }
    if (req.user.role !== 'admin' && theme.created_by_user_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only generate visuals for your own themes.' });
    }

    const regenerate = Boolean(req.body?.regenerate);
    if (regenerate && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only an admin can regenerate existing theme visuals.' });
    }
    // The admin picks which image to change: cover, background, portraits or all.
    const rawTarget = String(req.body?.target || '').trim().toLowerCase();
    const target = ['cover', 'background', 'portraits', 'all'].includes(rawTarget) ? rawTarget : 'all';
    const targets = target === 'all'
      ? null
      : (target === 'cover' ? ['thumbnail'] : (target === 'background' ? ['background'] : ['portrait']));

    const existingAssets = db.prepare('SELECT * FROM theme_assets WHERE theme_id = ?').all(theme.id);
    const hasCoreAssets = existingAssets.some((a) => a.kind === 'thumbnail')
      && existingAssets.some((a) => a.kind === 'background');
    if (theme.visual_status === 'generated' && hasCoreAssets && !regenerate) {
      return res.json({
        cached: true,
        theme: serialiseTheme(theme),
        assets: existingAssets
      });
    }

    const startedAt = Date.now();
    try {
      const result = await generateThemeVisualAssets({
        ...theme,
        roles: JSON.parse(theme.roles_json || '[]')
      }, { db, regenerate, targets });
      applyGeneratedVisuals(db, theme, result);

      invalidateCatalogue();
      const updated = db.prepare('SELECT * FROM themes WHERE id = ?').get(theme.id);
      return res.json({
        cached: false,
        target,
        provider: result.provider,
        model: result.model,
        anonymous: result.anonymous,
        partial: result.partial,
        failures: result.failures,
        portraits: result.portraits,
        duration_ms: Date.now() - startedAt,
        theme: serialiseTheme(updated)
      });
    } catch (err) {
      const status = err.statusCode || 502;
      return res.status(status).json({
        error: err.message,
        code: err.code || 'VISUAL_GENERATION_FAILED',
        details: err.details || null,
        visuals: resolveThemeVisuals(theme)
      });
    }
  });

  // Reusable avatar generation. Returns fresh portrait options for a character
  // in a theme; it never writes the user's profile photo or applies a choice.
  router.post('/:id/avatar-options', requireAuth, async (req, res) => {
    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(req.params.id);
    if (!theme) return res.status(404).json({ error: 'Theme not found.' });
    const roleName = String(req.body?.role_name || 'Lead').trim().slice(0, 40);
    const count = Math.max(1, Math.min(4, Number(req.body?.count) || 3));
    try {
      const result = await generateAvatarOptions({
        theme: {
          ...theme,
          roles: JSON.parse(theme.roles_json || '[]')
        },
        roleName,
        count
      });
      return res.json({
        ...result,
        theme_id: theme.id,
        role_name: roleName,
        profile_photo_untouched: true
      });
    } catch (err) {
      return res.status(err.statusCode || 502).json({
        error: err.message,
        code: err.code || 'AVATAR_GENERATION_FAILED',
        failures: err.details?.failures || []
      });
    }
  });

  return router;
}
