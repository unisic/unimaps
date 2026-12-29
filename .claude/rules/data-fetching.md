---
paths:
  - "lib/client/swr.svelte.ts"
  - "lib/client/api.ts"
  - "lib/client/live-poll.ts"
  - "lib/client/shapes.ts"
  - "lib/client/fleet.ts"
  - "lib/client/alerts.ts"
  - "components/hooks.svelte.ts"
---

# Data fetching

- Data fetching: `swr()` (`lib/client/swr.svelte.ts`, the few SWR features the app used: one shared entry per URL, deduping, refresh interval from the latest data, focus/reconnect revalidation, no polling in a hidden tab, backoff, an unchanged payload keeps its identity) only for `/api/vehicles` (4 s poll, the app heartbeat; every 2 s before the first answer and while the server has no good upstream poll yet (`timestamp` 0, at most 3 scans); MapShell `preload`s the first request with the city choice so it overlaps MapApp's Leaflet/MapLibre chunk; `vehiclesFetcher` records receive time + `X-Server-Time` in the `vehiclesClock` WeakMap) and `/api/stops` (ETag-revalidated: on focus (at most once a minute), every 15 min, every 20 s while the body says `partial`: a page that lives for days must not keep a list built while one operator's stops were missing; focus events are ignored during the first `focusThrottleInterval` after mount, hence the intervals). A failure retries after `retryDelay` (5 s x 2^min(n, 6), jittered x0.5 to x1.5, at most 60 s); an error `shouldRetryOnError` rejects arms no retry, only the normal interval while data is on screen. Most other requests go through `fetchJSON` (`lib/client/api.ts`): its own AbortController per call, aborted by the caller's `signal` (with its reason) or by a deadline that also covers `r.json()`, `timeoutMs` (default `LIVE_FETCH_TIMEOUT_MS` = 12 s, `lib/client/live-poll.ts`; the `/api/status` readers pass 60 s); no `AbortSignal.any` (Safari < 17.4). The rest call `fetch` with a deadline of their own: `AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS)` in `vehiclesFetcher` and `railVehiclesFetcher` (`components/hooks.svelte.ts`), `AbortSignal.timeout` of 12 s in `fleetFetcher` (`lib/client/fleet.ts`), 15 s for `/api/shapes` batches and 10 s for the two push calls (`/api/push/news`, `/api/push/fleet`, `lib/client/alerts.ts`); a controller fed by the caller's signal and a `setTimeout` in `fetchNewerShape` (12 s, `lib/client/shapes.ts`) and the announcer's `/api/announce/` (8 s, `lib/client/announcer.ts`).
