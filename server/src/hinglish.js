// Devanagari -> Latin (Hinglish) transliteration.
// Google Translate can return Hindi only in Devanagari, so the Hinglish chat
// target translates to Hindi first and romanises the result here. Text that is
// already Roman Hinglish has no Devanagari and passes through unchanged.

const CONSONANTS = {
  '\u0915': 'k', '\u0916': 'kh', '\u0917': 'g', '\u0918': 'gh', '\u0919': 'ng',
  '\u091a': 'ch', '\u091b': 'chh', '\u091c': 'j', '\u091d': 'jh', '\u091e': 'ny',
  '\u091f': 't', '\u0920': 'th', '\u0921': 'd', '\u0922': 'dh', '\u0923': 'n',
  '\u0924': 't', '\u0925': 'th', '\u0926': 'd', '\u0927': 'dh', '\u0928': 'n',
  '\u092a': 'p', '\u092b': 'ph', '\u092c': 'b', '\u092d': 'bh', '\u092e': 'm',
  '\u092f': 'y', '\u0930': 'r', '\u0932': 'l', '\u0935': 'v', '\u0936': 'sh',
  '\u0937': 'sh', '\u0938': 's', '\u0939': 'h',
  '\u0958': 'q', '\u0959': 'kh', '\u095a': 'gh', '\u095b': 'z',
  '\u095c': 'r', '\u095d': 'rh', '\u095e': 'f',
  '\u0929': 'n', '\u0931': 'r', '\u0934': 'l'
};
const INDEPENDENT = {
  '\u0905': 'a', '\u0906': 'aa', '\u0907': 'i', '\u0908': 'i', '\u0909': 'u',
  '\u090a': 'oo', '\u090b': 'ri', '\u090f': 'e', '\u0910': 'ai', '\u0913': 'o',
  '\u0914': 'au', '\u090d': 'e', '\u0911': 'o', '\u090e': 'e', '\u0912': 'o'
};
const MATRAS = {
  '\u093e': 'aa', '\u093f': 'i', '\u0940': 'i', '\u0941': 'u', '\u0942': 'oo',
  '\u0943': 'ri', '\u0947': 'e', '\u0948': 'ai', '\u094b': 'o', '\u094c': 'au',
  '\u0945': 'e', '\u0949': 'o', '\u0946': 'e', '\u094a': 'o'
};
const LABIALS = new Set(['\u092a', '\u092b', '\u092c', '\u092d', '\u092e']);
const VIRAMA = '\u094d';
const NUKTA = '\u093c';

