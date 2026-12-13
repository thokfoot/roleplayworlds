// A role with a fixed gender (Runaway Groom, Sarpanch Devi) keeps that gender.
// The words of the role itself decide it, then a clearly gendered first name.
// When a player or an older room puts a gendered name on the opposite role, the
// app corrects it instead of showing a mismatch like a male role played as
// "Pooja".
const FEMALE_HINTS = [
  'devi', 'rani', 'begum', 'mata', 'queen', 'bride', 'nurse', 'lady',
  'mother', 'sister', 'girl', 'woman', 'naina', 'rhea', 'ananya', 'meera',
  'pooja', 'kavita', 'sana', 'neha', 'grace', 'meenakshi', 'ishita',
  'nandini', 'riya', 'isha', 'zoya', 'fatima', 'priya', 'shreya', 'aditi',
  'dulhan', 'princess', 'actress', 'waitress', 'bhabhi', 'mausi', 'aunty',
  'दुल्हन', 'रानी', 'देवी', 'लड़की', 'माँ', 'बहन', 'बेगम'
];

const MALE_HINTS = [
  'pandit', 'masterji', 'inspector', 'driver', 'coach', 'sethi', 'singh',
  'khan', 'rao', 'yadav', 'aarav', 'sumit', 'kabir', 'aditya', 'salim',
  'faisal', 'vikram', 'dev', 'harpreet', 'harpal', 'imran', 'karan',
  'ramesh', 'bhola', 'arjun', 'rohan', 'nikhil', 'kunal', 'manav', 'raj',
  'groom', 'dulha', 'prince', 'actor', 'waiter', 'raja', 'rajkumar',
  'bhaiya', 'chacha', 'uncle',
  'दूल्हा', 'भगोड़ा', 'राजा', 'राजकुमार', 'पंडित', 'चालक', 'लड़का', 'साहब'
];

const FEMALE_NAMES = [
  'pooja', 'puja', 'kavita', 'naina', 'riya', 'ananya', 'meera', 'nandini',
  'ishita', 'devika', 'tanya', 'sana', 'neha', 'priya', 'shreya', 'aditi',
  'zoya', 'fatima', 'isha', 'grace', 'meenakshi', 'aisha', 'ritu', 'simran'
];

const MALE_NAMES = [
  'aarav', 'sumit', 'kabir', 'aditya', 'salim', 'faisal', 'vikram', 'dev',
  'harpreet', 'harpal', 'imran', 'karan', 'ramesh', 'bhola', 'arjun', 'rohan',
  'nikhil', 'kunal', 'manav', 'raj', 'rahul', 'amit', 'sahil', 'varun'
];

export function nameGender(name) {
  const first = String(name || '').trim().toLowerCase().split(/\s+/)[0];
  if (!first) return '';
  if (FEMALE_NAMES.includes(first)) return 'female';
  if (MALE_NAMES.includes(first)) return 'male';
  return '';
}

/** Gender a role's own words fix, or '' when the role is neutral. */
export function roleGenderFromText(text) {
  const value = String(text || '').toLowerCase();
  if (!value) return '';
  // "Bride/Groom" names both, so the role stays neutral and switchable.
  if (value.includes('bride') && value.includes('groom')) return '';
  if (FEMALE_HINTS.some((hint) => value.includes(hint))) return 'female';
  if (MALE_HINTS.some((hint) => value.includes(hint))) return 'male';
  return '';
}

/** Returns the corrected name, or the same name when it fits the role. */
export function correctNameForRole(name, roleGender, fallback = '') {
  const want = String(roleGender || '').toLowerCase();
  if (want !== 'male' && want !== 'female') return name;
  const found = nameGender(name);
  if (!found || found === want) return name;
  return fallback || '';
}
