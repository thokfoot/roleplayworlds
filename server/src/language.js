const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/;

// Chat translation targets: every interface language the app ships, so a
// viewer reading Bengali or Urdu gets the room translated into it too.
export const TRANSLATABLE_LANGUAGES = ['en', 'hi', 'ur', 'bn', 'ta', 'es', 'pt', 'fr', 'de', 'ar', 'id', 'ja', 'ko'];

// Accepts an ISO 639-1 code (en, hi) or a BCP 47 variant (pt-BR).
// Returns null for empty or malformed input so callers can tell
// "not provided" apart from "invalid".
export function normalizeLanguageCode(value) {
  const code = String(value ?? '').trim();
  if (!code) return null;
  if (!LANGUAGE_CODE_PATTERN.test(code)) return null;
  return code;
}