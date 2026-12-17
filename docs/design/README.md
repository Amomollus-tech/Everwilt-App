# Everwilt — Living Grimoire visual direction

**Owner-approved artistic direction, 2026-12-17.** These four concept renders establish the appearance to work toward. Claude remains implementation lead; ChatGPT provides design specifications and Grok independent review.

## Concept reference inventory

Original PNGs prepared in the conversation, 941 × 1672 px each. **Image upload is pending:** the available GitHub connector does not expose a direct local binary-file handoff. The supplied reference package contains the original, unmodified PNGs at the paths below. Do not mark the images present until all four are committed and checked against these hashes.

| Screen | Intended path relative to this README | SHA-256 |
|---|---|---|
| Dashboard | `references/dashboard.png` | `b2a7201af9901efdca473d7f803920d2a3fc9a2f72864dadc6bdb6a30950586d` |
| Calendar | `references/calendar.png` | `202dbec4f2470c0ac5a5c84ceb757f2010b1ef6911e63c39385d4f5fb5e3d7dd` |
| Library | `references/library.png` | `da7b56107d0d428c8a8c2df118e44c0922be88501fa76c4e743c37b6c58f9c62` |
| Settings | `references/settings.png` | `de319edc287250c507a0fe27cc979f83a4483828822c881f9babe6c88e9d3481` |

## Artistic direction

Everwilt should feel like a living arcane grimoire: an enchanted botanical artifact, not a flat productivity dashboard or literal parchment document.

- Rich, dark organic surfaces: obsidian, forest green, aged leather, bark and carved stone.
- Grown, intertwined vine and thorn framing, delicate gilded cracks and filigree, occasional wax seals, violet flowers and crimson petals.
- Luminous emerald veins and localized magical illumination. Organic emblems, illustrated books, hourglasses and botanical motifs.
- Refined antique-gold and parchment-colored typography. Decorative serif headings, legible body text and numerals.
- Subtle, optional ambient motion and interaction feedback: gentle illumination along vines, blooming selection indicators and small organic transitions. Respect reduced-motion preferences and avoid distracting continuous motion.

## Development guidance

These are **art-direction references**, not exact layout contracts or application screenshots. Labels, dates, counts, charts, illustrated entries and backup examples are fictional placeholder content, not canon, real data, approved functionality or verified security claims. Preserve C1 accessibility requirements and C2–C5 functional/data contracts. No new mechanics or defaults are authorized.

Develop reusable decorative assets, responsive ornamental frames, icons, texture layers, section headers and selection states around real native components; do not use a full-screen screenshot as the functional interface. Keep assets independent of record content, controls and data. Text and input areas must be legible; preserve accessible names, contrast, 48 dp targets, font scaling and screen-reader support. Maintain honest empty/error/loading and backup states. Test on actual Android dimensions, including reduced motion and performance. Reference files are documentation-only and must not be bundled wholesale into the APK.

The owner approved moving development in this visual direction. Continue functional work without waiting for final art polish. Claude may propose implementation increments and report trade-offs through PR #1. Owner retains final merge and release authority.

## Reference completion checklist

- [ ] Upload the four original PNG files under `docs/design/references/`.
- [ ] Verify their SHA-256 values against the inventory above.
- [ ] Confirm all four are viewable from this branch; update this inventory's pending status only after verification.
