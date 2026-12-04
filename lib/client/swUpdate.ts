/**
 * A new version waits for the user's accept only when the registration holds a waiting worker beside an active one.
 * A first install has a single worker moving through the slots, and Firefox may replay its "installed" state after
 * it has already claimed the page, so "is there a controller" cannot tell the two apart.
 */
export function updateWaiting(reg: { waiting: object | null; active: object | null }): boolean {
  return reg.waiting != null && reg.active != null;
}

/** Whether a worker's script (`/sw.js?v=<build id>`, PwaRegister) belongs to this build. */
export function ofBuild(scriptURL: string, build: string): boolean {
  try {
    return new URL(scriptURL, "http://x").searchParams.get("v") === build;
  } catch {
    return false;
  }
}

/** A page's hashed entry scripts in document order: they change with every deploy that changes the code. */
export function entryScripts(html: string): string[] {
  return [...html.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
}

/** A controllerchange is another tab's accepted update only when it replaces a controller this page already had: the
 *  first install's claim, even when Firefox sets the controller before delivering the event, leaves it unchanged. */
export function controllerReplaced(seen: object | null, now: object | null): boolean {
  return seen != null && now != null && now !== seen;
}
