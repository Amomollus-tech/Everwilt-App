import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { DEFAULT_PRACTICE, loadPractice, savePractice, stepVolume, type Practice } from '../practice';
import { seed } from '../seed/seed';
import { getDatabase } from '../storage';
import { Action, ChoiceChip, SectionHeading, styles as ui } from '../ui/components';
import { engine } from '../wiltglass/engine';

/**
 * Owner choice (2026-12-21): practice with Blighted Seed music. On: the click mixes over the
 * music (no audio focus; pauses itself for calls). Music volume is the other half of the balance.
 */
export function PracticeControls() {
  const [p, setP] = useState<Practice | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { void (async () => { try { setP(await loadPractice(await getDatabase())); } catch { setP(DEFAULT_PRACTICE); setProblem('The practice setting could not be read.'); } })(); }, []);
  if (!p) return null;

  const save = async (next: Practice) => {
    try {
      await savePractice(await getDatabase(), next);
      setP(next); setProblem('');
      if (next.on !== p.on) {
        try { engine?.setMix(next.on); } catch (e) {
          // G22 #5: say what actually happened to the running instrument.
          const msg = e instanceof Error ? e.message : String(e);
          let paused = false;
          try { paused = !!engine?.getState().paused; } catch { /* unknown */ }
          setProblem(msg.includes('call-active') ? "Saved. Can't switch during a call; it applies when you next press Start."
            : paused ? 'Saved, but the instrument paused while switching. Press Resume when ready.'
            : 'Saved. It applies the next time you press Start.');
        }
      }
      // Music volume is the practice balance: full volume when practice is off.
      const vol = (x: Practice) => (x.on ? x.musicVolume : 1);
      if (vol(next) !== vol(p)) await seed?.setVolume(vol(next)).catch(() => undefined);
    } catch { setProblem('That could not be saved.'); }
  };

  return (
    <>
      <SectionHeading>Play along with music</SectionHeading>
      <View style={ui.actions}>
        <ChoiceChip label="On" a11yLabel="Play along with music on" selected={p.on} onPress={() => void save({ ...p, on: true })} />
        <ChoiceChip label="Off" a11yLabel="Play along with music off" selected={!p.on} onPress={() => void save({ ...p, on: false })} />
      </View>
      <Text style={ui.muted}>{p.on
        ? 'The click plays over your Blighted Seed music instead of stopping it. It pauses by itself for phone calls.'
        : 'Starting the click stops other audio, including Blighted Seed music.'}</Text>
      {p.on ? (
        <>
          <Text style={ui.text}>{`Music volume ${Math.round(p.musicVolume * 100)}%`}</Text>
          <View style={ui.actions}>
            <Action label="Quieter" a11yLabel="Music quieter" onPress={() => void save({ ...p, musicVolume: stepVolume(p.musicVolume, -1) })} />
            <Action label="Louder" a11yLabel="Music louder" onPress={() => void save({ ...p, musicVolume: stepVolume(p.musicVolume, 1) })} />
          </View>
        </>
      ) : null}
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
    </>
  );
}
