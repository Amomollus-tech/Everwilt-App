import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Image, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { getDatabase } from '../storage';
import { engine, engineAvailable } from '../wiltglass/engine';
import { ACCENT_MAX, ACCENT_MIN, clampBpm, DEFAULT_SETTINGS, formatElapsed, incompatibility, MAX_BEATS, RHYTHM_LABELS, RHYTHMS, rhythmSpec, TONE_LABELS, TONES, type InstrumentSettings, type Tone } from '../wiltglass/model';
import { displayedSeconds, initialStopwatch, initialTap, stopwatchReset, stopwatchStart, stopwatchStop, stopwatchTick, tap as tapTempo, type StopwatchState } from '../wiltglass/timing';
import { beatInBar, clockTenths, DISPLAY_DELAY_MS, litRange, neighbour, RESYNC_MS, RHYTHM_SHORT, strikeRange, timeSignature, TIMER_MAX_MINUTES, TIMER_MINUTES } from '../wiltglass/instrument';
import { BUTTONS, fitFrame, FRAME, OPAL_CELL, OPALS, READOUT, type Box, type ButtonId } from '../wiltglass/layout';
import { cleanLightOffset, LIGHT_MAX_MS, LIGHT_STEP_MS, loadLightOffset, saveLightOffset } from '../wiltglass/lightTiming';
import { listPresets } from '../wiltglass/presets';
import { loadInstrumentSettings, saveInstrumentSettings } from '../wiltglass/store';
import { space } from '../theme';
import { Action, ChoiceChip, SectionHeading, styles as ui } from '../ui/components';
import { PracticeControls } from './PracticeControls';
import { loadPractice } from '../practice';
import { WiltglassPanel } from './WiltglassPanel';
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
    case 'timer-done': return 'Time is up. The instrument stopped.';
    default: return null;
  }
}

/** ChatGPT C13 rhythm glyphs (display only). */
const RHYTHM_GLYPHS: Record<string, number> = {
  R0: require('../../assets/everwilt/rhythm/r0.png'), R1: require('../../assets/everwilt/rhythm/r1.png'),
  R2: require('../../assets/everwilt/rhythm/r2.png'), R3: require('../../assets/everwilt/rhythm/r3.png'),
  R4: require('../../assets/everwilt/rhythm/r4.png'), R5: require('../../assets/everwilt/rhythm/r5.png'),
  R6: require('../../assets/everwilt/rhythm/r6.png'), R7: require('../../assets/everwilt/rhythm/r7.png'),
};
/** Layers of the owner-approved Striga design (scripts/wiltglass_art.py). */
const INSTRUMENT = require('../../assets/everwilt/wiltglass/instrument.webp');
const LIT = [
  require('../../assets/everwilt/wiltglass/opal-1.png'), require('../../assets/everwilt/wiltglass/opal-2.png'),
  require('../../assets/everwilt/wiltglass/opal-3.png'), require('../../assets/everwilt/wiltglass/opal-4.png'),
  require('../../assets/everwilt/wiltglass/opal-5.png'), require('../../assets/everwilt/wiltglass/opal-6.png'),
  require('../../assets/everwilt/wiltglass/opal-7.png'),
];
const INK = '#FBD3A2';
export const WILTGLASS_BACKDROP = '#170005';

const place = (b: Box, k: number) => ({ position: 'absolute' as const, left: b.x * k, top: b.y * k, width: b.w * k, height: b.h * k });

/** One line of instrument lettering, sized to its place on the glass (the label carries it for screen readers). */
function Readout({ box, k, size, label, glow, children }: { box: Box; k: number; size: number; label?: string; glow?: boolean; children: string }) {
  // Android clips lettering to its own box, and an italic leans past its measured width. So the text
  // spans the whole box, in a line much taller than the letters, centred on the drawn place.
  const h = size * 1.6;
  const room = { ...box, y: box.y + box.h / 2 - h / 2, h };
  return (
    <View pointerEvents="none" style={place(room, k)} accessible={!!label} accessibilityLabel={label} importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}>
      <Text allowFontScaling={false} style={[s.ink, { fontSize: size * k, lineHeight: h * k }, glow && s.glow]}>{children}</Text>
    </View>
  );
}

const LIT_RANGES = OPALS.map((_, i) => litRange(OPALS.length - 1 - i));
const STRIKE_TOP = strikeRange(true), STRIKE_BOTTOM = strikeRange(false);
/** One stretch of the opal animation; it is renewed before it runs out. */
const RUN_MS = 20_000;

