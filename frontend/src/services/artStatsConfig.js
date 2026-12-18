// Where readable stats tiles come from (the Cloudflare Worker, worker/ in this
// repo). Production origin is baked in at build time via VITE_STATS_ORIGIN
// (Pages env); in `vite dev` the origin is same-origin and the dev middleware
// in vite.config.js answers. Node tests import this module, so import.meta.env
// may be undefined — optional chaining keeps that safe.
//
// STATS_CONNECT_SRC is the CSP twin of this file: public/_headers connect-src
// must contain exactly this host pattern until the Worker gets an exact,
// permanent origin (custom domain), at which point both are tightened
// together (tests/security.mjs pins them against each other).

export const STATS_CONNECT_SRC = "https://gridplace-tile-proxy.gridplace-stats.workers.dev";

const envOrigin = (import.meta.env?.VITE_STATS_ORIGIN ?? "").replace(/\/+$/, "");
const isDev = import.meta.env?.DEV === true;

// null = stats unavailable in this build (button hidden); "" = same-origin dev.
export const STATS_ORIGIN = envOrigin || (isDev ? "" : null);

export const statsEnabled = STATS_ORIGIN !== null;
