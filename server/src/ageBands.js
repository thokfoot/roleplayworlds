// Adult age bands.
//
// Signup still requires a declared date of birth and refuses anyone under 18,
// so every band in this list is an adult band. The keys are stored in
// communities.age_group (a space's target audience) and users.age_band (the
// band a member falls into). Teen and child bands are deliberately absent: the
// platform opens them only after age assurance and moderation for minors ship.

export const AGE_BANDS = [
  { key: 'all_adults', label: '18+', min_age: 18 },
  { key: 'adults_18_24', label: '18-24', min_age: 18 },
  { key: 'adults_25_44', label: '25-44', min_age: 25 },
  { key: 'adults_45_59', label: '45-59', min_age: 45 },
  { key: 'adults_60_plus', label: '60+', min_age: 60 }
];

export const DEFAULT_AGE_BAND = 'all_adults';
export const DEFAULT_MIN_AGE = 18;

// Bands the product has named but not opened yet. They are rejected everywhere
// so a client cannot create an age space the moderation model cannot support.
export const DISABLED_AGE_BANDS = new Set([
  'teens_13_17',
  'teen',
  'teens',
  'children_under_13',
  'child',
  'children'
]);

// `adults` was the only value the platform used before bands existed. It means
// "any adult", which is what all_adults means now.
export function normalizeAgeBand(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key || key === 'adults' || key === 'adult') return DEFAULT_AGE_BAND;
  return key;
}

export function bandMeta(value) {
  const key = normalizeAgeBand(value);
  return AGE_BANDS.find((band) => band.key === key) || null;
}

export function bandLabel(value) {
  return bandMeta(value)?.label || AGE_BANDS[0].label;
}

export function bandMinAge(value) {
  return bandMeta(value)?.min_age ?? DEFAULT_MIN_AGE;
}

export function isDisabledAgeBand(value) {
  return DISABLED_AGE_BANDS.has(String(value ?? '').trim().toLowerCase());
}

// Whole years at the given moment, or null when the date is missing/unusable.
// Dates are treated as UTC midnight so the result does not shift with the
// server timezone.
export function ageFromDob(dob, now = new Date()) {
  const raw = String(dob ?? '').trim();
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const born = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(born.getTime())) return null;
  let age = now.getUTCFullYear() - year;
  const hadBirthday = now.getUTCMonth() > born.getUTCMonth()
    || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() >= born.getUTCDate());
  if (!hadBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

export function bandForAge(age) {
  if (typeof age !== 'number' || Number.isNaN(age)) return '';
  if (age >= 60) return 'adults_60_plus';
  if (age >= 45) return 'adults_45_59';
  if (age >= 25) return 'adults_25_44';
  if (age >= 18) return 'adults_18_24';
  return '';
}

// Older members can always enter a younger-skewing adult space; the boundary
// that matters is the space's minimum age.
export function isAgeEligible(age, minAge) {
  if (typeof age !== 'number' || Number.isNaN(age)) return false;
  return age >= (Number(minAge) || DEFAULT_MIN_AGE);
}
