/**
 * Human-paced AI Character responder & typing scheduler for Live Story Rooms.
 * Active AI NPC seats read the latest conversation turn, show a realistic typing indicator,
 * and reply after human-like reading + typing latency.
 */

import { aiChatEnabled, generateNpcDialogue } from './aiChat.js';
import { existingGeneratedAsset } from './publicAssets.js';
import { recordAiUsage } from './usageTracking.js';
import { applyWordMasking } from './wordMasker.js';

// AI lines follow the same word dictionary as human lines, in every language.
function maskRoomText(db, text) {
  try {
    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    return applyWordMasking(text, dictEntries).maskedText;
  } catch {
    return text;
  }
}

// One pending reply per AI seat, so a room with several AI characters can have
// more than one of them typing at the same time.
const pendingRoomTimers = new Map(); // "roomId:seatNumber" -> { readTimer, sendTimer, cancelled }
// Time between two AI seats' replies in the same turn. A longer gap makes the
// cast read like separate people, not one block of text.
const AI_REPLY_STAGGER_MS = 9000;
const idleCounts = new Map(); // roomId -> consecutive AI nudges with no human reply
const MAX_IDLE_AI_TURNS = 3;

function isRoomLogicallyActive(room) {
  if (!room || room.status !== 'live') return false;
  if (room.scheduled_start_at) {
    const startTime = new Date(room.scheduled_start_at).getTime();
    if (!Number.isNaN(startTime) && startTime > Date.now()) return false;
  }
  if (!room.ends_at) return true;
  const endTime = new Date(room.ends_at).getTime();
  return Number.isNaN(endTime) || endTime > Date.now();
}

export function clearAiTimersForRoom(roomId, seatNumber = null) {
  const prefix = `${Number(roomId)}:`;
  const wanted = seatNumber === null ? null : `${prefix}${Number(seatNumber)}`;
  for (const [key, entry] of [...pendingRoomTimers.entries()]) {
    if (!key.startsWith(prefix)) continue;
    if (wanted && key !== wanted) continue;
    entry.cancelled = true;
    if (entry.readTimer) clearTimeout(entry.readTimer);
    if (entry.sendTimer) clearTimeout(entry.sendTimer);
    pendingRoomTimers.delete(key);
    // A cancelled reply must switch its typing bubble off, or the room keeps
    // showing "typing" for a character whose line will never arrive.
    if (entry.typingAnnounced && typeof entry.broadcast === 'function') {
      try {
        entry.broadcast(entry.roomId, 'ai_typing', {
          roomId: entry.roomId,
          seat_number: entry.seatNumber,
          is_typing: false
        });
      } catch {
        // A broken listener must not stop the other timers from clearing.
      }
    }
  }
}

