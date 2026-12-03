/**
 * A new version waits for the user's accept only when the registration holds a waiting worker beside an active one.
 * A first install has a single worker moving through the slots, and Firefox may replay its "installed" state after
 * it has already claimed the page, so "is there a controller" cannot tell the two apart.
 */
export function updateWaiting(reg: { waiting: object | null; active: object | null }): boolean {
  return reg.waiting != null && reg.active != null;
}