/**
 * The seven opals, the beats of the bar and the running clock. Only this re-renders while playing.
 *
 * The engine's playback position is the only clock. The opals run as a native animation that is started
 * at that position and re-aimed whenever it strays, so busy JavaScript can't make them late; they run
 * ahead by the time a frame takes to appear, plus the owner's own adjustment. It is the timing display,
 * not decoration, so it stays on with reduced motion.
 */
function LiveGlass({ k, active, activeMs, settings, offsetMs }: { k: number; active: boolean; activeMs: number; settings: InstrumentSettings; offsetMs: number }) {
  const [live, setLive] = useState({ on: false, at: -1, bars: settings.beatsPerBar, tenths: 0 });
  const journey = useRef(new Animated.Value(0)).current;
  const [lights] = useState(() => {
    const x = Animated.modulo(journey, 2);
    return { opacity: LIT_RANGES.map(r => x.interpolate(r)), top: x.interpolate(STRIKE_TOP), bottom: x.interpolate(STRIKE_BOTTOM) };
  });
  useEffect(() => {
    const eng = engine;
    if (!eng || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let run: { from: number; at: number; rate: number } | null = null;
    const tick = () => {
      try {
        const st = eng.getState();
        const now = mono();
        const rate = (st.bpm ?? 120) / 60_000; // beats per millisecond
        const on = st.beat >= 0;
        // Where the lights should be for a frame asked for now.
        const aim = st.beat + st.phase + rate * (DISPLAY_DELAY_MS + offsetMs);
        if (on) {
          const off = run ? Math.abs(aim - (run.from + (now - run.at) * run.rate)) / rate : Infinity;
          if (!run || run.rate !== rate || off > RESYNC_MS || now - run.at > RUN_MS * 0.8) {
            run = { from: aim, at: now, rate };
            const from = ((aim % 2) + 2) % 2;
            journey.setValue(from);
            Animated.timing(journey, { toValue: from + RUN_MS * rate, duration: RUN_MS, easing: Easing.linear, useNativeDriver: true, isInteraction: false }).start();
          }
        }
        // The bar being heard, not the one already scheduled, so dots and accent agree after a change.
        const bars = st.heardBeatsPerBar ?? st.beatsPerBar ?? 0;
        const next = { on, at: on ? beatInBar(Math.max(0, Math.floor(aim)), bars) : -1, bars, tenths: Math.floor(st.activeMs / 100) };
        setLive(p => (p.on === next.on && p.at === next.at && p.bars === next.bars && p.tenths === next.tenths ? p : next));
      } catch { /* keep the last frame */ }
      timer = setTimeout(tick, 25);
    };
    tick();
    return () => { if (timer) clearTimeout(timer); journey.stopAnimation(); };
  }, [active, offsetMs, journey]);
  const on = active && live.on;
  const at = active ? live.at : -1;
  const bars = active ? live.bars : settings.beatsPerBar;
  const ms = active ? live.tenths * 100 : activeMs;
  const dot = 8 * k;
  return (
    <>
      <View pointerEvents="none" style={StyleSheet.absoluteFill} accessible accessibilityRole="image" accessibilityLabel={at >= 0 ? `Beat ${at + 1} of ${bars}` : 'Beat indicator'}>
        <View style={[StyleSheet.absoluteFill, { opacity: on ? 1 : 0 }]}>
          {OPALS.map(([x, y], i) => (
            <Animated.Image key={i} source={LIT[i]} fadeDuration={0} accessible={false} importantForAccessibility="no"
              style={{ position: 'absolute', left: (x - OPAL_CELL / 2) * k, top: (y - OPAL_CELL / 2) * k, width: OPAL_CELL * k, height: OPAL_CELL * k, opacity: lights.opacity[i], transform: [{ scale: i === 0 ? lights.top : i === OPALS.length - 1 ? lights.bottom : 1 }] }} />
          ))}
        </View>
        <View style={[place(READOUT.beatDots, k), s.dots, { gap: 4 * k }]}>
          {Array.from({ length: bars }, (_, i) => (
            <View key={i} style={[{ width: dot, height: dot, borderRadius: dot }, s.dot, i === at && s.dotOn, i === at && { transform: [{ scale: i === 0 ? 1.7 : 1.35 }] }]} />
          ))}
        </View>
      </View>
      <Readout box={READOUT.elapsed} k={k} size={44} label={`Elapsed ${formatElapsed(ms)}`}>{clockTenths(ms)}</Readout>
    </>
  );
}

type PanelId = 'pulse' | 'beat' | 'rhythm' | 'timer' | 'sound' | 'volume' | 'presets' | 'settings' | 'lights';

/** What each control does, after the approved research folio. */
const ABOUT: Record<PanelId, { title: string; about: string }> = {
  pulse: { title: 'Pulse', about: 'Sets the pulse rate, from 30 to 250 beats per minute. On the instrument, hold − or + to move faster.' },
  beat: { title: 'Beat', about: 'Orders the pulses into bars. The first beat of each bar takes the accent sound.' },
  rhythm: { title: 'Rhythm', about: 'Chooses the pattern of strikes inside each beat.' },
  timer: { title: 'Measured time', about: 'Set how long the instrument plays before it stops itself, or run the separate stopwatch.' },
  sound: { title: 'Sound', about: 'Chooses the voice of the pulse and of its accent.' },
  volume: { title: 'Volume', about: 'Sets how loud the instrument is.' },
  presets: { title: 'Presets', about: 'Keep the settings you use often. ◀◀ and ▶▶ on the instrument step through them.' },
  settings: { title: 'Settings', about: 'Stop, reset, light timing and technical details.' },
  lights: { title: 'Light timing', about: 'The top and bottom opals should swell as each beat sounds. If they trail it, press Earlier.' },
};

export function WiltglassScreen({ onClose, covered = false }: { onClose: () => void; covered?: boolean }) {
  const [settings, setSettings] = useState<InstrumentSettings>(DEFAULT_SETTINGS);
  const [state, setState] = useState({ running: false, paused: false, activeMs: 0, primaryCount: 0, subdivisionCount: 0, underruns: 0, endReason: 'none', limitMs: 0, delayMs: -1 });
  const [lightMs, setLightMs] = useState(0);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [hidden, setHidden] = useState('');
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [sw, setSw] = useState<StopwatchState>(initialStopwatch());
  const tapper = useRef(initialTap());
  const presetId = useRef<string | null>(null);
  const lastVolume = useRef(DEFAULT_SETTINGS.volume);
  // The newest settings, for held buttons and quick taps that outrun a render.
  const latest = useRef(settings);
  const save = useRef<{ timer: ReturnType<typeof setTimeout> | null; due: boolean }>({ timer: null, due: false });
  const touched = useRef(false);

  const flush = useCallback(() => {
    if (save.current.timer) { clearTimeout(save.current.timer); save.current.timer = null; }
    if (!save.current.due) return;
    save.current.due = false;
    const s0 = latest.current;
    void (async () => { try { await saveInstrumentSettings(await getDatabase(), s0); } catch { /* non-fatal */ } })();
  }, []);

  useEffect(() => {
    void (async () => {
      try { setLightMs(await loadLightOffset(await getDatabase())); } catch { /* no adjustment */ }
      try {
        const saved = await loadInstrumentSettings(await getDatabase());
        if (!touched.current) { latest.current = saved; setSettings(saved); }
      } catch { /* defaults */ }
    })();
    return flush; // leaving within the save delay must not lose the last change
  }, [flush]);

  // Back closes an open leaf first. Never while the lock covers the screen.
  useEffect(() => {
    if (!panel || covered) return;
    const h = BackHandler.addEventListener('hardwareBackPress', () => { setPanel(null); return true; });
    return () => h.remove();
  }, [panel, covered]);

  const poll = useCallback((): void => {
    if (!engine) return;
    const st = engine.getState();
    const next = { running: st.running, paused: st.paused, activeMs: st.activeMs, primaryCount: st.primaryCount, subdivisionCount: st.subdivisionCount, underruns: st.underruns, endReason: st.endReason, limitMs: st.limitMs ?? 0, delayMs: st.outputDelayMs ?? -1 };
    setState(p => (p.running === next.running && p.paused === next.paused && p.endReason === next.endReason && p.limitMs === next.limitMs && Math.floor(p.activeMs / 1000) === Math.floor(next.activeMs / 1000) ? p : next));
  }, []);

  // Buttons and messages at 2 Hz; the glass polls on its own while playing.
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let samples = 0, total = 0, reported = false;
    const tick = () => {
      const t0 = mono();
      try {
        poll();
        if (samples < 60) { total += mono() - t0; if (++samples === 60) console.info(`[everwilt] wiltglass getState avg ${(total / 60).toFixed(2)} ms`); }
      } catch (e) {
        if (!reported) { reported = true; console.info(`[everwilt] wiltglass getState failed: ${e instanceof Error ? e.message : String(e)}`); }
      }
      timer = setTimeout(tick, 500);
    };
    tick();
    return () => { if (timer) clearTimeout(timer); };
  }, [poll]);
  const refresh = () => { try { poll(); } catch { /* the 2 Hz poll retries */ } };

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(''), 3000);
    return () => clearTimeout(t);
  }, [note]);

  // Stopwatch: independent of the instrument, monotonic, stops at 1:59:59, runs with its leaf closed.
  useEffect(() => {
    if (sw.phase !== 'running') return;
    const id = setInterval(() => setSw(cur => stopwatchTick(cur, mono())), 1000);
    return () => clearInterval(id);
  }, [sw.phase]);

  const apply = (next: InstrumentSettings) => {
    touched.current = true;
    latest.current = next;
    setSettings(next);
    save.current.due = true;
    if (save.current.timer) clearTimeout(save.current.timer);
    save.current.timer = setTimeout(flush, 400);
    if (!engine) return;
    try {
      if (!engine.getState().running) return;
      const r = rhythmSpec(next.rhythm);
      engine.setTempo(next.bpm);
      engine.setRhythm(r.pattern, r.cycleBeats, next.beatsPerBar);
      engine.setTone(next.tone);
      engine.setAccent(next.accentTone, next.accentLevel);
      engine.setVolume(next.volume);
    } catch { setProblem('That setting could not be applied.'); }
  };
  const change = (patch: Partial<InstrumentSettings>) => apply({ ...latest.current, ...patch });
  const bump = (d: number) => change({ bpm: clampBpm(latest.current.bpm + d) });

  // − and +: one step per press; held, they keep stepping, faster after a while.
  const hold = useRef<ReturnType<typeof setInterval> | null>(null);
  const release = () => { if (hold.current) { clearInterval(hold.current); hold.current = null; } };
  const holdBump = (d: number) => {
    release();
    let n = 0;
    hold.current = setInterval(() => { n++; bump(n > 15 ? d * 5 : d); }, 110);
  };
  useEffect(() => release, []);
  useEffect(() => { if (covered) release(); }, [covered]);

  const nudgeLights = (d: number) => {
    const next = cleanLightOffset(lightMs + d);
    setLightMs(next);
    void (async () => { try { await saveLightOffset(await getDatabase(), next); } catch { setProblem('The light timing could not be saved.'); } })();
  };

  const clear = () => { setProblem(''); setNote(''); setHidden(''); };

  const start = async () => {
    clear();
    console.info('[everwilt] wiltglass start requested');
    try {
      const p = await loadPractice(await getDatabase());
      const c = latest.current;
      const r = rhythmSpec(c.rhythm);
      await engine!.start({ bpm: c.bpm, beatsPerBar: c.beatsPerBar, pattern: r.pattern, cycleBeats: r.cycleBeats, tone: c.tone, accentTone: c.accentTone, accentLevel: c.accentLevel, volume: c.volume, mix: p.on });
      console.info('[everwilt] wiltglass start resolved');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.info(`[everwilt] wiltglass start failed: ${msg}`);
      const code = ['audio-focus-denied', 'audio-unavailable', 'call-active'].find(c => msg.includes(c)) ?? '';
      setProblem(endReasonMessage(code) ?? 'The instrument could not start.');
    }
    refresh();
  };
  const resume = () => {
    clear();
    try { engine!.resume(); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const code = ['audio-focus-denied', 'call-active', 'audio-unavailable'].find(c => msg.includes(c)) ?? '';
      setProblem(endReasonMessage(code) ?? 'The instrument could not resume.');
    }
    refresh();
  };
  const pause = () => { clear(); try { engine!.pause(); } catch { setProblem('The instrument could not pause.'); } refresh(); };
  const stop = () => { clear(); try { engine!.stop(); } catch { setProblem('The instrument could not stop.'); } refresh(); };

  const onTap = () => {
    try {
      tapper.current = tapTempo(tapper.current, mono());
      if (tapper.current.bpm !== null) change({ bpm: tapper.current.bpm });
    } catch { tapper.current = initialTap(); }
  };

  const stepPreset = async (d: 1 | -1) => {
    clear();
    try {
      const p = neighbour(await listPresets(await getDatabase()), presetId.current, d);
      if (!p) { setNote('No presets yet. Save one in Presets.'); return; }
      presetId.current = p.id;
      apply({ ...p.settings });
      setNote(`Preset: ${p.name}`);
    } catch { setProblem('Presets could not be loaded.'); }
  };

  const setLimit = (minutes: number) => {
    setProblem('');
    const ms = minutes * 60_000;
    try {
      const st = engine!.getState();
      if (ms > 0 && st.running && st.activeMs >= ms) { setProblem('The instrument has already played longer than that. Choose a longer time, or stop it first.'); return; }
      engine!.setLimit(ms);
    } catch { setProblem('The timer could not be set.'); }
    refresh();
  };

  const preview = (t: Tone, accent: boolean) => {
    setProblem('');
    // C20 #3: a muted preview or one the engine refuses says why instead of failing silently.
    if (settings.volume <= 0) { setProblem('Volume is muted. Turn it up to hear a preview.'); return; }
    try {
      if (!engine!.preview(t, accent, settings.accentLevel, settings.volume)) setProblem('Stop the instrument to preview sounds.');
    } catch { setProblem('The sound could not be previewed. Audio output is not available right now.'); }
  };

  if (!engineAvailable) {
    return <View style={s.missing}><Text style={s.missingText}>The instrument engine is not available in this build.</Text><Action label="Back to dashboard" onPress={onClose} /></View>;
  }

  const live = state.running;
  const playing = state.running && !state.paused;
  const reason = !state.running || state.paused ? endReasonMessage(state.endReason) : null;
  const message = problem || note || (reason && hidden !== `${state.endReason}|${state.activeMs}` ? reason : '');
  const tenth = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v * 10) / 10));
  const f = fitFrame(size.width, size.height);
  const k = f.scale;
  const limitMin = Math.round(state.limitMs / 60_000);

  const open = (id: PanelId) => () => { clear(); setPanel(id); };
  const key = (id: ButtonId, label: string, onPress: () => void, extra: { onLongPress?: () => void; onPressOut?: () => void } = {}) => (
    <Pressable key={id} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} delayLongPress={350} {...extra}
      style={({ pressed }) => [place(BUTTONS[id], k), s.key, pressed && s.keyPressed]} />
  );
  const problemLine = problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null;

  let leaf: React.ReactNode = null;
  if (panel === 'pulse') leaf = (
    <>
      <Text accessibilityLiveRegion="polite" style={ui.value}>{`${settings.bpm} BPM`}</Text>
      <View style={ui.actions}>
        <Action label="−10" a11yLabel="Tempo down 10" onPress={() => bump(-10)} />
        <Action label="−1" a11yLabel="Tempo down by 1" onPress={() => bump(-1)} />
        <Action label="+1" a11yLabel="Tempo up by 1" onPress={() => bump(1)} />
        <Action label="+10" a11yLabel="Tempo up 10" onPress={() => bump(10)} />
      </View>
      <View style={ui.actions}>{[40, 60, 72, 80, 90, 100, 120, 140, 160, 180, 200, 240].map(n => <ChoiceChip key={n} label={String(n)} a11yLabel={`${n} beats per minute`} selected={settings.bpm === n} onPress={() => change({ bpm: n })} />)}</View>
    </>
  );
  else if (panel === 'beat') leaf = (
    <>
      <View style={ui.actions}>{Array.from({ length: MAX_BEATS + 1 }, (_, n) => {
        const off = incompatibility(settings.rhythm, n) !== null;
        return <ChoiceChip key={n} label={n === 0 ? 'No accent' : timeSignature(n)} a11yLabel={`${n === 0 ? 'No accent' : `${n} beats per bar`}${off ? ', unavailable with the quarter triplet' : ''}`} selected={settings.beatsPerBar === n} disabled={off} onPress={() => change({ beatsPerBar: n })} />;
      })}</View>
      {settings.rhythm === 'R7' ? <Text style={ui.muted}>{incompatibility('R7', 1)}</Text> : null}
    </>
  );
  else if (panel === 'rhythm') leaf = (
    <>
      <View style={ui.actions}>{RHYTHMS.map(r => {
        const off = incompatibility(r.id, settings.beatsPerBar) !== null;
        const short = RHYTHM_SHORT[r.id];
        return <ChoiceChip key={r.id} icon={RHYTHM_GLYPHS[r.id]} label={short === r.label ? short : `${short} · ${r.label}`} a11yLabel={`${r.label}${off ? ', unavailable with an odd number of beats' : ''}`} selected={settings.rhythm === r.id} disabled={off} onPress={() => change({ rhythm: r.id })} />;
      })}</View>
      {incompatibility('R7', settings.beatsPerBar) ? <Text style={ui.muted}>{incompatibility('R7', settings.beatsPerBar)}</Text> : null}
    </>
  );
  else if (panel === 'timer') {
    const secs = displayedSeconds(sw, mono());
    const ticking = sw.phase === 'running';
    leaf = (
      <>
        <SectionHeading>Stop after</SectionHeading>
        <Text accessibilityLiveRegion="polite" style={ui.value}>{limitMin ? `${limitMin} min` : 'Off'}</Text>
        <View style={ui.actions}>{TIMER_MINUTES.map(n => <ChoiceChip key={n} label={n === 0 ? 'Off' : `${n} min`} a11yLabel={n === 0 ? 'Timer off' : `Stop after ${n} minutes`} selected={limitMin === n} onPress={() => setLimit(n)} />)}</View>
        <View style={ui.actions}>
          <Action label="−1 min" a11yLabel="Timer one minute shorter" disabled={limitMin <= 1} onPress={() => setLimit(limitMin - 1)} />
          <Action label="+1 min" a11yLabel="Timer one minute longer" disabled={limitMin >= TIMER_MAX_MINUTES} onPress={() => setLimit(limitMin + 1)} />
        </View>
        <Text style={ui.muted}>Counts playing time from Start. Pauses don't count. It stays set until you change it or close Everwilt.</Text>
        <SectionHeading>Stopwatch</SectionHeading>
        <Text accessibilityLabel={`Stopwatch ${formatElapsed(secs * 1000)}${sw.phase === 'stopped' ? ', reached the limit' : ''}`} style={ui.value}>{formatElapsed(secs * 1000)}</Text>
        {sw.phase === 'stopped' ? <Text style={ui.muted}>Stopped at the 1:59:59 limit.</Text> : null}
        <View style={ui.actions}>
          <Action label={ticking ? 'Stop timing' : 'Start timing'} a11yLabel={ticking ? 'Stop stopwatch' : 'Start stopwatch'} onPress={() => setSw(cur => (cur.phase === 'running' ? stopwatchStop(cur, mono()) : stopwatchStart(cur, mono())))} />
          <Action label="Reset" a11yLabel="Reset stopwatch" disabled={sw.phase === 'idle'} onPress={() => setSw(cur => stopwatchReset(cur, mono()))} />
        </View>
      </>
    );
  } else if (panel === 'sound') leaf = (
    <>
      <SectionHeading>{'Beat & subdivision sound'}</SectionHeading>
      <View style={ui.actions}>{TONES.map(t => <ChoiceChip key={t} label={TONE_LABELS[t]} a11yLabel={`Beat sound ${TONE_LABELS[t]}`} selected={settings.tone === t} onPress={() => change({ tone: t })} />)}</View>
      <Action label="Preview beat sound" disabled={live} onPress={() => preview(settings.tone, false)} />
      <SectionHeading>Accent sound</SectionHeading>
      <Text style={ui.muted}>{settings.beatsPerBar === 0 ? 'No accent in this beat mode. Your accent settings are saved for later, and you can still preview them.' : 'Plays on the first beat of each bar.'}</Text>
      <View style={ui.actions}>{TONES.map(t => <ChoiceChip key={t} label={TONE_LABELS[t]} a11yLabel={`Accent sound ${TONE_LABELS[t]}`} selected={settings.accentTone === t} onPress={() => change({ accentTone: t })} />)}</View>
      <Text style={ui.text}>{`Accent intensity ${Math.round(settings.accentLevel * 100)}%`}</Text>
      <View style={ui.actions}>
        <Action label="Softer" a11yLabel="Accent softer" disabled={settings.accentLevel <= ACCENT_MIN} onPress={() => change({ accentLevel: tenth(latest.current.accentLevel - 0.1, ACCENT_MIN, ACCENT_MAX) })} />
        <Action label="Stronger" a11yLabel="Accent stronger" disabled={settings.accentLevel >= ACCENT_MAX} onPress={() => change({ accentLevel: tenth(latest.current.accentLevel + 0.1, ACCENT_MIN, ACCENT_MAX) })} />
        <Action label="Preview accent" disabled={live} onPress={() => preview(settings.accentTone, true)} />
      </View>
      {live ? <Text style={ui.muted}>{state.paused ? 'Paused. Sound changes are heard after you resume. Stop the instrument to preview a sound.' : 'Sound changes apply from the next beat or accent. Stop the instrument to preview a sound.'}</Text> : null}
    </>
  );
  else if (panel === 'volume') leaf = (
    <>
      <Text accessibilityLiveRegion="polite" style={ui.value}>{settings.volume > 0 ? `${Math.round(settings.volume * 100)}%` : 'Muted'}</Text>
      <View style={ui.actions}>
        <Action label="Quieter" a11yLabel="Volume quieter" disabled={settings.volume <= 0} onPress={() => change({ volume: tenth(latest.current.volume - 0.1, 0, 1) })} />
        <Action label="Louder" a11yLabel="Volume louder" disabled={settings.volume >= 1} onPress={() => change({ volume: tenth(latest.current.volume + 0.1, 0, 1) })} />
        {settings.volume > 0
          ? <Action label="Mute" onPress={() => { lastVolume.current = latest.current.volume; change({ volume: 0 }); }} />
          : <Action label="Unmute" onPress={() => change({ volume: lastVolume.current > 0 ? lastVolume.current : DEFAULT_SETTINGS.volume })} />}
      </View>
      <PracticeControls />
    </>
  );
  else if (panel === 'presets') leaf = <WiltglassPresets settings={settings} playing={state.running} onUse={(next, id) => { presetId.current = id; apply(next); }} />;
  else if (panel === 'settings') leaf = (
    <>
      <View style={ui.actions}>
        <Action label="Stop instrument" disabled={!live} onPress={stop} />
        <Action label="Reset to defaults" a11yLabel="Reset instrument settings to defaults" onPress={() => { presetId.current = null; apply({ ...DEFAULT_SETTINGS }); setLimit(0); setNote('Instrument settings reset.'); }} />
      </View>
      <Text style={ui.muted}>Reset returns pulse, beat, rhythm, sounds, volume and timer to their defaults. Your presets are kept.</Text>
      {note ? <Text accessibilityLiveRegion="polite" style={ui.text}>{note}</Text> : null}
      <Action label="Light timing" onPress={() => { setProblem(''); setPanel('lights'); }} />
      <SectionHeading>This session</SectionHeading>
      <Text style={ui.muted}>{`Beats this session: ${state.primaryCount}. Sounds played: ${state.primaryCount + state.subdivisionCount}. Audio underruns: ${state.underruns}.`}</Text>
      <Text style={ui.muted}>Each beat is one trip of the opals: up on one beat, down on the next.</Text>
      <Text style={ui.muted}>{state.delayMs >= 0 ? `Sound delay reported by this phone: ${state.delayMs} ms. The lights allow for it.` : 'This phone has not reported its sound delay yet. Play for a moment first.'}</Text>
    </>
  );

  else if (panel === 'lights') leaf = (
    <>
      <Text accessibilityLiveRegion="polite" style={ui.text}>{lightMs === 0 ? 'No adjustment' : `${Math.abs(lightMs)} ms ${lightMs > 0 ? 'earlier' : 'later'}`}</Text>
      <View style={ui.actions}>
        <Action label="Earlier" a11yLabel="Lights earlier" disabled={lightMs >= LIGHT_MAX_MS} onPress={() => nudgeLights(LIGHT_STEP_MS)} />
        <Action label="Later" a11yLabel="Lights later" disabled={lightMs <= -LIGHT_MAX_MS} onPress={() => nudgeLights(-LIGHT_STEP_MS)} />
        <Action label="Clear" a11yLabel="Clear light adjustment" disabled={lightMs === 0} onPress={() => nudgeLights(-lightMs)} />
        {!state.running ? <Action label="Start" onPress={() => void start()} /> : state.paused ? <Action label="Resume" onPress={resume} /> : null}
      </View>
    </>
  );

  return (
    <View style={s.screen} onLayout={(e: LayoutChangeEvent) => { const { width, height } = e.nativeEvent.layout; setSize({ width, height }); }}>
      {k > 0 ? (
        <View style={{ position: 'absolute', left: f.left, top: f.top, width: f.width, height: f.height }} importantForAccessibility={panel ? 'no-hide-descendants' : 'auto'}>
          <Image source={INSTRUMENT} style={{ width: f.width, height: f.height }} fadeDuration={0} accessible={false} importantForAccessibility="no" />
          <Readout box={READOUT.tempo} k={k} size={172} glow label={`Tempo ${settings.bpm} beats per minute`}>{String(settings.bpm).padStart(3, '0')}</Readout>
          <Readout box={READOUT.beat} k={k} size={58} label={settings.beatsPerBar === 0 ? 'No accent' : `Beat ${timeSignature(settings.beatsPerBar)}`}>{timeSignature(settings.beatsPerBar)}</Readout>
          <Readout box={READOUT.rhythm} k={k} size={32} label={`Rhythm ${RHYTHM_LABELS[settings.rhythm]}`}>{RHYTHM_SHORT[settings.rhythm]}</Readout>
          <LiveGlass k={k} active={playing} activeMs={state.activeMs} settings={settings} offsetMs={lightMs} />
          {key('home', 'Back to dashboard', onClose)}
          {key('minus', 'Tempo down 1', () => bump(-1), { onLongPress: () => holdBump(-1), onPressOut: release })}
          {key('pulse', 'Pulse', open('pulse'))}
          {key('plus', 'Tempo up 1', () => bump(1), { onLongPress: () => holdBump(1), onPressOut: release })}
          {key('beat', 'Beat', open('beat'))}
          {key('rhythm', 'Rhythm', open('rhythm'))}
          {key('timer', 'Timer', open('timer'))}
          {key('tap', 'Tap tempo', onTap)}
          {key('previous', 'Previous preset', () => void stepPreset(-1))}
          {!state.running ? key('play', 'Start', () => void start()) : state.paused ? key('play', 'Resume', resume) : key('play', 'Pause', pause)}
          {key('next', 'Next preset', () => void stepPreset(1))}
          {key('sound', 'Sound', open('sound'))}
          {key('volume', 'Volume', open('volume'))}
          {key('presets', 'Presets', open('presets'))}
          {key('settings', 'Settings', open('settings'))}
          {live ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Stop" onPress={stop} style={[place(READOUT.stop, k), s.stopHit]}>
              {({ pressed }) => <View style={[s.stop, pressed && s.keyPressed, { height: 40 * k, paddingHorizontal: 16 * k, gap: 8 * k }]}><View style={{ width: 13 * k, height: 13 * k, backgroundColor: INK }} /><Text allowFontScaling={false} style={[s.ink, { fontSize: 31 * k, lineHeight: 50 * k, marginVertical: -8 * k, paddingRight: 5 * k }]}>stop</Text></View>}
            </Pressable>
          ) : limitMin ? <Readout box={{ ...READOUT.stop, h: 36 }} k={k} size={28} label={`Timer set to ${limitMin} minutes`}>{`of ${limitMin} min`}</Readout> : null}
          {message && !panel ? (
            <Pressable accessibilityRole="button" accessibilityLabel={message} accessibilityHint="Dismisses this message" onPress={() => { if (problem || note) clear(); else setHidden(`${state.endReason}|${state.activeMs}`); }} style={[s.message, { left: READOUT.message.x * k, width: READOUT.message.w * k, bottom: (FRAME.height - READOUT.message.y - READOUT.message.h) * k, minHeight: READOUT.message.h * k }]}>
              <Text accessibilityLiveRegion="polite" style={s.messageText}>{message}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {panel ? <WiltglassPanel title={ABOUT[panel].title} about={ABOUT[panel].about} seeThrough={panel === 'lights'} onClose={() => { setProblem(''); setPanel(null); }}>{leaf}{problemLine}</WiltglassPanel> : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: WILTGLASS_BACKDROP, overflow: 'hidden' },
  // Crimson Text (SIL OFL), embedded by the expo-font plugin: close to the approved lettering.
  ink: { color: INK, fontFamily: 'CrimsonText-Italic', includeFontPadding: false, textAlign: 'center' },
  glow: { textShadowColor: '#FF3B6B', textShadowRadius: 14, textShadowOffset: { width: 0, height: 0 } },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  dot: { backgroundColor: '#7A3B3F' },
  dotOn: { backgroundColor: INK },
  key: { borderRadius: 999 },
  keyPressed: { backgroundColor: 'rgba(255,190,150,0.24)' },
  stopHit: { alignItems: 'center' },
  stop: { borderRadius: 999, borderWidth: 1, borderColor: '#B98242', backgroundColor: '#2A0212', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  message: { position: 'absolute', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: '#B98242', backgroundColor: 'rgba(30,2,12,0.96)', paddingHorizontal: space.xs, paddingVertical: space.xxs },
  messageText: { color: INK, fontSize: 14, lineHeight: 19, textAlign: 'center' },
  missing: { flex: 1, backgroundColor: WILTGLASS_BACKDROP, padding: space.lg, gap: space.md, justifyContent: 'center' },
  missingText: { color: INK, fontSize: 16, lineHeight: 24 },
});
