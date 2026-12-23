/**
 * The game file: private content (character, rituals, items, lore) that the owner loads on the phone.
 * This app's code is public and carries none of it. Validated strictly; nothing in it is ever executed.
 */
export type Aspect = { id: string; name: string; domain: string; epithet: string; lore: string; plain: string };
/** ready: fully decided. trial: numbers decided, something else is not; playable while practising. open: not playable. */
export type Ritual = {
  id: string; name: string; plain: string; group: string; lore: string; about: string; note: string; status: 'ready' | 'trial' | 'open';
  /** Difficulty and importance in tenths (50.0 is 500). */
  difficulty?: number; importance?: number; period?: number; quota?: number; limit?: number;
  allocation?: Array<[string, number]>; attunement?: boolean; completion?: string; requires?: string;
};
export type Item = { id: string; name: string; category: string; lore: string; plain: string; gold: number | null; trial: boolean; consumable: boolean; counterpart?: string; effect?: 'pause-next-day' };
export type Spell = { id: string; name: string; plain: string; about: string; former: string };
export type Achievement = { id: string; name: string; lore: string; plain: string; condition: string; rewards: string; status: string };
export type Doc = { id: string; group: string; title: string; text: string };
export type GamePack = {
  format: 'everwilt-game'; version: 1; revision: string; source: string;
  character: { name: string; className: string; subclass: string; race: string; patron: string };
  levels: { character: number; aspect: number };
  aspects: Aspect[]; rituals: Ritual[]; items: Item[]; spells: Spell[]; achievements: Achievement[]; docs: Doc[];
};

export const MAX_PACK_CHARS = 4_000_000;
export class PackError extends Error { constructor(m: string) { super(m); this.name = 'PackError'; } }

const bad = (m: string): never => { throw new PackError(m); };
type Obj = Record<string, unknown>;
const obj = (v: unknown, w: string): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : bad(`${w} is missing or damaged.`));
const str = (o: Obj, k: string, w: string, max = 60_000): string => { const v = o[k]; return typeof v === 'string' && v.length <= max ? v : bad(`${w}: “${k}” is missing or damaged.`); };
const int = (o: Obj, k: string, w: string, lo: number, hi: number): number => { const v = o[k]; return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : bad(`${w}: “${k}” is missing or out of range.`); };
function list<T extends { id: string }>(root: Obj, key: string, max: number, read: (o: Obj, w: string) => T): T[] {
  const v = root[key];
  if (!Array.isArray(v) || v.length > max) return bad(`The list of ${key} is missing or too long.`);
  const seen = new Set<string>();
  return v.map((x, i) => {
    const w = `${key} ${i + 1}`;
    const t = read(obj(x, w), w);
    if (!t.id || seen.has(t.id)) bad(`${w} has a missing or repeated id.`);
    seen.add(t.id);
    return t;
  });
}

export function parsePack(json: string): GamePack {
  if (json.length > MAX_PACK_CHARS) bad('This file is too large to be an Everwilt game file.');
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { bad('This is not an Everwilt game file.'); }
  const r = obj(raw, 'The game file');
  if (r.format !== 'everwilt-game') bad('This is not an Everwilt game file.');
  if (r.version !== 1) bad('This game file was made for a different version of the app.');
  const c = obj(r.character, 'The character'), l = obj(r.levels, 'The level rules');
  const aspects = list(r, 'aspects', 30, (o, w) => ({ id: str(o, 'id', w, 80), name: str(o, 'name', w, 80), domain: str(o, 'domain', w), epithet: str(o, 'epithet', w), lore: str(o, 'lore', w), plain: str(o, 'plain', w) }));
  const items = list(r, 'items', 1000, (o, w): Item => ({
    id: str(o, 'id', w, 80), name: str(o, 'name', w, 200), category: str(o, 'category', w, 80), lore: str(o, 'lore', w), plain: str(o, 'plain', w),
    gold: o.gold === null ? null : int(o, 'gold', w, 0, 1_000_000_000), trial: o.trial === true, consumable: o.consumable === true,
    ...(typeof o.counterpart === 'string' ? { counterpart: str(o, 'counterpart', w) } : {}),
    ...(o.effect === 'pause-next-day' ? { effect: 'pause-next-day' as const } : {}),
  }));
  const aspectIds = new Set(aspects.map(a => a.id)), itemIds = new Set(items.map(i => i.id));
  const rituals = list(r, 'rituals', 500, (o, w): Ritual => {
    const base = { id: str(o, 'id', w, 80), name: str(o, 'name', w, 200), plain: str(o, 'plain', w, 400), group: str(o, 'group', w, 80), lore: str(o, 'lore', w), about: str(o, 'about', w), note: str(o, 'note', w) };
    if (o.status === 'open') return { ...base, status: 'open' };
    const status = o.status === 'ready' || o.status === 'trial' ? o.status : bad(`${w} has an unknown status.`);
    if (!Array.isArray(o.allocation)) bad(`${w} has no Aspect shares.`);
    let total = 0;
    const used = new Set<string>();
    const allocation = (o.allocation as unknown[]).map((x): [string, number] => {
      const [id, pct] = Array.isArray(x) ? x as unknown[] : [];
      if (typeof id !== 'string' || !aspectIds.has(id) || used.has(id) || typeof pct !== 'number' || !Number.isInteger(pct) || pct < 1 || pct > 100) return bad(`${w} has damaged Aspect shares.`);
      used.add(id); total += pct;
      return [id, pct];
    });
    if (total !== 100) bad(`${w}: Aspect shares must add up to 100%.`);
    const quota = int(o, 'quota', w, 1, 100);
    const requires = typeof o.requires === 'string' ? o.requires : undefined;
    if (requires && !itemIds.has(requires)) bad(`${w} needs an item that is not in the file.`);
    return { ...base, status, difficulty: int(o, 'difficulty', w, 0, 1000), importance: int(o, 'importance', w, 0, 1000), period: int(o, 'period', w, 1, 30), quota, limit: int(o, 'limit', w, quota, 100), allocation, attunement: o.attunement === true, completion: str(o, 'completion', w), ...(requires ? { requires } : {}) };
  });
  return {
    format: 'everwilt-game', version: 1, revision: str(r, 'revision', 'The game file', 40), source: str(r, 'source', 'The game file', 80),
    character: { name: str(c, 'name', 'The character', 120), className: str(c, 'className', 'The character', 120), subclass: str(c, 'subclass', 'The character', 120), race: str(c, 'race', 'The character', 120), patron: str(c, 'patron', 'The character', 200) },
    levels: { character: int(l, 'character', 'The level rules', 1, 1_000_000), aspect: int(l, 'aspect', 'The level rules', 1, 1_000_000) },
    aspects, rituals, items,
    spells: list(r, 'spells', 500, (o, w) => ({ id: str(o, 'id', w, 80), name: str(o, 'name', w, 200), plain: str(o, 'plain', w), about: str(o, 'about', w), former: str(o, 'former', w) })),
    achievements: list(r, 'achievements', 1000, (o, w) => ({ id: str(o, 'id', w, 80), name: str(o, 'name', w, 200), lore: str(o, 'lore', w), plain: str(o, 'plain', w), condition: str(o, 'condition', w), rewards: str(o, 'rewards', w), status: str(o, 'status', w, 80) })),
    docs: list(r, 'docs', 5000, (o, w) => ({ id: str(o, 'id', w, 200), group: str(o, 'group', w, 80), title: str(o, 'title', w, 400), text: str(o, 'text', w) })),
  };
}
