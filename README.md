# gridplace

Pin your wplace arts to one board and watch them live.


## Using it

Everything is hidden until needed. Move the mouse to the bottom edge (or tap the bottom centre on a
phone) to show the tools.

| Key | Does |
|---|---|
| `N` | add art (`.wplace` files) |
| `M` / `1`–`4` | next arrangement / pick one: grid, sorted, collage, free |
| `T` | tidy the free layout (closes gaps) |
| `C` | highlight recent changes |
| `L` | list of arts (delete there; `Ctrl+Z` or the list's undo brings it back) |
| arrows / `WASD` / `Tab` | select an art; `Enter` or a click zooms in |
| `Esc` / double-click empty space | zoom out |

Free arrangement: drag an art to move it, drag its bottom-right corner to resize.

## [Gridplace](https://gridplace.vercel.app/)

## Development

```sh
npm install
npm run dev          # http://localhost:5173

npm run lint         # oxlint
npm test             # layout, refit and storage tests
npx playwright install chromium   # once, for the browser tests
npm run test:e2e     # builds, then runs Playwright against the production bundle
```

The browser tests use Chromium. To run them in the installed Edge instead, set `PW_CHANNEL=msedge`
(`$env:PW_CHANNEL="msedge"` in PowerShell) before `npm run test:e2e`.

## Deploying

Vercel, with the project root set to `frontend` (the framework preset is Vite; `vercel.json` also sets
the build command and `dist`). It is a static site: Vercel serves only the app shell, about 102 kB
gzipped, while tiles come straight from wplace and the board stays in the browser. On Hobby's 100 GB a
month that is roughly 800,000 first visits, there are no functions to time out, and a build takes under
a second.

Two things to keep in mind: Hobby is for personal / non-commercial use, and going over an allowance
pauses the project until the 30-day cycle ends. The security headers and service-worker caching rules
live in `vercel.json`; `vite preview` does not send them, so check a preview deployment after changing
them.

