<p align="center">
  <a href="https://map.unisic.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.svg">
      <img src="docs/readme/hero-light.svg" width="100%" alt="Unimaps: every bus, tram and train, live on one map. Bielsko-Biała, Metropolia GZM, Rybnik, Koleje Śląskie.">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://map.unisic.app"><img src="docs/readme/open.svg" height="48" alt="Open the live map"></a>
</p>

<p align="center">
  <a href="https://github.com/unisic/unimaps/actions/workflows/ci.yml"><img src="https://github.com/unisic/unimaps/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL--3.0--or--later-5143b8" alt="Licence: GPL-3.0-or-later"></a>
  <a href="https://map.unisic.app/status"><img src="https://img.shields.io/badge/live_data-status-5143b8" alt="Live data status"></a>
  <a href="https://discord.gg/U2Eyw6xQBz"><img src="https://img.shields.io/badge/chat-Discord-5143b8" alt="Discord"></a>
</p>

<p align="center">
  No account. No ads. No cookies. No tracking.<br>
  Just where your bus is, and when it gets to you.
</p>

<p align="center">
  <a href="https://map.unisic.app/?city=gzm"><img src="docs/readme/live.webp" width="100%" alt="Buses and trams moving through the centre of Katowice on the dark map"></a>
  <br>
  <sub>The centre of Katowice on the morning of 1 January 2027, at 4× speed. Real vehicles, recorded from the app.</sub>
</p>

## Buses that drive, not jump

A vehicle reports its position every few seconds. On many maps the marker hops from one fix to the next. Unimaps
knows the road the course follows, so between two fixes the vehicle **keeps driving along it**, at its own speed, and
settles onto the next real position. One canvas draws hundreds of them at once.

<p align="center">
  <img src="docs/readme/phones.webp" width="100%" alt="Five phone screens: a stop's departures, the live map, a trip with its timeline, a connection search and the light theme">
</p>

| | |
|---|---|
| **Departures you can trust** | Live times with the real delay, the vehicle's number and model, and the whole day's timetable. |
| **The whole trip** | Every stop with its live or recorded time, the route on the map, the bus on the route. |
| **Door to door** | Connections from a stop, an address or a point on the map, on foot at both ends. Arrive by, fewer transfers, lines to avoid. |
| **A search that remembers** | Stops, lines, side numbers and addresses in one field. Leave it empty and your recent ones are there. |
| **A nudge in time** | A notification before your departure, when a chosen vehicle sets off, or when a new service notice appears. |
| **Your stop, out loud** | In Metropolia GZM a live trip can play ZTM's own recorded stop names. |
| **Works underground** | Installs as an app and keeps the timetables of up to 10 favourite stops for when the network is gone. |
| **Kind to old phones** | "Tryb oszczędny" drops the blur and the moving transitions and draws a lighter map. |

## For those who know the fleet by heart

<p align="center">
  <a href="https://map.unisic.app/brygady?city=gzm"><img src="docs/readme/fleet.webp" width="100%" alt="The fleet page: vehicles on the road, punctuality, kilometres driven today and rare models out now"></a>
</p>

- [**Fleet**](https://map.unisic.app/brygady): every vehicle, its card and today's courses, punctuality through the day,
  and the rare models that are out right now.
- [**Archive**](https://map.unisic.app/archiwum): what ran on a past day, with a replay on the map.
- [**Status**](https://map.unisic.app/status): whether live positions arrive from each source, over the last 90 days.

## Where it works

| Region | Operators | Stops | Lines |
|---|---|--:|--:|
| **Bielsko-Biała** | Komunikacja Beskidzka, MZK Bielsko-Biała, Skibus Szczyrk | 1,312 | 64 |
| **Metropolia GZM** | ZTM / Metropolia GZM | 6,723 | 389 |
| **Rybnik, Jastrzębie-Zdrój i Żory** | KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory, and the lines of Pawłowice and Świerklany | 1,584 | 114 |
| **On every map** | Koleje Śląskie trains | 249 | 24 |

<sub>Counted from the live API on 1 January 2027. Unimaps is an independent project, not affiliated with any operator.</sub>

## Under the hood

**Svelte 5** and **TypeScript**, **Tailwind CSS 4**, **Leaflet** over a **MapLibre GL** vector map with a style of our
own, built by **Vite** into plain static files. The same pages run in the browser, as a PWA and in the Android app.

## Run it

You need Node.js 24 or newer. No server, no keys: without a local one, the dev server uses the live API.

```bash
git clone https://github.com/unisic/unimaps.git
cd unimaps
npm install
npm run dev     # http://localhost:8080
```

<details>
<summary><b>Development: a local server, checks, the contract test</b></summary>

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

</details>

<details>
<summary><b>Build and deploy</b></summary>

`npm run build` writes the static site to `out/`, with a `.br` and a `.gz` copy of every file that compresses
smaller (`scripts/compress-static.mjs`). Production builds this repository's `main` inside the server's Docker
image and serves `out/` from the server; see the server repository's README.

</details>

<details>
<summary><b>Android</b></summary>

The Android app is a Capacitor 9 shell around the same pages (`capacitor.config.ts`, app id `app.unisic.map`).
`npm run build:native` (Node.js 24, the Capacitor CLI requires it) builds the pages into `out-native/`
(`vite build --mode native`) and copies them into `android/` (`cap sync android`). The app's pages are local
files; its API is `UNIMAPS_API`, by default https://map.unisic.app; for a local server from the emulator:
`UNIMAPS_API=http://10.0.2.2:8081 npm run build:native` (plain http also enables cleartext traffic in the app).

</details>

<details>
<summary><b>Project layout</b></summary>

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

</details>

<details>
<summary><b>Logic shared with the server</b></summary>

Some logic exists on both sides: the departure, alert, detour, city and fleet logic in `lib/shared/` has a Rust
twin on the server, and
`test/rust-vectors.test.ts` and `test/status-vector.test.ts` read the server's golden vectors (copied into
`test/fixtures/vectors/`) through the TypeScript side. A change to that logic needs the same change on the server.
A few JSON data files (`lib/shared/cities.json`, `lib/shared/detours.json`, `lib/shared/mytabor-lines.json`,
`lib/mzk-fleet.json`, `lib/phototrans.json`, `lib/mytabor.json`) are also compiled into the server; an edit goes
into both copies.

The city registry (`lib/shared/cities.json`) lists more zbiorkom cities and the server answers for all of them,
but the page hides every city that is not finished: `PAGE_CITIES` in `lib/client/city.ts` is the list.

</details>

## Get involved

Found a bug, or have an idea? [Open an issue](https://github.com/unisic/unimaps/issues/new), in Polish or English. Some
of what you see above started as one. To keep the server running, you can
[sponsor the project](https://github.com/sponsors/D3anDark).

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
