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
  { slug: 'crime', label: 'Crime' },
  { slug: 'sports', label: 'Sports' },
  { slug: 'general', label: 'General Discussion' }
];

import { genreText } from '../i18n/catalogUi.js';

const BY_SLUG = new Map(GENRES.map((genre) => [genre.slug, genre.label]));

// Genre names follow the interface language; unknown slugs and languages fall
// back to the English catalogue label.
export function genreLabel(slug, lang = 'en') {
  const key = String(slug || 'general');
  return genreText(key, lang) || BY_SLUG.get(key) || 'General Discussion';
}
