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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-community-lifecycle-'));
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

const DOB = '1995-01-01';

function makeUser(db, phone, username) {
  const user = createUserWithStarterCharacter(db, {
    phone,
    username,
    displayName: username.replace(/_/g, ' '),
    dobDeclared: DOB
  });
  return { user, token: signToken(user) };
}

async function createCommunity(baseUrl, token, extra = {}) {
  const res = await api(baseUrl, '/api/communities', {
    method: 'POST',
    token,
    body: {
      name: 'Long Table Readers',
      description: 'A permanent reading circle that meets every week.',
      category_slug: 'books',
      language_code: 'en',
      visibility: 'public',
      max_participants: 20,
      age_group: 'all_adults',
      ...extra
    }
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.community;
}

async function generalChannel(baseUrl, communityId, token) {
  const res = await api(baseUrl, `/api/communities/${communityId}/channels`, { token });
  assert.equal(res.status, 200);
  return res.data.channels.find((channel) => channel.kind === 'general');
}

test('Permanent community: ending a live session leaves the community, channels and history intact', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9600000001', 'lifecycle_host');
    const member = makeUser(srv.db, '9600000002', 'lifecycle_member');
    const community = await createCommunity(srv.baseUrl, host.token);
    await api(srv.baseUrl, `/api/communities/${community.id}/join`, { method: 'POST', token: member.token });

    const channel = await generalChannel(srv.baseUrl, community.id, member.token);
    const sent = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, {
      method: 'POST', token: member.token, body: { content: 'Chapter one starts tonight.' }
    });
    assert.equal(sent.status, 201);

    const event = await api(srv.baseUrl, `/api/communities/${community.id}/events`, {
      method: 'POST',
      token: host.token,
      body: {
        title: 'Weekly reading circle',
        kind: 'discussion',
        starts_at: new Date(Date.now() + 3600_000).toISOString()
      }
    });
    assert.equal(event.status, 201);

    const session = await api(srv.baseUrl, `/api/communities/${community.id}/sessions`, {
      method: 'POST', token: host.token, body: { title: 'Tonight live', format: 'discussion' }
    });
    assert.equal(session.status, 201);
    assert.equal(session.data.session.status, 'live');

    const ended = await api(srv.baseUrl, `/api/communities/sessions/${session.data.session.id}/end`, {
      method: 'POST', token: host.token
    });
    assert.equal(ended.status, 200);
    assert.equal(ended.data.status, 'ended');

    // The temporary session closed; the durable community did not.
    const detail = await api(srv.baseUrl, `/api/communities/${community.id}`, { token: member.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.community.status, 'active');
    assert.equal(detail.data.sessions.length, 0);
    assert.equal(detail.data.events.length, 1);
    assert.equal(detail.data.events[0].status, 'scheduled');
    assert.equal(detail.data.community.is_member, true);

    const history = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, { token: member.token });
    assert.equal(history.status, 200);
    assert.equal(history.data.messages.length, 1);
    assert.equal(history.data.messages[0].masked_content, 'Chapter one starts tonight.');
  } finally {
    await srv.close();
  }
});

test('Membership: leaving and returning later keeps the conversation available', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9610000001', 'return_host');
    const member = makeUser(srv.db, '9610000002', 'return_member');
    const community = await createCommunity(srv.baseUrl, host.token);
    await api(srv.baseUrl, `/api/communities/${community.id}/join`, { method: 'POST', token: member.token });
    const channel = await generalChannel(srv.baseUrl, community.id, member.token);
    await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, {
      method: 'POST', token: member.token, body: { content: 'See you next month.' }
    });

    const left = await api(srv.baseUrl, `/api/communities/${community.id}/leave`, {
      method: 'POST', token: member.token
    });
    assert.equal(left.status, 200);
    const locked = await api(srv.baseUrl, `/api/communities/${community.id}/channels`, { token: member.token });
    assert.equal(locked.status, 403);

    const mine = await api(srv.baseUrl, '/api/communities/mine', { token: member.token });
    assert.equal(mine.data.communities.some((row) => row.id === community.id), false);

    const rejoined = await api(srv.baseUrl, `/api/communities/${community.id}/join`, {
      method: 'POST', token: member.token
    });
    assert.equal(rejoined.status, 200);
    assert.equal(rejoined.data.membership_status, 'active');

    const history = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, { token: member.token });
    assert.equal(history.status, 200);
    assert.equal(history.data.messages[0].masked_content, 'See you next month.');
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM communities WHERE id = ?').get(community.id).cnt, 1);
  } finally {
    await srv.close();
  }
});

