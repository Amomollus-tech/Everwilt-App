/**
 * Blighted Seed collection (C16 owner decisions a–g, 2026-12-21).
 *
 * The catalogue (seed_items) holds every discovered file. The playable collection is
 * the entries the owner has unlocked and not archived. Everything else is locked and is
 * never exposed by the library, playlists, queue or transport; the one deliberate
 * exception is the outstanding discovery offer, which shows up to three eligible
 * entries by name so he can choose one.
 *
 * - Setup (a): he picks the starting collection once; everything else, and every file
 *   found later, starts locked.
 * - Discovery (c): he starts it; up to three distinct eligible entries are offered and
 *   he picks one. The offer persists until a pick (no free reroll: redraws are paid,
 *   with the price still undecided, so there is no redraw at all yet (b)).
 * - Unlocks are permanent (e); archive hides an entry and restore brings it back with no
 *   new unlock. Archived entries never re-enter discovery.
 * - Everything here is in backups (d), including history and the outstanding offer.
 *
 * The draw is a replaceable policy (uniform for now: weights, rarity and tiers are not
 * decided). Nothing here reads or changes media files, or depends on playback.
 */
import { assertWithinBudget } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';
import { isIsoUtc, SeedDataError, SeedValidationError } from './store.ts';

export const HAND_SIZE = 3;
export const MAX_EVENTS = 50_000;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The single visibility boundary: SQL true when entry `col` is in the playable collection. */
export const IN_COLLECTION = (col: string) => `EXISTS (SELECT 1 FROM seed_unlocks u WHERE u.item_id = ${col} AND u.archived_at IS NULL)`;

export type UnlockRow = { item_id: string; unlocked_at: string; method: 'setup' | 'discovery'; archived_at: string | null };
export type OfferRow = { position: number; offer_id: string; item_id: string; created_at: string };
export type EventKind = 'setup' | 'offer' | 'unlock' | 'archive' | 'restore';
export type EventRow = { seq: number; at: string; kind: EventKind; item_id: string | null; offer_id: string | null };
export type CollectionExport = { setupCompletedAt: string | null; unlocks: UnlockRow[]; offer: OfferRow[]; events: EventRow[] };

export type CollectionState = { setupDone: boolean; unlocked: number; archived: number; locked: number; eligible: number; offer: { offerId: string; items: { id: string; title: string }[] } | null };

/** Draw policy: picks up to `n` distinct candidates. Replaceable once weights are decided. */
export type DrawPolicy = (candidates: readonly string[], n: number, random: () => number) => string[];
export const uniformDraw: DrawPolicy = (candidates, n, random) => {
  const pool = [...candidates];
  const out: string[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]!);
  return out;
};

async function event(tx: SqlDatabase, at: string, kind: EventKind, itemId: string | null, offerId: string | null): Promise<void> {
  const r = await tx.getFirst<{ top: number | null; n: number }>('SELECT max(seq) AS top, count(*) AS n FROM seed_collection_events');
  if ((r?.n ?? 0) >= MAX_EVENTS) throw new SeedDataError('Collection history is full.');
  await tx.run('INSERT INTO seed_collection_events (seq, at, kind, item_id, offer_id) VALUES (?, ?, ?, ?, ?)', (r?.top ?? 0) + 1, at, kind, itemId, offerId);
}

/** Locked, never archived (archived entries are unlocked), available on this phone, and not already offered. */
async function eligibleIds(db: SqlDatabase): Promise<string[]> {
  return (await db.getAll<{ id: string }>(
    `SELECT i.id FROM seed_items i JOIN seed_item_bindings ib ON ib.item_id = i.id AND ib.available = 1
     WHERE NOT EXISTS (SELECT 1 FROM seed_unlocks u WHERE u.item_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM seed_offer o WHERE o.item_id = i.id)
     ORDER BY i.id`)).map(r => r.id);
}

export async function collectionState(db: SqlDatabase): Promise<CollectionState> {
  const setup = await db.getFirst<{ at: string }>('SELECT setup_completed_at AS at FROM seed_collection WHERE id = 1');
  const c = await db.getFirst<{ unlocked: number; archived: number; total: number }>(
    `SELECT (SELECT count(*) FROM seed_unlocks u JOIN seed_items i ON i.id = u.item_id WHERE u.archived_at IS NULL) AS unlocked,
            (SELECT count(*) FROM seed_unlocks u JOIN seed_items i ON i.id = u.item_id WHERE u.archived_at IS NOT NULL) AS archived,
            (SELECT count(*) FROM seed_items) AS total`);
  const offerRows = await db.getAll<{ offer_id: string; item_id: string; title: string }>(
    `SELECT o.offer_id, o.item_id, coalesce(i.title, i.filename) AS title FROM seed_offer o JOIN seed_items i ON i.id = o.item_id ORDER BY o.position`);
  const unlocked = c?.unlocked ?? 0, archived = c?.archived ?? 0;
  return {
    setupDone: !!setup,
    unlocked, archived,
    locked: (c?.total ?? 0) - unlocked - archived,
    eligible: setup ? (await eligibleIds(db)).length : 0,
    offer: offerRows.length ? { offerId: offerRows[0]!.offer_id, items: offerRows.map(r => ({ id: r.item_id, title: r.title })) } : null,
  };
}

