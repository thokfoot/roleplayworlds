// Platform taxonomy: community categories, interest keys, activity templates,
// feature flags and the supported language list.
//
// Everything here is platform metadata (seeded once, editable from the Admin
// panel). None of it is user-generated demo content: no fake users, rooms or
// member counts are ever created from this file.

export const SUPPORTED_LANGUAGES = [
  'en', 'hi', 'es', 'pt-BR', 'fr', 'de', 'ar', 'id', 'ja', 'ko', 'bn', 'ta'
];

// Genres are catalogue metadata, not rooms. A genre can hold any number of
// themes, and themes can be added without a schema change.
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

export const GENRE_SLUGS = GENRES.map((genre) => genre.slug);

export function isKnownGenre(slug) {
  return GENRE_SLUGS.includes(String(slug || '').trim());
}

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
  'books', 'poetry', 'music', 'movies', 'series', 'gaming', 'technology',
  'science', 'history', 'travel', 'food', 'sports', 'art', 'photography',
  'languages', 'culture', 'education', 'career', 'fitness', 'gardening',
  'cooking', 'storytelling', 'quizzes', 'roleplay'
];

// Activity templates are written from scratch (no copyrighted lyrics or
// third-party question banks). `rounds` are shown one at a time.
// `answer` is the zero-based option index and is never sent to clients.
export const ACTIVITY_TEMPLATES = [
  {
    slug: 'general-trivia',
    kind: 'quiz',
    title: 'General Trivia',
    description: 'Five quick questions. Fastest correct answers climb the leaderboard.',
    rounds: [
      { prompt: 'Which city is known as the "City of Lakes"?', options: ['Udaipur', 'Jaipur', 'Jodhpur', 'Bhopal'], answer: 0 },
      { prompt: 'How many players are on a football team on the field?', options: ['9', '10', '11', '12'], answer: 2 },
      { prompt: 'What does "CPU" stand for?', options: ['Central Process Unit', 'Central Processing Unit', 'Computer Personal Unit', 'Control Processing Unit'], answer: 1 },
      { prompt: 'Which planet is closest to the Sun?', options: ['Venus', 'Earth', 'Mercury', 'Mars'], answer: 2 },
      { prompt: 'What is the capital of Japan?', options: ['Osaka', 'Tokyo', 'Kyoto', 'Nagoya'], answer: 1 }
    ]
  },
  {
    slug: 'word-scramble',
    kind: 'word_game',
    title: 'Word Scramble',
    description: 'Unscramble the letters together. First correct guess takes the round.',
    rounds: [
      { prompt: 'Unscramble: LTRAVE', options: ['Travel', 'Traval', 'Traveel', 'Travle'], answer: 0 },
      { prompt: 'Unscramble: ASININGTRO', options: ['Staring', 'Storytelling', 'Traning', 'Sinatro'], answer: 1 },
      { prompt: 'Unscramble: MSUIC', options: ['Mucis', 'Music', 'Musik', 'Sumic'], answer: 1 },
      { prompt: 'Unscramble: NOITACUDE', options: ['Education', 'Eductaion', 'Eduaction', 'Educatoin'], answer: 0 },
      { prompt: 'Unscramble: DORGAN', options: ['Dargno', 'Garden', 'Graden', 'Gardenr'], answer: 1 }
    ]
  },
  {
    slug: 'guess-the-song',
    kind: 'guess_song',
    title: 'Guess the Song',
    description: 'The host reads a clue about a song. Members guess in the session chat.',
    rounds: [
      { prompt: 'Clue: A monsoon melody about waiting for someone at a railway station.' },
      { prompt: 'Clue: An upbeat track that plays at every wedding dance floor.' },
      { prompt: 'Clue: A soft acoustic song about an old letter found in a drawer.' },
      { prompt: 'Clue: A road-trip anthem about a late-night highway drive.' }
    ]
  },
  {
    slug: 'quick-quiz-capitals',
    kind: 'quiz',
    title: 'World Capitals Quiz',
    description: 'Five capital-city questions. Best for a quick group warm-up.',
    rounds: [
      { prompt: 'Capital of France?', options: ['Lyon', 'Paris', 'Marseille', 'Nice'], answer: 1 },
      { prompt: 'Capital of Australia?', options: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], answer: 2 },
      { prompt: 'Capital of Brazil?', options: ['Rio de Janeiro', 'São Paulo', 'Brasília', 'Salvador'], answer: 2 },
      { prompt: 'Capital of Canada?', options: ['Toronto', 'Vancouver', 'Ottawa', 'Montreal'], answer: 2 },
      { prompt: 'Capital of South Africa?', options: ['Cape Town', 'Johannesburg', 'Pretoria', 'Durban'], answer: 2 }
    ]
  },
  {
    slug: 'story-build',
    kind: 'prompt',
    title: 'Story Build',
    description: 'The host shares a prompt; everyone adds one line to build a group story.',
    rounds: [
      { prompt: 'A stranger sits next to you on a train and says, "I know what you did last winter."' },
      { prompt: 'The lights go out in a café and one person starts humming an old song.' },
      { prompt: 'You find a sealed envelope in a library book with your name on it.' },
      { prompt: 'A group chat gets a message from a number nobody recognises.' }
    ]
  }
];

export const FEATURE_FLAGS = [
  { key: 'communities', enabled: 1, note: 'Community discovery, creation, membership and group sessions.' },
  { key: 'activities', enabled: 1, note: 'In-session activities (quiz, word game, guess the song, story build).' },
  { key: 'scheduled_sessions', enabled: 1, note: 'Scheduling upcoming community sessions.' },
  { key: 'monetization', enabled: 0, note: 'Payments stay disabled until written payment-provider approval.' },
  { key: 'media_uploads', enabled: 0, note: 'Uploads stay disabled until a real media scanner is configured.' },
  { key: 'direct_messages', enabled: 0, note: 'Needs a separate safety and abuse-prevention design review.' },
  { key: 'explicit_adult_roleplay', enabled: 0, note: 'Needs legal and payment-provider approval.' }
];

export function isSupportedLanguage(code) {
  const value = String(code ?? '').trim();
  if (!value) return true;
  return SUPPORTED_LANGUAGES.includes(value);
}
