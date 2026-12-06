// Two primary genres. Discussion is free-form and Master-led; Roleplay draws from
// the curated theme catalogue. Subgenres are discovery tags shown inside
// Roleplay only — they are never a primary creation choice.
export const PRIMARY_GENRES = [
  { slug: 'discussion', label: 'Discussion' },
  { slug: 'roleplay', label: 'Roleplay' }
];

export const SUBGENRES = [
  { slug: 'romance', label: 'Romance' },
  { slug: 'mystery', label: 'Mystery' },
  { slug: 'thriller', label: 'Thriller' },
  { slug: 'drama', label: 'Drama' },
  { slug: 'horror', label: 'Horror' },
  { slug: 'fantasy', label: 'Fantasy' },
  { slug: 'sci-fi', label: 'Science Fiction' },
  { slug: 'historical', label: 'Historical' },
  { slug: 'supernatural', label: 'Supernatural' },
  { slug: 'adventure', label: 'Adventure' },
  { slug: 'crime', label: 'Crime' },
  { slug: 'comedy', label: 'Comedy' },
  { slug: 'sports', label: 'Sports' },
  { slug: 'travel', label: 'Travel' }
];

const SUBGENRE_LABELS = new Map(SUBGENRES.map((item) => [item.slug, item.label]));

export function subgenreLabel(slug) {
  if (!slug) return 'Roleplay';
  return SUBGENRE_LABELS.get(slug) || 'Roleplay';
}

export function primaryGenreLabel(slug) {
  if (slug === 'discussion') return 'Discussion';
  return 'Roleplay';
}

// Backwards-compatible name used by existing cards.
export function genreLabel(slug) {
  return subgenreLabel(slug);
}
