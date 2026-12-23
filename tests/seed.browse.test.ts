import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANNOUNCE_DELAY_MS, filterByQuery, folderCountLine, foldForSearch, matchesTerms, matchSummary, MAX_QUERY_CHARS, nextLimit, PAGE_SIZE, queryTerms, settledSummary, showingLine, showMoreLabel, shownCount } from '../src/seed/browse.ts';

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
  assert.equal(matchSummary(0), 'No titles match your search.');
  assert.equal(matchSummary(1), '1 match in your collection.');
  assert.equal(matchSummary(12), '12 matches in your collection.');
  assert.equal(matchSummary(-3), 'No titles match your search.');
  assert.equal(matchSummary(Number.NaN), 'No titles match your search.');
  assert.ok(ANNOUNCE_DELAY_MS >= 300 && ANNOUNCE_DELAY_MS <= 1500);
});

test('a count line still settling is hidden, never the previous search\'s count (C22 #4)', () => {
  assert.equal(settledSummary('No titles match your search.', '1 match in your collection.'), '');
  assert.equal(settledSummary('3 matches in your collection.', '3 matches in your collection.'), '3 matches in your collection.');
  assert.equal(settledSummary('', ''), '');
});

test('folder count, paging and Show more copy (C22 #2)', () => {
  assert.equal(folderCountLine(1, 2, true), '1 of 2 entries match');
  assert.equal(folderCountLine(0, 2, true), '0 of 2 entries match');
  assert.equal(folderCountLine(1, 1, true), '1 of 1 entry matches');
  assert.equal(folderCountLine(5, 2, true), '2 of 2 entries match');
  assert.equal(folderCountLine(0, 2, false), '2 in your collection');
  assert.equal(folderCountLine(0, Number.NaN, false), '0 in your collection');
  assert.equal(showingLine(100, 105, true), 'Showing 100 of 105 matching entries.');
  assert.equal(showingLine(100, 105, false), 'Showing 100 of 105 entries.');
  assert.equal(showingLine(200, 105, false), 'Showing 105 of 105 entries.');
  assert.equal(showMoreLabel(5), 'Show 5 more');
  assert.equal(showMoreLabel(PAGE_SIZE - 1), `Show ${PAGE_SIZE - 1} more`);
  assert.equal(showMoreLabel(PAGE_SIZE), `Show up to ${PAGE_SIZE} more`);
  assert.equal(showMoreLabel(250), `Show up to ${PAGE_SIZE} more`);
});
