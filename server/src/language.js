const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/;

// Chat translation targets: every interface language the app ships, so a
// viewer reading Bengali or Urdu gets the room translated into it too.
export const TRANSLATABLE_LANGUAGES = ['en', 'hi', 'hinglish', 'ur', 'bn', 'ta', 'es', 'pt', 'fr', 'de', 'ar', 'id', 'ja', 'ko'];

// Accepts an ISO 639-1 code (en, hi) or a BCP 47 variant (pt-BR).
// Returns null for empty or malformed input so callers can tell
// "not provided" apart from "invalid".
export function normalizeLanguageCode(value) {
  const code = String(value ?? '').trim();
  if (!code) return null;
  if (code.toLowerCase() === 'hinglish') return 'hinglish';
  if (!LANGUAGE_CODE_PATTERN.test(code)) return null;
  return code;
}

// AI-written copy (the room recap) must match the reader's interface language,
// so the exact language and script is handed to the provider instead of letting
// it copy the transcript's Roman Hindi.
const WRITE_IN_LANGUAGE = {
  en: 'Write only in English.',
  hi: 'Write only in Hindi using Devanagari script (हिंदी). Never write Roman Hindi or Hinglish.',
  hinglish: 'Write only in Hinglish: natural Hindi in Latin (Roman) script, mixed with common English words, like friends texting. Never use Devanagari.',
  ur: 'Write only in Urdu using the Urdu script.',
  bn: 'Write only in Bengali using the Bengali script.',
  ta: 'Write only in Tamil using the Tamil script.',
  es: 'Write only in Spanish.',
  pt: 'Write only in Portuguese.',
  fr: 'Write only in French.',
  de: 'Write only in German.',
  ar: 'Write only in Arabic using the Arabic script.',
  id: 'Write only in Indonesian.',
  ja: 'Write only in Japanese using Japanese script.',
  ko: 'Write only in Korean using Hangul.'
};

export function languageWriteRule(value) {
  const code = normalizeLanguageCode(value);
  if (!code) return '';
  if (code === 'hinglish') return WRITE_IN_LANGUAGE.hinglish;
  return WRITE_IN_LANGUAGE[code.split('-')[0].toLowerCase()] || '';
}
