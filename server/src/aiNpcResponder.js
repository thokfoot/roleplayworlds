/**
 * Human-paced AI Character responder & typing scheduler for Live Story Rooms.
 * Active AI NPC seats read the latest conversation turn, show a realistic typing indicator,
 * and reply after human-like reading + typing latency.
 */

const pendingRoomTimers = new Map(); // roomId -> { readTimer, sendTimer }

function isRoomLogicallyActive(room) {
  if (!room || room.status !== 'live') return false;
  if (!room.ends_at) return true;
  const endTime = new Date(room.ends_at).getTime();
  return Number.isNaN(endTime) || endTime > Date.now();
}

export function clearAiTimersForRoom(roomId) {
  const key = Number(roomId);
  const entry = pendingRoomTimers.get(key);
  if (!entry) return;
  if (entry.readTimer) clearTimeout(entry.readTimer);
  if (entry.sendTimer) clearTimeout(entry.sendTimer);
  pendingRoomTimers.delete(key);
}

export function computeHumanTypingDelayMs(text, { minMs = 2200, maxMs = 5200 } = {}) {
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

export function getDefaultAiPersonaName(roleName, seatNumber = 2) {
  const key = getRoleKey(roleName);
  if (key !== 'generic' && DEFAULT_AI_PERSONA_NAMES[key]) {
    return DEFAULT_AI_PERSONA_NAMES[key];
  }
  const pool = ['Sumit', 'Riya', 'Aarav', 'Kavita', 'Nikhil', 'Pooja'];
  return pool[Math.abs(Number(seatNumber || 0)) % pool.length];
}

function pickUnique(candidates, recentLines = []) {
  const recentSet = new Set((recentLines || []).map((line) => String(line || '').trim()));
  const fresh = candidates.filter((line) => !recentSet.has(line.trim()));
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
        'Mujhe lagta hai is lifafe ka connection pichle station wali call se zaroor hai.'
      ]
    };
    return pickUnique(letterPool[key] || letterPool.generic, recentAiLines);
  }

  if (/\b(chai|tea|coffee|garam|thanda|baarish|rain|barish)\b/.test(text)) {
    const moodPool = [
      'Itni tez baarish mein bahar platform bhi sunsan pada hai... ek cup garam chai toh banti hai.',
      'Chai ki bhaap mein bhi aaj kuch ajeeb tension mehsoos ho rahi hai, kisi ne abhi tak poora sach nahi bola.',
      'Baarish aur tez ho gayi hai, lagta hai signal clear hone mein aur waqt lagega.'
    ];
    return pickUnique(moodPool, recentAiLines);
  }

  if (/\b(sach|jhoot|secret|raaz|lie|truth|hide|chhupa)\b/.test(text)) {
    const secretPool = [
      'Sach bolna hota toh koi itni raat ko akele safar nahi karta... par shuruat tum karo toh main bhi bolunga.',
      'Har kisi ka ek chhota sa raaz hai is room mein, bas pehla patta kaun kholega yeh dekhna hai.',
      'Agar sab sach saamne aa gaya toh shayad kisi ko agle station par hi utarna pad jaye.'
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
        `Hi! Main ${roleName} bol raha hoon — lagta hai tum bhi wahi notice kar rahe ho jo maine abhi dekha.`
      ]
    };
    return pickUnique(greetPool[key] || greetPool.generic, recentAiLines);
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
        'Hmm, mujhe bhi yahi doubt ho raha hai... shayad agle 5 minute mein sab clear ho jayega.'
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
      'Main agree karta hoon, par is scene mein ek aur twist aana abhi baaki hai.'
    ]
  };

  return pickUnique(byRoleFallback[key] || byRoleFallback.generic, recentAiLines);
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
  clearAiTimersForRoom(numericRoomId);

  let aiSeats = [];
  let room = null;
  let theme = null;
  try {
    room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(numericRoomId);
    if (!isRoomLogicallyActive(room)) return null;
    theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    aiSeats = db
      .prepare("SELECT * FROM room_seats WHERE room_id = ? AND occupant_type = 'ai_npc' ORDER BY seat_number ASC")
      .all(numericRoomId);
  } catch {
    return null;
  }

  if (!aiSeats.length) return null;

  // Pick which AI seat responds: explicit preferred seat, mentioned role keyword, or least-recent AI speaker
  let targetSeat = preferredSeatNumber
    ? aiSeats.find((s) => s.seat_number === Number(preferredSeatNumber))
    : null;

  if (!targetSeat && triggerText) {
    const lowerTrigger = triggerText.toLowerCase();
    targetSeat = aiSeats.find((s) => lowerTrigger.includes(s.role_name.toLowerCase().split(/[\s/]+/)[0]));
  }

  if (!targetSeat) {
    const lastAiMsg = db
      .prepare("SELECT role_name_snapshot FROM room_messages WHERE room_id = ? AND sender_type = 'ai_npc' ORDER BY id DESC LIMIT 1")
      .get(numericRoomId);
    targetSeat = aiSeats.find((s) => s.role_name !== lastAiMsg?.role_name_snapshot) || aiSeats[0];
  }

  const recentAiLines = db
    .prepare("SELECT masked_content FROM room_messages WHERE room_id = ? AND sender_type = 'ai_npc' ORDER BY id DESC LIMIT 8")
    .all(numericRoomId)
    .map((r) => r.masked_content);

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
  const charAvatar = targetSeat.character_avatar_snapshot || targetSeat.role_avatar;

  const entry = { readTimer: null, sendTimer: null };

  entry.readTimer = setTimeout(() => {
    try {
      const freshRoom = db.prepare('SELECT status, ends_at FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT occupant_type FROM room_seats WHERE id = ?').get(targetSeat.id);
      if (!isRoomLogicallyActive(freshRoom) || freshSeat?.occupant_type !== 'ai_npc') {
        clearAiTimersForRoom(numericRoomId);
        return;
      }

      broadcastToRoom(numericRoomId, 'ai_typing', {
        roomId: numericRoomId,
        seat_number: targetSeat.seat_number,
        character_name: charName,
        role_name: targetSeat.role_name,
        role_avatar: charAvatar,
        is_typing: true
      });
    } catch {
      clearAiTimersForRoom(numericRoomId);
    }
  }, readPauseMs);

  entry.sendTimer = setTimeout(() => {
    pendingRoomTimers.delete(numericRoomId);
    try {
      const freshRoom = db.prepare('SELECT status, ends_at FROM rooms WHERE id = ?').get(numericRoomId);
      const freshSeat = db.prepare('SELECT * FROM room_seats WHERE id = ?').get(targetSeat.id);
    if (!isRoomLogicallyActive(freshRoom) || !freshSeat || freshSeat.occupant_type !== 'ai_npc') {
        broadcastToRoom(numericRoomId, 'ai_typing', { roomId: numericRoomId, is_typing: false });
        return;
      }

      const info = db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
        VALUES (?, NULL, NULL, 'ai_npc', ?, ?, ?, ?, ?)
      `).run(numericRoomId, charName, charAvatar, freshSeat.role_name, replyText, replyText);

      const publicMsg = {
        id: Number(info.lastInsertRowid),
        room_id: numericRoomId,
        sender_user_id: null,
        sender_character_id: null,
        sender_type: 'ai_npc',
        character_name_snapshot: charName,
        character_avatar_snapshot: charAvatar,
        role_name_snapshot: freshSeat.role_name,
        content: replyText,
        media: null,
        created_at: new Date().toISOString()
      };

      broadcastToRoom(numericRoomId, 'ai_typing', {
        roomId: numericRoomId,
        seat_number: freshSeat.seat_number,
        is_typing: false
      });
      broadcastToRoom(numericRoomId, 'new_message', publicMsg);
    } catch {
      // Ignore if DB closed during shutdown/tests
    }
  }, readPauseMs + typingMs);

  if (typeof entry.readTimer.unref === 'function') entry.readTimer.unref();
  if (typeof entry.sendTimer.unref === 'function') entry.sendTimer.unref();
  pendingRoomTimers.set(numericRoomId, entry);

  return { targetSeatNumber: targetSeat.seat_number, delayMs: readPauseMs + typingMs };
}
