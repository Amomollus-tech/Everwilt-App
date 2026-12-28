/** What the wheel page is told: plain data worked out from the owner's loaded game. Pure functions only. */
import { amount, levelOf, percent, rewardFor, unlocked } from '../game/engine.ts';
import type { GamePack, Ritual } from '../game/pack.ts';
import type { Game } from '../game/store.ts';

export const SECTORS = 9;
export type WheelPrefs = { sound: boolean; buzz: boolean; nectar: boolean };
export const DEFAULT_WHEEL_PREFS: WheelPrefs = { sound: true, buzz: true, nectar: true };
export type WheelAspect = { name: string; epithet: string; level: number; into: number; need: number };
export type WheelRitual = {
  id: string; name: string; shares: Array<[number, number]>;
  /** Attunement 0–100 and the light's angle on the star map in degrees, or null when the ritual has no attunement. */
  att: number | null; angle: number | null;
  every: string; reward: string; locked: boolean; times: number;
};
export type WheelGame = {
  name: string; who: string; level: number; into: number; need: number; xpLine: string;
  stats: Array<[string, string]>; aspects: WheelAspect[]; rituals: WheelRitual[];
};
export type WheelMessage =
  | { type: 'open'; to: 'wiltglass' | 'calendar' | 'library' | 'rituals' | 'settings' }
  | { type: 'perform'; id: string }
  | { type: 'page'; open: boolean };

const OPENS: readonly string[] = ['wiltglass', 'calendar', 'library', 'rituals', 'settings'];

/** Anything unexpected from the page is dropped. */
export function parseWheelMessage(data: unknown): WheelMessage | null {
  if (typeof data !== 'string' || data.length > 2000) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(data) as Record<string, unknown>; } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'open' && typeof o.to === 'string' && OPENS.includes(o.to)) return { type: 'open', to: o.to } as WheelMessage;
  if (o.type === 'perform' && typeof o.id === 'string' && o.id.length <= 80) return { type: 'perform', id: o.id };
  if (o.type === 'page' && typeof o.open === 'boolean') return { type: 'page', open: o.open };
  return null;
}

export function decodeWheelPrefs(v: string | null): WheelPrefs {
  if (!v) return DEFAULT_WHEEL_PREFS;
  try {
    const o = JSON.parse(v) as Record<string, unknown>;
    return { sound: o.sound !== false, buzz: o.buzz !== false, nectar: o.nectar !== false };
  } catch { return DEFAULT_WHEEL_PREFS; }
}

/**
 * Angles on the star map (the owner's written diagram rules): nine 40° sectors in Aspect order, clockwise from
 * twelve o'clock. A ritual sits in the sector of its largest share (ties: Aspect order). Rituals sharing a sector
 * are ordered by the shortest signed way to their second Aspect, then by id, and spread evenly across it.
 */
export function starAngles(rituals: ReadonlyArray<{ id: string; shares: ReadonlyArray<readonly [number, number]> }>): Map<string, number> {
  const rank = (s: ReadonlyArray<readonly [number, number]>) => [...s].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const placed = rituals.filter(r => r.shares.length && r.shares.every(([i]) => i >= 0 && i < SECTORS)).map(r => {
    const [main, second] = rank(r.shares);
    const lean = second ? (((second[0] - main![0]) * 40 + 540) % 360) - 180 : 0;
    return { id: r.id, main: main![0], lean };
  });
  const out = new Map<string, number>();
  for (let a = 0; a < SECTORS; a++) {
    const here = placed.filter(p => p.main === a).sort((x, y) => x.lean - y.lean || (x.id < y.id ? -1 : 1));
    here.forEach((p, j) => out.set(p.id, a * 40 - 20 + (40 * (j + 1)) / (here.length + 1)));
  }
  return out;
}

export function every(r: Pick<Ritual, 'quota' | 'period'>): string {
  const q = r.quota === 1 ? 'Once' : `${r.quota} times`;
  return r.period === 1 ? `${q} a day` : r.period === 7 ? `${q} a week` : `${q} every ${r.period} days`;
}

export function wheelGame({ pack, state }: Pick<Game, 'pack' | 'state'>): WheelGame {
  const order = pack.aspects.map(a => a.id), at = new Map(order.map((id, i) => [id, i]));
  const lv = levelOf(state.xp, pack.levels.character), c = pack.character;
  const live = pack.rituals.filter(r => r.status !== 'open');
  const shares = new Map(live.map(r => [r.id, (r.allocation ?? []).map(([id, pct]): [number, number] => [at.get(id)!, pct])]));
  const angles = starAngles(live.filter(r => r.attunement).map(r => ({ id: r.id, shares: shares.get(r.id)! })));
  return {
    name: c.name,
    who: `Level ${lv.level} ${c.className}, ${c.subclass}. ${c.race}. Patron: ${c.patron}.`,
    level: lv.level, into: lv.into, need: lv.need, xpLine: `${amount(lv.into)} of ${amount(lv.need)} XP to level ${lv.level + 1}`,
    stats: [['Mana', amount(state.mana)], ['Gold', amount(state.gold)], ['Day', String(state.day)], ['Total XP', amount(state.xp)], ['Gold earned', amount(state.goldEarned)], ['Items', String(Object.values(state.owned).reduce((n, x) => n + x, 0))]],
    aspects: pack.aspects.slice(0, SECTORS).map(a => { const l = levelOf(state.aspectXp[a.id] ?? 0, pack.levels.aspect); return { name: a.name, epithet: a.epithet, level: l.level, into: l.into, need: l.need }; }),
    rituals: live.map(r => {
      const st = state.rituals[r.id]!, w = rewardFor(r, st, order), angle = angles.get(r.id) ?? null;
      return {
        id: r.id, name: r.name, shares: shares.get(r.id)!.filter(([i]) => i < SECTORS), att: angle === null ? null : Math.round(percent(st.att)), angle,
        every: every(r), reward: `${amount(w.xp)} XP, ${amount(w.gold)} Gold, ${amount(w.mana)} Mana`, locked: !unlocked(r, state), times: st.performed,
      };
    }),
  };
}

/** One line for what a performance paid, from the game before and after it. */
export function performedNote(before: Pick<Game, 'pack' | 'state'>, after: Pick<Game, 'state'>, id: string): string {
  const name = before.pack.rituals.find(r => r.id === id)?.name ?? 'Ritual', a = after.state, b = before.state;
  const x = a.xp - b.xp, g = a.gold - b.gold, m = a.mana - b.mana;
  if (!x && !g && !m) return `${name} recorded. It has already paid everything it can for now.`;
  const L = (n: number) => levelOf(n, before.pack.levels.character).level;
  return `${name} performed. ${amount(x)} XP, ${amount(g)} Gold and ${amount(m)} Mana.${L(a.xp) > L(b.xp) ? ` You reached level ${L(a.xp)}.` : ''}`;
}

export type { GamePack };
