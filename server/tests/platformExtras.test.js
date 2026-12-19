import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';
import { sendDueSessionReminders } from '../src/sessionReminders.js';
import { applyMigrations } from '../src/schemaMigrations.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-platform-extras-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        db,
        close: () => new Promise((resClose) => {
          server.close(() => {
            db.close();
            fs.rmSync(tmpDir, { recursive: true, force: true });
            resClose();
          });
        })
      });
    });
  });
}

async function api(baseUrl, pathStr, { method = 'GET', token = '', body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathStr}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function actors(db) {
  const host = createUserWithStarterCharacter(db, { phone: '9100000101', username: 'host_kiran', displayName: 'Kiran' });
  const member = createUserWithStarterCharacter(db, { phone: '9100000102', username: 'member_asha', displayName: 'Asha' });
  const outsider = createUserWithStarterCharacter(db, { phone: '9100000103', username: 'outsider_dev', displayName: 'Dev' });
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get();
  return {
    host,
    member,
    outsider,
    admin,
    hostToken: signToken(host),
    memberToken: signToken(member),
    outsiderToken: signToken(outsider),
    adminToken: signToken(admin)
  };
}

async function createCommunity(baseUrl, token, name) {
  const res = await api(baseUrl, '/api/communities', {
    method: 'POST',
    token,
    body: {
      name,
      description: 'A place to meet for calm late-night conversations.',
      category_slug: 'books',
      language_code: 'en',
      visibility: 'public',
      max_participants: 20
    }
  });
  assert.equal(res.status, 201);
  return res.data.community;
}

function notificationCount(db, userId, kind) {
  return db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND kind = ?')
    .get(userId, kind).cnt;
}

test('Notification preferences persist server-side with defaults and validation', async () => {
  const srv = await startTestServer();
  try {
    const { member, memberToken } = actors(srv.db);

    const initial = await api(srv.baseUrl, '/api/me/preferences', { token: memberToken });
    assert.equal(initial.status, 200);
    assert.equal(initial.data.preferences.notifications.session_reminders, true);
    assert.equal(initial.data.preferences.notifications.followed_hosts, true);

    const updated = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token: memberToken,
      body: { notifications: { session_reminders: false, followed_hosts: false, community_updates: false } }
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.preferences.notifications.session_reminders, false);
    assert.equal(updated.data.preferences.notifications.community_updates, false);

    const persisted = await api(srv.baseUrl, '/api/me/preferences', { token: memberToken });
    assert.equal(persisted.data.preferences.notifications.session_reminders, false);

    const unknownKey = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token: memberToken,
      body: { notifications: { made_up_pref: true } }
    });
    assert.equal(unknownKey.status, 400);

    const badType = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token: memberToken,
      body: { notifications: { room_starts: 'yes' } }
    });
    assert.equal(badType.status, 400);

    const stored = srv.db.prepare('SELECT notification_prefs_json FROM user_preferences WHERE user_id = ?')
      .get(member.id);
    assert.match(stored.notification_prefs_json, /"session_reminders":false/);
  } finally {
    await srv.close();
  }
});

test('Host following lists followed hosts and notifies only enabled followers', async () => {
  const srv = await startTestServer();
  try {
    const { host, outsider, outsiderToken } = actors(srv.db);
    const first = await createCommunity(srv.baseUrl, signToken(host), 'Midnight Chapters');

    const follow = await api(srv.baseUrl, `/api/communities/${first.id}/follow`, {
      method: 'POST',
      token: outsiderToken
    });
    assert.equal(follow.status, 200);
    assert.equal(follow.data.following, true);

    const following = await api(srv.baseUrl, '/api/me/following', { token: outsiderToken });
    assert.equal(following.status, 200);
    const followedHost = following.data.hosts.find((row) => row.id === host.id);
    assert.ok(followedHost);
    assert.ok(followedHost.community_count >= 1);

    const detail = await api(srv.baseUrl, `/api/communities/${first.id}`, { token: outsiderToken });
    assert.equal(detail.data.community.host_followed, true);

    const before = notificationCount(srv.db, outsider.id, 'followed_host_community');
    await createCommunity(srv.baseUrl, signToken(host), 'Second Chapters');
    assert.equal(notificationCount(srv.db, outsider.id, 'followed_host_community'), before + 1);

    const optedOut = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token: outsiderToken,
      body: { notifications: { followed_hosts: false } }
    });
    assert.equal(optedOut.status, 200);
    const afterOptOut = notificationCount(srv.db, outsider.id, 'followed_host_community');
    await createCommunity(srv.baseUrl, signToken(host), 'Quiet Chapters');
    assert.equal(notificationCount(srv.db, outsider.id, 'followed_host_community'), afterOptOut);

    const unfollow = await api(srv.baseUrl, `/api/communities/${first.id}/follow`, {
      method: 'DELETE',
      token: outsiderToken
    });
    assert.equal(unfollow.status, 200);
    const afterUnfollow = await api(srv.baseUrl, '/api/me/following', { token: outsiderToken });
    assert.equal(afterUnfollow.data.hosts.some((row) => row.id === host.id), false);

    const selfFollow = await api(srv.baseUrl, `/api/communities/${first.id}/follow`, {
      method: 'POST',
      token: signToken(host)
    });
    assert.equal(selfFollow.status, 400);
  } finally {
    await srv.close();
  }
});

