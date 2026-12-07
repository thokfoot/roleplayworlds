import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_LANGUAGES, availableLanguages, filterLiveRooms, filterWorlds, inDurationBand,
  languageLabel, matchesLanguage
} from '../src/lib/discoveryFilters.js';

const room = (overrides = {}) => ({
  id: 1,
  title: 'Midnight Train',
  code: 'RM-ABC',
  description: 'Rainy coupe, lost letter',
  duration_minutes: 20,
  language_code: 'hi',
  theme: { category: 'Travel Romance', title: 'Midnight Train' },
  master: { display_name: 'Meera', username: 'master_meera' },
  ...overrides
});

const world = (overrides = {}) => ({
  id: 1,
  slug: 'midnight-train',
  title: 'Midnight Train',
  category: 'Travel Romance',
  description: 'Rainy coupe',
  ambient_label: 'Rain & Train Tracks',
  language_code: 'hi',
  roles: [{ role: 'Co-Passenger' }],
  ...overrides
});

test('a language filter never matches records without a confirmed language', () => {
  assert.equal(matchesLanguage('hi', 'hi'), true);
  assert.equal(matchesLanguage('HI', 'hi'), true);
  assert.equal(matchesLanguage(null, 'hi'), false);
  assert.equal(matchesLanguage('', 'hi'), false);
  assert.equal(matchesLanguage(null, ALL_LANGUAGES), true);
  assert.equal(matchesLanguage('hi', ALL_LANGUAGES), true);
});

test('live rooms filter on the room language, not the theme language', () => {
  const rooms = [
    room({ id: 1, language_code: 'hi' }),
    room({ id: 2, language_code: 'en', theme: { category: 'Travel Romance', language_code: 'hi' } }),
    room({ id: 3, language_code: null })
  ];
  assert.deepEqual(filterLiveRooms(rooms, { language: 'en' }).map((item) => item.id), [2]);
  assert.deepEqual(filterLiveRooms(rooms, { language: 'hi' }).map((item) => item.id), [1]);
  assert.equal(filterLiveRooms(rooms, { language: ALL_LANGUAGES }).length, 3);
});

test('live room filters combine search, category, duration and language', () => {
  const rooms = [
    room({ id: 1, language_code: 'hi', duration_minutes: 20 }),
    room({ id: 2, language_code: 'hi', duration_minutes: 40, theme: { category: 'Mystery' } }),
    room({ id: 3, language_code: 'en', duration_minutes: 40, title: 'Haunted Haveli', theme: { category: 'Mystery' } })
  ];
  assert.deepEqual(filterLiveRooms(rooms, { language: 'hi', category: 'Mystery' }).map((item) => item.id), [2]);
  assert.deepEqual(filterLiveRooms(rooms, { language: 'hi', duration: 'short' }).map((item) => item.id), [1]);
  assert.deepEqual(filterLiveRooms(rooms, { language: 'hi', duration: 'mid' }).map((item) => item.id), [2]);
  assert.deepEqual(filterLiveRooms(rooms, { query: 'haunted' }).map((item) => item.id), [3]);
  assert.deepEqual(filterLiveRooms(rooms, { query: 'meera', language: 'en' }).map((item) => item.id), [3]);
  assert.deepEqual(filterLiveRooms(rooms, { query: 'nothing-here' }), []);
});

test('world filters combine search, category and story language', () => {
  const worlds = [
    world({ id: 1, language_code: 'hi' }),
    world({ id: 2, language_code: 'en', category: 'Mystery', title: 'Haunted Haveli' }),
    world({ id: 3, language_code: null, description: 'Unknown language story' })
  ];
  assert.deepEqual(filterWorlds(worlds, { language: 'en' }).map((item) => item.id), [2]);
  assert.deepEqual(filterWorlds(worlds, { category: 'Mystery' }).map((item) => item.id), [2]);
  assert.deepEqual(filterWorlds(worlds, { query: 'unknown' }).map((item) => item.id), [3]);
  assert.deepEqual(filterWorlds(worlds, { query: 'co-passenger' }).map((item) => item.id), [1, 2, 3]);
  assert.equal(filterWorlds(worlds, { language: ALL_LANGUAGES }).length, 3);
});

test('duration bands keep their existing boundaries', () => {
  assert.equal(inDurationBand(20, 'any'), true);
  assert.equal(inDurationBand(30, 'short'), true);
  assert.equal(inDurationBand(31, 'short'), false);
  assert.equal(inDurationBand(31, 'mid'), true);
  assert.equal(inDurationBand(45, 'mid'), true);
  assert.equal(inDurationBand(46, 'long'), true);
  assert.equal(inDurationBand(46, 'mid'), false);
});

test('available languages list only languages actually present', () => {
  const records = [{ language_code: 'en' }, { language_code: null }, { language_code: 'hi' }, { language_code: 'xx' }];
  assert.deepEqual(availableLanguages(records, (item) => item.language_code), ['en', 'hi', 'xx']);
});

test('language labels fall back to the raw code', () => {
  assert.equal(languageLabel('hi'), 'हिन्दी');
  assert.equal(languageLabel('en'), 'English');
  assert.equal(languageLabel('xx'), 'XX');
});