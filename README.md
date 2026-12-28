# Unimaps

Unimaps is a live public-transit map: every running bus, tram, trolleybus and Koleje Śląskie train on one map,
with departure boards, timetables and a connection search. It runs at https://map.unisic.app.

This repository is the frontend. It is an independent project, not affiliated with any operator.

## Coverage

The page offers three regions, picked on first visit and switchable from the menu:

- **Bielsko-Biała**: Komunikacja Beskidzka and the Szczyrk ski bus (KiedyPrzyjedzie), MZK Bielsko-Biała (OnTime,
  rozklady.bielsko.pl).
- **Metropolia GZM**: ZTM / Metropolia GZM timetables and vehicle positions (CC BY) through zbiorkom, plus GZM's
  SDIP positions.
- **Rybnik, Jastrzębie-Zdrój i Żory**: KM Rybnik, MZK Jastrzębie-Zdrój and BKM Żory through zbiorkom; lines of
  Komunikacja gminna Pawłowice and Świerklany carry their organiser's colour.

Koleje Śląskie trains and stations (zbiorkom's rail feed) are drawn over the map of every region.

The city registry (`lib/shared/cities.json`) lists more zbiorkom cities and the server answers for all of them,
but the page hides every city that is not finished: `PAGE_CITIES` in `lib/client/city.ts` is the list, and a link
that names a hidden city loses that part when the page loads.

## Features

- Live map: vehicle positions with delays, moving along the road between two position fixes; a light and a dark
  map style; "my location" with the map following it until you drag.
- Search for stops, lines, vehicles and addresses from the top bar.
- Stops: live departure board and the day's timetable; favourite stops; the stops nearby with their departures.
- Trip view: the course's timeline with live and recorded times, its route on the map and the tracked vehicle.
- Line view: a line's directions as a stop diagram with its vehicles on it.
- Connection search from a stop, an address or a point on the map: departure or arrival time, a transfer cap,
  lines and modes to avoid, walking distance; saved places and routes.
- Alerts: "Utrudnienia" (service notices) on the trips they concern, push notifications for new notices, a
  notification a chosen number of minutes before a departure, and one when a chosen vehicle starts a course.
- Stop announcements in Metropolia GZM: when switched on, ZTM's recorded stop names play on a live trip.
- `/brygady`: the fleet of MZK Bielsko-Biała, Metropolia GZM, the Rybnik region and Koleje Śląskie: vehicles,
  punctuality through the day, each vehicle's card and past courses.
- `/status`: whether live positions arrive from each region and source now, 90 days of uptime history and the
  incidents.
- Installable as a PWA. The service worker serves its cached copy of a page when the network fails or has not
  answered within 4 s; the last stop list and today's and tomorrow's timetables of up to 10 favourite stops are
  kept for use without a network.

## How it is built

Svelte 5 (runes) and TypeScript, Tailwind CSS 4, Leaflet with a MapLibre GL vector basemap, built by Vite into
static files in `out/`. Everything runs in the browser; there is no server-side rendering.

The server is a separate, private repository (`unimaps-backend`, Rust). One process serves `out/`, the JSON API
under `/api` and a GTFS-Realtime feed, and polls the upstream sources. Its own README covers running and deploying
it.

Some logic exists on both sides: the departure, alert, detour, city and fleet logic in `lib/shared/` has a Rust
twin on the server, and
`test/rust-vectors.test.ts` and `test/status-vector.test.ts` read the server's golden vectors (copied into
`test/fixtures/vectors/`) through the TypeScript side. A change to that logic needs the same change on the server.
A few JSON data files (`lib/shared/cities.json`, `lib/shared/detours.json`, `lib/shared/mytabor-lines.json`,
`lib/mzk-fleet.json`, `lib/phototrans.json`, `lib/mytabor.json`) are also compiled into the server; an edit goes
into both copies.

## Requirements

Node.js 24 or newer (`engines` in `package.json`) and npm.

## Develop

```bash
npm install
npm run dev
```

`npm run dev` (`scripts/dev.mjs`) starts Vite's dev server on `0.0.0.0:8080` and proxies `/api` to a server:

- with a server checkout in `../unimaps-backend` (or `KB_BACKEND_DIR`), it also starts that server with
  `cargo run --release` on `127.0.0.1:8081` (`KB_API_PORT`), which needs a Rust toolchain;
- without one, it proxies to `KB_API_URL`, by default the production site https://map.unisic.app.

