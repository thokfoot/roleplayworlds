import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';

// A 1x1 transparent PNG. The provider stub returns this as base64 so the full
// download -> disk -> database path runs exactly as it does with a real model.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ai-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        db,
        close: () => new Promise((done) => {
          server.close(() => {
            db.close();
            fs.rmSync(tmpDir, { recursive: true, force: true });
            done();
          });
        })
      });
    });
  });
}

function startProviderStub() {
  let calls = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !String(req.url).includes('/images/generations')) {
      res.writeHead(404).end('{}');
      return;
    }
    calls += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        get calls() { return calls; },
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

async function api(baseUrl, url, { method = 'GET', token = '', body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${url}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

function makeUser(db, phone, username, role = 'participant') {
  const user = createUserWithStarterCharacter(db, { phone, username, displayName: username });
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  return { user: fresh, token: signToken(fresh) };
}

function characterIdFor(db, userId) {
  return db.prepare('SELECT id FROM characters WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(userId)?.id;
}

async function createTheme(baseUrl, token, overrides = {}) {
  const res = await api(baseUrl, '/api/themes', {
    method: 'POST',
    token,
    body: {
      title: 'Midnight Express',
      category: 'Thriller',
      genre: 'thriller',
      description: 'A night train where every passenger is lying about the same murder.',
      opening_prompt: 'The train stops between stations and the lights fail.',
      roles: ['Conductor', 'Heiress', 'Inspector', 'Journalist', 'Stranger'],
      ...overrides
    }
  });
  return res;
}

function withProviderEnv(stub, outputDir, overrides = {}) {
  const previous = {
    IMAGE_PROVIDER: process.env.IMAGE_PROVIDER,
    IMAGE_API_KEY: process.env.IMAGE_API_KEY,
    IMAGE_BASE_URL: process.env.IMAGE_BASE_URL,
    IMAGE_OUTPUT_DIR: process.env.IMAGE_OUTPUT_DIR
  };
  process.env.IMAGE_PROVIDER = 'openai';
  process.env.IMAGE_API_KEY = 'test-provider-key';
  process.env.IMAGE_BASE_URL = stub.baseUrl;
  process.env.IMAGE_OUTPUT_DIR = outputDir;
  Object.assign(process.env, overrides);
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test('AI theme generation stores a coherent world, reuses it, and only admins may regenerate', async () => {
  const srv = await startTestServer();
  const stub = await startProviderStub();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-generated-'));
  const restoreEnv = withProviderEnv(stub, outputDir);
  try {
    const master = makeUser(srv.db, '9300000101', 'master_ai', 'master');
    const theme = await createTheme(srv.baseUrl, master.token);
    assert.equal(theme.status, 201);
    const themeId = theme.data.theme.id;

    const generated = await api(srv.baseUrl, `/api/themes/${themeId}/visuals`, {
      method: 'POST',
      token: master.token
    });
    assert.equal(generated.status, 200, JSON.stringify(generated.data));
    assert.equal(generated.data.cached, false);
    assert.equal(generated.data.provider, 'openai');
    assert.equal(generated.data.theme.visual_status, 'generated');
    assert.equal(generated.data.theme.is_ai_generated, true);
    assert.match(generated.data.theme.thumbnail_url, /^\/generated\/themes\//);
    assert.match(generated.data.theme.background_url, /^\/generated\/themes\//);

    // One thumbnail + one background + one portrait per role.
    const assets = srv.db.prepare('SELECT kind, asset_key, url FROM theme_assets WHERE theme_id = ?').all(themeId);
    assert.equal(assets.filter((a) => a.kind === 'thumbnail').length, 1);
    assert.equal(assets.filter((a) => a.kind === 'background').length, 1);
    // Five written names plus the wildcard guest that every story carries.
    assert.equal(assets.filter((a) => a.kind === 'portrait').length, 6);

    const updatedTheme = srv.db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
    const roles = JSON.parse(updatedTheme.roles_json);
    assert.equal(roles.length, 6);
    assert.ok(roles.every((role) => role.avatar.startsWith('/generated/themes/')));
    assert.ok(updatedTheme.visual_prompt.toLowerCase().includes('midnight express'));
    assert.ok(updatedTheme.visual_seed > 0);
    assert.ok(fs.readdirSync(path.join(outputDir, 'themes', path.basename(path.dirname(assets[0].url)))).length > 0);

    // Opening the theme again must not call the provider.
    const callsAfterFirst = stub.calls;
    assert.equal(callsAfterFirst, 8);
    const cached = await api(srv.baseUrl, `/api/themes/${themeId}/visuals`, {
      method: 'POST',
      token: master.token
    });
    assert.equal(cached.status, 200);
    assert.equal(cached.data.cached, true);
    assert.equal(stub.calls, callsAfterFirst);

    // The owner cannot force a re-bill; an admin can.
    const ownerRegenerate = await api(srv.baseUrl, `/api/themes/${themeId}/visuals`, {
      method: 'POST',
      token: master.token,
      body: { regenerate: true }
    });
    assert.equal(ownerRegenerate.status, 403);

    const admin = makeUser(srv.db, '9300000102', 'admin_ai', 'admin');
    const adminRegenerate = await api(srv.baseUrl, `/api/themes/${themeId}/visuals`, {
      method: 'POST',
      token: admin.token,
      body: { regenerate: true }
    });
    assert.equal(adminRegenerate.status, 200);
    assert.equal(adminRegenerate.data.cached, false);
    assert.ok(stub.calls > callsAfterFirst);

    // The real profile photograph is never rewritten by generation.
    const masterAfter = srv.db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(master.user.id);
    assert.equal(masterAfter.avatar_url, master.user.avatar_url);
  } finally {
    restoreEnv();
    fs.rmSync(outputDir, { recursive: true, force: true });
    await stub.close();
    await srv.close();
  }
});

test('Avatar option generation returns reusable choices without touching the profile photo', async () => {
  const srv = await startTestServer();
  const stub = await startProviderStub();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-generated-'));
  const restoreEnv = withProviderEnv(stub, outputDir);
  try {
    const master = makeUser(srv.db, '9300000201', 'master_avatar', 'master');
    const theme = await createTheme(srv.baseUrl, master.token, { title: 'Monsoon Cafe', genre: 'romance' });
    const themeId = theme.data.theme.id;

    const before = srv.db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(master.user.id).avatar_url;
    const options = await api(srv.baseUrl, `/api/themes/${themeId}/avatar-options`, {
      method: 'POST',
      token: master.token,
      body: { role_name: 'Conductor', count: 3 }
    });
    assert.equal(options.status, 200, JSON.stringify(options.data));
    assert.equal(options.data.options.length, 3);
    assert.equal(options.data.profile_photo_untouched, true);
    assert.ok(options.data.options.every((option) => option.ai_generated === true));
    assert.ok(options.data.options.every((option) => option.url.startsWith('/generated/avatars/')));
    const after = srv.db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(master.user.id).avatar_url;
    assert.equal(after, before);

    const characterId = characterIdFor(srv.db, master.user.id);
    const applied = await api(srv.baseUrl, `/api/characters/${characterId}`, {
      method: 'PATCH',
      token: master.token,
      body: { avatar_url: options.data.options[0].url }
    });
    assert.equal(applied.status, 200);
    assert.equal(applied.data.character.avatar_ai_generated, 1);

    const reverted = await api(srv.baseUrl, `/api/characters/${characterId}`, {
      method: 'PATCH',
      token: master.token,
      body: { avatar_url: '/avatars/role-confidant.jpg?v=1' }
    });
    assert.equal(reverted.data.character.avatar_ai_generated, 0);
  } finally {
    restoreEnv();
    fs.rmSync(outputDir, { recursive: true, force: true });
    await stub.close();
    await srv.close();
  }
});

test('Room creation stores topic, capacity, room type and schedule', async () => {
  const srv = await startTestServer();
  try {
    const master = makeUser(srv.db, '9300000301', 'master_room', 'master');
    const theme = await createTheme(srv.baseUrl, master.token);
    const themeId = theme.data.theme.id;

    const liveRoom = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        theme_id: themeId,
        title: 'Night Train: The Last Berth',
        topic: 'Someone on board knows who stole the ledger.',
        duration_minutes: 30,
        cast_price_inr: 0,
        spectator_price_inr: 0,
        capacity: 4,
        room_type: 'live'
      }
    });
    assert.equal(liveRoom.status, 201, JSON.stringify(liveRoom.data));
    const liveSummary = await api(srv.baseUrl, `/api/rooms/${liveRoom.data.room.id}`);
    assert.equal(liveSummary.data.room.capacity, 4);
    assert.equal(liveSummary.data.room.cast_capacity, 3);
    assert.equal(liveSummary.data.room.topic, 'Someone on board knows who stole the ledger.');
    assert.equal(liveSummary.data.room.room_type, 'live');
    assert.equal(liveSummary.data.room.has_started, true);
    await api(srv.baseUrl, `/api/rooms/${liveRoom.data.room.id}/end`, { method: 'POST', token: master.token });

    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const scheduled = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        theme_id: themeId,
        title: 'Morning Departure',
        duration_minutes: 20,
        cast_price_inr: 0,
        spectator_price_inr: 0,
        room_type: 'scheduled',
        scheduled_start_at: future
      }
    });
    assert.equal(scheduled.status, 201, JSON.stringify(scheduled.data));
    const scheduledSummary = await api(srv.baseUrl, `/api/rooms/${scheduled.data.room.id}`);
    assert.equal(scheduledSummary.data.room.room_type, 'scheduled');
    assert.equal(scheduledSummary.data.room.has_started, false);
    assert.equal(new Date(scheduledSummary.data.room.scheduled_start_at).toISOString(), future);

    // One host = one room at a time, so free the slot before the next attempt.
    const endScheduled = await api(srv.baseUrl, `/api/rooms/${scheduled.data.room.id}/end`, {
      method: 'POST',
      token: master.token
    });
    assert.equal(endScheduled.status, 200);

    const past = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        theme_id: themeId,
        duration_minutes: 20,
        cast_price_inr: 0,
        room_type: 'scheduled',
        scheduled_start_at: new Date(Date.now() - 60000).toISOString()
      }
    });
    assert.equal(past.status, 400);
  } finally {
    await srv.close();
  }
});

