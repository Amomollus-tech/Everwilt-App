# Blighted Seed — Local Media Library and Player

Status: owner-approved feature direction, 2026-12-17. Design specification only. Implementation, dependency review, native compatibility and device testing remain pending. Integration lead to assign milestone ID and sequencing.

## Purpose

A private, offline-capable local media library and player that indexes files already on the owner's Android device. Separate the complete indexed library from a smaller, manually selected playback pool. Use the Living Grimoire aesthetic from the [owner-approved concept gallery](https://github.com/Amomollus-tech/Everwilt-App/pull/6).

## Local file access and indexing

- Use Android's Storage Access Framework and the system folder picker to obtain explicit, scoped read access to a selected directory. Investigate persistent URI permissions and compatibility with the supported Android versions and Expo/native stack.
- Keep original media in place. Do not copy, move, rename, modify or delete source files as part of indexing or playback.
- Index supported local audio and video formats. Read available embedded title, author/artist, description, duration and artwork. Missing metadata remains unknown.
- Maintain stable local record IDs and document URIs; reconcile renamed, moved, missing, duplicate and newly added files without silently assigning ambiguous matches.
- Provide a manual refresh and clearly communicate inaccessible storage, revoked permission and unsupported formats. No broad storage permission, background scan of unrelated directories or automatic upload.
- Keep artwork and any derived caches bounded, private and removable.

## Collections and playback pools

The full index and the visible playback pool are separate concepts. Collections may be named and ordered by the owner, including optional stage labels. The owner can manually choose which collections or individual entries appear in the active pool, change those selections at any time, and access the complete index independently.

Pool membership filters the ordinary browse, playlist and shuffle surfaces. Shuffle draws only from currently selected entries. Changes must have explicit, predictable effects on queued items; never silently play an excluded entry. An empty pool has a clear empty state, rather than falling back to the whole library.

This is user-controlled organization and visibility, not enforced access restriction or automated behavioral progression. No scoring, conditioning, access gating or reward logic. Original device files remain accessible through normal Android file access. Do not introduce canon-derived defaults or import actual private records during development.

## Metadata import

Support importing the existing Athalia JSON metadata format from a user-selected local file after verifying its exact schema and representative synthetic fixtures. Do not invent additional required fields or alter the original metadata file.

- Preview import and filename matches before applying.
- Preserve original titles, authors and descriptions.
- Report unmatched metadata, files without matching records, missing fields and ambiguous or duplicate matches.
- Do not overwrite existing local edits or select uncertain matches silently.
- Apply accepted changes transactionally; repeat import must be deterministic and non-destructive.
- Treat metadata and artwork as untrusted data. No execution of embedded markup, scripts or links. No remote metadata fetch by default.

## Media player

Investigate Android Media3 for native local audio/video playback and MediaSession integration, with Expo compatibility verified before dependency selection.

- Play/pause, stop, seek, next/previous, repeat, shuffle and manually editable playlists.
- Playback speed and volume where supported; optional resume position.
- Support Bluetooth headphones and standard Android media controls.
- Background audio and lock-screen controls where supported, with user-controlled stop and appropriate foreground-service/notification behavior.
- Video playback in app, with orientation and lifecycle handling. Respect Android audio focus, route changes and interruptions.
- Optional local listening history and ordinary playback statistics (played duration and counts), independent of any scoring or progression. Recording can be disabled; history can be deleted.

Never claim a file is playable until the device and format have been tested. Handle unavailable files, corrupt/unsupported media, permission loss, interruptions, and process restart safely. No autoplay on app restart or unexpected background playback.

## Integration with Digital Wiltglass

See [PR #7 — Digital Wiltglass](https://github.com/Amomollus-tech/Everwilt-App/pull/7). Media playback and the metronome are independent services, with optional simultaneous operation and independent app-level volume controls. Coordinate Android audio focus, headphone routing and notification controls; verify that both can operate together on the target device before promising compatibility. Either can be stopped independently. No automated coupling of playback choices to timing measurements or behavior.

## Presentation

A dedicated Blighted Seed screen with library index, current pool, collection selector, search, filters, playlist management and player controls. A compact now-playing view may be proposed for the dashboard. Use reusable botanical ornament, readable typography and accessible native controls. Preserve the existing four-tab navigation unless a separate navigation decision is approved. No generated screenshot as a functional interface.

## Data and privacy

Keep library configuration, metadata mappings, playlists, pool membership and optional history in the encrypted local database after the existing encryption and recovery gates are satisfied. Define validated schema migrations and archive compatibility before persistence. Do not bundle original media or private metadata in the repo, preview builds, logs or external AI requests. Portable backups should exclude source media bytes by default; clearly explain that restoring metadata cannot restore missing device files or URI permissions, and provide safe re-linking. No network or account required.

## Implementation sequence and acceptance

Proposed: (1) verify scoped file access and Media3/native compatibility; (2) indexing and metadata import with synthetic fixtures; (3) collections and manually managed pool; (4) audio/video player and playlists; (5) background/lock-screen and Wiltglass coexistence; (6) history, persistence and backup verification; (7) Android device QA and visual polish.

Test permission grant/revocation, restart and relinking; missing and renamed files; duplicates and incomplete metadata; import preview and repeatability; empty and modified pools; shuffle membership; supported/unsupported media; controls and resume; background stop; Bluetooth and interruptions; coexistence with Wiltglass; optional history deletion; encrypted persistence and backup restore; accessibility, performance and offline operation.

No actual media or private metadata is included in this specification. No runtime code, dependencies, permissions or schema changes are authorized by this documentation PR. Owner retains final merge and release authority.
