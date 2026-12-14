// Theme visual assets.
//
// Every theme owns a thumbnail and a background that belong to the same visual
// concept. Generation lives in imageGeneration.js (provider adapters); this
// module decides what a theme should display right now and never pretends a
// curated image was AI generated.

import {
  FALLBACK_VISUAL_URL,
  buildVisualPrompt,
  generateThemeVisualAssets,
  imageProviderConfig,
  VisualGenerationFailedError,
  VisualProviderNotConfiguredError
} from './imageGeneration.js';
import { existingGeneratedAsset } from './publicAssets.js';

export {
  FALLBACK_VISUAL_URL,
  buildVisualPrompt,
  generateThemeVisualAssets,
  VisualGenerationFailedError,
  VisualProviderNotConfiguredError
};

const CURATED_JPG_SLUGS = new Set([
  'midnight-train', 'late-night-cab', 'office-overtime', 'wedding-guest',
  'monsoon-cafe', 'haunted-haveli', 'hotel-reception', 'college-reunion',
  'airport-encounter', 'mountain-resort', 'rainy-bus-stop', 'rooftop-party',
  'film-set-backstage', 'bookstore-crush', 'cruise-deck', 'cozy-homestay'
]);

export function curatedVisualUrl(slug) {
  if (!slug) return FALLBACK_VISUAL_URL;
  return CURATED_JPG_SLUGS.has(slug)
    ? `/worlds/${slug}.jpg?v=8`
    : FALLBACK_VISUAL_URL;
}

export function visualProviderConfig(env = process.env) {
  return imageProviderConfig(env);
}

export function resolveThemeVisuals(theme = {}) {
  const fallback = curatedVisualUrl(theme.slug);
  const status = theme.visual_status || 'fallback';
  // A stored `/generated/...` URL only counts if the file is actually on disk;
  // otherwise the client would request an image that can only 404 and show a
  // broken picture instead of the curated artwork that ships with the app.
  const storedThumb = existingGeneratedAsset(theme.thumbnail_url);
  const storedBackground = existingGeneratedAsset(theme.background_url);
  const thumbnail = storedThumb || fallback;
  const background = storedBackground || storedThumb || fallback;
  return {
    thumbnail_url: thumbnail,
    background_url: background,
    visual_status: status,
    visual_provider: theme.visual_provider || '',
    visual_generated_at: theme.visual_generated_at || null,
    visual_fallback_url: fallback,
    // Explicit flag for the UI: a curated fallback is never labelled AI.
    is_ai_generated: status === 'generated' && Boolean(storedThumb)
  };
}

// Backwards-compatible entry point used by earlier call sites.
export async function generateThemeVisuals(theme, { db = null, env = process.env, regenerate = false } = {}) {
  return generateThemeVisualAssets(theme, { db, env, regenerate });
}
