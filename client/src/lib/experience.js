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
// words also decide which live groups belong to a topic.
export const DISCUSSION_TOPICS = [
  { id: 'movies', labelKey: 'discuss.topic.movies' },
  { id: 'cricket', labelKey: 'discuss.topic.cricket' },
  { id: 'career', labelKey: 'discuss.topic.career' },
  { id: 'startups', labelKey: 'discuss.topic.startups' },
  { id: 'relationships', labelKey: 'discuss.topic.relationships' },
  { id: 'college', labelKey: 'discuss.topic.college' },
  { id: 'travel', labelKey: 'discuss.topic.travel' },
  { id: 'music', labelKey: 'discuss.topic.music' },
  { id: 'gaming', labelKey: 'discuss.topic.gaming' },
  { id: 'food', labelKey: 'discuss.topic.food' },
  { id: 'tech', labelKey: 'discuss.topic.tech' },
  { id: 'health', labelKey: 'discuss.topic.health' }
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
