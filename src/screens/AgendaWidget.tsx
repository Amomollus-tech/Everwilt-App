import React, { useEffect, useState } from 'react';
import { AppState, Text } from 'react-native';
import { listOccurrences, type Occurrence } from '../calendar/store';
import { addDays, compareDates, startOfDay, toLocal } from '../calendar/time';
import { shortDateLabel, timeLabel, todayIn } from '../calendar/view';
import { getDatabase } from '../storage';
import { Card, styles as ui } from '../ui/components';

const TZ = 'America/New_York';

/** Real calendar summary. A read failure says "unavailable", never zero. */
export function AgendaWidget({ refreshKey }: { refreshKey: number }) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; today: number; next: Occurrence | null }>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active') setTick(t => t + 1); });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const today = todayIn(TZ);
        const occ = await listOccurrences(await getDatabase(), startOfDay(today, TZ), startOfDay(addDays(today, 8), TZ), TZ);
        const now = Date.now();
        const todayCount = occ.filter(o => o.start < startOfDay(addDays(today, 1), TZ)).length;
        const next = occ.find(o => o.allDay ? o.end > now : o.start >= now) ?? null;
        if (alive) setState({ kind: 'ok', today: todayCount, next });
      } catch {
        if (alive) setState({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [refreshKey, tick]);

  const today = todayIn(TZ);
  return (
    <Card ornate>
      <Text style={ui.muted}>Agenda</Text>
      {state.kind === 'loading' ? <Text style={ui.muted}>Loading…</Text> : state.kind === 'error' ? (
        <Text style={ui.text}>Calendar unavailable</Text>
      ) : (
        <>
          <Text style={ui.value}>{state.today === 0 ? 'Nothing today' : `${state.today} today`}</Text>
          <Text style={ui.muted}>{state.next ? `Next: ${state.next.title}, ${(() => {
            const l = toLocal(state.next.start, TZ);
            const d = { y: l.y, m: l.m, d: l.d };
            const when = compareDates(d, today) === 0 ? 'today' : shortDateLabel(d);
            return state.next.allDay ? `${when} (all day)` : `${when} ${timeLabel(state.next.start, TZ)}`;
          })()}` : 'Nothing in the next 7 days'}</Text>
        </>
      )}
    </Card>
  );
}
