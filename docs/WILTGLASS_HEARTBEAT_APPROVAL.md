# Wiltglass — approved heartbeat sound

Owner decision: 2026-12-23. The owner auditioned option A and explicitly approved that exact recording for the Wiltglass Heartbeat voice, replacing the existing synthesized voice. This supersedes the synthesis preference for Heartbeat only in C16-H / D-WG-SND-1. No other sound is changed by this decision.

## Approved source (do not substitute)

- Title: Heartbeat
- Freesound ID: 670465
- Source: https://freesound.org/people/JonasTisell/sounds/670465/
- Recorded by Andy Jack; uploaded by JonasTisell on 2023-01-19.
- License: CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/. Credit Andy Jack (recording) and JonasTisell (upload) in the app's asset provenance, voluntarily.
- Publisher describes a real resting heartbeat, with EQ used to remove noise. Source WAV: 8.668 seconds, 44.1 kHz, 16-bit, stereo.

## Integration handoff

Use the exact original WAV, not a similar recording or synthetic approximation. Original download requires Freesound login; no audio bytes were acquired in this delivery (network unavailable in the editing runtime). Do not bypass account requirements, introduce a paid service, or claim the asset is bundled. Obtain the file through an authorized download, retain provenance and SHA-256, and bundle locally for offline playback. Isolate a representative complete lub-dub with a quiet boundary; preserve the approved timbre and avoid creative EQ, extra percussion, or pitch changes. Submit the isolated sample for owner listening if processing materially changes its character.

Preserve the existing `heartbeat` settings identifier, accent/beat role semantics, preset and backup compatibility, scheduler event count, and fitted envelope behavior at short gaps. Each scheduled onset contains one complete lub-dub; fit to at most 85% of the next-onset gap, preserving the recording's character as far as feasible. Keep fades, no-overlap/clipping bounds, audio mixing, and stopped-only preview. Validate low and high tempos, accent and subdivision behavior, phone and headphones; explicitly report any distortion at short gaps. No network dependency in the installed app.

The owner separately liked the earlier Deep 808 (42 Hz) and Heavy club kick (50 Hz) auditions. That is separate from this heartbeat approval; do not change the bass voices as part of this commit.

## Status

Integrated 2026-12-23. The owner supplied the original WAV (SHA-256 `757c128511e91b0b5b16fb8f9624df0026a87563cd85017485c40d36c446d988`). `scripts/wiltglass_samples.py` cuts one lub-dub from it (the third beat, about 2.1 s in) with no EQ, pitch or level change. Listening on a phone and headphones is pending.