/** (a) One explicit setup: the chosen entries become the starting collection; the rest stay locked. */
export async function completeSetup(db: SqlDatabase, itemIds: readonly string[], nowIso: string): Promise<void> {
  if (!isIsoUtc(nowIso)) throw new SeedValidationError('The collection could not be set up.');
  const ids = [...new Set(itemIds)];
  await db.transaction(async tx => {
    if (await tx.getFirst('SELECT 1 AS x FROM seed_collection WHERE id = 1')) throw new SeedValidationError('Your starting collection is already set up.');
    for (const id of ids) {
      if (!(await tx.getFirst('SELECT 1 AS x FROM seed_items WHERE id = ?', id))) throw new SeedValidationError('One of those entries is no longer in the library. Nothing was changed.');
      await tx.run("INSERT INTO seed_unlocks (item_id, unlocked_at, method, archived_at) VALUES (?, ?, 'setup', NULL)", id, nowIso);
      await event(tx, nowIso, 'setup', id, null);
    }
    await tx.run('INSERT INTO seed_collection (id, setup_completed_at) VALUES (1, ?)', nowIso);
    await assertWithinBudget(tx);
  });
}

/** (c) Owner-initiated: offers up to three distinct eligible entries. Refused while an offer is outstanding. */
export async function drawOffer(db: SqlDatabase, offerId: string, nowIso: string, random: () => number = Math.random, policy: DrawPolicy = uniformDraw): Promise<string[]> {
  if (!ID.test(offerId) || !isIsoUtc(nowIso)) throw new SeedValidationError('Discovery could not start.');
  let picked: string[] = [];
  await db.transaction(async tx => {
    if (!(await tx.getFirst('SELECT 1 AS x FROM seed_collection WHERE id = 1'))) throw new SeedValidationError('Choose your starting collection first.');
    if (await tx.getFirst('SELECT 1 AS x FROM seed_offer')) throw new SeedValidationError('You already have a discovery waiting. Choose one of its entries.');
    const candidates = await eligibleIds(tx);
    if (!candidates.length) throw new SeedValidationError('Nothing is left to discover right now.');
    picked = policy(candidates, HAND_SIZE, random);
    const valid = new Set(candidates);
    if (!picked.length || picked.length > HAND_SIZE || new Set(picked).size !== picked.length || !picked.every(p => valid.has(p))) throw new Error('draw policy returned an invalid hand');
    for (let i = 0; i < picked.length; i++) {
      await tx.run('INSERT INTO seed_offer (position, offer_id, item_id, created_at) VALUES (?, ?, ?, ?)', i, offerId, picked[i], nowIso);
      await event(tx, nowIso, 'offer', picked[i]!, offerId);
    }
    await assertWithinBudget(tx);
  });
  return picked;
}

/**
 * Unlocks one entry from the current offer, atomically, and closes the offer. Returns false
 * (and changes nothing) when it was already unlocked from this offer, so a double tap is safe.
 */
export async function chooseFromOffer(db: SqlDatabase, offerId: string, itemId: string, nowIso: string): Promise<boolean> {
  if (!isIsoUtc(nowIso)) throw new SeedValidationError('That choice could not be saved.');
  let done = false;
  await db.transaction(async tx => {
    const inOffer = await tx.getFirst('SELECT 1 AS x FROM seed_offer WHERE offer_id = ? AND item_id = ?', offerId, itemId);
    if (!inOffer) {
      const already = await tx.getFirst("SELECT 1 AS x FROM seed_collection_events WHERE kind = 'unlock' AND offer_id = ? AND item_id = ?", offerId, itemId);
      if (already) return; // idempotent repeat
      throw new SeedValidationError('That discovery has changed. Open Discovery again.');
    }
    if (await tx.getFirst('SELECT 1 AS x FROM seed_unlocks WHERE item_id = ?', itemId)) throw new SeedValidationError('That entry is already in your collection.');
    await tx.run("INSERT INTO seed_unlocks (item_id, unlocked_at, method, archived_at) VALUES (?, ?, 'discovery', NULL)", itemId, nowIso);
    await event(tx, nowIso, 'unlock', itemId, offerId);
    await tx.run('DELETE FROM seed_offer');
    await assertWithinBudget(tx);
    done = true;
  });
  return done;
}

