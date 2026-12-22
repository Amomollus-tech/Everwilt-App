import { EmptyEmblem } from '../ui/ornaments';
import * as Crypto from 'expo-crypto';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { RecordsBudgetError } from '../budget';
import { getDatabase } from '../storage';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui, SectionHeading } from '../ui/components';
import { RHYTHM_LABELS, TONE_LABELS, type InstrumentSettings } from '../wiltglass/model';
import {
  createPreset, deletePreset, listPresets, MAX_NAME_CHARS, PresetLimitError, PresetMissingError, PresetStaleError, PresetValidationError,
  renamePreset, updatePresetSettings, WiltglassDataError, type Preset,
} from '../wiltglass/presets';

/** Copy from ChatGPT C10 §1–3. */
const beatLabel = (n: number) => (n === 0 ? 'No accent' : `${n} beat${n === 1 ? '' : 's'} per bar`);
const soundLabel = (s: InstrumentSettings) => (s.beatsPerBar === 0 || (s.accentTone === s.tone && s.accentLevel === 1)
  ? TONE_LABELS[s.tone]
  : `${TONE_LABELS[s.tone]}, accent ${TONE_LABELS[s.accentTone]} ${Math.round(s.accentLevel * 100)}%`);
export const summary = (s: InstrumentSettings) => `${s.bpm} BPM · ${beatLabel(s.beatsPerBar)} · ${RHYTHM_LABELS[s.rhythm]} · ${soundLabel(s)}`;

type Form =
  | { kind: 'save' }
  | { kind: 'rename'; p: Preset }
  | { kind: 'update'; p: Preset }
  | { kind: 'delete'; p: Preset };

function errorText(e: unknown, fallback: string): string {
  if (e instanceof PresetValidationError || e instanceof PresetLimitError || e instanceof PresetStaleError || e instanceof PresetMissingError || e instanceof WiltglassDataError) return e.message;
  if (e instanceof RecordsBudgetError) return 'There is not enough room in your records to save this preset. Remove records you no longer need, then try again.';
  if (e instanceof Error && /incompatible|Invalid/.test(e.message)) return 'These settings could not be saved. Check your instrument settings and try again.';
  return fallback;
}

