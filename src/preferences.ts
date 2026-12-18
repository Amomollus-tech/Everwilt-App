export const widgetIds = ['agenda', 'library', 'overview', 'wiltglass'] as const;
export type WidgetId = (typeof widgetIds)[number];
export type Preferences = { order: WidgetId[]; hidden: WidgetId[] };

export function defaults(): Preferences {
  return { order: [...widgetIds], hidden: [] };
}

function isWidgetList(v: unknown): v is WidgetId[] {
  return (
    Array.isArray(v) &&
    v.every(x => typeof x === 'string' && (widgetIds as readonly string[]).includes(x)) &&
    new Set(v).size === v.length
  );
}

/**
 * Parses stored display preferences.
 *
 * Fails closed on malformed JSON, unknown widget ids and duplicates, so a
 * corrupted or newer-format value is never silently rewritten. Widgets added
 * in a later app version are appended (visible) to an older saved order, so
 * adding a widget never makes previously saved settings unreadable.
 */
export function decodePreferences(raw: string): Preferences {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid settings');
  const p = parsed as Record<string, unknown>;
  if (!isWidgetList(p.order) || !isWidgetList(p.hidden)) {
    throw new Error('Invalid widget configuration');
  }
  const missing = widgetIds.filter(id => !(p.order as WidgetId[]).includes(id));
  return { order: [...p.order, ...missing], hidden: [...p.hidden] };
}

export function encodePreferences(p: Preferences): string {
  const encoded = JSON.stringify({ order: p.order, hidden: p.hidden });
  const check = decodePreferences(encoded);
  if (check.order.length !== p.order.length) throw new Error('Incomplete widget order');
  return encoded;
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
