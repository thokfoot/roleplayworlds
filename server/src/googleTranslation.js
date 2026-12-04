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

export async function requestGoogleTranslations(texts, targetLanguage, apiKey, fetchImpl = globalThis.fetch) {
  if (!apiKey) throw new Error('Google Translation API key is required.');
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
      body: JSON.stringify({ q: texts, target: targetLanguage, format: 'text' }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error('Google Translation request failed.');

    const payload = await response.json();
    const translations = payload?.data?.translations;
    if (!Array.isArray(translations) || translations.length !== texts.length) {
      throw new Error('Google Translation returned an invalid response.');
    }

    return translations.map((item) => decodeGoogleText(item?.translatedText));
  } finally {
    clearTimeout(timeout);
  }
}
