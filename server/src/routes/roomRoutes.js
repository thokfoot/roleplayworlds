import express from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { clearAiTimersForRoom, generateAiNpcLine, getDefaultAiPersonaName, resetAutoPilotTurns, scheduleAiNpcReply, scheduleAutoPilotReply } from '../aiNpcResponder.js';
import { CHAT_MOODS, normalizeChatMood } from '../chatMoods.js';
import { getActiveRoomPass } from '../db.js';
import { hasFullAccessPass } from '../accessPasses.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { buildEpisodeRecap, expireElapsedRooms, isRoomExpired } from '../roomExpiry.js';
import { applyWordMasking } from '../wordMasker.js';
import { normalizeLanguageCode, TRANSLATABLE_LANGUAGES } from '../language.js';
import { resolveThemeVisuals } from '../themeVisuals.js';
import { getRoomContentAccess } from '../roomAccess.js';
import { requestGoogleTranslations } from '../googleTranslation.js';
import { freshOpeningLine, freshPremise, publicStoryOptions, resolveStory, storiesForTheme } from '../storyVariants.js';
import { recordAiUsage } from '../usageTracking.js';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';
import { aiChatEnabled, generateNpcDialogue, generateStoryIdea, generateStoryOpening, generateStorySummary } from '../aiChat.js';
import { existingGeneratedAsset } from '../publicAssets.js';
import { castPriceForUser, verifiedGirlCastPrice } from '../verifiedGirls.js';
import { chargeTrialEntry, trialBalance } from '../trialWallet.js';
import { assignedRoleGender, correctNameForRole, roleGenderFromText } from '../genderNames.js';

// The recap follows the reader's interface language, not the transcript: a
// Hindi reader gets Devanagari even when the cast is typing Roman Hindi.
function summaryTargetLanguage(value) {
  const code = normalizeLanguageCode(value);
  if (!code) return '';
  const base = code.split('-')[0].toLowerCase();
  return TRANSLATABLE_LANGUAGES.includes(base) ? base : '';
}

