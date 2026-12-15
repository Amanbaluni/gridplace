# AGENTS.md

# CRITICAL RULES - MUST FOLLOW

## RESPONSES

- Keep responses concise and to the point - unless the user asks otherwise

## PLANNING MODE

- Always ask clarifying questions
- Never assume design, tech stack or features

## CHANGE / EDIT MODE

- Never implement features yourself when possible - use sub-agents!

- After completing features (large or small), always run commands like lint, type check and next build to check code quality

## TESTING

- Use any testing tools, libraries available to the project for testing your changes
- Never assume your changes simply work, always test!
- If the project does not have any testing tools, scripts, MCP tools, skills, etc. available for testing, ask the user whether testing should be skipped.

## UI DESIGN

- App improves upon https://wplace.live design language.
- Users can see the whole dashboard clearly with most UI elements hidden and only exposed when needed.
- Always follow the UI design system when creating or reviewing components or pages.
- Flat surfaces and 1px lines; the pixel-stepped language belongs only in art selection and corner grips. No glows. The one gradient is the tile loading sweep (it means "still loading"); a shadow belongs only to a surface that floats over the board — dialogs, dock, status rail, name tag, the dragged art — and the primary button carries a 2px bevel.
- Pixelify Sans is only for the wordmark and the empty-state headline; it is self-hosted in `public/fonts/`, not loaded from Google Fonts. Everything else uses the system UI stack.
- Cyan (`rgb(46,216,255)`) means changed pixels and Compare; red is reserved for danger and failed saves. Do not reuse either hue for decoration.
- One status slot at top centre; only one message at a time, in priority order: save failure, expiry warning, undo prompt, toast, name flash.
- The dock is visible on first run and hides at rest after the first tool use; the board itself carries no persistent chrome. It is six cells wide in every arrangement: a mode's own setting (Tidy / A–Z) floats as a square, opaque accent block off its left edge instead of taking a seat, and its glyph is the state it is in; on a phone a press also shows a toast, since the cells have no labels.
- Styles live in `src/styles/tokens.css`, `board.css`, `panels.css`, `modals.css`, `arttile.css`. Use tokens, keep every colour/font/radius there, and use classes instead of React `style={{}}` (the CSP has no `'unsafe-inline'`, and `tests/security.mjs` enforces this).

## Scope

- Static Vite + React 19 SPA. There is no backend: the board lives in `localStorage` and art tiles are loaded directly from wplace.
- Every npm command runs in `frontend/`; the repository root has no `package.json` (the README snippets assume you are already there).
- Deployment is Vercel free tier with the project root set to `frontend` (Vite preset, output `dist`).
- No new runtime dependencies (React and ReactDOM only) and no new backend. Ask before adding either.
- CI (`.github/workflows/ci.yml`) runs lint, `npm test`, build, then Chromium e2e on push/PR.
- Rework notes, measurements and risk records live in `.agents/plan/`; `10-hardening.md` is the newest summary and the current invariant list (before it: `09-harbor-block.md` for the UI overhaul, `08-final-report.md` for the layout rework). `README.md` is the user-facing doc.

## Commands

Run from `frontend/`:

```sh
npm ci
npm run dev                          # Vite on http://localhost:5173
npm run lint                         # oxlint; also fails on a dead suppression comment; no formatter or typecheck
npm test                             # all Node suites (12, incl. equivalence)
node tests/logic.mjs                 # run one suite directly
node tests/equivalence.mjs           # 14 seeded cases + the real fixture; EQUIV_CASES=5000 for the full gate (~hour)
npm run bench                        # layout benchmark table on the 100-art fixture
npm run build
npx playwright install chromium firefox webkit   # once
npm run test:e2e                     # all Playwright tests (Chromium by default)
npm run test:perf                    # perf harness; not part of test:e2e
npx playwright test e2e/board.spec.js
npx playwright test -g "dragging"    # filter by test name
```

