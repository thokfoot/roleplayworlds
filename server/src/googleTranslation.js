import { romanizeDevanagari } from './hinglish.js';

function decodeGoogleText(value) {
  return String(value || '').replace(/&(?:amp|lt|gt|quot|#39|#x27);/gi, (entity) => {
    const entities = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
      '&#x27;': "'"
    };
    return entities[entity.toLowerCase()] || entity;
  });
}

// Keyless Google endpoint used by Chrome's built-in translator. Self-hosted
// installs have no Cloud Translation key, so without this the chat translator
// could only answer 503. A configured key still prefers the official API below.
const PUBLIC_TRANSLATE_ENDPOINT = 'https://clients5.google.com/translate_a/t';

async function requestPublicTranslations(texts, targetLanguage, fetchImpl, source = '') {
  const endpoint = new URL(PUBLIC_TRANSLATE_ENDPOINT);
  endpoint.searchParams.set('client', 'dict-chrome-ex');
  endpoint.searchParams.set('sl', source || 'auto');
  endpoint.searchParams.set('tl', targetLanguage);

  // Empty messages keep their place but must not be sent to the provider.
  const pending = texts
    .map((text, index) => ({ text: String(text ?? ''), index }))
    .filter((entry) => entry.text.trim());
  const results = texts.map((text) => String(text ?? ''));
  if (!pending.length) return results;

  const body = new URLSearchParams();
  for (const entry of pending) body.append('q', entry.text);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
      signal: controller.signal
    });
    if (!response.ok) throw new Error('Google Translation request failed.');

    // Answers one entry per submitted text: [["translated text", "detected"], ...].
    const payload = await response.json();
    if (!Array.isArray(payload) || payload.length !== pending.length) {
      throw new Error('Google Translation returned an invalid response.');
    }

    payload.forEach((item, position) => {
      const translated = Array.isArray(item) ? item[0] : item;
      if (typeof translated !== 'string' || !translated.trim()) {
        throw new Error('Google Translation returned an invalid response.');
      }
      results[pending[position].index] = decodeGoogleText(translated);
    });

    return results;
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestGoogleTranslations(texts, targetLanguage, apiKey, fetchImpl = globalThis.fetch, options = {}) {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  // No translation provider writes Roman Hindi directly: translate to Hindi and
  // romanise the Devanagari answer. Roman Hindi input comes back unchanged, so
  // it already reads as Hinglish after this step.
  if (String(targetLanguage || '').toLowerCase() === 'hinglish') {
    const hindi = await requestGoogleTranslations(texts, 'hi', apiKey, fetchImpl, options);
    return hindi.map((text) => romanizeDevanagari(text));
  }
  const { source = '' } = options;
  if (!apiKey) return requestPublicTranslations(texts, targetLanguage, fetchImpl, source);

  const endpoint = new URL('https://translation.googleapis.com/language/translate/v2');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey
      },
      body: JSON.stringify({ q: texts, target: targetLanguage, format: 'text', ...(source ? { source } : {}) }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error('Google Translation request failed.');

    const payload = await response.json();
    const translations = payload?.data?.translations;
    if (!Array.isArray(translations) || translations.length !== texts.length) {
      throw new Error('Google Translation returned an invalid response.');
    }

    return translations.map((item) => decodeGoogleText(item?.translatedText));
  } catch {
    // A key can be revoked, out of quota or rate-limited (403). Chat translation
    // must keep working, so the keyless endpoint answers instead of failing.
    return requestPublicTranslations(texts, targetLanguage, fetchImpl, source);
  } finally {
    clearTimeout(timeout);
  }
}
