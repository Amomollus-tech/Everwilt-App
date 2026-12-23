# Everwilt artwork gallery

The central, owner-facing visual library. This is independent of application delivery and is not a declaration that every development asset is approved. Original app paths on development branches are preserved; gallery entries are copies of existing Git blobs, not destructive moves.

## Manuscript masters

[<img src="approved-manuscripts/calendar-rings-of-time.webp" alt="Rings of Time — Calendar" width="230">](approved-manuscripts/calendar-rings-of-time.webp)

Rings of Time — Calendar

[<img src="approved-manuscripts/home-bound-heart.webp" alt="Bound Heart — Home" width="230">](approved-manuscripts/home-bound-heart.webp)

Bound Heart — Home

[<img src="approved-manuscripts/library-hidden-network.webp" alt="Hidden Network — Library" width="230">](approved-manuscripts/library-hidden-network.webp)

Hidden Network — Library

[<img src="approved-manuscripts/settings-hidden-blossom.webp" alt="Hidden Blossom — Settings" width="230">](approved-manuscripts/settings-hidden-blossom.webp)

Hidden Blossom — Settings

## Approved Wiltglass — Striga (witchweed)

[<img src="wiltglass/striga-interface.png" alt="Wiltglass Striga interface" width="230">](wiltglass/striga-interface.png) [<img src="wiltglass/striga-research-folio.webp" alt="Wiltglass Striga research folio" width="230">](wiltglass/striga-research-folio.webp)

Full-screen UI and matching implementation reference. Upper opal returns to Home; manuscript is reference material for the developer, not a required in-app page.

## Collections

| Collection | Images | Purpose |
|---|---:|---|
| [Approved Manuscripts](approved-manuscripts/README.md) | 4 | C21 master set |
| [Navigation Emblems](navigation-emblems/README.md) | 11 | Design references and implementation art |
| [Wiltglass](wiltglass/README.md) | 22 | Approved Striga masters and timing assets |
| [Dashboard](dashboard/README.md) | 2 | Design references and implementation art |
| [Grimoire](grimoire/README.md) | 26 | Design references and implementation art |
| [Interface Designs](interface-designs/README.md) | 31 | Design references and implementation art |
| [Animation Assets](animation-assets/README.md) | 44 | Design references and implementation art |
| [Archived Concepts](archived-concepts/README.md) | 4 | Earlier versions |

## Artwork workflow

- Owner-approved artwork belongs in the appropriate gallery category on main, with a descriptive filename, status and source/implementation reference.
- Keep the gallery independent of PR #1; application developers may derive runtime assets from approved masters without changing them.
- Preserve previous versions under archived concepts; never silently replace approved masters.
- Keep artwork-only changes separate from application code. Record exact paths and approval status in this gallery.
- [Machine-readable source inventory](inventory.json) records every existing image version imported in this consolidation.
