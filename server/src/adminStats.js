/**
 * Admin statistics for the owner console.
 *
 * One collector feeds both the on-screen JSON and the Excel export, so the page
 * and the file always show the same numbers. Every section is read-only and is
 * wrapped so a missing optional table cannot break the whole report.
 */
import { buildXlsx } from './xlsx.js';

function lastDates(count) {
  const out = [];
  const now = Date.now();
  for (let i = count - 1; i >= 0; i -= 1) {
    out.push(new Date(now - i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function one(db, sql, params = []) {
  return safe(() => db.prepare(sql).get(...params), {}) || {};
}

function many(db, sql, params = []) {
  return safe(() => db.prepare(sql).all(...params), []);
}

export function collectAdminStats(db, { days = 30 } = {}) {
  const windowDays = Math.max(7, Math.min(365, Number(days) || 30));
  const dailyRows = lastDates(windowDays);
  const generatedAt = new Date().toISOString();

  const users = one(db, `
    SELECT
      (SELECT COUNT(*) FROM users) AS total,
      (SELECT COUNT(*) FROM users WHERE role = 'participant') AS participants,
      (SELECT COUNT(*) FROM users WHERE role = 'master') AS masters,
      (SELECT COUNT(*) FROM users WHERE role = 'admin') AS admins,
      (SELECT COUNT(*) FROM users WHERE account_status = 'active') AS active,
      (SELECT COUNT(*) FROM users WHERE account_status IN ('muted','suspended','banned')) AS restricted,
      (SELECT COUNT(*) FROM users WHERE gender = 'female') AS female,
      (SELECT COUNT(*) FROM users WHERE gender = 'male') AS male,
      (SELECT COUNT(*) FROM users WHERE datetime(created_at) >= datetime('now','-1 day')) AS new_1d,
      (SELECT COUNT(*) FROM users WHERE datetime(created_at) >= datetime('now','-7 day')) AS new_7d,
      (SELECT COUNT(*) FROM users WHERE datetime(created_at) >= datetime('now','-30 day')) AS new_30d,
      (SELECT COUNT(*) FROM users WHERE master_pass_granted_at IS NOT NULL) AS master_pass_holders
  `);

  const traffic = one(db, `
    SELECT COUNT(*) AS visits,
           COUNT(DISTINCT COALESCE('u' || user_id, visitor_key)) AS humans_total,
           COUNT(DISTINCT CASE WHEN datetime(last_seen_at) >= datetime('now','-1 day') THEN COALESCE('u' || user_id, visitor_key) END) AS humans_24h,
           COUNT(DISTINCT CASE WHEN datetime(last_seen_at) >= datetime('now','-7 day') THEN COALESCE('u' || user_id, visitor_key) END) AS humans_7d,
           COUNT(DISTINCT CASE WHEN datetime(last_seen_at) >= datetime('now','-30 day') THEN COALESCE('u' || user_id, visitor_key) END) AS humans_30d,
           COALESCE(SUM(seconds), 0) AS human_seconds,
           COALESCE(SUM(page_views), 0) AS page_views
    FROM visitor_sessions
  `);

  const rooms = one(db, `
    SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN status = 'live' THEN 1 ELSE 0 END), 0) AS live,
           COALESCE(SUM(CASE WHEN status = 'ended' THEN 1 ELSE 0 END), 0) AS ended,
           COALESCE(SUM(CASE WHEN status = 'closed_by_admin' THEN 1 ELSE 0 END), 0) AS closed_by_admin,
           COALESCE(AVG(CASE WHEN ended_at IS NOT NULL THEN (julianday(ended_at) - julianday(started_at)) * 1440 END), 0) AS avg_minutes
    FROM rooms
  `);

  const chat = one(db, `
    SELECT (SELECT COUNT(*) FROM room_messages) AS messages,
           (SELECT COUNT(*) FROM room_messages WHERE sender_type = 'ai_npc') AS ai_messages,
           (SELECT COUNT(*) FROM room_messages WHERE mask_hit_count > 0) AS masked_messages,
           (SELECT COUNT(*) FROM room_seats WHERE occupant_type != 'empty') AS seat_joins,
           (SELECT COUNT(*) FROM room_spectators) AS spectators,
           (SELECT COALESCE(SUM(duration_ms), 0) FROM ai_usage) AS ai_ms,
           (SELECT COUNT(*) FROM characters) AS characters
  `);

  const money = one(db, `
    SELECT COALESCE(SUM(gross_inr), 0) AS gross,
           COALESCE(SUM(platform_share_inr), 0) AS platform,
           COALESCE(SUM(master_share_inr), 0) AS masters,
           COUNT(*) AS paid_records,
           COUNT(DISTINCT user_id) AS paying_customers
    FROM payments WHERE status = 'paid'
  `);

  const safety = one(db, `
    SELECT (SELECT COUNT(*) FROM reports) AS reports_total,
           (SELECT COUNT(*) FROM reports WHERE status = 'received') AS reports_new,
           (SELECT COUNT(*) FROM reports WHERE status NOT IN ('closed','no_violation')) AS reports_open,
           (SELECT COUNT(*) FROM media_items WHERE moderation_status = 'pending_review') AS media_pending,
           (SELECT COUNT(*) FROM profile_avatar_requests WHERE status = 'pending') AS photos_pending,
           (SELECT COUNT(*) FROM account_appeals WHERE status IN ('pending','under_review')) AS appeals_open,
           (SELECT COUNT(*) FROM community_reports WHERE status NOT IN ('closed','no_violation')) AS community_reports_open,
           (SELECT COUNT(*) FROM users WHERE payout_kyc_status = 'pending') AS kyc_pending
  `);

  const communities = one(db, `
    SELECT (SELECT COUNT(*) FROM communities) AS total,
           (SELECT COUNT(*) FROM communities WHERE status = 'active') AS active,
           (SELECT COUNT(*) FROM community_members WHERE status = 'active') AS members,
           (SELECT COUNT(*) FROM community_sessions) AS sessions,
           (SELECT COUNT(*) FROM community_sessions WHERE status = 'live') AS sessions_live
  `);

  const userRows = many(db, `
    SELECT u.id, u.username, u.display_name, u.email, u.role, u.account_status, u.gender,
           u.created_at,
           COALESCE(v.visits, 0) AS visits,
           COALESCE(v.seconds, 0) AS human_seconds,
           COALESCE(v.page_views, 0) AS page_views,
           v.last_seen,
           COALESCE(a.ai_ms, 0) AS ai_ms,
           COALESCE(a.ai_events, 0) AS ai_events,
           COALESCE(p.paid_inr, 0) AS paid_inr,
           COALESCE(p.payment_count, 0) AS payment_count,
           COALESCE(m.msg_count, 0) AS messages,
           COALESCE(h.rooms_hosted, 0) AS rooms_hosted
    FROM users u
    LEFT JOIN (
      SELECT user_id, COUNT(*) AS visits, SUM(seconds) AS seconds, SUM(page_views) AS page_views, MAX(last_seen_at) AS last_seen
      FROM visitor_sessions WHERE user_id IS NOT NULL GROUP BY user_id
    ) v ON v.user_id = u.id
    LEFT JOIN (
      SELECT user_id, SUM(duration_ms) AS ai_ms, COUNT(*) AS ai_events
      FROM ai_usage WHERE user_id IS NOT NULL GROUP BY user_id
    ) a ON a.user_id = u.id
    LEFT JOIN (
      SELECT user_id, SUM(gross_inr) AS paid_inr, COUNT(*) AS payment_count
      FROM payments WHERE status = 'paid' GROUP BY user_id
    ) p ON p.user_id = u.id
    LEFT JOIN (
      SELECT sender_user_id AS user_id, COUNT(*) AS msg_count
      FROM room_messages WHERE sender_user_id IS NOT NULL GROUP BY sender_user_id
    ) m ON m.user_id = u.id
    LEFT JOIN (
      SELECT master_user_id AS user_id, COUNT(*) AS rooms_hosted FROM rooms GROUP BY master_user_id
    ) h ON h.user_id = u.id
    ORDER BY COALESCE(v.seconds, 0) DESC, u.id DESC
    LIMIT 2000
  `);

  const roomRows = many(db, `
    SELECT r.id, r.code, r.title, r.status, r.chat_mode, r.room_type, r.duration_minutes,
           r.cast_price_inr, r.spectator_price_inr, r.language_code, r.primary_genre,
           r.started_at, r.ended_at,
           u.username AS host_username,
           COALESCE(t.title, '') AS theme_title,
           COALESCE(s.seats, 0) AS seats_filled,
           COALESCE(msg.cnt, 0) AS messages,
           COALESCE(pay.total, 0) AS revenue_inr
    FROM rooms r
    LEFT JOIN users u ON u.id = r.master_user_id
    LEFT JOIN themes t ON t.id = r.theme_id
    LEFT JOIN (SELECT room_id, COUNT(*) AS seats FROM room_seats WHERE occupant_type != 'empty' GROUP BY room_id) s ON s.room_id = r.id
    LEFT JOIN (SELECT room_id, COUNT(*) AS cnt FROM room_messages GROUP BY room_id) msg ON msg.room_id = r.id
    LEFT JOIN (SELECT room_id, SUM(gross_inr) AS total FROM payments WHERE status = 'paid' GROUP BY room_id) pay ON pay.room_id = r.id
    ORDER BY r.id DESC LIMIT 1000
  `);

  const themeRows = many(db, `
    SELECT t.id, t.title, COALESCE(t.primary_genre, t.genre, t.category, '') AS genre,
           COUNT(r.id) AS rooms,
           COALESCE(SUM(m.msg_count), 0) AS messages,
           COALESCE(SUM(p.paid), 0) AS revenue_inr
    FROM themes t
    LEFT JOIN rooms r ON r.theme_id = t.id
    LEFT JOIN (SELECT room_id, COUNT(*) AS msg_count FROM room_messages GROUP BY room_id) m ON m.room_id = r.id
    LEFT JOIN (SELECT room_id, SUM(gross_inr) AS paid FROM payments WHERE status = 'paid' GROUP BY room_id) p ON p.room_id = r.id
    GROUP BY t.id
    ORDER BY rooms DESC, t.id DESC LIMIT 500
  `);

  const paymentRows = many(db, `
    SELECT p.created_at, p.order_ref, p.purchase_type, p.status, p.provider,
           p.gross_inr, p.platform_share_inr, p.master_share_inr,
           u.username, r.title AS room_title
    FROM payments p
    LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN rooms r ON r.id = p.room_id
    ORDER BY p.id DESC LIMIT 2000
  `);

  const communityRows = many(db, `
    SELECT c.id, c.name, c.status, c.language_code, c.created_at,
           COALESCE(mem.members, 0) AS members,
           COALESCE(ses.sessions, 0) AS sessions
    FROM communities c
    LEFT JOIN (SELECT community_id, COUNT(*) AS members FROM community_members WHERE status = 'active' GROUP BY community_id) mem ON mem.community_id = c.id
    LEFT JOIN (SELECT community_id, COUNT(*) AS sessions FROM community_sessions GROUP BY community_id) ses ON ses.community_id = c.id
    ORDER BY members DESC, c.id DESC LIMIT 500
  `);

  // Daily series: every chart and the Daily sheet use the same buckets.
  const byDate = new Map(dailyRows.map((date) => [date, {
    date, new_users: 0, visits: 0, visitors: 0, human_minutes: 0, page_views: 0,
    messages: 0, ai_messages: 0, rooms_started: 0, revenue_inr: 0
  }]));

  many(db, `
    SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n FROM users
    WHERE datetime(created_at) >= datetime('now', ?) GROUP BY d
  `, [`-${windowDays} day`]).forEach((row) => {
    const bucket = byDate.get(row.d);
    if (bucket) bucket.new_users = num(row.n);
  });

  many(db, `
    SELECT substr(started_at, 1, 10) AS d, COUNT(*) AS visits, COALESCE(SUM(seconds), 0) AS seconds,
           COALESCE(SUM(page_views), 0) AS page_views,
           COUNT(DISTINCT COALESCE('u' || user_id, visitor_key)) AS visitors
    FROM visitor_sessions WHERE datetime(started_at) >= datetime('now', ?) GROUP BY d
  `, [`-${windowDays} day`]).forEach((row) => {
    const bucket = byDate.get(row.d);
    if (!bucket) return;
    bucket.visits = num(row.visits);
    bucket.visitors = num(row.visitors);
    bucket.human_minutes = Math.round(num(row.seconds) / 60);
    bucket.page_views = num(row.page_views);
  });

  many(db, `
    SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n,
           COALESCE(SUM(CASE WHEN sender_type = 'ai_npc' THEN 1 ELSE 0 END), 0) AS ai_n
    FROM room_messages WHERE datetime(created_at) >= datetime('now', ?) GROUP BY d
  `, [`-${windowDays} day`]).forEach((row) => {
    const bucket = byDate.get(row.d);
    if (!bucket) return;
    bucket.messages = num(row.n);
    bucket.ai_messages = num(row.ai_n);
  });

  many(db, `
    SELECT substr(started_at, 1, 10) AS d, COUNT(*) AS n FROM rooms
    WHERE datetime(started_at) >= datetime('now', ?) GROUP BY d
  `, [`-${windowDays} day`]).forEach((row) => {
    const bucket = byDate.get(row.d);
    if (bucket) bucket.rooms_started = num(row.n);
  });

  many(db, `
    SELECT substr(created_at, 1, 10) AS d, COALESCE(SUM(gross_inr), 0) AS total FROM payments
    WHERE status = 'paid' AND datetime(created_at) >= datetime('now', ?) GROUP BY d
  `, [`-${windowDays} day`]).forEach((row) => {
    const bucket = byDate.get(row.d);
    if (bucket) bucket.revenue_inr = Number(num(row.total).toFixed(2));
  });

  const daily = dailyRows.map((date) => byDate.get(date));

  return {
    generated_at: generatedAt,
    window_days: windowDays,
    overview: {
      users_total: num(users.total),
      users_participants: num(users.participants),
      users_masters: num(users.masters),
      users_admins: num(users.admins),
      users_active: num(users.active),
      users_restricted: num(users.restricted),
      users_female: num(users.female),
      users_male: num(users.male),
      users_new_1d: num(users.new_1d),
      users_new_7d: num(users.new_7d),
      users_new_30d: num(users.new_30d),
      master_pass_holders: num(users.master_pass_holders),
      humans_total: num(traffic.humans_total),
      humans_24h: num(traffic.humans_24h),
      humans_7d: num(traffic.humans_7d),
      humans_30d: num(traffic.humans_30d),
      visits: num(traffic.visits),
      page_views: num(traffic.page_views),
      human_seconds: num(traffic.human_seconds),
      rooms_total: num(rooms.total),
      rooms_live: num(rooms.live),
      rooms_ended: num(rooms.ended),
      rooms_closed_by_admin: num(rooms.closed_by_admin),
      rooms_avg_minutes: Math.round(num(rooms.avg_minutes)),
      messages: num(chat.messages),
      ai_messages: num(chat.ai_messages),
      masked_messages: num(chat.masked_messages),
      seat_joins: num(chat.seat_joins),
      spectators: num(chat.spectators),
      ai_ms: num(chat.ai_ms),
      characters: num(chat.characters),
      revenue_gross_inr: Number(num(money.gross).toFixed(2)),
      revenue_platform_inr: Number(num(money.platform).toFixed(2)),
      revenue_master_inr: Number(num(money.masters).toFixed(2)),
      paid_records: num(money.paid_records),
      paying_customers: num(money.paying_customers),
      reports_total: num(safety.reports_total),
      reports_new: num(safety.reports_new),
      reports_open: num(safety.reports_open),
      media_pending: num(safety.media_pending),
      photos_pending: num(safety.photos_pending),
      appeals_open: num(safety.appeals_open),
      community_reports_open: num(safety.community_reports_open),
      kyc_pending: num(safety.kyc_pending),
      communities_total: num(communities.total),
      communities_active: num(communities.active),
      community_members: num(communities.members),
      community_sessions: num(communities.sessions),
      community_sessions_live: num(communities.sessions_live)
    },
    daily,
    top_users: userRows.slice(0, 10).map((row) => ({
      username: row.username,
      email: row.email || '',
      role: row.role,
      human_minutes: Math.round(num(row.human_seconds) / 60),
      ai_minutes: Math.round(num(row.ai_ms) / 60000),
      paid_inr: Number(num(row.paid_inr).toFixed(2))
    })),
    top_themes: themeRows.slice(0, 10).map((row) => ({
      title: row.title,
      genre: row.genre,
      rooms: num(row.rooms),
      messages: num(row.messages),
      revenue_inr: Number(num(row.revenue_inr).toFixed(2))
    })),
    counts: {
      users_rows: userRows.length,
      rooms_rows: roomRows.length,
      payments_rows: paymentRows.length
    },
    _raw: { userRows, roomRows, themeRows, paymentRows, communityRows, overviewUsers: users }
  };
}

function minutes(seconds) {
  return Math.round(num(seconds) / 60);
}

function hours(ms) {
  return Number((num(ms) / 3600000).toFixed(2));
}

export function buildStatsWorkbook(stats) {
  const o = stats.overview;
  const raw = stats._raw;

  const overviewRows = [
    ['Report generated', stats.generated_at],
    ['Daily window (days)', stats.window_days],
    [],
    ['Metric', 'Value'],
    ['Users — total', o.users_total],
    ['Users — participants', o.users_participants],
    ['Users — story masters', o.users_masters],
    ['Users — admins', o.users_admins],
    ['Users — active', o.users_active],
    ['Users — restricted', o.users_restricted],
    ['Users — female', o.users_female],
    ['Users — male', o.users_male],
    ['New users — today', o.users_new_1d],
    ['New users — 7 days', o.users_new_7d],
    ['New users — 30 days', o.users_new_30d],
    ['Master pass holders', o.master_pass_holders],
    [],
    ['Humans — total', o.humans_total],
    ['Humans — 24 hours', o.humans_24h],
    ['Humans — 7 days', o.humans_7d],
    ['Humans — 30 days', o.humans_30d],
    ['Visits', o.visits],
    ['Page views', o.page_views],
    ['Human time (minutes)', minutes(o.human_seconds)],
    [],
    ['Rooms — total', o.rooms_total],
    ['Rooms — live', o.rooms_live],
    ['Rooms — ended', o.rooms_ended],
    ['Rooms — closed by admin', o.rooms_closed_by_admin],
    ['Rooms — average minutes', o.rooms_avg_minutes],
    ['Seat joins', o.seat_joins],
    ['Spectators', o.spectators],
    [],
    ['Messages', o.messages],
    ['AI messages', o.ai_messages],
    ['Masked messages', o.masked_messages],
    ['AI chat time (hours)', hours(o.ai_ms)],
    ['Characters created', o.characters],
    [],
    ['Revenue — gross (INR)', o.revenue_gross_inr],
    ['Revenue — platform share (INR)', o.revenue_platform_inr],
    ['Revenue — master share (INR)', o.revenue_master_inr],
    ['Paid records', o.paid_records],
    ['Paying customers', o.paying_customers],
    [],
    ['Reports — total', o.reports_total],
    ['Reports — new', o.reports_new],
    ['Reports — open', o.reports_open],
    ['Media pending review', o.media_pending],
    ['Profile photos pending', o.photos_pending],
    ['Appeals open', o.appeals_open],
    ['Community reports open', o.community_reports_open],
    ['KYC pending', o.kyc_pending],
    [],
    ['Communities — total', o.communities_total],
    ['Communities — active', o.communities_active],
    ['Community members', o.community_members],
    ['Community sessions', o.community_sessions],
    ['Community sessions live', o.community_sessions_live]
  ];

  const dailyRows = [
    ['Date', 'New users', 'Visits', 'Unique visitors', 'Human minutes', 'Page views', 'Messages', 'AI messages', 'Rooms started', 'Revenue (INR)'],
    ...stats.daily.map((day) => [
      day.date, day.new_users, day.visits, day.visitors, day.human_minutes,
      day.page_views, day.messages, day.ai_messages, day.rooms_started, day.revenue_inr
    ])
  ];

  const userRows = [
    ['ID', 'Username', 'Display name', 'Email', 'Role', 'Status', 'Gender', 'Joined',
      'Visits', 'Human minutes', 'Page views', 'Last seen', 'AI minutes', 'AI events',
      'Messages', 'Rooms hosted', 'Paid (INR)', 'Payments'],
    ...raw.userRows.map((row) => [
      num(row.id), row.username, row.display_name || '', row.email || '', row.role, row.account_status,
      row.gender || '', row.created_at, num(row.visits), minutes(row.human_seconds), num(row.page_views),
      row.last_seen || '', Math.round(num(row.ai_ms) / 60000), num(row.ai_events), num(row.messages),
      num(row.rooms_hosted), Number(num(row.paid_inr).toFixed(2)), num(row.payment_count)
    ])
  ];

  const roomRows = [
    ['ID', 'Code', 'Title', 'Host', 'Theme', 'Genre', 'Status', 'Mode', 'Type',
      'Planned minutes', 'Cast price', 'Spectator price', 'Language', 'Started', 'Ended',
      'Seats filled', 'Messages', 'Revenue (INR)'],
    ...raw.roomRows.map((row) => [
      num(row.id), row.code, row.title, row.host_username || '', row.theme_title || '',
      row.primary_genre || '', row.status, row.chat_mode || '', row.room_type || '',
      num(row.duration_minutes), num(row.cast_price_inr), num(row.spectator_price_inr),
      row.language_code || '', row.started_at || '', row.ended_at || '',
      num(row.seats_filled), num(row.messages), Number(num(row.revenue_inr).toFixed(2))
    ])
  ];

  const themeRows = [
    ['ID', 'Theme', 'Genre', 'Rooms', 'Messages', 'Revenue (INR)'],
    ...raw.themeRows.map((row) => [
      num(row.id), row.title, row.genre || '', num(row.rooms), num(row.messages),
      Number(num(row.revenue_inr).toFixed(2))
    ])
  ];

  const paymentRows = [
    ['Date', 'Order', 'User', 'Room', 'Type', 'Status', 'Provider', 'Gross (INR)', 'Platform share (INR)', 'Master share (INR)'],
    ...raw.paymentRows.map((row) => [
      row.created_at, row.order_ref || '', row.username || '', row.room_title || '',
      row.purchase_type || '', row.status, row.provider || '',
      Number(num(row.gross_inr).toFixed(2)), Number(num(row.platform_share_inr).toFixed(2)),
      Number(num(row.master_share_inr).toFixed(2))
    ])
  ];

  const communityRows = [
    ['ID', 'Community', 'Status', 'Language', 'Created', 'Members', 'Sessions'],
    ...raw.communityRows.map((row) => [
      num(row.id), row.name, row.status, row.language_code || '', row.created_at,
      num(row.members), num(row.sessions)
    ])
  ];

  const safetyRows = [
    ['Safety metric', 'Value'],
    ['Reports — total', o.reports_total],
    ['Reports — new', o.reports_new],
    ['Reports — open', o.reports_open],
    ['Media pending review', o.media_pending],
    ['Profile photos pending', o.photos_pending],
    ['Appeals open', o.appeals_open],
    ['Community reports open', o.community_reports_open],
    ['KYC pending', o.kyc_pending],
    ['Masked messages', o.masked_messages],
    ['Restricted accounts', o.users_restricted]
  ];

  return buildXlsx([
    { name: 'Overview', rows: overviewRows },
    { name: 'Daily', rows: dailyRows },
    { name: 'Users', rows: userRows },
    { name: 'Rooms', rows: roomRows },
    { name: 'Themes', rows: themeRows },
    { name: 'Payments', rows: paymentRows },
    { name: 'Communities', rows: communityRows },
    { name: 'Safety', rows: safetyRows }
  ]);
}