function hasPendingTimersForRoom(roomId) {
  const prefix = `${Number(roomId)}:`;
  for (const key of pendingRoomTimers.keys()) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

export function computeHumanTypingDelayMs(text, { minMs = 3000, maxMs = 6500 } = {}) {
  const len = String(text || '').trim().length;
  const clampedMin = Math.max(20, Number(minMs || 2200));
  const clampedMax = Math.max(clampedMin, Number(maxMs || 5200));
  // Roughly 50ms per char + initial reaction time, scaled into [minMs, maxMs]
  const raw = Math.round(clampedMin * 0.65 + len * 42);
  const totalMs = Math.max(clampedMin, Math.min(clampedMax, raw));
  const readPauseMs = Math.max(10, Math.min(850, Math.round(totalMs * 0.22)));
  const typingMs = Math.max(10, totalMs - readPauseMs);
  return { totalMs, readPauseMs, typingMs };
}

const DEFAULT_AI_PERSONA_NAMES = {
  tte: 'Sumit',
  chaiwala: 'Ramesh',
  copassenger: 'Riya',
  stranger: 'Aarav',
  runaway: 'Ananya',
  driver: 'Karan',
  exflame: 'Dev',
  boss: 'Nandini',
  journalist: 'Ishita',
  barista: 'Kabir',
  artist: 'Meera',
  generic: 'Nikhil'
};

const GENERIC_ROLE_LABEL = /^(cast|guest|player|participant|member|extra|other|unknown)\b/i;

export function getDefaultAiPersonaName(roleName, seatNumber = 2) {
  const key = getRoleKey(roleName);
  if (key !== 'generic' && DEFAULT_AI_PERSONA_NAMES[key]) {
    return DEFAULT_AI_PERSONA_NAMES[key];
  }
  // Story rooms name every seat after a story character, so the AI cast filling
  // that seat must speak under that character's name, not a random pool name.
  const role = String(roleName || '').trim();
  if (role && role.length <= 40 && !GENERIC_ROLE_LABEL.test(role)) return role;
  const pool = ['Sumit', 'Riya', 'Aarav', 'Kavita', 'Nikhil', 'Pooja'];
  return pool[Math.abs(Number(seatNumber || 0)) % pool.length];
}

function normalizeLine(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when this exact line (ignoring case and punctuation) is already said. */
function sameLine(a, b) {
  const left = normalizeLine(a);
  return Boolean(left) && left === normalizeLine(b);
}

/** Recent spoken lines in a room, newest first. */
function recentSpokenLines(db, roomId, limit = 15) {
  try {
    return db.prepare(`
      SELECT masked_content FROM room_messages
      WHERE room_id = ? AND is_hidden = 0 AND TRIM(masked_content) != ''
      ORDER BY id DESC LIMIT ?
    `).all(Number(roomId), Math.max(1, Number(limit) || 15)).map((row) => row.masked_content);
  } catch {
    return [];
  }
}

function pickUnique(candidates, recentLines = [], roleName = '') {
  // Two lines that differ only by the speaker name are the same template.
  const key = (line) => {
    let value = String(line || '').trim().toLowerCase();
    if (roleName) value = value.split(String(roleName).toLowerCase()).join('');
    return value;
  };
  const recentSet = new Set((recentLines || []).map(key));
  const fresh = candidates.filter((line) => !recentSet.has(key(line)));
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

function getRoleKey(roleName) {
  const r = String(roleName || '').toLowerCase();
  if (r.includes('tte')) return 'tte';
  if (r.includes('chai')) return 'chaiwala';
  if (r.includes('co-passenger') || r.includes('co-rider')) return 'copassenger';
  if (r.includes('mystery') || r.includes('stranger')) return 'stranger';
  if (r.includes('runaway') || r.includes('bride') || r.includes('groom')) return 'runaway';
  if (r.includes('driver')) return 'driver';
  if (r.includes('flame')) return 'exflame';
  if (r.includes('boss') || r.includes('lead')) return 'boss';
  if (r.includes('journalist')) return 'journalist';
  if (r.includes('barista')) return 'barista';
  if (r.includes('artist')) return 'artist';
  return 'generic';
}

export function generateAiNpcIntro({ roleName, themeSlug }) {
  const key = getRoleKey(roleName);
  const slug = String(themeSlug || '').toLowerCase();

  // A discussion group has no scene to enter. The co-host only says hello and
  // hands the topic to the room.
  if (slug === 'discussion') {
    return pickUnique([
      'Main is group ka co-host hoon. Topic ready hai — pehla point kaun rakhta hai?',
      'Hello sab log. Main saath dunga taaki baat chalti rahe. Apna view shuru karo.',
      'Co-host yahan. Main beech-beech me sawaal poochta rahunga, baaki baat aap log karo.'
    ]);
  }

  if (key === 'tte') {
    return 'Ticket check karne aaya hoon... par is 2nd AC coupe ka mahol aur yeh sealed lifafa kuch zyada hi suspicious lag raha hai.';
  }
  if (key === 'chaiwala') {
    return 'Garam masala chai! Baarish tez ho rahi hai sahab... waise maine pichle station par kisi ko jaldbazi mein yeh lifafa girate dekha tha.';
  }
  if (key === 'copassenger') {
    return 'Sorry, khidki ke paas baarish dekh rahi thi... par sach bataun, light flicker hone se pehle kisi ka bag hila tha yahan.';
  }
  if (key === 'stranger') {
    return 'Meri seat par dhyan mat do... par agar woh lifafa galti se khul gaya na, toh agle station se pehle sab palat jayega.';
  }
  if (key === 'runaway') {
    return 'Shhh... please train rukne par kisi ko batana mat main is coach mein hoon. Mujhe bas subah tak safely nikalna hai.';
  }
  if (key === 'driver') {
    return slug.includes('cab')
      ? 'Shortcut liya hai taaki traffic se bach sakein, par rear-view mirror mein lag raha hai pichli seat par purane hisaab baaki hain.'
      : `${roleName} scene mein aa chuka hai. Bolo, kahani kahan se aage badhein?`;
  }
  if (key === 'exflame') {
    return 'Ittefaq dekho... itne mahinon baad hum sab ek hi jagah phanse hain. Kya sach mein kuch bhool chuke ho ya sirf dikhawa hai?';
  }
  if (key === 'journalist') {
    return 'Off the record pooch rahi hoon — yahan har koi normal banne ki acting kyun kar raha hai jabki sab kuch toh chhupa rahe hain?';
  }
  return `${roleName} scene mein aa chuka hai. Bolo, aage kya mod lena chahiye?`;
}

export function generateAiNpcLine({ roleName, themeSlug, triggerText = '', recentAiLines = [] }) {
  const key = getRoleKey(roleName);
  const text = String(triggerText || '').toLowerCase();
  const isQuestion = text.includes('?') || /\b(kya|kyun|kaun|kahan|kaise|who|what|why|where|when|how)\b/.test(text);

  // Group discussion lines: no story, no scene. The co-host adds a point or a
  // question and hands the floor back.
  if (String(themeSlug || '').toLowerCase() === 'discussion') {
    const talkPool = isQuestion
      ? [
        'Achha sawaal. Mera view simple hai — pehle apna experience batao, phir rule ki baat karenge.',
        'Iska ek hi seedha jawab nahi hai. Tum kis side ho? Wahi se baat aage badhaate hain.',
        'Mujhe lagta hai jawab situation par depend karta hai. Example ke saath bolo, phir compare karte hain.'
      ]
      : [
        'Ek point main add karun: jo cheez simple lagti hai, wahi sabse zyada debate karti hai.',
        'Is baat par main thoda alag sochta hoon — tum batao, tumhare liye kaunsi cheez sabse zaroori hai?',
        'Sahi kaha. Ab isko ulta socho: agar yahi cheez galat ho jaye to kya hoga?',
        'Main note kar raha hoon. Group me koi is baat se agree nahi karta? Apni baat rakho.',
        'Interesting. Isko chhote hisson me tod kar dekhein to jawab zyada clear milega.'
      ];
    return pickUnique(talkPool, recentAiLines);
  }

  if (/\b(lifafa|letter|envelope|khol|seal|paper|chitthi)\b/.test(text)) {
    const letterPool = {
      tte: [
        'Ruko, railway rules ke hisaab se bina witness ke sealed lifafa mat kholna — uspar station master ka stamp hai.',
        'Mujhe lagta hai woh lifafa seat 4 ke passenger ka nahi hai, kisi ne jaan-boojh kar yahan chhoda hai.'
      ],
      chaiwala: [
        'Sahab, chai lene aaya tha tab maine dekha tha laal seal wala lifafa window berth ke paas gira tha.',
        'Jaldi decide karo, agla halt 10 minute mein aane wala hai aur us lifafe ka maalik wahin utar sakta hai.'
      ],
      stranger: [
        'Us lifafe ko mat chhedo... andar sirf ek naam hai, aur jiska naam niklega uski raat bhar ki neend ud jayegi.',
        'Agar himmat hai toh kholo lifafa, par phir mat kehna maine warn nahi kiya tha.'
      ],
      generic: [
        'Lifafa kholne se pehle dekh lo darwaze ke bahar koi sun toh nahi raha.',
        'Mujhe lagta hai is lifafe ka connection pichle station wali call se zaroor hai.',
        'Us lifafe par likha naam padh raha hoon... yeh kisi yahan baithe insaan ka nahi hai.',
        'Pehle batao, yeh lifafa tumhe kahan mila — bilkul wahin jahan seat 4 thi?'
      ]
    };
    return pickUnique(letterPool[key] || letterPool.generic, recentAiLines);
  }

  if (/\b(chai|tea|coffee|garam|thanda|baarish|rain|barish)\b/.test(text)) {
    const moodPool = [
      'Itni tez baarish mein bahar platform bhi sunsan pada hai... ek cup garam chai toh banti hai.',
      'Chai ki bhaap mein bhi aaj kuch ajeeb tension mehsoos ho rahi hai, kisi ne abhi tak poora sach nahi bola.',
      'Baarish aur tez ho gayi hai, lagta hai signal clear hone mein aur waqt lagega.',
      'Yeh mausam yaad dilata hai ki kuch safar bhoolaye nahi jaate.',
      'Barish ki awaaz mein kisi ke kadam sunai de rahe hain... ya main hi dhokha kha raha hoon?'
    ];
    return pickUnique(moodPool, recentAiLines);
  }

  if (/\b(sach|jhoot|secret|raaz|lie|truth|hide|chhupa)\b/.test(text)) {
    const secretPool = [
      'Sach bolna hota toh koi itni raat ko akele safar nahi karta... par shuruat tum karo toh main bhi bolunga.',
      'Har kisi ka ek chhota sa raaz hai is room mein, bas pehla patta kaun kholega yeh dekhna hai.',
      'Agar sab sach saamne aa gaya toh shayad kisi ko agle station par hi utarna pad jaye.',
      'Main ek naam jaanta hoon jo is kahani mein do baar aa chuka hai, par pehle tum apna hissa batao.',
      'Sach sunne ke liye taiyar ho? Kyunki ek baar bol diya toh wapas nahi jaata.'
    ];
    return pickUnique(secretPool, recentAiLines);
  }

  if (/\b(hi|hello|hey|namaste|salam|kaun ho|who are you)\b/.test(text)) {
    const greetPool = {
      tte: [
        'Namaste, main TTE hoon is coach ka. Aap apni seat number aur ticket details bata sakte hain? Sab normal lag raha hai kya?',
        'Hello ji, night duty par hoon. Kuch suspicious lage toh turant batana.'
      ],
      chaiwala: [
        'Namaste sahab! Adrak wali kadak chai loge kya? Baarish mein bilkul fresh banayi hai.',
        'Hello bhai sahab, raat bhar ka safar hai — chai le lo, neend bhaag jayegi.'
      ],
      generic: [
        `Hey, main ${roleName} hoon. Waise jis tarah aaj ki raat shuru hui hai, lagta nahi yeh safar aaram se katega.`,
        `Hi! Main ${roleName} bol raha hoon — lagta hai tum bhi wahi notice kar rahe ho jo maine abhi dekha.`,
        `Namaste, ${roleName} yahan. Baitho, par pehle yahi batao — tum yahan kis kaam se aaye ho?`,
        `Hello. Main ${roleName}. Raat lambi hai, toh baat seedhi rakhte hain: tumhe kya pata hai?`,
        `Main ${roleName} hoon. Tumse pehle koi yahan is tarah chup nahi baitha tha.`,
        `Achha hua tum aaye. ${roleName} ke paas ek sawaal tha jo sirf tumse poocha ja sakta hai.`
      ]
    };
    return pickUnique(greetPool[key] || greetPool.generic, recentAiLines, roleName);
  }

  if (isQuestion) {
    const questionPool = {
      tte: [
        'Mere chart ke hisaab se toh seat 4 par booking last minute cancel hui thi... phir yahan kaun baitha tha?',
        'Dekho, main sirf apna record check kar raha hoon, par jawab shayad corridor wali CCTV ya pichle berth par milega.'
      ],
      driver: [
        'Seedha sawaal hai toh seedha jawab — highway par shortcut isliye liya kyunki peeche ek black SUV follow kar rahi thi.',
        'Mujhse mat poocho, mirror mein dekh lo... kisi ke chehre ka rang abhi bhi uda hua hai.'
      ],
      generic: [
        'Sawaal toh bilkul sahi hai, par uska jawab dene se pehle confirm kar lo ki yahan sab par bharosa kar sakte ho kya.',
        'Hmm, mujhe bhi yahi doubt ho raha hai... shayad agle 5 minute mein sab clear ho jayega.',
        'Jawab doonga, par pehle tum apna version sunao — phir batata hoon kahan farak pad raha hai.',
        'Iska jawab ek naam hai, aur woh naam abhi is dibbe mein maujood hai.'
      ]
    };
    return pickUnique(questionPool[key] || questionPool.generic, recentAiLines);
  }

  const byRoleFallback = {
    tte: [
      'Main abhi corridor check karke aaya hoon, do coaches ke beech wala door lock tha... koi bahar nahi gaya.',
      'Sab apni tickets haath mein rakho, aur kisi ne emergency chain ke paas kuch dekha ho toh bataye.',
      'Next station 12 minute door hai, tab tak koi bhi bag bina checking ke shift nahi hoga.'
    ],
    chaiwala: [
      'Main toh bas chai dene aaya tha, par logon ki baatein sun kar lagta hai aaj raat koi bada twist hone wala hai.',
      'Chai ke paise baad mein de dena sahab, pehle yeh batao woh bag kisne upar rakha tha?'
    ],
    copassenger: [
      'Mujhe abhi bhi lagta hai pichle station par kisi ne window se ek chitthi andar phenki thi.',
      'Wait... kya sirf mujhe hi aisa lag raha hai ya koi corridor mein khada hoke humari baatein sun raha hai?'
    ],
    stranger: [
      'Zyada sawaal mat karo, jitna kam jaanoge utna safe rahoge aaj ki raat.',
      'Waqt kam bacha hai... agar signal green ho gaya toh phir shayad mauka nahi milega.'
    ],
    runaway: [
      'Please awaaz dheemi rakho, agar family ka koi jaankar aas-paas hua toh sab khatam ho jayega.',
      'Main wapas nahi ja sakti, chahe jo bhi ho jaye — bas agla station paar ho jaye.'
    ],
    driver: [
      'Radio ki awaaz thodi kam karun? Lagta hai peeche discussion kaafi serious chal raha hai.',
      'Highway par fog badh rahi hai, dhaba par 5 minute rukna sabke liye behtar rahega.'
    ],
    generic: [
      `${roleName} hone ke naate bas itna kahunga — abhi asli kahani shuru bhi nahi hui hai.`,
      'Dhyan se dekho, jo sabse shant baitha hai aksar sabse bada raaz usi ke paas hota hai.',
      'Main agree karta hoon, par is scene mein ek aur twist aana abhi baaki hai.',
      'Ek minute... kya tumne bhi woh awaaz suni? Jaise koi darwaze ke bahar khada ho.',
      'Chalo, ek kaam karte hain — jo bhi hua, sab apni jagah se bole, ek-ek karke.',
      'Mujhe lagta hai waqt kam hai. Jo bhi chhupa rahe ho, ab bata do.',
      'Ek baat clear kar doon — main yahan kisi ko bachane nahi, sach nikalne aaya hoon.',
      'Tum sab itne shant kyun ho? Jaise pehle se jaante ho ki aage kya hone wala hai.',
      'Theek hai, main pehla patta kholta hoon. Par uska jawab tum logon ko dena padega.'
    ]
  };

  return pickUnique(byRoleFallback[key] || byRoleFallback.generic, recentAiLines);
}

// One line is enough for "everyone answer", so a whole cast never floods the
// room at once.
const ALL_CALL_MAX_SEATS = 3;
const ALL_CALL_RX = /\b(sab|sabhi|sabko|sab log|sab bolo|everyone|everybody|all of you|all)\b/i;
const WHERE_RX = /\b(kahan ho|kahan hai|kahan h|kaun hai|kaun h|koi hai|koi h|where are you|who is here)\b/i;
const REST_RX = /\b(baki sab|baaki sab|others|the rest|rest of you)\b/i;

/**
 * Who a human line talks to. A name in the line picks that seat only; "sab" or
 * "baki sab kahan h" calls the whole cast; a plain line calls no one in
 * particular, so the caller answers with one rotating seat.
 */
export function addressedSeats(text, seats = []) {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return null;
  const named = [];
  for (const seat of seats) {
    const names = [seat.character_name_snapshot, seat.role_title, seat.role_name]
      .map((value) => String(value || '').toLowerCase().split(/[·*]/).pop().trim())
      .filter((value) => value.length > 2);
    if (names.some((name) => raw.includes(name))) named.push(Number(seat.seat_number));
  }
  if (named.length) return { mode: 'named', seats: [...new Set(named)] };
  if (ALL_CALL_RX.test(raw) || WHERE_RX.test(raw) || REST_RX.test(raw)) {
    return { mode: 'all', seats: [] };
  }
  return null;
}

export function scheduleAiNpcReply({
  db,
  broadcastToRoom = () => {},
  roomId,
  preferredSeatNumber = null,
  mode = 'reply',
  triggerText = '',
  cfg = {}
}) {
  const numericRoomId = Number(roomId);
  // A new turn cancels every pending AI reply in the room, so an old line never
  // lands after a fresh one.
  clearAiTimersForRoom(numericRoomId);
  // A human-triggered turn restarts the idle-nudge budget.
  if (mode !== 'idle') idleCounts.set(numericRoomId, 0);

  let aiSeats = [];
  let room = null;
  let theme = null;
  try {
    room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(numericRoomId);
    if (!isRoomLogicallyActive(room)) return null;
    // The Master can switch the whole AI cast off from inside the room.
    if (Number(room.ai_cast_enabled ?? 1) === 0) return null;
    theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    aiSeats = db
      .prepare("SELECT * FROM room_seats WHERE room_id = ? AND occupant_type = 'ai_npc' AND COALESCE(reply_enabled, 1) = 1 ORDER BY seat_number ASC")
      .all(numericRoomId);
    // The Master seats AI characters from inside the room, so a room without an
    // AI seat stays silent here instead of adding a seat nobody asked for.
  } catch {
    return null;
  }

  if (!aiSeats.length) return null;

  // An explicit seat (a fresh AI character the Master just added, or the first
  // AI on launch) always speaks. A normal turn follows the room:
  //  - a name in the line  -> only that seat answers,
  //  - "sab" / "baki sab kahan h" -> a few seats answer, one after another,
  //  - any other line -> one seat answers, and the seat rotates with each AI
  //    line so the cast shares the replies and the room never goes silent.
  let targetSeats = [];
  if (preferredSeatNumber) {
    targetSeats = aiSeats.filter((seat) => seat.seat_number === Number(preferredSeatNumber));
  } else if (mode === 'reply') {
    const addressed = addressedSeats(triggerText, aiSeats);
    if (!addressed) {
      let spoken = 0;
      try {
        spoken = Number(db.prepare("SELECT COUNT(*) AS count FROM room_messages WHERE room_id = ? AND sender_type = 'ai_npc'").get(numericRoomId)?.count || 0);
      } catch {
        spoken = 0;
      }
      targetSeats = [aiSeats[spoken % aiSeats.length]];
    } else {
      targetSeats = addressed.mode === 'named'
        ? aiSeats.filter((seat) => addressed.seats.includes(Number(seat.seat_number)))
        : aiSeats.slice(0, ALL_CALL_MAX_SEATS);
    }
  } else if (mode === 'presence') {
    // One character breaks the silence, never the whole cast.
    targetSeats = aiSeats.slice(0, 1);
  } else {
    targetSeats = aiSeats.slice();
  }
  if (!targetSeats.length) return null;

  const recentAiLines = db
    .prepare("SELECT masked_content FROM room_messages WHERE room_id = ? AND sender_type = 'ai_npc' ORDER BY id DESC LIMIT 8")
    .all(numericRoomId)
    .map((r) => r.masked_content);

  // The AI Character reads the whole recent conversation, not just the last
  // line, so replies stay consistent with the story so far.
  let history = [];
  try {
    const historyLimit = Math.max(5, Math.min(80, Number(cfg.aiChatContextMessages || 40)));
    history = db.prepare(`
      SELECT character_name_snapshot, role_name_snapshot, sender_type, masked_content
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0
      ORDER BY id DESC LIMIT ?
    `).all(numericRoomId, historyLimit).reverse();
  } catch {
    history = [];
  }

  const scheduled = [];
  targetSeats.forEach((seat, index) => {
    const result = scheduleSeatReply({
      db,
      broadcastToRoom,
      room,
      theme,
      seat,
      history,
      recentAiLines,
      mode,
      triggerText,
      cfg,
      delayOffsetMs: index * Number(cfg.aiReplyStaggerMs || AI_REPLY_STAGGER_MS)
    });
    if (result) scheduled.push(result);
  });

  if (!scheduled.length) return null;
  if (scheduled.length === 1) return scheduled[0];
  return {
    seats: scheduled.map((item) => item.targetSeatNumber),
    delayMs: scheduled[scheduled.length - 1].delayMs
  };
}

/**
 * One AI seat writes its own line after a human-like read and typing delay.
 * Each seat keeps its own timers, so several AI characters can type at once.
 */
function scheduleSeatReply({
  db,
  broadcastToRoom = () => {},
  room,
  theme,
  seat,
  history,
  recentAiLines,
  mode = 'reply',
  triggerText = '',
  cfg = {},
  delayOffsetMs = 0
}) {
  const numericRoomId = Number(room.id);
  const targetSeat = seat;
  const replyText = mode === 'intro'
    ? generateAiNpcIntro({ roleName: targetSeat.role_name, themeSlug: theme?.slug })
    : generateAiNpcLine({
        roleName: targetSeat.role_name,
        themeSlug: theme?.slug,
        triggerText,
        recentAiLines
      });

  const { readPauseMs, typingMs } = computeHumanTypingDelayMs(replyText, {
    minMs: cfg.aiTypingMinMs,
    maxMs: cfg.aiTypingMaxMs
  });
  // A short beat after the last typed character makes the reply land like a
  // human hitting send, instead of appearing the instant generation finishes.
  const sendPauseMs = Math.max(0, Number(cfg.aiSendPauseMs || 0));

  const rawSnapshot = String(targetSeat.character_name_snapshot || '')
    .replace(/^AI:\s*/i, '')
    .replace(/^\*\s*/, '')
    .replace(/\s*\*$/, '')
    .trim();
  const looksLikeRole = rawSnapshot.toLowerCase() === String(targetSeat.role_name || '').toLowerCase()
    || rawSnapshot.toLowerCase().includes('inspector tte');
  const charName = (!rawSnapshot || looksLikeRole)
    ? getDefaultAiPersonaName(targetSeat.role_name, targetSeat.seat_number)
    : rawSnapshot;
  const charAvatar = existingGeneratedAsset(targetSeat.character_avatar_snapshot || targetSeat.role_avatar);

  const timerKey = `${numericRoomId}:${targetSeat.seat_number}`;
  const entry = {
    readTimer: null,
    sendTimer: null,
    cancelled: false,
    typingAnnounced: false,
    broadcast: broadcastToRoom,
    roomId: numericRoomId,
    seatNumber: targetSeat.seat_number
  };

  const deliver = (generatedText) => {
    pendingRoomTimers.delete(timerKey);
    if (entry.cancelled) return;
    try {
      const freshRoom = db.prepare('SELECT status, ends_at, chat_mode FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT * FROM room_seats WHERE id = ?').get(targetSeat.id);
      if (!isRoomLogicallyActive(freshRoom) || !freshSeat || freshSeat.occupant_type !== 'ai_npc' || Number(freshSeat.reply_enabled ?? 1) === 0) {
        broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, seat_number: targetSeat.seat_number, is_typing: false });
        return;
      }

      // A generated line follows the whole conversation; the scripted line is
      // only a fallback when the provider is off or unreachable.
      let finalText = String(generatedText || '').trim().slice(0, 500) || replyText;
      // Five AI seats answer one turn together, so the room may already hold
      // this exact line. Use another scripted line, or stay silent this turn.
      const usedLines = recentSpokenLines(db, numericRoomId, 15);
      if (usedLines.some((line) => sameLine(line, finalText))) {
        const retryLine = generateAiNpcLine({
          roleName: freshSeat.role_name,
          themeSlug: theme?.slug,
          triggerText,
          recentAiLines: usedLines
        });
        if (!retryLine || usedLines.some((line) => sameLine(line, retryLine))) {
          broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, seat_number: freshSeat.seat_number, is_typing: false });
          return;
        }
        finalText = retryLine;
      }
      const roleTitle = freshSeat.role_title || freshSeat.role_name;
      // When the role itself is the character ("Sarpanch Devi"), no invented
      // persona name is attached; otherwise the label reads "Co-Passenger *Ankit".
      const speakerName = String(roleTitle).toLowerCase() === String(freshSeat.role_name).toLowerCase()
        ? roleTitle
        : charName;

      // In a story room the entrance line is a prompt for the Master, not a
      // story beat, so it stays out of the main feed and shows as a nudge. In a
      // discussion group the co-host is a member of the room, so its welcome
      // belongs in the chat where everyone can read it.
      const isStoryRoom = (room.primary_genre || 'roleplay') !== 'discussion';
      const isHidden = mode === 'intro' && isStoryRoom ? 1 : 0;
      const maskedFinalText = maskRoomText(db, finalText);
      const info = db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content, is_hidden)
        VALUES (?, NULL, NULL, 'ai_npc', ?, ?, ?, ?, ?, ?)
      `).run(numericRoomId, speakerName, charAvatar, roleTitle, maskedFinalText, finalText, isHidden);

      // The first AI line starts the story just like a human cast line: from
      // here on the Master can no longer switch the story or the chat mode.
      // The entrance written at room creation is setup, not a cast line, so it
      // must not take the story switch away before the Master has seen the room.
      if (mode !== 'intro') {
        db.prepare('UPDATE rooms SET story_locked = 1 WHERE id = ? AND story_locked = 0').run(numericRoomId);
      }

      const publicMsg = {
        id: Number(info.lastInsertRowid),
        room_id: numericRoomId,
        sender_user_id: null,
        sender_character_id: null,
        sender_type: 'ai_npc',
        character_name_snapshot: speakerName,
        character_avatar_snapshot: charAvatar,
        role_name_snapshot: roleTitle,
        content: maskedFinalText,
        media: null,
        created_at: new Date().toISOString()
      };

      broadcastToRoom(numericRoomId, 'ai_typing', {
        roomId: numericRoomId,
        seat_number: freshSeat.seat_number,
        is_typing: false
      });
      if (mode === 'intro') {
        broadcastToRoom(numericRoomId, 'ai_nudge', {
          roomId: numericRoomId,
          seat_number: freshSeat.seat_number,
          character_name: speakerName,
          role_name: roleTitle,
          role_avatar: charAvatar,
          text: maskedFinalText
        });
      } else {
        broadcastToRoom(numericRoomId, 'new_message', publicMsg);
      }
    } catch {
      // Ignore if DB closed during shutdown/tests
    }
  };

  entry.readTimer = setTimeout(() => {
    if (entry.cancelled) return;
    try {
      const freshRoom = db.prepare('SELECT status, ends_at FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT occupant_type, reply_enabled FROM room_seats WHERE id = ?').get(targetSeat.id);
      if (!isRoomLogicallyActive(freshRoom) || freshSeat?.occupant_type !== 'ai_npc' || Number(freshSeat?.reply_enabled ?? 1) === 0) {
        clearAiTimersForRoom(numericRoomId, targetSeat.seat_number);
        return;
      }

      const typingRoleTitle = targetSeat.role_title || targetSeat.role_name;
      broadcastToRoom(numericRoomId, 'ai_typing', {
        roomId: numericRoomId,
        seat_number: targetSeat.seat_number,
        character_name: String(typingRoleTitle).toLowerCase() === String(targetSeat.role_name).toLowerCase()
          ? typingRoleTitle
          : charName,
        role_name: typingRoleTitle,
        role_avatar: charAvatar,
        is_typing: true
      });
      entry.typingAnnounced = true;
    } catch {
      clearAiTimersForRoom(numericRoomId, targetSeat.seat_number);
      return;
    }

    if (!aiChatEnabled()) {
      entry.sendTimer = setTimeout(() => deliver(''), typingMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
      return;
    }

    const startedAt = Date.now();
    // The AI cast is told how much episode time is left so it can close the
    // story on schedule; a Master extension simply pushes the clock out.
    const endsMs = room.ends_at ? new Date(room.ends_at).getTime() : NaN;
    const minutesRemaining = Number.isFinite(endsMs)
      ? Math.max(0, Math.round((endsMs - Date.now()) / 60000))
      : null;
    let latestHistory = history;
    try {
      const limit = Math.max(5, Math.min(80, Number(cfg.aiChatContextMessages || 40)));
      latestHistory = db.prepare(`
        SELECT character_name_snapshot, role_name_snapshot, sender_type, masked_content
        FROM room_messages WHERE room_id = ? AND is_hidden = 0
        ORDER BY id DESC LIMIT ?
      `).all(numericRoomId, limit).reverse();
    } catch {
      latestHistory = history;
    }
    generateNpcDialogue({
      room,
      theme,
      seat: targetSeat,
      characterName: charName,
      mood: room.active_scene_mood,
      history: latestHistory,
      mode,
      triggerText,
      storyPremise: room.story_premise || '',
      chatMode: room.chat_mode || 'story',
      chatMood: room.chat_mood || 'normal',
      minutesRemaining,
      closing: minutesRemaining !== null && minutesRemaining <= 5
    }).then((dialogue) => {
      recordAiUsage(db, {
        userId: room.master_user_id,
        roomId: numericRoomId,
        kind: 'npc',
        durationMs: Date.now() - startedAt
      });
      if (entry.cancelled) return;
      const waitMs = Math.max(0, typingMs - (Date.now() - startedAt));
      entry.sendTimer = setTimeout(() => deliver(dialogue), waitMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
    }).catch(() => {
      if (entry.cancelled) return;
      entry.sendTimer = setTimeout(() => deliver(''), typingMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
    });
  }, readPauseMs + Math.max(0, delayOffsetMs));

  if (typeof entry.readTimer.unref === 'function') entry.readTimer.unref();
  pendingRoomTimers.set(timerKey, entry);

  return { targetSeatNumber: targetSeat.seat_number, delayMs: readPauseMs + typingMs + sendPauseMs + Math.max(0, delayOffsetMs) };
}

/**
 * Idle sweep: the AI cast waits for the human after it has spoken instead of
 * talking to itself. When the room goes quiet, the waiting character sends a
 * nudge (a prompt outside the chat feed) that asks the human to reply, and the
 * next human turn gives the AI fresh context to answer.
 */
// ---------------------------------------------------------------------------
// Auto-pilot
//
// A seated player can hand their character to the AI for a while. The AI then
// writes that character's lines in the player's own name, so the scene keeps
// moving while the player is away. The client shows a star after that name and
// anyone can open the cast card to read that Auto-pilot is on.
// ---------------------------------------------------------------------------

const autoPilotTurns = new Map(); // roomId -> turns since the player last spoke
const MAX_AUTO_PILOT_TURNS = 25;

export function resetAutoPilotTurns(roomId) {
  autoPilotTurns.delete(Number(roomId));
}

function autoPilotSeats(db, roomId) {
  try {
    return db.prepare(`
      SELECT * FROM room_seats
      WHERE room_id = ? AND auto_pilot = 1 AND user_id IS NOT NULL
        AND occupant_type IN ('master', 'participant')
        AND COALESCE(reply_enabled, 1) = 1
      ORDER BY seat_number ASC
    `).all(Number(roomId));
  } catch {
    return [];
  }
}

function autoPilotSpeakerName(seat) {
  const raw = String(seat.character_name_snapshot || '')
    .replace(/^AI:\s*/i, '')
    .replace(/^\*\s*/, '')
    .replace(/\s*\*$/, '')
    .trim();
  return raw || getDefaultAiPersonaName(seat.role_name, seat.seat_number);
}

function insertAutoPilotLine({ db, room, seat, text }) {
  const speakerName = autoPilotSpeakerName(seat);
  const roleTitle = seat.role_title || seat.role_name;
  const avatar = existingGeneratedAsset(seat.character_avatar_snapshot || seat.role_avatar);
  const senderType = seat.occupant_type === 'master' ? 'master' : 'participant';
  const maskedText = maskRoomText(db, text);
  const info = db.prepare(`
    INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content, is_auto_pilot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(room.id, seat.user_id, seat.character_id || null, senderType, speakerName, avatar, roleTitle, maskedText, text);
  db.prepare('UPDATE rooms SET story_locked = 1 WHERE id = ? AND story_locked = 0').run(room.id);
  return {
    id: Number(info.lastInsertRowid),
    room_id: Number(room.id),
    sender_user_id: seat.user_id,
    sender_character_id: seat.character_id || null,
    sender_type: senderType,
    character_name_snapshot: speakerName,
    character_avatar_snapshot: avatar,
    role_name_snapshot: roleTitle,
    content: maskedText,
    media: null,
    is_auto_pilot: 1,
    created_at: new Date().toISOString()
  };
}