/** (e) Hide an unlocked entry from the playable collection. */
export async function archiveEntry(db: SqlDatabase, itemId: string, nowIso: string): Promise<void> {
  await setArchived(db, itemId, nowIso, true);
}

/** (e) Bring an archived entry back; no new unlock, no cost. */
export async function restoreEntry(db: SqlDatabase, itemId: string, nowIso: string): Promise<void> {
  await setArchived(db, itemId, nowIso, false);
}

async function setArchived(db: SqlDatabase, itemId: string, nowIso: string, archive: boolean): Promise<void> {
  if (!isIsoUtc(nowIso)) throw new SeedValidationError('That could not be saved.');
  await db.transaction(async tx => {
    const u = await tx.getFirst<{ archived_at: string | null }>('SELECT archived_at FROM seed_unlocks WHERE item_id = ?', itemId);
    if (!u) throw new SeedValidationError('That entry is not in your collection.');
    if ((u.archived_at !== null) === archive) return;
    await tx.run('UPDATE seed_unlocks SET archived_at = ? WHERE item_id = ?', archive ? nowIso : null, itemId);
    await event(tx, nowIso, archive ? 'archive' : 'restore', itemId, null);
    await assertWithinBudget(tx);
  });
}

export type CollectionEntry = { id: string; source_id: string | null; title: string; kind: string; available: boolean };

async function entries(db: SqlDatabase, archived: boolean): Promise<CollectionEntry[]> {
  const rows = await db.getAll<{ id: string; source_id: string | null; title: string; kind: string; available: number | null }>(
    `SELECT i.id, i.source_id, coalesce(i.title, i.filename) AS title, i.kind, ib.available
     FROM seed_items i JOIN seed_unlocks u ON u.item_id = i.id LEFT JOIN seed_item_bindings ib ON ib.item_id = i.id
     WHERE u.archived_at IS ${archived ? 'NOT NULL' : 'NULL'} ORDER BY i.source_id, i.filename COLLATE NOCASE, i.id`);
  return rows.map(r => ({ id: r.id, source_id: r.source_id, title: r.title, kind: r.kind, available: r.available === 1 }));
}

/** The playable collection: unlocked and not archived. */
export const listCollection = (db: SqlDatabase) => entries(db, false);
export const listArchived = (db: SqlDatabase) => entries(db, true);

/** Setup only: every catalogue entry, so the owner can choose the starting collection. */
export async function setupCandidates(db: SqlDatabase): Promise<{ id: string; source_id: string | null; title: string }[]> {
  return db.getAll(`SELECT id, source_id, coalesce(title, filename) AS title FROM seed_items ORDER BY source_id, filename COLLATE NOCASE, id`);
}

// ---- backup (logical records v7) ---------------------------------------------

export const UNLOCK_COLS = ['item_id', 'unlocked_at', 'method', 'archived_at'] as const;
export const OFFER_COLS = ['position', 'offer_id', 'item_id', 'created_at'] as const;
export const EVENT_COLS = ['seq', 'at', 'kind', 'item_id', 'offer_id'] as const;

export async function exportCollection(tx: SqlDatabase): Promise<CollectionExport> {
  const setup = await tx.getFirst<{ at: string }>('SELECT setup_completed_at AS at FROM seed_collection WHERE id = 1');
  return {
    setupCompletedAt: setup?.at ?? null,
    unlocks: await tx.getAll<UnlockRow>(`SELECT ${UNLOCK_COLS.join(', ')} FROM seed_unlocks ORDER BY item_id`),
    offer: await tx.getAll<OfferRow>(`SELECT ${OFFER_COLS.join(', ')} FROM seed_offer ORDER BY position`),
    events: await tx.getAll<EventRow>(`SELECT ${EVENT_COLS.join(', ')} FROM seed_collection_events ORDER BY seq LIMIT ?`, MAX_EVENTS + 1),
  };
}

function exact(o: Record<string, unknown>, cols: readonly string[], what: string): void {
  const k = Object.keys(o);
  if (k.length !== cols.length || !cols.every(c => c in o)) throw new SeedDataError(`${what} has unexpected fields`);
}

