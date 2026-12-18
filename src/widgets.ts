import type { WidgetId } from './preferences.ts';

/** Synthetic demonstration content only. */
export const widgetInfo: Record<WidgetId, { title: string; detail: string; value: string }> = {
  agenda: { title: 'Agenda', detail: 'Illustrative event count', value: '3 planned' },
  library: { title: 'Reference library', detail: 'Illustrative collection', value: '12 entries' },
  overview: { title: 'Overview', detail: 'Local preview · no integrations connected', value: 'Offline' },
  wiltglass: { title: 'Digital Wiltglass', detail: 'Metronome and timing instrument', value: '' },
};