export function createRoomRoutes(db, { requireAuth, optionalAuth, requireRole, broadcastToRoom, broadcastToUsers = () => {}, monetizationEnabled = false }) {
  const router = express.Router();

  const messageAccountLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => `msg:user:${req.user?.id || getClientIp(req)}`,
    message: 'You are sending messages too quickly. Please wait a moment.'
  });
  const messageIpLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => `msg:ip:${getClientIp(req)}`,
    message: 'Too many room messages from this IP. Please slow down.'
  });
  const translationAccountLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 20,
    keyGenerator: (req) => `translation:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many translation requests. Please wait a moment.'
  });
  const translationIpLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => `translation:ip:${getClientIp(req)}`,
    message: 'Too many translation requests from this IP. Please wait a moment.'
  });
  const storySummaryLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 12,
    keyGenerator: (req) => `room-summary:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many summary requests. Please wait a moment.'
  });
  // A roleplay room can spend AI calls (episode plan, opening beat, NPC lines),
  // so creation is throttled per Master while a provider is configured. Tests
  // and offline installs run with the provider off and are never limited here.
  const aiChatConfigured = Boolean(
    config.aiChatProvider
    && config.aiChatProvider !== 'off'
    && config.aiChatEndpoint
  );
  const aiRoomCreateLimiter = createRateLimiter({
    db,
    windowMs: 10 * 60 * 1000,
    max: 8,
    keyGenerator: (req) => `room-ai-create:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many new story rooms in a short time. Please wait a few minutes.'
  });
  // Recaps cost an AI call, so keep the last one per room until a new line lands.
  const storySummaryCache = new Map();

  function transcriptFallbackSummary(history) {
    const spoken = history.filter((m) => m.sender_type !== 'system' && String(m.masked_content || '').trim());
    if (!spoken.length) return '';
    const picked = spoken.length > 4 ? [spoken[0], ...spoken.slice(-3)] : spoken;
    return picked
      .map((m) => `${m.character_name_snapshot || 'Cast'}: ${String(m.masked_content || '').replace(/\s+/g, ' ').trim().slice(0, 240)}`)
      .join('\n')
      .slice(0, 1800);
  }

  // Storefront copy the app already translates for its own UI (chat lines, room
  // recap) is rewritten here too, so every line a reader sees follows the
  // language they picked instead of the language the cast happens to type in.
  async function translateToLanguage(text, language) {
    const trimmed = String(text || '').trim();
    if (!trimmed || !language) return '';
    try {
      const [translated] = await requestGoogleTranslations([trimmed], language, config.googleTranslateApiKey);
      if (translated && translated !== trimmed) return translated;
      // Roman Hindi is detected as Hindi and handed back unchanged, so ask again
      // with an English source to get Devanagari.
      if (language === 'hi') {
        const [forced] = await requestGoogleTranslations(
          [trimmed],
          'hi',
          config.googleTranslateApiKey,
          globalThis.fetch,
          { source: 'en' }
        );
        if (forced) return forced;
      }
      return translated || '';
    } catch {
      return '';
    }
  }

  function getLiveRoomOrRespond(roomId, res) {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room || isRoomExpired(room)) {
      if (room) expireElapsedRooms(db, broadcastToRoom);
      res.status(410).json({ error: 'Live room not found or episode has ended.' });
      return null;
    }
    return room;
  }

  // Ended episodes stay open to every viewer, so translation also works after
  // the room closes. A live room that ran out of time is expired first.
  function getRoomForTranslationOrRespond(roomId, res) {
    let room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return null;
    }
    if (room.status === 'live' && isRoomExpired(room)) {
      expireElapsedRooms(db, broadcastToRoom);
      room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    }
    return room;
  }

  function mayTranslateRoom(room, user) {
    if (room.status === 'ended') return true;
    return Boolean(user && getRoomContentAccess(db, room, user.id).allowed);
  }

  function stripPersonaName(value) {
    return String(value || '').replace(/\s*\(Persona\s*\d+\)\s*$/i, '').trim();
  }

  // A story seat belongs to its pre-decided character. A custom name typed by
  // the player is kept, but a default passport label like "Rohan (Persona 1)"
  // never reaches the story or the AI cast.
  function resolveCastJoinName(room, seat, user, character, requestedName) {
    const raw = String(requestedName || '').trim().slice(0, 40);
    const isRoleplay = (room.primary_genre || 'roleplay') !== 'discussion';
    const looksLikePersona = /\(Persona\s*\d+\)\s*$/i.test(raw);
    const usableCustom = raw.length >= 2 && !looksLikePersona;
    let name = '';
    if (usableCustom) name = raw;
    else if (isRoleplay) name = seat?.role_name || seat?.role_title || '';
    else name = stripPersonaName(character?.name) || stripPersonaName(user?.display_name) || '';
    if (name.length < 2) name = seat?.role_name || stripPersonaName(user?.display_name) || 'Guest';
    return correctNameForRole(name, seat?.role_gender, seat?.role_name) || name;
  }

  function pendingRequesterIds(roomId) {
    const ids = new Set();
    for (const row of db.prepare("SELECT user_id FROM room_cast_requests WHERE room_id = ? AND status = 'pending'").all(roomId)) {
      ids.add(Number(row.user_id));
    }
    for (const row of db.prepare("SELECT user_id FROM room_spectators WHERE room_id = ? AND status = 'pending_approval'").all(roomId)) {
      ids.add(Number(row.user_id));
    }
    return ids;
  }

  function getRoomSummary(room) {
    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    const master = db.prepare('SELECT id, username, display_name, avatar_url, payout_kyc_status FROM users WHERE id = ?').get(room.master_user_id);
    const playerBySeat = new Map(
      db.prepare(`
        SELECT rs.seat_number, u.username, u.display_name
        FROM room_seats rs
        JOIN users u ON u.id = rs.user_id
        WHERE rs.room_id = ?
      `).all(room.id).map((row) => [row.seat_number, row])
    );
    const seats = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(room.id)
      .map((seat) => {
        const player = playerBySeat.get(seat.seat_number) || null;
        return {
          ...seat,
          player_username: player ? player.username : null,
          player_display_name: player ? player.display_name : null,
          role_avatar: existingGeneratedAsset(seat.role_avatar),
          character_avatar_snapshot: existingGeneratedAsset(seat.character_avatar_snapshot)
        };
      });
    const spectatorCount = db.prepare("SELECT COUNT(*) AS count FROM room_spectators WHERE room_id = ? AND status IN ('preview','paid')").get(room.id).count;
    // Every run of the same story is a fresh playthrough. A custom title writes
    // a brand-new episode (its own title) for each run, so it counts on its own
    // instead of inheriting the world's total.
    const storyIdentity = String(room.story_title || '').trim();
    const storyRun = storyIdentity
      ? db.prepare('SELECT COUNT(*) AS count FROM rooms WHERE theme_id = ? AND story_title = ? AND id <= ?')
        .get(room.theme_id, storyIdentity, room.id).count
      : db.prepare(`
          SELECT COUNT(*) AS count FROM rooms
          WHERE theme_id = ? AND COALESCE(story_key, 'main') = ? AND id <= ?
        `).get(room.theme_id, room.story_key || 'main', room.id).count;
    const occupiedParticipantSeats = seats.filter((s) => s.seat_number > 1 && s.occupant_type === 'participant').length;

    return {
      ...room,
      theme: theme
        ? {
            id: theme.id,
            slug: theme.slug,
            title: theme.title,
            category: theme.category,
            genre: theme.subgenre || theme.genre || '',
            subgenre: theme.subgenre || theme.genre || '',
            primary_genre: theme.primary_genre || 'roleplay',
            is_system: Boolean(theme.is_system),
            thumbnail_url: theme.is_system ? '' : existingGeneratedAsset(resolveThemeVisuals(theme).thumbnail_url),
            background_url: theme.is_system ? '' : existingGeneratedAsset(resolveThemeVisuals(theme).background_url),
            language_code: theme.language_code ?? null,
            backdrop_gradient: theme.backdrop_gradient,
            ambient_label: theme.ambient_label,
            polls: JSON.parse(theme.polls_json || '[]')
          }
        : null,
      master: master
        ? {
            id: master.id,
            username: master.username,
            display_name: master.display_name,
            avatar_url: master.avatar_url,
            verified_creator: master.payout_kyc_status === 'approved'
          }
        : null,
      seats,
      occupied_participant_seats: occupiedParticipantSeats,
      spectator_count: spectatorCount,
      // Verified Girls pay half of the Master's cast price, so the client can
      // show the real ticket every viewer would be charged.
      verified_girl_cast_price_inr: verifiedGirlCastPrice(room.cast_price_inr),
      story_run: Number(storyRun || 1),
      ai_cast_enabled: Number(room.ai_cast_enabled ?? 1) === 1,
      seat_capacity: Number(room.capacity || 6),
      cast_capacity: Math.max(1, Number(room.capacity || 6) - 1),
      room_type: room.room_type || 'live',
      topic: room.topic || room.description || '',
      scheduled_start_at: room.scheduled_start_at || null,
      has_started: !room.scheduled_start_at || new Date(room.scheduled_start_at).getTime() <= Date.now()
    };
  }

  router.get('/', optionalAuth, (req, res) => {
    expireElapsedRooms(db, broadcastToRoom);
    const statusFilter = req.query.status === 'ended' ? 'ended' : 'live';
    const genreFilter = ['discussion', 'roleplay'].includes(String(req.query.primary_genre || ''))
      ? String(req.query.primary_genre)
      : '';
    if (statusFilter === 'ended') {
      // Ended chats can be filtered by date (from / to, YYYY-MM-DD).
      // Without a date range the list stays short: latest 40 only.
      const datePattern = /^\d{4}-\d{2}-\d{2}$/;
      const from = datePattern.test(String(req.query.from || '')) ? String(req.query.from) : '';
      const to = datePattern.test(String(req.query.to || '')) ? String(req.query.to) : '';
      const clauses = ["status = 'ended'"];
      const params = [];
      if (genreFilter) {
        clauses.push('primary_genre = ?');
        params.push(genreFilter);
      }
      if (from) {
        clauses.push('date(COALESCE(ended_at, started_at)) >= date(?)');
        params.push(from);
      }
      if (to) {
        clauses.push('date(COALESCE(ended_at, started_at)) <= date(?)');
        params.push(to);
      }
      const limit = from || to ? 300 : 40;
      const endedRooms = db.prepare(`SELECT * FROM rooms WHERE ${clauses.join(' AND ')} ORDER BY COALESCE(ended_at, started_at) DESC, id DESC LIMIT ${limit}`).all(...params);
      return res.json({ rooms: endedRooms.map(getRoomSummary) });
    }
    const rooms = genreFilter
      ? db.prepare("SELECT * FROM rooms WHERE status = ? AND primary_genre = ? ORDER BY COALESCE(is_always_on, 0) DESC, id DESC LIMIT 40").all(statusFilter, genreFilter)
      : db.prepare("SELECT * FROM rooms WHERE status = ? ORDER BY COALESCE(is_always_on, 0) DESC, id DESC LIMIT 40").all(statusFilter);
    return res.json({ rooms: rooms.map(getRoomSummary) });
  });

  router.post('/', requireAuth, (req, res, next) => (aiChatConfigured ? aiRoomCreateLimiter(req, res, next) : next()), requireRole('master', 'admin'), async (req, res, next) => {
    expireElapsedRooms(db, broadcastToRoom);
    // Enforce: 1 Master = 1 Live Room at a time. The owner admin can run
    // several live rooms and the always-on room together.
    const isAdminCreator = req.user.role === 'admin';
    if (!isAdminCreator) {
      const existingLive = db.prepare("SELECT id, code, title FROM rooms WHERE master_user_id = ? AND status = 'live'").get(req.user.id);
      if (existingLive) {
        return res.status(409).json({
          error: `You already have a live room (${existingLive.code}: ${existingLive.title}). End it before starting a new one.`
        });
      }
    }

    // Two primary genres. Discussion is Master-defined: no theme, no casting.
    // Roleplay always opens inside one of the curated story worlds.
    const primaryGenre = req.body.primary_genre === 'discussion' ? 'discussion' : 'roleplay';
    const requestedTopic = String(req.body.topic || '').trim().slice(0, 250);
    let theme;
    if (primaryGenre === 'discussion') {
      theme = db.prepare("SELECT * FROM themes WHERE slug = 'discussion' AND is_system = 1").get();
      if (!theme) {
        return res.status(500).json({ error: 'Discussion rooms are not configured on this server.' });
      }
      if (!requestedTopic) {
        return res.status(400).json({ error: 'A Discussion room needs a topic.' });
      }
    } else {
      const themeId = Number(req.body.theme_id);
      theme = db.prepare('SELECT * FROM themes WHERE id = ? AND is_system = 0').get(themeId);
      if (!theme) {
        return res.status(400).json({ error: 'Valid theme_id is required for a Roleplay room.' });
      }
    }

    // A title hosts several stories. When the Master does not pick one, the room
    // moves to the next story under that title, so starting the same topic again
    // never replays the same plot. A story_key still wins when the client sends
    // one explicitly.
    let story = null;
    const requestedStoryKey = primaryGenre === 'roleplay' ? String(req.body.story_key || '').trim() : '';
    const storyOptions = primaryGenre === 'roleplay' ? storiesForTheme(theme) : [];
    if (primaryGenre === 'roleplay') {
      if (requestedStoryKey) {
        story = resolveStory(theme, requestedStoryKey);
      } else {
        const lastStoryKey = db.prepare(`
          SELECT COALESCE(story_key, 'main') AS key FROM rooms
          WHERE theme_id = ? AND primary_genre = 'roleplay'
          ORDER BY id DESC LIMIT 1
        `).get(theme.id)?.key;
        const lastIndex = storyOptions.findIndex((option) => option.key === lastStoryKey);
        story = storyOptions[(lastIndex + 1) % storyOptions.length] || null;
      }
    }
    if (primaryGenre === 'roleplay' && !story) {
      return res.status(400).json({ error: 'This story title has no playable story.' });
    }
    const chatMode = primaryGenre === 'roleplay' && req.body.chat_mode === 'intimate' ? 'intimate' : 'story';

    const duration = Number(req.body.duration_minutes);
    if (![20, 30, 40].includes(duration)) {
      return res.status(400).json({ error: 'Duration must be 20, 30, or 40 minutes.' });
    }

    const fallbackTitle = primaryGenre === 'discussion' ? requestedTopic.slice(0, 80) : theme.title;
    const title = String(req.body.title || fallbackTitle).trim().slice(0, 80);
    const topic = requestedTopic;
    const description = String(req.body.description || topic || theme.description).trim().slice(0, 250);
    const castPrice = Math.max(0, Math.min(999, Number(req.body.cast_price_inr ?? 49)));
    // AI cast is on unless the Master turns it off before launching. A discussion
    // group uses the same switch for its AI co-host, so the talk never stalls.
    const aiCastEnabled = req.body.ai_cast_enabled === undefined ? true : Boolean(req.body.ai_cast_enabled);
    const spectatorPrice = Math.max(0, Math.min(499, Number(req.body.spectator_price_inr ?? 19)));
    const spectatorAccess = req.body.spectator_access === 'approval_only' ? 'approval_only' : 'open_preview';
    const spectatorsEnabled = [false, 0, '0', 'false'].includes(req.body.spectators_enabled) ? 0 : 1;
    const roomType = req.body.room_type === 'scheduled' ? 'scheduled' : 'live';
    // One host + up to five cast seats: capacity counts the whole room, so 2 is
    // a private duet and 6 is the full six-seat stage.
    const capacity = Math.max(2, Math.min(6, Number(req.body.capacity) || 6));
    // The Master picks which cast seats an AI character plays before launch.
    // `undefined` keeps the old behaviour (one AI joins on the first beat); an
    // empty list means the cast starts with no AI seat at all.
    const requestedAiSeats = Array.isArray(req.body.ai_seat_numbers)
      ? new Set(
        req.body.ai_seat_numbers
          .map(Number)
          .filter((seat) => Number.isInteger(seat) && seat >= 2 && seat <= capacity)
      )
      : null;

    let scheduledStartAt = null;
    if (roomType === 'scheduled') {
      const startsMs = new Date(String(req.body.scheduled_start_at || '')).getTime();
      if (Number.isNaN(startsMs)) {
        return res.status(400).json({ error: 'A scheduled room needs a valid scheduled_start_at date/time.' });
      }
      if (startsMs < Date.now() + 60 * 1000) {
        return res.status(400).json({ error: 'The scheduled start time must be at least a minute in the future.' });
      }
      if (startsMs > Date.now() + 14 * 24 * 60 * 60 * 1000) {
        return res.status(400).json({ error: 'Rooms can be scheduled at most 14 days ahead.' });
      }
      scheduledStartAt = new Date(startsMs).toISOString();
    }

    const requestedLanguage = req.body.language_code == null ? '' : String(req.body.language_code).trim();
    const requestedLanguageCode = requestedLanguage ? normalizeLanguageCode(requestedLanguage) : null;
    if (requestedLanguage && !requestedLanguageCode) {
      return res.status(400).json({ error: 'language_code must be an ISO 639-1 code such as en or hi.' });
    }
    // Episode language lives on the room, not the theme: the same story may be
    // hosted in another language. An unset value inherits the story language, and
    // a story with no confirmed language leaves the room language unknown (NULL).
    const roomLanguageCode = requestedLanguageCode ?? theme.language_code ?? null;

    let resolvedRoles = [];
    if (primaryGenre === 'roleplay') {
      const themeRoles = JSON.parse(theme.roles_json || '[]');
      const customRoles = Array.isArray(req.body.roles) && [5, 6].includes(req.body.roles.length) ? req.body.roles : themeRoles;
      const requestedRoleGenders = Array.isArray(req.body.role_genders) ? req.body.role_genders : [];
      if (customRoles.length < 5 || customRoles.length > 6) {
        return res.status(400).json({ error: 'A story needs 5 or 6 unique participant roles.' });
      }
      resolvedRoles = customRoles.map((role, idx) => {
        const rawGender = (typeof role === 'object' && role ? role.gender : undefined) ?? requestedRoleGenders[idx];
        const roleName = typeof role === 'string'
          ? role.trim()
          : String(role?.name || role?.role || `Role ${idx + 1}`).trim();
        const roleTitle = typeof role === 'object' && role
          ? String(role.role || role.title || role.name || `Role ${idx + 1}`).trim()
          : roleName;
        // Every role has a fixed gender: the explicit pick, corrected when it
        // fights the role's own words ("Runaway Groom" stays male), else the
        // role word, the character name, and the usual alternating default.
        // Only a wildcard guest stays open to both genders.
        const roleGender = assignedRoleGender({ gender: rawGender, name: roleName, title: roleTitle || roleName }, idx);
        return {
          name: roleName,
          title: roleTitle || roleName,
          avatar: typeof role === 'object' && role ? role.avatar : '',
          gender: roleGender
        };
      });
      const normalizedRoleNames = resolvedRoles.map((role) => role.name.toLowerCase());
      if (resolvedRoles.some((role) => !role.name) || new Set(normalizedRoleNames).size !== resolvedRoles.length) {
        return res.status(400).json({ error: 'A story needs 5 or 6 unique participant roles.' });
      }
    }

    // A legacy custom story may still store five roles: a story room always
    // seats six equal characters, so it gains one wildcard guest.
    if (resolvedRoles.length === 5) {
      resolvedRoles.push({
        name: 'Mystery Guest',
        role: 'Wildcard Guest',
        avatar: '/generated/characters/mystery-guest.jpg?v=1',
        gender: 'any'
      });
    }
    const roomCapacity = capacity;

    // Every run under the same title opens differently: the AI writes a fresh
    // opening beat, shown the previous openings of this title (all its stories)
    // so it cannot repeat them. The authored line stays as the fallback when the
    // provider is off, rotated by the title's run number.
    let openingText = primaryGenre === 'discussion' ? topic : (story?.opening || theme.opening_prompt);
    let openingAiMs = 0;
    if (primaryGenre === 'roleplay' && story) {
      const openingStartedAt = Date.now();
      let previousOpenings = [];
      let runNumber = 1;
      try {
        previousOpenings = db.prepare(`
          SELECT m.masked_content FROM room_messages m
          JOIN rooms r ON r.id = m.room_id
          WHERE r.theme_id = ? AND m.sender_type = 'master'
          ORDER BY m.id DESC LIMIT 4
        `).all(theme.id).map((row) => row.masked_content);
        const priorRuns = db.prepare(`
          SELECT COUNT(*) AS count FROM rooms WHERE theme_id = ?
        `).get(theme.id);
        runNumber = 1 + Number(priorRuns?.count || 0);
      } catch {
        previousOpenings = [];
      }
      // A title with no alternate plots to rotate to (a custom title) would
      // otherwise replay its single story on every run. The AI writes a whole
      // new episode for this run instead — its own title, premise and opening.
      // The authored story stays as the fallback when the provider is off.
      let freshStory = null;
      // One episode attempt per room: if it fails we fall back to the authored
      // beats instead of stacking a second provider call on the same creation.
      let ideaAttempted = false;
      if (!requestedStoryKey && storyOptions.length <= 1) {
        ideaAttempted = true;
        const previousStories = db.prepare(`
          SELECT story_title, story_premise FROM rooms
          WHERE theme_id = ? AND primary_genre = 'roleplay' AND story_title IS NOT NULL
          ORDER BY id DESC LIMIT 6
        `).all(theme.id).map((row) => `${row.story_title || ''}: ${row.story_premise || ''}`.replace(/\s+/g, ' ').trim());
        // Characters from earlier runs of this title never return: each new
        // episode gets a new cast from the AI.
        let previousCast = [];
        try {
          previousCast = db.prepare(`
            SELECT DISTINCT s.role_name FROM room_seats s
            JOIN rooms r ON r.id = s.room_id
            WHERE r.theme_id = ? AND r.primary_genre = 'roleplay' AND s.role_name IS NOT NULL AND s.role_name != ''
            ORDER BY s.id DESC LIMIT 18
          `).all(theme.id).map((row) => row.role_name);
        } catch {
          previousCast = [];
        }
        const idea = await generateStoryIdea({
          theme,
          roles: resolvedRoles,
          runNumber,
          previousStories,
          previousCast,
          languageCode: roomLanguageCode,
          chatMode
        }).catch(() => null);
        if (idea) {
          freshStory = idea;
          openingAiMs = Date.now() - openingStartedAt;
          story = { ...story, title: idea.title, premise: idea.premise, opening: idea.opening || story.opening };
          openingText = idea.opening || freshOpeningLine(story.opening || theme.opening_prompt, runNumber);
          // The episode's own cast replaces the world's cast, so every new
          // version has new characters on every seat.
          if (Array.isArray(idea.roles) && idea.roles.length >= 5) {
            resolvedRoles = idea.roles.slice(0, 6).map((role, idx) => {
              const aiName = String(role.name || `Character ${idx + 1}`).trim().slice(0, 40);
              const aiTitle = String(role.role || role.name || 'Cast').trim().slice(0, 40);
              return {
                name: aiName,
                title: aiTitle,
                avatar: '',
                gender: assignedRoleGender({ name: aiName, title: aiTitle }, idx)
              };
            });
            if (resolvedRoles.length === 5) {
              resolvedRoles.push({
                name: 'Mystery Guest',
                role: 'Wildcard Guest',
                avatar: '/generated/characters/mystery-guest.jpg?v=1',
                gender: 'any'
              });
            }
          }
        }
      }
      if (!freshStory) {
        // Provider is off or limited: a custom title still gets a different
        // conflict each run from the authored hooks, rotated by run number.
        if (!requestedStoryKey && storyOptions.length <= 1) {
          const variedPremise = freshPremise(story.premise, runNumber);
          if (variedPremise && variedPremise !== story.premise) {
            story = { ...story, premise: variedPremise };
          }
        }
        const generatedOpening = ideaAttempted ? '' : await generateStoryOpening({
          theme,
          story,
          roles: resolvedRoles,
          runNumber,
          previousOpenings,
          languageCode: roomLanguageCode,
          chatMode
        }).catch(() => '');
        if (generatedOpening) openingAiMs = Date.now() - openingStartedAt;
        openingText = generatedOpening || freshOpeningLine(openingText, runNumber);
      }
    }

    // A story room has no narrator and no host: the room owner plays one
    // character of the episode's cast on seat 1. The story page lets a visitor
    // pick the role they want to play, so that role takes seat 1 and the cast
    // leaves it out. Without a pick, the first character of the cast is used.
    let masterRole = null;
    if (primaryGenre === 'roleplay') {
      const wantedRoleName = String(req.body.master_role_name || '').trim().toLowerCase();
      const wantedRoleIndex = Number(req.body.master_role_index);
      const pickedByName = wantedRoleName
        ? resolvedRoles.find((role) => role.name.toLowerCase() === wantedRoleName || role.title.toLowerCase() === wantedRoleName)
        : null;
      const pickedByIndex = Number.isInteger(wantedRoleIndex) && wantedRoleIndex >= 0 && wantedRoleIndex < resolvedRoles.length
        ? resolvedRoles[wantedRoleIndex]
        : null;
      const hostGender = String(req.user.gender || '').toLowerCase();
      const isGendered = (role) => ['male', 'female'].includes(String(role?.gender || '').toLowerCase());
      const pickedRole = pickedByName || pickedByIndex || null;
      // No pick: the host takes the first role that matches their own gender,
      // never the opposite one. A wildcard guest is open to everyone.
      masterRole = pickedRole
        || resolvedRoles.find((role) => isGendered(role) && role.gender === hostGender)
        || resolvedRoles.find((role) => !isGendered(role))
        || resolvedRoles[0]
        || null;
      if (!isAdminCreator && masterRole && isGendered(masterRole)) {
        if (!['male', 'female'].includes(hostGender)) {
          return res.status(403).json({
            error: 'Set your gender in Profile before joining a gendered role.',
            code: 'GENDER_REQUIRED',
            role_gender: masterRole.gender
          });
        }
        if (hostGender !== masterRole.gender) {
          return res.status(403).json({
            error: `This is a ${masterRole.gender} role. Your profile gender is ${hostGender}, so you cannot take it.`,
            code: 'GENDER_MISMATCH',
            role_gender: masterRole.gender,
            user_gender: hostGender
          });
        }
      }
    }
    // A story room is the owner's character plus the other cast characters, all
    // of them equal. Capacity stays the room's hard limit: a smaller room trims
    // the cast instead of adding a seat nobody could take.
    const castRoles = (masterRole ? resolvedRoles.filter((role) => role !== masterRole) : resolvedRoles)
      .slice(0, Math.max(1, capacity - 1));

    // The room's language is the episode's language: authored Hinglish copy is
    // rewritten before it is stored, so the opening beat, story title and
    // premise read in the language the room runs in even when the AI is off.
    if (roomLanguageCode && story) {
      const authored = (value) => /[A-Za-z]/.test(String(value || ''));
      const [localizedTitle, localizedPremise, localizedOpening] = await Promise.all([
        authored(story.title) ? translateToLanguage(story.title, roomLanguageCode) : '',
        authored(story.premise) ? translateToLanguage(story.premise, roomLanguageCode) : '',
        authored(openingText) ? translateToLanguage(openingText, roomLanguageCode) : ''
      ]);
      story = {
        ...story,
        title: localizedTitle || story.title,
        premise: localizedPremise || story.premise
      };
      openingText = localizedOpening || openingText;
    }

    const masterChar = db.prepare('SELECT * FROM characters WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(req.user.id);
    const customMasterName = String(req.body.master_character_name || '').trim().slice(0, 40);
    // A story seat belongs to the character, not to the account behind it. The
    // platform display name ("Platform Owner (Persona 1)") never reaches the chat.
    const accountName = String(req.user.display_name || '').replace(/\s*\(Persona\s*\d+\)\s*$/i, '').trim();
    const resolvedMasterName = customMasterName
      || (primaryGenre === 'discussion'
        ? (accountName || 'Host')
        : (masterRole ? masterRole.name : (resolvedRoles[0]?.name || 'Guest')));
    const code = `RM-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const startsMs = scheduledStartAt ? new Date(scheduledStartAt).getTime() : Date.now();
    const endsAt = new Date(startsMs + duration * 60 * 1000).toISOString();

    let roomId;
    let transactionStarted = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      transactionStarted = true;
      // Re-check inside the serialized transaction so two concurrent requests
      // from the same non-admin Master cannot both create a live room.
      if (!isAdminCreator) {
        const alreadyLive = db.prepare("SELECT id, code, title FROM rooms WHERE master_user_id = ? AND status = 'live'").get(req.user.id);
        if (alreadyLive) {
          db.exec('ROLLBACK');
          transactionStarted = false;
          return res.status(409).json({
            error: `You already have a live room (${alreadyLive.code}: ${alreadyLive.title}). End it before starting a new one.`
          });
        }
      }
      const info = db.prepare(`
        INSERT INTO rooms (code, master_user_id, theme_id, language_code, title, description, duration_minutes, cast_price_inr, spectator_price_inr, spectator_access, active_scene_mood, status, ends_at, room_type, capacity, scheduled_start_at, topic, primary_genre, story_key, story_title, story_premise, chat_mode, story_locked, ai_cast_enabled, spectators_enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        code,
        req.user.id,
        theme.id,
        roomLanguageCode,
        title,
        description,
        duration,
        castPrice,
        spectatorPrice,
        spectatorAccess,
        theme.ambient_label || 'Open discussion',
        endsAt,
        roomType,
        roomCapacity,
        scheduledStartAt,
        topic,
        primaryGenre,
        story ? story.key : 'main',
        story ? story.title : title,
        story ? story.premise : topic,
        chatMode,
        aiCastEnabled ? 1 : 0,
        spectatorsEnabled
      );
      roomId = Number(info.lastInsertRowid);
      if (openingAiMs > 0) {
        recordAiUsage(db, { userId: req.user.id, roomId, kind: 'opening', durationMs: openingAiMs });
      }

      const insertSeat = db.prepare(`
        INSERT INTO room_seats (room_id, seat_number, role_name, role_title, role_avatar, role_gender, occupant_type, user_id, character_id, character_name_snapshot, character_avatar_snapshot, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      // Group chat / seat avatars always use a fictional character portrait (NEVER personal user profile avatar)
      const fallbackMasterChatAvatar = req.user.username === 'master_kabir'
        ? '/avatars/master-kabir.jpg?v=1'
        : '/avatars/master-meera.jpg?v=1';
      // The seat belongs to a story character, so it wears that character's
      // portrait, never the account's personal photo.
      const masterChatAvatar = masterRole && masterRole.avatar
        ? masterRole.avatar
        : (masterChar && masterChar.avatar_url && !masterChar.avatar_url.startsWith('/api/auth/profile-image/') && masterChar.avatar_url !== req.user.avatar_url)
          ? masterChar.avatar_url
          : fallbackMasterChatAvatar;

      // A talk room is hosted, not narrated: its top seat reads "Host".
      const hostSeatName = primaryGenre === 'discussion'
        ? 'Host'
        : (masterRole ? masterRole.name : (resolvedRoles[0]?.name || 'Guest'));
      const hostSeatTitle = primaryGenre === 'discussion'
        ? 'Host'
        : (masterRole ? masterRole.title : (resolvedRoles[0]?.title || 'Guest'));

      insertSeat.run(
        roomId,
        1,
        hostSeatName,
        hostSeatTitle,
        masterChatAvatar,
        masterRole ? masterRole.gender : 'any',
        'master',
        req.user.id,
        masterChar ? masterChar.id : null,
        resolvedMasterName,
        masterChatAvatar,
        new Date().toISOString()
      );

      const roleFallbackPool = [
        '/avatars/role-lead-stranger.jpg?v=1',
        '/avatars/role-confidant.jpg?v=1',
        '/avatars/role-troublemaker.jpg?v=1',
        '/avatars/role-secret-admirer.jpg?v=1',
        '/avatars/role-wildcard-guest.jpg?v=1',
      ];
      if (primaryGenre === 'discussion') {
        // Discussion has no casting: one host plus open guest seats. A seat the
        // Master saved for AI takes an AI co-host, so a quiet group keeps moving.
        for (let seat = 2; seat <= capacity; seat += 1) {
          const aiPlays = Boolean(aiCastEnabled && requestedAiSeats?.has(seat));
          const seatRole = aiPlays ? 'Co-Host' : `Guest ${seat}`;
          const seatAvatar = aiPlays ? '/avatars/role-wildcard-guest.jpg?v=1' : '/avatars/discussion-guest.jpg';
          insertSeat.run(
            roomId,
            seat,
            seatRole,
            seatRole,
            seatAvatar,
            'any',
            aiPlays ? 'ai_npc' : 'empty',
            null,
            null,
            aiPlays ? 'Co-Host' : '',
            aiPlays ? seatAvatar : '',
            aiPlays ? new Date().toISOString() : null
          );
        }
      } else {
        castRoles.forEach(({ name: roleName, title: roleTitle, avatar: rawAvatar, gender: roleGender }, idx) => {
          const roleAvatar = (rawAvatar && !rawAvatar.includes('api.dicebear.com'))
            ? rawAvatar
            : roleFallbackPool[idx % roleFallbackPool.length];
          const seatNumber = idx + 2;
          const aiPlays = Boolean(aiCastEnabled && requestedAiSeats?.has(seatNumber));
          insertSeat.run(
            roomId,
            seatNumber,
            roleName,
            roleTitle,
            roleAvatar,
            roleGender,
            aiPlays ? 'ai_npc' : 'empty',
            null,
            null,
            aiPlays ? getDefaultAiPersonaName(roleName, seatNumber) : '',
            aiPlays ? roleAvatar : '',
            aiPlays ? new Date().toISOString() : null
          );
        });
      }

      // The opening message is the theme's premise, or the Master's own topic
      // for a Discussion room. For roleplay it is the fresh AI-written beat
      // prepared above for this run.
      // The opening beat is room content like any other line, so the word
      // dictionary applies to it too: AI text must never bypass masking.
      let openingMasked = openingText;
      if (openingText) {
        try {
          const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
          openingMasked = applyWordMasking(openingText, dictEntries).maskedText;
        } catch {
          openingMasked = openingText;
        }
      }
      if (openingText) {
        db.prepare(`
          INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
          VALUES (?, ?, ?, 'master', ?, ?, ?, ?, ?)
        `).run(
          roomId,
          req.user.id,
          masterChar ? masterChar.id : null,
          resolvedMasterName,
          masterChatAvatar,
          hostSeatTitle,
          openingMasked,
          openingText
        );
      }

      // Notify followers
      const followers = db.prepare('SELECT follower_user_id FROM master_follows WHERE master_user_id = ?').all(req.user.id);
      const insertNotif = db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'room_start', ?, ?)");
      for (const f of followers) {
        const invite = primaryGenre === 'discussion'
          ? `Join the discussion "${title}" (${duration} min).`
          : `Join "${title}" (${duration} min) before the cast seats fill up.`;
        insertNotif.run(f.follower_user_id, `${req.user.display_name} started a live room!`, invite);
      }

      db.exec('COMMIT');
      transactionStarted = false;
    } catch (err) {
      if (transactionStarted) db.exec('ROLLBACK');
      // An async handler that throws would escape Express (no response at all),
      // so any other database failure goes to the JSON error handler instead.
      if (!String(err.message).includes('rooms.master_user_id')) return next(err);
      const current = db.prepare("SELECT code, title FROM rooms WHERE master_user_id = ? AND status = 'live'").get(req.user.id);
      return res.status(409).json({
        error: current
          ? `You already have a live room (${current.code}: ${current.title}). End it before starting a new one.`
          : 'A live room is already active for this Master.'
      });
    }

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    // The AI cast answers the opening premise straight away, so a solo Story
    // Master sees the scene start instead of an empty room that only reacts
    // after their first typed line.
    // A chosen AI cast opens the scene itself. An explicit empty choice starts
    // with no AI seat, so the Master is not overruled by the auto-join seat.
    if (aiCastEnabled && (!requestedAiSeats || requestedAiSeats.size > 0)) {
      scheduleAiNpcReply({ db, broadcastToRoom, roomId, mode: 'intro', cfg: config });
    }
    return res.status(201).json({ room: getRoomSummary(room) });
  });

  router.get('/:id', optionalAuth, (req, res) => {
    const roomId = Number(req.params.id);
    let room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.status === 'live' && isRoomExpired(room)) {
      expireElapsedRooms(db, broadcastToRoom);
      room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    }

    const summary = getRoomSummary(room);

    let blockedIds = new Set();
    let userSeat = null;
    let userSpectator = null;
    let isFollowingMaster = false;
    let activePass = null;

    if (req.user) {
      const blocks = db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?').all(req.user.id);
      blockedIds = new Set(blocks.map((b) => b.blocked_user_id));
      userSeat = summary.seats.find((s) => s.user_id === req.user.id) || null;
      userSpectator = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id) || null;
      // Payments are paused: a preview watcher becomes a full watcher at once.
      if (!monetizationEnabled && userSpectator && userSpectator.status === 'preview') {
        const paidAt = new Date().toISOString();
        db.prepare("UPDATE room_spectators SET status = 'paid', paid_at = ? WHERE id = ?").run(paidAt, userSpectator.id);
        userSpectator = { ...userSpectator, status: 'paid', paid_at: paidAt };
      }
      activePass = getActiveRoomPass(db, req.user.id, roomId)
        || (hasFullAccessPass(req.user) ? { id: null, pass_type: 'all_access', room_id: null, note: 'Special Access Pass' } : null);
      if (activePass && userSpectator?.status !== 'kicked') {
        userSpectator = {
          ...(userSpectator || { room_id: roomId, user_id: req.user.id }),
          status: 'paid',
          comp_pass: true,
          pass_type: activePass.pass_type
        };
      }
      isFollowingMaster = Boolean(db.prepare('SELECT 1 FROM master_follows WHERE follower_user_id = ? AND master_user_id = ?').get(req.user.id, room.master_user_id));
    }

    // Payments are paused, so a signed-out visitor can read a live room that is
    // open to preview. A private (approval only) room still needs sign-in and
    // the Master's approval.
    const guestPreview = !req.user
      && room.status === 'live'
      && Number(room.spectators_enabled ?? 1) !== 0
      && room.spectator_access !== 'approval_only'
      && !monetizationEnabled;
    const mayViewContent = room.status === 'ended' || guestPreview
      || Boolean(req.user && getRoomContentAccess(db, room, req.user.id).allowed);

    // Fetch messages — STRICTLY omit original_content from normal room API
    const rawMsgs = db.prepare(`
      SELECT id, room_id, sender_user_id, sender_character_id, sender_type,
             character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
             masked_content, media_id, is_hidden, is_auto_pilot, created_at
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0
      ORDER BY id ASC LIMIT 200
    `).all(roomId);

    const messages = mayViewContent ? rawMsgs
      .filter((m) => !m.sender_user_id || !blockedIds.has(m.sender_user_id))
      .map((m) => {
        let media = null;
        if (m.media_id) {
          const mediaRow = db.prepare("SELECT id, media_type, moderation_status FROM media_items WHERE id = ? AND moderation_status = 'approved'").get(m.media_id);
          if (mediaRow) {
            media = { id: mediaRow.id, media_type: mediaRow.media_type, url: `/api/media/${mediaRow.id}/view` };
          }
        }
        return {
          ...m,
          content: m.masked_content,
          character_avatar_snapshot: existingGeneratedAsset(m.character_avatar_snapshot),
          media
        };
      }) : [];

    // Fetch polls + tallies
    const polls = mayViewContent ? db.prepare('SELECT * FROM room_polls WHERE room_id = ? ORDER BY id DESC').all(roomId).map((p) => {
      const options = JSON.parse(p.options_json || '[]');
      const votes = db.prepare('SELECT option_index, COUNT(*) AS cnt FROM room_poll_votes WHERE poll_id = ? GROUP BY option_index').all(p.id);
      const counts = options.map((_, idx) => votes.find((v) => v.option_index === idx)?.cnt || 0);
      const myVote = req.user
        ? db.prepare('SELECT option_index FROM room_poll_votes WHERE poll_id = ? AND user_id = ?').get(p.id, req.user.id)?.option_index ?? null
        : null;
      return {
        id: p.id,
        question: p.question,
        options,
        counts,
        my_vote: myVote,
        is_active: Boolean(p.is_active),
        created_at: p.created_at
      };
    }) : [];

    // Pending spectators list (visible to Master)
    const pendingSpectators = req.user && req.user.id === room.master_user_id
      ? db.prepare(`
          SELECT rs.user_id, u.username, u.display_name, u.avatar_url, rs.preview_started_at
          FROM room_spectators rs
          JOIN users u ON u.id = rs.user_id
          WHERE rs.room_id = ? AND rs.status = 'pending_approval'
        `).all(roomId)
      : [];

    // Pending cast-seat requests (visible to Master). A player who asks to
    // enter the story as a character waits here until the Master allows it.
    const pendingCastRequests = req.user && req.user.id === room.master_user_id
      ? db.prepare(`
          SELECT r.id, r.user_id, r.seat_number, r.character_name, r.status, r.created_at,
                 u.username, u.display_name, u.avatar_url,
                 s.role_name, s.role_title
          FROM room_cast_requests r
          JOIN users u ON u.id = r.user_id
          LEFT JOIN room_seats s ON s.room_id = r.room_id AND s.seat_number = r.seat_number
          WHERE r.room_id = ? AND r.status = 'pending'
          ORDER BY r.id ASC
        `).all(roomId)
      : [];
    const viewerCastRequest = req.user
      ? db.prepare(`
          SELECT r.id, r.seat_number, r.character_name, r.status, r.created_at, r.decided_at,
                 s.role_name, s.role_title
          FROM room_cast_requests r
          LEFT JOIN room_seats s ON s.room_id = r.room_id AND s.seat_number = r.seat_number
          WHERE r.room_id = ? AND r.user_id = ?
          ORDER BY r.id DESC LIMIT 1
        `).get(roomId, req.user.id) || null
      : null;

    // Approved media gallery for this room
    const approvedMedia = mayViewContent
      ? db.prepare("SELECT id, media_type, original_filename, created_at FROM media_items WHERE room_id = ? AND moderation_status = 'approved' ORDER BY id DESC").all(roomId)
        .map((m) => ({ ...m, url: `/api/media/${m.id}/view` }))
      : [];

    // Compute preview expiry for spectators
    let previewSecondsRemaining = null;
    if (userSpectator && userSpectator.status === 'preview') {
      const elapsedSec = Math.floor((Date.now() - new Date(userSpectator.preview_started_at).getTime()) / 1000);
      previewSecondsRemaining = Math.max(0, 300 - elapsedSec);
    }

    // Every story this title can host, so the Master can switch before the
    // first cast line lands.
    const storyTheme = (summary.theme && !summary.theme.is_system)
      ? db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id)
      : null;

    return res.json({
      room: summary,
      story_options: storyTheme ? publicStoryOptions(storyTheme) : [],
      messages,
      polls,
      approved_media: approvedMedia,
      viewer_state: {
        seat: userSeat,
        spectator: userSpectator,
        complimentary_pass: activePass
          ? {
              id: activePass.id,
              pass_type: activePass.pass_type,
              room_id: activePass.room_id,
              note: activePass.note,
              expires_at: activePass.expires_at
            }
          : null,
        preview_seconds_remaining: previewSecondsRemaining,
        is_master: req.user ? req.user.id === room.master_user_id : false,
        is_following_master: isFollowingMaster,
        cast_request: viewerCastRequest
      },
      pending_spectators: pendingSpectators,
      pending_cast_requests: pendingCastRequests
    });
  });

  // Ask to enter an empty cast seat. The Master must allow the request before
  // the player takes the character. Paid seats still need their ticket first.
  // Pending requests count toward the cast capacity, so a full room stays full.
  router.post('/:id/join-cast', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.body.seat_number);
    const characterId = Number(req.body.character_id);

    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id === req.user.id) {
      return res.status(400).json({ error: 'You are already the Story Master of this room.' });
    }
    if (room.scheduled_start_at && new Date(room.scheduled_start_at).getTime() > Date.now()) {
      return res.status(409).json({
        error: 'This room has not opened yet. Check the scheduled start time.',
        code: 'ROOM_NOT_STARTED',
        scheduled_start_at: room.scheduled_start_at
      });
    }

    const isAdminJoiner = req.user.role === 'admin';
    const alwaysOnRoom = Number(room.is_always_on || 0) === 1;
    const instantSeat = isAdminJoiner || alwaysOnRoom;
    const castCapacity = Math.max(1, Number(room.capacity || 6) - 1);
    // AI characters only hold a seat open: they never take a real player's
    // place, so only human participants and pending human requests count.
    const occupiedSeats = db.prepare(`
      SELECT COUNT(*) AS count FROM room_seats
      WHERE room_id = ? AND seat_number > 1 AND occupant_type = 'participant'
    `).get(roomId).count;
    const pendingRequests = db.prepare(`
      SELECT COUNT(*) AS count FROM room_cast_requests
      WHERE room_id = ? AND status = 'pending'
    `).get(roomId).count;
    if (!isAdminJoiner && occupiedSeats + pendingRequests >= castCapacity) {
      return res.status(409).json({ error: `All ${castCapacity} cast seats for this room are filled.`, code: 'ROOM_FULL' });
    }

    const existingSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (existingSeat) {
      return res.status(409).json({ error: 'One account cannot occupy duplicate cast seats in the same room.' });
    }
    const existingRequest = db.prepare("SELECT id FROM room_cast_requests WHERE room_id = ? AND user_id = ? AND status = 'pending'").get(roomId, req.user.id);
    if (!instantSeat && existingRequest) {
      return res.status(409).json({ error: 'You already have a join request waiting for the Master.' });
    }

    const kickedSpec = db.prepare("SELECT id FROM room_spectators WHERE room_id = ? AND user_id = ? AND status = 'kicked'").get(roomId, req.user.id);
    if (kickedSpec) {
      return res.status(403).json({ error: 'You were removed from this room by the Master.' });
    }

    const targetSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!targetSeat || seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Invalid cast seat.' });
    }
    if (targetSeat.occupant_type !== 'empty' && targetSeat.occupant_type !== 'ai_npc') {
      return res.status(409).json({ error: 'This character role is already occupied.' });
    }
    const seatRequest = db.prepare("SELECT id FROM room_cast_requests WHERE room_id = ? AND seat_number = ? AND status = 'pending'").get(roomId, seatNumber);
    if (!isAdminJoiner && seatRequest) {
      return res.status(409).json({ error: 'This character role already has a join request waiting for the Master.' });
    }

    // Older rooms may still hold a neutral ('any') seat for a named character,
    // so the gender is also read from the role words and character name.
    const requiredRoleGender = assignedRoleGender({
      gender: targetSeat.role_gender,
      name: targetSeat.role_name,
      title: targetSeat.role_title
    }, Math.max(0, seatNumber - 2));
    if (!isAdminJoiner && ['male', 'female'].includes(requiredRoleGender)) {
      const userGender = String(req.user.gender || '').toLowerCase();
      if (!userGender) {
        return res.status(403).json({
          error: 'Set your gender in Profile before joining a gendered role.',
          code: 'GENDER_REQUIRED',
          role_gender: requiredRoleGender
        });
      }
      if (userGender !== requiredRoleGender) {
        return res.status(403).json({
          error: `This is a ${requiredRoleGender} role. Your profile gender is ${userGender}, so you cannot take it.`,
          code: 'GENDER_MISMATCH',
          role_gender: requiredRoleGender,
          user_gender: userGender
        });
      }
    }

    const character = db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(characterId, req.user.id);
    if (!character) {
      return res.status(400).json({ error: 'Select one of your valid Character Passports.' });
    }

    // If paid seat, allow either paid payment OR admin-granted complimentary cast/all-access pass
    const activePass = getActiveRoomPass(db, req.user.id, roomId);
    const hasCastCompPass = hasFullAccessPass(req.user)
      || Boolean(activePass && (activePass.pass_type === 'cast_seat' || activePass.pass_type === 'all_access'));
    // Verified Girls pay half of whatever the Master set for a cast seat.
    const myCastPrice = castPriceForUser(db, room.cast_price_inr, req.user.id);
    // Payments are paused: a cast seat is open to every viewer for now.
    if (!isAdminJoiner && monetizationEnabled && myCastPrice > 0 && !hasCastCompPass) {
      const paid = db.prepare(`
        SELECT id FROM payments
        WHERE user_id = ? AND room_id = ? AND purchase_type = 'cast_seat' AND status = 'paid'
        ORDER BY id DESC LIMIT 1
      `).get(req.user.id, roomId);
      if (!paid) {
        return res.status(402).json({
          error: `Cast seat requires ₹${myCastPrice} ticket payment first.`,
          payment_required: true,
          price_inr: myCastPrice
        });
      }
    }

    const resolvedCharName = resolveCastJoinName(room, targetSeat, req.user, character, req.body.character_name);
    // Virtual trial balance pays for a cast seat. Admin joiners and comp passes
    // are exempt. This runs even while real payments are paused.
    const trialCharge = !isAdminJoiner && myCastPrice > 0 && !hasCastCompPass;
    const trialLowResponse = (userId) => {
      const balance = trialBalance(db, userId);
      return {
        error: `Not enough trial balance. This seat costs ₹${myCastPrice}. Your trial balance is ₹${balance}.`,
        code: 'TRIAL_BALANCE_LOW',
        trial_balance_inr: balance,
        price_inr: myCastPrice
      };
    };

    // Admin and the always-on room skip the approval wait: the seat is taken at once.
    if (instantSeat) {
      const avatar = (character && character.avatar_url) || targetSeat.role_avatar || '';
      const now = new Date().toISOString();
      try {
        db.exec('BEGIN IMMEDIATE');
        const roomNow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
        if (!roomNow || isRoomExpired(roomNow)) {
          db.exec('ROLLBACK');
          expireElapsedRooms(db, broadcastToRoom);
          return res.status(410).json({ error: 'Live room not found or episode has ended.' });
        }
        const joined = db.prepare(`
          UPDATE room_seats
          SET occupant_type = 'participant', user_id = ?, character_id = ?,
              character_name_snapshot = ?, character_avatar_snapshot = ?, is_muted = 0, reply_enabled = 1, joined_at = ?
          WHERE id = ? AND occupant_type IN ('empty','ai_npc') AND user_id IS NULL
        `).run(req.user.id, character.id, resolvedCharName, avatar, now, targetSeat.id);
        if (joined.changes !== 1) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'This character role is already occupied.' });
        }
        db.prepare('UPDATE characters SET episodes_played = episodes_played + 1 WHERE id = ?').run(character.id);
        if (trialCharge) {
          chargeTrialEntry(db, {
            roomId,
            buyerId: req.user.id,
            masterId: room.master_user_id,
            seatNumber,
            priceInr: myCastPrice,
            note: `Cast seat: ${room.title || room.code || 'room'}`
          });
        }
        db.prepare(`
          UPDATE room_cast_requests SET status = 'denied', decided_at = ?
          WHERE room_id = ? AND seat_number = ? AND status = 'pending' AND user_id != ?
        `).run(now, roomId, seatNumber, req.user.id);
        db.prepare(`
          UPDATE room_cast_requests SET status = 'approved', decided_at = ?, character_name = ?
          WHERE room_id = ? AND user_id = ? AND status = 'pending'
        `).run(now, resolvedCharName, roomId, req.user.id);
        const joinedRoleTitle = targetSeat.role_title || targetSeat.role_name;
        const joinText = (room.primary_genre || 'roleplay') === 'discussion'
          ? `${resolvedCharName} joined the group as ${joinedRoleTitle}.`
          : `${resolvedCharName} stepped into the story as ${joinedRoleTitle}.`;
        db.prepare(`
          INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
          VALUES (?, ?, ?, 'system', ?, ?, ?, ?, ?)
        `).run(roomId, req.user.id, character.id, resolvedCharName, avatar, joinedRoleTitle, joinText, joinText);
        db.prepare(`
          INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at)
          VALUES (?, ?, 'paid', ?, ?)
          ON CONFLICT(room_id, user_id) DO UPDATE SET
            status = CASE WHEN room_spectators.status = 'kicked' THEN 'kicked' ELSE 'paid' END,
            paid_at = COALESCE(room_spectators.paid_at, excluded.paid_at)
        `).run(roomId, req.user.id, now, now);
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        if (err.code === 'INSUFFICIENT_TRIAL_BALANCE') {
          return res.status(402).json(trialLowResponse(req.user.id));
        }
        throw err;
      }
      broadcastToRoom(roomId, 'room_updated', { roomId });
      // Tell the owner admin at once when a human enters the always-on room.
      if (alwaysOnRoom && req.user.role !== 'admin') {
        notifyAdmin(`Human entered ${room.title || 'the always-on room'}`, [
          `User: ${req.user.display_name || req.user.username} (@${req.user.username}, id ${req.user.id})`,
          `Email: ${req.user.email || 'not set'}`,
          `Room: ${room.title || room.code} (${room.code}, #${roomId})`,
          `Role: ${targetSeat.role_title || targetSeat.role_name} (${resolvedCharName})`,
          `Time: ${alertTimeLabel()}`
        ], { panelPath: `/?room=${roomId}`, linkLabel: 'Open this room', tag: 'Live' });
      }
      return res.status(201).json({
        ok: true,
        pending: false,
        approved: true,
        seat_number: seatNumber,
        message: 'You joined the room.'
      });
    }

    // A pending request is charged when the Master approves it. Check the
    // balance now so the player knows before waiting.
    if (trialCharge && trialBalance(db, req.user.id) < myCastPrice) {
      return res.status(402).json(trialLowResponse(req.user.id));
    }

    try {
      db.exec('BEGIN IMMEDIATE');
      const roomNow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!roomNow || isRoomExpired(roomNow)) {
        db.exec('ROLLBACK');
        expireElapsedRooms(db, broadcastToRoom);
        return res.status(410).json({ error: 'Live room not found or episode has ended.' });
      }
      const info = db.prepare(`
        INSERT INTO room_cast_requests (room_id, user_id, seat_number, character_id, character_name, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)
      `).run(roomId, req.user.id, seatNumber, character.id, resolvedCharName, new Date().toISOString());
      db.exec('COMMIT');
      const request = db.prepare('SELECT * FROM room_cast_requests WHERE id = ?').get(Number(info.lastInsertRowid));
      broadcastToRoom(roomId, 'room_updated', { roomId });
      return res.status(202).json({
        ok: true,
        pending: true,
        request: {
          id: request.id,
          seat_number: request.seat_number,
          character_name: request.character_name,
          status: request.status,
          created_at: request.created_at
        },
        message: 'Your join request was sent to the Master.'
      });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      const msg = String(err.message || '');
      if (msg.includes('idx_room_cast_requests_pending_user')) {
        return res.status(409).json({ error: 'You already have a join request waiting for the Master.' });
      }
      if (msg.includes('idx_room_cast_requests_pending_seat')) {
        return res.status(409).json({ error: 'This character role already has a join request waiting for the Master.' });
      }
      throw err;
    }
  });

  // Master allows or denies a pending cast-seat request. Allowing seats the
  // player under the story's pre-decided character name.
  router.post('/:id/cast-requests/:userId/approve', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.params.userId);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can approve join requests.' });
    }
    const request = db.prepare(
      "SELECT * FROM room_cast_requests WHERE room_id = ? AND user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
    ).get(roomId, targetUserId);
    if (!request) return res.status(404).json({ error: 'No pending join request for this player.' });
    const approve = req.body.approve !== false;
    const now = new Date().toISOString();
    if (!approve) {
      db.prepare("UPDATE room_cast_requests SET status = 'denied', decided_at = ? WHERE id = ?").run(now, request.id);
      broadcastToRoom(roomId, 'room_updated', { roomId });
      return res.json({ ok: true, approved: false });
    }

    const targetSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, request.seat_number);
    if (!targetSeat || (targetSeat.occupant_type !== 'empty' && targetSeat.occupant_type !== 'ai_npc') || targetSeat.user_id) {
      return res.status(409).json({ error: 'This character role is already occupied.' });
    }
    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
    if (!targetUser || targetUser.account_status === 'banned' || targetUser.account_status === 'suspended') {
      return res.status(409).json({ error: 'This player cannot enter the room right now.' });
    }
    const seatGender = assignedRoleGender({
      gender: targetSeat.role_gender,
      name: targetSeat.role_name,
      title: targetSeat.role_title
    }, Math.max(0, Number(targetSeat.seat_number || 2) - 2));
    if (targetUser.role !== 'admin' && ['male', 'female'].includes(seatGender)) {
      const targetGender = String(targetUser.gender || '').toLowerCase();
      if (!['male', 'female'].includes(targetGender) || targetGender !== seatGender) {
        return res.status(403).json({
          error: `This is a ${seatGender} role. Your profile gender is ${targetGender || 'not set'}, so you cannot take it.`,
          code: 'GENDER_MISMATCH',
          role_gender: seatGender,
          user_gender: targetGender
        });
      }
    }
    const character = request.character_id
      ? db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(request.character_id, targetUserId)
      : null;
    const resolvedCharName = resolveCastJoinName(room, targetSeat, targetUser, character, request.character_name);
    const avatar = (character && character.avatar_url) || targetSeat.role_avatar || '';

    // Trial balance is charged when the Master approves the request.
    const approvePass = getActiveRoomPass(db, targetUserId, roomId);
    const approveHasComp = hasFullAccessPass(targetUser)
      || Boolean(approvePass && (approvePass.pass_type === 'cast_seat' || approvePass.pass_type === 'all_access'));
    const approvePrice = castPriceForUser(db, room.cast_price_inr, targetUserId);
    const approveTrialCharge = targetUser.role !== 'admin' && approvePrice > 0 && !approveHasComp;

    try {
      db.exec('BEGIN IMMEDIATE');
      const joined = db.prepare(`
        UPDATE room_seats
        SET occupant_type = 'participant', user_id = ?, character_id = ?,
            character_name_snapshot = ?, character_avatar_snapshot = ?, is_muted = 0, reply_enabled = 1, joined_at = ?
        WHERE id = ? AND occupant_type IN ('empty','ai_npc') AND user_id IS NULL
      `).run(targetUserId, character ? character.id : null, resolvedCharName, avatar, now, targetSeat.id);
      if (joined.changes !== 1) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'This character role is already occupied.' });
      }
      db.prepare("UPDATE room_cast_requests SET status = 'approved', decided_at = ?, character_name = ? WHERE id = ?")
        .run(now, resolvedCharName, request.id);
      if (character) {
        db.prepare('UPDATE characters SET episodes_played = episodes_played + 1 WHERE id = ?').run(character.id);
      }
      if (approveTrialCharge) {
        chargeTrialEntry(db, {
          roomId,
          buyerId: targetUserId,
          masterId: room.master_user_id,
          seatNumber: request.seat_number,
          priceInr: approvePrice,
          note: `Cast seat: ${room.title || room.code || 'room'}`
        });
      }
      const joinedRoleTitle = targetSeat.role_title || targetSeat.role_name;
      const joinText = (room.primary_genre || 'roleplay') === 'discussion'
        ? `${resolvedCharName} joined the group as ${joinedRoleTitle}.`
        : `${resolvedCharName} stepped into the story as ${joinedRoleTitle}.`;
      db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
        VALUES (?, ?, ?, 'system', ?, ?, ?, ?, ?)
      `).run(roomId, targetUserId, character ? character.id : null, resolvedCharName, avatar, joinedRoleTitle, joinText, joinText);
      // An allowed cast member can also watch the episode in full.
      db.prepare(`
        INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at)
        VALUES (?, ?, 'paid', ?, ?)
        ON CONFLICT(room_id, user_id) DO UPDATE SET
          status = CASE WHEN room_spectators.status = 'kicked' THEN 'kicked' ELSE 'paid' END,
          paid_at = COALESCE(room_spectators.paid_at, excluded.paid_at)
      `).run(roomId, targetUserId, now, now);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      if (err.code === 'INSUFFICIENT_TRIAL_BALANCE') {
        const balance = trialBalance(db, targetUserId);
        return res.status(402).json({
          error: `Not enough trial balance. This seat costs ₹${approvePrice}. The player's trial balance is ₹${balance}.`,
          code: 'TRIAL_BALANCE_LOW',
          trial_balance_inr: balance,
          price_inr: approvePrice
        });
      }
      throw err;
    }
    broadcastToRoom(roomId, 'room_updated', { roomId });
    const seats = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(roomId);
    return res.json({ ok: true, approved: true, seats });
  });

  // Switch which story under this title is being played. Allowed only while the
  // story has not started (no cast message sent yet).
  router.post('/:id/story', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can switch the story.' });
    }
    if ((room.primary_genre || 'roleplay') !== 'roleplay') {
      return res.status(400).json({ error: 'A discussion room has no story to switch.' });
    }
    if (room.story_locked) {
      return res.status(409).json({ error: 'This story has already started. Switch before the first cast message.' });
    }

    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    const storyChoices = storiesForTheme(theme);
    if (storyChoices.length <= 1) {
      // A custom title has no alternate plot: every run is a new episode, so
      // switching could only throw that episode away.
      return res.status(409).json({ error: 'This title writes a new episode on every run, so there is no other story to switch to.' });
    }
    const requestedStory = String(req.body.story_key || 'main').trim();
    const story = storyChoices.find((option) => option.key === requestedStory);
    if (!story) return res.status(400).json({ error: 'Unknown story for this title.' });
    if (story.key === room.story_key && story.title === room.story_title) {
      return res.json({ ok: true, story_key: story.key, story_title: story.title, story_premise: story.premise, unchanged: true });
    }

    db.prepare('UPDATE rooms SET story_key = ?, story_title = ?, story_premise = ? WHERE id = ?')
      .run(story.key, story.title, story.premise, roomId);

    // The posted opening belongs to the story that was live when the room
    // launched, so replace it with this story's opening to keep the room
    // consistent (only possible before the cast starts, which is checked above).
    if (String(story.opening || '').trim()) {
      const openingRow = db.prepare(`
        SELECT id FROM room_messages WHERE room_id = ? AND sender_type = 'master' ORDER BY id ASC LIMIT 1
      `).get(roomId);
      if (openingRow) {
        let maskedOpening = story.opening;
        try {
          const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
          maskedOpening = applyWordMasking(story.opening, dictEntries).maskedText;
        } catch {
          maskedOpening = story.opening;
        }
        db.prepare('UPDATE room_messages SET masked_content = ?, original_content = ? WHERE id = ?')
          .run(maskedOpening, story.opening, openingRow.id);
      }
    }

    const masterSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = 1').get(roomId);
    const note = `Story set: ${story.title}`;
    db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (?, ?, NULL, 'system', ?, ?, 'Story Master', ?, ?)
    `).run(roomId, req.user.id, masterSeat?.character_name_snapshot || 'Story Master', masterSeat?.character_avatar_snapshot || '', note, note);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, story_key: story.key, story_title: story.title, story_premise: story.premise });
  });

  // Master picks normal story chat or intimate (romantic, non-graphic) chat for
  // this episode. Locked once the cast starts talking.
  router.post('/:id/chat-mode', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can set the chat mode.' });
    }
    if ((room.primary_genre || 'roleplay') !== 'roleplay') {
      return res.status(400).json({ error: 'Discussion rooms always use normal chat.' });
    }
    // The chat mode can change at any time now: the room mood covers the
    // moment-to-moment tone, so a started story is no longer a lock.
    const mode = req.body.mode === 'intimate' ? 'intimate' : 'story';
    db.prepare('UPDATE rooms SET chat_mode = ? WHERE id = ?').run(mode, roomId);

    const masterSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = 1').get(roomId);
    const note = mode === 'intimate'
      ? 'Chat mode: intimate — the cast stays romantic and tasteful, never explicit.'
      : 'Chat mode: normal story chat.';
    db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (?, ?, NULL, 'system', ?, ?, 'Story Master', ?, ?)
    `).run(roomId, req.user.id, masterSeat?.character_name_snapshot || 'Story Master', masterSeat?.character_avatar_snapshot || '', note, note);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, chat_mode: mode });
  });

  // The mood of the live chat. It changes the voice of the whole cast and can
  // move at any time, before or after the first line. The Master or any seated
  // player can set it, and a short system note tells the room who did.
  router.post('/:id/chat-mood', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    const mood = normalizeChatMood(req.body?.mood);
    if (!mood) {
      return res.status(400).json({ error: `Mood must be one of: ${CHAT_MOODS.join(', ')}.` });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (room.master_user_id !== req.user.id && !seat) {
      return res.status(403).json({ error: 'Only the Master or a seated player can change the room mood.' });
    }
    if (String(room.chat_mood || 'normal') === mood) return res.json({ ok: true, chat_mood: mood });

    db.prepare('UPDATE rooms SET chat_mood = ? WHERE id = ?').run(mood, roomId);
    const note = `Mood: ${mood}`;
    db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (?, ?, NULL, 'system', ?, ?, 'Story Master', ?, ?)
    `).run(
      roomId,
      req.user.id,
      seat?.character_name_snapshot || room.master?.display_name || 'Story Master',
      seat?.character_avatar_snapshot || '',
      note,
      note
    );
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, chat_mood: mood });
  });

  router.post('/:id/ws-ticket', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    const access = getRoomContentAccess(db, room, req.user.id);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Room access is not available.' });
    }

    const ticket = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const expiresAt = new Date(Date.now() + 30_000).toISOString();
    db.prepare("DELETE FROM websocket_tickets WHERE datetime(expires_at) <= datetime('now')").run();
    db.prepare('INSERT INTO websocket_tickets (token_hash, room_id, user_id, expires_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, roomId, req.user.id, expiresAt);
    return res.status(201).json({ ticket, expires_in_seconds: 30 });
  });

  // Enter as spectator (5-min free preview if open_preview, or pending approval if private)
  router.post('/:id/spectate', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (Number(room.spectators_enabled ?? 1) === 0) {
      return res.status(403).json({ error: 'Spectators are turned off for this room.' });
    }

    const activePass = getActiveRoomPass(db, req.user.id, roomId)
      || (hasFullAccessPass(req.user) ? { id: null, pass_type: 'all_access', room_id: null, note: 'Special Access Pass' } : null);
    const existing = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (existing) {
      if (existing.status === 'kicked') {
        return res.status(403).json({ error: 'You were removed from this room.' });
      }
      if ((activePass || !monetizationEnabled) && existing.status !== 'paid') {
        db.prepare('UPDATE room_spectators SET status = ?, paid_at = ? WHERE id = ?')
          .run('paid', new Date().toISOString(), existing.id);
        const updated = db.prepare('SELECT * FROM room_spectators WHERE id = ?').get(existing.id);
        broadcastToRoom(roomId, 'room_updated', { roomId });
        return res.json({ spectator: { ...updated, ...(activePass ? { comp_pass: true, pass_type: activePass.pass_type } : {}) } });
      }
      return res.json({ spectator: activePass ? { ...existing, comp_pass: true, pass_type: activePass.pass_type } : existing });
    }

    // A room with no spectator price has nothing to unlock, so its viewers get
    // full access straight away instead of a five-minute preview timer. While
    // payments are paused, every open room is free to watch.
    const approvalOnly = room.spectator_access === 'approval_only';
    const freeSpectatorRoom = !monetizationEnabled || Number(room.spectator_price_inr || 0) <= 0;
    const status = (activePass || (!approvalOnly && freeSpectatorRoom)) ? 'paid' : (approvalOnly ? 'pending_approval' : 'preview');
    db.prepare('INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at) VALUES (?, ?, ?, ?, ?)')
      .run(roomId, req.user.id, status, new Date().toISOString(), activePass ? new Date().toISOString() : null);

    const created = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    // Tell the owner when a new visitor enters an always-on room, whether they
    // take a seat or just watch. Only the first entry sends a mail.
    if (Number(room.is_always_on || 0) === 1 && req.user.role !== 'admin' && Number(room.master_user_id) !== Number(req.user.id)) {
      notifyAdmin(`Visitor entered ${room.title || 'the always-on room'}`, [
        `User: ${req.user.display_name || req.user.username} (@${req.user.username}, id ${req.user.id})`,
        `Email: ${req.user.email || 'not set'}`,
        `Room: ${room.title || room.code} (${room.code}, #${roomId})`,
        `Entry: watching as spectator (${status})`,
        `Time: ${alertTimeLabel()}`
      ], { panelPath: `/?room=${roomId}`, linkLabel: 'Open this room', tag: 'Live' });
    }
    return res.json({ spectator: created });
  });

  router.post('/:id/spectators/:userId/approve', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.params.userId);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can approve spectators.' });
    }
    const approve = req.body.approve !== false;
    db.prepare('UPDATE room_spectators SET status = ?, preview_started_at = ? WHERE room_id = ? AND user_id = ?')
      .run(approve ? 'preview' : 'kicked', new Date().toISOString(), roomId, targetUserId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  // Leave the cast seat you occupy. The Story Master seat cannot be vacated.
  router.delete('/:id/seat', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    if (!Number.isSafeInteger(roomId) || roomId < 1) {
      return res.status(400).json({ error: 'A valid room ID is required.' });
    }
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) return res.status(404).json({ error: 'Room not found.' });

    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (!seat) return res.status(404).json({ error: 'You are not occupying a cast seat in this room.' });
    if (Number(seat.seat_number) === 1 || Number(room.master_user_id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'The Story Master cannot leave the master seat while the room exists.' });
    }

    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'empty', user_id = NULL, character_id = NULL, auto_pilot = 0, reply_enabled = 1,
          character_name_snapshot = '', character_avatar_snapshot = '', joined_at = NULL
      WHERE id = ? AND user_id = ?
    `).run(seat.id, req.user.id);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({
      ok: true,
      seats: db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(roomId)
    });
  });

  // Master toggles AI NPC in an empty seat (explicitly labeled AI Character)
  router.post('/:id/seats/:seatNumber/ai-npc', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.params.seatNumber);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can toggle AI NPCs.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!seat || seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Invalid seat.' });
    }
    if (seat.occupant_type === 'participant') {
      return res.status(409).json({ error: 'A real participant is occupying this seat.' });
    }

    const enable = req.body?.enable !== undefined ? Boolean(req.body.enable) : seat.occupant_type === 'empty';
    if (enable && Number(room.ai_cast_enabled ?? 1) === 0) {
      return res.status(409).json({
        error: 'AI cast is turned off for this room. Turn the AI cast switch on first.',
        ai_cast_enabled: false
      });
    }
    const alwaysOnRoom = Number(room.is_always_on || 0) === 1;
    const isDiscussionRoom = (room.primary_genre || 'roleplay') === 'discussion' && !alwaysOnRoom;
    const customAiName = String(req.body?.character_name || '').trim().slice(0, 40);
    const aiPersonaName = customAiName
      || (alwaysOnRoom
        ? (seat.character_name_snapshot || seat.role_name || 'Guest')
        : (isDiscussionRoom ? 'Co-Host' : getDefaultAiPersonaName(seat.role_name, seatNumber)));

    db.prepare(`
      UPDATE room_seats
      SET occupant_type = ?, character_name_snapshot = ?, character_avatar_snapshot = ?, joined_at = ?, reply_enabled = 1
      WHERE id = ?
    `).run(
      enable ? 'ai_npc' : 'empty',
      enable ? aiPersonaName : '',
      enable ? seat.role_avatar : '',
      enable ? new Date().toISOString() : null,
      seat.id
    );
    // A talk seat reads as "Co-Host" while an AI holds it, and goes back to a
    // plain guest seat when the AI leaves.
    if (isDiscussionRoom) {
      const seatLabel = enable ? 'Co-Host' : `Guest ${seatNumber}`;
      db.prepare('UPDATE room_seats SET role_name = ?, role_title = ? WHERE id = ?')
        .run(seatLabel, seatLabel, seat.id);
    }

    broadcastToRoom(roomId, 'room_updated', { roomId });

    if (enable) {
      scheduleAiNpcReply({
        db,
        broadcastToRoom,
        roomId,
        preferredSeatNumber: seatNumber,
        mode: 'intro',
        cfg: config
      });
    } else {
      clearAiTimersForRoom(roomId);
      broadcastToRoom(roomId, 'ai_typing', { roomId, seat_number: seatNumber, is_typing: false });
    }

    return res.json({ ok: true });
  });

  // The room Master (admin) takes the place of an AI character: the Master
  // seat swaps its persona with that AI seat, so the Master writes as that
  // character and the AI keeps playing the role the Master left.
  router.post('/:id/seats/:seatNumber/take-over', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.params.seatNumber);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (Number(room.master_user_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Only the room Master can take a character role.' });
    }
    if (!Number.isInteger(seatNumber) || seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Invalid seat.' });
    }
    const targetSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!targetSeat) return res.status(404).json({ error: 'Seat not found.' });
    if (targetSeat.occupant_type === 'participant') {
      return res.status(409).json({ error: 'A human player holds this role.' });
    }
    if (targetSeat.occupant_type === 'master') {
      return res.status(400).json({ error: 'You already play this role.' });
    }
    const masterSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = 1').get(roomId);
    if (!masterSeat || Number(masterSeat.user_id) !== Number(req.user.id)) {
      return res.status(400).json({ error: 'The Master seat was not found.' });
    }
    const now = new Date().toISOString();
    try {
      db.exec('BEGIN IMMEDIATE');
      // The Master seat takes the AI character.
      db.prepare(`
        UPDATE room_seats
        SET role_name = ?, role_title = ?, role_avatar = ?, role_gender = ?,
            character_name_snapshot = ?, character_avatar_snapshot = ?,
            is_muted = 0, auto_pilot = 0, reply_enabled = 1
        WHERE id = ?
      `).run(
        targetSeat.role_name,
        targetSeat.role_title,
        targetSeat.role_avatar,
        targetSeat.role_gender,
        targetSeat.character_name_snapshot || targetSeat.role_name,
        targetSeat.character_avatar_snapshot || targetSeat.role_avatar || '',
        masterSeat.id
      );
      // The AI seat keeps playing the role the Master left, now as an AI character.
      db.prepare(`
        UPDATE room_seats
        SET role_name = ?, role_title = ?, role_avatar = ?, role_gender = ?,
            occupant_type = 'ai_npc', user_id = NULL, character_id = NULL,
            character_name_snapshot = ?, character_avatar_snapshot = ?,
            is_muted = 0, auto_pilot = 0, reply_enabled = 1, joined_at = ?
        WHERE id = ?
      `).run(
        masterSeat.role_name,
        masterSeat.role_title,
        masterSeat.role_avatar,
        masterSeat.role_gender,
        masterSeat.character_name_snapshot || masterSeat.role_name,
        masterSeat.character_avatar_snapshot || masterSeat.role_avatar || '',
        now,
        targetSeat.id
      );
      const takenName = targetSeat.character_name_snapshot || targetSeat.role_name;
      const takenTitle = targetSeat.role_title || targetSeat.role_name;
      const note = `Platform Owner is now playing ${takenName} (${takenTitle}).`;
      db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
        VALUES (?, NULL, NULL, 'system', ?, ?, 'Story', ?, ?)
      `).run(roomId, takenName, targetSeat.character_avatar_snapshot || targetSeat.role_avatar || '', note, note);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    clearAiTimersForRoom(roomId, seatNumber);
    broadcastToRoom(roomId, 'ai_typing', { roomId, seat_number: seatNumber, is_typing: false });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, seat_number: seatNumber });
  });

  // Master switches one character's replies on or off, whether an AI character
  // or a real player holds the seat. Only characters that are on reply.
  router.post('/:id/seats/:seatNumber/reply', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.params.seatNumber);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can switch character replies.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!seat || seat.occupant_type === 'empty') {
      return res.status(400).json({ error: 'That seat has no character.' });
    }
    const enabled = req.body?.enabled === undefined
      ? Number(seat.reply_enabled ?? 1) === 0
      : Boolean(req.body.enabled);
    db.prepare('UPDATE room_seats SET reply_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, seat.id);
    if (!enabled) {
      clearAiTimersForRoom(roomId, seatNumber);
      broadcastToRoom(roomId, 'ai_typing', { roomId, seat_number: seatNumber, is_typing: false });
    }
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, seat_number: seatNumber, reply_enabled: enabled ? 1 : 0 });
  });

  // Master's single switch for the AI cast: available before launch (default
  // on) and inside the room while the episode runs. Off clears every AI seat
  // and stops AI timers; on puts AI characters back in the empty cast seats.
  router.post('/:id/ai-cast', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can change the AI cast.' });
    }

    const enable = req.body?.enable === undefined
      ? Number(room.ai_cast_enabled ?? 1) === 0
      : Boolean(req.body.enable);
    db.prepare('UPDATE rooms SET ai_cast_enabled = ? WHERE id = ?').run(enable ? 1 : 0, roomId);

    let introSeatNumber = null;
    if (!enable) {
      clearAiTimersForRoom(roomId);
      db.prepare(`
        UPDATE room_seats
        SET occupant_type = 'empty', character_name_snapshot = '', character_avatar_snapshot = '', joined_at = NULL, reply_enabled = 1
        WHERE room_id = ? AND occupant_type = 'ai_npc'
      `).run(roomId);
      // The freed talk seat goes back to a guest seat, not a locked "Co-Host".
      db.prepare(`
        UPDATE room_seats
        SET role_name = 'Guest ' || seat_number, role_title = 'Guest ' || seat_number
        WHERE room_id = ? AND occupant_type = 'empty' AND role_name = 'Co-Host'
      `).run(roomId);
      broadcastToRoom(roomId, 'ai_typing', { roomId, is_typing: false });
    } else {
      // Switch AI back on: one AI Character takes the first free cast seat and
      // opens its part of the scene. A real player can still replace it later.
      const emptyCastSeat = db.prepare(`
        SELECT * FROM room_seats
        WHERE room_id = ? AND seat_number > 1 AND occupant_type = 'empty'
        ORDER BY seat_number ASC LIMIT 1
      `).get(roomId);
      const alwaysOnRoom = Number(room.is_always_on || 0) === 1;
      const isDiscussionRoom = (room.primary_genre || 'roleplay') === 'discussion' && !alwaysOnRoom;
      if (emptyCastSeat) {
        const seatedAi = db.prepare(`
          UPDATE room_seats
          SET occupant_type = 'ai_npc', character_name_snapshot = ?, character_avatar_snapshot = ?, joined_at = ?, reply_enabled = 1
          WHERE id = ? AND occupant_type = 'empty'
        `).run(
          isDiscussionRoom ? 'Co-Host' : getDefaultAiPersonaName(emptyCastSeat.role_name, emptyCastSeat.seat_number),
          emptyCastSeat.role_avatar || '',
          new Date().toISOString(),
          emptyCastSeat.id
        );
        if (isDiscussionRoom) {
          db.prepare("UPDATE room_seats SET role_name = 'Co-Host', role_title = 'Co-Host' WHERE id = ?").run(emptyCastSeat.id);
        }
        if (Number(seatedAi.changes || 0) === 1) introSeatNumber = emptyCastSeat.seat_number;
      }
    }

    broadcastToRoom(roomId, 'room_updated', { roomId });
    if (introSeatNumber !== null) {
      scheduleAiNpcReply({
        db,
        broadcastToRoom,
        roomId,
        preferredSeatNumber: introSeatNumber,
        mode: 'intro',
        cfg: config
      });
    }

    return res.json({
      ok: true,
      ai_cast_enabled: enable,
      seats: db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(roomId)
    });
  });

  router.post('/:id/messages/translate', optionalAuth, translationAccountLimiter, translationIpLimiter, async (req, res) => {
    const roomId = Number(req.params.id);
    if (!Number.isSafeInteger(roomId) || roomId < 1) {
      return res.status(400).json({ error: 'A valid room ID is required.' });
    }
    const room = getRoomForTranslationOrRespond(roomId, res);
    if (!room) return;

    if (room.status !== 'ended' && !req.user) {
      return res.status(401).json({ error: 'Log in to translate a live room.' });
    }
    if (!mayTranslateRoom(room, req.user)) {
      return res.status(403).json({ error: "You do not have access to this room's chat." });
    }

    const messageIds = req.body?.message_ids;
    if (
      !Array.isArray(messageIds)
      || messageIds.length < 1
      || messageIds.length > 20
      || messageIds.some((id) => !Number.isSafeInteger(id) || id < 1)
    ) {
      return res.status(400).json({ error: 'Provide between 1 and 20 valid message IDs.' });
    }

    const targetLanguage = String(req.body?.target_language || '').toLowerCase();
    if (!TRANSLATABLE_LANGUAGES.includes(targetLanguage)) {
      return res.status(400).json({ error: 'That language is not supported for chat translation.' });
    }
    const uniqueIds = [...new Set(messageIds)];
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const blockedIds = new Set(
      req.user
        ? db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?')
          .all(req.user.id)
          .map((row) => row.blocked_user_id)
        : []
    );
    const rows = db.prepare(`
      SELECT id, sender_user_id, masked_content
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0 AND id IN (${placeholders})
    `).all(roomId, ...uniqueIds);
    const visibleById = new Map(
      rows
        .filter((row) => !row.sender_user_id || !blockedIds.has(row.sender_user_id))
        .map((row) => [row.id, row])
    );
    const visibleMessages = uniqueIds.map((id) => visibleById.get(id)).filter(Boolean);
    if (!visibleMessages.length) return res.json({ translations: [] });

    const texts = visibleMessages.map((message) => message.masked_content);
    const totalCharacters = texts.reduce((total, text) => total + Array.from(text).length, 0);
    if (totalCharacters > 20_000) {
      return res.status(413).json({ error: 'The selected messages are too long to translate together.' });
    }

    try {
      const translatedTexts = await requestGoogleTranslations(
        texts,
        targetLanguage,
        config.googleTranslateApiKey
      );
      // Hindi chat here is romanised ("Raat ke 11:45 baj rahe hain"), which the
      // provider auto-detects as Hindi and hands back unchanged. Asking for an
      // English source turns those lines into Devanagari so the switch does
      // change the text, while every other target keeps auto-detection.
      if (targetLanguage === 'hi') {
        const unchanged = texts
          .map((text, index) => ({ text, index }))
          .filter(({ text, index }) => text.trim() && translatedTexts[index] === text);
        if (unchanged.length) {
          const forced = await requestGoogleTranslations(
            unchanged.map((entry) => entry.text),
            'hi',
            config.googleTranslateApiKey,
            globalThis.fetch,
            { source: 'en' }
          );
          unchanged.forEach((entry, position) => {
            if (forced[position]) translatedTexts[entry.index] = forced[position];
          });
        }
      }
      return res.json({
        translations: visibleMessages.map((message, index) => ({
          message_id: message.id,
          content: translatedTexts[index]
        }))
      });
    } catch {
      return res.status(502).json({ error: 'Translation service is unavailable. Original messages are unchanged.' });
    }
  });

  // Short room labels that live in the database (role titles, scene mood, theme
  // category) so the room page reads in one language instead of two.
  router.post('/:id/labels/translate', optionalAuth, translationAccountLimiter, translationIpLimiter, async (req, res) => {
    const roomId = Number(req.params.id);
    if (!Number.isSafeInteger(roomId) || roomId < 1) {
      return res.status(400).json({ error: 'A valid room ID is required.' });
    }
    const room = getRoomForTranslationOrRespond(roomId, res);
    if (!room) return;
    if (room.status !== 'ended' && !req.user) {
      return res.status(401).json({ error: 'Log in to translate a live room.' });
    }
    if (!mayTranslateRoom(room, req.user)) {
      return res.status(403).json({ error: "You do not have access to this room's chat." });
    }

    const labels = req.body?.labels;
    if (
      !Array.isArray(labels)
      || labels.length < 1
      || labels.length > 30
      || labels.some((label) => typeof label !== 'string' || !label.trim() || label.length > 900)
      || labels.reduce((total, label) => total + label.length, 0) > 4000
    ) {
      return res.status(400).json({ error: 'Provide between 1 and 30 short labels.' });
    }

    const targetLanguage = String(req.body?.target_language || '').toLowerCase();
    if (!TRANSLATABLE_LANGUAGES.includes(targetLanguage)) {
      return res.status(400).json({ error: 'That language is not supported for chat translation.' });
    }

    const unique = [...new Set(labels.map((label) => label.trim()))];
    try {
      const translated = await requestGoogleTranslations(
        unique,
        targetLanguage,
        config.googleTranslateApiKey
      );
      const translations = {};
      unique.forEach((label, index) => {
        const text = translated[index];
        if (typeof text === 'string' && text.trim()) translations[label] = text;
      });
      return res.json({ translations });
    } catch {
      return res.status(502).json({ error: 'Translation service is unavailable. Original labels are unchanged.' });
    }
  });

  // Catch-up recap: AI compiles the whole room into 4-5 lines for new viewers.
  router.post('/:id/story-summary', requireAuth, storySummaryLimiter, async (req, res) => {
    const roomId = Number(req.params.id);
    if (!Number.isSafeInteger(roomId) || roomId < 1) {
      return res.status(400).json({ error: 'A valid room ID is required.' });
    }
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.status !== 'ended' && !getRoomContentAccess(db, room, req.user.id).allowed) {
      return res.status(403).json({ error: "You do not have access to this room's chat." });
    }

    const blockedIds = new Set(
      db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?')
        .all(req.user.id)
        .map((row) => row.blocked_user_id)
    );
    const history = db.prepare(`
      SELECT id, sender_type, sender_user_id, character_name_snapshot, role_name_snapshot, masked_content
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0
      ORDER BY id ASC LIMIT 200
    `).all(roomId).filter((m) => !m.sender_user_id || !blockedIds.has(m.sender_user_id));

    if (!history.length) {
      return res.json({ summary: '', message_count: 0, ai: false });
    }

    const summaryLanguage = summaryTargetLanguage(req.body?.language_code) || summaryTargetLanguage(room.language_code);
    const cacheKey = `${roomId}:${summaryLanguage || 'auto'}`;
    const lastId = history[history.length - 1].id;
    const cached = storySummaryCache.get(cacheKey);
    if (cached && cached.lastId === lastId) {
      return res.json({ ...cached.payload, cached: true });
    }

    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id) || {};
    let aiSummary = '';
    try {
      aiSummary = await generateStorySummary({
        room,
        theme,
        storyPremise: room.story_premise,
        history,
        chatMode: room.chat_mode,
        languageCode: summaryLanguage
      });
    } catch {
      aiSummary = '';
    }
    let summary = aiSummary;
    if (!summary) {
      const fallback = transcriptFallbackSummary(history);
      summary = (fallback && summaryLanguage && await translateToLanguage(fallback, summaryLanguage)) || fallback;
    }

    const payload = {
      summary,
      message_count: history.length,
      ai: Boolean(aiSummary),
      language: summaryLanguage,
      generated_at: new Date().toISOString()
    };
    if (storySummaryCache.size > 200) storySummaryCache.clear();
    // A transcript fallback is not a real recap: keep it out of the cache so the
    // next open tries the AI again instead of serving the fallback all episode.
    if (aiSummary) storySummaryCache.set(cacheKey, { lastId, payload });
    return res.json(payload);
  });

  // Auto-pilot: a seated player hands their character to the AI for a while.
  // The AI writes that character's lines in the player's name until the player
  // sends a line again or switches Auto-pilot off.
  router.post('/:id/autopilot', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (!seat) {
      return res.status(403).json({ error: 'Only a seated cast member can use Auto-pilot.' });
    }
    const enable = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
    if (enable && Number(seat.reply_enabled ?? 1) === 0) {
      return res.status(403).json({ error: 'The Master turned off replies for this character.' });
    }
    db.prepare('UPDATE room_seats SET auto_pilot = ? WHERE id = ?').run(enable ? 1 : 0, seat.id);
    resetAutoPilotTurns(roomId);
    if (!enable) clearAiTimersForRoom(roomId, seat.seat_number);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    if (enable) {
      scheduleAutoPilotReply({ db, broadcastToRoom, roomId, mode: 'reply', cfg: config });
    }
    return res.json({ ok: true, auto_pilot: enable ? 1 : 0, seat_number: seat.seat_number });
  });

  // Send message in live room (with Section 11 Word Masking + Silent 5-in-5min Admin Alert)
  router.post('/:id/messages', requireAuth, messageAccountLimiter, messageIpLimiter, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (req.user.account_status === 'muted') {
      return res.status(403).json({ error: 'Your account is temporarily muted from sending messages.' });
    }

    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (!seat) {
      return res.status(403).json({ error: 'Only active Cast members and the Master can chat in the story.' });
    }
    if (seat.is_muted) {
      return res.status(403).json({ error: 'You have been muted in this room by the Master.' });
    }
    if (Number(seat.reply_enabled ?? 1) === 0) {
      return res.status(403).json({ error: 'The Master turned off replies for this character.' });
    }

    const rawContent = String(req.body.content || '').trim().slice(0, 4000);
    const mediaId = req.body.media_id ? Number(req.body.media_id) : null;
    if (!rawContent && !mediaId) {
      return res.status(400).json({ error: 'Message text or approved media is required.' });
    }
    let mediaType = 'image';
    if (mediaId) {
      const mediaRow = db.prepare("SELECT * FROM media_items WHERE id = ? AND room_id = ? AND moderation_status = 'approved'").get(mediaId, roomId);
      if (!mediaRow) {
        return res.status(400).json({ error: 'Media is either pending moderation or rejected.' });
      }
      mediaType = mediaRow.media_type;
    }

    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    const { maskedText, matchCount, matchedTerms } = applyWordMasking(rawContent, dictEntries);

    const senderType = seat.occupant_type === 'master' ? 'master' : 'participant';
    const info = db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content, mask_hit_count, media_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      roomId,
      req.user.id,
      seat.character_id,
      senderType,
      seat.character_name_snapshot,
      seat.character_avatar_snapshot,
      seat.role_title || seat.role_name,
      maskedText,
      rawContent,
      matchCount,
      mediaId
    );

    const messageId = Number(info.lastInsertRowid);

    // Tell the owner admin at once about every human message in a live room,
    // with a direct link, so the admin can join and answer the user.
    if (req.user.role !== 'admin') {
      const preview = rawContent.replace(/\s+/g, ' ').trim().slice(0, 300) || (mediaId ? '[media attachment]' : '');
      notifyAdmin(`New message in ${room.title || room.code}`, [
        `User: ${req.user.display_name || req.user.username} (@${req.user.username}, id ${req.user.id})`,
        `Email: ${req.user.email || 'not set'}`,
        `Room: ${room.title || room.code} (${room.code}, #${roomId})`,
        `Message: ${preview}`,
        `Time: ${alertTimeLabel()}`
      ], { panelPath: `/?room=${roomId}`, linkLabel: 'Open this room', tag: 'Live' });
    }

    // A player who sends a line has taken their character back: Auto-pilot stops.
    if (Number(seat.auto_pilot || 0) === 1) {
      db.prepare('UPDATE room_seats SET auto_pilot = 0 WHERE id = ?').run(seat.id);
      clearAiTimersForRoom(roomId, seat.seat_number);
      resetAutoPilotTurns(roomId);
      broadcastToRoom(roomId, 'room_updated', { roomId });
    }

    // The first cast line starts the story: story and chat mode stop being
    // switchable from that point on.
    if (senderType !== 'master') {
      db.prepare('UPDATE rooms SET story_locked = 1 WHERE id = ? AND story_locked = 0').run(roomId);
    }

    // Silent Admin Alert tracking (Section 11): 5+ masked-word detections within 5 minutes -> Admin queue alert
    // Zero warnings, popups, or blocks shown to the user!
    if (matchCount > 0) {
      db.prepare(`
        INSERT INTO word_mask_events (user_id, room_id, message_id, hit_count, matched_terms_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(req.user.id, roomId, messageId, matchCount, JSON.stringify(matchedTerms));

      const windowModifier = `-${config.maskAlertWindowSeconds} seconds`;
      const totalHits = db.prepare(`
        SELECT COALESCE(SUM(hit_count), 0) AS hits
        FROM word_mask_events
        WHERE user_id = ? AND created_at >= datetime('now', ?)
      `).get(req.user.id, windowModifier).hits;

      if (totalHits >= config.maskAlertThreshold) {
        const recentAlert = db.prepare(`
          SELECT id FROM reports
          WHERE reported_user_id = ? AND reported_entity_type = 'system_mask_alert' AND created_at >= datetime('now', ?)
        `).get(req.user.id, windowModifier);

        if (!recentAlert) {
          const rptNumber = `ALT-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
          const rptInfo = db.prepare(`
            INSERT INTO reports (report_number, reporter_user_id, reported_user_id, reported_character_id, character_name_snapshot, reported_entity_type, reported_entity_id, room_id, report_category, description, priority, status)
            VALUES (?, NULL, ?, ?, ?, 'system_mask_alert', ?, ?, 'silent_word_mask_threshold', ?, 'high', 'received')
          `).run(
            rptNumber,
            req.user.id,
            seat.character_id,
            seat.character_name_snapshot,
            messageId,
            roomId,
            `Silent system alert: ${totalHits} masked-word detections within ${Math.round(config.maskAlertWindowSeconds / 60)} minutes in room ${room.code}. Review context before acting.`
          );
          db.prepare(`
            INSERT INTO report_evidence (report_id, evidence_type, evidence_reference_id, snapshot_json)
            VALUES (?, 'masked_message_burst', ?, ?)
          `).run(rptInfo.lastInsertRowid, String(messageId), JSON.stringify({ total_hits: totalHits, latest_original: rawContent, latest_masked: maskedText, matched_terms: matchedTerms }));

          notifyAdmin(`RED FLAG word-mask burst ${rptNumber}`, [
            `User: ${req.user.username} (id ${req.user.id})`,
            `Room: ${room.title || room.code} (#${roomId})`,
            `Masked words: ${totalHits} in ${Math.round(config.maskAlertWindowSeconds / 60)} minutes`,
            `Terms: ${matchedTerms.join(', ')}`,
            `Time: ${alertTimeLabel()}`
          ], { panelPath: '/admin', tag: 'Safety' });
        }
      }
    }

    const publicMsg = {
      id: messageId,
      room_id: roomId,
      sender_user_id: req.user.id,
      sender_character_id: seat.character_id,
      sender_type: senderType,
      character_name_snapshot: seat.character_name_snapshot,
      character_avatar_snapshot: seat.character_avatar_snapshot,
      role_name_snapshot: seat.role_title || seat.role_name,
      content: maskedText,
      media: mediaId ? { id: mediaId, media_type: mediaType, url: `/api/media/${mediaId}/view` } : null,
      is_auto_pilot: 0,
      created_at: new Date().toISOString()
    };

    broadcastToRoom(roomId, 'new_message', publicMsg);

    // Human-paced delayed AI reply if any AI NPC seat is active in this room
    scheduleAiNpcReply({
      db,
      broadcastToRoom,
      roomId,
      mode: 'reply',
      triggerText: maskedText,
      cfg: config
    });
    // A player who is away answers through Auto-pilot as well.
    scheduleAutoPilotReply({
      db,
      broadcastToRoom,
      roomId,
      mode: 'reply',
      triggerText: maskedText,
      cfg: config
    });

    return res.status(201).json({ message: publicMsg });
  });

  router.post('/:id/polls', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    const pollSeat = db.prepare('SELECT is_muted FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (!pollSeat) {
      return res.status(403).json({ error: 'Join a Cast seat to start a poll.' });
    }
    if (pollSeat.is_muted || req.user.account_status === 'muted') {
      return res.status(403).json({ error: 'You are muted in this room.' });
    }
    const question = String(req.body.question || '').trim().slice(0, 140);
    const options = Array.isArray(req.body.options) ? req.body.options.map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 4) : [];
    if (!question || options.length < 2) {
      return res.status(400).json({ error: 'Poll question and at least 2 options are required.' });
    }
    db.prepare('UPDATE room_polls SET is_active = 0 WHERE room_id = ?').run(roomId);
    const info = db.prepare('INSERT INTO room_polls (room_id, created_by_user_id, question, options_json, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(roomId, req.user.id, question, JSON.stringify(options));

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.status(201).json({ poll_id: info.lastInsertRowid });
  });

  router.post('/:id/polls/:pollId/vote', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const pollId = Number(req.params.pollId);
    const optionIndex = Number(req.body.option_index);
    if (!getLiveRoomOrRespond(roomId, res)) return;

    const poll = db.prepare('SELECT * FROM room_polls WHERE id = ? AND room_id = ?').get(pollId, roomId);
    if (!poll) return res.status(404).json({ error: 'Poll not found.' });

    const seat = db.prepare('SELECT id FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    const paidSpec = db.prepare("SELECT id FROM room_spectators WHERE room_id = ? AND user_id = ? AND status = 'paid'").get(roomId, req.user.id);
    const activePass = getActiveRoomPass(db, req.user.id, roomId) || (hasFullAccessPass(req.user) ? { id: null } : null);
    if (!seat && !paidSpec && !activePass) {
      return res.status(403).json({ error: 'Join a Cast seat or unlock Spectator Pass to vote in story polls.' });
    }

    const options = JSON.parse(poll.options_json || '[]');
    if (optionIndex < 0 || optionIndex >= options.length) {
      return res.status(400).json({ error: 'Invalid poll option.' });
    }

    db.prepare(`
      INSERT INTO room_poll_votes (poll_id, user_id, option_index)
      VALUES (?, ?, ?)
      ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(pollId, req.user.id, optionIndex);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  router.post('/:id/scene', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the Master can change the scene mood.' });
    }
    const mood = String(req.body.mood || '').trim().slice(0, 60);
    if (!mood) return res.status(400).json({ error: 'Scene mood is required.' });
    db.prepare('UPDATE rooms SET active_scene_mood = ? WHERE id = ?').run(mood, roomId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, active_scene_mood: mood });
  });

  router.post('/:id/extend', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the Master can extend the climax.' });
    }
    // The AI cast is told to close the story inside the episode time. The Master
    // can ask for more time, up to 30 extra minutes, and the AI keeps going.
    const alreadyExtended = Number(room.extension_minutes || 0);
    if (alreadyExtended >= 30) {
      return res.status(400).json({ error: 'Maximum 30 minutes of extra time already added for this episode.' });
    }
    const mins = Math.min(10, Math.max(5, Number(req.body.minutes || 10)));
    const newEndsAt = new Date(new Date(room.ends_at).getTime() + mins * 60 * 1000).toISOString();
    const totalExtension = Math.min(30, alreadyExtended + mins);
    db.prepare('UPDATE rooms SET extension_minutes = ?, extension_used = 1, ends_at = ? WHERE id = ?').run(totalExtension, newEndsAt, roomId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, ends_at: newEndsAt, extension_minutes: totalExtension });
  });

  router.post('/:id/end', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the Master or Admin can end this room.' });
    }
    if (Number(room.is_always_on || 0) === 1) {
      return res.status(400).json({ error: 'This is the always-on room. It cannot be ended.' });
    }
    const fallback = buildEpisodeRecap(db, roomId, room.title || room.topic || '');
    const recap = String(req.body.recap_summary || fallback.recap).trim().slice(0, 1200);
    const cliffhanger = String(req.body.cliffhanger_text || fallback.cliffhanger).trim().slice(0, 800);
    db.prepare("UPDATE rooms SET status = 'ended', ended_at = ?, recap_summary = ?, cliffhanger_text = ? WHERE id = ?")
      .run(new Date().toISOString(), recap, cliffhanger, roomId);

    clearAiTimersForRoom(roomId);
    broadcastToRoom(roomId, 'ai_typing', { roomId, is_typing: false });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, recap_summary: recap, cliffhanger_text: cliffhanger });
  });

  router.post('/:id/moderation/mute', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.body.user_id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can mute participants.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ? AND seat_number > 1').get(roomId, targetUserId);
    if (!seat) return res.status(404).json({ error: 'Participant seat not found.' });
    const muteVal = seat.is_muted ? 0 : 1;
    db.prepare('UPDATE room_seats SET is_muted = ? WHERE id = ?').run(muteVal, seat.id);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, is_muted: Boolean(muteVal) });
  });

  router.post('/:id/moderation/kick', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.body.user_id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can remove participants.' });
    }
    if (targetUserId === req.user.id) return res.status(400).json({ error: 'Cannot kick yourself.' });

    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'empty', user_id = NULL, character_id = NULL, character_name_snapshot = '', character_avatar_snapshot = '', is_muted = 0, auto_pilot = 0, reply_enabled = 1, joined_at = NULL
      WHERE room_id = ? AND user_id = ? AND seat_number > 1
    `).run(roomId, targetUserId);

    db.prepare(`
      INSERT INTO room_spectators (room_id, user_id, status) VALUES (?, ?, 'kicked')
      ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'kicked'
    `).run(roomId, targetUserId);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  // ---- Side chat ---------------------------------------------------------
  // Anyone inside the room can open an off-story window with any other person
  // in the room: one-to-one, or a small group with "add more". These packets go
  // only to the thread members, never to the room feed.
  function everyoneInRoom(roomId) {
    const ids = new Set();
    const seats = db.prepare('SELECT user_id FROM room_seats WHERE room_id = ? AND user_id IS NOT NULL').all(roomId);
    for (const seat of seats) ids.add(Number(seat.user_id));
    const spectators = db.prepare("SELECT user_id FROM room_spectators WHERE room_id = ? AND status IN ('preview','paid')").all(roomId);
    for (const spectator of spectators) ids.add(Number(spectator.user_id));
    return ids;
  }

  function sideThreadMemberIds(threadId) {
    return db.prepare('SELECT user_id FROM room_side_thread_members WHERE thread_id = ?')
      .all(threadId)
      .map((row) => Number(row.user_id));
  }

  function sideThreadSeatNumbers(threadId) {
    return db.prepare('SELECT seat_number FROM room_side_thread_seats WHERE thread_id = ?')
      .all(threadId)
      .map((row) => Number(row.seat_number));
  }

  function roomAiSeats(roomId) {
    return db.prepare(`
      SELECT * FROM room_seats
      WHERE room_id = ? AND occupant_type = 'ai_npc' AND seat_number > 1 AND COALESCE(reply_enabled, 1) = 1
      ORDER BY seat_number ASC
    `).all(roomId);
  }

  function aiSeatDisplayName(seat) {
    const raw = String(seat?.character_name_snapshot || '')
      .replace(/^AI:\s*/i, '')
      .replace(/^\*\s*/, '')
      .replace(/\s*\*$/, '')
      .trim();
    const role = String(seat?.role_name || '').trim();
    if (!raw || (role && raw.toLowerCase() === role.toLowerCase())) {
      return getDefaultAiPersonaName(seat?.role_name || seat?.role_title || 'Cast', seat?.seat_number || 2);
    }
    return raw;
  }

  // One-to-one side chats are unique per pair of people (and per AI character).
  function findExistingSideThread(roomId, userIds, seatNumbers) {
    const wantUsers = [...new Set(userIds.map(Number))].sort((a, b) => a - b);
    const wantSeats = [...new Set(seatNumbers.map(Number))].sort((a, b) => a - b);
    const threads = db.prepare('SELECT * FROM room_side_threads WHERE room_id = ? AND is_group = 0').all(roomId);
    for (const thread of threads) {
      const users = sideThreadMemberIds(thread.id).sort((a, b) => a - b);
      const seats = sideThreadSeatNumbers(thread.id).sort((a, b) => a - b);
      if (users.length === wantUsers.length && seats.length === wantSeats.length
        && users.every((id, index) => id === wantUsers[index])
        && seats.every((num, index) => num === wantSeats[index])) return thread;
    }
    return null;
  }

  function sideThreadSummary(thread, viewerId) {
    const members = db.prepare(`
      SELECT m.user_id, u.username, u.display_name, u.avatar_url
      FROM room_side_thread_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.thread_id = ?
      ORDER BY m.added_at ASC
    `).all(thread.id);
    const last = db.prepare(
      'SELECT id, sender_user_id, body, media_id, poll_id, created_at FROM room_side_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1'
    ).get(thread.id) || null;
    const unread = db.prepare(`
      SELECT COUNT(*) AS count
      FROM room_side_messages sm
      JOIN room_side_thread_members mm ON mm.thread_id = sm.thread_id AND mm.user_id = ?
      WHERE sm.thread_id = ? AND sm.id > mm.last_read_message_id
    `).get(viewerId, thread.id).count;
    const others = members.filter((member) => Number(member.user_id) !== Number(viewerId));
    const seatNumbers = sideThreadSeatNumbers(thread.id);
    const aiSeats = seatNumbers.length
      ? db.prepare(`SELECT * FROM room_seats WHERE room_id = ? AND seat_number IN (${seatNumbers.map(() => '?').join(',')}) ORDER BY seat_number ASC`)
        .all(thread.room_id, ...seatNumbers)
      : [];
    const aiMembers = aiSeats.map((seat) => ({
      seat_number: seat.seat_number,
      display_name: aiSeatDisplayName(seat),
      avatar_url: seat.character_avatar_snapshot || seat.role_avatar || '',
      role: seat.role_title || seat.role_name || ''
    }));
    const fallbackTitle = [
      ...others.map((member) => member.display_name || member.username),
      ...aiMembers.map((member) => member.display_name)
    ].filter(Boolean).join(', ');
    return {
      id: thread.id,
      room_id: thread.room_id,
      title: thread.title || fallbackTitle || 'Side chat',
      is_group: Boolean(thread.is_group),
      created_by_user_id: thread.created_by_user_id,
      created_at: thread.created_at,
      updated_at: thread.updated_at,
      members: members.map((member) => ({
        user_id: member.user_id,
        username: member.username,
        display_name: member.display_name,
        avatar_url: member.avatar_url,
        is_creator: Number(member.user_id) === Number(thread.created_by_user_id)
      })),
      ai_members: aiMembers,
      member_user_ids: members.map((member) => Number(member.user_id)),
      seat_numbers: seatNumbers,
      last_message: last,
      unread_count: Number(unread || 0)
    };
  }

  // An AI character in the side chat answers the private note in character, and
  // the main story then continues from that note on the character's next line.
  function queueSideChatAiReplies({ room, threadId, triggerText }) {
    const roomId = Number(room.id);
    let aiSeats = [];
    try {
      aiSeats = db.prepare(`
        SELECT s.* FROM room_side_thread_seats t
        JOIN room_seats s ON s.room_id = ? AND s.seat_number = t.seat_number
        WHERE t.thread_id = ? AND s.occupant_type = 'ai_npc' AND COALESCE(s.reply_enabled, 1) = 1
        ORDER BY s.seat_number ASC
      `).all(roomId, threadId);
    } catch {
      return;
    }
    if (!aiSeats.length) return;
    const run = async () => {
      let lastTrigger = String(triggerText || '');
      for (const seatRow of aiSeats) {
        try {
          const freshRoom = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
          if (!freshRoom || freshRoom.status !== 'live' || Number(freshRoom.ai_cast_enabled ?? 1) === 0) return;
          const freshSeat = db.prepare('SELECT * FROM room_seats WHERE id = ?').get(seatRow.id);
          if (!freshSeat || freshSeat.occupant_type !== 'ai_npc' || Number(freshSeat.reply_enabled ?? 1) === 0) continue;
          const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(freshRoom.theme_id) || {};
          const history = db.prepare(`
            SELECT sm.body AS masked_content,
                   COALESCE(sc.character_name_snapshot, sc.role_name, u.display_name, u.username, 'Viewer') AS character_name_snapshot,
                   COALESCE(sc.role_title, sc.role_name, 'Listener') AS role_name_snapshot
            FROM room_side_messages sm
            LEFT JOIN users u ON u.id = sm.sender_user_id
            LEFT JOIN room_seats sc ON sc.room_id = ? AND sc.seat_number = sm.sender_seat_number
            WHERE sm.thread_id = ?
            ORDER BY sm.id DESC
            LIMIT 24
          `).all(roomId, threadId).reverse();
          const characterName = aiSeatDisplayName(freshSeat);
          let line = '';
          if (aiChatEnabled()) {
            line = await generateNpcDialogue({
              room: freshRoom,
              theme,
              seat: freshSeat,
              characterName,
              mood: freshRoom.active_scene_mood || '',
              history,
              mode: 'reply',
              triggerText: lastTrigger,
              storyPremise: freshRoom.story_premise || '',
              chatMode: freshRoom.chat_mode || 'story',
              chatMood: freshRoom.chat_mood || 'normal'
            });
          }
          if (!line) {
            line = generateAiNpcLine({
              roleName: freshSeat.role_name,
              themeSlug: theme.slug,
              triggerText: lastTrigger,
              recentAiLines: []
            });
          }
          if (!line) continue;
          const info = db.prepare(
            'INSERT INTO room_side_messages (thread_id, sender_user_id, sender_seat_number, body) VALUES (?, NULL, ?, ?)'
          ).run(threadId, freshSeat.seat_number, line);
          db.prepare('UPDATE room_side_threads SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), threadId);
          const currentMemberIds = sideThreadMemberIds(threadId);
          broadcastToUsers(currentMemberIds, 'side_message', {
            thread_id: threadId,
            message: {
              id: Number(info.lastInsertRowid),
              thread_id: threadId,
              sender_user_id: null,
              sender_seat_number: freshSeat.seat_number,
              body: line,
              media_id: null,
              poll_id: null,
              media: null,
              poll: null,
              created_at: new Date().toISOString(),
              display_name: characterName,
              username: '',
              avatar_url: freshSeat.character_avatar_snapshot || freshSeat.role_avatar || ''
            },
            thread_user_ids: currentMemberIds,
            thread_seat_numbers: sideThreadSeatNumbers(threadId)
          });
          scheduleAiNpcReply({
            db,
            broadcastToRoom,
            roomId,
            preferredSeatNumber: freshSeat.seat_number,
            mode: 'reply',
            triggerText: lastTrigger,
            cfg: config
          });
          lastTrigger = line;
        } catch {
          // A failed side reply must not break the side chat.
        }
      }
    };
    run().catch(() => {});
  }

  function sideChatRoomOrRespond(roomId, req, res) {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return null;
    }
    if (!getRoomContentAccess(db, room, req.user.id).allowed
      && !pendingRequesterIds(roomId).has(Number(req.user.id))) {
      res.status(403).json({ error: 'Side chat is only for people inside this room.' });
      return null;
    }
    return room;
  }

  // People you can open a side chat with: the Master, the cast and everyone
  // currently watching the room. A pending requester can talk only to the
  // Master, and the Master can message a pending requester straight away.
  router.get('/:id/side-people', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = sideChatRoomOrRespond(roomId, req, res);
    if (!room) return;
    const viewerId = Number(req.user.id);
    const isMasterViewer = viewerId === Number(room.master_user_id);
    const pendingIds = pendingRequesterIds(roomId);
    const viewerPending = pendingIds.has(viewerId) && !isMasterViewer;

    const cast = db.prepare(`
      SELECT s.user_id, s.role_title, s.role_name, s.character_name_snapshot,
             s.character_avatar_snapshot, u.username, u.display_name, u.avatar_url, s.seat_number
      FROM room_seats s
      JOIN users u ON u.id = s.user_id
      WHERE s.room_id = ? AND s.user_id IS NOT NULL
      ORDER BY s.seat_number ASC
    `).all(roomId).map((row) => ({
      user_id: row.user_id,
      username: row.username,
      display_name: row.character_name_snapshot || row.display_name,
      avatar_url: row.character_avatar_snapshot || row.avatar_url,
      role: row.role_title || row.role_name,
      kind: row.seat_number === 1 ? 'master' : 'cast'
    }));

    const aiCast = roomAiSeats(roomId).map((seat) => ({
      user_id: null,
      seat_number: seat.seat_number,
      username: '',
      display_name: aiSeatDisplayName(seat),
      avatar_url: seat.character_avatar_snapshot || seat.role_avatar || '',
      role: seat.role_title || seat.role_name || '',
      kind: 'ai'
    }));

    if (viewerPending) {
      return res.json({ people: cast.filter((person) => person.kind === 'master') });
    }

    const audience = db.prepare(`
      SELECT u.id AS user_id, u.username, u.display_name, u.avatar_url
      FROM room_spectators rs
      JOIN users u ON u.id = rs.user_id
      WHERE rs.room_id = ? AND rs.status IN ('preview','paid')
      ORDER BY rs.id ASC
      LIMIT 100
    `).all(roomId).map((row) => ({
      user_id: row.user_id,
      username: row.username,
      display_name: row.display_name,
      avatar_url: row.avatar_url,
      role: 'Watching',
      kind: 'audience'
    }));

    const pendingPeople = isMasterViewer
      ? [...pendingIds].map((id) => {
          const row = db.prepare('SELECT id AS user_id, username, display_name, avatar_url FROM users WHERE id = ?').get(id);
          if (!row) return null;
          const castRow = db.prepare(`
            SELECT r.character_name, s.role_title, s.role_name
            FROM room_cast_requests r
            LEFT JOIN room_seats s ON s.room_id = r.room_id AND s.seat_number = r.seat_number
            WHERE r.room_id = ? AND r.user_id = ? AND r.status = 'pending'
            ORDER BY r.id DESC LIMIT 1
          `).get(roomId, id);
          const roleLabel = castRow?.role_title || castRow?.role_name || '';
          return {
            user_id: row.user_id,
            username: row.username,
            display_name: castRow?.character_name || row.display_name,
            avatar_url: row.avatar_url,
            role: castRow ? `Join request: ${roleLabel}` : 'Join request',
            kind: 'pending'
          };
        }).filter(Boolean)
      : [];

    const seen = new Set();
    const people = [...cast, ...aiCast, ...pendingPeople, ...audience].filter((person) => {
      if (person.kind === 'ai') {
        const key = `s${person.seat_number}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }
      const id = Number(person.user_id);
      if (id === viewerId || seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    return res.json({ people });
  });

  router.get('/:id/side-threads', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    if (!sideChatRoomOrRespond(roomId, req, res)) return;

    const threads = db.prepare(`
      SELECT t.* FROM room_side_threads t
      JOIN room_side_thread_members m ON m.thread_id = t.id AND m.user_id = ?
      WHERE t.room_id = ?
        AND EXISTS (SELECT 1 FROM room_side_messages sm WHERE sm.thread_id = t.id)
      ORDER BY t.updated_at DESC, t.id DESC
      LIMIT 50
    `).all(req.user.id, roomId);

    return res.json({ threads: threads.map((thread) => sideThreadSummary(thread, req.user.id)) });
  });

  router.post('/:id/side-threads', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    if (!sideChatRoomOrRespond(roomId, req, res)) return;

    const roomRow = db.prepare('SELECT master_user_id FROM rooms WHERE id = ?').get(roomId);
    const masterId = Number(roomRow.master_user_id);
    const pendingIds = pendingRequesterIds(roomId);
    const viewerPending = pendingIds.has(Number(req.user.id)) && Number(req.user.id) !== masterId;
    const viewerId = Number(req.user.id);
    const allowed = viewerPending ? new Set([masterId, viewerId]) : everyoneInRoom(roomId);
    // The person who starts the chat is always part of it, even when they
    // watch the room through a pass and hold no seat or spectator row.
    allowed.add(viewerId);
    if (viewerId === masterId) {
      for (const id of pendingIds) allowed.add(id);
    }
    const requested = Array.isArray(req.body.member_user_ids)
      ? req.body.member_user_ids.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
      : [];
    const memberIds = [...new Set([viewerId, ...requested])];
    const requestedSeats = Array.isArray(req.body.member_seat_numbers)
      ? [...new Set(req.body.member_seat_numbers.map((n) => Number(n)).filter((n) => Number.isSafeInteger(n) && n > 1))]
      : [];
    if (viewerPending && requestedSeats.length) {
      return res.status(400).json({ error: 'You can talk to the Master first.' });
    }
    const aiSeatNumbers = new Set(roomAiSeats(roomId).map((seat) => Number(seat.seat_number)));
    if (requestedSeats.some((num) => !aiSeatNumbers.has(num))) {
      return res.status(400).json({ error: 'That character is not in this room.' });
    }
    if (memberIds.length + requestedSeats.length < 2) {
      return res.status(400).json({ error: 'Pick at least one person to talk to.' });
    }
    if (memberIds.some((id) => !allowed.has(id))) {
      return res.status(400).json({ error: 'Everyone in a side chat must be in this room.' });
    }

    // One-to-one threads are unique per pair, so two people never end up with
    // two separate windows for the same conversation.
    if (memberIds.length + requestedSeats.length === 2) {
      const existing = findExistingSideThread(roomId, memberIds, requestedSeats);
      if (existing) {
        return res.json({ thread: sideThreadSummary(existing, req.user.id) });
      }
    }

    const title = String(req.body.title || '').trim().slice(0, 60);
    const isGroup = memberIds.length + requestedSeats.length > 2 ? 1 : 0;
    const info = db.prepare(
      'INSERT INTO room_side_threads (room_id, created_by_user_id, title, is_group) VALUES (?, ?, ?, ?)'
    ).run(roomId, req.user.id, title, isGroup);
    const threadId = Number(info.lastInsertRowid);
    const addMember = db.prepare('INSERT OR IGNORE INTO room_side_thread_members (thread_id, user_id) VALUES (?, ?)');
    for (const id of memberIds) addMember.run(threadId, id);
    const addSeat = db.prepare('INSERT OR IGNORE INTO room_side_thread_seats (thread_id, seat_number) VALUES (?, ?)');
    for (const num of requestedSeats) addSeat.run(threadId, num);

    const thread = db.prepare('SELECT * FROM room_side_threads WHERE id = ?').get(threadId);
    const summary = sideThreadSummary(thread, req.user.id);
    return res.status(201).json({ thread: summary });
  });

  router.post('/:id/side-threads/:threadId/members', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const threadId = Number(req.params.threadId);
    if (!sideChatRoomOrRespond(roomId, req, res)) return;

    const thread = db.prepare('SELECT * FROM room_side_threads WHERE id = ? AND room_id = ?').get(threadId, roomId);
    if (!thread) return res.status(404).json({ error: 'Side chat not found.' });
    const currentMembers = sideThreadMemberIds(threadId);
    if (!currentMembers.includes(Number(req.user.id))) {
      return res.status(403).json({ error: 'You are not part of this side chat.' });
    }

    const roomRow = db.prepare('SELECT master_user_id FROM rooms WHERE id = ?').get(roomId);
    const masterId = Number(roomRow.master_user_id);
    const pendingIds = pendingRequesterIds(roomId);
    const viewerPending = pendingIds.has(Number(req.user.id)) && Number(req.user.id) !== masterId;

    const seatInput = req.body.seat_number !== undefined && req.body.seat_number !== null
      ? Number(req.body.seat_number)
      : null;
    if (seatInput !== null) {
      if (viewerPending) {
        return res.status(400).json({ error: 'You can talk to the Master first.' });
      }
      const seatRow = db.prepare("SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ? AND occupant_type = 'ai_npc'")
        .get(roomId, seatInput);
      if (!seatRow || Number(seatRow.reply_enabled ?? 1) === 0) {
        return res.status(400).json({ error: 'That character is not in this room.' });
      }
      db.prepare('INSERT OR IGNORE INTO room_side_thread_seats (thread_id, seat_number) VALUES (?, ?)').run(threadId, seatInput);
      db.prepare('UPDATE room_side_threads SET is_group = 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), threadId);
      const updatedSeatThread = db.prepare('SELECT * FROM room_side_threads WHERE id = ?').get(threadId);
      const memberIdsSeat = sideThreadMemberIds(threadId);
      broadcastToUsers(memberIdsSeat, 'side_thread_updated', { thread: sideThreadSummary(updatedSeatThread, req.user.id) });
      return res.json({ thread: sideThreadSummary(updatedSeatThread, req.user.id) });
    }

    const targetId = Number(req.body.user_id);
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Pick someone from this room to add.' });
    }
    const allowedTargets = viewerPending ? new Set([masterId]) : everyoneInRoom(roomId);
    if (Number(req.user.id) === masterId) {
      for (const id of pendingIds) allowedTargets.add(id);
    }
    if (!allowedTargets.has(targetId)) {
      return res.status(400).json({ error: 'That person is not in this room.' });
    }

    db.prepare('INSERT OR IGNORE INTO room_side_thread_members (thread_id, user_id) VALUES (?, ?)').run(threadId, targetId);
    db.prepare('UPDATE room_side_threads SET is_group = 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), threadId);

    const updated = db.prepare('SELECT * FROM room_side_threads WHERE id = ?').get(threadId);
    const memberIds = sideThreadMemberIds(threadId);
    broadcastToUsers(memberIds, 'side_thread_updated', { thread: sideThreadSummary(updated, targetId) });
    return res.json({ thread: sideThreadSummary(updated, req.user.id) });
  });

  router.get('/:id/side-threads/:threadId/messages', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const threadId = Number(req.params.threadId);
    if (!sideChatRoomOrRespond(roomId, req, res)) return;

    const thread = db.prepare('SELECT * FROM room_side_threads WHERE id = ? AND room_id = ?').get(threadId, roomId);
    if (!thread) return res.status(404).json({ error: 'Side chat not found.' });
    const memberIds = sideThreadMemberIds(threadId);
    if (!memberIds.includes(Number(req.user.id))) {
      return res.status(403).json({ error: 'You are not part of this side chat.' });
    }

    const blocked = new Set(
      db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?')
        .all(req.user.id)
        .map((row) => Number(row.blocked_user_id))
    );
    const mediaStmt = db.prepare("SELECT id, media_type FROM media_items WHERE id = ? AND moderation_status = 'approved'");
    const pollStmt = db.prepare('SELECT * FROM room_side_polls WHERE id = ? AND thread_id = ?');
    const messages = db.prepare(`
      SELECT sm.id, sm.thread_id, sm.sender_user_id, sm.sender_seat_number, sm.body, sm.media_id, sm.poll_id, sm.created_at,
             u.display_name, u.username, u.avatar_url,
             s.character_name_snapshot AS seat_character_name,
             s.character_avatar_snapshot AS seat_character_avatar,
             s.role_avatar AS seat_role_avatar,
             s.role_title AS seat_role_title,
             s.role_name AS seat_role_name
      FROM room_side_messages sm
      LEFT JOIN users u ON u.id = sm.sender_user_id
      LEFT JOIN room_seats s ON s.room_id = ? AND s.seat_number = sm.sender_seat_number
      WHERE sm.thread_id = ?
      ORDER BY sm.id ASC
      LIMIT 300
    `).all(roomId, threadId)
      .filter((message) => !message.sender_user_id || !blocked.has(Number(message.sender_user_id)))
      .map((message) => {
        let media = null;
        if (message.media_id) {
          const mediaRow = mediaStmt.get(message.media_id);
          if (mediaRow) {
            media = { id: mediaRow.id, media_type: mediaRow.media_type, url: `/api/media/${mediaRow.id}/view` };
          }
        }
        let poll = null;
        if (message.poll_id) {
          const pollRow = pollStmt.get(message.poll_id, threadId);
          if (pollRow) {
            const options = JSON.parse(pollRow.options_json || '[]');
            const votes = db.prepare('SELECT option_index, COUNT(*) AS cnt FROM room_side_poll_votes WHERE poll_id = ? GROUP BY option_index').all(pollRow.id);
            const counts = options.map((_, idx) => votes.find((v) => v.option_index === idx)?.cnt || 0);
            const myVote = db.prepare('SELECT option_index FROM room_side_poll_votes WHERE poll_id = ? AND user_id = ?').get(pollRow.id, req.user.id)?.option_index ?? null;
            poll = {
              id: pollRow.id,
              question: pollRow.question,
              options,
              counts,
              my_vote: myVote,
              created_by_user_id: pollRow.created_by_user_id,
              created_at: pollRow.created_at
            };
          }
        }
        const isAiSeat = Boolean(message.sender_seat_number);
        const seatName = isAiSeat
          ? (message.seat_character_name
            || getDefaultAiPersonaName(message.seat_role_name || message.seat_role_title || 'Cast', message.sender_seat_number))
          : '';
        return {
          id: message.id,
          thread_id: message.thread_id,
          sender_user_id: message.sender_user_id,
          sender_seat_number: message.sender_seat_number || null,
          body: message.body,
          media_id: message.media_id,
          poll_id: message.poll_id,
          created_at: message.created_at,
          display_name: isAiSeat ? seatName : (message.display_name || message.username || ''),
          username: isAiSeat ? '' : (message.username || ''),
          avatar_url: isAiSeat ? (message.seat_character_avatar || message.seat_role_avatar || '') : (message.avatar_url || ''),
          media,
          poll,
          is_mine: Boolean(message.sender_user_id) && Number(message.sender_user_id) === Number(req.user.id)
        };
      });

    db.prepare(`
      UPDATE room_side_thread_members
      SET last_read_message_id = (SELECT COALESCE(MAX(id), 0) FROM room_side_messages WHERE thread_id = ?)
      WHERE thread_id = ? AND user_id = ?
    `).run(threadId, threadId, req.user.id);

    return res.json({ thread: sideThreadSummary(thread, req.user.id), messages });
  });

  router.post('/:id/side-threads/:threadId/messages', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const threadId = Number(req.params.threadId);
    const room = sideChatRoomOrRespond(roomId, req, res);
    if (!room) return;

    const thread = db.prepare('SELECT * FROM room_side_threads WHERE id = ? AND room_id = ?').get(threadId, roomId);
    if (!thread) return res.status(404).json({ error: 'Side chat not found.' });
    const memberIds = sideThreadMemberIds(threadId);
    if (!memberIds.includes(Number(req.user.id))) {
      return res.status(403).json({ error: 'You are not part of this side chat.' });
    }

    if (req.user.account_status === 'muted') {
      return res.status(403).json({ error: 'Your account is temporarily muted from sending messages.' });
    }
    const rawBody = String(req.body.body || '').trim().slice(0, 800);
    const mediaId = req.body.media_id ? Number(req.body.media_id) : null;
    const pollInput = req.body.poll && typeof req.body.poll === 'object' ? req.body.poll : null;

    let pollId = null;
    if (pollInput) {
      const question = String(pollInput.question || '').trim().slice(0, 140);
      const options = Array.isArray(pollInput.options)
        ? pollInput.options.map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 4)
        : [];
      if (!question || options.length < 2) {
        return res.status(400).json({ error: 'Poll question and at least 2 options are required.' });
      }
      const pollInfo = db.prepare(
        'INSERT INTO room_side_polls (thread_id, created_by_user_id, question, options_json) VALUES (?, ?, ?, ?)'
      ).run(threadId, req.user.id, question, JSON.stringify(options));
      pollId = Number(pollInfo.lastInsertRowid);
    }

    let mediaRow = null;
    if (mediaId) {
      mediaRow = db.prepare(
        "SELECT id, media_type, uploader_user_id FROM media_items WHERE id = ? AND room_id = ? AND moderation_status = 'approved'"
      ).get(mediaId, roomId);
      if (!mediaRow || Number(mediaRow.uploader_user_id) !== Number(req.user.id)) {
        return res.status(400).json({ error: 'Attachment not found.' });
      }
    }
    if (!rawBody && !mediaRow && !pollId) {
      return res.status(400).json({ error: 'Write something to send.' });
    }

    const pollRow = pollId ? db.prepare('SELECT * FROM room_side_polls WHERE id = ?').get(pollId) : null;
    const body = pollRow ? pollRow.question : rawBody;
    const info = db.prepare(
      'INSERT INTO room_side_messages (thread_id, sender_user_id, body, media_id, poll_id) VALUES (?, ?, ?, ?, ?)'
    ).run(threadId, req.user.id, body, mediaId, pollId);
    db.prepare('UPDATE room_side_threads SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), threadId);

    const sender = db.prepare('SELECT display_name, username, avatar_url FROM users WHERE id = ?').get(req.user.id);
    const poll = pollRow
      ? {
          id: pollRow.id,
          question: pollRow.question,
          options: JSON.parse(pollRow.options_json || '[]'),
          counts: JSON.parse(pollRow.options_json || '[]').map(() => 0),
          my_vote: null,
          created_by_user_id: req.user.id,
          created_at: pollRow.created_at
        }
      : null;
    const message = {
      id: Number(info.lastInsertRowid),
      thread_id: threadId,
      sender_user_id: req.user.id,
      body,
      media_id: mediaId || null,
      poll_id: pollId || null,
      media: mediaRow ? { id: mediaRow.id, media_type: mediaRow.media_type, url: `/api/media/${mediaRow.id}/view` } : null,
      poll,
      created_at: new Date().toISOString(),
      display_name: sender?.display_name || '',
      username: sender?.username || '',
      avatar_url: sender?.avatar_url || ''
    };

    const sideSeatNumbers = sideThreadSeatNumbers(threadId);
    broadcastToUsers(memberIds, 'side_message', {
      thread_id: threadId,
      message,
      thread_user_ids: memberIds,
      thread_seat_numbers: sideSeatNumbers
    });
    if (rawBody && !pollId) {
      queueSideChatAiReplies({ room, threadId, triggerText: rawBody });
    }
    return res.status(201).json({ message: { ...message, is_mine: true } });
  });

  router.post('/:id/side-threads/:threadId/polls/:pollId/vote', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const threadId = Number(req.params.threadId);
    const pollId = Number(req.params.pollId);
    if (!sideChatRoomOrRespond(roomId, req, res)) return;

    const thread = db.prepare('SELECT * FROM room_side_threads WHERE id = ? AND room_id = ?').get(threadId, roomId);
    if (!thread) return res.status(404).json({ error: 'Side chat not found.' });
    const memberIds = sideThreadMemberIds(threadId);
    if (!memberIds.includes(Number(req.user.id))) {
      return res.status(403).json({ error: 'You are not part of this side chat.' });
    }
    const poll = db.prepare('SELECT * FROM room_side_polls WHERE id = ? AND thread_id = ?').get(pollId, threadId);
    if (!poll) return res.status(404).json({ error: 'Poll not found.' });
    const options = JSON.parse(poll.options_json || '[]');
    const optionIndex = Number(req.body.option_index);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options.length) {
      return res.status(400).json({ error: 'Invalid poll option.' });
    }
    db.prepare(`
      INSERT INTO room_side_poll_votes (poll_id, user_id, option_index)
      VALUES (?, ?, ?)
      ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(pollId, req.user.id, optionIndex);
    broadcastToUsers(memberIds, 'side_poll_updated', { thread_id: threadId, poll_id: pollId });
    return res.json({ ok: true });
  });

  return router;
}
