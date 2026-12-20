import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, font, minTouch } from '../theme';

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
const DECODE_BUDGET_MS = 800;

let playedThisProcess = false;

export function shouldPlayOpening(): boolean {
  return !playedThisProcess;
}

export function OpeningSequence({ onDone }: { onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const bookW = Math.min(width * 0.78, (height * 0.7 * W0) / H0, 380);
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

  const finish = (reason: string) => {
    if (finished.current) return;
    finished.current = true;
    playedThisProcess = true;
    console.info(`[everwilt] opening ${reason}`);
    onDone();
  };

  // Reduced motion or a screen reader: no animation at all.
  useEffect(() => {
    let live = true;
    void Promise.all([AccessibilityInfo.isReduceMotionEnabled(), AccessibilityInfo.isScreenReaderEnabled()])
      .then(([rm, sr]) => { if (live && (rm || sr)) finish(rm ? 'skipped: reduced motion' : 'skipped: screen reader'); })
      .catch(() => undefined);
    const budget = setTimeout(() => { if (live && !startedRef.current) finish('skipped: art not ready'); }, DECODE_BUDGET_MS);
    // Leaving the screen mid-way never resumes the sequence (G20 #5).
    const sub = AppState.addEventListener('change', st => { if (st !== 'active') finish('skipped: app left the screen'); });
    return () => { live = false; clearTimeout(budget); sub.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (started || finished.current || loaded < Object.keys(LAYERS).length) return;
    startedRef.current = true;
    setStarted(true);
    console.info('[everwilt] opening started');
    Animated.sequence([
      Animated.timing(settle, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(clasp, { toValue: 1, duration: 280, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(turn, { toValue: 1, duration: 850, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
      Animated.timing(fade, { toValue: 1, duration: 300, easing: Easing.linear, useNativeDriver: true }),
    ]).start(({ finished: ok }) => finish(ok ? 'played' : 'interrupted'));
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
      <Pressable style={s.center} onPress={() => finish('skipped: tapped')} accessible={false} importantForAccessibility="no">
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
      <Pressable accessibilityRole="button" accessibilityLabel="Skip opening" onPress={() => finish('skipped: button')} style={s.skip} hitSlop={8}>
        <Text style={s.skipText}>Skip</Text>
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  overlay: { backgroundColor: '#24141B', zIndex: 10, elevation: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  skip: { position: 'absolute', right: 16, bottom: 32, minHeight: minTouch, minWidth: minTouch, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  skipText: { color: colors.muted, ...font.button },
});
