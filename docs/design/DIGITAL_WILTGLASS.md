# Digital Wiltglass — proposed development milestone

Status: owner-approved feature direction, 2026-12-17. Specification only; implementation, engineering feasibility, and device verification pending. Independent work item to schedule alongside the APP01–APP11 plan without interrupting current implementation. Claude leads implementation, with independent QA and owner-controlled merge/release. The milestone ID and ordering are deferred to the integration lead.

## Purpose

A standalone, customizable metronome and timing instrument, with a full-screen interface, compact Everwilt dashboard widget and optional Android floating overlay. All surfaces share one instrument engine and one local session recorder. Do not create parallel timers or independent playback instances. Scope is generic instrument operation consistent with AGENTS.md; no behavioral inference, sensitive scoring, conditioning, access gating or rewards.

## Functional baseline

Use the Seiko DM110 as the physical reference; verify the official manual and actual device behavior before claiming parity. Preserve the distinction between Beat (accent cycle) and Rhythm (subdivision/pattern).

| Function | Required design direction |
|---|---|
| Tempo | 30–250 BPM compatibility range, incremental adjustment, optional extended range separately validated |
| Beat | 0–8 compatibility settings, unaccented option, optional custom accent cycles |
| Rhythm | Manufacturer-equivalent presets, separately editable custom subdivisions, rests and accents |
| Tone | Manufacturer-equivalent sound choices plus customizable click, woodblock, bell, chime and synthesized sounds; optional local audio import subject to validation |
| Volume | Master level and independently adjustable tone/accent levels; obey system audio settings |
| Trace | Seven illuminated positions; alternating up/down or left/right apparent motion; match reference behavior after verification |
| Tap | Tap tempo, with explicit reset and stable estimation |
| Stopwatch | Concurrent elapsed-time display; optional countdown, independent of beat-count semantics |
| Memory | Restore last configuration, multiple named local presets |

Include configurable pitch, duration and accent sounds where supported; audio-only, visual-only and optional haptic modes. Custom sounds must be bounded, validated and usable offline. No compulsory sound downloads. Preserve manual stop and pause at all times.

## Visual interface

Use the owner-approved Living Grimoire concept gallery in [PR #6](https://github.com/Amomollus-tech/Everwilt-App/pull/6) (GitHub attachments, not committed image assets). Dark organic materials, gilded details, emerald light, restrained botanical ornament and readable typography.

- Full screen: tempo, Beat, Rhythm, Tone, volume, Trace orientation, elapsed time, start/pause/resume/stop, preset selection and optional diagnostics. 
- Trace: seven buds or lights, vertical or horizontal, with phase derived from the instrument clock rather than a second independent timer. Preserve bidirectional apparent motion; verify the precise hardware trace pattern. Offer simple high-contrast and reduced-motion alternatives; no rapid full-screen flashes.
- Dashboard widget: compact instrument state, elapsed time, start/pause/stop and link to full screen. Follow existing widget configuration and accessibility contracts.
- Use real accessible controls and reusable decorative assets, not screenshots as interactive backgrounds. Preserve existing navigation and touch-target requirements.

## Floating overlay

Optional Android overlay above ordinary apps, explicitly enabled by the owner using the operating system's special overlay permission. Default off. No accessibility-service workaround, screen reading, capture, content classification, other-app input monitoring or bypass of protected windows.

Three presentation sizes:
1. Minimal: seven-light Trace only, with accessible route to controls.
2. Compact: Trace, BPM, elapsed time and pause/stop.
3. Expanded: quick tempo, Beat, Rhythm, Tone, volume and playback controls.

Draggable, resizable, adjustable opacity, vertical/horizontal Trace, snap or constrain within usable screen bounds. Include easy hide/dismiss, recoverable placement, and clear distinction between hiding the overlay and stopping the instrument. Do not obscure permission dialogs or secure controls. Some apps/platform states may block overlays. If permission is denied/revoked, main instrument remains usable. Background playback is independently opt-in and controlled via appropriate Android foreground service/notification where required, with an always-available stop action. Verify Android-version-specific requirements before implementation; do not promise operation in every app or system state.

## Instrument engine

Native Android low-latency scheduling is the preferred engineering investigation (e.g. Oboe/AAudio or a suitable native equivalent), not JS timers as the audio clock. Validate actual timing and Expo SDK/native build compatibility before choosing dependencies. Keep the audio scheduler, visual phase and recorder grounded in a shared monotonic timebase. Scheduled tempo and configuration changes have deterministic effective boundaries. Distinguish audio scheduling from observed hardware output latency; no unmeasured precision claims. Handle interruptions, audio focus, route changes, process death, service shutdown, denied permissions and recovery without orphaned playback or silent continuation. Keep the engine independent of visual presentation. Test with neutral synthetic fixtures.

## Local session recorder

Owner-controlled recording of instrument operation, not physical activity or other-app content. Record generated and configured signals only. Clearly distinguish intended/scheduled events, actual engine-dispatched events and independently measured timing where available. Do not label scheduled counts as observed user actions or physiological metrics.

- Session identifier, start/end timestamps, active monotonic duration, paused duration and termination status.
- Initial settings and timestamped changes: tempo, Beat, Rhythm, Tone, volume, visual/haptic options; preset identity where applicable.
- Start, pause, resume, stop and interruption events.
- Count of generated primary beats and subdivisions, with separate counters; tempo segments and time-weighted average calculated from active time.
- Optional technical diagnostics: scheduling jitter, missed callbacks/underruns, available audio latency observations; missing measurements remain unknown, not zero.
- Real-time session display and historical local session list/detail with neutral tempo-over-time charts, active duration and generated beat counts. Clear separation between running session and saved history. No recording of other app names, URLs, screens or content.

Use bounded, versioned records, transactional persistence, a documented retention/deletion policy and explicit recording status; avoid per-frame database writes. Respect existing encrypted database and portable backup/restore architecture. Define schema migration and validated archive version changes with tests before enabling persistent records. No external sync by default, no network required. Provide explicit delete controls and handle interrupted writes/recovery honestly.

## Implementation and acceptance

Proposed sequence: (1) confirm hardware functions/manual and native engine feasibility; (2) deterministic engine and audio tests; (3) full-screen interface/presets/Trace; (4) recorder and encrypted persistence; (5) dashboard widget; (6) permission-gated overlay and background playback; (7) integrated device verification. Scope and ordering subject to lead review; no claim of completed implementation.

Verify: 30/250 BPM and intermediate settings; Beat independent from Rhythm; correct subdivisions/accent counts; changes and pause/resume boundaries; synthetic timing math; Trace phase and orientation; audio/visual synchronization on real device; route interruptions and background stop; denied/revoked overlay permission; overlay movement, resize and dismissal; protected screen behavior; local data recovery, deletion and backup round-trip; accessibility and reduced motion; CPU/battery use and sustained timing. Establish numerical timing/latency targets from measured device feasibility and report actual results. No app code or release changes are authorized by this documentation PR.

## Future extensions

The owner may propose additional instrument or app features. Keep this document modular; new capabilities are separately specified and reviewed.
