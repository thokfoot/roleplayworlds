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
  return `/worlds/${slug}.jpg?v=8`;
}
