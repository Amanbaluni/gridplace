# gridplace

Pin your wplace arts to one board and watch them live.


## Using it

| Key | Does |
|---|---|
| `N` | add art (`.wplace` files) |
| `M` / `1`–`4` | next arrangement / pick one: grid, sorted, collage, free |
| `T` | tidy the free layout (closes gaps) |
| `C` | invert pixels that changed since you turned Compare on |
| `L` | list of arts (delete there; `Ctrl+Z` or the list's undo brings it back) |
| arrows / `WASD` / `Tab` | select an art; `Enter` or a click zooms in |
| `P` | toggle the tools panel (only that) |
| `Space` (nothing selected) | tap: tools panel; hold: theme menu (like clicking/holding the handle) |
| `Space` (art selected) | grab / drop the art for keyboard moving |
| `Alt+T` / `Alt+L` | cycle theme / cycle light·dark·auto (no menu opens) |
| Stats button (zoomed-in art) | completion %, per-colour remaining |
| `Esc` / double-click empty space | zoom out |

Free arrangement: drag an art to move it, drag any corner to resize. Export and import live under
**Files** in the tools panel above the handle (bottom centre); backups are JSON (`gridplace-board` v1).

## Themes

Five themes — Atelier, Drafting, Pixel, Swiss and Retro CRT — each in a light and a dark
version. To switch, press and hold the handle at the bottom centre of the board (on desktop you
can also middle-click it, or hold `Space` with no art selected), pick from the menu — or press
`Alt+T` to cycle themes instantly and `Alt+L` to cycle light/dark/auto.

## Limits and saved data

- Up to 100 arts, 40 million pixels in total, and at most 2048 px on a side per art. Larger or
  damaged entries are left out and listed on load instead of breaking the whole board.
- A board saved in this browser expires after **30 days** without a visit. Five days before that the
  app warns and offers an Export. A board that cannot be read is copied to quarantine and never
  overwritten until you choose Restore or Discard.



## Gridplace

Deployed on Cloudflare Pages (free tier) with a small Cloudflare Worker for
art stats. See `.agents/features/art-stats.md` for the stats design.




