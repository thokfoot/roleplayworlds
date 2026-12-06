import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';
import { PRIMARY_GENRES } from '../src/taxonomy.js';
import { buildVisualPrompt, resolveThemeVisuals } from '../src/themeVisuals.js';
import { ROLEPLAY_THEMES } from '../src/roleplayThemes.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-room-first-'));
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

function makeMaster(db, phone, username) {
  const user = createUserWithStarterCharacter(db, { phone, username, displayName: username });
  db.prepare("UPDATE users SET role = 'master' WHERE id = ?").run(user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  return { user: fresh, token: signToken(fresh) };
}

async function createTheme(baseUrl, token, overrides = {}) {
  return api(baseUrl, '/api/themes', {
    method: 'POST',
    token,
    body: {
      title: 'Haunted Mansion',
      category: 'Horror',
      genre: 'horror',
      description: 'A fog-covered mansion where every locked door remembers a name.',
      opening_prompt: 'The clock strikes midnight and the front door swings open.',
      roles: ['Heir', 'Medium', 'Caretaker', 'Journalist', 'Ghost'],
      ...overrides
    }
  });
}

test('Catalogue exposes exactly two primary genres and a bounded roleplay catalogue', async () => {
  const srv = await startTestServer();
  try {
    const first = makeMaster(srv.db, '9200000101', 'master_mira');
    const second = makeMaster(srv.db, '9200000102', 'master_ravi');

    const horror = await createTheme(srv.baseUrl, first.token);
    assert.equal(horror.status, 201);
    assert.equal(horror.data.theme.genre, 'horror');
    assert.equal(horror.data.theme.visual_status, 'fallback');
    assert.match(horror.data.theme.thumbnail_url, /^\/worlds\//);

    const scifi = await createTheme(srv.baseUrl, second.token, {
      title: 'Orbital Station Nine',
      category: 'Science Fiction',
      genre: 'sci-fi',
      description: 'A failing station above a silent planet.'
    });
    assert.equal(scifi.status, 201);

    const invalid = await createTheme(srv.baseUrl, second.token, { genre: 'not-a-genre' });
    assert.equal(invalid.status, 400);

    const catalogue = await api(srv.baseUrl, '/api/themes');
    assert.equal(catalogue.status, 200);
    assert.deepEqual(
      catalogue.data.primary_genres.map((genre) => genre.slug),
      PRIMARY_GENRES.map((genre) => genre.slug)
    );
    assert.equal(catalogue.data.primary_genres.length, 2);
    assert.ok(catalogue.data.themes.length > 0);
    assert.equal(catalogue.data.themes.length, ROLEPLAY_THEMES.length);
    assert.ok(catalogue.data.themes.length <= 20);
    assert.ok(catalogue.data.themes.every((theme) => theme.primary_genre === 'roleplay'));
    assert.ok(catalogue.data.subgenres.some((subgenre) => subgenre.slug === 'horror'));
    assert.ok(
      !catalogue.data.themes.some((theme) => theme.id === horror.data.theme.id),
      'a Master-made theme stays out of the curated catalogue'
    );
    assert.ok(catalogue.data.themes.every((theme) => theme.thumbnail_url && theme.background_url));
  } finally {
    await srv.close();
  }
});

test('A closed room leaves the live list while its theme stays reusable', async () => {
  const srv = await startTestServer();
  try {
    const first = makeMaster(srv.db, '9200000201', 'master_anaya');
    const second = makeMaster(srv.db, '9200000202', 'master_jo');
    const theme = await createTheme(srv.baseUrl, first.token, { genre: 'mystery' });
    const themeId = theme.data.theme.id;

    const roomA = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST', token: first.token,
      body: { theme_id: themeId, duration_minutes: 20, title: 'Mansion: First Session' }
    });
    const roomB = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST', token: second.token,
      body: { theme_id: themeId, duration_minutes: 30, title: 'Mansion: Late Session' }
    });
    assert.equal(roomA.status, 201);
    assert.equal(roomB.status, 201);
    assert.notEqual(roomA.data.room.id, roomB.data.room.id);

    const live = await api(srv.baseUrl, '/api/rooms');
    const ourRooms = live.data.rooms.filter((room) => room.theme_id === themeId);
    assert.equal(ourRooms.length, 2);
    assert.ok(ourRooms.every((room) => room.theme.genre === 'mystery'));

    const ended = await api(srv.baseUrl, `/api/rooms/${roomA.data.room.id}/end`, {
      method: 'POST', token: first.token
    });
    assert.equal(ended.status, 200);

    const afterClose = await api(srv.baseUrl, '/api/rooms');
    const afterIds = afterClose.data.rooms.filter((room) => room.theme_id === themeId).map((room) => room.id);
    assert.deepEqual(afterIds, [roomB.data.room.id]);

    // The theme itself is kept (never deleted) even though a Master-made theme
    // is not part of the curated public catalogue.
    const stillThere = srv.db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
    assert.ok(stillThere);
    assert.equal(stillThere.subgenre, 'mystery');
    assert.equal(stillThere.is_listed, 0);
    const themes = await api(srv.baseUrl, '/api/themes');
    assert.ok(!themes.data.themes.some((item) => item.id === themeId));
  } finally {
    await srv.close();
  }
});

