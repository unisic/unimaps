---
paths:
  - "public/sw.js"
  - "components/PwaRegister.svelte"
  - "lib/client/swUpdate.ts"
  - "lib/client/offline.ts"
  - "app/head.ts"
  - "app/static.ts"
  - "test/pwa.test.ts"
  - "test/sw-update.test.ts"
---

# Service worker and Content-Security-Policy

- PWA: `public/sw.js` never caches `/api/*` (the page keeps its own offline copies in `kb-offline`, `lib/client/offline.ts`) and lets cross-origin requests through; hashed `/assets` are cache-first, icons and the manifest stale-while-revalidate, navigations network-first and cached per path. A navigation races the network against `NAV_TIMEOUT_MS` (4 s): when the timer wins, that path's own cached copy answers (never the `/` shell standing in for `/status` or the 404 page), and without one the SW waits for the network; a network failure answers the path's copy, else `/`. The SW deliberately does **not** `skipWaiting()` on install: `PwaRegister` decides, with no toast or button. A waiting worker of the page's own build (`ofBuild`: its `/sw.js?v=` is `__BUILD_ID__`) gets `SKIP_WAITING` at once and no reload (the page already runs that build). A worker of another build (another tab's newer one claimed this page: `controllerReplaced`) or a new deploy (`deployChanged`: on a return to the tab at most once an hour, the page's HTML fetched `no-store`, its `entryScripts` compared with the running document's) marks the page stale; a stale page reloads only on the way in or out, never while it is used (`reloadWhenSafe`): hidden, or within `OPENING_MS` (3 s) of a launch or a return to the tab with no `pointerdown`/`keydown` yet (the URL keeps the open stop, trip and view), else at the next hide, so the next visit opens the new build; the reload's network-first navigation brings the new build, which activates its own worker as above. The rules are `lib/client/swUpdate.ts` (`test/sw-update.test.ts`): a new version waits only when the registration holds a waiting worker beside an active one (`updateWaiting`), checked on registration and when an installing worker reaches `installed`, never by "is there a controller" (Firefox can deliver the first install's `controllerchange` before `updatefound`); the first install's claim leaves `controllerReplaced` false. Static pages (`app/static.ts`) only register. `test/pwa.test.ts` runs the worker against fakes.
- **Content-Security-Policy.** The server sends every page a policy (`page_policy` in the server's `backend/src/static_files.rs`; enforced unless `KB_CSP` says `report` or `off`): `script-src 'self'` plus the sha256 of each inline script of the built page, hashed at server start (today `head()`'s theme script); `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob: https://tile.openstreetmap.org https://tiles.openfreemap.org`; `connect-src 'self' https://tiles.openfreemap.org https://router.project-osrm.org https://routing.openstreetmap.de`; `worker-src 'self'`; `manifest-src 'self'`; `media-src 'self' blob: data:`; `font-src 'self'`; `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`. What this forbids in app code is in CLAUDE.md.
