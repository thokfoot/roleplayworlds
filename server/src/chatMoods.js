// The mood of a live chat. Any seated player or the Master can change it at
// any time, and the AI cast follows it in every line.
export const CHAT_MOODS = [
  'normal',
  'horror',
  'romantic',
  'nasty',
  'serious',
  'quarrel',
  'religious',
  'poetic'
];

export const DEFAULT_CHAT_MOOD = 'normal';

/** A stored or posted mood key, or '' when the value is not one of ours. */
export function normalizeChatMood(value) {
  const key = String(value || '').trim().toLowerCase();
  return CHAT_MOODS.includes(key) ? key : '';
}

// One line per mood, written for the model. "Nasty" stays spicy but never
// explicit: the platform rules still win over any mood.
const MOOD_RULES = {
  normal: 'Chat mood is NORMAL: warm, everyday conversation. Keep the plot moving without a special flavour. Light emojis like 🙂✨ are fine.',
  horror: 'Chat mood is HORROR: build dread through small details — a sound, a cold draught, a face that is wrong. Keep the fear quiet, never gory. A rare emoji like 😨🕯️ fits the chill.',
  romantic: 'Chat mood is ROMANTIC: play longing, closeness and small tender gestures. Keep it tasteful and never explicit. Soft emojis like 🥰💕🌹 fit the line.',
  nasty: 'Chat mood is NASTY: bold teasing, double meaning and heat. Stay suggestive and playful. Never write explicit sex, nudity or body detail — the platform rules always win. Playful emojis like 😏🔥💋 fit the tease.',
  serious: 'Chat mood is SERIOUS: earnest, low on jokes, real stakes and direct words. Treat every choice as important. Keep emojis rare and plain, like 🙏 or 😔.',
  quarrel: 'Chat mood is QUARREL: sharp arguments, cutting lines and open tension between the cast. Let people disagree, but never turn it into hate or abuse. Sharp emojis like 😤🔥😒 fit the anger.',
  religious: 'Chat mood is RELIGIOUS: prayerful, devotional and respectful. Use calm, reverent language and never mock any faith. Gentle emojis like 🙏🪔 are fine.',
  poetic: 'Chat mood is POETIC: lyrical images, metaphor and rhythm in short lines. Stay clear and never purple. Light emojis like 🌙✨🌸 fit the image.'
};

/** The tone instruction for one mood. Unknown values fall back to normal. */
export function chatMoodRule(mood) {
  return MOOD_RULES[normalizeChatMood(mood) || DEFAULT_CHAT_MOOD];
}
