import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, Image } from 'react-native';
import { getDatabase } from '../storage';
import { engine, engineAvailable, type EngineState } from '../wiltglass/engine';
import { ACCENT_MAX, ACCENT_MIN, beatView, clampBpm, DEFAULT_SETTINGS, formatElapsed, incompatibility, RHYTHMS, rhythmSpec, TONE_LABELS, TONES, type BeatView, type InstrumentSettings, type Tone } from '../wiltglass/model';
import { displayedSeconds, initialStopwatch, initialTap, stopwatchReset, stopwatchStart, stopwatchStop, stopwatchTick, tap as tapTempo, type StopwatchState } from '../wiltglass/timing';
import { loadInstrumentSettings, saveInstrumentSettings } from '../wiltglass/store';
import { colors, font, minTouch, radius, shell, space } from '../theme';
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
    case 'music-focus-lost': return 'Paused because another app took the audio from your music. Press Resume when ready.';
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

/**
 * Beat indicator (C16 fix). One pearl per beat in the bar, the accent pearl larger, the current
 * beat lit; dots under it are the rhythm's onsets inside this beat, lit as they are heard. Driven
 * by the engine's playback head, so it follows tempo and rhythm changes. Discrete changes only,
 * so it stays on with reduced motion (it's the timing display, not decoration).
 */
export function Trace({ v, vertical }: { v: BeatView; vertical: boolean }) {
  const label = v.lit >= 0 && v.accented ? `Beat ${v.lit + 1} of ${v.pearls}` : 'Beat indicator';
  return (
    <View accessibilityLabel={label} style={s.traceWrap}>
      <View style={[s.trace, vertical && s.traceVertical]}>
        {Array.from({ length: v.pearls }, (_, i) => {
          const size = v.accented && i === 0 ? 32 : 24;
          return <Image key={i} source={i === v.lit ? PEARL_LIT : PEARL_OFF} style={{ width: size, height: size }} accessible={false} importantForAccessibility="no" fadeDuration={0} />;
        })}
      </View>
      <View style={s.subs}>
        {Array.from({ length: Math.max(v.subs, 1) }, (_, i) => (
          <View key={i} style={[s.subDot, v.subs > 0 && i <= v.sub && v.sub >= 0 && (i === v.sub ? s.subDotNow : s.subDotDone), v.subs === 0 && s.subDotHidden]} />
        ))}
      </View>
    </View>
  );
}

/** Only this small component re-renders at frame rate, and only while playing. */
function LiveTrace({ vertical, active, beatsPerBar, rhythm }: { vertical: boolean; active: boolean; beatsPerBar: number; rhythm: InstrumentSettings['rhythm'] }) {
  const [pos, setPos] = useState({ beat: -1, phase: 0, bpb: beatsPerBar });
  useEffect(() => {
    const eng = engine;
    if (!eng || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      try {
        const st = eng.getState();
        // The engine's own beats-per-bar (applied at its cycle boundary), so pearls match the accent heard.
        setPos({ beat: st.beat, phase: st.phase, bpb: st.beatsPerBar ?? beatsPerBar });
      } catch { /* keep last frame */ }
      timer = setTimeout(tick, 33);
    };
    tick();
    return () => { if (timer) clearTimeout(timer); };
  }, [active, beatsPerBar]);
  const r = rhythmSpec(rhythm);
  // C13: all lights dark when not playing (no frozen last frame).
  const v = beatView(active ? pos.beat : -1, pos.phase, active ? pos.bpb : beatsPerBar, r.pattern, r.cycleBeats);
  return <Trace v={v} vertical={vertical} />;
}

