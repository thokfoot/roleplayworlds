const AI_WORLD_SLUGS = new Set([
  'midnight-train', 'late-night-cab', 'office-overtime', 'wedding-guest',
  'monsoon-cafe', 'haunted-haveli', 'hotel-reception', 'college-reunion',
  'airport-encounter', 'mountain-resort', 'rainy-bus-stop', 'rooftop-party',
  'film-set-backstage', 'bookstore-crush', 'cruise-deck', 'cozy-homestay'
]);

// Only the slugs above ship a curated JPG in /public/worlds. Everything else
// (discussion, newer catalogue themes) must fall back to the shared artwork
// instead of a per-slug .svg that was never drawn and can only 404.
export function getWorldArtUrl(slug) {
  if (!slug || !AI_WORLD_SLUGS.has(slug)) return '/worlds/fallback.svg';
  return `/worlds/${slug}.jpg?v=10`;
}

// The home hero is cropped to a tall card on phones, so the three opening
// worlds ship a sharper, wider-frame scene of their own.
const HERO_SLUGS = new Set(['midnight-train', 'late-night-cab', 'office-overtime']);

export function getHeroArtUrl(slug) {
  if (!slug || !HERO_SLUGS.has(slug)) return getWorldArtUrl(slug);
  return `/worlds/hero/${slug}.jpg?v=4`;
}

// Asks the server for a small WebP copy of a picture, sized for the place it
// is shown (for example 160 for a portrait, 480 for a phone card, 960 for a
// wide banner). The server answers with the nearest stored copy, and falls
// back to the original file when there is none. Other URLs stay as they are.
export function imgUrl(url, width) {
  if (!url || !width) return url;
  if (typeof url !== 'string' || !url.startsWith('/')) return url;
  if (url.startsWith('/api/') || url.startsWith('/media/')) return url;
  if (!/\.(?:jpe?g|png)(?:\?|$)/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
}
