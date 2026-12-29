---
paths:
  - "app/*.ts"
  - "lib/client/native.ts"
  - "capacitor.config.ts"
  - "android/**"
  - "vite.config.ts"
  - "public/app.json"
  - "public/native-error.html"
  - "test/native.test.ts"
---

# Native app (Capacitor, Android now, iOS later)

- `vite build --mode native` writes `out-native/` (`capacitor.config.ts` `webDir`) and defines `process.env.UNIMAPS_NATIVE` ("1") and `process.env.UNIMAPS_API` (the API origin, default https://map.unisic.app, from the env at build time); the web build defines both as "", so native code is dead there. `NATIVE`, `pageUrl`, `shareUrl`, `isOutdated` live in `lib/client/native.ts` (pure, `test/native.test.ts`); a branch that `import()`s Capacitor tests `process.env.UNIMAPS_NATIVE` itself (behind the imported `NATIVE` the web build still emits the unreferenced chunk; CI greps `out/assets` for `Capacitor`). Platform checks go through Capacitor, never an Android-only assumption.
- The WebView serves the pages from https://localhost (iOS: capacitor://localhost), where any path without an extension answers index.html: `/brygady`, `/status`, `/prywatnosc` must be `.html` there (`pageUrl` on every JS navigation; `app/native.ts` rewrites same-origin `<a href>`s in a capture-phase `click` listener), and a relative `/api/x` would get index.html with 200. So `app/native.ts` (imported by `boot()` before it mounts, and by `app/static.ts`) wraps `window.fetch`: a string starting with `/api/` gets the `UNIMAPS_API` prefix. The server answers CORS for https://localhost and capacitor://localhost (methods GET, POST, DELETE; request headers `Content-Type`, `If-None-Match`; exposed `X-Server-Time`, `X-Next-Update`; no credentials), on `/app.json` too.
- It also opens App Links as the local page (`appUrlOpen` only: Android hands the launch intent over the same way, held until the listener exists; a page with no user gesture yet, a cold start, is `location.replace`d, since the WebView's goBack skips an entry added without a gesture), owns BACK (`backButton`: `history.back()`, else `App.exitApp()`; Capacitor's default does nothing when the WebView cannot go back), sets the status bar style from `data-theme` (`SystemBars` of `@capacitor/core`; light icons whenever the page does not reach under the bars: a WebView below 140 gets the activity's padding and the bars show its dark window background) and checks `UNIMAPS_API/app.json` (`public/app.json`, `minBuild`) at start and on `resume` at most once an hour: `App.getInfo().build` below it shows MapApp's sticky "Ta wersja aplikacji jest za stara" Toast (`appOutdated`). Installed apps lag releases, so API changes stay additive; raise `minBuild` only when an old build cannot work.
- No service worker (`PwaRegister` is not mounted, no deploy checks), no web push (the WebView has no Push API: the push switches and the news re-subscription are off), `isStandalone()` is true (no "Zainstaluj aplikację"), sharing is `@capacitor/share` with the public URL (`shareUrl`). No CSP in the bundle (`capacitor.config.ts` says why). `android.minWebViewVersion` 111 is Tailwind 4's Chrome target; `server.errorPath` is `public/native-error.html`.
