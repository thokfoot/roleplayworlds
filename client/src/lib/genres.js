// Genres are catalogue metadata. Adding one here (and to the server taxonomy)
// is enough to create new theme/room groupings; no schema change is required.
export const GENRES = [
  { slug: 'fantasy', label: 'Fantasy' },
  { slug: 'romance', label: 'Romance' },
  { slug: 'mystery', label: 'Mystery' },
  { slug: 'thriller', label: 'Thriller' },
  { slug: 'horror', label: 'Horror' },
  { slug: 'adventure', label: 'Adventure' },
  { slug: 'sci-fi', label: 'Science Fiction' },
  { slug: 'comedy', label: 'Comedy' },
  { slug: 'historical', label: 'Historical' },
  { slug: 'supernatural', label: 'Supernatural' },
  { slug: 'anime', label: 'Anime-inspired' },
  { slug: 'gaming', label: 'Gaming' },
  { slug: 'casual', label: 'Casual Conversations' },
  { slug: 'friendship', label: 'Friendship' },
  { slug: 'travel', label: 'Travel' },
  { slug: 'education', label: 'Education' },
  { slug: 'hobbies', label: 'Hobbies' },
  { slug: 'drama', label: 'Drama' },
  { slug: 'general', label: 'General Discussion' }
];

const BY_SLUG = new Map(GENRES.map((genre) => [genre.slug, genre.label]));

export function genreLabel(slug) {
  return BY_SLUG.get(slug) || 'General Discussion';
}
