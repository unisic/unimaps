/**
 * Side effects of the Capacitor app, imported only by the native build (boot.ts before it mounts a page, static.ts),
 * once per page load: every listener and observer here lives as long as the page.
 */
import { App } from "@capacitor/app";
import { SystemBars, SystemBarsStyle } from "@capacitor/core";

import { API_ORIGIN, SITE_ORIGIN, isOutdated, pageUrl, setOutdated } from "@/lib/client/native";

/* every /api/* call is a string path (fetch, fetchJSON): here it goes to the remote API */
const send = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
  send(typeof input === "string" && input.startsWith("/api/") ? API_ORIGIN + input : input, init);

/* links to /brygady, /status, /prywatnosc: rewritten in the capture phase, before any handler of the page, which may
   still preventDefault; the navigation then reads the rewritten href */
window.addEventListener(
  "click",
  (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(a instanceof HTMLAnchorElement) || a.origin !== location.origin) return;
    const path = a.pathname + a.search + a.hash;
    const to = pageUrl(path);
    if (to !== path) a.href = to;
  },
  true,
);

/* App Links (https://map.unisic.app/...): opened as the local page. The launch intent arrives here too
   (BridgeActivity.load passes it to onNewIntent, held until this listener exists). A page with no gesture yet (a cold
   start) is replaced: the WebView's goBack skips an entry that added another without a gesture, so BACK would stall */
function openLink(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (u.origin !== SITE_ORIGIN) return;
  const to = pageUrl(u.pathname + u.search + u.hash);
  if (to === location.pathname + location.search + location.hash) return;
  if (navigator.userActivation?.hasBeenActive) location.assign(to);
  else location.replace(to);
}
void App.addListener("appUrlOpen", (e) => openLink(e.url)).catch(() => {});

/* a registered listener replaces Capacitor's default, which does nothing when the WebView cannot go back: the
   app would never close on BACK */
void App.addListener("backButton", (e) => (e.canGoBack ? history.back() : void App.exitApp())).catch(() => {});

/* the page draws under the bars (WebView 140+ hands the insets over as env(safe-area-inset-*)); older ones are
   padded by the activity and the bars show its dark window background */
function underBars(): boolean {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top)";
  document.documentElement.append(probe);
  const under = parseFloat(getComputedStyle(probe).paddingTop) > 0;
  probe.remove();
  return under;
}

/* status bar icons follow the theme (data-theme on <html>, app/head.ts); on the dark window background they stay light */
function barStyle(): void {
  const light = document.documentElement.dataset.theme === "light" && underBars();
  SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => {});
}
barStyle();
new MutationObserver(barStyle).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
// the insets reach the page after the first script runs
window.addEventListener("load", barStyle);

/* minimum version: public/app.json on the API origin, at start and on resume at most once an hour; a failure says nothing */
let checkedAt = -Infinity;
async function checkVersion(): Promise<void> {
  if (performance.now() - checkedAt < 3_600_000) return;
  checkedAt = performance.now();
  try {
    const [info, res] = await Promise.all([
      App.getInfo(),
      fetch(`${API_ORIGIN}/app.json`, { cache: "no-store", signal: AbortSignal.timeout(10_000) }),
    ]);
    if (res.ok) setOutdated(isOutdated(info.build, ((await res.json()) as { minBuild?: unknown }).minBuild));
  } catch {
    /* offline, timed out or no file: no banner */
  }
}
void checkVersion();
void App.addListener("resume", () => void checkVersion()).catch(() => {});
