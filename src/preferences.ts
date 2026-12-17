export const widgetIds = ['agenda', 'library', 'overview'] as const;
export type WidgetId = (typeof widgetIds)[number];
export type Preferences = { order: WidgetId[]; hidden: WidgetId[] };
export function defaults(): Preferences {
  return { order: [...widgetIds], hidden: [] };
}
export function decodePreferences(raw: string): Preferences {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid settings');
  const p = parsed as Record<string, unknown>;
  const valid = (v: unknown): v is WidgetId[] =>
    Array.isArray(v) && v.every(x => typeof x === 'string' && widgetIds.includes(x as WidgetId)) &&
    new Set(v).size === v.length;
  if (!valid(p.order) || p.order.length !== widgetIds.length || !valid(p.hidden)) {
    throw new Error('Invalid widget configuration');
  }
  return { order: [...p.order], hidden: [...p.hidden] };
}
export function toggle(p: Preferences, id: WidgetId): Preferences {
  return { ...p, hidden: p.hidden.includes(id) ? p.hidden.filter(x => x !== id) : [...p.hidden, id] };
}
export function move(p: Preferences, id: WidgetId, delta: -1 | 1): Preferences {
  const i = p.order.indexOf(id), j = i + delta;
  if (i < 0 || j < 0 || j >= p.order.length) return p;
  const order = [...p.order];
  [order[i], order[j]] = [order[j], order[i]];
  return { ...p, order };
}
