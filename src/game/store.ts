/** The loaded game file and the practice game's events, in the encrypted database. Not in backups yet. */
import type { SqlDatabase } from '../db.ts';
import { parseEvent, refusal, replay, type GameEvent, type GameState } from './engine.ts';
import { parsePack, type GamePack } from './pack.ts';

export const MAX_EVENTS = 20_000;
export type Game = { pack: GamePack; events: Array<{ seq: number; event: GameEvent }>; state: GameState };
export class GameRefused extends Error { constructor(m: string) { super(m); this.name = 'GameRefused'; } }

let cached: { json: string; pack: GamePack } | null = null;

export async function loadGame(db: SqlDatabase): Promise<Game | null> {
  const row = await db.getFirst<{ json: string }>('SELECT json FROM game_pack WHERE id = 1');
  if (!row) return null;
  if (cached?.json !== row.json) cached = { json: row.json, pack: parsePack(row.json) };
  const pack = cached.pack;
  const rows = await db.getAll<{ seq: number; event: string }>('SELECT seq, event FROM game_events ORDER BY seq LIMIT ?', MAX_EVENTS);
  const events = rows.flatMap(r => { let e: GameEvent | null = null; try { e = parseEvent(JSON.parse(r.event)); } catch { /* skipped */ } return e ? [{ seq: r.seq, event: e }] : []; });
  return { pack, events, state: replay(pack, events) };
}

/** Loads or updates the game file. Progress is kept and worked out again under the new file. */
export async function savePack(db: SqlDatabase, json: string, now: string): Promise<GamePack> {
  const pack = parsePack(json);
  await db.run('INSERT INTO game_pack (id, json, loaded_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, loaded_at = excluded.loaded_at', json, now);
  return pack;
}

export async function addEvent(db: SqlDatabase, event: GameEvent, now: string): Promise<Game> {
  let out: Game | null = null;
  await db.transaction(async tx => {
    const g = await loadGame(tx);
    if (!g) throw new GameRefused('Load your game file first.');
    const why = refusal(g.pack, g.state, event);
    if (why) throw new GameRefused(why);
    if (g.events.length >= MAX_EVENTS) throw new GameRefused('This practice game is full. Start over to keep playing.');
    await tx.run('INSERT INTO game_events (at, event) VALUES (?, ?)', now, JSON.stringify(event));
    out = await loadGame(tx);
  });
  return out!;
}

/** Takes back the last thing that happened. */
export async function undoLast(db: SqlDatabase): Promise<void> {
  await db.run('DELETE FROM game_events WHERE seq = (SELECT max(seq) FROM game_events)');
}
export async function startOver(db: SqlDatabase): Promise<void> { await db.run('DELETE FROM game_events'); }
export async function removeGame(db: SqlDatabase): Promise<void> {
  await db.transaction(async tx => { await tx.run('DELETE FROM game_events'); await tx.run('DELETE FROM game_pack'); });
  cached = null;
}
