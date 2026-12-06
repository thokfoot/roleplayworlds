import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';
import { ROLEPLAY_THEMES } from '../src/roleplayThemes.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-two-genres-'));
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

test('discovery lists only the two primary genres and the curated roleplay catalogue', async () => {
  const srv = await startTestServer();
  try {
    const master = makeMaster(srv.db, '9400000101', 'master_disc');
    srv.db.prepare("UPDATE users SET avatar_url = '/api/auth/profile-image/42.jpg' WHERE id = ?").run(master.user.id);

    // A Master-made theme and an archived/stale row must never appear.
    const custom = await api(srv.baseUrl, '/api/themes', {
      method: 'POST',
      token: master.token,
      body: {
        title: 'My Secret World',
        subgenre: 'mystery',
        description: 'A test world that must stay out of the curated catalogue.',
        opening_prompt: 'The lights go out.',
        roles: ['One', 'Two', 'Three', 'Four', 'Five']
      }
    });
    assert.equal(custom.status, 201);

    const catalogue = await api(srv.baseUrl, '/api/themes');
    assert.equal(catalogue.status, 200);
    assert.deepEqual(catalogue.data.primary_genres.map((genre) => genre.slug), ['discussion', 'roleplay']);
    assert.equal(catalogue.data.themes.length, ROLEPLAY_THEMES.length);
    assert.ok(catalogue.data.themes.length <= 20, 'the roleplay catalogue is bounded to 20 themes');
    assert.ok(catalogue.data.themes.every((theme) => theme.primary_genre === 'roleplay'));
    assert.ok(!catalogue.data.themes.some((theme) => theme.id === custom.data.theme.id));

    // Listing is the only thing that publishes a theme: an archived row stays hidden.
    srv.db.prepare('UPDATE themes SET is_listed = 1 WHERE id = ?').run(custom.data.theme.id);
    const listed = await api(srv.baseUrl, '/api/themes');
    assert.ok(listed.data.themes.some((theme) => theme.id === custom.data.theme.id));
    srv.db.prepare('UPDATE themes SET is_listed = 0 WHERE id = ?').run(custom.data.theme.id);
    const archived = await api(srv.baseUrl, '/api/themes');
    assert.ok(!archived.data.themes.some((theme) => theme.id === custom.data.theme.id));

    for (const theme of catalogue.data.themes) {
      assert.equal(theme.roles.length, 5, `${theme.slug} has five cast roles`);
      for (const role of theme.roles) {
        assert.ok(role.name, `${theme.slug} role name`);
        assert.ok(role.role, `${theme.slug} role part`);
        assert.ok(role.description, `${theme.slug} role description`);
        assert.match(role.avatar, /^\/generated\/themes\//, `${theme.slug} uses catalogue artwork`);
      }
      assert.match(theme.thumbnail_url, /^\/generated\/themes\//);
      assert.match(theme.background_url, /^\/generated\/themes\//);
      assert.ok(theme.subgenre, `${theme.slug} carries a subgenre tag`);
    }

    // Discovery never touches a profile photo.
    const avatar = srv.db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(master.user.id).avatar_url;
    assert.equal(avatar, '/api/auth/profile-image/42.jpg');
  } finally {
    await srv.close();
  }
});

test('a Discussion room needs only a topic and gets neutral guest seats', async () => {
  const srv = await startTestServer();
  try {
    const master = makeMaster(srv.db, '9400000201', 'master_topic');
    const missingTopic = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: { primary_genre: 'discussion', duration_minutes: 20 }
    });
    assert.equal(missingTopic.status, 400);

    const created = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: {
        primary_genre: 'discussion',
        topic: 'Should AI write our novels?',
        duration_minutes: 20,
        language_code: 'en'
      }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const room = created.data.room;
    assert.equal(room.primary_genre, 'discussion');
    assert.equal(room.title, 'Should AI write our novels?');
    assert.equal(room.topic, 'Should AI write our novels?');

    const seats = srv.db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number').all(room.id);
    assert.equal(seats.length, 6, 'one master seat plus five guest seats');
    const guestSeats = seats.filter((seat) => seat.occupant_type !== 'master');
    assert.equal(guestSeats.length, 5);
    assert.ok(guestSeats.every((seat) => seat.role_name.startsWith('Guest ')));
    assert.ok(guestSeats.every((seat) => seat.role_avatar === '/avatars/discussion-guest.svg'));

    const opening = srv.db.prepare('SELECT * FROM room_messages WHERE room_id = ? ORDER BY id ASC LIMIT 1').get(room.id);
    assert.ok(opening);
    assert.equal(opening.masked_content, 'Should AI write our novels?');

    const live = await api(srv.baseUrl, '/api/rooms?primary_genre=discussion');
    assert.ok(live.data.rooms.some((item) => item.id === room.id));
    const roleplayOnly = await api(srv.baseUrl, '/api/rooms?primary_genre=roleplay');
    assert.ok(!roleplayOnly.data.rooms.some((item) => item.id === room.id));
  } finally {
    await srv.close();
  }
});

test('a Roleplay room always opens inside a listed story world with its cast', async () => {
  const srv = await startTestServer();
  try {
    const master = makeMaster(srv.db, '9400000301', 'master_story');
    const noTheme = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: { primary_genre: 'roleplay', duration_minutes: 20 }
    });
    assert.equal(noTheme.status, 400);

    const catalogue = await api(srv.baseUrl, '/api/themes');
    const theme = catalogue.data.themes.find((item) => item.slug === 'midnight-train') || catalogue.data.themes[0];
    const created = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.token,
      body: { primary_genre: 'roleplay', theme_id: theme.id, duration_minutes: 20, language_code: 'hi' }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.room.primary_genre, 'roleplay');
    assert.equal(created.data.room.theme_id, theme.id);

    const seats = srv.db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number').all(created.data.room.id);
    const guestSeats = seats.filter((seat) => seat.occupant_type !== 'master');
    assert.deepEqual(
      guestSeats.map((seat) => seat.role_name),
      theme.roles.map((role) => role.name)
    );
  } finally {
    await srv.close();
  }
});
