import test from 'node:test';
import assert from 'node:assert/strict';
import { FALLBACK_LAYERS, layersForLabel } from '../src/lib/ambientRecipes.js';

test('the marked film-set label gets studio buzz and rain', () => {
  const layers = layersForLabel('Studio Buzz & Rain on Canvas');
  assert.deepEqual(layers, ['rain', 'buzz']);
});

test('every curated story label maps to at least one sound layer', () => {
  const labels = [
    'Rain & Train Tracks',
    'Night Rain & Lo-fi Radio',
    'City Skyline & Quiet AC',
    'Distant Dhol & Fairy Lights',
    'Coffee Machine & Heavy Rain',
    'Wind & Creaking Doors',
    'Boarding Announcements & Rain',
    'Acoustic Guitar & Night Lawn',
    'Forest Crickets & Rain',
    'Studio Buzz & Rain on Canvas',
    'Page Turns & Rain',
    'Ocean Waves & Deck Music',
    'Hall Draughts & Distant Bells',
    'Hull Groans & Alarm Pulses',
    'Shehnai & Oil Lamps',
    'Crickets & Leaf Rustle',
    'River Current & Birds',
    'Rain on Asphalt & Work Lamp',
    'Tube Light Hum & Mess Clatter',
    'Floodlights & Crowd Murmur'
  ];
  for (const label of labels) {
    assert.ok(layersForLabel(label).length > 0, `${label} should map to layers`);
  }
  assert.deepEqual(layersForLabel('Rain & Train Tracks'), ['rain', 'train']);
  assert.deepEqual(layersForLabel('Shehnai & Oil Lamps'), ['reed', 'fire']);
  assert.deepEqual(layersForLabel('Ocean Waves & Deck Music'), ['waves', 'guitar']);
});

test('a new or empty label falls back to a soft ambient bed', () => {
  assert.deepEqual(layersForLabel('Atmospheric Mood'), FALLBACK_LAYERS);
  assert.deepEqual(layersForLabel(''), FALLBACK_LAYERS);
  assert.deepEqual(layersForLabel(null), FALLBACK_LAYERS);
});

test('a word picks its layer only once', () => {
  const layers = layersForLabel('Rain and more rain');
  assert.equal(layers.filter((layer) => layer === 'rain').length, 1);
});
