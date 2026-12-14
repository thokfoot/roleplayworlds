import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-community-test-'));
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
  const host = createUserWithStarterCharacter(db, { phone: '9000000101', username: 'host_anita', displayName: 'Anita' });
  const member = createUserWithStarterCharacter(db, { phone: '9000000102', username: 'member_ravi', displayName: 'Ravi' });
  const outsider = createUserWithStarterCharacter(db, { phone: '9000000103', username: 'outsider_neha', displayName: 'Neha' });
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get();
  return {
    host, member, outsider, admin,
    hostToken: signToken(host),
    memberToken: signToken(member),
    outsiderToken: signToken(outsider),
    adminToken: signToken(admin)
  };
}

const baseCommunity = {
  name: 'Late Night Readers',
  description: 'A calm group for people who read after midnight.',
  category_slug: 'books',
  language_code: 'en',
  visibility: 'public',
  max_participants: 20
};

test('Communities: validated creation, host membership, discovery filters and public summaries', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, outsiderToken } = actors(db);

    const badCategory = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: { ...baseCommunity, category_slug: 'not-a-category' }
    });
    assert.equal(badCategory.status, 400);

    const shortName = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: { ...baseCommunity, name: 'ab' }
    });
    assert.equal(shortName.status, 400);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: baseCommunity
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.community.member_count, 1);
    assert.equal(created.data.community.membership_role, 'host');

    const list = await api(srv.baseUrl, '/api/communities?category=books&language=en', { token: outsiderToken });
    assert.equal(list.status, 200);
    assert.equal(list.data.communities.length, 1);
    assert.equal(list.data.communities[0].is_member, false);
    assert.equal(JSON.stringify(list.data).includes('9000000101'), false);

    const emptyList = await api(srv.baseUrl, '/api/communities?category=music', { token: outsiderToken });
    assert.equal(emptyList.data.communities.length, 0);

    const liveOnly = await api(srv.baseUrl, '/api/communities?live=1', { token: outsiderToken });
    assert.equal(liveOnly.data.communities.length, 0);

    const detail = await api(srv.baseUrl, `/api/communities/${created.data.community.id}`, { token: outsiderToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.can_manage, false);
    assert.equal(detail.data.community.rules, '');

    const anonCreate = await api(srv.baseUrl, '/api/communities', { method: 'POST', body: baseCommunity });
    assert.equal(anonCreate.status, 401);
  } finally {
    await srv.close();
  }
});

test('Communities: private join requests need host approval and never leak members first', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, memberToken, outsiderToken } = actors(db);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: { ...baseCommunity, visibility: 'private', rules: 'Be kind.' }
    });
    assert.equal(created.status, 201);
    const communityId = created.data.community.id;

    const join = await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: memberToken });
    assert.equal(join.status, 200);
    assert.equal(join.data.membership_status, 'pending');

    const locked = await api(srv.baseUrl, `/api/communities/${communityId}`, { token: memberToken });
    assert.equal(locked.status, 200);
    assert.equal(locked.data.locked, true);
    assert.deepEqual(locked.data.members, []);

    const requestsForbidden = await api(srv.baseUrl, `/api/communities/${communityId}/requests`, { token: memberToken });
    assert.equal(requestsForbidden.status, 403);

    const requests = await api(srv.baseUrl, `/api/communities/${communityId}/requests`, { token: hostToken });
    assert.equal(requests.status, 200);
    assert.equal(requests.data.requests.length, 1);

    const approveForbidden = await api(srv.baseUrl, `/api/communities/${communityId}/requests/${requests.data.requests[0].id}/approve`, {
      method: 'POST', token: outsiderToken
    });
    assert.equal(approveForbidden.status, 403);

    const approve = await api(srv.baseUrl, `/api/communities/${communityId}/requests/${requests.data.requests[0].id}/approve`, {
      method: 'POST', token: hostToken
    });
    assert.equal(approve.status, 200);

    const unlocked = await api(srv.baseUrl, `/api/communities/${communityId}`, { token: memberToken });
    assert.equal(unlocked.data.locked, false);
    assert.equal(unlocked.data.community.is_member, true);
    assert.equal(unlocked.data.members.length, 2);

    const outsiderRole = await api(srv.baseUrl, `/api/communities/${communityId}/members/${requests.data.requests[0].id}/role`, {
      method: 'POST', token: outsiderToken, body: { role: 'moderator' }
    });
    assert.equal(outsiderRole.status, 403);

    const role = await api(srv.baseUrl, `/api/communities/${communityId}/members/${requests.data.requests[0].id}/role`, {
      method: 'POST', token: hostToken, body: { role: 'moderator' }
    });
    assert.equal(role.status, 200);
    assert.equal(role.data.role, 'moderator');
  } finally {
    await srv.close();
  }
});

