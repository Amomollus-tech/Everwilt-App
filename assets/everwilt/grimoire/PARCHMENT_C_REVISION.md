# Owner-approved visual revision — darker C parchment
Date: 2026-12-21. Supersedes the lighter C15-A material approval and its existing runtime colors in D-ART-7; does not change the parchment-only decision, C14 geometry, or functionality-first priority.

## Approved direction
The owner selected C (Grimoire Parchment) on the darker second design board, after rejecting the first board as too bright. Preserve the existing cover, approved ornaments, dark shell, binding geometry, and Wiltglass dark glass strip. Page faces are warm deep sepia/toasted walnut, subtly mottled, with substantially darker compressed brown edges. No bright cream, yellow cast, new decorative border, or baked-in text. Match the actual cover's aged page block. The approved board is an art reference, not an instruction to adopt its sample ornaments or two-page layout.

The accompanying C-reference.jpg is a small crop from the approved board for color/texture direction only, not a runtime tile. Indicative median RGB sampled from the original board: selected C inner region #9D603B; darker C edge #451C0C; open-page central area #AE7449; page stack #48200D. These are reference samples, not final UI tokens. Do not lighten the approved design back to the old cream palette.

## Placeholder icons — owner decision
Any icon that is still a placeholder uses the existing generic green icon set. Reuse the current generic green assets/style rather than inventing another placeholder set. Existing approved final icons remain intact. Keep icon labels, accessibility semantics and selected-state cues; do not depend solely on green for selection. No unrelated icon redesign is requested.

## Lead integration
- Replace the C15-A paper material and edge treatment consistently in the runtime page, opening animation and relevant interior previews. Keep the existing geometry, native labels, scrolling and ornaments-off fallback. No new theme toggle.
- Prepare clean seamless 3x material layers separately from the concept board. Retune paper, ink, borders, card backing and secondary text together so all content remains legible on actual darkest paper and flat fallback; WCAG AA contrast for text and non-text controls. Avoid large bright cream cards that undermine the approved appearance. Validate with real rendered screenshots before claiming a visual match.
- Preserve functionality and existing layout behavior; no schema changes. Keep cosmetic changes scoped and do not block functional development. Claude owns runtime integration and preview build under the charter; no merge or production release authorized.
- Verify tile seams, opening-to-interior continuity, placeholder icon consistency, font scaling, narrow screens and contrast tests. Report the exact build SHA and tests actually run; physical-device verification remains separate.

Status: owner approved visual direction and placeholder policy. Runtime material replacement, tests and preview rebuild not yet performed by this commit.
