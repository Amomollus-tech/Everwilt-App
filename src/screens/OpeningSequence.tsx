import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, LayoutChangeEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { font, minTouch, shell } from '../theme';
import type { OpeningMode } from '../openingMode';

/**
 * The grimoire opens (ChatGPT C12/C12b contract, Grok G20 test plan).
 *
 * Six aligned layers on one 1122×1402 canvas: page edges and spine stay put; the
 * clasp releases, then the front board turns on its hinge (x = 146) toward the
 * viewer and away; the first page is revealed and the live app fades in.
 *
 * Rules: once per app process, only after the lock state is known and unlocked
 * (the lock always wins; the caller only mounts this when nothing is covered);
 * skipped entirely for reduced motion or a screen reader; skipped, never resumed,
 * if the app leaves the screen; tap anywhere or "Skip opening" to go straight in;
 * if the art isn't decoded within 800 ms it doesn't wait. No data is behind it
 * that the lock would hide.
 */
const W0 = 1122, H0 = 1402, HINGE_X = 146, CLASP_X = 1084, CLASP_Y = 646;
const LAYERS = {
  pages: require('../../assets/everwilt/opening/page-edges.webp'),
  spine: require('../../assets/everwilt/opening/spine-hinge.webp'),
  first: require('../../assets/everwilt/opening/first-page.webp'),
  front: require('../../assets/everwilt/opening/cover-without-clasp.webp'),
  clasp: require('../../assets/everwilt/opening/clasp.webp'),
};
// A real phone's cold start can be slower than the CI emulator's (owner saw no opening on r105).
const DECODE_BUDGET_MS = 2000;

let playedThisProcess = false;
let lastResult = 'not run yet in this session';

/** How the opening last ended in this process, for the owner's test notes in Settings. */
export function openingResult(): string {
  return lastResult;
}

export function shouldPlayOpening(): boolean {
  return !playedThisProcess;
}

export function OpeningSequence({ mode, onDone }: { mode: OpeningMode; onDone: () => void }) {
  // G21 #1: size from the space the book actually gets (inside the safe area, above the
  // Skip row), not the raw window. Until measured, the window is a safe upper bound.
  const win = useWindowDimensions();
  const [area, setArea] = useState({ width: win.width, height: win.height * 0.6 });
  const onArea = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) setArea({ width, height });
  };
  const bookW = Math.max(1, Math.min(area.width * 0.86, ((area.height - 24) * W0) / H0, 380));
  const bookH = (bookW * H0) / W0;
  const k = bookW / W0;

  const settle = useRef(new Animated.Value(0)).current;
  const clasp = useRef(new Animated.Value(0)).current;
  const turn = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const [loaded, setLoaded] = useState(0);
  const [started, setStarted] = useState(false);
  const startedRef = useRef(false);
  const finished = useRef(false);
  const anim = useRef<Animated.CompositeAnimation | null>(null);

  const finish = (reason: string) => {
    if (finished.current) return;
    finished.current = true;
    playedThisProcess = true;
    lastResult = reason;
    anim.current?.stop(); // G21 #3: don't keep the native animation and its values alive after an early end
    console.info(`[everwilt] opening ${reason}`);
    onDone();
  };

  // Reduced motion or a screen reader: no animation at all.
  useEffect(() => {
    let live = true;
    void Promise.all([AccessibilityInfo.isReduceMotionEnabled(), AccessibilityInfo.isScreenReaderEnabled()])
      // 'always' (owner setting) plays even when the phone's animations are off; a screen reader still skips it.
      .then(([rm, sr]) => {
        if (!live) return;
        if (sr) finish('skipped: screen reader');
        else if (rm && mode !== 'always') finish('skipped: reduced motion (phone animations are off)');
      })
      .catch(() => undefined);
    const budget = setTimeout(() => { if (live && !startedRef.current) finish('skipped: art not ready'); }, DECODE_BUDGET_MS);
    // Leaving the screen mid-way never resumes the sequence (G20 #5).
    const sub = AppState.addEventListener('change', st => { if (st !== 'active') finish('skipped: app left the screen'); });
    return () => { live = false; clearTimeout(budget); sub.remove(); anim.current?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (started || finished.current || loaded < Object.keys(LAYERS).length) return;
    startedRef.current = true;
    setStarted(true);
    console.info('[everwilt] opening started');
    anim.current = Animated.sequence([
      Animated.timing(settle, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(clasp, { toValue: 1, duration: 280, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(turn, { toValue: 1, duration: 850, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
      Animated.timing(fade, { toValue: 1, duration: 300, easing: Easing.linear, useNativeDriver: true }),
    ]);
    anim.current.start(({ finished: ok }) => finish(ok ? 'played' : 'interrupted'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, started]);

  const onLoad = () => setLoaded(n => n + 1);
  const layer = (src: number, extra?: object) => (
    <Animated.Image source={src} onLoad={onLoad} fadeDuration={0} accessible={false} importantForAccessibility="no"
      style={[{ position: 'absolute', left: 0, top: 0, width: bookW, height: bookH }, extra]} />
  );

  const bookScale = settle.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] });
  // The clasp swings a little about its pivot and lets go.
  const claspRotate = clasp.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-14deg'] });
  const claspOpacity = clasp.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1, 0] });
  // The front board turns on the spine hinge toward the viewer and away, edge-on at the end.
  const frontRotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-100deg'] });
  const frontOpacity = turn.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 1, 0] });
  const overlayOpacity = fade.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.overlay, { opacity: overlayOpacity }]} accessibilityViewIsModal>
      <Pressable style={s.center} onLayout={onArea} onPress={() => finish('skipped: tapped')} accessible={false} importantForAccessibility="no">
        <Animated.View style={{ width: bookW, height: bookH, transform: [{ scale: bookScale }] }}>
          {layer(LAYERS.pages)}
          {layer(LAYERS.spine)}
          {layer(LAYERS.first)}
          {layer(LAYERS.front, {
            opacity: frontOpacity,
            transformOrigin: [HINGE_X * k, bookH / 2, 0],
            transform: [{ perspective: 1400 }, { rotateY: frontRotate }],
          })}
          {layer(LAYERS.clasp, {
            opacity: claspOpacity,
            transformOrigin: [CLASP_X * k, CLASP_Y * k, 0],
            transform: [{ rotate: claspRotate }],
          })}
        </Animated.View>
      </Pressable>
      <View style={s.skipRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Skip opening" onPress={() => finish('skipped: button')} style={s.skip} hitSlop={8}>
          <Text style={s.skipText} maxFontSizeMultiplier={1.6} numberOfLines={1}>Skip</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  overlay: { backgroundColor: shell.outer, zIndex: 10, elevation: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // G21 #1/#2: Skip has its own row, so the book is sized above it and they never overlap.
  skipRow: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingBottom: 24 },
  skip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  // The Skip button sits on the dark overlay, not the page: shell colours (it was paper ink, ~2:1).
  skipText: { color: shell.muted, ...font.button },
});
