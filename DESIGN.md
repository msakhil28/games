# Card Room — Neutral Spatial Glass / OLED

## Approved direction
visionOS-inspired neutral smoky glass on a pure OLED black canvas. No blue gradients or neon glow. White and silver edge highlights, restrained depth, readable typography. Game pieces retain their functional colors. This supersedes the earlier Arcade blue palette.

## Materials
Canvas #000; surface #181818; control #272727; text #f6f6f6; secondary #b5b5b5; edge white at 16% opacity. Primary actions silver with dark text. Red/green reserved for meaningful game actions. Use shared CSS tokens, subtle rim lighting and minimal backdrop blur. Dark-first appearance in this iteration; system light theme requires a separate approved design.

## Layout and navigation
Featured/last opened game with Play Now, actual recently played and favorites, compact game library and search. Three columns on normal phones, two on very narrow phones, adaptive columns and split layout on wide screens. One four-track floating navigation capsule; vector icons, nonwrapping labels, minimum 44px touch targets. Avoid duplicate safe-area padding. Preserve accessible focus, reduced motion and reduced transparency.

## Gameplay and PWA
Apply neutral shared controls, settings, player panels, multiplayer and charcoal poker felt. Keep original game artwork and functional colors on boards. Preserve route hashes, game logic, localStorage keys, offline precache and multiplayer/voice behavior. No invented players, balances or sample data in production. Existing app icon remains until explicitly redesigned.

## Validation
Run source and cache checks and verify all routes, favorites, search, settings, rotation, offline recovery, multiplayer reconnect and voice. Inspect narrow phones, unfolded screens, iPad portrait/landscape and desktop before declaring visual completion. Do not treat mockups as runtime screenshots. No main merge until approved.
