const AI_WORLD_SLUGS = new Set([
  'midnight-train', 'late-night-cab', 'office-overtime', 'wedding-guest',
  'monsoon-cafe', 'haunted-haveli', 'hotel-reception', 'college-reunion',
  'airport-encounter', 'mountain-resort', 'rainy-bus-stop', 'rooftop-party',
  'film-set-backstage', 'bookstore-crush', 'cruise-deck', 'cozy-homestay'
]);

export function getWorldArtUrl(slug) {
  if (!slug) return '';
  return `/worlds/${slug}.${AI_WORLD_SLUGS.has(slug) ? 'jpg' : 'svg'}?v=7`;
}
