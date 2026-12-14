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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-interest-test-'));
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

test('Communities: interest discovery matches only saved interests and active categories', async () => {
  const srv = await startTestServer();
  try {
    const { db } = srv;
    const host = createUserWithStarterCharacter(db, { phone: '9000000201', username: 'interest_host', displayName: 'Anita' });
    const member = createUserWithStarterCharacter(db, { phone: '9000000202', username: 'interest_member', displayName: 'Ravi' });
    const other = createUserWithStarterCharacter(db, { phone: '9000000203', username: 'interest_other', displayName: 'Neha' });
    const hostToken = signToken(host);
    const memberToken = signToken(member);
    const otherToken = signToken(other);

    const interests = await api(srv.baseUrl, '/api/me/interests', {
      method: 'PUT', token: memberToken, body: { interests: ['books', 'travel'] }
    });
    assert.equal(interests.status, 200);

    const books = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: hostToken,
      body: {
        name: 'Night Readers', description: 'Books after midnight, every week.',
        category_slug: 'books', language_code: 'en', visibility: 'public'
      }
    });
    assert.equal(books.status, 201);

    const travel = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: memberToken,
      body: {
        name: 'Slow Travelers', description: 'Travel stories from long train rides.',
        category_slug: 'travel', language_code: 'hi', visibility: 'public'
      }
    });
    assert.equal(travel.status, 201);

    const music = await api(srv.baseUrl, '/api/communities', {
      method: 'POST', token: otherToken,
      body: {
        name: 'Monsoon Playlist', description: 'Music for rainy evenings together.',
        category_slug: 'music', language_code: 'hi', visibility: 'public'
      }
    });
    assert.equal(music.status, 201);

    const mine = await api(srv.baseUrl, '/api/communities?mine=1', { token: memberToken });
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.data.communities.map((c) => c.category_slug).sort(), ['books', 'travel']);

    const mineAnonymous = await api(srv.baseUrl, '/api/communities?mine=1');
    assert.equal(mineAnonymous.status, 200);
    assert.equal(mineAnonymous.data.communities.length, 3);

    const interestFilter = await api(srv.baseUrl, '/api/communities?interest=music');
    assert.equal(interestFilter.status, 200);
    assert.deepEqual(interestFilter.data.communities.map((c) => c.category_slug), ['music']);

    const noMatch = await api(srv.baseUrl, '/api/communities?interest=roleplay');
    assert.equal(noMatch.status, 200);
    assert.equal(noMatch.data.communities.length, 0);

    // A hidden category stops matching even when the interest is still saved.
    const categories = await api(srv.baseUrl, '/api/admin/categories', { token: signToken(db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get()) });
    const booksCategory = categories.data.categories.find((category) => category.slug === 'books');
    const adminToken = signToken(db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get());
    const hidden = await api(srv.baseUrl, `/api/admin/categories/${booksCategory.id}`, {
      method: 'PATCH', token: adminToken, body: { is_active: 0 }
    });
    assert.equal(hidden.status, 200);

    const afterHidden = await api(srv.baseUrl, '/api/communities?mine=1', { token: memberToken });
    assert.deepEqual(afterHidden.data.communities.map((c) => c.category_slug), ['travel']);

    const hiddenInterest = await api(srv.baseUrl, '/api/communities?interest=books');
    assert.equal(hiddenInterest.data.communities.length, 0);
  } finally {
    await srv.close();
  }
});
