import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomCreatePayload } from '../src/lib/roomCreatePayload.js';

const baseForm = {
  masterCharacterName: 'QA Host',
  title: '',
  duration: '30',
  castPrice: '0',
  spectatorPrice: '0',
  spectatorAccess: 'open',
  roomType: 'open',
  capacity: '6',
  scheduledStartAt: undefined,
  languageCode: 'en'
};

test('a Discussion room sends the entered topic and no theme', () => {
  const form = {
    ...baseForm,
    primaryGenre: 'discussion',
    topic: '  Should AI narrate our stories?  ',
    themeId: '17'
  };
  const payload = JSON.parse(JSON.stringify(buildRoomCreatePayload(form)));

  assert.equal(payload.topic, 'Should AI narrate our stories?');
  assert.equal(payload.primary_genre, 'discussion');
  assert.equal(payload.theme_id, undefined);
});

test('a Discussion room with only whitespace in the topic sends none', () => {
  const payload = buildRoomCreatePayload({
    ...baseForm,
    primaryGenre: 'discussion',
    topic: '   ',
    themeId: '17'
  });
  assert.equal(payload.topic, undefined);
});

test('Roleplay creation keeps its theme and sends no topic', () => {
  const payload = JSON.parse(JSON.stringify(buildRoomCreatePayload({
    ...baseForm,
    primaryGenre: 'roleplay',
    topic: 'Leftover text must not change the story',
    themeId: '7'
  })));

  assert.equal(payload.primary_genre, 'roleplay');
  assert.equal(payload.theme_id, 7);
  assert.equal(payload.topic, undefined);
  assert.equal(payload.duration_minutes, 30);
  assert.equal(payload.capacity, 6);
});
