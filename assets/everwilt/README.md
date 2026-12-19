# Everwilt decorative UI assets

The final approved concept sheet is included as the visual reference. Five transparent raster ornaments were extracted directly from that sheet without regenerating the artwork.

- `png/`: lossless RGBA masters at native extracted resolution.
- `webp/`: lossless WebP versions with alpha, for application use.
- `manifest.json`: dimensions and original sheet bounds.

The source was flattened onto black, so edge transparency is reconstructed rather than original layer alpha. Very dark soft shadows may differ on lighter backgrounds. Use on dark grimoire surfaces. Each export includes 8 px transparent padding; preserve aspect ratio when rendering. The faint tab outline is retained in the tab ornament. Do not stretch to a fixed aspect ratio.

These are extracted raster assets, not vector SVGs or independently rendered high-resolution masters. No artificial upscaling was applied.

## C12 — Grimoire identity and opening

See [grimoire/README.md](grimoire/README.md) and [grimoire/manifest.json](grimoire/manifest.json) for the owner-approved exterior, launcher and splash artwork, preferred interior reference, and agreed opening concept. The original five-ornament manifest remains unchanged.
