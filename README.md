# gridplace

Pin your wplace arts to one board and watch them live.


## Using it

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
  `gridplace-expires`, `gridplace-quarantine`, `gridplace-excluded`, `gridplace-probe`,
  `gridplace-tab-labels`, `gridplace-cleared`, `gridplace-hint-seen`, `gridplace-mode` and
  `gridplace-sort`.


## Development

Run `npm ci` and `npm run dev` in `frontend/`; the app opens on http://localhost:5173. The browser
tests build and preview the app on port 4173. Locally they reuse an existing server on that port, so
stop any stale preview or dev server there first — otherwise the tests can run against old code.


## [Gridplace](https://gridplace.vercel.app/)




