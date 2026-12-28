// Shared discovery filters. Extracted so Live Rooms and Discover Worlds use the
// same rules (and so the rules can be regression-tested without a browser).

export const ALL_LANGUAGES = 'all';

// Story/episode languages. Codes are ISO 639-1 (or a regional variant such as pt-BR).
export const STORY_LANGUAGES = [
  { code: 'en', short: 'EN', label: 'English' },
  { code: 'hi', short: 'HI', label: 'हिन्दी' },
  { code: 'hinglish', short: 'HG', label: 'Hinglish' },
  { code: 'ur', short: 'UR', label: 'اردو' },
  { code: 'es', short: 'ES', label: 'Español' },
  { code: 'pt-BR', short: 'PT', label: 'Português (Brasil)' },
  { code: 'fr', short: 'FR', label: 'Français' },
  { code: 'de', short: 'DE', label: 'Deutsch' },
  { code: 'ar', short: 'AR', label: 'العربية' },
  { code: 'id', short: 'ID', label: 'Bahasa Indonesia' },
  { code: 'ja', short: 'JA', label: '日本語' },
  { code: 'ko', short: 'KO', label: '한국어' },
  { code: 'bn', short: 'BN', label: 'বাংলা' },
  { code: 'ta', short: 'TA', label: 'தமிழ்' }
];

export const DURATION_BANDS = [
  { id: 'any', labelKey: 'rooms.durationAny', test: () => true },
  { id: 'short', labelKey: 'rooms.durShort', test: (mins) => mins <= 30 },
  { id: 'mid', labelKey: 'rooms.durMid', test: (mins) => mins > 30 && mins <= 45 },
  { id: 'long', labelKey: 'rooms.durLong', test: (mins) => mins > 45 }
];

const clean = (value) => String(value ?? '').trim();

export function languageMeta(code) {
  const value = clean(code);
  if (!value) return null;
  return STORY_LANGUAGES.find((lang) => lang.code.toLowerCase() === value.toLowerCase()) || null;
}

export function languageLabel(code) {
  return languageMeta(code)?.label || clean(code).toUpperCase();
}

export function languageShort(code) {
  const meta = languageMeta(code);
  if (meta) return meta.short;
  return clean(code).toUpperCase().slice(0, 2);
}

// A record with no confirmed language never matches a specific language filter,
// so unknown stories/episodes are never silently listed under a language.
export function matchesLanguage(recordLanguage, selected = ALL_LANGUAGES) {
  const filter = clean(selected) || ALL_LANGUAGES;
  if (filter.toLowerCase() === ALL_LANGUAGES) return true;
  const value = clean(recordLanguage);
  if (!value) return false;
  return value.toLowerCase() === filter.toLowerCase();
}

export function inDurationBand(mins, id) {
  return DURATION_BANDS.find((band) => band.id === id)?.test(mins) ?? true;
}

function matchesQuery(query, values) {
  const q = clean(query).toLowerCase();
  if (!q) return true;
  return values.filter(Boolean).join(' ').toLowerCase().includes(q);
}

// Live rooms carry their own language (a host may run the same story in another
// language), so the filter reads room.language_code and never the theme.
export function filterLiveRooms(rooms, { query = '', category = 'All', duration = 'any', language = ALL_LANGUAGES } = {}) {
  return (rooms || []).filter((room) => {
    if (category !== 'All' && room?.theme?.category !== category) return false;
    if (!inDurationBand(Number(room?.duration_minutes) || 0, duration)) return false;
    if (!matchesLanguage(room?.language_code, language)) return false;
    return matchesQuery(query, [
      room?.title,
      room?.code,
      room?.description,
      room?.theme?.title,
      room?.theme?.category,
      room?.master?.display_name,
      room?.master?.username
    ]);
  });
}

export function filterWorlds(themes, { query = '', category = 'All', language = ALL_LANGUAGES } = {}) {
  return (themes || []).filter((theme) => {
    if (category !== 'All' && theme?.category !== category) return false;
    if (!matchesLanguage(theme?.language_code, language)) return false;
    return matchesQuery(query, [
      theme?.title,
      theme?.category,
      theme?.description,
      theme?.ambient_label,
      ...(theme?.roles || []).map((role) => role?.role)
    ]);
  });
}

// Languages that actually occur in the visible records, in canonical order.
export function availableLanguages(records, readLanguage) {
  const seen = new Set();
  for (const record of records || []) {
    const code = clean(readLanguage(record));
    if (code) seen.add(code.toLowerCase());
  }
  const known = STORY_LANGUAGES.filter((lang) => seen.has(lang.code.toLowerCase())).map((lang) => lang.code);
  const unknown = [...seen]
    .filter((code) => !STORY_LANGUAGES.some((lang) => lang.code.toLowerCase() === code))
    .map((code) => code);
  return [...known, ...unknown];
}

export function categoryOptions(records, readCategory) {
  return ['All', ...new Set((records || []).map((record) => clean(readCategory(record))).filter(Boolean))];
}