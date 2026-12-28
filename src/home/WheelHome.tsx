import { requireNativeView, requireOptionalNativeModule } from 'expo';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewProps } from 'react-native';
import { PackError } from '../game/pack';
import { addEvent, GameRefused, loadGame, type Game } from '../game/store';
import { getDatabase } from '../storage';
import { loadWheelPrefs } from './wheelPrefs';
import { DEFAULT_WHEEL_PREFS, parseWheelMessage, performedNote, wheelGame, type WheelMessage, type WheelPrefs } from './wheelState';

type NativeProps = ViewProps & { state: string; active: boolean; onMessage: (e: { nativeEvent: { data: string } }) => void };
/** Missing in a build without the native part: the Dashboard then keeps its plain cards. */
export const hasWheel = requireOptionalNativeModule('EverwiltWheel') !== null;
const NativeWheel = hasWheel ? requireNativeView<NativeProps>('EverwiltWheel') : null;

let notePage: (() => void) | null = null;
/** Android back: closes an open note page. False when there was none. */
export function closeWheelPage(): boolean {
  if (!notePage) return false;
  notePage(); notePage = null;
  return true;
}

export type WheelDestination = Extract<WheelMessage, { type: 'open' }>['to'];

/**
 * The Attunement Wheel home page. The picture, sounds and nectar live in the bundled page
 * (modules/everwilt-wheel); this side owns the data: it reads the game from the encrypted database,
 * hands the page plain values, and carries out what the page asks for.
 */
export function WheelHome({ active, epoch, onOpen }: { active: boolean; epoch: number; onOpen: (to: WheelDestination) => void }) {
  const [game, setGame] = useState<Game | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState('');
  const [prefs, setPrefs] = useState<WheelPrefs>(DEFAULT_WHEEL_PREFS);
  const [said, setSaid] = useState({ n: 0, text: '' });
  const [closes, setCloses] = useState(0);
  const alive = useRef(true);
  const busy = useRef(false);
  const current = useRef<Game | null>(null);
  current.current = game;
  useEffect(() => { alive.current = true; return () => { alive.current = false; notePage = null; }; }, []);

  const refresh = useCallback(async () => {
    try {
      const db = await getDatabase();
      const p = await loadWheelPrefs(db).catch(() => DEFAULT_WHEEL_PREFS);
      if (alive.current) setPrefs(p);
      const g = await loadGame(db);
      if (alive.current) { setGame(g); setProblem(''); }
    } catch (e) {
      if (alive.current) { setGame(null); setProblem(e instanceof PackError ? e.message : 'The game could not be opened.'); }
    }
    if (alive.current) setLoaded(true);
  }, []);
  // Coming back from another tab picks up anything changed there.
  useEffect(() => { if (active) void refresh(); }, [active, epoch, refresh]);

  const say = (text: string) => setSaid(s => ({ n: s.n + 1, text }));
  const perform = async (id: string) => {
    const before = current.current;
    if (busy.current || !before) return;
    busy.current = true;
    try {
      const after = await addEvent(await getDatabase(), { kind: 'perform', ritual: id }, new Date().toISOString());
      if (alive.current) { setGame(after); say(performedNote(before, after, id)); }
    } catch (e) {
      if (alive.current) say(e instanceof GameRefused ? e.message : 'That could not be recorded. Nothing was changed.');
    } finally { busy.current = false; }
  };

  const state = useMemo(() => JSON.stringify({ loaded, problem, prefs, said, closes, game: game ? wheelGame(game) : null }), [loaded, problem, prefs, said, closes, game]);
  if (!NativeWheel) return null;
  return (
    <NativeWheel style={{ flex: 1 }} state={state} active={active}
      onMessage={e => {
        const m = parseWheelMessage(e.nativeEvent.data);
        if (!m) return;
        if (m.type === 'open') onOpen(m.to);
        else if (m.type === 'perform') void perform(m.id);
        else notePage = m.open ? () => setCloses(n => n + 1) : null;
      }} />
  );
}
