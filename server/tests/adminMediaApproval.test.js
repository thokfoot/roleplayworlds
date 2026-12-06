import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-admin-media-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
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

function insertMedia(db, tempFilename) {
  return Number(db.prepare(`
    INSERT INTO media_items
      (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, moderation_status)
    VALUES (1, 2, 'image', 'review.png', 'image/png', 12, ?, 'pending_review')
  `).run(tempFilename).lastInsertRowid);
}

function mediaRow(db, id) {
  return db.prepare('SELECT * FROM media_items WHERE id = ?').get(id);
}

function auditCount(db, reason) {
  return db.prepare("SELECT COUNT(*) AS count FROM moderation_audit_logs WHERE event_type = 'media_review' AND reason = ?")
    .get(reason).count;
}

test('media approval is transactional and never promotes a missing file', async () => {
  const previousTemp = config.tempUploadDir;
  const previousApproved = config.approvedMediaDir;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-media-dirs-'));
  config.tempUploadDir = path.join(tmpDir, 'temp');
  config.approvedMediaDir = path.join(tmpDir, 'approved');
  fs.mkdirSync(config.tempUploadDir, { recursive: true });
  fs.mkdirSync(config.approvedMediaDir, { recursive: true });

  const srv = await startTestServer();
  try {
    const login = await api(srv.baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { username: 'admin_arya' }
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const adminToken = login.data.token;

    const missingId = insertMedia(srv.db, 'absent.png');
    const missing = await api(srv.baseUrl, `/api/admin/media/${missingId}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true, notes: 'missing-file' }
    });
    assert.equal(missing.status, 500);
    assert.equal(mediaRow(srv.db, missingId).moderation_status, 'pending_review');
    assert.equal(mediaRow(srv.db, missingId).approved_filename, '');
    assert.equal(fs.readdirSync(config.approvedMediaDir).length, 0);

    fs.writeFileSync(path.join(config.tempUploadDir, 'success.png'), Buffer.alloc(16, 1));
    const successId = insertMedia(srv.db, 'success.png');
    const success = await api(srv.baseUrl, `/api/admin/media/${successId}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true, notes: 'success' }
    });
    assert.equal(success.status, 200, JSON.stringify(success.data));
    const approved = mediaRow(srv.db, successId);
    assert.equal(approved.moderation_status, 'approved');
    assert.ok(approved.approved_filename);
    assert.equal(fs.existsSync(path.join(config.approvedMediaDir, approved.approved_filename)), true);
    assert.equal(auditCount(srv.db, 'success'), 1);

    fs.writeFileSync(path.join(config.tempUploadDir, 'rollback.png'), Buffer.alloc(16, 2));
    const rollbackId = insertMedia(srv.db, 'rollback.png');
    srv.db.exec(`
      CREATE TRIGGER fail_media_audit
      BEFORE INSERT ON moderation_audit_logs
      WHEN NEW.event_type = 'media_review' AND NEW.reason = 'force-rollback'
      BEGIN
        SELECT RAISE(ABORT, 'forced audit failure');
      END;
    `);

    const rollback = await api(srv.baseUrl, `/api/admin/media/${rollbackId}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true, notes: 'force-rollback' }
    });
    assert.equal(rollback.status, 500);
    const rolledBack = mediaRow(srv.db, rollbackId);
    assert.equal(rolledBack.moderation_status, 'pending_review');
    assert.equal(rolledBack.approved_filename, '');
    assert.equal(auditCount(srv.db, 'force-rollback'), 0);
    assert.deepEqual(fs.readdirSync(config.approvedMediaDir), [approved.approved_filename]);

    srv.db.exec('DROP TRIGGER fail_media_audit');
    fs.writeFileSync(path.join(config.tempUploadDir, 'reject.png'), Buffer.alloc(16, 3));
    const rejectId = insertMedia(srv.db, 'reject.png');
    const reject = await api(srv.baseUrl, `/api/admin/media/${rejectId}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: false, notes: 'reject-once' }
    });
    assert.equal(reject.status, 200, JSON.stringify(reject.data));
    assert.equal(mediaRow(srv.db, rejectId).moderation_status, 'rejected');
    assert.equal(auditCount(srv.db, 'reject-once'), 1);
  } finally {
    try { srv.db.exec('DROP TRIGGER IF EXISTS fail_media_audit'); } catch { /* ignore */ }
    await srv.close();
    config.tempUploadDir = previousTemp;
    config.approvedMediaDir = previousApproved;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
