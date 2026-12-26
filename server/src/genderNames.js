// A role with a fixed gender (Runaway Groom, Sarpanch Devi) keeps that gender.
// The words of the role itself decide it, then a clearly gendered first name.
// When a player or an older room puts a gendered name on the opposite role, the
// app corrects it instead of showing a mismatch like a male role played as
// "Pooja".
const FEMALE_TITLES = [
  'devi', 'rani', 'begum', 'mata', 'queen', 'bride', 'nurse', 'lady',
  'mother', 'sister', 'girl', 'woman', 'princess', 'actress', 'waitress',
  'bhabhi', 'mausi', 'aunty', 'dulhan', 'midwife', 'heiress', 'rajkumari',
  'दुल्हन', 'रानी', 'देवी', 'लड़की', 'माँ', 'बहन', 'बेगम', 'राजकुमारी'
];

const MALE_TITLES = [
  'pandit', 'masterji', 'inspector', 'driver', 'coach', 'groom', 'dulha',
  'prince', 'king', 'actor', 'waiter', 'raja', 'rajkumar', 'bhaiya', 'chacha',
  'uncle', 'watchman', 'priest',
  'दूल्हा', 'भगोड़ा', 'राजा', 'राजकुमार', 'पंडित', 'चालक', 'लड़का', 'साहब'
];

// First names of the curated cast and common names. Matched exactly (after
// ignoring a title like "Dr." or "Mr."), so "Devika" is never read as "Dev".
const FEMALE_NAMES = [
  'naina', 'devika', 'rhea', 'meenakshi', 'aditi', 'ananya', 'grace', 'ritu',
  'simran', 'tanya', 'priya', 'rekha', 'rukmini', 'anjali', 'farah', 'tara',
  'bela', 'nandini', 'shreya', 'sunita', 'esther', 'meghna', 'zoya', 'ayesha',
  'kiara', 'anupama', 'sana', 'ira', 'sera', 'ila', 'meera', 'gulbadan',
  'bano', 'champa', 'kavya', 'elise', 'mira', 'megha', 'pinky', 'leela', 'gopi',
  'rajkumari', 'devi', 'rani', 'mirelle',
  'pooja', 'puja', 'kavita', 'neha', 'fatima', 'isha', 'isha', 'zoya', 'riya',
  'shreya', 'aditi', 'mother', 'sister', 'girl', 'woman', 'aunty', 'bhabhi',
  'mausi', 'maid', 'nurse', 'bride', 'actress', 'waitress', 'receptionist',
  'botanist', 'organiser', 'planner', 'supervisor', 'owner', 'counsellor'
];

const MALE_NAMES = [
  'aarav', 'ramesh', 'bhola', 'kabir', 'salim', 'aditya', 'faisal', 'vikram',
  'dev', 'harpal', 'raghav', 'nikhil', 'aryan', 'ishaan', 'arjun', 'sameer',
  'mohan', 'vivaan', 'yusuf', 'karan', 'arnav', 'rohan', 'neel', 'bipin',
  'prakash', 'rudra', 'bunny', 'manoj', 'chotu', 'dhruv', 'joel', 'ranjit',
  'aldric', 'orin', 'rodrik', 'tomas', 'jae-min', 'voss', 'ashwin', 'edward',
  'raghunath', 'imran', 'bikram', 'batra', 'karma', 'anil', 'bunty', 'bittu',
  'kaka', 'shukla', 'jassi', 'bunny', 'sumit', 'harpreet', 'kunal', 'manav',
  'raj', 'rahul', 'amit', 'sahil', 'varun', 'sethi', 'singh', 'khan', 'rao',
  'yadav', 'pandit', 'fernandes', 'mistry', 'sharma', 'verma', 'gupta', 'das',
  'sengupta', 'keshav', 'nair', 'masterji', 'shastri', 'joshi', 'tiwari',
  'caretaker', 'bartender', 'driver', 'engineer', 'technician', 'medic',
  'pilot', 'guide', 'porter', 'guard'
];

const NAME_TITLE_PREFIXES = new Set(['dr', 'mr', 'mrs', 'ms', 'miss', 'adv', 'prof', 'sister', 'captain']);

/** Gender a name fixes, or '' when the name is not in the list. */
export function nameGender(name) {
  const parts = String(name || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0].replace(/\./g, '');
  if (NAME_TITLE_PREFIXES.has(first)) {
    // "Mrs." and "Miss" are titles that already fix the gender.
    if (first === 'mrs' || first === 'miss') return 'female';
    if (first === 'mr') return 'male';
    if (parts.length === 1) return '';
    const rest = parts.slice(1).map((part) => part.replace(/[^a-z0-9'-]/g, ''));
    for (const token of rest) {
      if (FEMALE_NAMES.includes(token)) return 'female';
      if (MALE_NAMES.includes(token)) return 'male';
    }
    return '';
  }
  // A title word before the name ("Magister Orin", "Sarpanch Devi") is
  // skipped, and the first known name token decides.
  for (const part of parts) {
    const token = part.replace(/[^a-z0-9'-]/g, '');
    if (!token) continue;
    if (FEMALE_NAMES.includes(token)) return 'female';
    if (MALE_NAMES.includes(token)) return 'male';
  }
  return '';
}

/** Gender a role's own words fix, or '' when the role is neutral. */
export function roleGenderFromText(text) {
  const value = String(text || '').toLowerCase();
  if (!value) return '';
  // "Bride/Groom" names both, so the role stays neutral and switchable.
  if (value.includes('bride') && value.includes('groom')) return '';
  if (FEMALE_TITLES.some((hint) => value.includes(hint))) return 'female';
  if (MALE_TITLES.some((hint) => value.includes(hint))) return 'male';
  // A name like "Naina Qureshi" fixes the gender even when the role word is
  // neutral ("Mystery Stranger").
  return nameGender(text);
}

/**
 * The gender a seat role is played as. An explicit male/female stays, unless
 * the role's own words clearly say the opposite. A neutral role takes the
 * name's gender, then the usual alternating default. Only a wildcard guest
 * stays open to both genders.
 */
export function assignedRoleGender(role = {}, index = 0) {
  const explicitRaw = String(role.gender ?? role.role_gender ?? '').trim().toLowerCase();
  const title = String(role.title ?? role.role_title ?? role.role ?? '').trim();
  const name = String(role.name ?? role.role_name ?? '').trim();
  if (/wildcard|mystery guest/i.test(`${title} ${name}`)) return 'any';
  // The character's own name is the clearest signal, then the role words.
  const hinted = nameGender(name) || roleGenderFromText(title);
  const explicit = ['male', 'female'].includes(explicitRaw) ? explicitRaw : '';
  if (explicit && hinted && hinted !== explicit) return hinted;
  if (explicit) return explicit;
  if (hinted) return hinted;
  return Number(index) % 2 === 0 ? 'female' : 'male';
}

/** Returns the corrected name, or the same name when it fits the role. */
export function correctNameForRole(name, roleGender, fallback = '') {
  const want = String(roleGender || '').toLowerCase();
  if (want !== 'male' && want !== 'female') return name;
  const found = nameGender(name);
  if (!found || found === want) return name;
  return fallback || '';
}
