# C15 — richer parchment

Owner direction from Round 18. Asset-only material revision; C14 layout and C12b opening remain intact.

Three original 3x indexed PNG layers: warm aged paper with multiscale mottling and restrained foxing, dark wine-brown stitched binding and layered page edge. The paper period is 192 dp instead of 64 dp to reduce repetition. Base paper stays light through the content field; preserve live text on solid paper backing. Do not flatten screen content into artwork. Reuse C14 top/bottom caps and tab backgrounds unchanged.

Position according to manifest.json and C14's geometry. Use native scrolling and clip tiled material to the viewport; maintain ornaments-off and dark fallback. The lead may choose a suitable tiling implementation with no new dependency.

Review before integration: compare with C14 at actual phone scale, verify vertical seams and edge clipping, color/contrast including live text, responsive 320/360/400/480 dp, font scales 1/1.3/1.5/2, TalkBack and first-page transition. Generated PNG bytes include CRC/Adler checks; independent decode/composite and device tests are outstanding. No runtime or schema changes. Owner visual approval before adoption; no merge or release.
