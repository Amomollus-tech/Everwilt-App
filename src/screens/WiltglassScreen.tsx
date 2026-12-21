import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, Image } from 'react-native';
import { getDatabase } from '../storage';
import { engine, engineAvailable, type EngineState } from '../wiltglass/engine';
import { clampBpm, DEFAULT_SETTINGS, formatElapsed, incompatibility, RHYTHMS, rhythmSpec, TONES, TRACE_LIGHTS, traceIndex, type InstrumentSettings } from '../wiltglass/model';
import { displayedSeconds, initialStopwatch, initialTap, stopwatchReset, stopwatchStart, stopwatchStop, stopwatchTick, tap as tapTempo, type StopwatchState } from '../wiltglass/timing';
import { loadInstrumentSettings, saveInstrumentSettings } from '../wiltglass/store';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui, SectionHeading, ChoiceChip } from '../ui/components';
import { PracticeControls } from './PracticeControls';
import { loadPractice } from '../practice';
import { WiltglassPresets } from './WiltglassPresets';

/** Monotonic milliseconds for tap tempo and the stopwatch (never wall-clock time). */
const mono = () => globalThis.performance?.now?.() ?? Date.now();

function endReasonMessage(reason: string): string | null {
  switch (reason) {
    case 'audio-focus-lost': return 'Stopped because another app took the audio.';
    case 'audio-focus-paused': return 'Paused because another app needed the audio for a moment. Press Resume when ready.';
    case 'audio-focus-denied': return 'Another app is using the audio, so the instrument did not start.';
    case 'audio-error': case 'audio-stalled': return 'Stopped because the audio output stopped responding.';
    case 'audio-unavailable': return 'Audio output is not available right now.';
    case 'call': return 'Paused for a call. Press Resume when ready.';
    case 'call-active': return "The instrument can't start during a call.";
    default: return null;
  }
}

/** ChatGPT C13 art: R0–R7 rhythm glyphs (display only) and the trace pearls. */
const RHYTHM_GLYPHS: Record<string, number> = {
  R0: require('../../assets/everwilt/rhythm/r0.png'), R1: require('../../assets/everwilt/rhythm/r1.png'),
  R2: require('../../assets/everwilt/rhythm/r2.png'), R3: require('../../assets/everwilt/rhythm/r3.png'),
  R4: require('../../assets/everwilt/rhythm/r4.png'), R5: require('../../assets/everwilt/rhythm/r5.png'),
  R6: require('../../assets/everwilt/rhythm/r6.png'), R7: require('../../assets/everwilt/rhythm/r7.png'),
};
const PEARL_OFF = require('../../assets/everwilt/trace/pearl-off.png');
const PEARL_LIT = require('../../assets/everwilt/trace/pearl-lit.png');

