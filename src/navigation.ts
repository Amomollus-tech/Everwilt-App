export const tabs = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'library', label: 'Library' },
  { id: 'settings', label: 'Settings' },
] as const;

export type TabId = (typeof tabs)[number]['id'];
export const homeTab: TabId = 'dashboard';

export function tabLabel(id: TabId): string {
  const t = tabs.find(x => x.id === id);
  if (!t) throw new Error(`Unknown tab ${id}`);
  return t.label;
}

/**
 * Android back button: from any other tab return to the dashboard (handled);
 * from the dashboard let the system close the app (not handled).
 */
export function onBack(current: TabId): { handled: boolean; next: TabId } {
  return current === homeTab ? { handled: false, next: current } : { handled: true, next: homeTab };
}
