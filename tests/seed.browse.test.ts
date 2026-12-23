import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANNOUNCE_DELAY_MS, filterByQuery, foldForSearch, matchesTerms, matchSummary, MAX_QUERY_CHARS, nextLimit, PAGE_SIZE, queryTerms, settledSummary, shownCount } from '../src/seed/browse.ts';

test('folding ignores case and accents', () => {
  assert.equal(foldForSearch('ÉTÉ Beyoncé'), 'ete beyonce');
  assert.equal(foldForSearch('Ｆｕｌｌ'), 'full'); // NFKD folds full-width letters
});

test('blank queries match everything', () => {
  assert.deepEqual(queryTerms('   '), []);
  assert.equal(matchesTerms('anything', []), true);
  const list = [{ title: 'a' }, { title: 'b' }];
  const out = filterByQuery(list, '');
  assert.deepEqual(out, list);
  assert.notEqual(out, list); // a copy, never the caller's array
});

test('every word must appear, in any order', () => {
  const list = [{ title: 'Night Rain (live)' }, { title: 'Rain Song' }, { title: 'Night Bus' }];
  assert.deepEqual(filterByQuery(list, 'rain').map(i => i.title), ['Night Rain (live)', 'Rain Song']);
  assert.deepEqual(filterByQuery(list, 'LIVE night').map(i => i.title), ['Night Rain (live)']);
  assert.deepEqual(filterByQuery(list, 'night   bus ').map(i => i.title), ['Night Bus']);
  assert.deepEqual(filterByQuery(list, 'drum'), []);
});

test('queries are capped at the field length', () => {
  const long = 'a'.repeat(MAX_QUERY_CHARS) + ' zzz';
  assert.deepEqual(queryTerms(long), ['a'.repeat(MAX_QUERY_CHARS)]);
});

test('paging shows one page, then one more page per press', () => {
  assert.equal(shownCount(250, undefined), PAGE_SIZE);
  assert.equal(shownCount(40, undefined), 40);
  assert.equal(shownCount(250, nextLimit(undefined)), 200);
  assert.equal(shownCount(250, nextLimit(nextLimit(undefined))), 250);
  assert.equal(shownCount(-3, undefined), 0);
  // nonsense limits fall back to one page
  assert.equal(shownCount(250, 7), PAGE_SIZE);
  assert.equal(shownCount(250, 150.5), PAGE_SIZE);
  assert.equal(nextLimit(Number.NaN), PAGE_SIZE * 2);
});

test('unicode edge cases fold consistently under en-US', () => {
  // Turkish dotless i is preserved; en-US lowercases I/İ to i (not ı)
  assert.equal(foldForSearch('Iıİi'), 'iıii');
  // Ligatures decompose
  assert.equal(foldForSearch('ﬁle'), 'file');
  // Combining marks stripped
  assert.equal(foldForSearch('e\u0301'), 'e');
  // Emoji and surrogates pass through
  assert.equal(foldForSearch('test 😀'), 'test 😀');
  // German ß lowercases as-is under en-US
  assert.equal(foldForSearch('Straße'), 'straße');
});

test('match summary copy, with bad totals read as no matches', () => {
  assert.equal(matchSummary(0), 'No matches in your collection.');
  assert.equal(matchSummary(1), '1 match in your collection.');
  assert.equal(matchSummary(12), '12 matches in your collection.');
  assert.equal(matchSummary(-3), 'No matches in your collection.');
  assert.equal(matchSummary(Number.NaN), 'No matches in your collection.');
  assert.ok(ANNOUNCE_DELAY_MS >= 300 && ANNOUNCE_DELAY_MS <= 1500);
});

test('a count line still settling is hidden, never the previous search\'s count (C22 #4)', () => {
  assert.equal(settledSummary('No matches in your collection.', '1 match in your collection.'), '');
  assert.equal(settledSummary('3 matches in your collection.', '3 matches in your collection.'), '3 matches in your collection.');
  assert.equal(settledSummary('', ''), '');
});