// Frequent Hindi words with their natural Hinglish spelling.
const WORD_OVERRIDES = {
  '\u0910\u092a': 'app', '\u0910\u092a\u094d\u0938': 'apps', '\u0930\u0942\u092e': 'room',
  '\u0930\u0942\u092e\u094d\u0938': 'rooms', '\u0938\u094d\u091f\u094b\u0930\u0940': 'story',
  '\u0935\u0930\u094d\u0932\u094d\u0921': 'world', '\u0935\u0930\u094d\u0932\u094d\u0921\u094d\u0938': 'worlds',
  '\u0932\u0949\u0917\u093f\u0928': 'login', '\u092a\u094d\u0930\u094b\u092b\u093f\u0932': 'profile',
  '\u0911\u0928\u0932\u093e\u0907\u0928': 'online', '\u0911\u092b\u093c\u0932\u093e\u0907\u0928': 'offline',
  '\u0938\u0947\u091f\u093f\u0902\u0917\u094d\u0938': 'settings', '\u0938\u0947\u091f\u093f\u0902\u0917': 'setting',
  '\u092c\u091f\u0928': 'button', '\u091a\u0948\u091f': 'chat', '\u092e\u0948\u0938\u0947\u091c': 'message',
  '\u092e\u093e\u0938\u094d\u091f\u0930': 'master', '\u0915\u093e\u0938\u094d\u091f': 'cast',
  '\u0925\u0940\u092e': 'theme', '\u0925\u0940\u092e\u094d\u0938': 'themes', '\u0938\u0940\u091f': 'seat',
  '\u0938\u0940\u091f\u0947\u0902': 'seats', '\u091f\u093f\u0915\u091f': 'ticket',
  '\u092b\u093c\u094b\u091f\u094b': 'photo', '\u0908\u092e\u0947\u0932': 'email',
  '\u092a\u093e\u0938\u0935\u0930\u094d\u0921': 'password', '\u0905\u0915\u093e\u0909\u0902\u091f': 'account',
  '\u0915\u092e\u094d\u092f\u0941\u0928\u093f\u091f\u0940': 'community', '\u0935\u0940\u0921\u093f\u092f\u094b': 'video',
  '\u0911\u0921\u093f\u092f\u094b': 'audio', '\u0938\u093f\u0938\u094d\u091f\u092e': 'system',
  '\u090f\u0921\u092e\u093f\u0928': 'admin', '\u092a\u094d\u0932\u0947\u092f\u0930': 'player',
  '\u0915\u0948\u0930\u0947\u0915\u094d\u091f\u0930': 'character', '\u090f\u092a\u093f\u0938\u094b\u0921': 'episode',
  '\u092e\u094b\u092c\u093e\u0907\u0932': 'mobile', '\u0928\u0902\u092c\u0930': 'number',
  '\u0921\u0947\u091f\u093e': 'data', '\u092b\u093c\u0940\u091a\u0930': 'feature', '\u0930\u093f\u092a\u094b\u0930\u094d\u091f': 'report',
  '\u092c\u094d\u0932\u0949\u0915': 'block', '\u092e\u094d\u092f\u0942\u091f': 'mute', '\u0932\u093f\u0902\u0915': 'link',
  '\u0915\u094b\u0921': 'code', '\u092f\u0942\u091c\u093c\u0930': 'user', '\u0932\u093e\u0907\u0935': 'live',
  '\u092a\u094d\u0930\u093e\u0907\u0935\u0947\u091f': 'private', '\u091c\u0949\u0907\u0928': 'join',
  '\u0939\u094b\u0938\u094d\u091f': 'host', '\u0917\u0947\u0938\u094d\u091f': 'guest', '\u091a\u0948\u0928\u0932': 'channel',
  '\u0930\u093f\u092a\u094d\u0932\u093e\u0908': 'reply', '\u0938\u094d\u091f\u0947\u091f\u0938': 'status',
  '\u091f\u093e\u0907\u092e': 'time', '\u091f\u093e\u0907\u092e\u0930': 'timer',
  '\u0932\u0948\u0902\u0917\u094d\u0935\u0947\u091c': 'language', '\u092d\u093e\u0937\u093e': 'bhasha',
  '\u091f\u094d\u0930\u093e\u0902\u0938\u0932\u0947\u091f': 'translate', '\u091f\u094d\u0930\u093e\u0902\u0938\u0932\u0947\u0936\u0928': 'translation',
  '\u0907\u0902\u0917\u094d\u0932\u093f\u0936': 'English', '\u0939\u093f\u0902\u0926\u0940': 'Hindi',
  '\u0939\u093f\u0902\u0917\u094d\u0932\u093f\u0936': 'Hinglish', '\u0915\u0928\u0947\u0915\u094d\u091f\u093f\u0902\u0917': 'Connecting',
  '\u0915\u0930\u0947\u0902': 'karein', '\u092e\u0947\u0902': 'mein', '\u0928\u0939\u0940\u0902': 'nahi',
  '\u0932\u093f\u090f': 'liye', '\u0915\u0939\u093e\u0928\u0940': 'kahani', '\u0936\u0941\u0930\u0942': 'shuru',
  '\u0915\u0930\u0928\u0947': 'karne', '\u0938\u093e\u0907\u0928': 'sign', '\u0938\u0915\u0924\u0947': 'sakte',
  '\u0916\u094b\u091c\u0947\u0902': 'khojein', '\u091a\u0941\u0928\u0947\u0902': 'chunein', '\u0926\u0947\u0916\u0947\u0902': 'dekhein',
  '\u0906\u092a\u0915\u0940': 'aapki', '\u0906\u092a\u0915\u0947': 'aapke', '\u0906\u092a\u0915\u093e': 'aapka',
  '\u0906\u092a\u0915\u094b': 'aapko', '\u0916\u093e\u0924\u093e': 'account', '\u0916\u093e\u0924\u0947': 'accounts',
  '\u092c\u093e\u0924\u091a\u0940\u0924': 'baatcheet', '\u0917\u094d\u0930\u0941\u092a': 'group',
  '\u0938\u093f\u0930\u094d\u092b\u093c': 'sirf', '\u0938\u0947\u0936\u0928': 'session',
  '\u092c\u0928\u093e\u090f\u0901': 'banayein', '\u092c\u0928\u093e\u090f\u0902': 'banayein',
  '\u0905\u092a\u0928\u093e': 'apna', '\u0905\u092a\u0928\u0940': 'apni', '\u0905\u092a\u0928\u0947': 'apne',
  '\u0905\u092a\u0940\u0932': 'appeal', '\u092e\u0941\u092b\u093c\u094d\u0924': 'free',
  '\u092d\u0942\u092e\u093f\u0915\u093e': 'role', '\u092e\u0940\u0921\u093f\u092f\u093e': 'media',
  '\u091c\u094b\u0921\u093c\u0947\u0902': 'jodein', '\u091c\u0941\u0921\u093c\u0947\u0902': 'judein',
  '\u0938\u094d\u0925\u093f\u0924\u093f': 'status', '\u0939\u0941\u0906': 'hua',
  '\u092d\u0941\u0917\u0924\u093e\u0928': 'payment', '\u0938\u092e\u0940\u0915\u094d\u0937\u093e': 'review',
  '\u092a\u093e\u0938\u0915\u0940': 'passkey', '\u091a\u093e\u0932\u0942': 'chalu', '\u092e\u094b\u0921': 'mode',
  '\u0915\u0941\u0902\u091c\u0940': 'key', '\u0909\u092a\u092f\u094b\u0917\u0915\u0930\u094d\u0924\u093e': 'user',
  '\u0905\u0928\u0941\u0930\u094b\u0927': 'request', '\u091c\u0949\u0928\u0930': 'genre',
  '\u0915\u0949\u092a\u0940': 'copy', '\u0930\u0939\u0924\u0940': 'rehti', '\u092a\u094b\u0932': 'poll',
  '\u0907\u0938\u094d\u0924\u0947\u092e\u093e\u0932': 'istemal', '\u0935\u0949\u0932\u0947\u091f': 'wallet',
  '\u0917\u0948\u0930': 'non', '\u0932\u094b\u0921': 'load', '\u092e\u0949\u0921\u0930\u0947\u0936\u0928': 'moderation',
  '\u0939\u091f\u093e\u090f\u0902': 'hatayein', '\u0928\u090f': 'naye', '\u0928\u0908': 'nayi',
  '\u0930\u094b\u0932': 'role', '\u0915\u0941\u0930\u094d\u0924\u0947': 'karte', '\u0915\u0930\u0924\u093e': 'karta',
  '\u0915\u0930\u0924\u0940': 'karti', '\u0916\u093f\u0932\u093e\u0921\u093c\u0940': 'khiladi',
  '\u0938\u0915\u0924\u093e': 'sakta', '\u0930\u094b\u0932\u092a\u094d\u0932\u0947': 'roleplay',
  '\u0905\u0928\u0941\u0935\u093e\u0926': 'translation', '\u0935\u093e\u092a\u0938': 'wapas',
  '\u0938\u0902\u0926\u0947\u0936': 'message', '\u0926\u0930\u094d\u0936\u0915': 'viewer',
  '\u0930\u0926\u094d\u0926': 'cancel', '\u0932\u0902\u092c\u093f\u0924': 'pending',
  '\u0938\u094d\u0935\u0940\u0915\u0943\u0924': 'approved', '\u0935\u093f\u0935\u0930\u0923': 'details',
  '\u0935\u0948\u0915\u0932\u094d\u092a\u093f\u0915': 'optional', '\u0938\u0915\u094d\u0930\u093f\u092f': 'active',
  '\u0938\u092e\u093e\u092a\u094d\u0924': 'ended', '\u0905\u0936\u094d\u0932\u0940\u0932': 'explicit',
  '\u0907\u0935\u0947\u0902\u091f': 'event', '\u091f\u0949\u092a\u093f\u0915': 'topic',
  '\u0938\u0941\u0930\u0915\u094d\u0937\u093e': 'safety', '\u0938\u0926\u0938\u094d\u092f': 'member',
  '\u0938\u0926\u0938\u094d\u092f\u0924\u093e': 'membership', '\u0936\u093e\u092e\u093f\u0932': 'shamil',
  '\u0938\u094d\u0935\u093e\u0917\u0924': 'swagat', '\u092d\u0947\u091c\u0947\u0902': 'bhejein',
  '\u0915\u0930\u0928\u093e': 'karna', '\u0915\u0930\u0928\u0940': 'karni', '\u0939\u094b\u0928\u093e': 'hona',
  '\u0915\u0930\u0924\u0947': 'karte', '\u0928\u0939\u0940\u0902': 'nahi', '\u0905\u0932\u0930\u094d\u091f': 'alert',
  '\u0907\u0928\u0935\u093e\u0907\u091f': 'invite', '\u092a\u094d\u0930\u0924\u0940\u0915\u094d\u0937\u093e': 'wait',
  '\u092e\u0902\u091c\u093c\u0942\u0930\u0940': 'manzoori', '\u0930\u094b\u092e\u093e\u0902\u091f\u093f\u0915': 'romantic'
};

