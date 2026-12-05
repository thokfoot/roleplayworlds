const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/;

// Accepts an ISO 639-1 code (en, hi) or a BCP 47 variant (pt-BR).
// Returns null for empty or malformed input so callers can tell
// "not provided" apart from "invalid".
export function normalizeLanguageCode(value) {
  const code = String(value ?? '').trim();
  if (!code) return null;
  if (!LANGUAGE_CODE_PATTERN.test(code)) return null;
  return code;
}