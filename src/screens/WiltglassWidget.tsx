import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { getDatabase } from '../storage';
import { engine, engineAvailable } from '../wiltglass/engine';
import { formatElapsed, rhythmSpec } from '../wiltglass/model';
import { loadInstrumentSettings } from '../wiltglass/store';
import { loadPractice } from '../practice';
import { Action, Card, styles as ui } from '../ui/components';

/** Compact dashboard surface for the one shared instrument engine. */
export function WiltglassWidget({ onOpen }: { onOpen: () => void }) {
  const [st, setSt] = useState({ running: false, paused: false, bpm: 0, activeMs: 0 });
  useEffect(() => {
    const eng = engine;
    if (!eng) return;
    const id = setInterval(() => {
      let s: ReturnType<typeof eng.getState>;
      try { s = eng.getState(); } catch { return; }
      setSt(prev => (prev.running === s.running && prev.paused === s.paused && prev.bpm === (s.bpm ?? 0) && Math.floor(prev.activeMs / 1000) === Math.floor(s.activeMs / 1000))
        ? prev : { running: s.running, paused: s.paused, bpm: s.bpm ?? 0, activeMs: s.activeMs });
    }, 250);
    return () => clearInterval(id);
  }, []);

  const start = async () => {
    try {
      const c = await loadInstrumentSettings(await getDatabase());
      const r = rhythmSpec(c.rhythm);
      const p = await loadPractice(await getDatabase());
      await engine!.start({ bpm: c.bpm, beatsPerBar: c.beatsPerBar, pattern: r.pattern, cycleBeats: r.cycleBeats, tone: c.tone, accentTone: c.accentTone, accentLevel: c.accentLevel, volume: c.volume, mix: p.on });
    } catch { /* full screen shows details */ }
  };

  return (
    <Card ornate>
      <Text style={ui.muted}>Digital Wiltglass</Text>
      {!engineAvailable ? <Text style={ui.text}>Instrument unavailable in this build</Text> : (
        <>
          <Text style={ui.value}>{st.running ? `${st.bpm} BPM` : 'Stopped'}</Text>
          <Text style={ui.muted}>{st.running ? `${st.paused ? 'Paused' : 'Playing'} · ${formatElapsed(st.activeMs)}` : 'Metronome and timing instrument'}</Text>
          <View style={ui.actions}>
            {!st.running ? <Action label="Start" a11yLabel="Start Wiltglass" onPress={() => void start()} />
              : st.paused ? <Action label="Resume" a11yLabel="Resume Wiltglass" onPress={() => { try { engine!.resume(); } catch { /* full screen shows details */ } }} />
              : <Action label="Pause" a11yLabel="Pause Wiltglass" onPress={() => engine!.pause()} />}
            {st.running ? <Action label="Stop" a11yLabel="Stop Wiltglass" onPress={() => engine!.stop()} /> : null}
            <Action label="Open" a11yLabel="Open Wiltglass" onPress={onOpen} />
          </View>
        </>
      )}
    </Card>
  );
}