export function WiltglassPresets({ settings, playing, onUse }: { settings: InstrumentSettings; playing: boolean; onUse: (s: InstrumentSettings) => void }) {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');

  const inFlight = useRef(false);
  const reload = useCallback(async (): Promise<Preset[] | null> => {
    setLoadError(false);
    try { const list = await listPresets(await getDatabase()); setPresets(list); return list; } catch { setLoadError(true); return null; }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const open = (f: Form | null) => { setForm(f); setProblem(''); setStatus(''); setName(f && (f.kind === 'rename') ? f.p.name : ''); };

  const run = async (fn: () => Promise<string>, failure: string) => {
    if (inFlight.current) return; // synchronous double-tap guard (G13 #7)
    inFlight.current = true;
    setBusy(true); setProblem('');
    try {
      const msg = await fn();
      setForm(null); setName('');
      setStatus(msg);
      await reload();
    } catch (e) {
      if (e instanceof PresetStaleError || e instanceof PresetMissingError) {
        // G13 #1: pick up the current version (keeping a typed name), or go back to the list if it's gone.
        const list = await reload();
        const fresh = form && form.kind !== 'save' ? list?.find(p => p.id === form.p.id) : undefined;
        if (fresh && form && form.kind !== 'save') {
          setForm({ ...form, p: fresh });
          setProblem('This preset changed since you opened it. Check it, then try again.');
        } else {
          setForm(null);
          setProblem('This preset is no longer available.');
        }
      } else {
        setProblem(errorText(e, failure));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const use = (p: Preset) => {
    setProblem('');
    if (playing) { setStatus(''); setProblem('Stop the instrument before using another preset.'); return; }
    onUse({ ...p.settings });
    setStatus('Preset loaded. Press Start when you are ready.');
  };

  return (
    <Card ornate>
      <SectionHeading>Presets</SectionHeading>
      <Text style={ui.muted}>Save and reuse your instrument settings.</Text>
      {status ? <Text accessibilityLiveRegion="polite" style={ui.text}>{status}</Text> : null}

      {form?.kind === 'save' || form?.kind === 'rename' ? (
        <View style={{ gap: space.xs }}>
          <Text style={ui.text}>{form.kind === 'save' ? 'Save as preset' : 'Rename preset'}</Text>
          <Text style={ui.muted}>{form.kind === 'save' ? 'Save your selected tempo, beat, rhythm, sounds, accent intensity, volume and trace.' : 'Only the name will change.'}</Text>
          {form.kind === 'save' && playing ? <Text style={ui.muted}>Saves the selected settings, not the current playback position.</Text> : null}
          <Text style={ui.muted}>Preset name</Text>
          <TextInput accessibilityLabel="Preset name" value={name} onChangeText={setName} editable={!busy} maxLength={MAX_NAME_CHARS * 2}
            autoCorrect={false} style={inputStyle} placeholderTextColor={colors.placeholder} />
          {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
          <View style={ui.actions}>
            {form.kind === 'save'
              ? <Action label={busy ? 'Saving preset…' : 'Save preset'} disabled={busy} onPress={() => void run(async () => { await createPreset(await getDatabase(), name, settings, { id: Crypto.randomUUID(), now: new Date().toISOString() }); return 'Preset saved.'; }, 'The preset could not be saved. Try again.')} />
              : <Action label={busy ? 'Saving name…' : 'Save name'} disabled={busy} onPress={() => void run(async () => { await renamePreset(await getDatabase(), form.p.id, form.p.revision, name, new Date().toISOString()); return 'Preset renamed.'; }, 'The name could not be saved. Try again.')} />}
            <Action label="Cancel" disabled={busy} onPress={() => open(null)} />
          </View>
        </View>
      ) : null}

      {form?.kind === 'update' || form?.kind === 'delete' ? (
        <View style={{ gap: space.xs }}>
          <Text accessibilityRole="header" style={ui.text}>{form.kind === 'update' ? 'Update preset?' : 'Delete preset?'}</Text>
          <Text style={ui.muted}>{form.kind === 'update'
            ? `Replace the settings saved in “${form.p.name}” with your current instrument settings? Its name will stay the same.`
            : `This removes “${form.p.name}” from your saved presets. Your current settings will stay. Copies in earlier encrypted backups will not be removed.`}</Text>
          {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
          <View style={ui.actions}>
            {form.kind === 'update'
              ? <Action label={busy ? 'Updating preset…' : 'Update preset'} a11yLabel={`Confirm update preset ${form.p.name}`} disabled={busy} onPress={() => void run(async () => (await updatePresetSettings(await getDatabase(), form.p.id, form.p.revision, settings, new Date().toISOString())) ? 'Preset updated.' : 'This preset already matches your current settings.', 'The preset could not be updated. Try again.')} />
              : <Action label={busy ? 'Deleting preset…' : 'Delete preset'} a11yLabel={`Confirm delete preset ${form.p.name}`} disabled={busy} onPress={() => void run(async () => { await deletePreset(await getDatabase(), form.p.id, form.p.revision); return 'Preset deleted.'; }, 'The preset could not be deleted. Try again.')} />}
            <Action label="Cancel" disabled={busy} onPress={() => open(null)} />
          </View>
        </View>
      ) : null}

      {!form ? (
        <>
          {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
          {loadError ? (
            <>
              <Text accessibilityRole="alert" style={ui.text}>Presets could not be loaded.</Text>
              <Text style={ui.muted}>Try again to view your saved presets.</Text>
              <Action label="Retry" a11yLabel="Retry loading presets" onPress={() => void reload()} />
            </>
          ) : presets === null ? <Text accessibilityLiveRegion="polite" style={ui.muted}>Loading presets…</Text>
          : presets.length === 0 ? (
            <>
              <EmptyEmblem size={64} />
              <Text style={ui.text}>No saved presets yet.</Text>
              <Text style={ui.muted}>Save your current instrument settings to reuse them.</Text>
            </>
          ) : presets.map(p => (
            <View key={p.id} style={rowStyle}>
              <Text style={ui.text}>{p.name}</Text>
              <Text style={ui.muted}>{summary(p.settings)}</Text>
              <View style={ui.actions}>
                <Action label="Use" a11yLabel={`Use preset ${p.name}`} disabled={busy} onPress={() => use(p)} />
                <Action label="Rename" a11yLabel={`Rename preset ${p.name}`} disabled={busy} onPress={() => open({ kind: 'rename', p })} />
                <Action label="Update" a11yLabel={`Update preset ${p.name} from current settings`} disabled={busy} onPress={() => open({ kind: 'update', p })} />
                <Action label="Delete" a11yLabel={`Delete preset ${p.name}`} disabled={busy} onPress={() => open({ kind: 'delete', p })} />
              </View>
            </View>
          ))}
          {!loadError ? <Action label="Save as preset" disabled={busy || presets === null} onPress={() => open({ kind: 'save' })} /> : null}
        </>
      ) : null}
    </Card>
  );
}

const inputStyle = { minHeight: minTouch, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, color: colors.text, backgroundColor: colors.field, ...font.body };
const rowStyle = { borderTopWidth: 1, borderColor: colors.border, paddingTop: space.xs, gap: space.xxs };
