---
paths:
  - "scripts/build-*.ts"
  - "lib/phototrans*"
  - "lib/mytabor*"
  - "lib/shared/mytabor-lines.json"
  - "lib/client/fleet.ts"
  - "components/brygady/**"
  - "test/phototrans.test.ts"
  - "test/mytabor.test.ts"
---

# Fleet specs and history

- **Phototrans (fleet card specs).** phototrans.eu's Cloudflare answers a datacenter IP with 403, so the server never fetches it: `scripts/build-phototrans.ts` (`npm run build:phototrans`, run from a home connection, then commit) crawls the current fleet of the operators in its `OPERATORS` table into `lib/phototrans.json` (also compiled into the server; the page parsers stay in `lib/phototrans.ts`, pinned by `test/phototrans.test.ts`), keys `<bb|gzm>:<side number without leading zeros>`. `/api/fleet/<side>` adds `tech` from it (technical data only, no photos), plus producer, year, length and propulsion for GZM. A GZM fleet number is unique across GZM (each company numbers inside its own block: 50xx-54xx Kłosok, 8xxx the PKS companies, ...), so an `OPERATORS` entry's `range` keeps only that block of a phototrans operator: METEOR's fleet is under IREX Świętochłowice, PKS Gostynin runs PKS Grodzisk and PKS Tarnobrzeg buses. GZM company 2 (ZTM) has no phototrans operator yet. The list page's photo count per vehicle only breaks ties: a number twice in one fleet keeps the better documented vehicle.
- **mytabor.pl (rybnik fleet card specs, line organisers).** `scripts/build-mytabor.ts` (`npm run build:mytabor`, one GET each of `https://rozklad.mytabor.pl/api/vehicleslist` and `/api/routes`, the public lists the site's own frontend reads; then commit) writes `lib/mytabor.json` (also compiled into the server; the pure mapping is `lib/mytabor.ts`, pinned by `test/mytabor.test.ts` over `test/fixtures/mytabor-vehicleslist.json`): model, year, `ac`, `carrier`, `org` (the owning organiser, an `agencies` key: KMR `default`, MZK `JASTRZEBIE`, BKM `ZORY`) per vehicle, keys `rybnik:<side without the route type>`. Mapping (`FEEDS`): feed `KMR` fleet number N = `rybnik:N` (KM Rybnik), `MZK` N = `rybnik:JASTRZEBIE_N`, `BKM` (Żory) N = `rybnik:ZORY_N` (zbiorkom's own `ZORY` agency); any other feed (`ZTM`, GZM) is dropped. `/api/fleet/<side>?city=rybnik` adds `tech` (`built`, `carrier` = the card's "Wykonawca" row, `page` = the site, credited "Dane: mytabor.pl"); `company` stays the organiser (the /brygady colours key off it). It also writes `lib/shared/mytabor-lines.json` (`lineOrganisers`, also compiled into the server, imported by the client): `rybnik:<zbiorkom agency>:<short name>` -> the organiser where it is not the agency itself, keys sorted. Short names repeat across mytabor's feeds (KMR's `10` and PKS Racibórz's), so each agency reads only its own (`LINE_FEEDS`): `default` = KMR, `JASTRZEBIE` = SWIERKLANY then MZK, `ZORY` = BKM (J-1 and S-1 are in MZK's feed labelled MZK too: Świerklany's own feed decides); an unknown `routeCompany` in those feeds, or two for one line of one feed, fails the build (a new organiser needs its cities.json entry first).
- **Fleet history.** `/api/fleet/<side>/history` (no `city` = BB; `?city=<fleet city>`: gzm, rybnik, ks; the server answers 404 for a city without a fleet) serves a vehicle's past courses, the card shows them as "Historia kursów"; the card's next-course prediction carries its `source` on the wire.