test('Communities: only the host changes roles, moderators schedule, and removals revoke access', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, memberToken, outsiderToken } = actors(db);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: baseCommunity
    });
    const communityId = created.data.community.id;

    const join = await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: memberToken });
    assert.equal(join.status, 200);
    const memberUser = db.prepare('SELECT id FROM users WHERE username = ?').get('member_ravi').id;

    const outsiderEdit = await api(srv.baseUrl, `/api/communities/${communityId}`, {
      method: 'PATCH', token: outsiderToken, body: { description: 'Hijacked description' }
    });
    assert.equal(outsiderEdit.status, 403);

    const hostEdit = await api(srv.baseUrl, `/api/communities/${communityId}`, {
      method: 'PATCH', token: hostToken, body: { description: 'Updated group description.' }
    });
    assert.equal(hostEdit.status, 200);

    const promote = await api(srv.baseUrl, `/api/communities/${communityId}/members/${memberUser}/role`, {
      method: 'POST', token: hostToken, body: { role: 'moderator' }
    });
    assert.equal(promote.status, 200);

    const moderatorRoleChange = await api(srv.baseUrl, `/api/communities/${communityId}/members/${memberUser}/role`, {
      method: 'POST', token: memberToken, body: { role: 'member' }
    });
    assert.equal(moderatorRoleChange.status, 403);

    const schedule = await api(srv.baseUrl, `/api/communities/${communityId}/sessions`, {
      method: 'POST', token: memberToken, body: { title: 'Moderated hangout', format: 'hangout', duration_minutes: 45 }
    });
    assert.equal(schedule.status, 201);
    assert.equal(schedule.data.session.status, 'live');

    const badFormat = await api(srv.baseUrl, `/api/communities/${communityId}/sessions`, {
      method: 'POST', token: hostToken, body: { title: 'Bad format', format: 'karaoke', duration_minutes: 45 }
    });
    assert.equal(badFormat.status, 400);

    const pastSchedule = await api(srv.baseUrl, `/api/communities/${communityId}/sessions`, {
      method: 'POST', token: hostToken, body: { title: 'Past session', scheduled_for: new Date(Date.now() - 60_000).toISOString() }
    });
    assert.equal(pastSchedule.status, 400);

    const remove = await api(srv.baseUrl, `/api/communities/${communityId}/members/${memberUser}/remove`, {
      method: 'POST', token: hostToken
    });
    assert.equal(remove.status, 200);

    const removedRead = await api(srv.baseUrl, `/api/communities/sessions/${schedule.data.session.id}/messages`, { token: memberToken });
    assert.equal(removedRead.status, 403);

    const removedTicket = await api(srv.baseUrl, `/api/communities/sessions/${schedule.data.session.id}/ws-ticket`, {
      method: 'POST', token: memberToken
    });
    assert.equal(removedTicket.status, 403);

    const hostRemoval = await api(srv.baseUrl, `/api/communities/${communityId}/members/${memberUser}/remove`, {
      method: 'POST', token: hostToken
    });
    assert.equal(hostRemoval.status, 404);
  } finally {
    await srv.close();
  }
});

test('Community sessions: live chat is member-only, masked on the server and ends cleanly', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, memberToken, outsiderToken } = actors(db);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: baseCommunity
    });
    const communityId = created.data.community.id;
    await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: memberToken });

    const scheduled = await api(srv.baseUrl, `/api/communities/${communityId}/sessions`, {
      method: 'POST', token: hostToken,
      body: { title: 'Midnight talk', format: 'discussion', duration_minutes: 60, scheduled_for: new Date(Date.now() + 10 * 60_000).toISOString() }
    });
    assert.equal(scheduled.status, 201);
    assert.equal(scheduled.data.session.status, 'scheduled');

    const sessionId = scheduled.data.session.id;
    const start = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/start`, { method: 'POST', token: hostToken });
    assert.equal(start.status, 200);
    assert.equal(start.data.session.status, 'live');

    const outsiderRead = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/messages`, { token: outsiderToken });
    assert.equal(outsiderRead.status, 403);

    const send = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/messages`, {
      method: 'POST', token: memberToken, body: { content: 'hello sex and classic pass' }
    });
    assert.equal(send.status, 201);
    assert.equal(send.data.message.masked_content, 'hello s**x and classic pass');
    assert.equal(JSON.stringify(send.data).includes('sex and'), false);

    const read = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/messages`, { token: hostToken });
    assert.equal(read.status, 200);
    assert.equal(read.data.messages.length, 1);

    const ticket = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/ws-ticket`, { method: 'POST', token: memberToken });
    assert.equal(ticket.status, 200);
    assert.ok(ticket.data.ticket.length > 20);

    const end = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/end`, { method: 'POST', token: hostToken });
    assert.equal(end.status, 200);
    assert.equal(end.data.status, 'ended');

    const afterEnd = await api(srv.baseUrl, `/api/communities/sessions/${sessionId}/messages`, {
      method: 'POST', token: memberToken, body: { content: 'too late' }
    });
    assert.equal(afterEnd.status, 409);
  } finally {
    await srv.close();
  }
});