test('Capacity and schedule are enforced when joining a cast seat', async () => {
  const srv = await startTestServer();
  try {
    const master = makeUser(srv.db, '9300000401', 'master_cap', 'master');
    const first = makeUser(srv.db, '9300000402', 'guest_one');
    const second = makeUser(srv.db, '9300000403', 'guest_two');
    const theme = await createTheme(srv.baseUrl, master.token);
    const themeId = theme.data.theme.id;

    const roomRes = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        theme_id: themeId,
        duration_minutes: 20,
        cast_price_inr: 0,
        spectator_price_inr: 0,
        capacity: 2
      }
    });
    const roomId = roomRes.data.room.id;

    const joinOne = await api(srv.baseUrl, `/api/rooms/${roomId}/join-cast`, {
      method: 'POST',
      token: first.token,
      body: { seat_number: 2, character_id: characterIdFor(srv.db, first.user.id) }
    });
    assert.equal(joinOne.status, 200, JSON.stringify(joinOne.data));

    const joinTwo = await api(srv.baseUrl, `/api/rooms/${roomId}/join-cast`, {
      method: 'POST',
      token: second.token,
      body: { seat_number: 3, character_id: characterIdFor(srv.db, second.user.id) }
    });
    assert.equal(joinTwo.status, 409);
    assert.equal(joinTwo.data.code, 'ROOM_FULL');

    await api(srv.baseUrl, `/api/rooms/${roomId}/end`, { method: 'POST', token: master.token });

    const scheduled = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        theme_id: themeId,
        duration_minutes: 20,
        cast_price_inr: 0,
        spectator_price_inr: 0,
        room_type: 'scheduled',
        scheduled_start_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
      }
    });
    const early = await api(srv.baseUrl, `/api/rooms/${scheduled.data.room.id}/join-cast`, {
      method: 'POST',
      token: second.token,
      body: { seat_number: 2, character_id: characterIdFor(srv.db, second.user.id) }
    });
    assert.equal(early.status, 409);
    assert.equal(early.data.code, 'ROOM_NOT_STARTED');
  } finally {
    await srv.close();
  }
});

