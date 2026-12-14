// Applies the curated catalogue to a database exactly once per schema version.
//
// Both a fresh install (seedInitialData) and an existing production database
// (schema migration 13) call applyCatalogue, so there is a single definition of
// the twenty themes, the hidden Discussion theme and their stored artwork.
// Nothing is deleted: retired themes stay as hidden rows that keep their rooms,
// messages and recaps resolving.

import {
  DISCUSSION_THEME,
  ROLEPLAY_THEMES,
  themeAssetPlan
} from './roleplayThemes.js';

// Themes consolidated into a broader world. Their rows stay (rooms point at
// them) but leave the catalogue and redirect to the surviving theme.
export const MERGED_THEME_SLUGS = {
  'hotel-reception': 'office-overtime',
  'rooftop-party': 'wedding-guest',
  'rainy-bus-stop': 'airport-encounter',
  'mountain-resort': 'cozy-homestay'
};

const CATALOGUE_SLUGS = ROLEPLAY_THEMES.map((theme) => theme.slug);

function upsertTheme(db, entry) {
  const plan = themeAssetPlan(entry);
  const thumbnail = plan.find((asset) => asset.kind === 'thumbnail')?.url || '';
  const background = plan.find((asset) => asset.kind === 'background')?.url || '';
  const existing = db.prepare('SELECT id FROM themes WHERE slug = ?').get(entry.slug);
  if (existing) {
    db.prepare(`
      UPDATE themes SET
        title = ?, category = ?, genre = ?, description = ?, backdrop_gradient = ?,
        ambient_label = ?, roles_json = ?, opening_prompt = ?, polls_json = ?,
        language_code = ?, primary_genre = ?, subgenre = ?, is_listed = ?,
        is_system = ?, sort_order = ?, thumbnail_url = ?, background_url = ?,
        visual_status = 'curated', visual_provider = 'curated', merged_into_theme_id = NULL
      WHERE id = ?
    `).run(
      entry.title,
      entry.category,
      entry.subgenre || 'general',
      entry.description,
      entry.backdrop_gradient,
      entry.ambient_label,
      JSON.stringify(entry.roles),
      entry.opening_prompt,
      JSON.stringify(entry.polls || []),
      entry.language_code,
      entry.primary_genre,
      entry.subgenre || '',
      entry.is_listed ? 1 : 0,
      entry.is_system ? 1 : 0,
      Number(entry.sort_order || 0),
      thumbnail,
      background,
      existing.id
    );
    return existing.id;
  }
  const info = db.prepare(`
    INSERT INTO themes (
      slug, title, category, genre, description, backdrop_gradient, ambient_label,
      roles_json, opening_prompt, polls_json, created_by_user_id, is_curated,
      language_code, primary_genre, subgenre, is_listed, is_system, sort_order,
      thumbnail_url, background_url, visual_status, visual_provider
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'curated', 'curated')
  `).run(
    entry.slug,
    entry.title,
    entry.category,
    entry.subgenre || 'general',
    entry.description,
    entry.backdrop_gradient,
    entry.ambient_label,
    JSON.stringify(entry.roles),
    entry.opening_prompt,
    JSON.stringify(entry.polls || []),
    1,
    entry.language_code,
    entry.primary_genre,
    entry.subgenre || '',
    entry.is_listed ? 1 : 0,
    entry.is_system ? 1 : 0,
    Number(entry.sort_order || 0),
    thumbnail,
    background
  );
  return Number(info.lastInsertRowid);
}

function upsertAssets(db, themeId, entry) {
  const upsert = db.prepare(`
    INSERT INTO theme_assets (theme_id, kind, asset_key, url, provider, model, prompt, seed, is_ai_generated, width, height)
    VALUES (?, ?, ?, ?, 'curated', '', '', 0, 0, ?, ?)
    ON CONFLICT(theme_id, kind, asset_key) DO UPDATE SET
      url = excluded.url,
      provider = excluded.provider,
      is_ai_generated = 0,
      width = excluded.width,
      height = excluded.height
  `);
  for (const asset of themeAssetPlan(entry)) {
    const dimensions = asset.kind === 'thumbnail'
      ? [768, 512]
      : asset.kind === 'background'
        ? [1024, 576]
        : [512, 512];
    upsert.run(themeId, asset.kind, asset.asset_key, asset.url, dimensions[0], dimensions[1]);
  }
}

export function applyCatalogue(db) {
  // The curated roleplay worlds first, so their ids stay stable for rooms that
  // already reference them. The Discussion container is a real row (created
  // after them) so every room keeps a valid theme_id and seats, expiry, recaps
  // and passes keep working unchanged.
  for (const entry of ROLEPLAY_THEMES) {
    const id = upsertTheme(db, entry);
    upsertAssets(db, id, entry);
  }

  const discussionId = upsertTheme(db, DISCUSSION_THEME);

  // Retired themes: hidden, redirected, never deleted.
  for (const [slug, targetSlug] of Object.entries(MERGED_THEME_SLUGS)) {
    const target = db.prepare('SELECT id FROM themes WHERE slug = ?').get(targetSlug);
    db.prepare(`
      UPDATE themes SET is_listed = 0, primary_genre = 'roleplay', merged_into_theme_id = ?
      WHERE slug = ?
    `).run(target ? target.id : null, slug);
  }

  // Everything outside the curated twenty (old test rows, one-off themes) leaves
  // the public catalogue but keeps its data.
  const placeholders = CATALOGUE_SLUGS.map(() => '?').join(', ');
  db.prepare(`
    UPDATE themes SET is_listed = 0
    WHERE is_system = 0 AND slug NOT IN (${placeholders})
  `).run(...CATALOGUE_SLUGS);

  db.prepare(`
    UPDATE themes SET primary_genre = 'discussion'
    WHERE id = ? AND primary_genre <> 'discussion'
  `).run(discussionId);

  return { discussionId, catalogueSlugs: CATALOGUE_SLUGS };
}

export function discussionThemeId(db) {
  const row = db.prepare('SELECT id FROM themes WHERE slug = ?').get(DISCUSSION_THEME.slug);
  return row ? row.id : null;
}
