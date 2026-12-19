// The API answers in English, so the interface translates its messages at the
// edge instead of duplicating copy on the server. Exact matches come from the
// generated table for the chosen language; messages that embed a value (room
// codes, prices, statuses) are matched by pattern. Anything unknown falls back
// to the original English text.
import { translate } from './index.js';

const PATTERNS = [
  [/^(.+) stepped into the story as (.+)\.$/, '{1} stepped into the story as {2}.'],
  [/^Story set: (.+)$/, 'Story set: {1}'],
  [/^Chat mode: normal story chat\.$/, 'Chat mode: normal story chat.'],
  [/^Chat mode: intimate.*$/, 'Chat mode: intimate. The cast stays romantic and decent, never explicit.'],
  [/^Account is (.+)\. Contact support for appeal\.$/, 'Account is {1}. Contact support for appeal.'],
  [/^Account is (.+)\.$/, 'Account is {1}.'],
  [/^Account is currently (.+)\. Contact support for appeal\.$/, 'Account is currently {1}. Contact support for appeal.'],
  [/^All (.+) cast seats for this room are filled\.$/, 'All {1} cast seats for this room are filled.'],
  [/^Cast seat requires ₹(.+) ticket payment first\.$/, 'Cast seat requires ₹{1} ticket payment first.'],
  [/^Forbidden: this Admin Pass does not include the "(.+)" permission\.$/, 'Forbidden: this Admin Pass does not include the "{1}" permission.'],
  [/^Notification preference (.+) must be true or false\.$/, 'Notification preference {1} must be true or false.'],
  [/^Please wait (.+) seconds before requesting another code\.$/, 'Please wait {1} seconds before requesting another code.'],
  [/^Profile image request has already been (.+)\.$/, 'Profile image request has already been {1}.'],
  [/^Report already submitted \((.+)\)\. Duplicate submissions are prevented\.$/, 'Report already submitted ({1}). Duplicate submissions are prevented.'],
  [/^Report already submitted \((.+)\)\.$/, 'Report already submitted ({1}).'],
  [/^Target account is (.+)\. Reactivate before issuing bypass login\.$/, 'Target account is {1}. Reactivate before issuing bypass login.'],
  [/^This community is for the (.+) age group\.$/, 'This community is for the {1} age group.'],
  [/^This is a (.+) role\. Your profile gender is (.+), so you cannot take it\.$/, 'This is a {1} role. Your profile gender is {2}, so you cannot take it.'],
  [/^Unknown interest: (.+)$/, 'Unknown interest: {1}'],
  [/^Unknown notification preference: (.+)$/, 'Unknown notification preference: {1}'],
  [/^You already have a live room \((.+): (.+)\)\. End it before starting a new one\.$/, 'You already have a live room ({1}: {2}). End it before starting a new one.'],
  [/^You can only create a community for your own age group \((.+)\) or a younger one\.$/, 'You can only create a community for your own age group ({1}) or a younger one.']
];

const MOOD_NOTE = /^Mood: ([a-z]+)$/;

// One table per language: { exact: { english: translated }, patterns: [templates] }.
const TABLES = {};
const PENDING = {};
const LOADERS = {
  hi: () => import('./serverMessages.hi.json'),
  hinglish: () => import('./serverMessages.hinglish.json'),
  es: () => import('./serverMessages.es.json'),
  'pt-BR': () => import('./serverMessages.pt-BR.json'),
  fr: () => import('./serverMessages.fr.json'),
  de: () => import('./serverMessages.de.json'),
  ar: () => import('./serverMessages.ar.json'),
  id: () => import('./serverMessages.id.json'),
  ja: () => import('./serverMessages.ja.json'),
  ko: () => import('./serverMessages.ko.json'),
  bn: () => import('./serverMessages.bn.json'),
  ta: () => import('./serverMessages.ta.json'),
  ur: () => import('./serverMessages.ur.json')
};

export function isServerMessagesLoaded(language) {
  return language === 'en' || Boolean(TABLES[language]);
}

// The table is a separate file, so it downloads with the language and not before.
export function loadServerMessages(language) {
  if (!language || language === 'en' || TABLES[language]) return Promise.resolve(TABLES[language] || null);
  const loader = LOADERS[language];
  if (!loader) return Promise.resolve(null);
  if (!PENDING[language]) {
    PENDING[language] = loader()
      .then((mod) => {
        TABLES[language] = mod.default || mod;
        return TABLES[language];
      })
      .catch(() => {
        delete PENDING[language];
        return null;
      });
  }
  return PENDING[language];
}

export function localizeServerMessage(message, language = 'en') {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || language === 'en') return message;
  const table = TABLES[language];
  if (!table) return message;

  const mood = text.match(MOOD_NOTE);
  if (mood) {
    const label = translate(language, 'room.moodLabel').text || 'Mood';
    const name = translate(language, `room.mood.${mood[1]}`).text || mood[1];
    return `${label}: ${name}`;
  }

  const exact = table.exact || {};
  if (exact[text]) return exact[text];

  for (let i = 0; i < PATTERNS.length; i += 1) {
    const [re, fallbackTemplate] = PATTERNS[i];
    const match = text.match(re);
    if (!match) continue;
    let out = table.patterns?.[i] || fallbackTemplate;
    match.slice(1).forEach((value, index) => { out = out.replaceAll(`{${index + 1}}`, value); });
    return out;
  }
  return message;
}
