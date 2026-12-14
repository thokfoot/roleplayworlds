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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-onboarding-test-'));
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

test('Onboarding mode: defaults to audience, persists owner/both, and rejects unknown modes', async () => {
  const srv = await startTestServer();
  try {
    const user = createUserWithStarterCharacter(srv.db, {
      phone: '9000000201',
      username: 'mode_user',
      displayName: 'Mode User'
    });
    const token = signToken(user);

    const initial = await api(srv.baseUrl, '/api/me/preferences', { token });
    assert.equal(initial.status, 200);
    assert.equal(initial.data.preferences.primary_mode, 'audience');

    const owner = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token,
      body: { primary_mode: 'owner' }
    });
    assert.equal(owner.status, 200);
    assert.equal(owner.data.preferences.primary_mode, 'owner');

    const both = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token,
      body: { primary_mode: 'both' }
    });
    assert.equal(both.status, 200);
    assert.equal(both.data.preferences.primary_mode, 'both');

    const stored = srv.db.prepare('SELECT primary_mode FROM user_preferences WHERE user_id = ?').get(user.id);
    assert.equal(stored.primary_mode, 'both');

    const invalid = await api(srv.baseUrl, '/api/me/preferences', {
      method: 'PATCH',
      token,
      body: { primary_mode: 'teen' }
    });
    assert.equal(invalid.status, 400);
  } finally {
    await srv.close();
  }
});

test('Communities are adult-only: teen spaces are refused and the default band is 18+', async () => {
  const srv = await startTestServer();
  try {
    const host = createUserWithStarterCharacter(srv.db, {
      phone: '9000000202',
      username: 'age_host',
      displayName: 'Age Host'
    });
    const token = signToken(host);
    const base = {
      name: 'Evening Book Circle',
      description: 'A calm group for readers who meet after dinner.',
      category_slug: 'books',
      language_code: 'en',
      visibility: 'public',
      max_participants: 20
    };

    const teenSpace = await api(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token,
      body: { ...base, age_group: 'teens_13_17' }
    });
    assert.equal(teenSpace.status, 400);

    const created = await api(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token,
      body: base
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.community.age_group, 'all_adults');
    assert.equal(created.data.community.age_label, '18+');
    assert.equal(created.data.community.min_age, 18);
  } finally {
    await srv.close();
  }
});
