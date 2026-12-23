/**
 * The game's rules as pure functions. State is never stored: it is worked out by replaying the event
 * list, so undo is "drop the last event" and nothing can drift. Amounts are whole hundredths.
 */
import type { GamePack, Item, Ritual } from './pack.ts';

export type GameEvent =
  | { kind: 'perform'; ritual: string }
  | { kind: 'close' }
  | { kind: 'rest'; on: boolean }
  | { kind: 'buy'; item: string }
  | { kind: 'own'; item: string }
  | { kind: 'use'; item: string }
  | { kind: 'tune'; ritual: string; difficulty: number; importance: number }
  | { kind: 'grant'; gold: number };

export type RitualState = {
  /** Eligible days gone by in the open period; paid and eligible-day performances in it. */
  dayPos: number; paid: number; done: number;
  performed: number; qualifying: number; finished: number;
  /** Fulfilled count of each closed period, oldest first. */
  closed: number[];
  /** Attunement at the last closed period, 0–100 as a fraction. */
  att: { num: number; den: number };
  difficulty: number; importance: number;
  today: number;
};
export type LedgerLine = { seq: number; day: number; title: string; detail: string; xp: number; gold: number; mana: number; aspects: Array<[string, number]> };
export type GameState = {
  day: number; rest: boolean; paused: boolean; pauseNext: boolean;
  xp: number; gold: number; goldEarned: number; mana: number; aspectXp: Record<string, number>;
  rituals: Record<string, RitualState>; owned: Record<string, number>; ledger: LedgerLine[];
};

/** Rounds to a whole number, halves away from zero. Inputs are non-negative here. */
export const roundHalfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));

/** Level for a total in hundredths: n to n+1 costs k × n. Exact at thresholds, no maximum. */
export function levelOf(total: number, k: number): { level: number; into: number; need: number } {
  const at = (n: number) => k * n * (n - 1) / 2 * 100;
  let n = Math.max(1, Math.floor((1 + Math.sqrt(1 + 8 * (total / 100) / k)) / 2));
  while (at(n + 1) <= total) n++;
  while (n > 1 && at(n) > total) n--;
  return { level: n, into: total - at(n), need: k * n * 100 };
}

/** Splits a pool by whole percentages: truncate, then hand out the leftover hundredths by largest remainder, ties in Aspect order. */
export function splitPool(pool: number, allocation: ReadonlyArray<readonly [string, number]>, order: readonly string[]): Array<[string, number]> {
  const parts = allocation.map(([id, pct]) => ({ id, share: Math.floor(pool * pct / 100), rem: (pool * pct) % 100 }));
  let left = pool - parts.reduce((n, p) => n + p.share, 0);
  for (const p of [...parts].sort((a, b) => b.rem - a.rem || order.indexOf(a.id) - order.indexOf(b.id))) { if (left <= 0) break; p.share++; left--; }
  return parts.map(p => [p.id, p.share]);
}

/** 70% recent consistency and 30% lifetime, over closed periods of `quota` due each. Recent is the last floor(30 / period) periods. */
export function attunement(closed: readonly number[], quota: number, period: number): { num: number; den: number } {
  if (!closed.length) return { num: 0, den: 1 };
  const recent = closed.slice(-Math.max(1, Math.floor(30 / period)));
  const sum = (a: readonly number[]) => a.reduce((n, x) => n + x, 0);
  const rd = recent.length * quota, ld = closed.length * quota;
  return { num: 70 * sum(recent) * ld + 30 * sum(closed) * rd, den: rd * ld };
}
export const percent = (a: { num: number; den: number }) => a.num / a.den;

export type Reward = { xp: number; gold: number; mana: number; aspects: Array<[string, number]> };
/** Difficulty and importance are in tenths, so a tenth of them in hundredths is the same whole number. */
export function rewardFor(r: Ritual, s: Pick<RitualState, 'difficulty' | 'importance' | 'att'>, order: readonly string[]): Reward {
  const { num, den } = r.attunement ? s.att : { num: 0, den: 1 };
  const xp = roundHalfUp(s.difficulty * (1000 * den + num), 1000 * den);
  return { xp, gold: s.importance, mana: s.difficulty, aspects: splitPool(xp, r.allocation ?? [], order) };
}