- The Node suites are plain `.mjs` scripts importing `src/...` directly; there is no test runner, watch mode, or per-test filter. `npm test` runs logic, refit, schema, reducer, storage, tiles, tracker, queue, backStack, polling, security, equivalence; every suite now exits non-zero when a check fails.
- The oxlint rule set is recorded in `frontend/.oxlintrc.json` (`no-unused-vars`, `react-hooks/exhaustive-deps`, `react/set-state-in-effect`, the react rules). `npm run lint` passes `--report-unused-disable-directives`, so an `eslint-disable` comment that stops suppressing fails the gate; keep every comment live or delete it.
- `tests/storage.mjs` installs fake `window`/`document` globals before importing the storage module. `tests/logic.mjs` and `tests/refit.mjs` still print a human summary (`N passed, N failed`, `allGood`), but they also set the process exit code.
- Playwright runs against the production build: its `webServer` runs `npm run build && npm run preview` on port 4173, not the dev server. The service worker only registers in production.
- Playwright reuses an existing server on 4173 locally (`reuseExistingServer: !CI`), so kill any stale server on that port (preview or dev) before trusting e2e results.
- Browser selection: `PW_BROWSER=firefox|webkit`, or `PW_CHANNEL=msedge` to use installed Edge. On PowerShell, set these with `$env:PW_BROWSER="firefox"` first.
- Engine limits in the suite: touch drag is driven through CDP (Chromium only); the offline-reload test is Chromium only (Firefox/WebKit `setOffline` fails the main-frame navigation before the worker can answer); `changes.spec.js` and `tiles.spec.js` set `serviceWorkers: "block"` on WebKit so route stubs see tile requests. Always run Chromium first, then spot-check Firefox/WebKit after UI or gesture changes.
- `e2e/perf.spec.js` is excluded from CI and `test:e2e`; it is machine-specific. `PERF_REPORT=1` prints its JSON without touching `e2e/perf-baseline.json`; `PERF_UPDATE=1` rewrites that baseline.
- Before finishing, match CI: `npm run lint && npm test && npm run build`, then `npm run test:e2e`.

## Architecture

- `src/pages/BoardPage.jsx` is the orchestrator; `src/components/Board.jsx` owns viewport/canvas DOM and pointer gestures; `src/components/board/` holds `DragSession.js` (imperative drag/resize, one commit on drop), `TileLayer`, `OverlayLayer` and `EmptyState`; `src/hooks/useBoard.js` owns arts, layout, undo, and persistence.
- Layout math is pure and Node-testable in `src/board/model/layout/` (`trees`, `packing`, `spatialIndex`, `snap`, `moveResize`, `reconcile`, `refit`, `arrangements`). `src/utils/layout.js` and `src/utils/arrangements.js` are re-export shims kept for old import paths. `src/board/model/` also holds `limits.js` (all caps), `schema.js` (validation), and `location.js` (canvas bounds). `src/board/state/` holds the board reducer.
- `src/utils` holds canvas/DOM helpers (`tileDrawing.js`, `changeTracker.js`, `workQueue.js`); `src/services/*` is browser I/O: `persistence.js` (storage, quarantine, the excluded-arts hold, expiry, `saveState.savedAt`), `syncChannel.js` (two tabs), `boardFile.js` (import/export), `tileService.js` (tile loading), `tileRefresh.js` (refresh slots).
- `useBoard` keeps `{ arts, home, homeRatio }`. `home` is the saved free layout; the free layout shown is always `refitTree(home, homeRatio, viewportRatio)`, while non-free modes are computed separately by `arrange`. Do not make window resizes rewrite or reflow `home`; only user actions (e.g. drag, resize, add, remove, tidy) should replace it with a new `homeRatio`.
- Layout rectangles are fractions of board width/height (height = 1). `grid`, `sorted`, and `collage` are computed on the fly; `free` is the persisted arrangement. Collage shuffling is seeded.
- Undo is in-memory only: 30 steps, cleared on reload and when another tab's board is adopted through `syncChannel`.
- `tests/legacy/` is a frozen copy of the pre-rework layout engine; `tests/equivalence.mjs` compares it with the live modules on seeded boards. Never edit the frozen copy to make a test pass.
- Drag and resize are pointer gestures only. The keyboard can select, zoom, add, delete and undo; moving or resizing an art from the keyboard is not implemented.
- One tile loader (`tileService.js`): dedupe by `tx/ty/version`, priorities 0/1/2 (visible/near/off-screen), four concurrent requests, a 48 MB decoded-byte LRU, a 15 s per-request timeout that clears `img.src`, paused when hidden/offline/`saveData`, and a generation token (`abortAll`) that discards results from a cancelled wave. The budget is sized so one 2048 px art's 3×3 tiles stay resident for a refresh wave. Do not add a second image cache.
- Change tracking is per-art (`createChangeTracker`): blend passes only (`lighten`/`difference`/`color-dodge`/`luminosity`), never a pixel read, cyan overlay from the `--change` token, baselines keyed by a per-draw token. One comparison runs at a time; `trackingBudget()` returns the device-scaled steady budget plus the ~48 MB transient peak, and only arts that fit are tracked.