test('Join policies: open, approval and invite are separate server-side decisions', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9620000001', 'policy_host');
    const guest = makeUser(srv.db, '9620000002', 'policy_guest');

    const approval = await createCommunity(srv.baseUrl, host.token, {
      name: 'Approval Circle', visibility: 'private'
    });
    assert.equal(approval.join_policy, 'approval');
    const requested = await api(srv.baseUrl, `/api/communities/${approval.id}/join`, {
      method: 'POST', token: guest.token
    });
    assert.equal(requested.status, 200);
    assert.equal(requested.data.membership_status, 'pending');
    const approved = await api(srv.baseUrl, `/api/communities/${approval.id}/requests/${guest.user.id}/approve`, {
      method: 'POST', token: host.token
    });
    assert.equal(approved.status, 200);

    const inviteOnly = await createCommunity(srv.baseUrl, host.token, {
      name: 'Invitation Circle', join_policy: 'invite'
    });
    const refused = await api(srv.baseUrl, `/api/communities/${inviteOnly.id}/join`, {
      method: 'POST', token: guest.token
    });
    assert.equal(refused.status, 403);
    const invited = await api(srv.baseUrl, `/api/communities/${inviteOnly.id}/invitations`, {
      method: 'POST', token: host.token, body: { username: guest.user.username }
    });
    assert.equal(invited.status, 200);
    const accepted = await api(srv.baseUrl, `/api/communities/${inviteOnly.id}/join`, {
      method: 'POST', token: guest.token
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.membership_status, 'active');

    const open = await createCommunity(srv.baseUrl, host.token, { name: 'Open Circle' });
    assert.equal(open.join_policy, 'open');
    const direct = await api(srv.baseUrl, `/api/communities/${open.id}/join`, {
      method: 'POST', token: guest.token
    });
    assert.equal(direct.status, 200);
    assert.equal(direct.data.membership_status, 'active');
  } finally {
    await srv.close();
  }
});

test('Channel management belongs to the owner, and disabling keeps its history', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9630000001', 'channel_host');
    const moderator = makeUser(srv.db, '9630000002', 'channel_mod');
    const community = await createCommunity(srv.baseUrl, host.token);
    await api(srv.baseUrl, `/api/communities/${community.id}/join`, { method: 'POST', token: moderator.token });
    await api(srv.baseUrl, `/api/communities/${community.id}/members/${moderator.user.id}/role`, {
      method: 'POST', token: host.token, body: { role: 'moderator' }
    });

    const moderatorCreate = await api(srv.baseUrl, `/api/communities/${community.id}/channels`, {
      method: 'POST', token: moderator.token, body: { name: 'Moderator room' }
    });
    assert.equal(moderatorCreate.status, 403);

    const created = await api(srv.baseUrl, `/api/communities/${community.id}/channels`, {
      method: 'POST', token: host.token, body: { name: 'Reading room', description: 'Slow reads only.' }
    });
    assert.equal(created.status, 201);
    const roomId = created.data.channel.id;
    const posted = await api(srv.baseUrl, `/api/communities/channels/${roomId}/messages`, {
      method: 'POST', token: moderator.token, body: { content: 'One chapter a week.' }
    });
    assert.equal(posted.status, 201);

    const general = await generalChannel(srv.baseUrl, community.id, host.token);
    const generalDelete = await api(srv.baseUrl, `/api/communities/${community.id}/channels/${general.id}`, {
      method: 'DELETE', token: host.token
    });
    assert.equal(generalDelete.status, 400);

    const disabled = await api(srv.baseUrl, `/api/communities/${community.id}/channels/${roomId}`, {
      method: 'DELETE', token: host.token
    });
    assert.equal(disabled.status, 200);
    const channels = await api(srv.baseUrl, `/api/communities/${community.id}/channels`, { token: host.token });
    assert.equal(channels.data.channels.some((channel) => channel.id === roomId), false);
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM community_messages WHERE channel_id = ?').get(roomId).cnt,
      1
    );
  } finally {
    await srv.close();
  }
});