test('My Space: preferences, interests, profile privacy and account deletion are enforced server-side', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { memberToken, outsiderToken, adminToken, admin } = actors(db);
    const member = db.prepare('SELECT * FROM users WHERE username = ?').get('member_ravi');

    const badLanguage = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH', token: memberToken, body: { interface_language: 'xx' }
    });
    assert.equal(badLanguage.status, 400);

    const prefs = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH', token: memberToken,
      body: { profile_visibility: 'private', age_visibility: 'band', text_scale: 'large', interface_language: 'hi' }
    });
    assert.equal(prefs.status, 200);
    assert.equal(prefs.data.preferences.profile_visibility, 'private');
    assert.equal(prefs.data.preferences.text_scale, 'large');

    db.prepare("UPDATE users SET age_band = '25-39' WHERE id = ?").run(member.id);

    const badInterest = await api(srv.baseUrl, '/api/me/interests', {
      method: 'PUT', token: memberToken, body: { interests: ['books', 'not-real'] }
    });
    assert.equal(badInterest.status, 400);

    const interests = await api(srv.baseUrl, '/api/me/interests', {
      method: 'PUT', token: memberToken, body: { interests: ['books', 'music', 'travel'] }
    });
    assert.equal(interests.status, 200);
    assert.deepEqual(interests.data.interests.sort(), ['books', 'music', 'travel']);

    const privateProfile = await api(srv.baseUrl, `/api/users/${member.id}/public`, { token: outsiderToken });
    assert.equal(privateProfile.status, 403);

    const selfProfile = await api(srv.baseUrl, `/api/users/${member.id}/public`, { token: memberToken });
    assert.equal(selfProfile.status, 200);
    assert.deepEqual(selfProfile.data.profile.interests.sort(), ['books', 'music', 'travel']);
    assert.equal(selfProfile.data.profile.age_band, '25-39');
    assert.equal(JSON.stringify(selfProfile.data).includes('9000000102'), false);

    const hiddenAge = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH', token: memberToken, body: { age_visibility: 'hidden' }
    });
    assert.equal(hiddenAge.status, 200);
    const hiddenProfile = await api(srv.baseUrl, `/api/users/${member.id}/public`, { token: memberToken });
    assert.equal(hiddenProfile.data.profile.age_band, '');

    const wrongConfirm = await api(srv.baseUrl, '/api/me/account/delete', {
      method: 'POST', token: memberToken, body: { confirm: 'yes' }
    });
    assert.equal(wrongConfirm.status, 400);

    const scheduled = await api(srv.baseUrl, '/api/me/account/delete', {
      method: 'POST', token: memberToken, body: { confirm: 'DELETE' }
    });
    assert.equal(scheduled.status, 201);
    assert.equal(scheduled.data.deletion_request.status, 'scheduled');

    const prefsAfter = await api(srv.baseUrl, '/api/me/preferences', { token: memberToken });
    assert.equal(prefsAfter.data.deletion_request.status, 'scheduled');

    const cancel = await api(srv.baseUrl, '/api/me/account/delete/cancel', { method: 'POST', token: memberToken });
    assert.equal(cancel.status, 200);
    const prefsCancelled = await api(srv.baseUrl, '/api/me/preferences', { token: memberToken });
    assert.equal(prefsCancelled.data.deletion_request, null);

    const adminDelete = await api(srv.baseUrl, '/api/me/account/delete', {
      method: 'POST', token: adminToken, body: { confirm: 'DELETE' }
    });
    assert.equal(adminDelete.status, 403);
    assert.equal(admin.username, 'admin_arya');
  } finally {
    await srv.close();
  }
});