export function Trace({ lit, vertical, reducedMotion, beat }: { lit: number; vertical: boolean; reducedMotion: boolean; beat: number }) {
  if (reducedMotion) {
    return <View accessibilityLabel="Beat indicator" style={s.traceReduced}><Text style={s.bpm}>{beat >= 0 ? `Beat ${beat + 1}` : 'Ready'}</Text></View>;
  }
  return (
    <View accessibilityLabel="Seven-light beat trace" style={[s.trace, vertical && s.traceVertical]}>
      {Array.from({ length: TRACE_LIGHTS }, (_, i) => <Image key={i} source={i === lit ? PEARL_LIT : PEARL_OFF} style={s.light} accessible={false} importantForAccessibility="no" fadeDuration={0} />)}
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
  // C13: all lights dark when not playing (no frozen last frame).
  return <Trace lit={active ? view.lit : -1} vertical={vertical} reducedMotion={reducedMotion} beat={active ? view.beat : -1} />;
}

export function WiltglassScreen({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<InstrumentSettings>(DEFAULT_SETTINGS);
  const [state, setState] = useState<Pick<EngineState, 'running' | 'paused' | 'beat' | 'activeMs' | 'primaryCount' | 'subdivisionCount' | 'underruns' | 'endReason'>>({ running: false, paused: false, beat: -1, activeMs: 0, primaryCount: 0, subdivisionCount: 0, underruns: 0, endReason: 'none' });
  const [reducedMotion, setReducedMotion] = useState(false);
  const [problem, setProblem] = useState('');
  const tapper = useRef(initialTap());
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
      const key = `${st.running}|${st.paused}|${Math.floor(st.activeMs / 1000)}|${st.primaryCount}|${st.subdivisionCount}|${st.endReason}`;
      if (key !== last) {
        last = key;
        setState({ running: st.running, paused: st.paused, beat: st.beat, activeMs: st.activeMs, primaryCount: st.primaryCount, subdivisionCount: st.subdivisionCount, underruns: st.underruns, endReason: st.endReason });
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
      const r = rhythmSpec(next.rhythm);
      engine.setTempo(next.bpm);
      engine.setRhythm(r.pattern, r.cycleBeats, next.beatsPerBar);
      engine.setTone(next.tone);
      engine.setVolume(next.volume);
    } catch { setProblem('That setting could not be applied.'); }
  };

  const start = async () => {
    setProblem('');
    console.info('[everwilt] wiltglass start requested');
    try {
      const r = rhythmSpec(settings.rhythm);
      const p = await loadPractice(await getDatabase());
      await engine!.start({ bpm: settings.bpm, beatsPerBar: settings.beatsPerBar, pattern: r.pattern, cycleBeats: r.cycleBeats, tone: settings.tone, volume: settings.volume, mix: p.on });
      console.info('[everwilt] wiltglass start resolved');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.info(`[everwilt] wiltglass start failed: ${msg}`);
      setProblem(endReasonMessage(msg.includes('audio-focus-denied') ? 'audio-focus-denied' : msg.includes('audio-unavailable') ? 'audio-unavailable' : msg.includes('call-active') ? 'call-active' : '') ?? 'The instrument could not start.');
    }
  };

  const resume = () => {
    setProblem('');
    try { engine!.resume(); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setProblem(endReasonMessage(msg.includes('audio-focus-denied') ? 'audio-focus-denied' : '') ?? 'The instrument could not resume.');
    }
  };

  const onTap = () => {
    try {
      tapper.current = tapTempo(tapper.current, mono());
      if (tapper.current.bpm !== null) apply({ ...settings, bpm: tapper.current.bpm });
    } catch { tapper.current = initialTap(); }
  };

  if (!engineAvailable) {
    return <Card><Text style={ui.text}>The instrument engine is not available in this build.</Text><Action label="Back" onPress={onClose} /></Card>;
  }

  const bump = (d: number) => apply({ ...settings, bpm: clampBpm(settings.bpm + d) });
  const notice = endReasonMessage(state.endReason);

  return (
    <>
      <Card ornate>
        <SectionHeading>Digital Wiltglass</SectionHeading>
        <LiveTrace vertical={settings.traceOrientation === 'vertical'} reducedMotion={reducedMotion} active={state.running && !state.paused} />
        <View style={s.tempoRow}>
          <Action label="−10" a11yLabel="Tempo down 10" onPress={() => bump(-10)} />
          <Action label="−1" a11yLabel="Tempo down 1" onPress={() => bump(-1)} />
          <View accessible accessibilityRole="text" accessibilityLabel={`Tempo ${settings.bpm} beats per minute`} style={s.bpmBox}><Text style={s.bpm}>{settings.bpm}</Text><Text style={ui.muted}>BPM</Text></View>
          <Action label="+1" a11yLabel="Tempo up 1" onPress={() => bump(1)} />
          <Action label="+10" a11yLabel="Tempo up 10" onPress={() => bump(10)} />
        </View>
        <View style={ui.actions}>
          <Action label="Tap" a11yLabel="Tap tempo" onPress={onTap} />
          {!state.running ? <Action label="Start" onPress={() => void start()} /> : state.paused ? <Action label="Resume" onPress={resume} /> : <Action label="Pause" onPress={() => engine!.pause()} />}
          <Action label="Stop" disabled={!state.running} onPress={() => engine!.stop()} />
        </View>
        <Text style={ui.text}>{`Elapsed ${formatElapsed(state.activeMs)}${state.paused ? ' (paused)' : ''}`}</Text>
        {notice && !problem && (!state.running || state.paused) ? <Text accessibilityRole="alert" style={ui.text}>{notice}</Text> : null}
        {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      </Card>
      <Card ornate>
        <SectionHeading>Beat</SectionHeading>
        <View style={s.chips}>{Array.from({ length: 9 }, (_, n) => {
          const off = incompatibility(settings.rhythm, n) !== null;
          return <ChoiceChip key={n} label={String(n)} a11yLabel={`${n === 0 ? 'No accent' : `${n} beats per bar`}${off ? ', unavailable with the quarter triplet' : ''}`} selected={settings.beatsPerBar === n} disabled={off} onPress={() => apply({ ...settings, beatsPerBar: n })} />;
        })}</View>
        <SectionHeading>Rhythm</SectionHeading>
        <View style={s.chips}>{RHYTHMS.map(r => {
          const off = incompatibility(r.id, settings.beatsPerBar) !== null;
          return <ChoiceChip key={r.id} icon={RHYTHM_GLYPHS[r.id]} label={r.label} a11yLabel={`${r.label}${off ? ', unavailable with an odd number of beats' : ''}`} selected={settings.rhythm === r.id} disabled={off} onPress={() => apply({ ...settings, rhythm: r.id })} />;
        })}</View>
        {incompatibility('R7', settings.beatsPerBar) ? <Text style={ui.muted}>{incompatibility('R7', settings.beatsPerBar)}</Text> : null}
        <SectionHeading>Tone</SectionHeading>
        <View style={s.chips}>{TONES.map(t => <ChoiceChip key={t} label={t[0].toUpperCase() + t.slice(1)} selected={settings.tone === t} onPress={() => apply({ ...settings, tone: t })} />)}</View>
        <SectionHeading>{`Volume ${Math.round(settings.volume * 100)}%`}</SectionHeading>
        <View style={ui.actions}>
          <Action label="Quieter" onPress={() => apply({ ...settings, volume: Math.max(0, Math.round((settings.volume - 0.1) * 10) / 10) })} />
          <Action label="Louder" onPress={() => apply({ ...settings, volume: Math.min(1, Math.round((settings.volume + 0.1) * 10) / 10) })} />
        </View>
        <PracticeControls />
        <SectionHeading>Trace</SectionHeading>
        <View style={s.chips}>
          <ChoiceChip label="Horizontal" selected={settings.traceOrientation === 'horizontal'} onPress={() => apply({ ...settings, traceOrientation: 'horizontal' })} />
          <ChoiceChip label="Vertical" selected={settings.traceOrientation === 'vertical'} onPress={() => apply({ ...settings, traceOrientation: 'vertical' })} />
        </View>
      </Card>
      <WiltglassPresets settings={settings} playing={state.running} onUse={next => apply(next)} />
      <Stopwatch />
      <Text style={ui.muted}>{`Beats this session: ${state.primaryCount}. Sounds played: ${state.primaryCount + state.subdivisionCount}. Audio underruns: ${state.underruns}. Preview: timing is sample-scheduled; output latency is not yet measured. Rhythm sound on silent first beats is not yet checked against the hardware.`}</Text>
      <Action label="Back to dashboard" onPress={onClose} />
    </>
  );
}

/** DM110-style stopwatch: independent of the metronome, monotonic, stops at 1:59:59. */
function Stopwatch() {
  const [sw, setSw] = useState<StopwatchState>(initialStopwatch());
  const [, setFrame] = useState(0);
  useEffect(() => {
    if (sw.phase !== 'running') return;
    const id = setInterval(() => {
      setSw(cur => { const next = stopwatchTick(cur, mono()); return next === cur ? cur : next; });
      setFrame(f => f + 1);
    }, 250);
    return () => clearInterval(id);
  }, [sw.phase]);
  const secs = displayedSeconds(sw, mono());
  const running = sw.phase === 'running';
  return (
    <Card ornate>
      <SectionHeading>Stopwatch</SectionHeading>
      <Text accessibilityLabel={`Stopwatch ${formatElapsed(secs * 1000)}${sw.phase === 'stopped' ? ', reached the limit' : ''}`} style={s.bpm}>{formatElapsed(secs * 1000)}</Text>
      {sw.phase === 'stopped' ? <Text style={ui.muted}>Stopped at the 1:59:59 limit.</Text> : null}
      <View style={ui.actions}>
        <Action label={running ? 'Stop timing' : 'Start timing'} a11yLabel={running ? 'Stop stopwatch' : 'Start stopwatch'} onPress={() => setSw(cur => (cur.phase === 'running' ? stopwatchStop(cur, mono()) : stopwatchStart(cur, mono())))} />
        <Action label="Reset" a11yLabel="Reset stopwatch" disabled={sw.phase === 'idle'} onPress={() => setSw(cur => stopwatchReset(cur, mono()))} />
      </View>
    </Card>
  );
}

const s = StyleSheet.create({
  trace: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: space.md, paddingHorizontal: space.xs },
  traceVertical: { flexDirection: 'column', height: 220, alignSelf: 'center' },
  traceReduced: { alignItems: 'center', paddingVertical: space.md },
  light: { width: 22, height: 22 },
  tempoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xxs },
  bpmBox: { alignItems: 'center', minWidth: 72 },
  bpm: { color: colors.accent, ...font.stat },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipTextOn: { color: colors.onAccent },
  chipOff: { borderStyle: 'dashed', opacity: 0.55 },
  chipTextOff: { color: colors.muted },
});
