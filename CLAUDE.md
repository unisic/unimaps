# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

One area's details live in `.claude/rules/*.md`. Each loads when you read a file it names. Before you change files with a script or `sed` without reading them, read the matching rule yourself.

## Project

**Unimaps** (repo `unisic/unimaps`, GPL-3.0-or-later), a live transit map for Bielsko-Biała (Komunikacja Beskidzka + MZK), Metropolia GZM and the zbiorkom region "Rybnik, Jastrzębie-Zdrój i Żory", with Koleje Śląskie drawn over every map; the other registry cities are served by the server but hidden on the client (`PAGE_CITIES`). This repo is the **frontend only**: the Leaflet map UI (Svelte 5 + Vite, TypeScript strict, a static build in `out/`). The server (JSON API, GTFS-RT feed, live pollers, connection router; it also serves `out/` in production) is closed source and not part of this repo; production builds and deploys from there, taking this repo's `main` as the frontend. Vite is a build tool and the dev server only; nothing of it runs in production. App identity is Unimaps, but the `kb:*` storage keys keep their names on purpose (renaming breaks user state). README.md (English) is a short overview.

## Commands

```bash
npm run dev          # scripts/dev.mjs: Vite's dev server on HOST:PORT (0.0.0.0:8080, HMR), /api proxied (xfwd) to:
                     #   a server checkout in KB_BACKEND_DIR (default ../unimaps-backend) when it exists, run with
                     #   `cargo run --release` on 127.0.0.1:KB_API_PORT (8081); else KB_API_URL (default https://map.unisic.app)
                     #   PORT=8082 npm run dev when 8080 is taken (Steam's steamwebhelper listens on 127.0.0.1:8080)
npm run build        # vite build (app/*.html -> out/), precompress out/ (.br/.gz, scripts/compress-static.mjs)
npm run build:native # vite build --mode native (-> out-native/, no precompression) + cap sync android; Node 24
npm run lint         # eslint .
npm run typecheck    # svelte-check: tsc over .ts plus .svelte (types and a11y)
npm test             # node --import tsx --test "test/**/*.test.ts": client and lib/shared tests
```

Verification is `npm run typecheck` + `npm run lint` + `npm test` + exercising the running app. CI (`.github/workflows/ci.yml`): job `check` runs the first three plus `npm run build` (whose `out/assets` must not contain `Capacitor`) and `npx vite build --mode native`, job `audit` (also daily) `npm audit --omit=dev --audit-level=high`. `scripts/http-contract.test.ts` pins the HTTP front from outside (needs a running server and live upstreams, so not in `npm test`/CI): `BASE_URL=http://127.0.0.1:8080 node --import tsx --test scripts/http-contract.test.ts`.

**Logic that exists twice.** The browser keeps its own copy of `lib/shared/*.ts` (`archive`, `cities`, `departures`, `detours`, `fleet`, `gzm-stop-key`, `polyline`, and `status`: the `/api/status` wire types); the server implements the same logic. `test/rust-vectors.test.ts` pins the TS side against the server's golden vectors, copied into `test/fixtures/vectors/` (`test/status-vector.test.ts` reads `status_body.json` the same way): a change to that logic needs the same change on the server and both vector copies updated. `lib/shared/cities.json`, `lib/shared/detours.json`, `lib/mzk-fleet.json`, `lib/phototrans.json`, `lib/mytabor.json` and `lib/shared/mytabor-lines.json` are also compiled into the server: an edit goes into its copy too.

## Working here

- Push to `main` only when I ask. When the server changes too, push this repo first: the server's image takes the frontend from this repo's `main`.
- While you work, run the tests for what you changed. Run typecheck, lint and the whole `npm test` once at the end. Don't benchmark or re-run passing checks unless I ask. For vehicle motion, trip refresh and the service worker, check as much as you need: their bugs show only over time.
- Do what I asked. If you notice other work worth doing, list it at the end and leave it alone.

## Rules for all app code

- The server's Content-Security-Policy blocks some code, so app code must not use `eval`, `new Function` or string timers, inline event-handler attributes (an `onclick="..."` in an icon's or tooltip's HTML string), `javascript:` URLs, an inline script or one from another origin added at run time (same-origin chunks loaded by `import()` pass `script-src 'self'`), a `blob:` or `data:` worker (MapLibre's worker is a same-origin asset), or fetch, load an image or a font from any other origin. A new third-party origin needs the server's policy changed in the same release. `npm run dev` pages come from Vite and carry no policy: a violation shows only on a build served by the server.
- Every `/api/` request must stay a string passed to `fetch` (no `Request`, `URL`, `<img src="/api…">`, `EventSource`, `sendBeacon`). The native app prefixes the API origin by wrapping `window.fetch`.
- A new request path needs a deadline (`fetchJSON` has one): a hung socket must not wedge a poll chain.
- Never destructure an `swr()` result: its fields are getters.

## Architecture

`app/` holds the pages: one `<name>.html` per page (`index`, `brygady`, `archiwum`, `prywatnosc`, `status`, `404`; listed in `PAGES`, `app/head.ts`, whose `head()` vite.config.ts writes into each at `<!--head-->`) plus its entry script (`app/index.ts` etc., `boot()` in `app/boot.ts` mounts the page component into `#app` and `PwaRegister` into `<body>`). Pages are plain static files: anything per-request is the server's. Svelte 5 runes, client-only (no SSR). `app/index.ts` → `components/MapShell.svelte`, which `import()`s `MapApp.svelte` once a city is chosen, so the Leaflet/MapLibre chunk loads after the picker and in parallel with the first vehicles request. Never import leaflet/maplibre from MapShell or the page entries.

- `MapApp.svelte` is the single stateful root: no state library; all state flows down as props. API data and objects replaced wholesale are `$state.raw` (a deep proxy would break identity: `vehiclesClock` is a WeakMap keyed by the poll's `vehicles` array). An effect re-runs on EVERY reactive read: read the real deps, wrap the rest in `untrack()`.
- The run archive (`/archiwum`) reads `/api/archive/<what>` (`lib/client/archive.ts`, wire types `lib/shared/archive.ts`).

## Gotchas

- **An empty `{}` from a passthrough route** (`/api/trip`, `/api/trip_execution`) means "upstream returned nothing" (e.g. vehicle not departed yet), not an error.
- **Merged poles.** A zbiorkom stop may carry `aliases` (other ids the feed gave the same pole, merged by the server): every index by stop id or designator adds them, and `adoptStopIds` moves saved favourites to the pole's own id.
- **Two stop ID spaces.** `Stop.id` vs `Stop.designator`: trip time entries match `time.designator → Stop.id` and `time.place_id → Stop.designator` (`stopsMaps` in MapApp keeps both indexes): not interchangeable.
- **The tracked vehicle's DOM icon keys on line/color/operator/hasHeading, never the heading** (TripLayer's `iconKey`; the fleet canvas draws its arrows per frame). The animator rotates the `.veh-arrow` element in place (unwrapped angles so CSS never spins the long way); `setIcon` rewrites the DOM and replays the pop animation, so putting the bearing back into an icon key makes markers blink on every turn. `TripLayer` reads the live coords in its marker effect through `untrack()` on purpose (raw live coords only seed a new marker).
- **Motion clocks.** The engine runs on one local monotonic clock (`performance.now()`); server epoch seconds (`fix_at`) are mapped via the `X-Server-Time` offset. Never feed `Date.now()` or the KB `timestamp`/`updated_at` (= the server's fetch time) in as a fix time.
- `output/` is generated, gitignored, and eslint-ignored: not stray files.
- 0 vehicles after midnight is normal; buses run ~4:30–22:00.
