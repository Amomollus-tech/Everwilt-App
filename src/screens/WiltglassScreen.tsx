import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { getDatabase } from '../storage';
import { engine, engineAvailable, type EngineState } from '../wiltglass/engine';
import { clampBpm, DEFAULT_SETTINGS, formatElapsed, RHYTHMS, rhythmPattern, TapTempo, TONES, TRACE_LIGHTS, traceIndex, type InstrumentSettings } from '../wiltglass/model';
import { loadInstrumentSettings, saveInstrumentSettings } from '../wiltglass/store';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui } from '../ui/components';

function Chip({ label, selected, onPress, a11y }: { label: string; selected: boolean; onPress: () => void; a11y?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ selected }} onPress={onPress}
      style={[s.chip, selected && s.chipOn]}>
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function Trace({ lit, vertical, reducedMotion, beat }: { lit: number; vertical: boolean; reducedMotion: boolean; beat: number }) {
  if (reducedMotion) {
    return <View accessibilityLabel="Beat indicator" style={s.traceReduced}><Text style={s.bpm}>{beat >= 0 ? `Beat ${beat + 1}` : 'Ready'}</Text></View>;
  }
  return (
    <View accessibilityLabel="Seven-light beat trace" style={[s.trace, vertical && s.traceVertical]}>
      {Array.from({ length: TRACE_LIGHTS }, (_, i) => <View key={i} style={[s.light, i === lit && s.lightOn]} />)}
    </View>
  );
}

/** Only this small component re-renders at frame rate, and only while playing. */
function LiveTrace({ vertical, reducedMotion, active }: { vertical: boolean; reducedMotion: boolean; active: boolean }) {
  const [view, setView] = useState({ lit: 0, beat: -1 });
  useEffect(() => {
    const eng = engine;
    if (!eng || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      try {
        const st = eng.getState();
        const lit = traceIndex(st.beat, st.phase);
        setView(v => (v.lit === lit && v.beat === st.beat ? v : { lit, beat: st.beat }));
      } catch { /* keep last frame */ }
      timer = setTimeout(tick, 33);
    };
    tick();
    return () => { if (timer) clearTimeout(timer); };
  }, [active]);
  return <Trace lit={view.lit} vertical={vertical} reducedMotion={reducedMotion} beat={view.beat} />;
}

