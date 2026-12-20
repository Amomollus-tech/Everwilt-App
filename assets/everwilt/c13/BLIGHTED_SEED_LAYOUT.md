# Blighted Seed — C13 screen layout

Baseline: app/claude/seed-library @ 40fc5975496f620814d30db4bb0afa5fd7ff8d13. Reviewed LibraryTab.tsx, SeedLibraryScreen.tsx, seed.ts, ui/components.tsx and theme.ts. Layout and copy only; keep current behavior. Use ordinary music/video examples, never owner file names. Keep C12b parchment chapter shell optional until approved; current dark theme is the integration baseline.

## Screen hierarchy

Library → Reference / Blighted Seed (existing remembered subsection). Then error alert, status message, Now playing (only if current player state and matching entry exist), folder sections in existing order, Add media folder. The screen remains a single vertical scroll surface. No new tab, hidden drawer, queue or sticky player; no new permission prompts beyond the existing folder picker. The Add action stays at the end as implemented; optional duplicate at top is deferred. No external media artwork, network requests or thumbnails.

Spacing: outer page uses existing safe-area/page padding; 16 dp card padding, 8 dp intra-group spacing, 12–16 dp between cards; titles 18/24, body 16/24, status 14/20; no fixed row heights. Use existing Card, SectionHeading, Action, EmptyEmblem, selected bloom. Folder and player can be ornate only at header margins; entry rows, warnings, confirmation and transport controls are plain. Use colors from theme.ts. When parchment shell ships, use approved ink tokens and solid backing for controls, validate contrast again. All actionable targets at least 48×48 dp; horizontal action rows wrap. At 320 dp or font scale >=1.3, stack actions if necessary, preserve complete labels. Titles wrap and never force horizontal scrolling; use title ?? filename exactly, no filesystem path. Do not infer artist, duration, album art or metadata from filenames.

## Folder and entry patterns

Connected folder: native heading (folder label), “N entries”, Rescan / Disconnect / Remove folder. Below, each entry separated by hairline border; title, media kind, then Play (available only) and Remove. Do not make entire row playable; keep independent targets and exact existing accessible labels. Remove is a neutral text/outlined button, not a trash-only glyph. No lock icons on unavailable media: unavailability is not access progression.

Disconnected folder: existing count with “not connected on this phone”; clear Reconnect action and Remove folder. Entries remain visible. Unavailable entry: “Audio · not available — reconnect the folder or remove this entry” (or Video/Media); Remove only. Do not promise reconnect will match every item: current exact unique name + size matching only within source. Ambiguous matches remain unmatched; no picker wizard invented here. Reconnect opens existing Android folder picker. A partial scan preserves prior available entries and shows existing scan summary. Do not fabricate success or imply that missing files were deleted. First 100 entries per folder, preserve “Showing the first 100. Search and paging are coming.” No new search field or paging control.

Empty: existing EmptyEmblem + “No media yet” / “Add a folder of music or videos. Everwilt only reads it; your files are never changed, moved or copied.” Then Add media folder. A connected empty folder has count zero, not the global empty state. Loading: “Loading your media library…”; load failure: existing error (no false empty). Build without native module: “Media access is not available in this build.” No action if module unavailable. Retain inFlight/busy behavior and existing operation feedback.

## Now playing

One card above folders: native heading “Now playing”, title (wrapped), native live-region status from playerStatus, plain Stop when player.playing, as shipped. Do not add Pause, Resume, seek, progress bar, speed, loop, autoplay or playlist: current SeedPlayerState has optional position/duration, but screen only refreshes on playing/suppressed/lastStop changes, and native interface exposes play and stop, not pause/seek. Do not imply those features exist. For stopped/finished/suppressed states, show exact status and omit Stop if current screen does; user may start again explicitly via available row. Headphones status currently reads “Paused: headphones were disconnected.” Preserve it, without suggesting a Resume action. A potential suppressed-start cancel affordance is a separate functional review, not part of this design. Never auto-resume on focus return or background return.

| State | Existing status |
|---|---|
| playing | Playing |
| suppressed | Can't play right now: another app is using the audio. |
| focus lost | Stopped: Wiltglass or another app took the audio. |
| headphones removed | Paused: headphones were disconnected. |
| ended | Finished. |
| background | Stopped when you left the app. |
| error | This file could not be played. |
| starting | Starting… |
| other | Not playing. |

If playing entry becomes unavailable/removed, keep current reload stop behavior and “Playback stopped: that entry is no longer available.” Remove card when no matching item/player. Preserve session-level selected subsection and playback identity, current privacy/lock behavior and focus handoff.

## Confirmation and relink

Use existing standalone plain confirmation card, not ornamental modal art. Entry: “Remove this entry from Blighted Seed?” + “The original file will stay where it is.” Folder: “Remove ‘[folder]’ from Blighted Seed?” + count and original-files-stay text as currently implemented. Remove / Cancel; do not add Undo or promise recovery. Disconnect is separate and keeps entries; do not use Remove language for it. Restore leaves portable entries disconnected; show reconnect instead of any claim that backups contain actual media or device grants. Error copy and scan summary remain current; no raw URI/path or logs in displayed diagnostics. Retain explicit confirmation for removal and current busy guard. No private content in wireframes.

## Acceptance before integration

Test current screen at 320/360/400 dp, font scale 1/1.3/1.5/2, TalkBack reading order and repeated action labels, long Unicode titles, empty folder and empty library, connected/unlinked/restored/ambiguous/partial scan, 100-entry limit, absent native module, busy/cancel/error, both focus handoffs, interrupted playback, background/relock, removal of playing item, process death and restore remount. Check no overlap or clipped actions, correct count and status, no duplicate live announcements, original files untouched. Verify against existing emulator flow; no new functionality or tests claimed run here.
