/**
 * Minimal DOM globals so leaflet can be imported in Node's test runner without
 * jsdom. Import this module before anything that pulls in leaflet.
 */
if (typeof globalThis.window === "undefined") {
  const doc = {
    documentElement: { style: {} },
    createElement: () => ({ style: {}, getContext: () => null }),
  };
  const globals: Record<string, unknown> = {
    window: { devicePixelRatio: 1, screen: {}, location: { search: "", pathname: "/" } },
    document: doc,
    // Node 22 ships a getter-only global navigator, so plain assignment throws
    navigator: { userAgent: "node", platform: "node", maxTouchPoints: 0 },
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
}

export {};