const fresh = (r: Ritual): RitualState => ({ dayPos: 0, paid: 0, done: 0, performed: 0, qualifying: 0, finished: 0, closed: [], att: { num: 0, den: 1 }, difficulty: r.difficulty ?? 0, importance: r.importance ?? 0, today: 0 });

export const unlocked = (r: Ritual, s: GameState) => r.status !== 'open' && (!r.requires || (s.owned[r.requires] ?? 0) > 0);
/** Whether doing it now would pay. */
export const pays = (r: Ritual, s: GameState) => unlocked(r, s) && !s.paused && s.rituals[r.id]!.paid < r.limit!;

export type Refusal = string;
/** Why an event can't happen now, in words, or null if it can. */
export function refusal(pack: GamePack, s: GameState, e: GameEvent): Refusal | null {
  const item = 'item' in e ? pack.items.find(i => i.id === e.item) : undefined;
  const ritual = 'ritual' in e ? pack.rituals.find(r => r.id === e.ritual) : undefined;
  switch (e.kind) {
    case 'perform':
      if (!ritual) return 'That ritual is not in the game file.';
      if (ritual.status === 'open') return 'This ritual is not decided yet.';
      return unlocked(ritual, s) ? null : `You need ${pack.items.find(i => i.id === ritual.requires)?.name ?? 'an item'} first.`;
    case 'tune':
      return ritual && ritual.status !== 'open' && [e.difficulty, e.importance].every(v => Number.isInteger(v) && v >= 0 && v <= 1000) ? null : 'Those numbers must be from 0 to 100.';
    case 'buy':
      if (!item) return 'That item is not in the game file.';
      if (item.gold === null) return 'This item has no price yet.';
      if (!item.consumable && s.owned[item.id]) return 'You already have this.';
      return item.gold * 100 <= Math.max(0, s.gold) ? null : `You need ${item.gold - Math.floor(Math.max(0, s.gold) / 100)} more Gold.`;
    case 'own': return !item ? 'That item is not in the game file.' : !item.consumable && s.owned[item.id] ? 'You already have this.' : null;
    case 'use':
      if (!item?.effect) return 'This item has no use yet.';
      if (!s.owned[item.id]) return 'You do not have one.';
      return s.pauseNext ? 'Tomorrow is already set aside.' : null;
    case 'grant': return Number.isInteger(e.gold) && e.gold > 0 && e.gold <= 100_000 ? null : 'Choose an amount up to 100,000.';
    default: return null;
  }
}

export function newGame(pack: GamePack): GameState {
  return {
    day: 1, rest: false, paused: false, pauseNext: false, xp: 0, gold: 0, goldEarned: 0, mana: 0,
    aspectXp: Object.fromEntries(pack.aspects.map(a => [a.id, 0])),
    rituals: Object.fromEntries(pack.rituals.map(r => [r.id, fresh(r)])), owned: {}, ledger: [],
  };
}

