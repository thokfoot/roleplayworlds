// Role gender is fixed for every role: the role's own words and the
// character's name decide it, with the alternating default as the last guess.
// A player can only take a role that matches their profile gender.
const FEMALE_TITLES = [
  'devi', 'rani', 'begum', 'mata', 'queen', 'bride', 'nurse', 'lady',
  'mother', 'sister', 'girl', 'woman', 'princess', 'actress', 'waitress',
  'bhabhi', 'mausi', 'aunty', 'dulhan', 'midwife', 'heiress', 'rajkumari'
];

const MALE_TITLES = [
  'pandit', 'masterji', 'inspector', 'driver', 'coach', 'groom', 'dulha',
  'prince', 'king', 'actor', 'waiter', 'raja', 'rajkumar', 'bhaiya', 'chacha',
  'uncle', 'watchman', 'priest'
];

const FEMALE_NAMES = [
  'naina', 'devika', 'rhea', 'meenakshi', 'aditi', 'ananya', 'grace', 'ritu',
  'simran', 'tanya', 'priya', 'rekha', 'rukmini', 'anjali', 'farah', 'tara',
  'bela', 'nandini', 'shreya', 'sunita', 'esther', 'meghna', 'zoya', 'ayesha',
  'kiara', 'anupama', 'sana', 'ira', 'sera', 'ila', 'meera', 'gulbadan',
  'bano', 'champa', 'kavya', 'elise', 'mira', 'megha', 'pinky', 'leela', 'gopi',
  'rajkumari', 'devi', 'rani', 'mirelle',
  'pooja', 'puja', 'kavita', 'neha', 'fatima', 'isha', 'riya', 'maid',
  'receptionist', 'botanist', 'organiser', 'planner', 'supervisor', 'counsellor'
];

const MALE_NAMES = [
  'aarav', 'ramesh', 'bhola', 'kabir', 'salim', 'aditya', 'faisal', 'vikram',
  'dev', 'harpal', 'raghav', 'nikhil', 'aryan', 'ishaan', 'arjun', 'sameer',
  'mohan', 'vivaan', 'yusuf', 'karan', 'arnav', 'rohan', 'neel', 'bipin',
  'prakash', 'rudra', 'bunny', 'manoj', 'chotu', 'dhruv', 'joel', 'ranjit',
  'aldric', 'orin', 'rodrik', 'tomas', 'jae-min', 'voss', 'ashwin', 'edward',
  'raghunath', 'imran', 'bikram', 'batra', 'karma', 'anil', 'bunty', 'bittu',
  'kaka', 'shukla', 'jassi', 'sumit', 'harpreet', 'kunal', 'manav', 'raj',
  'rahul', 'amit', 'sahil', 'varun', 'sethi', 'singh', 'khan', 'rao', 'yadav',
  'fernandes', 'mistry', 'sharma', 'verma', 'gupta', 'das', 'sengupta',
  'keshav', 'nair', 'masterji', 'shastri', 'joshi', 'tiwari', 'caretaker', 'bartender', 'engineer', 'technician',
  'medic', 'pilot', 'guide', 'porter', 'guard'
];

const NAME_TITLE_PREFIXES = new Set(['dr', 'mr', 'mrs', 'ms', 'miss', 'adv', 'prof', 'sister', 'captain']);

function nameGender(name) {
  const parts = String(name || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0].replace(/\./g, '');
  if (NAME_TITLE_PREFIXES.has(first)) {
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
  for (const part of parts) {
    const token = part.replace(/[^a-z0-9'-]/g, '');
    if (!token) continue;
    if (FEMALE_NAMES.includes(token)) return 'female';
    if (MALE_NAMES.includes(token)) return 'male';
  }
  return '';
}

// A role whose own words fix the gender (bride, driver, pandit) is not a
// neutral role: the Master cannot flip it, and the studio shows it as fixed.
export function fixedRoleGender(role) {
  const text = `${role?.role || role?.title || ''} ${role?.name || ''}`.toLowerCase();
  if (!text.trim()) return '';
  // "Bride/Groom" names both, so the role stays neutral and switchable.
  if (text.includes('bride') && text.includes('groom')) return '';
  if (FEMALE_TITLES.some((hint) => text.includes(hint))) return 'female';
  if (MALE_TITLES.some((hint) => text.includes(hint))) return 'male';
  return nameGender(role?.name || role?.role || '');
}

export function defaultRoleGender(role, index = 0) {
  return assignedRoleGender(role, index) === 'any' ? (index % 2 === 0 ? 'female' : 'male') : assignedRoleGender(role, index);
}

/**
 * The gender a role or seat is played as. Explicit male/female stays unless
 * the role's own words clearly say the opposite. A neutral role takes the
 * name's gender, then the alternating default. Only a wildcard guest stays
 * open to both genders.
 */
export function assignedRoleGender(role = {}, index = 0) {
  const explicitRaw = String(role.gender ?? role.role_gender ?? '').trim().toLowerCase();
  const title = String(role.title ?? role.role_title ?? role.role ?? '').trim();
  const name = String(role.name ?? role.role_name ?? '').trim();
  if (/wildcard|mystery guest/i.test(`${title} ${name}`)) return 'any';
  const hinted = nameGender(name) || roleGenderFromText(title);
  const explicit = ['male', 'female'].includes(explicitRaw) ? explicitRaw : '';
  if (explicit && hinted && hinted !== explicit) return hinted;
  if (explicit) return explicit;
  if (hinted) return hinted;
  return Number(index) % 2 === 0 ? 'female' : 'male';
}

function roleGenderFromText(text) {
  const value = String(text || '').toLowerCase();
  if (!value) return '';
  if (value.includes('bride') && value.includes('groom')) return '';
  if (FEMALE_TITLES.some((hint) => value.includes(hint))) return 'female';
  if (MALE_TITLES.some((hint) => value.includes(hint))) return 'male';
  return nameGender(text);
}

export function roleGenderLabel(gender) {
  if (gender === 'female') return 'Girl';
  if (gender === 'male') return 'Boy';
  return 'Any';
}
