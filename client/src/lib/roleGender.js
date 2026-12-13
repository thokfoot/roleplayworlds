// Role gender is assigned by the Story Master when a room is created. The
// defaults below are only a first guess from the role/character wording; the
// master can flip every role before opening the room.
const FEMALE_HINTS = [
  'devi', 'rani', 'begum', 'mata', 'queen', 'bride', 'nurse', 'lady',
  'mother', 'sister', 'girl', 'woman', 'naina', 'rhea', 'ananya', 'meera',
  'pooja', 'kavita', 'sana', 'neha', 'grace', 'meenakshi', 'ishita',
  'nandini', 'riya', 'isha', 'zoya', 'fatima', 'priya', 'shreya', 'aditi',
  'dulhan', 'princess', 'actress', 'waitress', 'bhabhi', 'mausi', 'aunty'
];

const MALE_HINTS = [
  'pandit', 'masterji', 'inspector', 'driver', 'coach', 'sethi', 'singh',
  'khan', 'rao', 'yadav', 'aarav', 'sumit', 'kabir', 'aditya', 'salim',
  'faisal', 'vikram', 'dev', 'harpreet', 'harpal', 'imran', 'karan',
  'ramesh', 'bhola', 'arjun', 'rohan', 'nikhil', 'kunal', 'manav', 'raj',
  'groom', 'dulha', 'king', 'prince', 'actor', 'waiter', 'raja', 'rajkumar',
  'bhaiya', 'chacha', 'uncle'
];

// A role whose own words fix the gender (bride, driver, pandit) is not a
// neutral role: the Master cannot flip it, and the studio shows it as fixed.
export function fixedRoleGender(role) {
  const text = `${role?.role || ''} ${role?.name || ''}`.toLowerCase();
  // "Bride/Groom" names both, so the role stays neutral and switchable.
  if (text.includes('bride') && text.includes('groom')) return '';
  if (FEMALE_HINTS.some((hint) => text.includes(hint))) return 'female';
  if (MALE_HINTS.some((hint) => text.includes(hint))) return 'male';
  return '';
}

export function defaultRoleGender(role, index = 0) {
  const fixed = fixedRoleGender(role);
  if (fixed) return fixed;
  return index % 2 === 0 ? 'female' : 'male';
}

export function roleGenderLabel(gender) {
  if (gender === 'female') return 'Girl';
  if (gender === 'male') return 'Boy';
  return 'Any';
}
