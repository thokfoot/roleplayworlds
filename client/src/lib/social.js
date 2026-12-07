// Shared community/activity helpers. Kept framework-free so the rules can be
// regression-tested without a browser, the same way discoveryFilters.js is.

export const ALL_CATEGORIES = 'all';
export const ALL_LANGUAGES = 'all';
export const ALL_VISIBILITIES = 'all';

export const COMMUNITY_CATEGORIES = [
  { slug: 'books', label: 'Books & Literature' },
  { slug: 'music', label: 'Music' },
  { slug: 'movies', label: 'Movies & Entertainment' },
  { slug: 'technology', label: 'Technology' },
  { slug: 'science', label: 'Science' },
  { slug: 'history', label: 'History' },
  { slug: 'travel', label: 'Travel' },
  { slug: 'food', label: 'Food & Cooking' },
  { slug: 'sports', label: 'Sports' },
  { slug: 'art', label: 'Art & Photography' },
  { slug: 'languages', label: 'Languages & Culture' },
  { slug: 'education', label: 'Education' },
  { slug: 'lifestyle', label: 'Lifestyle & Hobbies' },
  { slug: 'gardening', label: 'Gardening' },
  { slug: 'wellness', label: 'Health & Wellness' },
  { slug: 'gaming', label: 'Games & Play' },
  { slug: 'friendship', label: 'Friendship & Companionship' }
];

export const INTERESTS = [
  { key: 'books', label: 'Books' },
  { key: 'poetry', label: 'Poetry' },
  { key: 'music', label: 'Music' },
  { key: 'movies', label: 'Movies' },
  { key: 'series', label: 'Series' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'technology', label: 'Technology' },
  { key: 'science', label: 'Science' },
  { key: 'history', label: 'History' },
  { key: 'travel', label: 'Travel' },
  { key: 'food', label: 'Food' },
  { key: 'sports', label: 'Sports' },
  { key: 'art', label: 'Art' },
  { key: 'photography', label: 'Photography' },
  { key: 'languages', label: 'Languages' },
  { key: 'culture', label: 'Culture' },
  { key: 'education', label: 'Education' },
  { key: 'career', label: 'Career' },
  { key: 'fitness', label: 'Fitness' },
  { key: 'gardening', label: 'Gardening' },
  { key: 'cooking', label: 'Cooking' },
  { key: 'storytelling', label: 'Storytelling' },
  { key: 'quizzes', label: 'Quizzes' },
  { key: 'roleplay', label: 'Roleplay' }
];

export const SESSION_FORMATS = ['discussion', 'qa', 'hangout', 'activity'];

// Mirrors server/src/ageBands.js. Every option is an adult band; teen spaces
// stay closed until age assurance ships.
export const AGE_BAND_OPTIONS = [
  { key: 'all_adults', labelKey: 'communities.ageAll' },
  { key: 'adults_18_24', labelKey: 'communities.age18_24' },
  { key: 'adults_25_44', labelKey: 'communities.age25_44' },
  { key: 'adults_45_59', labelKey: 'communities.age45_59' },
  { key: 'adults_60_plus', labelKey: 'communities.age60_plus' }
];

export function ageBandLabel(key, t) {
  const option = AGE_BAND_OPTIONS.find((band) => band.key === (key || 'all_adults'));
  if (!option) return String(key || '');
  return typeof t === 'function' ? t(option.labelKey) : option.key;
}

export const TEXT_SCALES = ['normal', 'large', 'xlarge'];

export const ACTIVITY_KINDS = ['quiz', 'trivia', 'word_game', 'guess_song', 'prompt'];

export function categoryLabel(slug) {
  return COMMUNITY_CATEGORIES.find((category) => category.slug === slug)?.label || String(slug || '');
}

export function interestLabel(key) {
  return INTERESTS.find((interest) => interest.key === key)?.label || String(key || '');
}

// Mirrors the server filters so the UI never shows a group that the API would
// hide. Kept strict about missing fields: an unset language never matches a
// specific language filter.
export function filterCommunities(list, {
  query = '',
  category = ALL_CATEGORIES,
  language = ALL_LANGUAGES,
  visibility = ALL_VISIBILITIES,
  liveOnly = false
} = {}) {
  const q = String(query ?? '').trim().toLowerCase();
  return (list || []).filter((community) => {
    if (category !== ALL_CATEGORIES && community?.category_slug !== category) return false;
    if (language !== ALL_LANGUAGES && (community?.language_code || '') !== language) return false;
    if (visibility !== ALL_VISIBILITIES && community?.visibility !== visibility) return false;
    if (liveOnly && !(Number(community?.live_session_count) > 0)) return false;
    if (!q) return true;
    return [
      community?.name,
      community?.description,
      community?.host?.display_name,
      categoryLabel(community?.category_slug)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}

export function membershipLabel(community) {
  if (!community) return '';
  if (community.membership_status === 'active') {
    return community.membership_role === 'host'
      ? 'Host'
      : community.membership_role === 'moderator'
        ? 'Moderator'
        : 'Member';
  }
  if (community.membership_status === 'pending') return 'Request pending';
  if (community.membership_status === 'invited') return 'Invited';
  return '';
}