Set `PORT` when 8080 is taken.

Checks, the same as CI (`.github/workflows/ci.yml`) runs:

```bash
npm run typecheck   # svelte-check
npm run lint        # eslint
npm test            # node:test over test/**/*.test.ts
npm run build
```

`scripts/http-contract.test.ts` tests the HTTP behaviour of the server and is not part of `npm test`. It needs
the server running on a production build in `out/` (not `npm run dev`, whose port 8080 is Vite) and reaches the
live upstreams through `/api/health`:
`BASE_URL=http://127.0.0.1:8080 node --import tsx --test scripts/http-contract.test.ts`, with `BASE_URL`
pointing at that server.

## Build and deploy

`npm run build` writes the static site to `out/`, with a `.br` and a `.gz` copy of every file that compresses
smaller (`scripts/compress-static.mjs`). Production builds this repository's `main` inside the server's Docker
image and serves `out/` from the server; see the server repository's README.

## Android

The Android app is a Capacitor 9 shell around the same pages (`capacitor.config.ts`, app id `app.unisic.map`).
`npm run build:native` (Node.js 24, the Capacitor CLI requires it) builds the pages into `out-native/`
(`vite build --mode native`) and copies them into `android/` (`cap sync android`). The app's pages are local
files; its API is `UNIMAPS_API`, by default https://map.unisic.app; for a local server from the emulator:
`UNIMAPS_API=http://10.0.2.2:8081 npm run build:native` (plain http also enables cleartext traffic in the app).

## Project layout

- `app/`: one HTML file per page (`/`, `/brygady`, `/status`, `/prywatnosc`, the 404 page), an entry script for
  each of the first three and one shared by the privacy and 404 pages (`static.ts`, the service worker
  registration only), the shared `<head>` (`head.ts`), global CSS and the UI font.
- `components/`: Svelte components; `MapApp.svelte` is the map page's root.
- `lib/client/`: browser code (API clients, map renderers, vehicle motion, stores).
- `lib/shared/`: logic and data shared with the server; `lib/*.json` and `lib/*.ts`: fleet data and its parsers.
- `public/`: static files copied as they are (service worker, icons, operator logos).
- `scripts/`: the dev launcher, build steps, data builders (`npm run build:phototrans`, `npm run build:mytabor`)
  and the HTTP contract test.
- `test/`: unit tests and fixtures.
- `docs/`: notes such as the logo sources.

## Data and attribution

- Transit data: Komunikacja Beskidzka and Skibus Szczyrk (KiedyPrzyjedzie), MZK Bielsko-Biała (rozklady.bielsko.pl; timetable from
  [GTFS - MZK Bielsko-Biała](https://dane.its.bielsko.pl/dataset/its-bielsko-gtfs), Miejski Zarząd Dróg w
  Bielsku-Białej, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), joined with OnTime's course ids), ZTM /
  Metropolia GZM (CC BY) timetables and positions, KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory and Koleje Śląskie
  through [zbiorkom](https://zbiorkom.live); GZM's SDIP positions straight from sdip.transportgzm.pl, not through
  zbiorkom. The server fetches all of it; the browser gets transit data only from the server.
- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, vector tiles and label glyphs from
  [OpenFreeMap](https://openfreemap.org) (© OpenMapTiles), with the map style itself written in
  `lib/client/mapStyle.ts`; raster tiles from tile.openstreetmap.org when the vector map cannot start.
- Routing: road shapes from [OSRM](https://project-osrm.org); walking paths of a transfer from the FOSSGIS foot
  router (routing.openstreetmap.de); address search through [Photon](https://photon.komoot.io).
- Vehicle details: [phototrans.eu](https://phototrans.eu) (Bielsko-Biała, Metropolia GZM),
  [mytabor.pl](https://rozklad.mytabor.pl) (Rybnik region) and Polish Wikipedia (Koleje Śląskie train series).
- Logos: [docs/LOGO_SOURCES.md](docs/LOGO_SOURCES.md) gives the source and licence of the operator marks it lists
  and names the marks on screen whose source is not recorded yet.
- Font: Geist (SIL Open Font License, `app/fonts/OFL.txt`). Icons: Phosphor (MIT).

## Privacy

No accounts, cookies, analytics or ads. What the app sends and keeps is described on
[/prywatnosc](https://map.unisic.app/prywatnosc) (Polish).

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).
