# gridplace

Pin your wplace arts to one board and watch them live.

The board fills the window. The app bar (top) holds Add art, My arts, Files,
Undo, Compare and Appearance; the floating dock (bottom centre) picks the
arrangement — Free, Grid, Sorted or Collage — and each arrangement's
setting. Drop or paste `.wplace` files anywhere in the window to add them.
Right-click (or long-press) an art for Zoom / Statistics / Delete.

## Using it

| Key | Does |
|---|---|
| `Ctrl/Cmd+K` | command palette (every action, searchable) |
| `?` | keyboard shortcuts list |
| `N` | add art (`.wplace` files) |
| `M` / `1`–`4` | next arrangement / pick one: grid, sorted, collage, free |
| `T` | tidy the free layout (closes gaps) |
| `C` | invert pixels that changed since you turned Compare on |
| `L` | list of arts (delete there; `Ctrl+Z` or the list's undo brings it back) |
| arrows / `WASD` / `Tab` | select an art; `Enter` or a click zooms in |
| `P` | show/hide the layout dock |
| `Space` (art selected) | grab / drop the art for keyboard moving |
| `Alt+L` | cycle light·dark·auto (no menu opens) |
| Stats button (zoomed-in art) | completion %, per-colour remaining |
| `Esc` / double-click empty space | zoom out |

Free arrangement: drag an art to move it, drag any corner to resize. Export and import live under
**Files** in the app bar (top right); backups are JSON (`gridplace-board` v1).

## Themes

One theme: **Retro CRT**, in light and dark versions. Switch light/dark/auto
from **Appearance** in the app bar (top right), or press `Alt+L` to cycle
instantly. An older saved theme choice simply becomes Retro CRT.

## Limits and saved data

- Up to 100 arts, 40 million pixels in total, and at most 2048 px on a side per art. Larger or
  damaged entries are left out and listed on load instead of breaking the whole board.
- A board saved in this browser expires after **30 days** without a visit. Five days before that the
  app warns and offers an Export. A board that cannot be read is copied to quarantine and never
  overwritten until you choose Restore or Discard.

## Gridplace

Deployed on Cloudflare Pages (free tier) with a small Cloudflare Worker for
art stats. See `.agents/features/art-stats.md` for the stats design.