/** Strict: exact keys, real timestamps, unlocks and offers pointing at entries in the same backup, a consistent offer. */
export function validateCollectionExport(raw: unknown, itemIds: ReadonlySet<string>): CollectionExport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SeedDataError('Missing collection data');
  const o = raw as Record<string, unknown>;
  exact(o, ['setupCompletedAt', 'unlocks', 'offer', 'events'], 'Collection');
  if (o.setupCompletedAt !== null && !isIsoUtc(o.setupCompletedAt)) throw new SeedDataError('Invalid setup time');
  if (!Array.isArray(o.unlocks) || !Array.isArray(o.offer) || !Array.isArray(o.events)) throw new SeedDataError('Invalid collection');
  if (o.events.length > MAX_EVENTS || o.offer.length > HAND_SIZE) throw new SeedDataError('Too many collection records');
  const unlocked = new Set<string>();
  for (const u of o.unlocks as Record<string, unknown>[]) {
    if (!u || typeof u !== 'object') throw new SeedDataError('Invalid unlock');
    exact(u, UNLOCK_COLS, 'Unlock');
    if (typeof u.item_id !== 'string' || !itemIds.has(u.item_id) || unlocked.has(u.item_id)) throw new SeedDataError('Unlock refers to a missing or repeated entry');
    if (!isIsoUtc(u.unlocked_at) || (u.archived_at !== null && !isIsoUtc(u.archived_at))) throw new SeedDataError('Invalid unlock time');
    if (u.method !== 'setup' && u.method !== 'discovery') throw new SeedDataError('Invalid unlock method');
    unlocked.add(u.item_id);
  }
  if (o.setupCompletedAt === null && (o.unlocks.length || o.offer.length)) throw new SeedDataError('Collection records without setup');
  const offered = new Set<string>();
  let offerId: string | null = null;
  (o.offer as Record<string, unknown>[]).forEach((r, i) => {
    if (!r || typeof r !== 'object') throw new SeedDataError('Invalid offer');
    exact(r, OFFER_COLS, 'Offer');
    if (r.position !== i) throw new SeedDataError('Invalid offer position');
    if (typeof r.offer_id !== 'string' || !ID.test(r.offer_id) || (offerId !== null && r.offer_id !== offerId)) throw new SeedDataError('Invalid offer id');
    offerId = r.offer_id;
    if (typeof r.item_id !== 'string' || !itemIds.has(r.item_id) || unlocked.has(r.item_id) || offered.has(r.item_id)) throw new SeedDataError('Offer refers to an unavailable entry');
    if (!isIsoUtc(r.created_at)) throw new SeedDataError('Invalid offer time');
    offered.add(r.item_id);
  });
  let last = 0;
  for (const e of o.events as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object') throw new SeedDataError('Invalid history');
    exact(e, EVENT_COLS, 'History');
    if (!Number.isInteger(e.seq) || (e.seq as number) <= last) throw new SeedDataError('History out of order');
    last = e.seq as number;
    if (!isIsoUtc(e.at) || !['setup', 'offer', 'unlock', 'archive', 'restore'].includes(e.kind as string)) throw new SeedDataError('Invalid history entry');
    // History keeps logical ids even for entries later removed from the library.
    if (e.item_id !== null && (typeof e.item_id !== 'string' || !ID.test(e.item_id))) throw new SeedDataError('Invalid history entry');
    if (e.offer_id !== null && (typeof e.offer_id !== 'string' || !ID.test(e.offer_id))) throw new SeedDataError('Invalid history entry');
  }
  return { setupCompletedAt: o.setupCompletedAt as string | null, unlocks: o.unlocks as UnlockRow[], offer: o.offer as OfferRow[], events: o.events as EventRow[] };
}

/** Replace inside the restore transaction, after entries. The offer comes back exactly as saved: never redrawn (d). */
export async function replaceCollection(tx: SqlDatabase, c: CollectionExport): Promise<void> {
  await tx.run('DELETE FROM seed_collection');
  await tx.run('DELETE FROM seed_unlocks');
  await tx.run('DELETE FROM seed_offer');
  await tx.run('DELETE FROM seed_collection_events');
  if (c.setupCompletedAt) await tx.run('INSERT INTO seed_collection (id, setup_completed_at) VALUES (1, ?)', c.setupCompletedAt);
  for (const r of c.unlocks) await tx.run(`INSERT INTO seed_unlocks (${UNLOCK_COLS.join(', ')}) VALUES (?, ?, ?, ?)`, ...UNLOCK_COLS.map(k => r[k]));
  for (const r of c.offer) await tx.run(`INSERT INTO seed_offer (${OFFER_COLS.join(', ')}) VALUES (?, ?, ?, ?)`, ...OFFER_COLS.map(k => r[k]));
  for (const r of c.events) await tx.run(`INSERT INTO seed_collection_events (${EVENT_COLS.join(', ')}) VALUES (?, ?, ?, ?, ?)`, ...EVENT_COLS.map(k => r[k]));
}