test('Theme visuals fall back honestly and an unconfigured keyed provider reports 503', async () => {
  const srv = await startTestServer();
  const previousProvider = process.env.IMAGE_PROVIDER;
  const previousKey = process.env.IMAGE_API_KEY;
  try {
    // AI Horde is the anonymous default; a keyed provider without a key must
    // refuse rather than invent an image.
    process.env.IMAGE_PROVIDER = 'openai';
    delete process.env.IMAGE_API_KEY;
    const master = makeMaster(srv.db, '9200000301', 'master_iris');
    const theme = await createTheme(srv.baseUrl, master.token, { title: 'Enchanted Forest' });
    const id = theme.data.theme.id;

    const pending = await api(srv.baseUrl, `/api/themes/${id}/visuals`, {
      method: 'POST', token: master.token
    });
    assert.equal(pending.status, 503);
    assert.equal(pending.data.code, 'VISUAL_PROVIDER_NOT_CONFIGURED');
    assert.match(pending.data.visuals.thumbnail_url, /worlds\//);

    const stranger = makeMaster(srv.db, '9200000302', 'master_other');
    const forbidden = await api(srv.baseUrl, `/api/themes/${id}/visuals`, {
      method: 'POST', token: stranger.token
    });
    assert.equal(forbidden.status, 403);

    const resolved = resolveThemeVisuals({ slug: 'midnight-train' });
    assert.match(resolved.thumbnail_url, /midnight-train\.jpg/);
    assert.equal(resolved.visual_status, 'fallback');

    const prompt = buildVisualPrompt({ title: 'Haunted Mansion', genre: 'horror', description: 'fog and moonlight' });
    assert.match(prompt, /Haunted Mansion/);
    assert.match(prompt, /horror/);
    assert.match(prompt, /no text/);
  } finally {
    if (previousProvider === undefined) delete process.env.IMAGE_PROVIDER;
    else process.env.IMAGE_PROVIDER = previousProvider;
    if (previousKey === undefined) delete process.env.IMAGE_API_KEY;
    else process.env.IMAGE_API_KEY = previousKey;
    await srv.close();
  }
});

test('Theme rows carry genre and visual columns after migration', async () => {
  const srv = await startTestServer();
  try {
    const columns = srv.db.prepare("PRAGMA table_info('themes')").all().map((column) => column.name);
    for (const name of ['genre', 'thumbnail_url', 'background_url', 'visual_status', 'visual_provider', 'visual_generated_at']) {
      assert.ok(columns.includes(name), `missing ${name}`);
    }
    const versions = srv.db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all().map((row) => row.version);
    assert.ok(versions.includes(10));
    const seeded = srv.db.prepare('SELECT genre FROM themes LIMIT 1').get();
    assert.ok(seeded.genre);
  } finally {
    await srv.close();
  }
});