test('Scheduled-session reminders are sent once, inside the 30-minute window, and respect preferences', async () => {
  const srv = await startTestServer();
  try {
    const { host, member, memberToken, hostToken } = actors(srv.db);
    const community = await createCommunity(srv.baseUrl, hostToken, 'Reminder Readers');
    const join = await api(srv.baseUrl, `/api/communities/${community.id}/join`, {
      method: 'POST',
      token: memberToken
    });
    assert.equal(join.status, 200);

    const dueAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const scheduled = await api(srv.baseUrl, `/api/communities/${community.id}/sessions`, {
      method: 'POST',
      token: hostToken,
      body: { title: 'Five minute reading circle', format: 'discussion', scheduled_for: dueAt }
    });
    assert.equal(scheduled.status, 201);
    const sessionId = scheduled.data.session.id;

    const beforeCount = notificationCount(srv.db, member.id, 'session_reminder');
    const firstSweep = sendDueSessionReminders(srv.db);
    assert.ok(firstSweep.remindersSent >= 1);
    assert.equal(notificationCount(srv.db, member.id, 'session_reminder'), beforeCount + 1);

    const secondSweep = sendDueSessionReminders(srv.db);
    assert.equal(secondSweep.remindersSent, 0);
    assert.equal(notificationCount(srv.db, member.id, 'session_reminder'), beforeCount + 1);

    const reminder = srv.db.prepare(`
      SELECT n.title, n.body FROM notifications n
      WHERE n.user_id = ? AND n.kind = 'session_reminder'
      ORDER BY n.id DESC LIMIT 1
    `).get(member.id);
    assert.match(reminder.body, /Five minute reading circle/);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM session_reminders WHERE session_id = ? AND user_id = ?')
      .get(sessionId, member.id).cnt, 1);

    const optOut = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token: memberToken,
      body: { notifications: { session_reminders: false } }
    });
    assert.equal(optOut.status, 200);
    const laterAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const laterSession = await api(srv.baseUrl, `/api/communities/${community.id}/sessions`, {
      method: 'POST',
      token: hostToken,
      body: { title: 'Opted-out reading circle', format: 'discussion', scheduled_for: laterAt }
    });
    assert.equal(laterSession.status, 201);
    const afterOptOut = notificationCount(srv.db, member.id, 'session_reminder');
    const optedOutSweep = sendDueSessionReminders(srv.db);
    assert.equal(optedOutSweep.remindersSent, 0);
    assert.equal(notificationCount(srv.db, member.id, 'session_reminder'), afterOptOut);

    const farAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    await api(srv.baseUrl, `/api/communities/${community.id}/sessions`, {
      method: 'POST',
      token: hostToken,
      body: { title: 'Far future circle', format: 'discussion', scheduled_for: farAt }
    });
    const farSweep = sendDueSessionReminders(srv.db);
    assert.equal(farSweep.remindersSent, 0);

    assert.equal(notificationCount(srv.db, host.id, 'session_reminder'), 0);
  } finally {
    await srv.close();
  }
});

