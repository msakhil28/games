# Card Room — Arcade + Spatial Glass

## Direction
Artwork-led Apple Arcade-inspired editorial layout with visionOS-inspired floating controls. Original assets only; no Apple branding. Keep the Card Room name and all nine games.

## Materials and tokens
System font; 24–48px editorial titles, 16px game titles, 12–14px supporting text. Canvas light #eef1f7 / dark #11151e; surface #fff / #202735; ink #172033 / #f7f8fc; secondary #505d71 / #b6bece. Cards 22px, hero 30px, dock 30px. Glass reserved for controls and sheets; opaque artwork and game boards. Use one static backdrop blur layer where practical, with opaque fallback.

## Layout
Two-column game library on phones, three from 700px, four from 1000px. Keep friends and active-room entry prominent. Dock offers home, library, friends and settings; hide during play. Respect safe-area insets, rotation, standalone PWA and keyboard input. Touch controls at least 44px. System light/dark for shell; extend to game chrome only after contrast review. Reduced motion and reduced transparency honored.

## Preservation
Do not alter game rules, multiplayer protocol, voice, local storage keys or saved progress. Keep route hashes and existing settings handlers. Reuse existing bundled assets and cache list. Do not deploy branch to production.

## Review gates
Phase 1: editorial home and dock. Phase 2: original game artwork, recent games, favorites, and settings polish. Phase 3: each game and multiplayer screens, adaptive layouts, PWA metadata and icon review. Test all routes, offline cold start, existing saves, room reconnection, voice opt-in, keyboard navigation, light/dark, reduced motion/transparency, iOS standalone portrait/landscape and tablet. No main merge before approval.

## Responsive polish
Use equal inline safe-area gutters, 16–32px. On wide screens use the available width and an editorial split layout; keep boards square and use adjacent flexible control panels. Do not use zoom as the primary responsive strategy. Dock selection tracks home/library scroll and settings modal. Use vector icons, semantic glossy control materials, visible keyboard focus, and accessible contrast. Verify on narrow phones, unfolded/foldable viewport sizes, iPad portrait/landscape and desktop; test rotation and all nine games before claiming full validation.
