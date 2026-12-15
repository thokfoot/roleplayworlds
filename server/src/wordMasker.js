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

// Split by visible letter cluster so Devanagari matras stay attached to their
// base letter ("सेक्स" -> "से", "क्", "स").
function splitGraphemes(text) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('hi', { granularity: 'grapheme' });
    return [...segmenter.segment(text)].map((part) => part.segment);
  }
  return Array.from(text);
}

const DEVANAGARI = /[\u0900-\u097F]/;
const DEVANAGARI_MARK = /[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u200C\u200D]/;

// Keep the first and last Devanagari letter clusters ("सेक्स" -> "से**स",
// "भोसड़ी" -> "भो**ड़ी"). Conjuncts split into letters here instead of
// staying as one big cluster like Intl.Segmenter does.
function maskDevanagariWord(trimmed) {
  const chars = Array.from(trimmed);
  const baseCount = chars.filter((ch) => !DEVANAGARI_MARK.test(ch)).length;
  if (baseCount <= 2) return '**';
  let firstEnd = 1;
  while (firstEnd < chars.length && DEVANAGARI_MARK.test(chars[firstEnd])) firstEnd += 1;
  let lastStart = chars.length - 1;
  while (lastStart > 0 && DEVANAGARI_MARK.test(chars[lastStart])) lastStart -= 1;
  if (lastStart < firstEnd) return '**';
  return `${chars.slice(0, firstEnd).join('')}**${chars.slice(lastStart).join('')}`;
}

export function maskSingleWord(word) {
  const trimmed = String(word || '').trim();
  if (!trimmed) return trimmed;
  if (DEVANAGARI.test(trimmed)) return maskDevanagariWord(trimmed);
  const parts = splitGraphemes(trimmed);
  if (parts.length <= 2) return '**';
  return `${parts[0]}**${parts[parts.length - 1]}`;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Hiragana, Katakana, Kanji and Hangul terms need substring matching.
const CJK_TERM = /[\u1100-\u11FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;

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
    return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${escapedPhrase}(?![\\p{L}\\p{N}\\p{M}])`, 'giu');
  }

  // Japanese and Korean attach particles to words and often skip spaces, so
  // these terms match inside a sentence without a word boundary.
  if (CJK_TERM.test(clean)) {
    return new RegExp(escapeRegex(clean), 'giu');
  }

  const chars = [...clean].map((ch) => LEET_MAP[ch] || escapeRegex(ch));
  // Allow optional separators like space, dot, underscore, hyphen, asterisk between letters
  // only when flanked by word boundaries so "classic" won't match "ass".
  const sep = '[\\s._\\-*]{0,2}';
  const pattern = chars.join(sep);
  // Word boundaries cover every script (Latin, Devanagari, etc.) so Hindi
  // words mask like English ones and never split inside a longer word.
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${pattern}(?![\\p{L}\\p{N}\\p{M}])`, 'giu');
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
