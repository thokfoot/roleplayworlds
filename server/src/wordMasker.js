/**
 * Section 11: Automatic Word Masking System
 *
 * Rules:
 * - Always retain first and last letter with exactly two asterisks between them (e.g. penis -> p**s).
 * - 3-letter words: sex -> s**x.
 * - 2-letter (or shorter) words: -> **.
 * - Respect word boundaries so normal words like "classic" or "pass" are NOT masked.
 * - Detect deliberate inserted spaces/symbols between letters (e.g. "p e n i s", "b.o.o.b.s").
 * - No warning, popup, notification, message blocking, or chat restriction for the user.
 */

export function maskSingleWord(word) {
  const trimmed = String(word || '').trim();
  if (!trimmed) return trimmed;
  if (trimmed.length <= 2) return '**';
  return `${trimmed[0]}**${trimmed[trimmed.length - 1]}`;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LEET_MAP = {
  a: '[a@4]',
  b: '[b8]',
  e: '[e3]',
  i: '[i1!|]',
  l: '[l1|]',
  o: '[o0]',
  s: '[s$5z]',
  t: '[t7]'
};

/**
 * Builds a regex that matches a prohibited word with word boundaries,
 * allowing optional spaces/dots/underscores/dashes between characters
 * and common leetspeak substitutions.
 */
function buildWordRegex(rawTerm) {
  const clean = rawTerm.toLowerCase().trim();
  if (!clean) return null;

  // If the admin term itself has spaces (phrase), match exact phrase boundaries
  if (/\s+/.test(clean)) {
    const escapedPhrase = clean.split(/\s+/).map(escapeRegex).join('[\\s._-]+');
    return new RegExp(`(?<![a-zA-Z0-9])${escapedPhrase}(?![a-zA-Z0-9])`, 'gi');
  }

  const chars = [...clean].map((ch) => LEET_MAP[ch] || escapeRegex(ch));
  // Allow optional separators like space, dot, underscore, hyphen, asterisk between letters
  // only when flanked by word boundaries so "classic" won't match "ass".
  const sep = '[\\s._\\-*]{0,2}';
  const pattern = chars.join(sep);
  return new RegExp(`(?<![a-zA-Z0-9])${pattern}(?![a-zA-Z0-9])`, 'gi');
}

/**
 * Masks prohibited words in a text message using active dictionary entries.
 * Returns { maskedText, matchCount, matchedTerms } without blocking or warning.
 */
export function applyWordMasking(inputText, dictionaryEntries = []) {
  const original = String(inputText || '');
  if (!original || !dictionaryEntries.length) {
    return { maskedText: original, matchCount: 0, matchedTerms: [] };
  }

  // Sort longest first so multi-word or longer terms mask before shorter subsets
  const activeEntries = dictionaryEntries
    .filter((entry) => entry && entry.enabled !== 0 && entry.enabled !== false && entry.word)
    .sort((a, b) => b.word.length - a.word.length);

  let maskedText = original;
  let matchCount = 0;
  const matchedTerms = new Set();

  for (const entry of activeEntries) {
    const regex = buildWordRegex(entry.word);
    if (!regex) continue;

    maskedText = maskedText.replace(regex, (matchedSlice) => {
      // Collapse any injected separators to compute clean first/last letters
      const compact = matchedSlice.replace(/[\s._\-*]+/g, '');
      matchCount += 1;
      matchedTerms.add(entry.word.toLowerCase());
      return maskSingleWord(compact || matchedSlice);
    });
  }

  return {
    maskedText,
    matchCount,
    matchedTerms: [...matchedTerms]
  };
}
