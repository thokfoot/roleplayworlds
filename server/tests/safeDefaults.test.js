import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from '../src/db.js';
import { clearAiTimersForRoom, scheduleAiNpcReply } from '../src/aiNpcResponder.js';
import { requestGoogleTranslations } from '../src/googleTranslation.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');

test('translation refuses to run without a configured provider key', async () => {
  let providerCalls = 0;
  await assert.rejects(
    requestGoogleTranslations(['hello'], 'hi', '', () => {
      providerCalls += 1;
      return Promise.resolve(new Response('{}', { status: 200 }));
    }),
    /API key is required/
  );
  assert.equal(providerCalls, 0, 'no external translator may be called without a configured key');
});

test('the server source has no undocumented keyless translation fallback', () => {
  const source = fs.readFileSync(path.join(serverDir, 'src', 'googleTranslation.js'), 'utf8');
  assert.doesNotMatch(source, /clients5\.google\.com|translate_a\/t/);
});

test('scripted AI NPC replies never call an external provider', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-safe-ai-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const originalFetch = globalThis.fetch;
  let externalCalls = 0;
  globalThis.fetch = (...args) => {
    externalCalls += 1;
    return originalFetch(...args);
  };

  try {
    db.prepare("UPDATE rooms SET status = 'live', ends_at = ? WHERE id = 2")
      .run(new Date(Date.now() + 60_000).toISOString());
    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'ai_npc', user_id = NULL, character_id = NULL,
          character_name_snapshot = 'Sumit'
      WHERE room_id = 2 AND seat_number = 3
    `).run();

    const count = () => db.prepare(
      "SELECT COUNT(*) AS count FROM room_messages WHERE room_id = 2 AND sender_type = 'ai_npc'"
    ).get().count;
    const before = count();

    scheduleAiNpcReply({
      db,
      roomId: 2,
      preferredSeatNumber: 3,
      broadcastToRoom: () => {},
      cfg: { aiTypingMinMs: 60, aiTypingMaxMs: 60 }
    });
    await new Promise((resolve) => setTimeout(resolve, 260));

    assert.equal(externalCalls, 0, 'the release AI must not transmit room transcripts externally');
    assert.equal(count(), before + 1, 'the scripted fallback must still answer');
  } finally {
    clearAiTimersForRoom(2);
    globalThis.fetch = originalFetch;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('chat-aware AI and external transcript providers are excluded from this release', () => {
  assert.equal(
    fs.existsSync(path.join(serverDir, 'src', 'aiChat.js')),
    false,
    'the external AI chat module must not be shipped in this release'
  );
  const responder = fs.readFileSync(path.join(serverDir, 'src', 'aiNpcResponder.js'), 'utf8');
  assert.doesNotMatch(responder, /aiChat|generateNpcDialogue|AI_CHAT_PROVIDER/);
});