/** Replays events. Ones that no longer make sense (the game file changed) are skipped, never guessed at. */
export function replay(pack: GamePack, events: ReadonlyArray<{ seq: number; event: GameEvent }>): GameState {
  const s = newGame(pack);
  const order = pack.aspects.map(a => a.id);
  const line = (seq: number, title: string, detail: string, r: Partial<Reward> = {}) => s.ledger.push({ seq, day: s.day, title, detail, xp: r.xp ?? 0, gold: r.gold ?? 0, mana: r.mana ?? 0, aspects: r.aspects ?? [] });
  const itemOf = (id: string): Item => pack.items.find(i => i.id === id)!;
  for (const { seq, event: e } of events) {
    if (refusal(pack, s, e) !== null) continue;
    switch (e.kind) {
      case 'perform': {
        const r = pack.rituals.find(x => x.id === e.ritual)!, st = s.rituals[r.id]!;
        st.performed++; st.today++;
        if (s.paused) { line(seq, r.name, 'Done. Nothing counts on a day set aside.'); break; }
        const pay = st.paid < r.limit!;
        if (!s.rest) st.done++;
        if (!pay) { line(seq, r.name, 'Done again. Already paid for this period.'); break; }
        const w = rewardFor(r, st, order);
        st.paid++; st.qualifying++;
        s.xp += w.xp; s.gold += w.gold; s.goldEarned += w.gold; s.mana += w.mana;
        for (const [id, n] of w.aspects) s.aspectXp[id]! += n;
        line(seq, r.name, s.rest ? 'Done on a rest day.' : 'Done.', w);
        break;
      }
      case 'close': {
        // Rest and set-aside days freeze every period: nothing is due, nothing is lost.
        if (!s.rest && !s.paused) for (const r of pack.rituals) {
          if (!unlocked(r, s)) continue;
          const st = s.rituals[r.id]!;
          if (++st.dayPos < r.period!) continue;
          st.closed.push(Math.min(st.done, r.quota!));
          if (st.done >= r.quota!) st.finished++;
          st.att = attunement(st.closed, r.quota!, r.period!);
          st.dayPos = 0; st.paid = 0; st.done = 0;
        }
        line(seq, `Day ${s.day} closed`, s.paused ? 'Set aside.' : s.rest ? 'Rest day.' : '');
        for (const st of Object.values(s.rituals)) st.today = 0;
        s.day++; s.rest = false; s.paused = s.pauseNext; s.pauseNext = false;
        break;
      }
      case 'rest': s.rest = e.on; break;
      case 'buy': { const i = itemOf(e.item); s.gold -= i.gold! * 100; s.owned[i.id] = (s.owned[i.id] ?? 0) + 1; line(seq, i.name, 'Bought.', { gold: -i.gold! * 100 }); break; }
      case 'own': { const i = itemOf(e.item); s.owned[i.id] = (s.owned[i.id] ?? 0) + 1; line(seq, i.name, 'Added. You already own it.'); break; }
      case 'use': { const i = itemOf(e.item); s.owned[i.id]!--; s.pauseNext = true; line(seq, i.name, `Used. Day ${s.day + 1} is set aside.`); break; }
      case 'tune': { const st = s.rituals[e.ritual]!; st.difficulty = e.difficulty; st.importance = e.importance; line(seq, pack.rituals.find(r => r.id === e.ritual)!.name, `Changed to difficulty ${e.difficulty / 10}, importance ${e.importance / 10}.`); break; }
      case 'grant': s.gold += e.gold * 100; line(seq, 'Practice Gold', 'Added by hand.', { gold: e.gold * 100 }); break;
    }
  }
  return s;
}

/** 12.5 for 1250; whole numbers without a decimal point. */
export const amount = (hundredths: number) => (hundredths / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });

export function parseEvent(raw: unknown): GameEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const s = (k: string) => typeof o[k] === 'string', n = (k: string) => Number.isInteger(o[k]);
  switch (o.kind) {
    case 'close': return { kind: 'close' };
    case 'perform': return s('ritual') ? { kind: 'perform', ritual: o.ritual as string } : null;
    case 'rest': return typeof o.on === 'boolean' ? { kind: 'rest', on: o.on } : null;
    case 'buy': case 'own': case 'use': return s('item') ? { kind: o.kind, item: o.item as string } : null;
    case 'tune': return s('ritual') && n('difficulty') && n('importance') ? { kind: 'tune', ritual: o.ritual as string, difficulty: o.difficulty as number, importance: o.importance as number } : null;
    case 'grant': return n('gold') ? { kind: 'grant', gold: o.gold as number } : null;
    default: return null;
  }
}
