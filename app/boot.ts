import { mount, type Component } from "svelte";

import PwaRegister from "@/components/PwaRegister.svelte";

/** Mounts a page: `App` replaces the static markup in #app (the splash), the update toast goes to <body>. The native
 *  app first installs app/native.ts (its fetch wrapper before the first request) and has no service worker. */
export function boot(App?: Component): void {
  if (process.env.UNIMAPS_NATIVE) {
    void import("./native").catch(() => {}).then(() => start(App));
    return;
  }
  start(App);
  mount(PwaRegister, { target: document.body });
}

function start(App?: Component): void {
  if (App) {
    const target = document.getElementById("app")!;
    target.textContent = "";
    mount(App, { target });
  }
}