function mapWord(word) {
  if (Object.prototype.hasOwnProperty.call(WORD_OVERRIDES, word)) return WORD_OVERRIDES[word];
  const out = [];
  const chars = Array.from(word);
  const n = chars.length;
  let lastConsonantIndex = -1;
  let i = 0;
  while (i < n) {
    const ch = chars[i];
    if (CONSONANTS[ch]) {
      out.push(CONSONANTS[ch]);
      out.push('a');
      lastConsonantIndex = out.length - 1;
      if (i + 1 < n && chars[i + 1] === NUKTA) i += 1;
      i += 1;
      if (i < n && MATRAS[chars[i]]) {
        out[lastConsonantIndex] = MATRAS[chars[i]];
        lastConsonantIndex = -1;
        i += 1;
      } else if (i < n && chars[i] === VIRAMA) {
        out[lastConsonantIndex] = '';
        lastConsonantIndex = -1;
        i += 1;
      }
      continue;
    }
    if (INDEPENDENT[ch]) {
      out.push(INDEPENDENT[ch]);
      lastConsonantIndex = -1;
      i += 1;
      continue;
    }
    if (MATRAS[ch]) {
      out.push(MATRAS[ch]);
      i += 1;
      continue;
    }
    if (ch === '\u0902') {
      const next = i + 1 < n ? chars[i + 1] : '';
      out.push(LABIALS.has(next) ? 'm' : 'n');
      i += 1;
      continue;
    }
    if (ch === '\u0901') { out.push('n'); i += 1; continue; }
    if (ch === '\u0903') { out.push('h'); i += 1; continue; }
    if (ch === NUKTA) { i += 1; continue; }
    if (ch === '\u0950') { out.push('om'); i += 1; continue; }
    out.push(ch);
    lastConsonantIndex = -1;
    i += 1;
  }
  if (lastConsonantIndex >= 0 && lastConsonantIndex === out.length - 1 && out.length > 1) {
    out.splice(lastConsonantIndex, 1);
  }
  if (word.endsWith('\u093e') && out.length && out[out.length - 1] === 'aa') {
    out[out.length - 1] = 'a';
  }
  return out.join('');
}

export function romanizeDevanagari(text) {
  const value = String(text ?? '').replace(/\u0965/g, '..').replace(/\u0964/g, '.');
  return value.replace(/[\u0900-\u0963\u0966-\u097f]+/g, (word) => mapWord(word));
}

export function hasDevanagari(text) {
  return /[\u0900-\u097f]/.test(String(text ?? ''));
}