## Data and network constraints

- Persistence uses `localStorage` keys prefixed `gridplace-`. A board expires after 30 days without a visit (warning from day 25); `startSession()` runs before React mounts, and `keepAlive()` renews the deadline hourly. Any new persistent key must use the prefix so `wipeSaved()` clears it. The known keys are `gridplace-board`, `-expires`, `-quarantine`, `-excluded`, `-probe`, `-tab-labels`, `-cleared`, `-hint-seen`, `-mode`, `-sort`.
- Arts a stored board holds but this version cannot read are kept raw in `gridplace-excluded`; the mount save is skipped while they are held, and closing the list releases the copy and saves. `saveState` is `{ ok, pending, blocked, rev, reason, savedAt }`; `savedAt` follows load, save, retry, restore, wipe and an adopted remote write, and the My arts foot shows it as "Last saved HH:MM" (never the status rail).
- Backups are JSON `{ type: "gridplace-board", version: 1, ... }` in both directions; keep that shape. Every cap lives in `src/board/model/limits.js` and is enforced by `schema.js`/`boardFile.js`: 100 arts, 40M total pixels, 2048 px per side, 20 MB file, 100-char names, 256-deep layout. These are memory and security boundaries; keep `parseBoardFile` sanitizing and rejecting duplicate or oversized arts. Damaged storage is quarantined, never overwritten.
- wplace tiles load cross-origin without CORS, so their canvases are tainted. Never read pixels with `getImageData`/`toDataURL`/`toBlob` in app code; `changeTracker.js` intentionally compares pictures using canvas blend modes. The e2e tests work around this with screenshots or by rewriting the tile origin (`openBoardReadable`).
- The tile host (`TILE_HOST` in `src/services/tileService.js`) and the CSP in `frontend/vercel.json` are linked: the CSP's only external image allowance is `https://backend.wplace.live`. Changing the tile host means changing both; the e2e route stubs and `tests/security.mjs` import `TILE_HOST`, so they follow it.
- Pan, zoom, drag, and resize are written straight to the DOM in `useCanvasView`/`useTileGeometry`/`DragSession`; do not move per-frame work into React state. Background canvas work is sliced by the `workQueue` factory.
- The service worker registers only in production and caches same-origin shell/assets; it intentionally ignores wplace tiles. Add new offline shell files to `SHELL` in `public/sw.js` and bump its cache name when the shell changes (currently `gridplace-v6`); the minimal offline page is `public/offline.html`, whose rules live in `public/offline.css` because the CSP has `style-src 'self'`, and the worker's fallback string links the same file. `vite preview` does not send the `vercel.json` headers, so check CSP/cache changes on a Vercel preview deployment.
- `tests/fixtures/board-2026-12-11.json` is the shared real 32-art board used by both the Node and Playwright suites; keep it stable unless the change is intentional. `tests/fixtures/board-large.json` is the generated 100-art / 38.5M-px board used by benchmarks and the perf spec.
