import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { clearAiTimersForRoom, scheduleAiNpcReply } from '../src/aiNpcResponder.js';

async function startServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-chat-attach-'));
  const prevTemp = config.tempUploadDir;
  const prevApproved = config.approvedMediaDir;
  config.tempUploadDir = path.join(tmpDir, 'temp');
  config.approvedMediaDir = path.join(tmpDir, 'approved');
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const { app } = createApp({ db });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    db,
    close: () => new Promise((resolve) => {
      server.close(() => {
        db.close();
        config.tempUploadDir = prevTemp;
        config.approvedMediaDir = prevApproved;
        fs.rmSync(tmpDir, { recursive: true, force: true });
        resolve();
      });
    })
  };
}

async function api(baseUrl, pathStr, { method = 'GET', token = '', body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathStr}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function upload(baseUrl, token, bytes, type, filename) {
  const form = new FormData();
  form.append('room_id', '1');
  form.append('file', new Blob([bytes], { type }), filename);
  return api(baseUrl, '/api/media/chat-upload', { method: 'POST', token, body: form });
}

test('Room polls, chat image and voice uploads work for a seated player and in side chats', async () => {
  const srv = await startServer();
  try {
    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const player = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    assert.equal(master.status, 200);
    assert.equal(player.status, 200);
    const masterToken = master.data.token;
    const playerToken = player.data.token;
    const masterId = master.data.user.id;

    srv.db.prepare('UPDATE rooms SET cast_price_inr = 0 WHERE id = 1').run();
    const chars = await api(srv.baseUrl, '/api/characters', { token: playerToken });
    const join = await api(srv.baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: playerToken,
      body: { seat_number: 3, character_id: chars.data.characters[0].id }
    });
    assert.equal(join.status, 202);
    const joinApproved = await api(srv.baseUrl, `/api/rooms/1/cast-requests/${player.data.user.id}/approve`, {
      method: 'POST',
      token: masterToken,
      body: { approve: true }
    });
    assert.equal(joinApproved.status, 200);

    // A seated player can start a poll in the room chat.
    const poll = await api(srv.baseUrl, '/api/rooms/1/polls', {
      method: 'POST',
      token: playerToken,
      body: { question: 'Kya karna chahiye?', options: ['Aage badho', 'Ruko'] }
    });
    assert.equal(poll.status, 201);
    const room = await api(srv.baseUrl, '/api/rooms/1', { token: playerToken });
    const activePoll = room.data.polls.find((p) => p.id === poll.data.poll_id);
    assert.ok(activePoll && activePoll.is_active);
    assert.deepEqual(activePoll.options, ['Aage badho', 'Ruko']);

    // Image upload by a player is published and can be sent in the room.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const imageUpload = await upload(srv.baseUrl, playerToken, png, 'image/png', 'photo.png');
    assert.equal(imageUpload.status, 201);
    assert.equal(imageUpload.data.media.media_type, 'image');
    const imageMsg = await api(srv.baseUrl, '/api/rooms/1/messages', {
      method: 'POST',
      token: playerToken,
      body: { content: '', media_id: imageUpload.data.media.id }
    });
    assert.equal(imageMsg.status, 201);
    assert.equal(imageMsg.data.message.media.media_type, 'image');

    // Voice note upload is accepted as audio.
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]);
    const voiceUpload = await upload(srv.baseUrl, playerToken, webm, 'audio/webm', 'voice.webm');
    assert.equal(voiceUpload.status, 201);
    assert.equal(voiceUpload.data.media.media_type, 'audio');

    // Wrong contents with an image name are refused.
    const badUpload = await upload(srv.baseUrl, playerToken, Buffer.from('not-an-image'), 'image/png', 'fake.png');
    assert.equal(badUpload.status, 415);

    // Side chat: one-to-one thread with the Master carries polls, images and votes.
    const thread = await api(srv.baseUrl, '/api/rooms/1/side-threads', {
      method: 'POST',
      token: playerToken,
      body: { member_user_ids: [masterId] }
    });
    assert.equal(thread.status, 201);
    const threadId = thread.data.thread.id;

    const sidePollMsg = await api(srv.baseUrl, `/api/rooms/1/side-threads/${threadId}/messages`, {
      method: 'POST',
      token: playerToken,
      body: { poll: { question: 'Side poll?', options: ['Yes', 'No'] } }
    });
    assert.equal(sidePollMsg.status, 201);
    assert.equal(sidePollMsg.data.message.poll.question, 'Side poll?');

    const sideImageMsg = await api(srv.baseUrl, `/api/rooms/1/side-threads/${threadId}/messages`, {
      method: 'POST',
      token: playerToken,
      body: { media_id: imageUpload.data.media.id }
    });
    assert.equal(sideImageMsg.status, 201);
    assert.equal(sideImageMsg.data.message.media.media_type, 'image');

    const sideVoiceMsg = await api(srv.baseUrl, `/api/rooms/1/side-threads/${threadId}/messages`, {
      method: 'POST',
      token: playerToken,
      body: { media_id: voiceUpload.data.media.id }
    });
    assert.equal(sideVoiceMsg.status, 201);
    assert.equal(sideVoiceMsg.data.message.media.media_type, 'audio');

    const sidePollId = sidePollMsg.data.message.poll.id;
    const vote = await api(srv.baseUrl, `/api/rooms/1/side-threads/${threadId}/polls/${sidePollId}/vote`, {
      method: 'POST',
      token: masterToken,
      body: { option_index: 1 }
    });
    assert.equal(vote.status, 200);

    const sideMessages = await api(srv.baseUrl, `/api/rooms/1/side-threads/${threadId}/messages`, { token: playerToken });
    const pollView = sideMessages.data.messages.find((m) => m.poll?.id === sidePollId);
    assert.deepEqual(pollView.poll.counts, [0, 1]);
    assert.ok(sideMessages.data.messages.some((m) => m.media?.media_type === 'image'));
    assert.ok(sideMessages.data.messages.some((m) => m.media?.media_type === 'audio'));
  } finally {
    await srv.close();
  }
});