test('Activities: host-run games hide answers, score members and reject outsiders', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, memberToken, outsiderToken } = actors(db);

    const templates = await api(srv.baseUrl, '/api/activities');
    assert.equal(templates.status, 200);
    assert.ok(templates.data.templates.length >= 4);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: baseCommunity
    });
    const communityId = created.data.community.id;
    await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: memberToken });

    const session = await api(srv.baseUrl, `/api/communities/${communityId}/sessions`, {
      method: 'POST', token: hostToken, body: { title: 'Quiz night', format: 'activity', duration_minutes: 30 }
    });
    const sessionId = session.data.session.id;

    const outsiderStart = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/start`, {
      method: 'POST', token: outsiderToken, body: { template_id: templates.data.templates[0].id }
    });
    assert.equal(outsiderStart.status, 403);

    const memberStart = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/start`, {
      method: 'POST', token: memberToken, body: { template_id: templates.data.templates[0].id }
    });
    assert.equal(memberStart.status, 403);

    const started = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/start`, {
      method: 'POST', token: hostToken, body: { template_id: templates.data.templates[0].id }
    });
    assert.equal(started.status, 201);
    assert.ok(started.data.activity.options.length >= 2);
    assert.equal(JSON.stringify(started.data).includes('"answer"'), false);
    assert.equal(started.data.activity.total_rounds, 5);

    const outsiderAnswer = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/answer`, {
      method: 'POST', token: outsiderToken, body: { option_index: 0 }
    });
    assert.equal(outsiderAnswer.status, 403);

    const answer = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/answer`, {
      method: 'POST', token: memberToken, body: { option_index: 0 }
    });
    assert.equal(answer.status, 200);
    assert.equal(typeof answer.data.correct, 'boolean');

    const duplicate = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/answer`, {
      method: 'POST', token: memberToken, body: { option_index: 1 }
    });
    assert.equal(duplicate.status, 409);

    const next = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}/next`, {
      method: 'POST', token: hostToken
    });
    assert.equal(next.status, 200);
    assert.equal(next.data.activity.round_index, 1);

    const state = await api(srv.baseUrl, `/api/activities/sessions/${sessionId}`, { token: memberToken });
    assert.equal(state.status, 200);
    assert.equal(state.data.activity.leaderboard.length, 1);
    assert.equal(JSON.stringify(state.data).includes('"answer"'), false);
  } finally {
    await srv.close();
  }
});

test('Admin: platform sections stay admin-only, protected flags stay off and moderation is audited', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const { hostToken, outsiderToken, adminToken } = actors(db);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken, body: baseCommunity
    });
    const communityId = created.data.community.id;

    for (const pathStr of ['/api/admin/communities', '/api/admin/analytics', '/api/admin/feature-flags', '/api/admin/categories', '/api/admin/sessions']) {
      const res = await api(srv.baseUrl, pathStr, { token: outsiderToken });
      assert.equal(res.status, 403, `${pathStr} must be admin-only`);
    }

    const communities = await api(srv.baseUrl, '/api/admin/communities', { token: adminToken });
    assert.equal(communities.status, 200);
    assert.equal(communities.data.communities.length, 1);
    assert.equal(communities.data.communities[0].member_count, 1);

    const analytics = await api(srv.baseUrl, '/api/admin/analytics', { token: adminToken });
    assert.equal(analytics.status, 200);
    assert.equal(analytics.data.communities.total, 1);
    assert.equal(analytics.data.monetization.payment_mode, 'disabled');

    const protectFlag = await api(srv.baseUrl, '/api/admin/feature-flags/monetization', {
      method: 'PATCH', token: adminToken, body: { enabled: true }
    });
    assert.equal(protectFlag.status, 403);

    const toggleFlag = await api(srv.baseUrl, '/api/admin/feature-flags/activities', {
      method: 'PATCH', token: adminToken, body: { enabled: false, reason: 'Maintenance' }
    });
    assert.equal(toggleFlag.status, 200);
    assert.equal(toggleFlag.data.flag.enabled, 0);

    const category = await api(srv.baseUrl, '/api/admin/categories', {
      method: 'POST', token: adminToken, body: { label: 'Cooking Together' }
    });
    assert.equal(category.status, 201);
    assert.equal(category.data.category.slug, 'cooking-together');

    const duplicateCategory = await api(srv.baseUrl, '/api/admin/categories', {
      method: 'POST', token: adminToken, body: { label: 'Cooking Together' }
    });
    assert.equal(duplicateCategory.status, 409);

    const suspend = await api(srv.baseUrl, `/api/admin/communities/${communityId}/status`, {
      method: 'POST', token: adminToken, body: { status: 'suspended', reason: 'Test moderation' }
    });
    assert.equal(suspend.status, 200);

    const listAfter = await api(srv.baseUrl, '/api/communities', { token: outsiderToken });
    assert.equal(listAfter.data.communities.length, 0);

    const joinSuspended = await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: outsiderToken });
    assert.equal(joinSuspended.status, 410);

    const audit = db.prepare("SELECT COUNT(*) AS cnt FROM moderation_audit_logs WHERE event_type IN ('community_status','feature_flag','category_created')").get();
    assert.ok(audit.cnt >= 3);
  } finally {
    await srv.close();
  }
});
