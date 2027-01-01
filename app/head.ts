/**
 * The <head> every page shares (vite.config.ts writes it into each app/*.html at <!--head-->): the
 * same tags the Next layout used to emit, so the PWA, iOS standalone mode and the theme behave as before.
 */

/* Runs before first paint: kb:theme, else the system setting (followed live), as data-theme on <html>,
   plus the browser chrome colour in its own first <meta>. Mirrors setThemePref in lib/client/theme.ts.
   Then data-lite (kb:lite) and data-reduced-motion (kb:lite or the system setting, followed live), as
   lib/client/lite.ts writes them.
   ponytail: /brygady and /archiwum stay dark, their charts draw with fixed dark colours. */
const THEME_SCRIPT = `(function(){var d=document.documentElement,m=matchMedia("(prefers-color-scheme: light)");function a(){var p=null;try{p=localStorage.getItem("kb:theme")}catch(e){}var t=location.pathname.indexOf("/brygady")===0||location.pathname.indexOf("/archiwum")===0?"dark":p==="light"||p==="dark"?p:m.matches?"light":"dark";d.dataset.theme=t;var e=document.getElementById("kb-theme-color");if(!e){e=document.createElement("meta");e.name="theme-color";e.id="kb-theme-color";document.head.prepend(e)}e.content=t==="light"?"#f3f2f7":"#0f0e15"}a();m.addEventListener("change",a);var r=matchMedia("(prefers-reduced-motion: reduce)");function b(){var l=false;try{l=localStorage.getItem("kb:lite")==="1"}catch(e){}d.toggleAttribute("data-lite",l);d.toggleAttribute("data-reduced-motion",l||r.matches)}b();r.addEventListener("change",b)})()`;

export const SITE_TITLE = "Unimaps: komunikacja miejska na żywo";
export const SITE_DESCRIPTION =
  "Autobusy, tramwaje i trolejbusy na jednej mapie: Bielsko-Biała (Komunikacja Beskidzka, MZK), Metropolia GZM oraz Rybnik, Jastrzębie-Zdrój i Żory. Pozycje na żywo, opóźnienia, rozkłady przystanków i trasy linii.";

export const SITE_URL = "https://map.unisic.app";

/** `path`: where the page is served; it gets Open Graph tags and the Discord embed (not the 404 page). */
type Page = { title: string; description: string; path?: string };

export const PAGES: Record<string, Page> = {
  "index.html": { title: SITE_TITLE, description: SITE_DESCRIPTION, path: "/" },
  "brygady.html": {
    path: "/brygady",
    title: "Brygady i tabor | Unimaps",
    description:
      "Tabor MZK Bielsko-Biała, Metropolii GZM, Rybnika, Jastrzębia-Zdroju i Żor oraz Kolei Śląskich na żywo: gdzie jest każdy pojazd, dzisiejsze kursy, przejechane kilometry, opóźnienia i punktualność floty.",
  },
  "archiwum.html": {
    path: "/archiwum",
    title: "Archiwum przejazdów | Unimaps",
    description:
      "Co jeździło każdego dnia w Bielsku-Białej (MZK), Metropolii GZM, Rybniku i Kolejach Śląskich: pojazdy w ruchu, kursy, linie, wozokilometry, opóźnienia, wykaz wozów z brygadami, przejazdy każdego wozu i odtworzenie pozycji na mapie.",
  },
  "prywatnosc.html": {
    path: "/prywatnosc",
    title: "Prywatność i dane | Unimaps",
    description: "Co Unimaps robi z adresem IP, lokalizacją i powiadomieniami: bez kont, ciasteczek, analityki i reklam.",
  },
  "status.html": {
    path: "/status",
    title: "Status danych na żywo | Unimaps",
    description: "Czy pozycje pojazdów na żywo docierają teraz i jak docierały przez ostatnie 90 dni: Bielsko-Biała, Metropolia GZM, Rybnik, Jastrzębie-Zdrój i Żory oraz Koleje Śląskie.",
  },
  "404.html": { title: "Nie ma takiej strony | Unimaps", description: SITE_DESCRIPTION },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const button = (label: string, url: string) => ({ type: 2, style: 5, label, url });

/** Discord shows this card instead of the Open Graph one. It runs no scripts, so the payload sits in the static
    <head>; over 3000 bytes it is dropped (test/discord-embed.test.ts checks).
    https://docs.discord.com/developers/link-previews/component-embeds */
function share(page: Page, url: string): string[] {
  const embed = JSON.stringify({
    component: {
      type: 17,
      accent_color: 0x6153d0,
      components: [
        {
          type: 9,
          components: [
            { type: 10, content: `## [${page.title}](${url})` },
            { type: 10, content: `** **\n${page.description}` },
          ],
          accessory: { type: 11, media: { url: `${SITE_URL}/icon-512.png` } },
        },
        { type: 14, divider: true, spacing: 2 },
        { type: 12, items: [{ media: { url: `${SITE_URL}/og.jpg` } }] },
        { type: 14, divider: true, spacing: 1 },
        {
          type: 1,
          components: [
            button("Otwórz mapę", `${SITE_URL}/`),
            button("GitHub", "https://github.com/unisic/unimaps"),
            button("Discord", "https://discord.gg/U2Eyw6xQBz"),
          ],
        },
      ],
    },
  }).replace(/</g, "\\u003c");
  return [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Unimaps">`,
    `<meta property="og:title" content="${esc(page.title)}">`,
    `<meta property="og:description" content="${esc(page.description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${SITE_URL}/og.jpg">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<script id="discord:component-embed" type="application/json">${embed}</script>`,
  ];
}

export function head(page: Page): string {
  const isMap = page.path === "/";
  // Only the map page locks pinch-zoom (Leaflet owns touch zoom); text and table pages stay zoomable for accessibility.
  // not black-translucent: iOS 26 standalone then sizes the web view one status bar short and leaves a
  // dead strip at the bottom (WebKit bug 301108); viewport-fit=cover: safe-area insets per component.
  // The map's keyboard lies over the page as on iOS (resizes-visual): resizing the layout shrank the map under it
  const viewport = isMap
    ? "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-visual"
    : "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content";
  return [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="${viewport}">`,
    `<script>${THEME_SCRIPT}</script>`,
    // a <link>, not a JS import: the dev server would inject the styles only after the whole module graph ran
    `<link rel="preload" href="./fonts/Geist-Variable.woff2" as="font" type="font/woff2" crossorigin>`,
    `<link rel="stylesheet" href="/globals.css">`,
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}">`,
    `<meta name="application-name" content="Unimaps">`,
    `<link rel="manifest" href="/manifest.webmanifest">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-touch-fullscreen" content="yes">`,
    `<meta name="format-detection" content="telephone=no">`,
    `<meta name="apple-mobile-web-app-title" content="Unimaps">`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="black">`,
    `<link rel="icon" href="/favicon.ico" sizes="any">`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">`,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" type="image/png">`,
    ...(isMap
      ? [
          `<link rel="preconnect" href="https://tiles.openfreemap.org" crossorigin="">`,
          `<link rel="dns-prefetch" href="https://tiles.openfreemap.org">`,
          `<link rel="preconnect" href="https://tile.openstreetmap.org" crossorigin="">`,
          `<link rel="dns-prefetch" href="https://tile.openstreetmap.org">`,
        ]
      : []),
    ...(page.path === undefined ? [] : share(page, SITE_URL + page.path)),
  ].join("\n    ");
}