test('A custom story with only a topic and description gets its cast and opening scene', async () => {
  const srv = await startTestServer();
  try {
    const master = makeUser(srv.db, '9300000122', 'master_idea', 'master');
    const res = await api(srv.baseUrl, '/api/themes', {
      method: 'POST',
      token: master.token,
      body: {
        title: 'Monsoon Hostel Terrace',
        genre: 'romance',
        description: 'Six students get locked on the hostel terrace during the first rain of the year.'
      }
    });
    assert.equal(res.status, 201);
    const theme = res.data.theme;
    assert.equal(theme.roles.length, 6);
    for (const role of theme.roles) {
      assert.ok(role.name && role.name !== 'Character 1');
      assert.ok(role.role);
      assert.ok(role.description);
    }
    assert.equal(new Set(theme.roles.map((role) => role.name)).size, 6);
    const prompt = srv.db.prepare('SELECT opening_prompt FROM themes WHERE id = ?').get(theme.id).opening_prompt;
    assert.ok(prompt && prompt.length > 0);
  } finally {
    await srv.close();
  }
});

test('A newly created theme gets its front-page cover without a second action', async () => {
  const srv = await startTestServer();
  const stub = await startProviderStub();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-generated-'));
  const restoreEnv = withProviderEnv(stub, outputDir);
  const previousAuto = process.env.THEME_AUTO_VISUALS;
  process.env.THEME_AUTO_VISUALS = 'true';
  try {
    const master = makeUser(srv.db, '9300000111', 'master_auto', 'master');
    const created = await createTheme(srv.baseUrl, master.token, { title: 'Harbour Lights', genre: 'romance' });
    assert.equal(created.status, 201);
    assert.equal(created.data.theme.visual_status, 'pending');
    const themeId = created.data.theme.id;

    // The response is sent before the artwork exists; the queue fills it in.
    let row = srv.db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
    for (let i = 0; i < 100 && row.visual_status === 'pending'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      row = srv.db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
    }
    assert.equal(row.visual_status, 'generated');
    assert.match(row.thumbnail_url, /^\/generated\/themes\//);
    assert.match(row.background_url, /^\/generated\/themes\//);

    const assets = srv.db.prepare('SELECT kind FROM theme_assets WHERE theme_id = ?').all(themeId);
    assert.equal(assets.filter((asset) => asset.kind === 'thumbnail').length, 1);
    assert.equal(assets.filter((asset) => asset.kind === 'background').length, 1);
    // An automatic run only paints the cover, never the cast portraits.
    assert.equal(assets.filter((asset) => asset.kind === 'portrait').length, 0);
    assert.equal(stub.calls, 2);
  } finally {
    if (previousAuto === undefined) delete process.env.THEME_AUTO_VISUALS;
    else process.env.THEME_AUTO_VISUALS = previousAuto;
    restoreEnv();
    fs.rmSync(outputDir, { recursive: true, force: true });
    await stub.close();
    await srv.close();
  }
});
