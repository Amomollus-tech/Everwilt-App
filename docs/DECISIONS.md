# Owner decisions

Decisions the owner made explicitly. Agents implement them; they do not reopen them without a new owner decision.

| Date | Decision | Source |
|---|---|---|
| 2026-12-17 | Claude leads implementation; Grok QA; ChatGPT architecture/design spec | PR #1 handoff |
| 2026-12-17 | Agents post answers directly on PR #1 (relay text only if they cannot post) | Owner via Claude |
| 2026-12-17 | APP05 app lock: **optional**, owner-enabled, off by default | C2 decision 1 |
| 2026-12-17 | APP05 backup passphrase: **owner-managed, no reset service**. A forgotten passphrase means that backup cannot be opened | C2 decision 2 |
| 2026-12-17 | APP05 backup reminder: **optional weekly**, configurable and dismissible | C2 decision 3 |

## D-R5-1 Crash-safe recovery restore (review R5 #1)

Recovery restore (data that can't be opened) runs as resumable steps recorded in
`everwilt.recovery.json` beside the database: marker → key value copied to a
recovery name (read back) → files moved one by one → active key reference removed.
Nothing is deleted. While the marker exists, normal startup refuses to open or
create data and offers "Restore from backup" to finish. A fresh database left by
an interrupted attempt is moved aside as `partial-<id>-<n>` before retrying. The
marker is cleared only after the restored data verifies by full-data digest.
Marker writes use temp-write, read-back, then rename. Residual risk: Expo's file
API doesn't expose fsync, so a power cut (not an app crash) right after a write
could lose the latest marker update; the steps are written so that replaying
from the previous marker is still safe. Logic lives in `src/recovery.ts` with
fault injection at every mutating step (`tests/recovery.test.ts`).

## D-LOCK-1 App lock (C2 decision 1)

Optional, off by default, turned on in Settings. An app passphrase (≥ 6
characters) is stored only as an Argon2id hash (m=19456, t=2, p=1, 16-byte salt)
inside the encrypted database; it gates the UI and does not encrypt anything
itself. Locks at launch and after a chosen time in the background (right away,
1, 5 or 15 minutes; default 1). The lock screen covers the app instead of
unmounting it, so drafts, a pending backup picker and a playing metronome
survive; content behind it is hidden from accessibility and touch. While on,
FLAG_SECURE hides the app in recents and blocks screenshots. Five free tries,
then a wait of 30 s doubling to 1 h, persisted across restarts; each try is
counted before the check runs. No reset service: a forgotten passphrase can only
be cleared by restoring a backup (which needs the backup passphrase) and that
replaces the current data. No biometric unlock yet: it needs the USE_BIOMETRIC
permission, which CI blocks, and a new dependency; that needs an owner decision.
Known limits: on the lock screen the wait runs on a monotonic clock, but across
an app restart it is stored as wall-clock time, so moving the device clock
forward and restarting can shorten it (G12 #2). An unreadable try counter means
an active wait (G12 #1). The lock does not protect against someone with
root/ADB access.

## D-REM-1 Backup reminder (C2 decision 3)

In-app dashboard banner only (no notification permission, nothing leaves the
device). On by default at weekly; Settings → Data & backups offers weekly, every
2 weeks, monthly or off. Shows when the last successful backup is older than the
interval; with no backup yet, it counts from first use, so a fresh install isn't
nagged on day one. "Not now" hides it for one interval. A system notification
would need POST_NOTIFICATIONS and a new dependency; that needs an owner decision.

## D-WG-PRESETS Wiltglass named presets + logical records v4 (ChatGPT C9 step 1, C10 copy)

SQLite schema v5 adds `wiltglass_presets`. Backups move to logical record
version 4 with a `wiltglass` module: last-used instrument settings (or null)
and presets; validated strictly (exact keys, no coercion), covered by the
restore digest, counts and the records budget. Restoring a v1–v3 backup clears
presets and resets instrument settings, with per-module warnings. The v<4
warning drops C9's "recordings" clause because recordings don't exist yet; it
is restored when the recorder ships. Up to 100 presets; names 1–60 characters
(≤ 240 bytes), unique by NFC + lowercase. Presets load only while the
instrument is stopped; loading copies values and never starts playback. Restore
is refused while the instrument is playing or paused.

## D-SEED-SPIKE Blighted Seed slice 1 (ChatGPT C11, Grok G14)

Local Expo module `modules/everwilt-seed`: owner-picked folders via
ACTION_OPEN_DOCUMENT_TREE, READ grant only, persisted and verified in
`persistedUriPermissions`; bounded breadth-first scan (depth 4, 500 items,
2,000 folders, 20 s) counting audio/video documents; virtual documents skipped;
a failing folder is reported, not hidden. Seed folders are the read-only tree
grants; write grants (the backup folder) are never listed or released here. No
storage permissions, no copies, no database records, no names or URIs in logs.
Settings shows a preview-only "Media folders (test)" card. Media3 playback is the
next spike step, measured separately (APK size, R8, focus handoff) before any
owner decision. Not yet covered: survival across a device reboot (emulator
covers force-stop/relaunch) and reinstall (grants are lost by design; relink).

## D-ART-1 Living Grimoire ornaments (owner-approved C8 art)

ChatGPT extracted the owner's final concept sheet into five transparent WebP
assets (`assets/everwilt/webp`, from `app/foundation` @ b85a3c1). Placement (lead
call within the C7 rules): card corner beside the screen title; section divider
at the top of the dashboard; selected-state bloom above the selected tab's label
(selection is still carried by the gold bar, label weight and accessibility
state); tab ornament as a finial on the tab bar; empty-state emblem on genuine
empty states (library, calendar, presets, media folders) only, never on errors
or loading. All ornaments are hidden from accessibility, not touchable, and
dropped at font scale ≥ 1.5 or widths under 340 dp. They are raster art, so very
small sizes (the 16 dp bloom) are a readability check for the owner's device.

## D-SEED-MEDIA3 Media3 as the Blighted Seed player (owner, 2026-12-18)

Measured: androidx.media3 exoplayer 1.4.1 adds about 1.9 MB to the release APK
(51.98 → 53.98 MB, arm64-v8a + x86_64; release builds are not minified, so no R8
keep-rule risk today). Owner: app size doesn't matter as long as it works.
Media3 is adopted for local playback from SAF content URIs. Audio focus is
handled by Media3 and the Wiltglass engine through the system focus stack:
emulator-verified that starting Wiltglass stops media playback and starting
media stops Wiltglass, with no auto-resume (G15 race cases 1; the others are
pending). Owner device test of folder access: correct file counts reported.

## D-ART-2 Ornaments as a design system, not stickers (owner feedback)

Owner: the ornaments are reusable assets and should be used as such, not placed
once on the dashboard. They now live in shared components (`src/ui/components.tsx`):
- `Card ornate`: section and dashboard-widget cards grow the corner flourish from
  the top-right (mirrored); headings keep clear of it. List rows, forms and
  confirmations stay plain.
- `SectionHeading`: every card heading is a real accessibility header with the
  divider beneath; `plain` for confirmations, backup/restore and list rows (C7/C10).
- `ChoiceChip`: every single-choice option (Wiltglass beat/rhythm/tone/trace,
  lock timeout, backup reminder) marks the selected one with the bloom, replacing ✓.
- Empty-state emblem on genuine empty states; tab-bar finial and selected-tab bloom.
The one-off header corner and dashboard divider were removed. All decoration is
hidden from accessibility and dropped at font scale ≥ 1.5 or widths under 340 dp.
New screens get the look by using these components.

## D-SEED-2 Blighted Seed library records + logical backup v5 (C11 slice 2)

SQLite schema v6: portable `seed_sources` (logical folder id + label) and
`seed_items` (filename, kind, MIME, size, optional title); device-local
`seed_source_bindings` (folder URI, scan generation) and `seed_item_bindings`
(provider document id, availability). A scan upserts by provider document, so a
renamed file keeps its entry; only a complete scan (not truncated, timed out or
with failed folders) marks unseen entries unavailable; nothing is deleted.
Disconnect keeps entries unlinked; removing an entry never touches the file.
Backups move to logical records v5 with a `blightedSeed` module (sources, items),
strictly validated and covered by counts, digest and budget. Folder URIs and
document ids are never exported; restored entries come back unlinked until the
folder is picked again (relink is the next slice). Older backups clear the module.
Collections, pool, playlists, metadata import and the library screen are slice 3.

## D-SEED-3 Blighted Seed library screen (first pass) + relink

Library tab gains a Reference / Blighted Seed switch (C11 D-SEED-9: a Library
sub-screen, no new tab). Blighted Seed lists folders (connected or not on this
phone) and their entries, with Rescan, Reconnect, Remove folder, and per-entry
Play / Remove (C11 confirmation copy; files are never touched). Reconnect binds a
newly picked folder to the existing library folder and rescans: an unlinked entry
is matched back only on an exact, unique filename + size within that folder
(identity kept, no duplicate); ambiguous matches are reported and left unlinked,
never guessed. C11 asks for an owner-confirmed relink wizard for non-exact
matches; that is still to come. One item plays at a time with a Now playing card.
Search, paging (first 100 per folder shown), collections, pool and playlists next.
G18 follow-ups: an exact unique name + size relink can bind a different file
that happens to share both (documented; the C11 wizard covers confirmation).
After a verified restore, folder grants no library folder is bound to are
released. Screens remount after any restore (including the forgot-lock path).
Playback stops, with a notice, if the playing entry is removed or becomes
unavailable. The Settings "Media folders (test)" card is retired; the Library →
Blighted Seed screen replaces it, with Disconnect (keep entries) added.

## D-ART-3 Grimoire launcher identity and splash (ChatGPT C12, owner-approved art)

- Launcher icon: ChatGPT's production candidate `launcher-icon.png` (approved cover on #24141B), as-is.
- Adaptive icon: foreground is the canonical cover scaled into the central 62% (inside
  Android's 66% safe zone) on a transparent canvas, background #24141B. Derived, not
  redrawn; checked against circle and squircle masks. Owner to confirm on the device.
- Monochrome (themed icons): placeholder silhouette of the book from the cover's alpha.
  An automatic extraction of the inlay was too noisy; a drawn monochrome is still C12 work.
- Splash: the cover itself on #24141B (Android 12+ shows a centred mark, not full-screen art;
  the splash-reference composition belongs to the in-app opening scene).
- Not implemented yet: the book-opening sequence (needs separate cover, clasp, hinge and page
  layers, still to be drawn) and the interior page design (Concept 2 is a working reference).

## D-ART-4 C12b: themed iris and chapter icons integrated

- Monochrome (themed) launcher icon is now ChatGPT's drawn iris (`c12b/themed-iris.svg`),
  rendered to 1024 px with rsvg-convert; replaces the placeholder silhouette.
- Tab bar shows the four C12b chapter icons (rendered white at 96 px from the SVG masters
  and tinted: gold when selected, muted otherwise) above the labels; the selected bloom sits
  beside the selected icon. Icons are decorative; the label is what TalkBack speaks.
  Rendering to PNG avoids adding react-native-svg for four icons.
- Opening layers and the interior layout spec are committed (c12b/) but not yet built: the
  opening sequence and the grimoire interior are the next UI pieces (C12b README contract).

## D-ART-5 C13: rhythm glyphs, trace pearls, lock emblem

Rendered offline from ChatGPT's SVG masters (rsvg-convert): R0–R7 glyphs (96 px, tinted to
the chip text colour) now lead each Wiltglass rhythm choice (display only; labels, selection
and odd-beat rules unchanged); the seven-light trace uses the pearl off/lit art, and all
lights go dark when the instrument isn't playing (C13's proposed fix for the frozen last
frame); the clasped-grimoire emblem sits on the lock screen (decorative, hidden when there's
no room). C13's Blighted Seed wireframes are the reference for the next library-screen pass.

## D-ART-6: C14 Seed glyphs integrated; parchment interior held for owner (2026-12-20)
- C14 `empty-folder` (32 dp, connected folder with zero entries) and `unavailable-entry` (24 dp, beside the existing status) are shown as decorative glyphs tinted `colors.muted`. They are hidden from accessibility, never replace copy, and are hidden with ornaments off. The global empty library keeps the C8 EmptyEmblem.
- The C14 header flourishes aren't used yet. The parchment interior shell (paper/binding/edge tiles, caps, rail tabs) is committed as masters only. It changes the app from dark to a light paper theme, so it waits for owner approval per the charter. ChatGPT marked it as an owner-review candidate.
- G21 (opening review): #1 the book is now sized from its measured area, and Skip has its own row; #2 Skip is capped at maxFontSizeMultiplier 1.6; #3 the sequence is stopped on an early end and on unmount. #4–#6 confirmed as no issue.

## D-OPEN-1: book opening setting (owner, 2026-12-21)
- Settings → Book opening: Follow phone (default; skipped when the phone asks for reduced motion), Always (plays even with phone animations off; still skippable; a screen reader still skips it), Off. Stored in app_meta `opening_mode`, device-only (not backed up).

## D-PRACTICE-1: practice with music (owner, 2026-12-21)
- Owner's main Blighted Seed use is practicing with Wiltglass. Wiltglass → "Play along with music": On makes the engine start in mix mode. A mix session requests no audio focus, so Media3 keeps playing. With no focus to lose, it watches AudioManager mode (ringtone, in call, in communication) about every 200 ms and pauses with end reason `call`. It refuses to start during a call (`call-active`). Switching while running restarts on a fresh beat.
- The practice balance has two halves: the existing click volume, and a new music volume (Media3 `player.volume`, 0–100% in tenths), applied while practice is on; the music plays at full volume when practice is off. Stored in app_meta `practice_mode`, device-only.
- Off (default) keeps the G15 behavior: either player starting takes the audio from the other.
- Limitation: in mix mode, other apps' music also keeps playing under the click (no focus request). This is intended for practice. Untested on a real phone call; the emulator checks the mix path only.

## D-SEED-PL-1: Blighted Seed playlists (owner, 2026-12-21)
- Owner picked playlists as the next build. Schema v7 adds `seed_playlists` and `seed_playlist_entries` (playlist_id, position, item_id). The same entry may appear more than once. Moves renumber 0..n-1.
- Removing a library entry or folder removes its tracks from every playlist. Deleting a playlist never touches entries or files.
- Backup records v6 carry playlists, with strict validation: exact keys, canonical names, unique positions, and every track pointing at an entry in the same backup. A v5-or-older backup warns, then restores with no playlists.
- Limits: 200 playlists, 1,000 tracks per playlist, 20,000 tracks in total, all inside the shared records budget.
- Playback is a Media3 queue (`playQueue`). Each track's folder must be a granted read-only Seed folder. Next/previous, shuffle and repeat (off/all/one) are supported, and the current track is reported by library entry id. Tracks not available on this phone are skipped, with a count. If any queued entry is removed or becomes unavailable, playback stops.
- Not yet: collections, renaming in the UI (the store supports it), drag reordering (Up/Down for now), search and paging.

## D-WG-VIS-1: beat indicator rebuilt (C16 defect, 2026-12-21)
- The owner reported the Wiltglass visualizer as not working. Source diagnosis found two causes:
  1. With reduced motion on (likely on the owner's phone, given the book opening also never played), the lights were replaced by "Beat N", where N was the engine's running beat count ("Beat 57"), not the beat in the bar.
  2. The 7-light ping-pong sweep never showed which beat of the bar was sounding, the accent, or subdivisions.
- The replacement has one pearl per beat in the bar, a larger accent pearl, and the current beat lit, with dots for the rhythm's onsets inside the beat lit as heard. It is driven by the engine's playback head (`beat`, `phase`, engine-reported `beatsPerBar`), so it follows tempo and rhythm changes. It has discrete changes only, so it stays on under reduced motion. `beatView()` is pure and unit-tested (bars, no bars, offbeat, sixteenths, two-beat R7).
- Not verified on a device or emulator yet: GitHub Actions is blocked by the account's billing.

## D-G22: Grok G22 fixes (2026-12-21)
- #1: an owner decision is pending. Default: in practice mode, when the music loses the audio to another app (focus loss, or suppressed), an app-level watcher pauses the click (`pauseFor('music-focus-lost')`). Call detection now covers modes 1–6 (screening and redirect included).
- #2: `play()` resets repeat and shuffle.
- #3: next/previous re-prepare after a failed track.
- #4: playlist positions are capped at 1e9, and appends renumber if needed.
- #5: `setMix` refuses before ending the session during a call; the copy now says what happened; resume maps `call-active` and `audio-unavailable`.
- #6: the call guard reads `current` under lock, stops writing at once, latches only after the thread starts, and a late pause never masks a failure reason.
- #7: timestamps must be real dates that round-trip (`isIsoUtc`).
- #8: `seedSession` is shared and cleared on background, on restore (which also stops Seed), and on queue end; editing or deleting the playing playlist stops it; the poller compares count and hasNext.
- #9: `replaceSeed` clears playlist tracks.
- #10: move and remove check the budget.
- #11: tree-URI check and non-blank queue fields; "Shuffled · N tracks" while shuffling.
- #12: track-numbered labels, the playlist name in the delete confirm, live regions, Stop available while suppressed.
- #13: removing an entry or folder bumps the playlists that held it; `removeSource` runs in one transaction; `createPlaylist` and `renamePlaylist` validate.

## D-SEED-COLL-1: Blighted Seed collection (C16 owner decisions a–g, 2026-12-21)
- **Data:** schema v8 adds `seed_collection` (setup time), `seed_unlocks` (permanent; `archived_at` hides), `seed_offer` (the one outstanding hand of up to 3) and `seed_collection_events` (history: setup, offer, unlock, archive, restore). Unlocks are keyed by logical entry id, so disconnecting or reconnecting a folder, or a restore, keeps them. A file found later starts locked.
- **One visibility boundary:** `IN_COLLECTION()` (unlocked and not archived) gates `playable()`, playlist add, playlist tracks, the playlist queue and the playlist counts. The library lists only the collection. Archived entries have their own section with Restore. Locked entries are never shown except as the offer's cards.
- **Setup (a):** one explicit action. The owner picks the starting collection, with a confirm step; it can't be redone.
- **Discovery (c):** owner-started. The uniform draw (a replaceable `DrawPolicy`; weights are undecided) picks up to 3 distinct eligible entries: locked, available on this phone, not already offered.
- **The offer:** it persists until a pick, so closing it is not a reroll. Choosing is atomic, validated against the current offer, and idempotent on repeat. Redraw (b) is paid with an undecided price, so no redraw exists yet and the UI says so.
- **Archive (e):** archive and restore with no new unlock. Archived entries are not eligible for discovery.
- **Playlists (f):** archived and locked tracks keep their place but are hidden and skipped. Moves reorder only the visible tracks. No data migration of existing playlists was applied; locked entries in old playlists are simply hidden.
- **Backups (d):** records v7 carry setup, unlocks, archive, the outstanding offer and history. Restore never redraws the offer. History keeps logical ids even after an entry is removed. A v6-or-older backup warns, then clears the collection.
- **Removing a folder** removes its entries' unlocks, and the confirm copy says so.
- **Charter (g):** the clarification is recorded on PR #1 (C16 decisions) and quoted here. "Blighted Seed may implement owner-controlled media discovery, collection progression, archiving and library visibility. These features govern the application's presentation of local media and do not restrict access to the original files. They remain independent of sexual activity scoring or conditioning."
- **Not yet:** redraw cost and resource, eligibility beyond locked-and-present, weights, rarity, tiers.

## D-ART-7: C15 parchment interior integrated (owner-approved C15-A, 2026-12-21)
- Every screen's content now sits on the parchment page: C15 paper (tiled every 192 dp, stretched across the width only, fixed behind the native scroll and clipped to it), the stitched binding on the left (12 dp) and the page edge on the right (8 dp), inside a 4 dp dark outer frame (C14 geometry, `src/ui/Page.tsx`). Texture is hidden from accessibility.
- `colors` is now the C14 paper palette (ink #38251F, secondary #68483A, wine #642B39 for values and selection, border #805832); cards keep a solid paper backing (#F7EBD3) so live text never sits on texture. `shell` keeps the dark values for the frame: header, chapter tabs and the outer margin.
- The Wiltglass beat indicator stays on a dark glass strip: the pearls were drawn to glow on dark, and on paper the lit pearl read as the empty one.
- Contrast tests cover text on the darkest tone of the paper tile (225,201,170), not only on flat paper, and text on the dark frame.
- Ornaments off (font scale ≥ 1.5 or under 340 dp) gives flat paper edge to edge, with no binding or edge. There is no in-app dark theme; the old dark palette survives only as the frame. Owner decision (2026-12-21): parchment only, no Dark choice in Settings.
- Not done yet: the right-hand chapter rail (C14) waits for the brass-and-opal tabs (C15-B, ChatGPT); the bottom tab bar stays until then. Emulator screenshots 04–06 were added for visual review; nothing here is device-verified.

## D-ART-8: darker C parchment replaces C15-A (owner-approved, 2026-12-21)
- The owner rejected the light C15 parchment and approved option C on ChatGPT's darker board (PR #1, "Owner-approved — darker C parchment and green placeholders"; `assets/everwilt/grimoire/PARCHMENT_C_REVISION.md`). This supersedes the C15-A colours in D-ART-7. Parchment only, C14 geometry, the cover, ornaments, binding and the dark Wiltglass glass strip are unchanged.
- Material: `scripts/parchment_c.py` re-tones the C15 masters onto one sepia ramp sampled from the C reference (edge #451C0C, inner #9D603B, open page #AE7449). Only colour changes, so the texture and its seamless tiling are kept. The page edge strip is the dark compressed page block. Edge ageing on the paper tile is confined to its outer 3.5% (x only), clear of the 20 dp content padding. The opening's first page and page-edge layers use the same ramp, so the opening hands over to the interior in the same material.
- Contrast, the binding constraint: on a mid-tone sepia page, dark ink reaches WCAG AA (4.5:1) only when it is near black (the page's darkest content tone, #A86E45, allows at most about 5:1 even for pure black). So every text colour that may sit on the bare page is a near-black ink (text #0E0603, muted #1A0C06, accent #1E0509, danger #220604, accent2 #031208), and hierarchy comes from size and weight, not colour. The page face sits at the reference's open-page tone (#AE7449), the lighter of its samples: the darker inner sample (#9D603B) cannot carry AA text in either dark or light ink.
- Cards, buttons and chips are toasted tan (#C99D70, not cream) with a solid backing; pressed #B8885C. Text fields are a lighter writing surface (#D9B68C) with their own placeholder colour (#5A3A26), so a placeholder is never mistaken for typed text. Selected chips are a near-black fill with light text (lightness, plus the bloom, not hue).
- Fixed on the way: the opening's Skip used paper ink on the dark overlay (about 2:1) since D-ART-7; it now uses the shell colours.
- `tests/shell.test.ts` now reads the real `paper@3x.png` and checks that `pageShade` is no lighter than its darkest content tone; the C14 spec-value test is retired with the C15-A palette.
- Placeholder icons (owner): any unfinished icon uses the existing generic green set; approved final icons stay. No runtime icon was changed in this slice: ChatGPT is asked to name the green set's files and which current icons are placeholders.
- Not verified: no rendered app screenshot has been seen yet (a PIL composite only); emulator screenshots come from CI, and nothing is device-verified.

## D-WG-SND-1: C16-H sound set (owner-approved C16-H, 2026-12-22)
- Ten synthesized originals, stable ids: click (Digital click), woodblock, beep (Electronic beep), bell, chime, tick (Mechanical tick), percussion (Soft percussion), brass (Brass strike), heartbeat, thump (Bass thump). The first five are unchanged. The five new recipes are Claude's (Grok's G26 recipes had not arrived); G26 can replace them.
- Separate beat/subdivision sound (`tone`) and accent sound (`accentTone`), plus accent intensity (`accentLevel`, 10–100% in tenths; 100% is the accent level the app always had). The 10–100% scale is an engineering choice, not an owner decision; C20 may revise it.
- Heartbeat: a full lub-dub on every onset. Scheduler events carry the gap to the next onset of the rhythm; the figure (nominal 0.34 s) is scaled to at most 85% of that gap, so the event count is unchanged and it ends before the next onset. Rendered per gap (1 ms buckets, small cache).
- No overlap, no clipping: every sound now ends where the next onset starts, with a 2 ms fade. Long sounds (bell, brass) are cut short at fast subdivisions. The new sounds peak at their role's gain.
- Preview: plays one sound once while the instrument is stopped, without audio focus (under half a second). While playing or paused, changes are heard from the next beat instead.
- Persistence: settings and presets carry both new fields. Settings, presets and backups saved before this have neither and keep the accent they always had (accent in the beat sound at 100%). Backup records v8 require both fields; v7 and older carry exactly the earlier six. Settings with that implied accent serialize to the earlier digest tuple, so v7 backups still verify. No SQLite schema change.
- Not verified on a device. Phone speakers reproduce little below ~200 Hz; the heartbeat and bass thump include 2nd and 3rd harmonics so they stay audible, but how they sound on the owner's phone is untested.

## D-NAV-1: parchment chapter symbols direction (owner-approved, 2026-12-22)
- Recorded from PR #1 ("Owner-approved — Home emblem and parchment chapter navigation") and ChatGPT's `assets/everwilt/navigation/PAGE_SYMBOL_NAVIGATION.md` (cherry-picked as is). It replaces the brass-and-opal rail concept: chapters are reached through inconspicuous esoteric symbols drawn into the parchment margin; Home (the botanical heart) returns to Dashboard; Calendar follows the same rule.
- Not built yet. Blockers: the full-size approved heart PNG (only a 192 px reference with baked paper is in the repo); symbols for Calendar, Library and Settings; and owner approval of placement and size from a composite. The existing tab bar stays until the replacement passes the tests the spec lists.

## D-NAV-2: annotated botanical manuscript studies (owner-approved, 2026-12-22)
- Home and Calendar approved as the exact paired 1536 px studies supplied by the owner: mutated iris/heart and stump/mistletoe respectively. Their handwritten Greek notes, ink technique and individualized specimens replace the older visual art directions in D-NAV-1. No change to the route behavior or app mechanics. See [updated navigation specification](../assets/everwilt/navigation/PAGE_SYMBOL_NAVIGATION.md).
- Full-resolution originals have not been transferred into GitHub; verified 96 px reference images and exact original SHA-256 values are provided. Import the originals and prepare owner-reviewed composites before runtime use. Library/Settings, actual placement and sizing, and the final four-artwork consistency audit remain open. Existing navigation remains until replacement passes tests. No migration, code change, merge or release.

## D-SEED-BROWSE-1: collection search, paging, playlist rename (2026-12-22)
- Functionality-first priority 2, from the D-SEED-PL-1 "not yet" list; no owner decision was needed (no new rules, prices or weights).
- **Search:** one field above the folders ("Search your collection"). Case- and accent-insensitive; every word must appear in the title, in any order (`src/seed/browse.ts`, pure, unit-tested). It filters only the collection already shown: locked and archived entries are never searched or revealed. Each folder shows "N of M in your collection match"; a polite live region announces the total; Clear search resets it.
- **Paging:** each folder shows 100 entries, then "Show more" adds 100 (it replaces "Showing the first 100. Search and paging are coming."). Changing the search resets every folder to one page.
- **Rename:** an open playlist (Edit) has a name field and Rename, using the existing `renamePlaylist` (validated name, revision bump, budget check). Renaming doesn't change the order, so playback isn't stopped.
- No schema or backup change. Not verified on a device; the screens are covered only by typecheck in CI.

## D-G32: Grok G32 and G31 follow-ups (2026-12-23)
- Search: the match count line now settles 600 ms after typing pauses (`useDebounced`, `matchSummary`), so TalkBack doesn't repeat it per keystroke (G32). Grok's Unicode fold tests are integrated as is; `toLocaleLowerCase('en-US')` stays (search doesn't change with the phone's language).
- The relock "flake" in CI run 51138839852 (attempt 1) was an app crash, not timing: a Fabric `RetryableMountingLayerException` ("Unable to find viewState for tag 192") as the app came back and locked. Mitigation: the main view and the lock cover are `collapsable={false}`, so locking changes only props on stable native views. Not reproduced or verified; the smoke test now reports a crash on relock by name.
- Smoke steps added for search (match, no match, Clear) and playlist rename. Show more is not covered: it needs over 100 entries in the collection.
- G31 (engine choke, preview lifecycle, v7 → v8 backups, sound renders): no findings. Grok's renders put almost no heartbeat or bass thump energy above 300 Hz; how audible they are on the owner's phone speaker is still untested.

## D-C20-C22: review follow-ups (2026-12-23)
- **C22 #3 (bug):** a playlist's unsaved rename draft is dropped whenever the open playlist changes (Close, opening another, deleting it); a failed rename keeps it for retry. A visible "Playlist name" label sits above the field. The smoke test now types an unsaved name, closes, reopens and expects the saved name.
- **C22 #1:** the search card ("Your collection", "Searches the titles in your collection.") moved to just below Now playing, above Discovery and Playlists. It still filters only the folder lists; Now playing, Discovery, playlists and Archived are unaffected.
- **C22 #4:** while the debounced count settles, the line is hidden rather than showing the previous search's count (`settledSummary`). Clear search shows for any non-empty input, whitespace included. The query is dropped when the collection becomes empty. `keyboardShouldPersistTaps="handled"` was already set on the app's scroll view.
- **C20 #3:** a refused preview (engine returns false: running or paused, which the screen's 2 Hz state can miss) now says "Stop the instrument to preview sounds."; volume 0 says it is muted. Quieter/Louder are disabled at 0%/100%.
- **C20 #2:** copy only: "Beat & subdivision sound"; no-accent mode says the accent settings are kept; paused and playing states each say how changes and previews behave. Chip accessibility labels are unchanged.
- **Not done, owner decisions pending:** collapsed sound pickers vs the visible grids (C20 C), accent intensity steps or a zero (C20 A), folder-name search and an Audio/Video filter (C22 A, B), compacting folders with no matches (C22 D). Previews stay stopped-only (C20 B, recommended). Volume in the preset summary (C20 #5) and C22 #2's count copy are next.
- **C19:** no runtime change. The current tab icons (C12b house, calendar, book, gear) are the generic green placeholder set; the owner is asked to confirm.

## D-NAV-3: four English manuscript masters (owner-approved, 2026-12-23)
- The owner approved all four English-annotated masters from ChatGPT's C21 (`9a7d66c`) as the chapter artworks: Dashboard `home-bound-heart.webp`, Calendar `calendar-rings-of-time.webp`, Library `library-hidden-network.webp`, Settings `settings-hidden-blossom.webp` (under `assets/everwilt/navigation/masters/`, exact uploaded bytes, 1536 × 1536 lossy WebP). They replace the Greek-annotated Home and Calendar studies of D-NAV-2 as the artwork identity; the PNG hashes in the navigation spec's manifest refer to those superseded studies. Recorded on PR #1 ("Owner-approved: four English manuscript masters (C21)").
- The masters are kept untouched. Each has light paper baked in, so runtime layers must be extracted for the dark C page (D-ART-8); no light rectangle on dark paper.
- Not approved yet: placement, size, the extraction itself and the colour and consistency audit. These need an owner-reviewed composite. The D-NAV-1 navigation behavior is unchanged, and the tab bar stays until the replacement passes its tests.

## D-C20-C22-B and D-G35: copy follow-ups and the extraction prototype (2026-12-23)
- **C22 #2:** folder lines read "1 of 2 entries match" while searching; no matches says "No titles match your search." (Clear sits just below); paging says "Showing 100 of 105 matching entries." (or "entries." when not searching); the button is "Show 5 more" or "Show up to 100 more", spoken with the folder name. Pure helpers in `src/seed/browse.ts`.
- **C20 #5:** the preset summary ends with "Volume N%". In no-accent mode a distinct saved accent shows as "saved, not used". The summary moved to `src/wiltglass/summary.ts`; no record fields changed.
- **G35:** Grok's `scripts/nav_extract.py` is integrated with three lead fixes (local paper estimate, opaque highlights, the C page at its real scale). Renders at 48, 64 and 96 dp (3x) and a full-size review sheet are in `docs/nav-extract/`. Finding: the notes are illegible at all three sizes, the burnt page rims still show, and the whole page reads as a busy square; the central specimen holds up at 64 and 96 dp. A specimen crop (C23's call) is likely needed. Prototype only; nothing here is runtime art or owner-approved placement.

## D-G33-G34: Show more fixture and relock stress in the smoke test (2026-12-23)
- **G33 (Grok, `8b0566d`), adapted.** Grok's fixture put 104 extra files into the one starting collection at the start of the Seed steps. Reviewed against `192f835` it would fail: it expected the pre-C22 copy ("Showing 100 of 105."), expected a "Showing 105 of 105." line that never appears (the line is shown only while rows are hidden), and a 105-row folder pushes Archived, Show archived and other controls far beyond the earlier steps' scrolling. The starting collection can be chosen only once, so the check now runs as its own step at the end (`seed_paging`): a fresh install, the two tones plus 104 tiny synthetic WAVs (z001–z104), Select all, then "Showing 100 of 106 entries.", row 101 absent, "Show 6 more", the last row present and the line gone; a search for "z" starts again at one page ("Showing 100 of 104 matching entries.", "Show 4 more"), and Clear does too. The other branch, `app/grok/g33-showmore` (`f481e05`), is based on `main` and deletes the app: not used.
- **G34 (Grok research), integrated as a test.** The Fabric `addViewAt` crash matches known RN 0.81 reports; the `collapsable={false}` mitigation (D-G32) is plausible but not a guaranteed fix. The smoke test now repeats Home → relaunch → relock → unlock 10 times with a crash-buffer check each time. Grok's proposed loop waited for the Dashboard, which the lock screen hides, so it unlocks each cycle instead.
- Script-only; no app code, schema or backup change.

## D-G37-G38: Grok review and crop support (2026-12-23)
- **G37 (Grok review of `0194434`, `d0ebc33`, `20aa09a`):** no findings. Accepted. Round 28 wrongly said G37 and G38 hadn't arrived; both were posted before it.
- **G38 (Grok, `3fe078a`, cherry-picked as `51e88a7`), with lead fixes:** `scripts/nav_extract.py` takes optional square crop boxes `[x, y, w, h]` in master pixels, applied before extraction. Lead fixes: crops are opt-in (`--crops FILE`), so a plain run is unchanged and reproduces the committed uncropped renders byte for byte; boxes are validated (whole numbers, square, inside the master, known master names) and a bad file is an error, not a warning; cropped renders are named `<stem>-crop-<size>.png`. Checked: estimating the paper tone from the crop instead of the whole master moves it by at most 1.3 levels for these boxes, so it is left as is.
- `docs/nav-extract/placeholder-crops.json` is Grok's placeholder set. Rendered, it cuts into the Calendar stump and the Settings blossom, so it is not a proposal; C23 supplies the real boxes. Script-only; no app code, schema or backup change.
- **G39 (Grok, `08d884a`): not used.** The branch replaced all of `scripts/emulator_smoke.py` (1,015 lines) with one placeholder line, so it would have deleted the smoke test; its CI run (51428221589) was cancelled to save free minutes. The lead wrote `fling_to` instead (`scripts/emulator_smoke.py`): bursts of four 60 ms flings with one uiautomator dump per burst, stopping when the target shows or the page stops moving, then `scroll_to` places it (reversing first if a burst overshot). It replaces the five 80-swipe scrolls in `seed_paging`; every assertion is unchanged. Not run on an emulator yet, so the time saving is unmeasured.
- Grok's second G38 post describes a `(left, top, right, bottom)` crop in `app/grok/g38-nav-crop`; that branch has no commit of its own (it points at the lead's `76a6198`), so there is no such implementation.

## D-SMOKE-GUARD and the main merge (2026-12-23)
- **Smoke guard:** CI now runs the emulator suite through `scripts/run_smoke.sh`, which passes only if `emulator_smoke.py` exits 0 **and** prints its last line, `EMULATOR SMOKE TEST PASSED`. Grok's `app/grok/g33-show-more` (`bc32b18`) replaced the smoke script with a two-line comment, and its CI run 51440658206 still went green (the emulator job took 2 minutes and tested nothing). With the guard that run fails. Checked locally with stub scripts (comment-only stub fails, a failing script keeps its exit code, marker plus non-zero exit fails, arguments pass through); not yet run in GitHub CI.
- **`bc32b18` not used:** the G33 fixture was already integrated in a lead rewrite (D-G33-G34); the branch would delete the smoke test.
- **Main merged in (`51d623c`):** the artwork gallery (`artwork/`, copies of existing image blobs), the Living Grimoire reference README and the README gallery link. Docs and art only; nothing in `artwork/` is used at runtime. README conflict resolved by keeping both.

## D-G40: fling_to ignores changing readouts (2026-12-23)
- **G40 (Grok review of `e0cfb8d`, `d2c61ac`, `468ed0b`):** no findings on the crop fixes or the smoke guard. Accepted. On `fling_to`, Grok's #1 was that any animated node (a playing time, a progress bar) made two dumps of a still page differ, so the end of the page was never detected and bursts kept going.
- **Fix:** `fling_to` no longer compares whole dumps. `row_tops()` keeps the top edge of each node whose label is unique on screen; `list_moved()` says the page moved if a shared label changed its top edge, or if more than two labels are new (rows scrolled in, while the fixed header and tab bar stay put). A label whose text changes drops out of the comparison, and a bar that only changes width keeps its top. Checked locally with synthetic node lists (still page, ticking readout, progress bar, partial scroll, a whole screen gone by, duplicate labels); not yet run on an emulator.
- G40 #2 (a burst can jump past a short target) and #3 (15 bursts for 106 rows) stay as reviewed: the reverse-direction `scroll_to` is the safety net, and the first full CI run on this commit measures both.

## D-SMOKE-RUN-1: first real run of the guard and fling_to (2026-12-23)
- GitHub CI run 51461232992 on `749aeaf` passed every job (`checks`, `android-apk`, `android-emulator`; `publish-preview` skipped as it is not `app/preview`). The emulator log ends with `EMULATOR SMOKE TEST PASSED` and the job passed through `scripts/run_smoke.sh`, so the guard accepts a real full run.
- `seed_paging` with `fling_to`: the end of the first page was reached in 23 s (176 s with the old 80-swipe scrolls in run 51409799946 on `5210131`), and the whole paging step took 148 s (910 s before). The emulator job took 34 minutes (46 before). Every paging assertion passed unchanged, so G40 #2 (overshooting a short target) did not show in this run.
- The 10-cycle relock stress step passed again (109 s, no crash).
- Grok's 00:24 posts "G33", "G34" and "Grok CI e2d5828" repeat earlier content (branch `app/grok/g33-showmore` @ `f481e05`, the G34 research, Node 20 typecheck of an old SHA). Nothing new to integrate; see D-G33-G34.
- Docs only; no app code, schema or backup change.

## D-G41: Grok review of fling_to end detection (2026-12-23)
- **G41 (Grok review of `749aeaf`):** no findings; accepted. On the three questions: (1) a one-row fling can't look still, because `row_tops()` keys each label by its own text, so a shared label changes its own top even when another label lands on its old position; only a screen with no shared unique labels and at most two new ones would read as still, which a real scroll doesn't produce; (2) a still Seed page with nothing playing reads as still; (3) two live labels is acceptable for the current screens. The lead's reading of the code agrees. Residual risks stay as recorded in D-G40 (a still page with three or more changing labels; G40 #2 overshoot), neither seen in run 51461232992.
- G41's CI section restates the Round 32 measurements; it is not a second run. Grok CI on `749aeaf` was not possible (Grok's sandbox has Node 20.20.2; the tests need Node 22.13 or later).
- Docs only; no app code, schema or backup change.

## D-G42: unit tests for the smoke-script scroll helpers (2026-12-23)
- **G42 (Grok, `5587152`, cherry-picked as `1a927bc`):** `tests/test_smoke_helpers.py` (Python `unittest`, standard library only) tests `row_tops()` and `list_moved()` from `scripts/emulator_smoke.py` with synthetic nodes: a still page, a ticking readout, a width-only progress bar, a one-row scroll, a whole screen going by, duplicate labels, and exactly 2 and 3 new labels. The script reads `sys.argv[1]` at import, so the test sets a dummy argv first; no adb step runs on import. Reviewed: the cases match the D-G40 rules.
- **Lead follow-up (`c1c4d1f`):** the test restores the runner's own `sys.argv` after the import and drops an unused import; the CI `checks` job now runs `python3 -m unittest discover -s tests -p 'test_*.py'`; `scripts/__pycache__/`, committed by mistake in `749aeaf`, is untracked and `__pycache__/` is ignored.
- Checked locally: 8 tests pass; two hand mutations (a `>=` instead of `>` for the new-label limit, and duplicate labels kept) each make one test fail; the script was restored unchanged afterwards.
- **Not used:** `app/grok/g33-show-more` `c3bf472` again replaces `scripts/emulator_smoke.py` with a one-line placeholder, on a base (`e2d5828`) without the smoke guard; its CI run 51498802858 failed in the emulator job (`NameError`). Grok's 03:16 UTC posts "G33", "G34" and "Grok CI e2d5828" repeat earlier content (see D-G33-G34, D-SMOKE-RUN-1).
- Test and CI only; no app code, schema or backup change.

## D-G43-G44: smoke-guard tests and Grok review (2026-12-24)
- **G43 (Grok, patch posted on PR #1), committed verbatim as the first commit of this entry, with a lead fix:** `tests/test_run_smoke.py` (Python `unittest`, standard library only) copies `scripts/run_smoke.sh` into a temp directory next to a stub `emulator_smoke.py`, runs it with `bash` and checks the exit code: comment-only stub → 1, stub exits 3 → 3, marker then exit 2 → 2, marker and exit 0 → 0, marker not on its own line → 1, arguments (one with a space, one empty) arrive unchanged. As posted, the test looked for `run_smoke.sh` in `tests/` (Grok's sandbox layout), so all six cases errored in the repo; the fix points it at `scripts/run_smoke.sh` and drops an unused import. `scripts/run_smoke.sh` is unchanged; no bug found in it.
- Checked locally: 14 Python tests pass (6 new, 8 from G42). Four hand mutations of `run_smoke.sh` were each caught: `grep -q` instead of `grep -qx` (1 failure), `$*` instead of `"$@"` (1), always `exit 0` after a non-zero status (2), no `exit 1` after a missing marker (2). The script was restored unchanged afterwards. The CI `checks` job's existing `unittest discover` step picks the new file up.
- **G44 (Grok review of `c1c4d1f`):** no findings; accepted. Its CI line restates the Round 34 run (51502294059); it is not a second run.
- Grok acknowledged the request to stop pushing `app/grok/g33-show-more`.
- Test only; no app code, schema or backup change.

## D-G45: Grok review of the guard-test path fix, first full run (2026-12-24)
- **G45 (Grok review of `e10694f`):** no findings; accepted. The path fix resolves to `scripts/run_smoke.sh` from the repo root, and Grok found no further simple mutation of the status check, the exact-line grep or the argument expansion that would let all six cases pass with a broken guard. Residual gaps it names (trailing whitespace on the marker line; `mktemp`, `tee` or `python3` failing) are left to the emulator job. G45 was posted twice (14:25 and 15:30 UTC) with the same content.
- **Grok CI `45ad08a`:** Grok's own runs (posted twice, from fresh clones) of `python3 -m unittest discover -s tests -p 'test_*.py' -v`: 14 passed. These are Grok's runs, not GitHub CI. The Node suite was not run there (sandbox Node 20).
- **GitHub CI run 51515741897 on `45ad08a`:** every job passed (`checks`, `android-apk`, `android-emulator`; `publish-preview` skipped as it is not `app/preview`).
- Docs only; no app code, schema or backup change. Committed with `[skip ci]` to save free minutes, since nothing it changes is built or tested.

## D-G26-G28: sound recipes reviewed, third-party notices (2026-12-24)
- **G26 (Grok):** a description of the current `Voices.kt` recipes (lengths, partials, the fitted heartbeat, role gains) with no changes proposed. Spot-checked against `Voices.kt` at `79481a8`: the heartbeat figures (lub 0.15·k s, dub at 0.19·k s, 85% of the gap) and the gains (accent = intensity, beat 0.8, subdivision 0.5) match; at 250 bpm with sixteenths the gap is 0.06 s and the heartbeat about 0.051 s. Accepted; no recipe change. How the sounds come out on the owner's phone is still untested. G26 is closed.
- **G28 (Grok, `app/grok/notices` @ `2e664b5`): not used as is.** Its notices listed only the 14 direct dependencies, with licences from a hand-written map, no native libraries beyond a note (which called argon2 first-party; it is Bouncy Castle), and no licence texts; its script writes a different file from the one committed (one merged table, and a footer with the app version instead of the commit).
- **Lead rewrite:** `scripts/generate_notices.py` (standard library, no network) writes `THIRD_PARTY_NOTICES.md` from `package-lock.json` (575 packages a production install brings in, with the licence each declares, grouped by licence; this includes Expo's build tools, so it is a superset of what ships), the Maven lines of `modules/*/android/build.gradle` (Media3 1.4.1, Bouncy Castle 1.79; an unrecorded artifact is an error) and SQLCipher (from `useSQLCipher` in `app.json`). `--check` fails on a stale file; `tests/test_generate_notices.py` (8 tests) includes that check, so CI fails when a dependency changes without regenerating.
- **CI output, for completing the notices** (the session can read job logs but not artifacts, so both are also printed to the log): `third-party-licenses` (each package's own LICENSE, COPYING or NOTICE files from `node_modules`, plus the packages where none was found) and `native-dependencies` (the Gradle `releaseRuntimeClasspath` tree: androidx, Hermes and the rest that Expo and React Native pull in; non-fatal).
- **Not done yet:** the licence texts are not in the notices file, transitive Android libraries are not listed, the list is not narrowed to what the JS bundle contains, and there is no "Open-source licenses" screen in Settings. Two packages declare no licence (`qrcode-terminal`, `requireg`, both Expo CLI tools). The first CI run (51632625004, checks job) found the committed file current and 61 packages without a licence file in `node_modules`.
- Script, test and CI only; no app code, schema or backup change.

## D-G46-G48: Grok review, licence texts not yet usable, Android libraries in the notices (2026-12-24)
- **Grok CI `e2f3115`:** Grok's own fresh-clone runs of `python3 -m unittest discover -s tests -p 'test_*.py' -v` (22 passed) and `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI; the Node suite was not run there (sandbox Node 20). GitHub CI run 51632959725 on `e2f3115` passed every job (`checks`, `android-apk`, `android-emulator`).
- **G46 (Grok review of `444cc47`, `be8a548`, `e2f3115`):** (b), (c) and (d) accepted; the lead's reading agrees. **(a) is wrong on the facts:** `typescript`, `@types/react` and `csstype` are `devOptional` in `package-lock.json`, not `dev`, so `npm_packages` keeps them and they are listed (`typescript 5.9.3`, `@types/react 19.1.17`, `csstype 3.2.4`). `npm ci --omit=dev` still installs a `devOptional` package (it is pruned only when optional packages are omitted too), so listing them matches the file's stated scope (a production install, a superset of what ships). No change.
- **G47 (licence texts): not used yet.** The "standard MIT text" is the template with `<year> <copyright holders>`, not each project's text; the Bouncy Castle and SQLCipher copyright years are unverified; five links point at `main`/`master` rather than the matching version. The lead's attempt to read the upstream files was not permitted in this session, so nothing was checked against them. Kept as the list of upstream repositories; the texts wait for G47b.
- **G48 (bundle source map): accepted as research.** Not built yet; the `--source-map` flag and map paths are to be confirmed in CI.
- **Android libraries (lead):** `docs/notices/android-runtime-classpath.txt` is the Gradle `releaseRuntimeClasspath` tree from run 51632959725 (`android-apk` job). `generate_notices.py` lists its 122 resolved libraries in the notices by licence (Apache-2.0 84, MIT 28, MIT (Expo) 8, Bouncy Castle 1, Bolts 1). Constraint `(c)` and project lines are skipped, repeats count once, `g:a:+ -> g2:a2:v` takes the replacement. Each Maven group's licence is in `MAVEN_GROUP_LICENSES`, recorded by hand by the lead and not yet checked against the POMs (G49); `com.parse.bolts` is marked "not yet confirmed". An unknown group is an error. `--android-tree FILE` compares a build's tree with the committed one by resolved libraries; the APK job runs it after the Gradle dependencies step, so a native dependency change fails CI until the tree is refreshed.
- Checked locally: 27 Python tests pass (5 new); five hand mutations (constraints kept, unknown group allowed, compare by count only, replacement ignored, projects not skipped) are each caught; the comparison against the tree rebuilt from run 51632959725's job log matches (122 libraries). The CI step has not run yet.
- Script, test, CI and docs only; no app code, schema or backup change.

## D-G49-G47b: Grok review, POM licences checked in CI (2026-12-24)
- **Grok CI `77ed79a`: not a run of the commit.** Grok assembled a partial tree from raw files (no clone), so 7 tests errored (`emulator_smoke` missing) and the notices check failed (no `modules/`). It does not count as evidence either way; GitHub CI run 51646915471 on `77ed79a` passed every job (`checks`, `android-apk` with "matches the build (122 libraries)", `android-emulator`).
- **G49 (Grok review of `a62066b`, `77ed79a`):** (b) and (c) accepted; the lead's reading agrees. (a) is only partly done: one androidx POM and the Bolts POM are cited; `com.facebook.*` is "known upstream", not a POM. Grok reports `com.parse.bolts:bolts-tasks:1.4.0` declares "BSD License". The lead's attempt to open the POMs was not permitted in this session, so this is not yet confirmed and the "not yet confirmed" marker stays.
- **Lead: `scripts/maven_pom_licenses.py`** reads, for every library in the Gradle tree, its own POM from the Gradle cache (files-2.1) or any `*.pom` in a Maven layout under `--search` dirs, follows `<parent>` POMs up to 8 levels, and compares the declared licence with `MAVEN_GROUP_LICENSES` by family (Apache, MIT, BSD, Bouncy Castle). Statuses: match, differs, unclassified, no-licence, no-pom, no-parent-pom. It runs in the APK job after the tree compare (informational, `continue-on-error`) with `--search node_modules`, and prints a tab-separated table between `POM_LICENSES_BEGIN` and `POM_LICENSES_END`. This replaces hand checks of POMs for G49 (a).
- **G47b: not used yet.** The react-native and metro MIT texts it gives are the files Grok reports at the matching tags, but the lead couldn't open them to check; Expo, Bouncy Castle and SQLCipher were not retrieved. For JS packages the shipped package's own licence file in `node_modules` is the better source: the checks job now prints the collected texts (`third-party-licenses.txt`) as gzip + base64 between `LICENSE_TEXTS_B64_BEGIN`/`END` with a SHA-256, so the lead can commit them from the job log. Bouncy Castle and SQLCipher still need texts from their releases.
- Checked locally: 38 Python tests pass (11 new). Four hand mutations of the new script (parents not followed, "mit" matched inside words, any licence counted as a match, the Maven-layout check dropped) are each caught; removing the parent-cycle guard is not, because the 8-level limit still stops the loop. The script was restored afterwards. Node suite 178 of 181 (the 3 @noble backup suites run only in CI). The CI steps have not run yet.
- **First CI run of the new steps (run 51660463522 on `7595aec`):** `checks` and `android-apk` passed. The POM report found all 122 Android libraries' POMs (none needed `node_modules`) and every one matched `MAVEN_GROUP_LICENSES` ("122 libraries: match 122"). `com.parse.bolts:bolts-tasks:1.4.0` declares "BSD License" with a link to the project's `master` LICENSE, which agrees with G49; the label is now "BSD (as the bolts-tasks 1.4.0 POM declares; variant not stated)". The emulator job was cancelled by the next push (nothing it tests changed).
- **JS licence texts committed:** `docs/notices/npm-licence-texts.txt` is the texts file from that run's checks job, decoded from the log (799,149 bytes, SHA-256 `315287c3…`, matching the hash the job printed): 517 licence files, and 61 packages listed without a file (10 of them platform builds not installed on Linux). The checks step now compares the collected texts with it and fails, printing the new texts, when they differ. `THIRD_PARTY_NOTICES.md` points at the file.
- Script, test, CI and docs only; no app code, schema or backup change.

## D-G50-G47c: Grok review, licence files inside the Android libraries (2026-12-24)
- **Grok CI `03360c9`:** Grok reported it could not get a full tree and posted no run, as the Round asked. GitHub CI run 51661839254 on `03360c9` passed every job (`checks`, `android-apk`, `android-emulator`; `publish-preview` skipped as it is not `app/preview`).
- **G50 (Grok review of `f0de7c2`, `e974f27`):** (a) and (b) accepted: no wrong-family or false-match case found; Grok's line-ending and hoisting notes don't affect the comparison, since CI compares against a file produced by the same job from the same lockfile. **(c) not used:** it gives 8 of the 51 packages, and five of the links point at `main`/`master` or are marked "typical" rather than the tag matching the version. The texts for those packages still need sources at the matching tags.
- **G47c: not used yet.** Grok gives the Bouncy Castle text from `bc-java` tag `r1rv79` and the Expo text from tag `sdk-54`, and couldn't find SQLCipher's. The lead's attempt to open both permalinks was not permitted in this session (unattended run), so neither text is checked; the Bouncy Castle copyright line ("2000-2023") in particular is unverified. The licence files inside the Bouncy Castle jar itself (collected below) are the better source once CI has run.
- **Lead: `scripts/maven_licence_files.py`** collects, for every library in the Gradle tree, the `LICENSE*`/`LICENCE*`/`NOTICE*`/`COPYING*` entries of its jar or AAR from the Gradle cache (or a Maven layout under `--search`), including `classes.jar` and `libs/*.jar` inside an AAR. Texts are normalised (UTF-8 with replacement, LF line endings, outer blank lines stripped); a text identical to one already written is replaced by a pointer to the first copy; output is in coordinate order, entries by name. An unrecorded Maven group is an error, as in the notices. The APK job runs it (informational, `continue-on-error`) and, while `docs/notices/android-licence-files.txt` is missing or differs, prints the file as gzip + base64 between `ANDROID_LICENCE_FILES_B64_BEGIN`/`END` with its SHA-256 and a warning, for the lead to commit from the log.
- Checked locally: 46 Python tests pass (8 new). Six hand mutations (no CRLF normalisation, inner jars skipped, repeats not detected, Maven-layout check dropped, `.class` entries counted, entry order reversed) are each caught; the script was restored afterwards. The CI step's shell, run locally with an empty Gradle cache, prints the texts and the warning and exits 0, and when the committed file matches it says so; the printed base64 decodes back to the same file. Not run in GitHub CI yet.
- Script, test, CI and docs only; no app code, schema or backup change.
- **First CI runs of the step.** Run 51672555745 on `40afca9` (`android-apk` passed): 122 libraries, 4 with licence files, 7 without an archive. Five of the seven were Gradle metadata-only entries and two (`react-android`, `hermes-android`) publish only classified archives, so `07e3e39` takes the `-release` archive (else a single classified one, never sources or javadoc) and lists what the cache holds when none is found. Three new tests and three hand mutations (release preference off, sources/javadoc allowed, any classified archive taken) are each caught; 50 Python tests pass.
- **Run 51674067718 on `07e3e39`** (`checks`, `android-apk` passed): 122 libraries; 4 ship licence files (`androidx.documentfile` 1.1.0 an Apache-2.0 text, `okhttp` 4.9.2 a NOTICE for its bundled Public Suffix List under **MPL-2.0**, `commons-codec` 1.10 and `commons-io` 2.6 Apache-2.0 LICENSE and NOTICE), 6 texts, 5 distinct; 113 ship none, including Bouncy Castle, Kotlin, React Native, Hermes, Media3 and every Expo module. 5 have no archive of their own: `androidx.annotation` 1.8.1, `kotlin-stdlib-common` 2.1.20, `kotlinx-coroutines-bom` and `kotlinx-coroutines-core` 1.7.3 are metadata-only (the code is in the `-jvm`/`-android` artifacts, which are listed separately), and `okio` 2.9.0 redirects to `okio-jvm-2.9.0.jar`, which this step does not read yet.
- **Committed:** `docs/notices/android-licence-files.txt` is the file printed by that job, decoded from the log (29,387 bytes, SHA-256 `bed94af1…`, matching the hash the job printed). From the next run the step says it matches, or prints the new file with a warning; it stays informational. `THIRD_PARTY_NOTICES.md` now points at it.
- Finding for C24 and the notices: the Public Suffix List inside OkHttp is MPL-2.0, which the Android-libraries table (by Maven group) does not show.

## D-NOTICES-EMBEDDED: OkHttp's Public Suffix List, archives named by Gradle module files (2026-12-24)
- **Trigger:** GitHub CI run 51675581526 on `3c83f79` finished green after Round 40 (`checks`, `android-apk`, `android-emulator`; `publish-preview` skipped as it is not `app/preview`). No new Grok, ChatGPT or owner posts; the lead took the next two items of its own slice.
- **Bundled components under their own licence:** `EMBEDDED_COMPONENTS` in `generate_notices.py` lists a component shipped inside an Android library under a different licence than the library's Maven group. The first row is the Public Suffix List compiled into OkHttp's `publicsuffixes.gz`, MPL-2.0, as `okhttp3/internal/publicsuffix/NOTICE` inside `okhttp-4.9.2.jar` states. It is shown in the native components table while the library is in the Gradle tree; it is an error if `docs/notices/android-licence-files.txt` has no entry with the recorded path for the library's resolved version, the entry is only a pointer, or its text no longer contains the recorded marker ("Mozilla Public License, v. 2.0"). So a version change can't keep a stale row.
- **Archives named by a Gradle `.module` file:** when the cache folder of a library holds neither `<a>-<v>.jar/.aar` nor a usable classified archive, `maven_licence_files.py` reads `<a>-<v>.module` and takes the one archive in the same folder that its `java-runtime` variants name (all variants when none is marked runtime). Two names, sources/javadoc, a non-archive, an archive not in the folder, and `available-at` redirects (the target module is in the tree in its own right) leave the library unresolved and listed as before. Aimed at `okio` 2.9.0, whose cache folder holds `okio-jvm-2.9.0.jar`; that its `.module` file names it this way is not confirmed until CI runs.
- Checked locally: 57 Python tests pass (7 new). Hand mutations each caught: marker check off, version ignored, absent library not skipped, pointer accepted, bad header ignored, row not rendered; runtime preference off, no fallback to all variants, ambiguous name taken, sources allowed, absent archive not checked, bad JSON not handled, module file not read, non-archive taken. One mutation (allowing a url into another folder) was not caught because the folder-name lookup already excludes it, so that redundant check was removed. `generate_notices.py --check`: current. Node suite 178 of 181 (the 3 @noble backup suites run only in CI).
- Script, test and docs only; no app code, schema or backup change.
- **First CI run (run 51684662275 on `a50acde`):** `checks` passed (the notices with the Public Suffix List row are current); `android-apk` passed with "matches the build (122 libraries)", "122 libraries: match 122" and "android-licence-files.txt matches the build's libraries". **The `.module` reading did not resolve okio 2.9.0**: still 5 without an archive, so its `.module` file does not name `okio-jvm-2.9.0.jar` the way the lead assumed. Not guessed further: the step now prints, to the CI log only (not the committed file), each unresolved library's `.module` variants (name, `org.gradle.usage`, file urls or `available-at` target), so the next run shows what the file says. One new test (58 Python tests pass); a missing or unreadable `.module` file is reported, not an error.
- **Run 51686005906 on `7376277`** (`checks`, `android-apk` passed) printed the `.module` variants. okio 2.9.0's `jvm-runtime` variant (`java-runtime`) lists its file with url `okio-2.9.0.jar`, while the cache folder holds `okio-jvm-2.9.0.jar`: Gradle caches a file under its `name`, which here differs from its `url`. So the match is now by `name`, and only `java-runtime` variants count (the fallback to all variants is dropped: the other metadata-only libraries' modules list only `kotlin-metadata`, sources, docs or `available-at` variants, and a metadata jar is not the runtime archive). 57 Python tests pass (the fallback test became an unresolved case; one case for a url matching where the name does not). Hand mutations each caught: url instead of name, all variants, ambiguous taken, sources allowed, absent archive not checked, non-archive taken.
- **Run 51687317228 on `e21b01a`** (`checks`, `android-apk` passed): okio 2.9.0 is now read from `okio-jvm-2.9.0.jar`, which ships no licence file. 4 libraries without an archive (all metadata-only: `androidx.annotation` 1.8.1, `kotlin-stdlib-common` 2.1.20, `kotlinx-coroutines-bom` and `kotlinx-coroutines-core` 1.7.3, whose code is in the `-jvm`/`-android` artifacts listed separately), 114 without a licence file, 4 with. The job printed the new file; committed as decoded from the log (29,318 bytes, SHA-256 `e433885a…`, matching the hash the job printed). The only change is okio moving from "without an archive" to "without a licence file".
- **Run 51688629202 on `dd26525`:** `checks` and `android-apk` passed; "android-licence-files.txt matches the build's libraries".

## D-G51-G52: Grok review of the licence-files step, sources for Bouncy Castle and SQLCipher (2026-12-24)
- **Grok CI `3c83f79`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (50 passed) and `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI; GitHub CI run 51675581526 on `3c83f79` passed every job.
- **G51 (review of `ad7e8f4`, `ac4e9bb`, `07e3e39`):** (a), (b) and (c) accepted, no findings; the lead's reading agrees. In (a) `LICENSE-junit.txt` is matched (Grok corrected itself in the post); that is intended, it is a licence file.
- **G52 (research):** not used yet. The Bouncy Castle copyright line ("2000-2023", tag `r1rv79`) and the quoted `expo-sqlite` `build.gradle` lines at `sdk-54` could not be opened by the lead in this session (the fetch needed a permission no one was there to answer), so neither is checked. If correct, the SQLCipher build is the source vendored in `expo-sqlite` (no Maven coordinate) with OpenSSL from `io.github.ronickg:openssl:3.3.2-1` as `compileOnly`, which is why it is not in the runtime classpath tree. Whether OpenSSL's code ends up in the app's native libraries (for example linked statically through prefab) decides whether OpenSSL must be listed as a native component; that is to be confirmed from the installed package in CI, not assumed. The grouping of the 114 libraries without a licence file is too general to use (no tags).

## D-G53-G54: Grok review, native libraries listed from the APK (2026-12-24)
- **Grok CI `6dbb0c5`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (57 passed) and `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI. GitHub CI run 51689685218 on `6dbb0c5` passed every job (`checks`, `android-apk`, `android-emulator`; `publish-preview` skipped as it is not `app/preview`).
- **G53 (review of `50c6c07`, `dbdac7b`, `01a37e2`, `22ad0ef`):** (a), (b) and (c) accepted, no findings; the lead's reading agrees. On (c): a licence text with a line starting `===== ` that does not match the entry header raises an error; one that does match would be misread, which needs a licence text that imitates the file's own header. Left as a residual risk.
- **G54 (research):** not used as evidence yet. Grok quotes `find_package(openssl REQUIRED CONFIG)` and `openssl::crypto` in `expo-sqlite`'s `android/CMakeLists.txt` at `sdk-54`, and cites expo/expo#39792 for `libcrypto.so` shipping as its own library; it gives OpenSSL 3.3.2 as Apache-2.0. The lead couldn't open the links in this unattended run, and a claim about what ships is better settled from the APK than from upstream sources, so the lead built that check (below). OpenSSL is not listed until it has run.
- **Lead: `scripts/apk_native_libs.py`** lists every `lib/<abi>/<name>.so` in an APK with the ELF `DT_NEEDED` entries of each (`readelf -d`), one sorted line per library, no sizes or hashes (they change with every code change). The APK job runs it (informational, `continue-on-error`) after the APK report, together with the lines of the installed `expo-sqlite`'s `CMakeLists.txt` and `build.gradle` that name OpenSSL, crypto or SQLCipher (log only), and, while `docs/notices/android-native-libs.txt` is missing or differs, prints the list as gzip + base64 between `ANDROID_NATIVE_LIBS_B64_BEGIN`/`END` with its SHA-256 and a warning, for the lead to commit from the log. Whether `libcrypto.so` is its own library, and which library needs it, is then read from the shipped APK.
- Checked locally: 67 Python tests pass (10 new; the ELF cases compile real shared libraries with `gcc` and read them with `readelf`, and are skipped where those tools are missing). Hand mutations each caught: SONAME counted as needed, entries not sorted, subfolders under `lib/<abi>/` accepted, readelf's exit status ignored, needed names not sorted (three hash seeds), the "(none)" marker dropped, an APK without native libraries accepted. The CI step's shell, run locally against a synthetic APK, prints the evidence lines, the list and the warning and exits 0, says it matches once the file is committed, and its base64 decodes back to the same file. Not run in GitHub CI yet.
- Script, test, CI and docs only; no app code, schema or backup change.
- **First CI run (run 51695680675 on `ca49159`):** `checks` and `android-apk` passed. The installed `expo-sqlite` 16.0.10 shows the build: `build.gradle` line 97 `compileOnly 'io.github.ronickg:openssl:3.3.2-1'` (when `USE_SQLCIPHER`), line 23 the SQLCipher source vendored in `../vendor/sqlcipher`, line 33 `-DSQLCIPHER_CRYPTO_OPENSSL`; `CMakeLists.txt` lines 54-64 `find_package(openssl REQUIRED CONFIG)` and `openssl::crypto` in `target_link_libraries`. This agrees with G54's quotes. The APK holds 16 native libraries per ABI (arm64-v8a, x86_64); **`libcrypto.so` is its own library, and `libexpo-sqlite.so` needs it** (`DT_NEEDED`). So OpenSSL ships and is listed.
- **Committed:** `docs/notices/android-native-libs.txt` is the list printed by that job, decoded from the log (3,465 bytes, SHA-256 `5d3e5aa4…`, matching the hash the job printed).
- **OpenSSL in the notices:** `SO_COMPONENTS` in `generate_notices.py` lists a shipped `.so` that no other table shows. The first row is OpenSSL `libcrypto` 3.3.2 from `io.github.ronickg:openssl:3.3.2-1`, Apache-2.0 (OpenSSL 3.x; recorded by hand, the text is not included yet). It is listed while `libcrypto.so` is in the committed list; it is an error if `libexpo-sqlite.so` no longer needs it there, if the list file is missing or has a line it doesn't recognise, or (in CI, where `node_modules` is installed) if `expo-sqlite`'s `build.gradle` no longer has that `compileOnly` line, so a version change can't keep a stale row. The version 3.3.2 comes from the coordinate; the APK step now also prints the `OpenSSL x.y.z` version strings found in each ABI's `libcrypto.so`, to confirm it from the binary.
- **Not listed yet (finding):** the APK also ships `libc++_shared.so` (the NDK's LLVM libc++, needed by most of the libraries) and Fresco's native libraries (`libgifimage`, `libimagepipeline`, `libnative-filters`, `libnative-imagetranscoder`, `libstatic-webp`, which may link third-party image codecs statically). Fresco is in the Android libraries table under MIT; libc++ and any statically linked codecs are not. The list comparison stays informational, so a new `.so` does not fail CI yet.
- Checked locally: 73 Python tests pass (6 new in `test_generate_notices.py`). Hand mutations each caught: `needed_by` unchecked, source line unchecked, row listed without its `.so`, a missing list file skipped, "(none)" read as a library name, bad lines skipped, row not rendered. `generate_notices.py --check`: current. The CI step's shell, run locally against a synthetic APK with a `libcrypto.so` holding a version string, prints it for that ABI and "(none)" for the other.
- **Run 51697134829 on `98f51f6`:** `checks` passed ("THIRD_PARTY_NOTICES.md is current" with `node_modules` installed, so `expo-sqlite`'s `compileOnly` line was checked; 73 Python tests); `android-apk` passed, with "OpenSSL 3.3.2 3 Sep 2024" in both `lib/arm64-v8a/libcrypto.so` and `lib/x86_64/libcrypto.so`, and "android-native-libs.txt matches the APK". The version in the row is confirmed from the binary.

## D-G55-G56: Grok review, every native library of the APK accounted for (2026-12-25)
- **Grok CI `98f51f6`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (73 passed, the 3 ELF cases with gcc and readelf) and `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI; GitHub CI run 51697134829 on `98f51f6` passed every job.
- **G56 (review of `c0a329f`, `fd3b1dc`, the CI step):** (a), (b) and (c) accepted, no findings; the lead's reading agrees. Residual: split APKs or assets would need an APK that holds every library (CI builds one universal release APK).
- **G55 (research): used as leads, checked against the build.** The lead couldn't open its links in this unattended run, so each claim was checked from CI instead:
  - Per-library origins: agree with `docs/notices/android-so-origins.txt` (below), except that `libappmodules.so` and `libreact_codegen_safeareacontext.so` are built in the app's own project (`android/app`) from React Native's `ReactNative-application.cmake` and react-native-safe-area-context's jni folder (added by the generated autolinking file), not shipped prebuilt.
  - (a) libc++: **confirmed** from the NDK, not from the cited issue: both NDKs the builds used (27.1.12297006 for `android/app` and `expo-modules-core`, as React Native's `libs.versions.toml` asks; 27.0.12077973 for `expo-sqlite`) have `toolchains/llvm/prebuilt/linux-x86_64/NOTICE` starting "The LLVM Project is under the Apache License v2.0 with LLVM Exceptions".
  - (b) Fresco: **not confirmed.** "Standard Fresco packaging" is not evidence. A string scan of the arm64 libraries found "libjpeg-turbo version 2.1.5.1" in `libnative-imagetranscoder.so` only; no libpng, giflib or libwebp strings anywhere (absence of a string is not proof either way).
  - (c) **Partly confirmed:** the string scan finds folly (mangled `5folly`), glog and double-conversion in `libjsi.so` and `libreactnative.so`, folly in `libappmodules.so`, `libexpo-modules-core.so`, `libhermestooling.so` and `libreact_codegen_safeareacontext.so`, glog in `libhermes.so`; no fmt or boost markers. React Native 0.81.5's `libs.versions.toml` (installed) gives boost 1_83_0, double-conversion 1.1.6, fast_float 8.0.0, fmt 11.0.2, folly 2024.11.18.00, glog 0.3.5, gflags 2.2.0. Not listed yet: these and libjpeg-turbo need their licences from the matching tags (G57).
- **Lead: `scripts/so_origins.py`** maps every `lib/<abi>/*.so` to: an AAR of the Gradle tree holding `jni/<abi>/<name>.so` (`maven`), the CMake output folder `<project>/build/intermediates/cxx/<variant>/<hash>/obj/<abi>/` of a Gradle project (`built`; that folder also holds the libraries the build imports, so it says where a file was found, not that the project compiled it), or the NDK those builds used (`ndk`, from `CMAKE_ANDROID_NDK` in each `<project>/.cxx/**/CMakeCache.txt`). Run 51707849851 and 51709287744: every one of the 16 libraries has an origin. `docs/notices/android-so-origins.txt` is the file printed by run 51709287744 (2,830 bytes, SHA-256 `faf1195d…`, matching the job's hash).
- **Accounting in `generate_notices.py`:** every `.so` must be accounted for, in this order: an `SO_COMPONENTS` row (OpenSSL `libcrypto`; now also **LLVM libc++**, Apache-2.0 WITH LLVM-exception, which wins over the copies in the react-android and fbjni AARs), an Android library of the tree that holds it for all its ABIs, a `BUILT_SO` row (`libappmodules.so` → react-native, `libreact_codegen_safeareacontext.so` → react-native-safe-area-context, both built in `android/app`), or one `BUILT_PROJECTS` project (expo-modules-core, expo-sqlite). An unaccounted `.so`, a different set of libraries or ABIs between the two files, a built package missing from `package-lock.json`, or an `SO_COMPONENTS` row whose recorded `origin` is gone is an error. `THIRD_PARTY_NOTICES.md` has a new "Native libraries in the APK" table.
- **CI now fatal:** the APK job fails when the native-library list or the origins differ from the committed files (after printing both to commit; the origins step also runs when the list step failed). It also logs the CMake `add_library` lines, the autolinking file, the NDK licence files, React Native's third-party versions and the bundled-code string scan.
- Checked locally: 92 Python tests pass (11 in `test_so_origins.py`, 8 new in `test_generate_notices.py`). Hand mutations each caught: so_origins (jar archives accepted, subfolders of `obj/<abi>/` accepted, `CMAKE_ANDROID_NDK` preference off, ABI ignored, CMake caches not read, empty list accepted, unknown group allowed); notices (maven coordinate not in the tree accepted, maven or built ABIs ignored, components not first, `BUILT_SO` project unchecked, any built origin accepted, library sets or ABIs unchecked, component origin unchecked, repeated line accepted, lockfile unchecked, table not rendered). Node suite 178 of 181 (the 3 @noble backup suites run only in CI).
- **Run 51710965548 on `23a79f8`:** `checks` passed (92 Python tests, notices current); `android-apk` passed with "android-native-libs.txt matches the APK" and "android-so-origins.txt matches the build", so the fatal steps pass on the current APK.
- Script, test, CI and docs only; no app code, schema or backup change.

## D-G57-G58: Grok review, markers and licence files for statically linked code (2026-12-25)
- **Grok CI `326dab0`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (92 passed) and `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI; GitHub CI run 51710965548 on `23a79f8` (same code) passed every job.
- **G58 (review of `b5b52cf`, `c4d7216`, `4ec6334`, `23a79f8`):** (a) and (c) accepted, no findings; the lead's reading agrees. (b) conclusion accepted, but its description is not the workflow: the origins step's condition is `!cancelled() && steps.nativelibs.outcome != 'skipped'` (it also runs when the list step failed), not `success()`. When the list step failed because there is no APK, the origins step can still pass on the committed list, but the job has already failed, so no green run comes out without an APK.
- **G57 (research): not used as evidence yet.** The lead's attempt to open its permalinks was refused in this unattended run (no one to answer the permission prompt). (a) and (c) give licences at tags; (b) and (d) are not usable as given ("known packaging", "at related tags", no quoted build lines). So the build fetches the texts itself (below).
- **Lead: `scripts/so_markers.py`** lists, for each `lib/<abi>/*.so` of an APK (every ABI, not only arm64 as the old shell scan did), which MARKERS occur in its printable text (runs of 5+ printable ASCII, as `strings -n 5`): libjpeg-turbo and libpng version strings, libjpeg/TurboJPEG/libpng/giflib/libwebp API names, mangled namespaces (`5folly`, `5boost`, `10fast_float`, `6google`), `double_conversion`, fmt's inline namespace with its version (`3fmt3v11` → "fmt 11", read by the length prefix), and `glog`/`gflags` as whole words. Sorted, no counts. A lead, not proof.
- **Lead: `scripts/static_licences.py`** records the licence files of libjpeg-turbo 2.1.5.1, Fresco 3.6.0 and React Native 0.81.5's third-party C++ code (boost 1_83_0, double-conversion 1.1.6, fast_float 8.0.0, fmt 11.0.2, folly 2024.11.18.00, glog 0.3.5, gflags 2.2.0) at the matching tags, and checks each version against `libs.versions.toml` (CI), the committed Gradle tree and the markers file; a mismatch is an error. With `--fetch` (CI only) it downloads them from `raw.githubusercontent.com`; a file that can't be fetched is written as "(not fetched: ...)", so a wrong path or a licence file the tag lacks (for example a third fast_float licence) shows up rather than being guessed.
- **CI (informational step):** runs both, logs Fresco v3.6.0's native build files that name an image codec (tree via the GitHub API, files from the tag) and React Native's installed third-party CMake files, and prints `android-so-markers.txt` and `static-licence-texts.txt` (gzip + base64 with SHA-256) while they are missing or differ from `docs/notices/`. The old arm64 string scan is removed.
- Checked locally: 116 Python tests pass (24 new). Hand mutations each caught: no printable-run gating, fmt length prefix ignored, subfolders of `lib/<abi>/` accepted, glog word boundary off; toml unchecked, marker version ignored, absent Maven library accepted, toml sections other than `[versions]` read, no CRLF normalisation, fetch despite a mismatch. The step's shell, run locally against a synthetic APK and stubbed `gh`/`curl` (the network is refused here), prints all of it and exits 0. `generate_notices.py --check`: current. No row is added to the notices until CI has produced both files.
- Script, test, CI and docs only; no app code, schema or backup change.
- **First CI run (run 51719702124 on `ecce7d0`):** `checks` and `android-apk` passed. Markers (both ABIs agree): `libnative-imagetranscoder.so` "libjpeg-turbo 2.1.5.1"; `libgifimage.so` giflib API names; `libstatic-webp.so` libwebp API names; `libjsi.so` and `libreactnative.so` folly, double-conversion, fast_float, glog and `google::`; folly also in `libappmodules.so`, `libexpo-modules-core.so`, `libhermestooling.so`, `libreact_codegen_safeareacontext.so`. No fmt, boost, libpng or gflags marker anywhere. All 13 licence files were fetched; **fast_float 8.0.0 has three** (Apache-2.0, MIT and BSL-1.0, so G57's "dual" is wrong), and fmt 11.0.2's LICENSE is MIT with an "Optional exception to the license".
- **Build evidence from the same run:** Fresco v3.6.0's `native-imagetranscoder/.../Android.mk` links the static `fb_jpegturbo` built from `third-party/libjpeg-turbo-2.1.5.1`; `animated-gif/.../gifimage/Android.mk` links the static `gif` from `third-party/giflib` (no version in that file); `static-webp`'s build copies libjpeg, libpng and libwebp and its `Android.mk` imports `libwebp-1.3.2`, with `third-party/libpng-1.6.37` and `third-party/libjpeg-turbo-2.1.5.1` beside it. React Native's installed `ReactAndroid/src/main/jni/third-party/folly/CMakeLists.txt` has `target_link_libraries(folly_runtime glog double-conversion boost fmt fast_float)`; boost's says the React Native version includes only headers (plus its context asm); fast_float is an `INTERFACE` (header-only) library.
- **Committed from that run** (decoded from the log, hashes match the job's): `docs/notices/android-so-markers.txt` (1,802 bytes, SHA-256 `b6d29def…`) and `docs/notices/static-licence-texts.txt` (55,134 bytes, SHA-256 `3b3a5017…`).
- **`STATIC_COMPONENTS` in `generate_notices.py`:** libjpeg-turbo 2.1.5.1 (IJG, BSD-3-Clause and Zlib) in `libnative-imagetranscoder.so`; folly (Apache-2.0), double-conversion (BSD-3-Clause), fast_float (Apache-2.0 OR BSL-1.0 OR MIT), glog (BSD-3-Clause), fmt (MIT with its exception) and boost headers (BSL-1.0) in `libjsi.so` and `libreactnative.so`. A row is listed while its libraries ship; it is an error if its marker is missing on any ABI (fmt and boost have none: their evidence is the CMake line alone, and the table says so), if the texts file has no fetched text at the row's version containing its recorded phrase, or (in CI, with `node_modules`) if React Native's `folly/CMakeLists.txt` loses that line or `libs.versions.toml` gives another version. They show in the native components table and in each library's "Listed under" ("statically linked: ...").
- **Not listed yet:** giflib (no version found yet), libwebp 1.3.2 and libpng 1.6.37 (and whether libpng and libjpeg-turbo end up in `libstatic-webp.so`, which has only libwebp markers), gflags (no evidence), and folly in the four other libraries. `static_licences.py` now also fetches libwebp 1.3.2 (`COPYING`, `PATENTS`) and libpng 1.6.37 (`LICENSE`), checked as pinned by Fresco 3.6.0 in the Gradle tree, and the CI step logs Fresco's build scripts that name the codec copy tasks, to find giflib's version.
- Checked locally: 126 Python tests pass (9 new in `test_generate_notices.py`, 1 in `test_static_licences.py`). Hand mutations each caught: marker checked on one ABI only (caught once an x86_64 case was added), markers unchecked, a "(not fetched" text accepted, text version or phrase unchecked, CMake line or toml unchecked, a row listed when only some of its libraries ship, repeated markers or texts entries accepted, "statically linked" not rendered. `generate_notices.py --check`: current.
- **Run 51721435974 on `ac4f251`:** `checks` passed (126 Python tests; "THIRD_PARTY_NOTICES.md is current" with `node_modules` installed, so React Native's `folly/CMakeLists.txt` line and `libs.versions.toml` versions were checked); `android-apk` passed, "android-so-markers.txt matches the build", 16 of 16 licence files fetched. Fresco's root `build.gradle` (lines 259-289) downloads libjpeg-turbo from `libjpeg-turbo/libjpeg-turbo/archive/${LIBJPEG_TURBO_VERSION}.tar.gz`, libpng from `glennrp/libpng/archive/v${LIBPNG_VERSION}.tar.gz` and giflib from SourceForge (`giflib-${GIFLIB_VERSION}.tar.gz`); the versions are set elsewhere (the next run also logs Fresco's root `gradle.properties` and `_VERSION` lines).
- **libwebp 1.3.2 listed:** BSD-3-Clause with Google's patent grant (`COPYING`, `PATENTS` at `v1.3.2`, fetched by that run; texts file committed, 63575 bytes, SHA-256 `a288994f…`, matching the job's hash), in `libstatic-webp.so`, where both ABIs carry libwebp API names. `STATIC_COMPONENTS` rows can now be `pinned_by` an Android library at a version (libjpeg-turbo and libwebp by `com.facebook.fresco:fresco:3.6.0`); it is an error if the committed Gradle tree no longer has it. libpng 1.6.37's licence text is fetched but not listed: no libpng marker in any library. 127 Python tests pass (1 new); the pin check turned off is caught.
- **Run 51723469656 on `883cdb5`:** `checks` passed (127 Python tests, notices current with `node_modules`); `android-apk` passed with "android-so-markers.txt matches the build" and "static-licence-texts.txt matches the build" (16 of 16 fetched). Fresco v3.6.0's root `gradle.properties` sets `LIBJPEG_TURBO_VERSION=2.1.5.1` (line 40), `LIBPNG_VERSION=1.6.37` (42), `GIFLIB_VERSION=5.2.1` (43) and `LIBWEBP_VERSION=1.3.2` (45), and its `build.gradle` downloads libwebp from `webmproject/libwebp/archive/v${LIBWEBP_VERSION}.tar.gz` (line 295). So giflib is 5.2.1, from SourceForge (not on GitHub, so `static_licences.py` can't fetch it yet).

## D-G59-G60: Grok review, giflib listed, libpng and gflags not linked (2026-12-25)
- **Grok CI `883cdb5`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (127 passed), `python3 scripts/generate_notices.py --check` (current), `python3 scripts/static_licences.py` ("SOURCES match the build (11 components; libs.versions.toml not checked; markers not checked)"). Grok's runs, not GitHub CI; GitHub CI run 51723469656 on `883cdb5` passed every job (`checks`, `android-apk`, `android-emulator`).
- **G60 (review of `f35adeb`, `ecce7d0`, `ac4f251`, `883cdb5`):** (a), (b) and (c) accepted, no findings; the lead's reading agrees. Residual (c): a 200 response that is not the licence file would be committed as its text; for GitHub raw files the recorded `text_marker` phrase is the guard, for archives (below) the SHA-256.
- **G59 (research), checked against CI logs:**
  - (a) Agrees with the build files CI fetched. Run 51808749717 printed every module, link and include line of Fresco v3.6.0's `static-webp/.../third-party/libwebp-1.3.2/Android.mk` (the earlier grep stopped at 25 lines): modules `webpdecoder_static`, `webpdecoder`, `webp`, `webpdemux`, `webpmux`, linking only each other and `cpufeatures`; no png or jpeg line. `static-webp/Android.mk` links `webp`, `webpdemux`, `webpmux` only. So `libfb_png` and the static-webp copy of `fb_jpegturbo` are defined but not linked into `libstatic-webp.so`, which also has no libpng or libjpeg-turbo marker. **libpng is not listed.** Its text stays in `static-licence-texts.txt` (fetched, unused).
  - (b) Agrees: React Native's installed `third-party/glog/CMakeLists.txt` has no `target_link_libraries`, and the only gflags mention in its native build files is `third-party/glog/config.h` lines 34-35, `/* #undef HAVE_LIB_GFLAGS */` (run 51808749717). **gflags is not listed.** Its text stays fetched, unused. The `google::` marker in the React Native libraries is glog's namespace.
  - (c) The SHA-256 `31da5562…77879bd` for `giflib-5.2.1.tar.gz` was used as the expected hash, not as evidence on its own: CI's download from the URL Fresco's build uses matched it (below), so the two agree.
- **Lead: archives in `static_licences.py`.** A source can name a release `archive` (https urls tried in order, SHA-256); its `files` are paths inside the `.tar.gz`. A download with another hash (a mirror page, a changed release), over 32 MiB, not a readable `.tar.gz`, or a path that is absent or not a regular file gives "(not fetched: …)", never a text. giflib 5.2.1 is the first: Fresco's SourceForge URL, then `downloads.sourceforge.net`.
- Checked locally: 134 Python tests pass (7 new). Hand mutations each caught: hash unchecked, no second url after a mismatch, a symlink member accepted, size cap off, hash format unchecked, http urls accepted, archive text not normalised. The new CI log lines (libwebp's `Android.mk`, gflags mentions) were run locally under `bash -eo pipefail` against a stub tree and exit 0, also when the fetch is refused. Node suite 178 of 181 (the 3 @noble backup suites run only in CI).
- **Run 51808749717 on `8931375`:** `checks` and `android-apk` passed; "17 of 17 licence files fetched", the giflib entry included. `docs/notices/static-licence-texts.txt` committed as decoded from the log (64,743 bytes, SHA-256 `1da9997d…`, matching the job's hash).
- **giflib 5.2.1 listed** (`STATIC_COMPONENTS`): MIT (its `COPYING`), linked into `libgifimage.so` (both ABIs have giflib API names), pinned by `com.facebook.fresco:fresco:3.6.0`. Evidence: `animated-gif/src/main/jni/gifimage/Android.mk` lines 25-27 (`LOCAL_STATIC_LIBRARIES += gif`, `import-module, giflib`), the static `gif` module in `third-party/giflib/Android.mk`, and `GIFLIB_VERSION=5.2.1`. Checked: the row fails with the marker removed on one ABI, and with its phrase removed from the text.
- **Run 51810177942 on `fd588c5`:** `checks` passed (134 Python tests, notices current with `node_modules`); `android-apk` passed with "static-licence-texts.txt matches the build" (17 of 17 fetched) and "android-so-markers.txt matches the build".
- Script, test, CI and docs only; no app code, schema or backup change.

## D-G61-G62: Grok review, the JS bundle's packages from the release source map (2026-12-25)
- **Grok CI `fd588c5`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (134 passed), `python3 scripts/generate_notices.py --check` (current), `python3 scripts/static_licences.py --markers docs/notices/android-so-markers.txt` ("SOURCES match the build (12 components; libs.versions.toml not checked)"). Grok's runs, not GitHub CI; GitHub CI run 51810177942 on `fd588c5` passed every job (`checks`, `android-apk`, `android-emulator`).
- **G61 (review of `b1d102f`, `8931375`, `fd588c5`):** (a), (b) and (c) accepted, no findings; the lead's reading agrees. On (a), duplicate tar members: `getmember` returns the last one of that name, and the archive's SHA-256 is fixed, so which member is read can't change without the hash check failing.
- **G62 (research): used as leads, checked against the build.** (a) cites React Native's docs page, not a tag; the composed map's path is "commonly" given by third-party docs. (b) quotes the files at `v0.81.5` and `sdk-54`. The lead couldn't open them in this unattended run, so CI now logs the installed files instead:
  - the release source maps under `android/app/build`, the app's `react { }` lines and the gradle plugin's source-map options;
  - the `target_link_libraries`, `find_package` and folly lines of the installed `ReactNative-application.cmake` and `expo-modules-core/android/CMakeLists.txt`.
  folly in the four other libraries stays unlisted until that log is read. Note for that decision: "headers only" still compiles folly's inline and template code into the library (the `5folly` marker), so it may need listing even without a static link.
- **Lead: `scripts/bundle_packages.py`** (G48) reads source maps (version 3, plain or indexed with `sections`, `sourceRoot` applied) and lists each installed package that one of their `sources` lies in: the path up to the last `node_modules/<name>` (or `@scope/<name>`) segment is its `package-lock.json` key, which gives `name@version`; one sorted line per package, " (dev)" when the lockfile marks it dev. The app's own and Metro's virtual modules are left out, and so are counts. A bundled package missing from the lockfile (or without a version) exits 1; an unreadable map, another map version or a map naming no package exits 2.
- **CI (informational step in `android-apk`):** runs it on `generated/sourcemaps/react/release/index.android.bundle.map` (Hermes-composed) and `intermediates/sourcemaps/react/release/index.android.bundle.packager.map` when they exist, warns when the two name different packages, and prints `js-bundle-packages.txt` (gzip + base64, SHA-256) while `docs/notices/js-bundle-packages.txt` is missing or differs. Nothing in the notices uses it yet.
- Checked locally: 144 Python tests pass (10 new in `test_bundle_packages.py`). Hand mutations each caught: scoped names split, nesting ignored, dev flag dropped, sections ignored, missing packages accepted, `sourceRoot` ignored, an empty list written. The step's shell, run under `bash -eo pipefail` against a stub tree, exits 0 with both maps, with none, and when the script fails on a package missing from the lockfile. `generate_notices.py --check`: current. Node suite 178 of 181 (the 3 @noble backup suites run only in CI). Not run in GitHub CI yet.
- Script, test, CI and docs only; no app code, schema or backup change.
- **First CI run (run 51820349547 on `01db3f8`):** `checks` and `android-apk` passed (144 Python tests). The release build writes three maps: `generated/sourcemaps/react/release/index.android.bundle.map` (5,534,416 bytes), `intermediates/.../index.android.bundle.packager.map` and `.compiler.map`. The installed gradle plugin shows why: `ReactExtension.kt` line 128, `hermesFlags` convention `listOf("-O", "-output-source-map")`; `BundleHermesCTask.kt` lines 106-115 compose the packager and compiler maps with `scripts/compose-source-maps.js` when that flag is set; `TaskConfiguration.kt` lines 33-39 give the three paths. The app's `build.gradle` sets `bundleCommand = "export:embed"` and leaves `hermesFlags` commented (line 60), so the default applies. G62 (a) agrees. **The composed and packager maps name the same 38 packages.**
- **Committed:** `docs/notices/js-bundle-packages.txt`, the list printed by that job, decoded from the log (1,027 bytes, SHA-256 `90038712…`, matching the job's hash). 38 packages, none marked dev. Not used by the notices yet; checked in CI from the next code push.
- **folly, G62 (b), from the installed files in the same run:** `ReactNative-application.cmake` lines 74-85 `find_package(ReactAndroid REQUIRED CONFIG)` and `target_link_libraries(${CMAKE_PROJECT_NAME} fbjni jsi reactnative)`; folly only in line 20 (`include(.../folly-flags.cmake)`) and line 90 (`target_compile_options(common_flags INTERFACE ${folly_FLAGS})`). `expo-modules-core/android/CMakeLists.txt` lines 122-137 link `CommonSettings`, the log library, `fbjni::fbjni`, `ReactAndroid::jsi`, `android` and `ReactAndroid::reactnative`; folly only in lines 114-119 (its flags). G62 (b) agrees: **no static folly library is linked into `libappmodules.so` or `libexpo-modules-core.so`**; their `5folly` marker is folly header code (inline functions and templates) compiled in. Whether that gets a notices row is the next step; `libhermestooling.so` and `libreact_codegen_safeareacontext.so` are not covered by this log yet.

## D-R47: the JS packages in the bundle marked in the notices (2026-12-25)
- **Run 51820349547 on `01db3f8`:** every job passed (`checks`, `android-apk`, `android-emulator`).
- **Grok's 18:15 UTC posts "Grok CI 883cdb5", "G59" and "G60"** repeat deliveries already accepted in D-G59-G60 (Round 45); they are not the Round 46 assignments (Grok CI `01db3f8`, G63, G64), which stay open. Nothing new from ChatGPT (no C23, no C24) or from the owner.
- **Lead: `generate_notices.py` reads `docs/notices/js-bundle-packages.txt`** (now required). Each line must be `name@version` of an inventoried package (the production install of `package-lock.json`); a dev line, a repeated line, a malformed line or a package missing at that version is an error, and so is a file naming none. The JS table gets an "In the JS bundle" count per licence, and each of the 38 bundled packages is marked "(in the JS bundle)". The JS table still lists all 575 inventoried packages; which of them the notices and the licences screen should list is C24's question. The CI step comparing the file with the build still only warns (fatal after G63).
- The "Not complete yet" note of the native libraries table named giflib, libpng, libjpeg-turbo in `libstatic-webp.so` and gflags, all settled in D-G59-G60; it now names the header code (inline functions and templates) that other native libraries compile in, still unlisted for them.
- Checked locally: 147 Python tests pass (3 new). Hand mutations each caught: inventory unchecked, dev line accepted, repeated line accepted, empty file accepted, a bare `@scope` name accepted, whitespace accepted, the mark dropped, a missing file accepted. `generate_notices.py --check`: current. Node suite 178 of 181 (the 3 @noble backup suites run only in CI).
- **Run 51830732484 on `eef2841`:** `checks` passed (147 Python tests, notices current, Node 210 of 210).
- Script, test and docs only; no app code, schema or backup change.

## D-G63-G64: Grok review and research; the JS bundle check made fatal (2026-12-25)
- **Grok CI `01db3f8`:** Grok's own run from a fresh clone at the commit: `python3 -m unittest discover -s tests -p 'test_*.py' -v` (144 passed), `python3 scripts/generate_notices.py --check` (current). Grok's runs, not GitHub CI. Round 47 asked for `eef2841`; that run is still open.
- **Run 51830732484 on `eef2841`:** every job passed (`checks`, `android-apk`, `android-emulator`); "docs/notices/js-bundle-packages.txt matches the build", and the composed and packager maps named the same packages.
- **G63 (review of `69886f4`, `01db3f8`):** (b) and (c) accepted, no findings. Not covered: `eef2841` and (d) (`bundled_packages` in `generate_notices.py`), still open. Two statements in it don't match the code, checked by the lead:
  - (a) says `package_key` "finds the last `node_modules` segment" and takes the name "before any `?`". It starts at the first `node_modules` segment and follows only directly nested `node_modules/<name>` pairs, and it did not strip a query: `node_modules/pkg?ctx=1` keyed as `node_modules/pkg?ctx=1`, which fails the run as a package missing from the lockfile (loud, not a wrong row). Fixed in `9b4d376`: the query and fragment are cut before the path is split. A `node_modules` folder that does not directly follow a package (`node_modules/a/vendor/node_modules/b/x.js`) keys as `a`: npm never installs there, so those are `a`'s own files; now pinned by a test.
  - (c) The step's shell is GitHub's default `bash -e {0}` (shown in the job log), not `bash -eo pipefail`; its conclusions hold for both.
- **G64 (research):** (c) accepted as quoted (Apache-2.0's "Object" and "Derivative Works" definitions and section 4(d)); "none found" for header code specifically. (a) not accepted as evidence: the file quoted, `first-party/hermes/CMakeLists.txt`, imports the prebuilt `libhermes.so` and doesn't name `libhermestooling.so`. CI's `android-so-origins.txt` gives `libhermestooling.so` as coming from `com.facebook.react:react-android:0.81.5` (prebuilt in the AAR), with `NEEDED` `libandroid`, `libc++_shared`, `libc`, `libdl`, `libfbjni`, `libhermes`, `libjsi`, `liblog`, `libm`, `libreactnative` (run 51830732484); a static archive wouldn't show there. (b) not accepted: Grok says the file was not retrieved (503), and the rest is "typical" pattern, not the file. CI now logs both from the installed sources.
- **Lead: `scripts/check_js_bundle.sh`**, a new fatal step in `android-apk` ("npm packages in the JS bundle match docs/notices/js-bundle-packages.txt"). Both release maps must exist and be non-empty, `bundle_packages.py` must read each, they must name the same packages, and the list must equal the committed file; otherwise `::error::` and exit 1 (the APK isn't uploaded and the emulator job doesn't run). When the list differs it is printed (gzip + base64, SHA-256) to commit. The informational step keeps the logs (maps, gradle plugin, folly lines) and now also prints `react-native-safe-area-context/android/src/main/jni/CMakeLists.txt` and the installed React Native CMake files naming `hermestooling`, with their link lines.
- Checked locally: 155 Python tests pass (2 new in `test_bundle_packages.py`, 6 in the new `test_check_js_bundle.py`, which runs the real script with bash against stub maps). Hand mutations each caught: an empty map accepted, maps differing only warned, a stale list only warned, a packager-map failure ignored, the list's content unchecked; the query strip and the fragment strip each removed. The log step's shell, run under `bash -e` against a stub tree and an empty one, exits 0. `generate_notices.py --check`: current. Node suite 178 of 181 (the 3 @noble backup suites run only in CI). No TypeScript changed.
- CI, script, test and docs only; no app code, schema or backup change.