test('Master switches replies on and off per character, for human and AI seats', async () => {
  const srv = await startServer();
  try {
    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const player = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const masterToken = master.data.token;
    const playerToken = player.data.token;
    srv.db.prepare('UPDATE rooms SET cast_price_inr = 0 WHERE id = 1').run();
    const chars = await api(srv.baseUrl, '/api/characters', { token: playerToken });
    const join = await api(srv.baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: playerToken,
      body: { seat_number: 3, character_id: chars.data.characters[0].id }
    });
    assert.equal(join.status, 202);
    const joinApproved = await api(srv.baseUrl, `/api/rooms/1/cast-requests/${player.data.user.id}/approve`, {
      method: 'POST',
      token: masterToken,
      body: { approve: true }
    });
    assert.equal(joinApproved.status, 200);

    // Human character: off blocks the player's line, on lets it through again.
    const offHuman = await api(srv.baseUrl, '/api/rooms/1/seats/3/reply', {
      method: 'POST',
      token: masterToken,
      body: { enabled: false }
    });
    assert.equal(offHuman.status, 200);
    assert.equal(offHuman.data.reply_enabled, 0);
    const blocked = await api(srv.baseUrl, '/api/rooms/1/messages', {
      method: 'POST',
      token: playerToken,
      body: { content: 'hello while off' }
    });
    assert.equal(blocked.status, 403);

    const onHuman = await api(srv.baseUrl, '/api/rooms/1/seats/3/reply', {
      method: 'POST',
      token: masterToken,
      body: { enabled: true }
    });
    assert.equal(onHuman.status, 200);
    const allowed = await api(srv.baseUrl, '/api/rooms/1/messages', {
      method: 'POST',
      token: playerToken,
      body: { content: 'hello after on' }
    });
    assert.equal(allowed.status, 201);
    clearAiTimersForRoom(1);

    // AI character (seat 2 in the seeded room): off stops AI replies, on restores them.
    const offAi = await api(srv.baseUrl, '/api/rooms/1/seats/2/reply', {
      method: 'POST',
      token: masterToken,
      body: { enabled: false }
    });
    assert.equal(offAi.status, 200);
    const room = await api(srv.baseUrl, '/api/rooms/1', { token: masterToken });
    const aiSeat = room.data.room.seats.find((seat) => seat.seat_number === 2);
    assert.equal(aiSeat.occupant_type, 'ai_npc');
    assert.equal(aiSeat.reply_enabled, 0);
    const noAi = scheduleAiNpcReply({
      db: srv.db,
      roomId: 1,
      mode: 'reply',
      triggerText: 'koi ho?',
      cfg: { aiTypingMinMs: 1000, aiTypingMaxMs: 1000, aiSendPauseMs: 0 }
    });
    assert.equal(noAi, null);

    const onAi = await api(srv.baseUrl, '/api/rooms/1/seats/2/reply', {
      method: 'POST',
      token: masterToken,
      body: { enabled: true }
    });
    assert.equal(onAi.status, 200);
    const backAi = scheduleAiNpcReply({
      db: srv.db,
      roomId: 1,
      mode: 'reply',
      triggerText: 'koi ho?',
      cfg: { aiTypingMinMs: 1000, aiTypingMaxMs: 1000, aiSendPauseMs: 0 }
    });
    assert.ok(backAi);
    clearAiTimersForRoom(1);

    // Only the Master can switch replies.
    const forbidden = await api(srv.baseUrl, '/api/rooms/1/seats/2/reply', {
      method: 'POST',
      token: playerToken,
      body: { enabled: false }
    });
    assert.equal(forbidden.status, 403);
  } finally {
    clearAiTimersForRoom(1);
    await srv.close();
  }
});
