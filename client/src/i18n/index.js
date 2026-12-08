import en from './locales/en.json';
import hi from './locales/hi.json';
import es from './locales/es.json';
import ptBR from './locales/pt-BR.json';
import fr from './locales/fr.json';
import de from './locales/de.json';
import ar from './locales/ar.json';
import id from './locales/id.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import bn from './locales/bn.json';
import ta from './locales/ta.json';
import ur from './locales/ur.json';

export const LOCALE_REGISTRY = [
  { code: 'en', intl: 'en-IN', label: 'English', dir: 'ltr' },
  { code: 'hi', intl: 'hi-IN', label: 'हिन्दी (Hindi)', dir: 'ltr' },
  { code: 'es', intl: 'es-ES', label: 'Español', dir: 'ltr' },
  { code: 'pt-BR', intl: 'pt-BR', label: 'Português (Brasil)', dir: 'ltr' },
  { code: 'fr', intl: 'fr-FR', label: 'Français', dir: 'ltr' },
  { code: 'de', intl: 'de-DE', label: 'Deutsch', dir: 'ltr' },
  { code: 'ar', intl: 'ar-SA', label: 'العربية', dir: 'rtl' },
  { code: 'id', intl: 'id-ID', label: 'Bahasa Indonesia', dir: 'ltr' },
  { code: 'ja', intl: 'ja-JP', label: '日本語', dir: 'ltr' },
  { code: 'ko', intl: 'ko-KR', label: '한국어', dir: 'ltr' },
  { code: 'bn', intl: 'bn-IN', label: 'বাংলা', dir: 'ltr' },
  { code: 'ta', intl: 'ta-IN', label: 'தமிழ்', dir: 'ltr' },
  { code: 'ur', intl: 'ur-PK', label: 'اردو (Urdu)', dir: 'rtl' }
];

export const messages = { en, hi, es, 'pt-BR': ptBR, fr, de, ar, id, ja, ko, bn, ta, ur };

export function getLocaleMeta(code) {
  return LOCALE_REGISTRY.find((l) => l.code === code) || LOCALE_REGISTRY[0];
}

function resolveRawEntry(dict, fallback, key, count) {
  if (typeof count === 'number') {
    const form = count === 1 ? 'one' : 'other';
    const formKey = `${key}.${form}`;
    if (typeof dict[formKey] === 'string') return { raw: dict[formKey], usedFallback: false };
    if (typeof fallback[formKey] === 'string') return { raw: fallback[formKey], usedFallback: true };
  }
  if (typeof dict[key] === 'string') return { raw: dict[key], usedFallback: false };
  if (typeof fallback[key] === 'string') return { raw: fallback[key], usedFallback: true };
  return { raw: null, usedFallback: true };
}

function formatPluralBlocks(text, vars, intlLocale) {
  // Supports lightweight ICU plural syntax: {count, plural, one {...} other {...}}
  return text.replace(/\{(\w+),\s*plural,\s*one\s*\{([^}]*)\}\s*other\s*\{([^}]*)\}\}/g, (_, varName, oneForm, otherForm) => {
    const num = Number(vars[varName] ?? 0);
    const chosen = num === 1 ? oneForm : otherForm;
    const formattedNum = new Intl.NumberFormat(intlLocale).format(num);
    return chosen.replaceAll('#', formattedNum).replaceAll(`{${varName}}`, formattedNum);
  });
}

export function translate(code, key, vars = {}) {
  const dict = messages[code] || messages.en;
  const fallback = messages.en;
  const meta = getLocaleMeta(code);
  const count = typeof vars?.count === 'number' ? vars.count : undefined;
  const { raw, usedFallback } = resolveRawEntry(dict, fallback, key, count);

  if (typeof raw !== 'string') {
    return { text: '', usedFallback: true, missing: true };
  }

  let text = formatPluralBlocks(raw, vars, meta.intl || code);
  for (const [k, v] of Object.entries(vars || {})) {
    const formatted = typeof v === 'number' ? new Intl.NumberFormat(meta.intl || code).format(v) : String(v ?? '');
    text = text.replaceAll(`{${k}}`, formatted);
  }

  return { text, usedFallback, missing: false };
}

// Non-hook translation for module-level tables (admin console labels, nav
// groups) and deep helper functions. I18nProvider keeps this in sync, and a
// language switch re-renders the whole tree from the provider.
let activeLanguage = 'en';

export function setActiveLanguage(code) {
  activeLanguage = messages[code] ? code : 'en';
}

export function tStatic(key, vars) {
  const res = translate(activeLanguage, key, vars);
  return res.missing ? '' : res.text;
}
