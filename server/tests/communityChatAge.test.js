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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-community-chat-'));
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

// Today is 2026, so these dates give stable adult bands: 20, 31 and 56.
const DOB_20 = '2006-01-01';
const DOB_31 = '1995-01-01';
const DOB_56 = '1970-01-01';

function makeUser(db, phone, username, dobDeclared) {
  const user = createUserWithStarterCharacter(db, {
    phone,
    username,
    displayName: username.replace(/_/g, ' '),
    dobDeclared
  });
  return { user, token: signToken(user) };
}

async function createCommunity(baseUrl, token, ageGroup = 'all_adults') {
  return api(baseUrl, '/api/communities', {
    method: 'POST',
    token,
    body: {
      name: 'Quiet Evening Circle',
      description: 'A calm place to talk about books and the day.',
      category_slug: 'books',
      language_code: 'en',
      visibility: 'public',
      max_participants: 20,
      age_group: ageGroup
    }
  });
}

test('Age bands: spaces are server-gated by declared age, and teen spaces stay closed', async () => {
  const srv = await startTestServer();
  try {
    const young = makeUser(srv.db, '9200000001', 'young_member', DOB_20);
    const mid = makeUser(srv.db, '9200000002', 'mid_member', DOB_31);
    const senior = makeUser(srv.db, '9200000003', 'senior_member', DOB_56);

    assert.equal(srv.db.prepare('SELECT age_band FROM users WHERE id = ?').get(young.user.id).age_band, 'adults_18_24');
    assert.equal(srv.db.prepare('SELECT age_band FROM users WHERE id = ?').get(mid.user.id).age_band, 'adults_25_44');
    assert.equal(srv.db.prepare('SELECT age_band FROM users WHERE id = ?').get(senior.user.id).age_band, 'adults_45_59');

    const teenSpace = await createCommunity(srv.baseUrl, mid.token, 'teens_13_17');
    assert.equal(teenSpace.status, 400);

    const invalidBand = await createCommunity(srv.baseUrl, mid.token, 'everyone');
    assert.equal(invalidBand.status, 400);

    // The 31-year-old host opens a 25+ space.
    const created = await createCommunity(srv.baseUrl, mid.token, 'adults_25_44');
    assert.equal(created.status, 201);
    assert.equal(created.data.community.age_group, 'adults_25_44');
    assert.equal(created.data.community.min_age, 25);
    assert.equal(created.data.community.age_eligible, true);

    // A 20-year-old cannot see it, open it, or join it.
    const youngList = await api(srv.baseUrl, '/api/communities', { token: young.token });
    assert.equal(youngList.data.communities.some((row) => row.id === created.data.community.id), false);

    const youngDetail = await api(srv.baseUrl, `/api/communities/${created.data.community.id}`, { token: young.token });
    assert.equal(youngDetail.status, 403);

    const youngJoin = await api(srv.baseUrl, `/api/communities/${created.data.community.id}/join`, {
      method: 'POST',
      token: young.token
    });
    assert.equal(youngJoin.status, 403);

    // A same-band member sees it, sees its age label and can join.
    const midList = await api(srv.baseUrl, '/api/communities', { token: mid.token });
    const listed = midList.data.communities.find((row) => row.id === created.data.community.id);
    assert.ok(listed);
    assert.equal(listed.age_label, '25-44');

    // An older adult is still eligible for a younger-adult space.
    const seniorJoin = await api(srv.baseUrl, `/api/communities/${created.data.community.id}/join`, {
      method: 'POST',
      token: senior.token
    });
    assert.equal(seniorJoin.status, 200);

    // The age filter narrows discovery to one band.
    const filtered = await api(srv.baseUrl, '/api/communities?age_group=adults_45_59', { token: mid.token });
    assert.equal(filtered.data.communities.some((row) => row.id === created.data.community.id), false);

    // A host cannot open a space their own age cannot enter.
    const tooOld = await createCommunity(srv.baseUrl, young.token, 'adults_60_plus');
    assert.equal(tooOld.status, 400);
  } finally {
    await srv.close();
  }
});

