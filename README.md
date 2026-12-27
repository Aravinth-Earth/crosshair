# Crosshair

A two-hand coordination game. Left hand on `W A S D`, right hand on the mouse:
keep both reticles inside their drifting rings. Own theme, own origin.

**Live:** https://crosshair.332321.xyz · Source: this repository

## What it is

Plain HTML, CSS and JavaScript. No build step, no framework, no runtime
dependencies. The repository is the deployable artifact.

- `index.html` — the game
- `privacy.html` — what it stores
- `styles.css` — all styling (dark, system fonts)
- `js/i18n.js` — English + Tamil dictionary
- `js/store.js` — local profile (`localStorage` key `ch.v1`): records, last 20 runs, titles, unlocks
- `js/stats.js` — the personal dashboard renderer
- `js/game.js` — loop, input, audio synth, metrics, screen wiring
- `scripts/build-version.mjs` — writes `js/version.js` from `VERSION` + git metadata at deploy time
- `test/` — Node tests for the profile logic

## Game

- **Rings:** two rings drift, one per half. Keep **both** reticles inside their rings for 1.2 s to score a pair.
- **Score:** pair = 100 × combo, plus 10 × combo per second in sync. Combo +1 per pair (max ×99), breaks under 25 % sync.
- **SYNC:** starts at 100, drains while either reticle is out (faster if one sits in the other half), refills while both are pinned. At 0 the run ends.
- **Ramp:** each pair shrinks the rings ×0.955 and speeds them up ×1.085; every 12 s the rings swap sides.
- **Difficulty:** Warm-up (slower, wider rings, 15 s swaps) · Standard (12 s) · Hardcore (faster, smaller rings, 9 s, harsher drain).
- **Practice (unlocked by normal runs):** Left drill, Mouse drill (5 pairs in a run), Slow-Mo (6,000), Mirror (40,000). Never saved.
- **Keys:** `Space` start · `R` restart · `P` / `Esc` pause · `S` stats · `M` sound · `F` fullscreen · `L` language.

## Run locally

```bash
python3 -m http.server 8201
# http://127.0.0.1:8201/
```

## Tests

```bash
node --test test/store.test.mjs
```

## Deploy

Cloudflare Workers static assets. `wrangler.jsonc` sets the asset directory and
the custom domain, so a merge to `main` deploys through Workers Builds;
`npx wrangler deploy` does the same by hand.

Live: https://crosshair.332321.xyz

## Telemetry

The page loads one first-party counter from its own origin (`/e.js` → `/e`),
provided by the `insights` Worker. It sets no cookie and stores no identifier.
The game emits bounded events through `window.insights(name, value)` only while
the tracker is present (local dev has none, so calls are no-ops): `twin:start`,
`twin:pair` (progress, pace, sync at each pair), `twin:swap`, `twin:break`,
`twin:abandon`, `twin:end` (pairs, combo, sync time, duration, breaks, rank),
`twin:hands` (mean miss distance per hand, off-field seconds), `twin:sync`
(average sync, red-zone seconds, swap recovery, swaps), `twin:pb`,
`twin:practice` and `twin:save_failed`. Values are fixed codes and capped
numbers; see `privacy.html` for the full table. Each game also sets one random
in-memory code (`window.__insightsGameId`) to group its own events; it is
cleared when the run ends. No score is sent per event — only counts and capped
ordinals. `VERSION` supplies the build string.

---

## License

Copyright (C) 2026 Aravinth Shanmugam ([@Aravinth-Earth](https://github.com/Aravinth-Earth))

AGPL-3.0 — see `LICENSE`.
