# C13 — Wiltglass and library design handoff

Owner-review candidates, not app implementation. Reviewed against Claude's round-15 branch 40fc5975496f620814d30db4bb0afa5fd7ff8d13. Existing C8/C12b assets unchanged. No manufacturer artwork copied.

## 1. Rhythm glyphs

These are original onset-grid notation rather than copied hardware symbols or literal engraved musical notation. Solid pearl = audible onset; hollow pearl = silent subdivision; lower bracket = cycle, central tick = second beat begins in R7. Left to right is elapsed time. End of bracket is exclusive (next cycle). R7's second-beat tick is between two onsets; it is not a fourth onset. R0 and R2 both have one audible onset but differ in position and rest. R4 and R6 explicitly retain the silent slots. Data comes from src/wiltglass/timing.ts RHYTHMS and model.ts RHYTHM_LABELS at the reference commit.

| ID | Current label | Cycle beats | Audible offsets (beats) |
|---|---|---:|---|
| R0 | Quarter | 1 | 0 |
| R1 | Eighths | 1 | 0, 0.5 |
| R2 | Offbeat | 1 | 0.5 |
| R3 | Triplets | 1 | 0, 1/3, 2/3 |
| R4 | Triplet, middle rest | 1 | 0, 2/3 |
| R5 | Sixteenths | 1 | 0, 0.25, 0.5, 0.75 |
| R6 | Sixteenths, middle rests | 1 | 0, 0.75 |
| R7 | Quarter triplet (2 beats) | 2 | 0, 2/3, 4/3 |

32×32 masters, 32 dp preferred, 24 dp compact; PNG export 128 px (or 96 px compact) on transparent background, white alpha then tint with existing colors.text / colors.onAccent as appropriate. Keep labels, disabled reason and selected chip state. Do not derive engine timing from the art; map by stable ID. Never silently change a beat or rhythm. R7 only permits 0/2/4/6/8. Keep 48 dp touch targets; let chips wrap or stack; don't truncate the label. Decorative image omitted from accessibility tree, text remains authoritative. Do not replace the selected bloom or count display.

## 2. Seven-light trace

Two reusable 22×22 masters provide all 14 instances (seven positions, two states). Pearl drop outline vs opaque pale core; same bounds, no external halo, no animation in assets. Export 88×88 transparent PNG; use as-is rather than tinting the multicolor assets. Render seven at 22 dp, with equal spacing. Horizontal left→right or vertical top→bottom, consistent with current array indices. Never rotate the drop itself. Native traceIndex(beat, phase) is the only position authority; 0→6 then 6→0. It tracks base-beat phase even when no onset occurs; not a subdivision or heard-count display. Keep existing poll cadence and reduced-motion text. Do not interpolate from JS wall clock, add pulses, flash the whole screen, or animate opacity independently. Keep the neutral visual state distinct from an active trace: current LiveTrace can retain its last lit position on stop/pause; proposed separate UI correction is to show all off when inactive or before first valid beat and clear stale frames on resume. This is a proposal, not a change in these assets. Respect reduced motion; no per-frame TalkBack announcement. If decorative ornaments are disabled, retain a functional plain trace or reduced-motion indicator. Native colors already tested by the app are the fallback; recheck edge contrast on the actual backdrop.

## 3. Lock emblem

120×120 original simplified drawing, wine leather, aged gold, iris and closed opal clasp; not a replacement for the approved photographic launcher cover. Render at 120 dp (80 dp compact, hide rather than crowd the input), export 480 px transparent PNG, preserve proportions and colors. Place above the existing native heading inside the lock card, outside the field and alert flow. Prefer one focal emblem and no overlapping corner decoration in that card. Static and decorative only; do not render private content, show a fake unlock button, animate opening before successful authentication, or change the verification, wait, restore or relock logic. Hide for ornaments-off mode and when IME/large text needs space.

## 4. Blighted Seed

See BLIGHTED_SEED_LAYOUT.md and review wireframe. Existing navigation and operations only. No new restrictions, media conditioning, scoring, gating or automatic playback.

## Export and verification

Use the C12b workflow: render SVG to local PNG using a design-time renderer (e.g. Inkscape), no runtime SVG dependency needed. Source assets use local static paths only; no scripts, remote references or fonts. Review sheet is design-only, not shipped UI. Source inspection and catalogue/slot mapping checked; SVG renderer, exact small-size pixel appearance, contrast with the interior palette, device, emulator and independent review are pending. No runtime PNGs, builds, release or code changes in this commit. Owner approval remains required before integration. Claude retains implementation responsibility.
