import type { CapacitorConfig } from "@capacitor/cli";

// vite.config.ts bakes the same variable into the bundle: a plain-http API (a local server from the emulator,
// http://10.0.2.2:8081) needs cleartext and mixed content, the production one never does
const httpApi = (process.env.UNIMAPS_API ?? "").startsWith("http:");

// shortcut: no Content-Security-Policy in the native bundle (Capacitor injects its own inline script, a meta CSP
// would break with each Capacitor update), add one when the app loads third-party content beyond the map tiles
const config: CapacitorConfig = {
  appId: "app.unisic.map",
  appName: "Unimaps",
  webDir: "out-native",
  server: {
    errorPath: "native-error.html",
    ...(httpApi && { cleartext: true }),
  },
  android: {
    // the CSS baseline: Tailwind 4 compiles for Chrome 111 (lightningcss targets in @tailwindcss/node), above the
    // es2022 build target and the newest JS the client uses (AbortSignal.timeout, Chrome 103)
    minWebViewVersion: 111,
    ...(httpApi && { allowMixedContent: true }),
  },
  plugins: {
    // every page sets viewport-fit=cover (app/head.ts): edge to edge from the first frame
    SystemBars: { initialViewportFitValueHint: "cover" },
  },
};

export default config;