test('Community reports are validated, deduplicated, and reviewable by admins', async () => {
  const srv = await startTestServer();
  try {
    const { host, outsider, outsiderToken, memberToken, adminToken } = actors(srv.db);
    const community = await createCommunity(srv.baseUrl, signToken(host), 'Reported Readers');

    const created = await api(srv.baseUrl, `/api/communities/${community.id}/report`, {
      method: 'POST',
      token: outsiderToken,
      body: { report_category: 'spam', description: 'This community keeps posting spam links.' }
    });
    assert.equal(created.status, 201);
    assert.match(created.data.report.report_number, /^CRPT-/);
    assert.equal(created.data.report.status, 'received');

    assert.equal(notificationCount(srv.db, srv.db.prepare('SELECT id FROM users WHERE username = ?').get('outsider_dev').id, 'report'), 1);

    const duplicate = await api(srv.baseUrl, `/api/communities/${community.id}/report`, {
      method: 'POST',
      token: outsiderToken,
      body: { report_category: 'spam' }
    });
    assert.equal(duplicate.status, 409);

    const invalid = await api(srv.baseUrl, `/api/communities/${community.id}/report`, {
      method: 'POST',
      token: outsiderToken,
      body: { report_category: 'not_a_category' }
    });
    assert.equal(invalid.status, 400);

    const forbidden = await api(srv.baseUrl, '/api/admin/community-reports', { token: memberToken });
    assert.equal(forbidden.status, 403);

    const list = await api(srv.baseUrl, '/api/admin/community-reports', { token: adminToken });
    assert.equal(list.status, 200);
    assert.ok(list.data.reports.some((report) => report.report_number === created.data.report.report_number));

    const missing = await api(srv.baseUrl, '/api/admin/community-reports/999999', {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'closed' }
    });
    assert.equal(missing.status, 404);

    const reviewed = await api(srv.baseUrl, `/api/admin/community-reports/${created.data.report.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'under_review', reason: 'Checking community links' }
    });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.data.report.status, 'under_review');

    const analytics = await api(srv.baseUrl, '/api/admin/analytics', { token: adminToken });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.data.safety.open_community_reports >= 1);
  } finally {
    await srv.close();
  }
});

test('Schema migrations are recorded once and are idempotent', async () => {
  const srv = await startTestServer();
  try {
    const versions = srv.db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all().map((row) => Number(row.version));
    assert.deepEqual(versions, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35]);
    assert.equal(applyMigrations(srv.db), 0);

    const columns = srv.db.prepare('PRAGMA table_info(user_preferences)').all()
      .map((column) => column.name);
    assert.ok(columns.includes('notification_prefs_json'));

    for (const table of ['community_host_follows', 'community_reports', 'session_reminders', 'account_appeals', 'telegram_links', 'telegram_link_tokens', 'community_channels', 'community_messages', 'community_message_reports', 'auth_identities', 'email_login_codes', 'webauthn_credentials', 'webauthn_challenges', 'access_passes', 'access_pass_redemptions', 'login_events', 'room_cast_requests']) {
      const row = srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      assert.ok(row, `${table} should exist`);
    }
  } finally {
    await srv.close();
  }
});
test('Suspended accounts can appeal with OTP and an admin decision lifts the restriction', async () => {
  const srv = await startTestServer();
  try {
    const suspended = createUserWithStarterCharacter(srv.db, {
      phone: '9100000199',
      username: 'suspended_appellant',
      displayName: 'Suspended Appellant'
    });
    srv.db.prepare("UPDATE users SET account_status = 'suspended' WHERE id = ?").run(suspended.id);

    const otp = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone: suspended.phone }
    });
    assert.equal(otp.status, 200);

    const appeal = await api(srv.baseUrl, '/api/auth/appeal', {
      method: 'POST',
      body: {
        phone: suspended.phone,
        code: otp.data.demo_otp || '123456',
        message: 'I believe this restriction was applied by mistake and would like a review.'
      }
    });
    assert.equal(appeal.status, 201);
    assert.equal(appeal.data.appeal.status, 'pending');

    const otpAgain = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone: suspended.phone }
    });
    assert.equal(otpAgain.status, 200);
    const duplicate = await api(srv.baseUrl, '/api/auth/appeal', {
      method: 'POST',
      body: {
        phone: suspended.phone,
        code: otpAgain.data.demo_otp || '123456',
        message: 'Please review the restriction on my account one more time.'
      }
    });
    assert.equal(duplicate.status, 409);

    const admin = srv.db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get();
    const adminToken = signToken(admin);
    const list = await api(srv.baseUrl, '/api/admin/appeals', { token: adminToken });
    assert.equal(list.status, 200);
    assert.ok(list.data.appeals.some((row) => row.id === appeal.data.appeal.id));

    const decision = await api(srv.baseUrl, `/api/admin/appeals/${appeal.data.appeal.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { decision: 'approve', note: 'Confirmed the restriction was a mistake.' }
    });
    assert.equal(decision.status, 200);
    assert.equal(decision.data.status, 'approved');

    const lifted = srv.db.prepare('SELECT account_status FROM users WHERE id = ?').get(suspended.id);
    assert.equal(lifted.account_status, 'active');
    assert.ok(notificationCount(srv.db, suspended.id, 'appeal_approved') >= 1);
  } finally {
    await srv.close();
  }
});