test('Persistent chat: unread markers, reactions, edits, pins and soft deletes', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9640000001', 'chat_actions_host');
    const member = makeUser(srv.db, '9640000002', 'chat_actions_member');
    const community = await createCommunity(srv.baseUrl, host.token);
    await api(srv.baseUrl, `/api/communities/${community.id}/join`, { method: 'POST', token: member.token });
    const channel = await generalChannel(srv.baseUrl, community.id, host.token);

    const sent = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, {
      method: 'POST', token: host.token, body: { content: 'Welcome to the circle.' }
    });
    assert.equal(sent.status, 201);
    const messageId = sent.data.message.id;

    const unread = await api(srv.baseUrl, `/api/communities/${community.id}/channels`, { token: member.token });
    assert.ok(unread.data.channels[0].unread_count >= 1);
    const read = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/read`, {
      method: 'POST', token: member.token, body: { last_message_id: messageId }
    });
    assert.equal(read.status, 200);
    assert.equal(read.data.unread_count, 0);

    const reacted = await api(srv.baseUrl, `/api/communities/messages/${messageId}/reactions`, {
      method: 'POST', token: member.token, body: { emoji: '❤️' }
    });
    assert.equal(reacted.status, 200);
    assert.equal(reacted.data.reactions[0].emoji, '❤️');
    assert.equal(reacted.data.reactions[0].count, 1);
    const toggled = await api(srv.baseUrl, `/api/communities/messages/${messageId}/reactions`, {
      method: 'POST', token: member.token, body: { emoji: '❤️' }
    });
    assert.equal(toggled.data.reactions.length, 0);

    const edited = await api(srv.baseUrl, `/api/communities/messages/${messageId}`, {
      method: 'PATCH', token: host.token, body: { content: 'Welcome back to the circle.' }
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.message.masked_content, 'Welcome back to the circle.');

    const foreignEdit = await api(srv.baseUrl, `/api/communities/messages/${messageId}`, {
      method: 'PATCH', token: member.token, body: { content: 'Changed by someone else.' }
    });
    assert.equal(foreignEdit.status, 403);

    const pinned = await api(srv.baseUrl, `/api/communities/messages/${messageId}/pin`, {
      method: 'POST', token: host.token
    });
    assert.equal(pinned.status, 200);
    assert.equal(pinned.data.pinned, true);

    const removed = await api(srv.baseUrl, `/api/communities/messages/${messageId}`, {
      method: 'DELETE', token: host.token
    });
    assert.equal(removed.status, 200);
    const afterDelete = await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, { token: member.token });
    assert.equal(afterDelete.data.messages.length, 0);
    assert.ok(srv.db.prepare('SELECT deleted_at FROM community_messages WHERE id = ?').get(messageId).deleted_at);
  } finally {
    await srv.close();
  }
});

test('Archive stops new access without deleting the community or its messages', async () => {
  const srv = await startTestServer();
  try {
    const host = makeUser(srv.db, '9650000001', 'archive_host');
    const member = makeUser(srv.db, '9650000002', 'archive_member');
    const community = await createCommunity(srv.baseUrl, host.token);
    await api(srv.baseUrl, `/api/communities/${community.id}/join`, { method: 'POST', token: member.token });
    const channel = await generalChannel(srv.baseUrl, community.id, member.token);
    await api(srv.baseUrl, `/api/communities/channels/${channel.id}/messages`, {
      method: 'POST', token: member.token, body: { content: 'Keeping this for later.' }
    });

    const archive = await api(srv.baseUrl, `/api/communities/${community.id}/archive`, {
      method: 'POST', token: host.token
    });
    assert.equal(archive.status, 200);
    const detail = await api(srv.baseUrl, `/api/communities/${community.id}`, { token: member.token });
    assert.equal(detail.status, 410);

    const row = srv.db.prepare('SELECT status FROM communities WHERE id = ?').get(community.id);
    assert.equal(row.status, 'archived');
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM community_messages WHERE community_id = ?').get(community.id).cnt,
      1
    );
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM community_members WHERE community_id = ? AND status = \'active\'').get(community.id).cnt,
      2
    );
  } finally {
    await srv.close();
  }
});
