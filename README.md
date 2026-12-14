# gridplace

Pin your wplace arts to one board and watch them live.


## Using it

Everything is hidden until needed. Move the mouse to the bottom edge (or tap the bottom centre on a
phone) to show the tools; on a first visit the dock stays out on its own until the first tool is used.

| Key | Does |
|---|---|
| `N` | add art (`.wplace` files) |
| `M` / `1`–`4` | next arrangement / pick one: grid, sorted, collage, free |
| `T` | tidy the free layout (closes gaps) |
| `C` | highlight recent changes in **cyan** |
| `L` | list of arts (delete there; `Ctrl+Z` or the list's undo brings it back) |
| arrows / `WASD` / `Tab` | select an art; `Enter` or a click zooms in |
| `Esc` / double-click empty space | zoom out |

Free arrangement: drag an art to move it, drag any corner to resize. Export and import live under
**Files** in the dock; backups are JSON (`gridplace-board` v1).

## Limits and saved data

- Up to 100 arts, 40 million pixels in total, and at most 2048 px on a side per art. Larger or
  damaged entries are left out and listed on load instead of breaking the whole board.
- A board saved in this browser expires after **30 days** without a visit. Five days before that the
  app warns and offers an Export. A board that cannot be read is copied to quarantine and never
  overwritten until you choose Restore or Discard.
- Everything stays in `localStorage` under keys starting `gridplace-`: `gridplace-board`,
  `gridplace-expires`, `gridplace-quarantine`, `gridplace-probe`, `gridplace-tab-labels`,
  `gridplace-cleared`, `gridplace-hint-seen`, `gridplace-mode` and `gridplace-sort`.
- Compare keeps a baseline of the tiles it has delivered (bounded by a memory budget) and tints
  changed pixels cyan; it never reads wplace's cross-origin pixels into app code.

## [Gridplace](https://gridplace.vercel.app/)

## Development

```sh
npm install
npm run dev              # http://localhost:5173

npm run lint             # oxlint
npm test                 # Node suites (layout, refit, schema, reducer, storage, tiles, tracker,
                         # queue, back stack, polling, security, equivalence)
npm run bench            # layout benchmark on the 100-art fixture
npm run test:equivalence # frozen engine vs current layout (EQUIV_CASES=5000 for the full gate)
npx playwright install chromium   # once, for the browser tests
npm run test:e2e         # builds, then runs Playwright against the production bundle
npm run test:perf        # slow, quiet-machine performance harness
```

The browser tests use Chromium. `PW_BROWSER=firefox|webkit` switches engine and
`PW_CHANNEL=msedge` runs in the installed Edge (`$env:PW_BROWSER="firefox"` in PowerShell).

## What changed in the rework

- **Durable board:** versioned documents with revisions and tab sync, quarantine and recovery,
  a 30-day deadline with warning, retry on quota failure, and exportable backups that reject
  oversized or duplicate arts.
- **Pure layout core:** `src/board/model/layout/` holds the tree engine, shrinking packing,
  snapping and reconcile. Results are behaviourally identical to the frozen engine
  (`tests/equivalence.mjs`, 5001 cases / 45 003 operations); the 100-art benchmark is ~6–7× faster.
- **Tiles:** one deduplicated, prioritised, concurrency-limited loader with an LRU byte budget,
  pause on hidden/offline/save-data, and staggered refresh slots.
- **Compare:** token-based per-art trackers compare only areas a tile actually delivered; missing
  first frames become baselines instead of false changes.
- **Interaction:** drag/resize paints tiles, ghost and guides imperatively on the compositor and
  commits once on drop; Escape/blur abort restores storage byte-for-byte; reduced motion skips both
  glide and FLIP. Touch drag and keyboard select/zoom/add/delete/undo are covered.
- **UI:** one status slot with a fixed priority order, first-run teaching that retires after one use,
  self-hosted Pixelify (wordmark and empty state only), split CSS with flat surfaces and checked
  contrast, listbox/option board semantics with focus-managed prompts.
- **Security/offline:** strict CSP without inline styles or third-party fonts, COOP/CORP/HSTS,
  same-origin-only service worker with a bounded asset cache and an offline fallback.

Details, measurements and residual risks are in `.agents/plan/06-performance.md` and
`.agents/plan/07-testing-and-risks.md`.

## Deploying

Vercel, with the project root set to `frontend` (the framework preset is Vite; `vercel.json` also sets
the build command and `dist`). It is a static site: Vercel serves only the app shell, about 102 kB
gzipped, while tiles come straight from wplace and the board stays in the browser. On Hobby's 100 GB a
month that is roughly 800,000 first visits, there are no functions to time out, and a build takes under
a second.

Two things to keep in mind: Hobby is for personal / non-commercial use, and going over an allowance
pauses the project until the 30-day cycle ends. The security headers and service-worker caching rules
live in `vercel.json` and `public/sw.js`; `vite preview` does not send the headers, so check a preview
deployment after changing `vercel.json`.
