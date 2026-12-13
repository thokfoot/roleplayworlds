// The site has two ways in: a story room (role play) and a talk room (group
// discussion). The choice is kept on this device, so a reload or a later visit
// opens the same way in. A guest can switch at any time from the top bar.
export const EXPERIENCE_KEY = 'rw_experience';

export const EXPERIENCES = ['roleplay', 'discussion'];

export function getExperience() {
  try {
    const saved = window.localStorage.getItem(EXPERIENCE_KEY);
    return EXPERIENCES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveExperience(experience) {
  try {
    if (EXPERIENCES.includes(experience)) window.localStorage.setItem(EXPERIENCE_KEY, experience);
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}

export function isDiscussion(experience) {
  return experience === 'discussion';
}

// Popular topics for the discussion side. The label is translated; the same
// words also decide which live groups belong to a topic. Each topic carries its
// own artwork, like a story world, so the tile reads at a glance.
export const DISCUSSION_TOPICS = [
  { id: 'movies', labelKey: 'discuss.topic.movies', image: '/topics/movies.jpg' },
  { id: 'cricket', labelKey: 'discuss.topic.cricket', image: '/topics/cricket.jpg' },
  { id: 'career', labelKey: 'discuss.topic.career', image: '/topics/career.jpg' },
  { id: 'startups', labelKey: 'discuss.topic.startups', image: '/topics/startups.jpg' },
  { id: 'money', labelKey: 'discuss.topic.money', image: '/topics/startups.jpg' },
  { id: 'relationships', labelKey: 'discuss.topic.relationships', image: '/topics/relationships.jpg' },
  { id: 'college', labelKey: 'discuss.topic.college', image: '/topics/college.jpg' },
  { id: 'travel', labelKey: 'discuss.topic.travel', image: '/topics/travel.jpg' },
  { id: 'music', labelKey: 'discuss.topic.music', image: '/topics/music.jpg' },
  { id: 'gaming', labelKey: 'discuss.topic.gaming', image: '/topics/gaming.jpg' },
  { id: 'food', labelKey: 'discuss.topic.food', image: '/topics/food.jpg' },
  { id: 'tech', labelKey: 'discuss.topic.tech', image: '/topics/tech.jpg' },
  { id: 'daily', labelKey: 'discuss.topic.daily', image: '/topics/health.jpg' },
  { id: 'health', labelKey: 'discuss.topic.health', image: '/topics/health.jpg' }
];

// A topic matches a room when one of its longer words appears in the room's
// topic, title or description. Short words ("&", "life") are skipped so a
// match stays meaningful.
export function roomMatchesTopic(room, label) {
  const words = String(label || '')
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097F]+/)
    .filter((word) => word.length > 3);
  if (!words.length) return false;
  const haystack = `${room?.topic || ''} ${room?.title || ''} ${room?.description || ''}`.toLowerCase();
  return words.some((word) => haystack.includes(word));
}