test('Community chat: members keep a persistent general channel, non-members are refused, blocks hide messages', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9300000001', 'chat_host', DOB_31);
    const member = makeUser(srv.db, '9300000002', 'chat_member', DOB_31);
    const second = makeUser(srv.db, '9300000003', 'chat_second', DOB_31);
    const outsider = makeUser(srv.db, '9300000004', 'chat_outsider', DOB_31);

    const created = await createCommunity(srv.baseUrl, host.token);
    assert.equal(created.status, 201);
    const communityId = created.data.community.id;

    for (const actor of [member, second]) {
      const join = await api(srv.baseUrl, `/api/communities/${communityId}/join`, {
        method: 'POST',
        token: actor.token
      });
      assert.equal(join.status, 200);
    }

    const channels = await api(srv.baseUrl, `/api/communities/${communityId}/channels`, { token: member.token });
    assert.equal(channels.status, 200);
    assert.equal(channels.data.channels.length, 1);
    assert.equal(channels.data.channels[0].kind, 'general');
    const channelId = channels.data.channels[0].id;

    const outsiderChannels = await api(srv.baseUrl, `/api/communities/${communityId}/channels`, {
      token: outsider.token
    });
    assert.equal(outsiderChannels.status, 403);

    const sent = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, {
      method: 'POST',
      token: member.token,
      body: { content: 'Hello everyone, the reading circle starts at seven.' }
    });
    assert.equal(sent.status, 201);
    assert.equal(sent.data.message.sender_name_snapshot, 'chat member');

    const read = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, { token: second.token });
    assert.equal(read.status, 200);
    assert.equal(read.data.messages.length, 1);

    const outsiderRead = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, {
      token: outsider.token
    });
    assert.equal(outsiderRead.status, 403);

    const outsiderPost = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, {
      method: 'POST',
      token: outsider.token,
      body: { content: 'Let me in.' }
    });
    assert.equal(outsiderPost.status, 403);

    const empty = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, {
      method: 'POST',
      token: member.token,
      body: { content: '   ' }
    });
    assert.equal(empty.status, 400);

    // Blocking hides the blocked member's messages from the blocker.
    const block = await api(srv.baseUrl, `/api/users/${member.user.id}/block`, {
      method: 'POST',
      token: second.token
    });
    assert.equal(block.status, 200);

    const afterBlock = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, { token: second.token });
    assert.equal(afterBlock.data.messages.length, 0);

    const unblock = await api(srv.baseUrl, `/api/users/${member.user.id}/block`, {
      method: 'DELETE',
      token: second.token
    });
    assert.equal(unblock.status, 200);
    const afterUnblock = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, { token: second.token });
    assert.equal(afterUnblock.data.messages.length, 1);
  } finally {
    await srv.close();
  }
});

test('Community chat moderation: message reports reach the owner queue and can be resolved', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9400000001', 'mod_host', DOB_31);
    const reporter = makeUser(srv.db, '9400000002', 'mod_reporter', DOB_31);
    const offender = makeUser(srv.db, '9400000003', 'mod_offender', DOB_31);

    const created = await createCommunity(srv.baseUrl, host.token);
    const communityId = created.data.community.id;
    for (const actor of [reporter, offender]) {
      await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: actor.token });
    }

    const channels = await api(srv.baseUrl, `/api/communities/${communityId}/channels`, { token: reporter.token });
    const channelId = channels.data.channels[0].id;

    const sent = await api(srv.baseUrl, `/api/communities/channels/${channelId}/messages`, {
      method: 'POST',
      token: offender.token,
      body: { content: 'Buy my followers at a very good price.' }
    });
    assert.equal(sent.status, 201);

    const report = await api(srv.baseUrl, `/api/communities/messages/${sent.data.message.id}/report`, {
      method: 'POST',
      token: reporter.token,
      body: { report_category: 'spam', description: 'Selling followers in the reading group.' }
    });
    assert.equal(report.status, 201);
    assert.match(report.data.report.report_number, /^CMSG-/);

    const duplicate = await api(srv.baseUrl, `/api/communities/messages/${sent.data.message.id}/report`, {
      method: 'POST',
      token: reporter.token,
      body: { report_category: 'spam' }
    });
    assert.equal(duplicate.status, 409);

    const queue = await api(srv.baseUrl, `/api/communities/${communityId}/moderation`, { token: host.token });
    assert.equal(queue.status, 200);
    const row = queue.data.reports.find((entry) => entry.id === report.data.report.id);
    assert.ok(row);
    assert.equal(row.status, 'received');
    assert.match(row.message_excerpt, /followers/);

    const outsiderQueue = await api(srv.baseUrl, `/api/communities/${communityId}/moderation`, { token: offender.token });
    assert.equal(outsiderQueue.status, 403);

    const resolved = await api(srv.baseUrl, `/api/communities/${communityId}/moderation/${row.id}`, {
      method: 'PATCH',
      token: host.token,
      body: { status: 'action_taken' }
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.report.status, 'action_taken');

    const badStatus = await api(srv.baseUrl, `/api/communities/${communityId}/moderation/${row.id}`, {
      method: 'PATCH',
      token: host.token,
      body: { status: 'deleted' }
    });
    assert.equal(badStatus.status, 400);
  } finally {
    await srv.close();
  }
});

test('Community settings belong to the owner; moderators keep member tools only', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9500000001', 'rule_host', DOB_31);
    const moderator = makeUser(srv.db, '9500000002', 'rule_moderator', DOB_31);

    const created = await createCommunity(srv.baseUrl, host.token);
    const communityId = created.data.community.id;
    await api(srv.baseUrl, `/api/communities/${communityId}/join`, { method: 'POST', token: moderator.token });

    const promoted = await api(srv.baseUrl, `/api/communities/${communityId}/members/${moderator.user.id}/role`, {
      method: 'POST',
      token: host.token,
      body: { role: 'moderator' }
    });
    assert.equal(promoted.status, 200);

    const moderatorEdit = await api(srv.baseUrl, `/api/communities/${communityId}`, {
      method: 'PATCH',
      token: moderator.token,
      body: { visibility: 'private' }
    });
    assert.equal(moderatorEdit.status, 403);

    const ownerEdit = await api(srv.baseUrl, `/api/communities/${communityId}`, {
      method: 'PATCH',
      token: host.token,
      body: { visibility: 'private' }
    });
    assert.equal(ownerEdit.status, 200);
    assert.equal(ownerEdit.data.community.visibility, 'private');
  } finally {
    await srv.close();
  }
});
