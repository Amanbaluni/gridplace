# gridplace

Pin your wplace arts to one board and watch them live.

The window is a docked shell: a sidebar (search, My arts, Changed,
Appearance, Restore/backup, activity and storage), a toolbar above the
board (arrangement — Free, Grid or Collage — and each
arrangement's setting, plus Undo, Expand and Add art), and an inspector
(right) with the selected art's completion and a board overview. On a
phone the sidebar becomes a drawer opened from the logo, and the toolbar
is a one-row bottom dock. Drop or paste `.wplace` files anywhere in the
window to add them. Right-click (or long-press) an art for Zoom /
Statistics / Delete.

## Using it

| Key | Does |
|---|---|
| `Ctrl/Cmd+K` | command palette (every action, searchable) |
| `?` | keyboard shortcuts list |
| `N` | add art (`.wplace` files) |
| `M` / `1`–`3` | next arrangement / pick one: free, grid, collage (Grid's strip sorts A–Z / newest / largest) |
| `T` | tidy the free layout (closes gaps) |
| `C` | invert pixels that changed since you turned Compare on |
| `L` | list of arts (delete there; `Ctrl+Z` or the list's undo brings it back) |
| arrows / `WASD` / `Tab` | select an art; `Enter` or a click zooms in |
| `P` | show/hide the board toolbar |
| `F` | expand the board to the full window (chrome collapses; `Esc` exits) |
| `Space` (art selected) | grab / drop the art for keyboard moving |
| `Alt+L` | cycle light·dark·auto (no menu opens) |
| Stats button (zoomed-in art) | completion %, per-colour remaining |
| `Esc` / double-click empty space | zoom out |

Free arrangement: drag an art to move it, drag any corner to resize. Export and import live under
**Restore/backup** in the sidebar; backups are JSON (`gridplace-board` v1).

## Themes

One theme: **Paper**, in light and dark versions with four accent colours
(cobalt, ember, moss, plum). Switch light/dark/auto and accent from
**Appearance** in the sidebar, or press `Alt+L` to cycle the mode
instantly. An older saved theme choice simply becomes Paper.

## Limits and saved data

- Up to 100 arts, 40 million pixels in total, and at most 2048 px on a side per art. Larger or
  damaged entries are left out and listed on load instead of breaking the whole board.
- A board saved in this browser expires after **30 days** without a visit. Five days before that the
  app warns and offers an Export. A board that cannot be read is copied to quarantine and never
  overwritten until you choose Restore or Discard.

## Gridplace

Deployed on Cloudflare Pages (free tier) with a small Cloudflare Worker for
art stats. See `.agents/features/art-stats.md` for the stats design.
