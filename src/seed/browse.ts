/**
 * Blighted Seed browsing helpers (D-SEED-PL-1 "not yet": search and paging). Pure, so the
 * screen's filtering and paging are unit-tested. Search only narrows what the library
 * screen shows from the collection already loaded; it never reveals locked or archived
 * entries and never touches files.
 */

/** Rows shown per folder before "Show more", and how many more each press adds. */
export const PAGE_SIZE = 100;
/** Longest search text kept (the field's maxLength). */
export const MAX_QUERY_CHARS = 100;

/** Lower-cases and strips accents, so "Beyonce" finds "Beyoncé" and "ÉTÉ" finds "été". */
export function foldForSearch(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US');
}

/** The query split into folded words; blank input gives no words (everything matches). */
export function queryTerms(raw: string): string[] {
  return foldForSearch(raw.slice(0, MAX_QUERY_CHARS)).split(/\s+/u).filter(Boolean);
}

/** True when every word of the query appears somewhere in the title (any order). */
export function matchesTerms(title: string, terms: readonly string[]): boolean {
  if (!terms.length) return true;
  const t = foldForSearch(title);
  return terms.every(w => t.includes(w));
}

export function filterByQuery<T extends { title: string }>(list: readonly T[], raw: string): T[] {
  const terms = queryTerms(raw);
  return terms.length ? list.filter(i => matchesTerms(i.title, terms)) : [...list];
}

/** How many rows to show for a page limit; limits below one page or not whole numbers fall back to one page. */
export function shownCount(total: number, limit: number | undefined): number {
  const l = limit !== undefined && Number.isInteger(limit) && limit >= PAGE_SIZE ? limit : PAGE_SIZE;
  return Math.min(Math.max(0, total), l);
}

/** The next page limit after "Show more". */
export function nextLimit(limit: number | undefined): number {
  const l = limit !== undefined && Number.isInteger(limit) && limit >= PAGE_SIZE ? limit : PAGE_SIZE;
  return l + PAGE_SIZE;
}

/**
 * How long typing must pause before the match count is announced (G32: a polite live region
 * that changes on every keystroke makes TalkBack repeat the count while the owner types).
 */
export const ANNOUNCE_DELAY_MS = 600;

/** The spoken and shown match line for a search. */
export function matchSummary(total: number): string {
  const n = Number.isInteger(total) && total > 0 ? total : 0;
  return n === 0 ? 'No matches in your collection.' : `${n} match${n === 1 ? '' : 'es'} in your collection.`;
}

/**
 * The count line to show while a debounced count settles (C22 #4): the settled line only when it
 * is the current one, so a previous search's count ("No matches" while rows match, or the
 * opposite) is never on screen; otherwise nothing until typing pauses.
 */
export function settledSummary(settled: string, current: string): string {
  return settled === current ? current : '';
}
