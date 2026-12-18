import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { countEntries, listTags } from '../library/store';
import { getDatabase } from '../storage';
import { Card, styles as ui } from '../ui/components';

/** Real library summary; a read failure says "unavailable", never zero. */
export function LibraryWidget({ refreshKey }: { refreshKey: number }) {
  const [st, setSt] = useState<{ kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; entries: number; tags: number }>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const db = await getDatabase();
        const [entries, tags] = await Promise.all([countEntries(db), listTags(db)]);
        if (alive) setSt({ kind: 'ok', entries, tags: tags.length });
      } catch { if (alive) setSt({ kind: 'error' }); }
    })();
    return () => { alive = false; };
  }, [refreshKey]);
  return (
    <Card ornate>
      <Text style={ui.muted}>Reference library</Text>
      {st.kind === 'loading' ? <Text style={ui.muted}>Loading…</Text> : st.kind === 'error' ? <Text style={ui.text}>Library unavailable</Text> : (
        <>
          <Text style={ui.value}>{st.entries === 0 ? 'Empty' : `${st.entries} entr${st.entries === 1 ? 'y' : 'ies'}`}</Text>
          <Text style={ui.muted}>{`${st.tags} tag${st.tags === 1 ? '' : 's'}`}</Text>
        </>
      )}
    </Card>
  );
}
