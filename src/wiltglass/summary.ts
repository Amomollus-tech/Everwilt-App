/**
 * One-line summary of saved Wiltglass settings, shown under each preset (copy from ChatGPT C10
 * §1–3; master volume added per C20 #5). Pure, so it is unit-tested.
 */
import { RHYTHM_LABELS, TONE_LABELS, type InstrumentSettings } from './model.ts';

const beatLabel = (n: number) => (n === 0 ? 'No accent' : `${n} beat${n === 1 ? '' : 's'} per bar`);

/** Accent detail that differs from the implied one (same sound at 100%), or null. */
const accentDetail = (s: InstrumentSettings) => (s.accentTone === s.tone && s.accentLevel === 1
  ? null
  : `accent ${TONE_LABELS[s.accentTone]} ${Math.round(s.accentLevel * 100)}%`);

const soundLabel = (s: InstrumentSettings) => {
  const accent = accentDetail(s);
  if (!accent) return TONE_LABELS[s.tone];
  // C20 #5: with no accent the saved accent is kept but never heard, so say so rather than imply it plays.
  return s.beatsPerBar === 0 ? `${TONE_LABELS[s.tone]} (${accent} saved, not used)` : `${TONE_LABELS[s.tone]}, ${accent}`;
};

export const presetSummary = (s: InstrumentSettings) =>
  `${s.bpm} BPM · ${beatLabel(s.beatsPerBar)} · ${RHYTHM_LABELS[s.rhythm]} · ${soundLabel(s)} · Volume ${Math.round(s.volume * 100)}%`;