/**
 * One Auto-pilot turn: the AI writes a line for the next away player, after a
 * human-like read and typing delay, and posts it in that player's name.
 */
export function scheduleAutoPilotReply({
  db,
  broadcastToRoom = () => {},
  roomId,
  triggerText = '',
  mode = 'reply',
  cfg = {}
}) {
  const numericRoomId = Number(roomId);
  if (hasPendingTimersForRoom(numericRoomId)) return null;

  let room, theme, seats, history;
  try {
    room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(numericRoomId);
    if (!isRoomLogicallyActive(room)) return null;
    seats = autoPilotSeats(db, numericRoomId);
    if (!seats.length) return null;
    const turns = autoPilotTurns.get(numericRoomId) || 0;
    if (turns >= MAX_AUTO_PILOT_TURNS) return null;
    theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    const limit = Math.max(5, Math.min(80, Number(cfg.aiChatContextMessages || 40)));
    history = db.prepare(`
      SELECT character_name_snapshot, role_name_snapshot, sender_type, masked_content
      FROM room_messages WHERE room_id = ? AND is_hidden = 0
      ORDER BY id DESC LIMIT ?
    `).all(numericRoomId, limit).reverse();
  } catch {
    return null;
  }

  const turns = autoPilotTurns.get(numericRoomId) || 0;
  const seat = seats[turns % seats.length];
  autoPilotTurns.set(numericRoomId, turns + 1);

  const charName = autoPilotSpeakerName(seat);
  const roleTitle = seat.role_title || seat.role_name;
  const avatar = existingGeneratedAsset(seat.character_avatar_snapshot || seat.role_avatar);
  const fallback = generateAiNpcLine({
    roleName: seat.role_name,
    themeSlug: theme?.slug,
    triggerText,
    recentAiLines: recentSpokenLines(db, numericRoomId, 12)
  });
  const { readPauseMs, typingMs } = computeHumanTypingDelayMs(fallback, {
    minMs: cfg.aiTypingMinMs,
    maxMs: cfg.aiTypingMaxMs
  });
  const sendPauseMs = Math.max(0, Number(cfg.aiSendPauseMs || 0));
  const timerKey = `${numericRoomId}:${seat.seat_number}`;
  const entry = {
    readTimer: null,
    sendTimer: null,
    cancelled: false,
    typingAnnounced: false,
    broadcast: broadcastToRoom,
    roomId: numericRoomId,
    seatNumber: seat.seat_number
  };

  const deliver = (generatedText) => {
    pendingRoomTimers.delete(timerKey);
    if (entry.cancelled) return;
    try {
      const freshRoom = db.prepare('SELECT * FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT * FROM room_seats WHERE id = ?').get(seat.id);
      if (!isRoomLogicallyActive(freshRoom) || !freshSeat || Number(freshSeat.auto_pilot || 0) !== 1 || Number(freshSeat.reply_enabled ?? 1) === 0) {
        broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, seat_number: seat.seat_number, is_typing: false });
        return;
      }
      let finalText = String(generatedText || '').trim().slice(0, 500) || fallback;
      const usedLines = recentSpokenLines(db, numericRoomId, 15);
      if (usedLines.some((line) => sameLine(line, finalText))) {
        const retryLine = generateAiNpcLine({
          roleName: freshSeat.role_name,
          themeSlug: theme?.slug,
          triggerText,
          recentAiLines: usedLines
        });
        if (!retryLine || usedLines.some((line) => sameLine(line, retryLine))) {
          broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, seat_number: seat.seat_number, is_typing: false });
          return;
        }
        finalText = retryLine;
      }
      const publicMsg = insertAutoPilotLine({ db, room: freshRoom, seat: freshSeat, text: finalText });
      broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, seat_number: seat.seat_number, is_typing: false });
      broadcastToRoom(numericRoomId, 'new_message', publicMsg);
    } catch {
      // Ignore if the DB closed during shutdown/tests.
    }
  };

  entry.readTimer = setTimeout(() => {
    if (entry.cancelled) return;
    try {
      const freshRoom = db.prepare('SELECT status, ends_at FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT auto_pilot, reply_enabled FROM room_seats WHERE id = ?').get(seat.id);
      if (!isRoomLogicallyActive(freshRoom) || Number(freshSeat?.auto_pilot || 0) !== 1 || Number(freshSeat?.reply_enabled ?? 1) === 0) {
        clearAiTimersForRoom(numericRoomId, seat.seat_number);
        return;
      }
      broadcastToRoom(numericRoomId, 'ai_typing', {
        roomId: numericRoomId,
        seat_number: seat.seat_number,
        character_name: charName,
        role_name: roleTitle,
        role_avatar: avatar,
        auto_pilot: true,
        is_typing: true
      });
      entry.typingAnnounced = true;
    } catch {
      clearAiTimersForRoom(numericRoomId, seat.seat_number);
      return;
    }

    if (!aiChatEnabled()) {
      entry.sendTimer = setTimeout(() => deliver(''), typingMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
      return;
    }

    generateNpcDialogue({
      room,
      theme,
      seat,
      characterName: charName,
      mood: room.active_scene_mood,
      history,
      mode,
      triggerText,
      storyPremise: room.story_premise || '',
      chatMode: room.chat_mode || 'story',
      chatMood: room.chat_mood || 'normal',
      minutesRemaining: null,
      autoPilot: true
    }).then((dialogue) => {
      if (entry.cancelled) return;
      entry.sendTimer = setTimeout(() => deliver(dialogue), typingMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
    }).catch(() => {
      if (entry.cancelled) return;
      entry.sendTimer = setTimeout(() => deliver(''), typingMs + sendPauseMs);
      if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
    });
  }, readPauseMs);

  if (typeof entry.readTimer.unref === 'function') entry.readTimer.unref();
  pendingRoomTimers.set(timerKey, entry);
  return { targetSeatNumber: seat.seat_number, delayMs: readPauseMs + typingMs + sendPauseMs };
}

/**
 * Quiet-room sweep for Auto-pilot seats: when nobody has spoken for a few
 * seconds, the next away player's character takes a turn and the scene moves.
 */
export function sweepAutoPilotRooms({ db, broadcastToRoom = () => {}, cfg = {} } = {}) {
  const gapSeconds = Math.max(20, Number(cfg.autoPilotGapSeconds || 40));
  let rooms = [];
  try {
    rooms = db.prepare(`
      SELECT DISTINCT r.id FROM rooms r
      JOIN room_seats s ON s.room_id = r.id
      WHERE r.status = 'live' AND s.auto_pilot = 1 AND s.user_id IS NOT NULL
        AND COALESCE(s.reply_enabled, 1) = 1
    `).all();
  } catch {
    return 0;
  }
  let scheduled = 0;
  for (const row of rooms) {
    const roomId = Number(row.id);
    if (hasPendingTimersForRoom(roomId)) continue;
    try {
      const last = db.prepare('SELECT created_at FROM room_messages WHERE room_id = ? AND is_hidden = 0 ORDER BY id DESC LIMIT 1').get(roomId);
      const raw = String(last?.created_at || '').trim();
      const lastMs = raw ? Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`) : 0;
      if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < gapSeconds * 1000) continue;
      if (scheduleAutoPilotReply({ db, broadcastToRoom, roomId, mode: 'idle', cfg })) scheduled += 1;
    } catch {
      // One broken room must not stop the sweep for the others.
    }
  }
  return scheduled;
}

export function sweepAiIdleRooms({ db, broadcastToRoom = () => {}, cfg = {} } = {}) {
  // A character checks in after a few quiet minutes, not after every line. The
  // cast reads the room so the line fits the conversation so far.
  const idleSeconds = Math.max(60, Number(cfg.aiPresenceSeconds || 240));
  let rooms = [];
  try {
    rooms = db.prepare("SELECT id FROM rooms WHERE status = 'live'").all();
  } catch {
    return 0;
  }

  let scheduled = 0;
  for (const row of rooms) {
    const roomId = Number(row.id);
    if (hasPendingTimersForRoom(roomId)) continue;
    if ((idleCounts.get(roomId) || 0) >= MAX_IDLE_AI_TURNS) continue;
    try {
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!isRoomLogicallyActive(room)) continue;
      if (Number(room.ai_cast_enabled ?? 1) === 0) continue;
      const aiSeats = db.prepare("SELECT id FROM room_seats WHERE room_id = ? AND occupant_type = 'ai_npc' AND COALESCE(reply_enabled, 1) = 1").all(roomId);
      // Only a seat the Master gave to an AI character takes a turn.
      if (!aiSeats.length) continue;

      const last = db.prepare('SELECT created_at, sender_type FROM room_messages WHERE room_id = ? ORDER BY id DESC LIMIT 1').get(roomId);
      const raw = String(last?.created_at || '').trim();
      const lastMs = raw ? Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`) : 0;
      if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < idleSeconds * 1000) continue;
      // Only nudge once the AI has had its say: the room waits on a human line.
      if (last?.sender_type === 'ai_npc') {
        const waitingSeat = db
          .prepare("SELECT * FROM room_seats WHERE room_id = ? AND occupant_type = 'ai_npc' AND COALESCE(reply_enabled, 1) = 1 ORDER BY seat_number ASC LIMIT 1")
          .get(roomId);
        idleCounts.set(roomId, (idleCounts.get(roomId) || 0) + 1);
        broadcastToRoom(roomId, 'ai_nudge', {
          roomId,
          seat_number: waitingSeat?.seat_number ?? null,
          role_name: waitingSeat?.role_title || waitingSeat?.role_name || '',
          character_name: waitingSeat?.character_name_snapshot
            || (waitingSeat ? getDefaultAiPersonaName(waitingSeat.role_name, waitingSeat.seat_number) : ''),
          waiting_since: raw || null
        });
        scheduled += 1;
        continue;
      }

      idleCounts.set(roomId, (idleCounts.get(roomId) || 0) + 1);
      // A quiet room gets one short presence line from a character, so the
      // story does not stall while nobody asks the cast anything.
      scheduleAiNpcReply({ db, broadcastToRoom, roomId, mode: 'presence', cfg });
      scheduled += 1;
    } catch {
      // One broken room must not stop the sweep for the others.
    }
  }
  return scheduled;
}
