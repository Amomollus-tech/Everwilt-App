# C12 — The Everwilt grimoire

Status: owner approved exterior cover, launcher concept and splash artwork; opening behavior agreed in principle. Interior Concept 2 is the preferred working reference, not a finished screen. No app implementation or device testing in this commit.

## Artistic direction

The application itself is the grimoire, not a conventional app with a book decoration. The cover is the launcher identity. Preserve the canonical cover without regenerating it: centuries-old but cherished wine-burgundy leather, naturally worn binding and page edges, aged gold inlay, three pale iridescent opals, and an understated wilted bearded iris. Its craftsmanship is soft, intricate and organic, with restrained asymmetry. The five previously approved ornaments remain unchanged; they inform the art language rather than being repeated indiscriminately.

## Files and approval

- `grimoire-cover.webp`: canonical native-resolution master. Lossless conversion; decoded RGBA pixels checked against the approved PNG.
- `launcher-preview.png`: previously shown and approved launcher-size preview.
- `launcher-icon.png`: opaque square export composed from the canonical cover; dark burgundy surround and proportional fit. This is a production candidate, not an installed Android icon or a device-verified adaptive icon.
- `splash-reference.webp`: approved static composition for the in-app opening screen. It is a high-quality reference, not the layered animation.
- `interior-concept-02.webp`: preferred single-page portrait concept. Placeholder names, metrics, illustrations and text are not approved mechanics or data. Use neutral synthetic data in app previews.
- `manifest.json`: dimensions, format, approval status and Git blob IDs.

Splash and interior references are quality-95 WebP exports at native dimensions; no generative redraw. Original source artwork remains in the design conversation. The cover conversion preserves every decoded RGBA pixel.

## Opening experience — agreed concept

1. Android launcher shows the closed grimoire.
2. Android's system-managed splash transitions to a matching in-app scene; the book appears to enlarge from its launcher identity. Android controls the initial transition, so an exact launcher-to-book zoom cannot be guaranteed.
3. The opal clasp releases, and the front cover rotates about the spine. Keep movement graceful, physical, and quiet rather than a magical particle effect.
4. The inner cover and first page appear; the first live Dashboard is the interior of the grimoire. Avoid a visible jump to a conventional app shell.

Suggested implementation: Expo SDK 54 splash-screen integration and React Native Animated with transform/perspective/opacity. Use matching background colors and book framing across the system and custom stages. Decode/preload local assets before the transition. Animate the actual front cover, inside cover, clasp and page block as separate layers; do not distort the complete flattened book into a hinge animation. About 1.5–2 seconds for the custom sequence is an initial design target, not a mandatory loading delay. Skip or shorten on warm resume; respect reduced-motion settings and offer an immediate accessible path to the Dashboard. Optional locally stored clasp click, leather creak and paper rustle may be explored later; no autoplay requirement, network dependency or sound assets are approved here.

Needed art layers: cover without clasp, independently movable clasp and its attachment, rear/inside cover, spine and hinge, stacked page edges, first page and endpaper, matching shadows/occlusion. These have not been authored. Use the approved cover as the source for adaptations, and obtain owner approval for any newly designed art.

## Interior direction

Use Concept 2 as the starting point: one readable portrait page, visible binding and stitching at left, physical chapter tabs on the right, aged ivory parchment, burgundy and violet accents, handwritten/illuminated headings, restrained marginal botanical growth, wax seals and engraved symbols. Keep body text legible, use real text and accessible controls rather than baked-in interface text, maintain adequate tap targets and contrast, and support scrolling and font scaling. Chapter tabs should be functional navigation. The ornamental artwork and paper should not interfere with content. Dashboard, Calendar, Library and Settings remain the requested navigation destinations; artwork must not introduce unapproved app mechanics. Apply the existing engineering charter and neutral-data scope.

## Remaining C12 work and acceptance

- Produce and review Android adaptive foreground/background and monochrome versions; verify circle, squircle and other masks, small launcher sizes and light/dark themed icons.
- Produce and approve individual opening layers, interior materials and functional screen layout; implement the transition separately from this art commit.
- Produce four distinct simple SVG navigation icons, then Wiltglass rhythm glyphs, beat lights, lock-screen emblem and Blighted Seed screen layouts in priority order.
- Verify cold start, warm resume, slow load, interruption, reduced motion, accessibility, orientation, scaling and offline operation on Android. No feature is marked tested here.
- No changes to app code, dependencies, native config, database, permissions, migrations or release state. No agent merges this PR. Owner retains art approval and final release authority.