export function WiltglassScreen({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<InstrumentSettings>(DEFAULT_SETTINGS);
  const [state, setState] = useState<Pick<EngineState, 'running' | 'paused' | 'beat' | 'activeMs' | 'primaryCount' | 'subdivisionCount' | 'underruns' | 'endReason'>>({ running: false, paused: false, beat: -1, activeMs: 0, primaryCount: 0, subdivisionCount: 0, underruns: 0, endReason: 'none' });
  const [problem, setProblem] = useState('');
  const tapper = useRef(initialTap());
  const loaded = useRef(false);

  useEffect(() => {
    void (async () => {
      try { setSettings(await loadInstrumentSettings(await getDatabase())); } catch { /* defaults */ }
      loaded.current = true;
    })();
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
      engine.setAccent(next.accentTone, next.accentLevel);
      engine.setVolume(next.volume);
    } catch { setProblem('That setting could not be applied.'); }
  };

  const start = async () => {
    setProblem('');
    console.info('[everwilt] wiltglass start requested');
    try {
      const r = rhythmSpec(settings.rhythm);
      const p = await loadPractice(await getDatabase());
      await engine!.start({ bpm: settings.bpm, beatsPerBar: settings.beatsPerBar, pattern: r.pattern, cycleBeats: r.cycleBeats, tone: settings.tone, accentTone: settings.accentTone, accentLevel: settings.accentLevel, volume: settings.volume, mix: p.on });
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
      const code = ['audio-focus-denied', 'call-active', 'audio-unavailable'].find(c => msg.includes(c)) ?? '';
      setProblem(endReasonMessage(code) ?? 'The instrument could not resume.');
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
  const tenth = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v * 10) / 10));
  const preview = (t: Tone, accent: boolean) => {
    setProblem('');
    // C20 #3: a muted preview or one the engine refuses (it is playing or paused; the screen's
    // state can lag the engine by up to half a second) says why instead of failing silently.
    if (settings.volume <= 0) { setProblem('Volume is muted. Turn it up to hear a preview.'); return; }
    try {
      if (!engine!.preview(t, accent, settings.accentLevel, settings.volume)) setProblem('Stop the instrument to preview sounds.');
    } catch { setProblem('The sound could not be previewed. Audio output is not available right now.'); }
  };
  const live = state.running;
  const notice = endReasonMessage(state.endReason);

  return (
    <>
      <Card ornate>
        <SectionHeading>Digital Wiltglass</SectionHeading>
        <LiveTrace vertical={settings.traceOrientation === 'vertical'} active={state.running && !state.paused} beatsPerBar={settings.beatsPerBar} rhythm={settings.rhythm} />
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
        <SectionHeading>{'Beat & subdivision sound'}</SectionHeading>
        <Text style={ui.muted}>Used for regular beats and subdivisions. The first beat of an accented bar uses the accent sound instead.</Text>
        <View style={s.chips}>{TONES.map(t => <ChoiceChip key={t} label={TONE_LABELS[t]} a11yLabel={`Beat sound ${TONE_LABELS[t]}`} selected={settings.tone === t} onPress={() => apply({ ...settings, tone: t })} />)}</View>
        <View style={ui.actions}>
          <Action label="Preview beat sound" disabled={live} onPress={() => preview(settings.tone, false)} />
        </View>
        <SectionHeading>Accent sound</SectionHeading>
        <Text style={ui.muted}>{settings.beatsPerBar === 0 ? 'No accent in this beat mode. Your accent settings are saved for later, and you can still preview them.' : 'Plays on the first beat of each bar.'}</Text>
        <View style={s.chips}>{TONES.map(t => <ChoiceChip key={t} label={TONE_LABELS[t]} a11yLabel={`Accent sound ${TONE_LABELS[t]}`} selected={settings.accentTone === t} onPress={() => apply({ ...settings, accentTone: t })} />)}</View>
        <SectionHeading>{`Accent intensity ${Math.round(settings.accentLevel * 100)}%`}</SectionHeading>
        <View style={ui.actions}>
          <Action label="Softer" a11yLabel="Accent softer" disabled={settings.accentLevel <= ACCENT_MIN} onPress={() => apply({ ...settings, accentLevel: tenth(settings.accentLevel - 0.1, ACCENT_MIN, ACCENT_MAX) })} />
          <Action label="Stronger" a11yLabel="Accent stronger" disabled={settings.accentLevel >= ACCENT_MAX} onPress={() => apply({ ...settings, accentLevel: tenth(settings.accentLevel + 0.1, ACCENT_MIN, ACCENT_MAX) })} />
          <Action label="Preview accent" disabled={live} onPress={() => preview(settings.accentTone, true)} />
        </View>
        {live ? <Text style={ui.muted}>{state.paused ? 'Paused. Sound changes are heard after you resume. Stop the instrument to preview a sound.' : 'Sound changes apply from the next beat or accent. Stop the instrument to preview a sound.'}</Text> : null}
        <SectionHeading>{`Volume ${Math.round(settings.volume * 100)}%`}</SectionHeading>
        <View style={ui.actions}>
          <Action label="Quieter" a11yLabel="Volume quieter" disabled={settings.volume <= 0} onPress={() => apply({ ...settings, volume: tenth(settings.volume - 0.1, 0, 1) })} />
          <Action label="Louder" a11yLabel="Volume louder" disabled={settings.volume >= 1} onPress={() => apply({ ...settings, volume: tenth(settings.volume + 0.1, 0, 1) })} />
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
  traceVertical: { flexDirection: 'column', alignSelf: 'center', gap: space.sm },
  // The pearls were drawn to glow on dark glass, so the indicator keeps the dark frame on the paper page.
  traceWrap: { alignItems: 'stretch', backgroundColor: shell.outer, borderRadius: radius.md },
  subs: { flexDirection: 'row', justifyContent: 'center', gap: space.xs, paddingBottom: space.sm, minHeight: 18 },
  subDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: shell.muted },
  subDotDone: { backgroundColor: shell.muted },
  subDotNow: { backgroundColor: shell.accent, borderColor: shell.accent },
  subDotHidden: { opacity: 0 },
  light: { width: 22, height: 22 },
  tempoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xxs },
  bpmBox: { alignItems: 'center', minWidth: 72 },
  bpm: { color: colors.accent, ...font.stat },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive, backgroundColor: colors.panel },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipTextOn: { color: colors.onAccent },
  chipOff: { borderStyle: 'dashed', opacity: 0.55 },
  chipTextOff: { color: colors.muted },
});