export function WiltglassScreen({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<InstrumentSettings>(DEFAULT_SETTINGS);
  const [state, setState] = useState<Pick<EngineState, 'running' | 'paused' | 'beat' | 'activeMs' | 'primaryCount' | 'underruns' | 'endReason'> & { lit: number }>({ running: false, paused: false, beat: -1, activeMs: 0, primaryCount: 0, underruns: 0, endReason: 'none', lit: 0 });
  const [reducedMotion, setReducedMotion] = useState(false);
  const [problem, setProblem] = useState('');
  const tapper = useRef(new TapTempo());
  const loaded = useRef(false);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    void (async () => {
      try { setSettings(await loadInstrumentSettings(await getDatabase())); } catch { /* defaults */ }
      loaded.current = true;
    })();
    return () => sub.remove();
  }, []);

  // Persist the last configuration (debounced by React batching; tiny row).
  useEffect(() => {
    if (!loaded.current) return;
    void (async () => { try { await saveInstrumentSettings(await getDatabase(), settings); } catch { /* non-fatal */ } })();
  }, [settings]);

  // Status (buttons, elapsed, counts) at 2 Hz; the trace polls on its own at 30 Hz.
  useEffect(() => {
    const eng = engine;
    if (!eng) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = '';
    let samples = 0, total = 0;
    let reported = false;
    const tick = () => {
      const t0 = Date.now();
      let st: EngineState;
      try {
        st = eng.getState();
      } catch (e) {
        if (!reported) { reported = true; console.info(`[everwilt] wiltglass getState failed: ${e instanceof Error ? e.message : String(e)}`); }
        timer = setTimeout(safeTick, 500);
        return;
      }
      if (samples < 60) { total += Date.now() - t0; if (++samples === 60) console.info(`[everwilt] wiltglass getState avg ${(total / 60).toFixed(2)} ms`); }
      const key = `${st.running}|${st.paused}|${Math.floor(st.activeMs / 1000)}|${st.primaryCount}|${st.endReason}`;
      if (key !== last) {
        last = key;
        setState({ running: st.running, paused: st.paused, beat: st.beat, activeMs: st.activeMs, primaryCount: st.primaryCount, underruns: st.underruns, endReason: st.endReason, lit: 0 });
      }
      timer = setTimeout(safeTick, 500);
    };
    // A render error must never stop the polling chain.
    const safeTick = () => { try { tick(); } catch (e) { console.info(`[everwilt] wiltglass tick failed: ${e instanceof Error ? e.message : String(e)}`); timer = setTimeout(safeTick, 500); } };
    safeTick();
    return () => { if (timer) clearTimeout(timer); };
  }, []);

  const apply = (next: InstrumentSettings) => {
    setSettings(next);
    if (!engine || !state.running) return;
    try {
      engine.setTempo(next.bpm);
      engine.setBeatsPerBar(next.beatsPerBar);
      engine.setPattern(rhythmPattern(next.rhythm));
      engine.setTone(next.tone);
      engine.setVolume(next.volume);
    } catch { setProblem('That setting could not be applied.'); }
  };

  const start = async () => {
    setProblem('');
    console.info('[everwilt] wiltglass start requested');
    try {
      await engine!.start({ bpm: settings.bpm, beatsPerBar: settings.beatsPerBar, pattern: rhythmPattern(settings.rhythm), tone: settings.tone, volume: settings.volume });
      console.info('[everwilt] wiltglass start resolved');
    } catch (e) {
      console.info(`[everwilt] wiltglass start failed: ${e instanceof Error ? e.message : String(e)}`);
      setProblem('The instrument could not start. Check that another app is not holding the audio.');
    }
  };

  if (!engineAvailable) {
    return <Card><Text style={ui.text}>The instrument engine is not available in this build.</Text><Action label="Back" onPress={onClose} /></Card>;
  }

  const bump = (d: number) => apply({ ...settings, bpm: clampBpm(settings.bpm + d) });
  const interrupted = !state.running && (state.endReason === 'audio-focus-lost' || state.endReason === 'audio-error');

  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>Digital Wiltglass</Text>
        <LiveTrace vertical={settings.traceOrientation === 'vertical'} reducedMotion={reducedMotion} active={state.running && !state.paused} />
        <View style={s.tempoRow}>
          <Action label="−10" a11yLabel="Tempo down 10" onPress={() => bump(-10)} />
          <Action label="−1" a11yLabel="Tempo down 1" onPress={() => bump(-1)} />
          <View accessibilityLabel={`Tempo ${settings.bpm} beats per minute`} style={s.bpmBox}><Text style={s.bpm}>{settings.bpm}</Text><Text style={ui.muted}>BPM</Text></View>
          <Action label="+1" a11yLabel="Tempo up 1" onPress={() => bump(1)} />
          <Action label="+10" a11yLabel="Tempo up 10" onPress={() => bump(10)} />
        </View>
        <View style={ui.actions}>
          <Action label="Tap" a11yLabel="Tap tempo" onPress={() => { const b = tapper.current.tap(Date.now()); if (b) apply({ ...settings, bpm: b }); }} />
          {!state.running ? <Action label="Start" onPress={() => void start()} /> : state.paused ? <Action label="Resume" onPress={() => engine!.resume()} /> : <Action label="Pause" onPress={() => engine!.pause()} />}
          <Action label="Stop" disabled={!state.running} onPress={() => engine!.stop()} />
        </View>
        <Text style={ui.text}>{`Elapsed ${formatElapsed(state.activeMs)}${state.paused ? ' (paused)' : ''}`}</Text>
        {interrupted ? <Text accessibilityRole="alert" style={ui.text}>Stopped because another app took the audio.</Text> : null}
        {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      </Card>
      <Card>
        <Text style={ui.heading}>Beat</Text>
        <View style={s.chips}>{Array.from({ length: 9 }, (_, n) => <Chip key={n} label={String(n)} a11y={n === 0 ? 'No accent' : `${n} beats per bar`} selected={settings.beatsPerBar === n} onPress={() => apply({ ...settings, beatsPerBar: n })} />)}</View>
        <Text style={ui.heading}>Rhythm</Text>
        <View style={s.chips}>{RHYTHMS.map(r => <Chip key={r.id} label={r.label} selected={settings.rhythm === r.id} onPress={() => apply({ ...settings, rhythm: r.id })} />)}</View>
        <Text style={ui.heading}>Tone</Text>
        <View style={s.chips}>{TONES.map(t => <Chip key={t} label={t[0].toUpperCase() + t.slice(1)} selected={settings.tone === t} onPress={() => apply({ ...settings, tone: t })} />)}</View>
        <Text style={ui.heading}>{`Volume ${Math.round(settings.volume * 100)}%`}</Text>
        <View style={ui.actions}>
          <Action label="Quieter" onPress={() => apply({ ...settings, volume: Math.max(0, Math.round((settings.volume - 0.1) * 10) / 10) })} />
          <Action label="Louder" onPress={() => apply({ ...settings, volume: Math.min(1, Math.round((settings.volume + 0.1) * 10) / 10) })} />
        </View>
        <Text style={ui.heading}>Trace</Text>
        <View style={s.chips}>
          <Chip label="Horizontal" selected={settings.traceOrientation === 'horizontal'} onPress={() => apply({ ...settings, traceOrientation: 'horizontal' })} />
          <Chip label="Vertical" selected={settings.traceOrientation === 'vertical'} onPress={() => apply({ ...settings, traceOrientation: 'vertical' })} />
        </View>
      </Card>
      <Text style={ui.muted}>{`Beats this session: ${state.primaryCount}. Audio underruns: ${state.underruns}. Preview: timing is sample-scheduled; output latency is not yet measured.`}</Text>
      <Action label="Back to dashboard" onPress={onClose} />
    </>
  );
}

const s = StyleSheet.create({
  trace: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: space.md, paddingHorizontal: space.xs },
  traceVertical: { flexDirection: 'column', height: 220, alignSelf: 'center' },
  traceReduced: { alignItems: 'center', paddingVertical: space.md },
  light: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.borderInteractive, backgroundColor: colors.bg },
  lightOn: { backgroundColor: colors.accent, borderColor: colors.accent2, borderWidth: 3 },
  tempoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xxs },
  bpmBox: { alignItems: 'center', minWidth: 72 },
  bpm: { color: colors.accent, ...font.stat },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipTextOn: { color: colors.onAccent },
});
