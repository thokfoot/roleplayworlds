import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CATEGORIES, ALL_LANGUAGES, ALL_VISIBILITIES, INTERESTS,
  categoryLabel, filterCommunities, interestLabel, membershipLabel
} from '../src/lib/social.js';

const sample = [
  {
    id: 1,
    name: 'Late Night Readers',
    description: 'Books after midnight',
    category_slug: 'books',
    language_code: 'en',
    visibility: 'public',
    live_session_count: 1,
    membership_status: null,
    membership_role: null,
    host: { display_name: 'Anita' }
  },
  {
    id: 2,
    name: 'Monsoon Playlist',
    description: 'Music for rainy evenings',
    category_slug: 'music',
    language_code: 'hi',
    visibility: 'private',
    live_session_count: 0,
    membership_status: 'pending',
    membership_role: null,
    host: { display_name: 'Ravi' }
  },
  {
    id: 3,
    name: 'Quiet Writers',
    description: 'Story prompts together',
    category_slug: 'books',
    language_code: '',
    visibility: 'public',
    live_session_count: 0,
    membership_status: 'active',
    membership_role: 'host',
    host: { display_name: 'Neha' }
  }
];

test('filterCommunities: category, language, visibility and live filters are strict', () => {
  assert.equal(filterCommunities(sample).length, 3);

  assert.deepEqual(
    filterCommunities(sample, { category: 'books' }).map((c) => c.id),
    [1, 3]
  );

  assert.deepEqual(
    filterCommunities(sample, { language: 'hi' }).map((c) => c.id),
    [2]
  );

  // A missing language never matches a specific language filter.
  assert.deepEqual(
    filterCommunities(sample, { language: 'en' }).map((c) => c.id),
    [1]
  );

  assert.deepEqual(
    filterCommunities(sample, { visibility: 'private' }).map((c) => c.id),
    [2]
  );

  assert.deepEqual(
    filterCommunities(sample, { liveOnly: true }).map((c) => c.id),
    [1]
  );

  assert.deepEqual(
    filterCommunities(sample, { category: 'books', liveOnly: true }).map((c) => c.id),
    [1]
  );

  assert.equal(filterCommunities(sample, { category: 'sports' }).length, 0);
});

test('filterCommunities: search matches names, descriptions, hosts and category labels', () => {
  assert.deepEqual(filterCommunities(sample, { query: 'midnight' }).map((c) => c.id), [1]);
  assert.deepEqual(filterCommunities(sample, { query: 'anita' }).map((c) => c.id), [1]);
  assert.deepEqual(filterCommunities(sample, { query: 'books' }).map((c) => c.id), [1, 3]);
  assert.equal(filterCommunities(sample, { query: 'nothing-here' }).length, 0);
  assert.equal(filterCommunities(sample, { query: '   ' }).length, 3);
});

test('social helpers: labels and membership states never show private data', () => {
  assert.equal(categoryLabel('books'), 'Books & Literature');
  assert.equal(categoryLabel('unknown'), 'unknown');
  assert.equal(interestLabel('travel'), 'Travel');
  assert.equal(INTERESTS.length, 24);

  assert.equal(membershipLabel({ membership_status: 'active', membership_role: 'host' }), 'Host');
  assert.equal(membershipLabel({ membership_status: 'active', membership_role: 'moderator' }), 'Moderator');
  assert.equal(membershipLabel({ membership_status: 'active', membership_role: 'member' }), 'Member');
  assert.equal(membershipLabel({ membership_status: 'pending' }), 'Request pending');
  assert.equal(membershipLabel({ membership_status: 'invited' }), 'Invited');
  assert.equal(membershipLabel({ membership_status: null }), '');

  assert.equal(ALL_CATEGORIES, 'all');
  assert.equal(ALL_LANGUAGES, 'all');
  assert.equal(ALL_VISIBILITIES, 'all');
});
