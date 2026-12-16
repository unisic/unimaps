/**
 * Web push subscriptions: "Powiadamiaj o utrudnieniach" (a city's new announcements) and "Powiadom, gdy wyjedzie"
 * (/brygady fleet watches). The server holds the subscriptions and sends the pushes; public/sw.js shows them.
 */
import { fetchJSON } from "@/lib/client/api";
import { cityKey, type City } from "@/lib/client/city";
import { NATIVE } from "@/lib/client/native";

/** The server forgets a subscription it could not reach (410) or lost its file: re-announce this city's news push
 *  on mount, without wiping the saved preference on a transient 5xx or before the SW finishes registering. */
export function resumeNewsPush(city: City): void {
  if (!NATIVE && newsPushOn(city)) void setNewsPush(city, true, { silentReannounce: true });
}

/* ---- "Powiadamiaj o utrudnieniach": the server pushes new announcements of a city ---- */

const newsKey = (city: City): string => cityKey("kb:newsPush", city);

/** The user's choice for this city (localStorage); the subscription itself lives on the server. */
export function newsPushOn(city: City): boolean {
  try {
    return window.localStorage.getItem(newsKey(city)) === "1";
  } catch {
    return false;
  }
}

/** Subscribe (or unsubscribe) this browser to the city's announcements push; false = no push here. */
export async function setNewsPush(
  city: City,
  on: boolean,
  _opts?: { silentReannounce?: boolean },
): Promise<boolean> {
  try {
    const sub = await pushSubscription(on);
    const ok =
      !!sub &&
      (
        await fetch("/api/push/news", {
          method: on ? "POST" : "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON(), city }),
          signal: AbortSignal.timeout(10_000),
        })
      ).ok;
    if (ok) {
      try {
        window.localStorage.setItem(newsKey(city), on ? "1" : "0");
      } catch {
        /* private mode */
      }
    }
    return ok;
  } catch {
    return false;
  }
}

/** The user's switch: asks for the permission first when it was never asked. null = done, else the reason to show
 *  under the switch. */
export async function switchNewsPush(city: City, on: boolean): Promise<string | null> {
  const permission = () => (typeof Notification === "undefined" ? null : Notification.permission);
  if (on && permission() === "default") await Notification.requestPermission();
  if (await setNewsPush(city, on)) return null;
  if (!on) return "Nie udało się wyłączyć powiadomień. Spróbuj ponownie.";
  return permission() === "denied"
    ? "Powiadomienia są zablokowane w ustawieniach przeglądarki."
    : "Powiadomienia push nie działają w tej przeglądarce (na iPhonie dodaj aplikację do ekranu początkowego).";
}

/* ---- "Powiadom, gdy wyjedzie" (/brygady): the server pushes once when a vehicle starts a course ---- */

const FLEET_KEY = "kb:fleetWatch";
/** WATCH_SEC in backend/src/push_fleet.rs */
const FLEET_WATCH_MS = 24 * 3600 * 1000;

/** The watch's key, here and on the server: a fleet city other than GZM prefixes its slug (its sides look like
 *  GZM's, rybnik "3_12" is not GZM "3_12"). */
const fleetKey = (side: string, city: City): string => (city === "bb" || city === "gzm" ? side : `${city}:${side}`);

/** watch key -> epoch ms the server lets the watch lapse, the lapsed ones left out */
function readFleetWatches(): Record<string, number> {
  try {
    const all = JSON.parse(window.localStorage.getItem(FLEET_KEY) ?? "{}") as Record<string, unknown>;
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(all).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > now),
    );
  } catch {
    return {};
  }
}

/** The sides of `city` this browser watches; the server holds the watches themselves. */
export function fleetWatches(city: City = "bb"): ReadonlySet<string> {
  const prefix = fleetKey("", city);
  const keys = Object.keys(readFleetWatches());
  return new Set(
    prefix ? keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)) : keys.filter((k) => !k.includes(":")),
  );
}

function writeFleetWatch(key: string, on: boolean): void {
  const all = readFleetWatches();
  delete all[key];
  if (on) all[key] = Date.now() + FLEET_WATCH_MS;
  try {
    window.localStorage.setItem(FLEET_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: the push still comes, the button forgets it */
  }
}

/** Forget a watch here only: the server dropped it when it fired (the vehicle runs). */
export function forgetFleetWatch(side: string, city: City = "bb"): void {
  writeFleetWatch(fleetKey(side, city), false);
}

/** Watch (or stop watching) `side` of `city`; false = no push in this browser, or the server holds too many watches. */
export async function setFleetWatch(side: string, on: boolean, city: City = "bb"): Promise<boolean> {
  const key = fleetKey(side, city);
  try {
    const sub = await pushSubscription(on);
    const res = sub
      ? await fetch("/api/push/fleet", {
          method: on ? "POST" : "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON(), side, ...(key === side ? {} : { city }) }),
          signal: AbortSignal.timeout(10_000),
        })
      : null;
    const ok = !!res?.ok;
    // an unsubscribe the server refused (429, 5xx) keeps the watch: the server still pushes;
    // 400 (a side it no longer takes) and 404 (push off) mean it holds none
    if (ok || (!on && (!res || res.status === 400 || res.status === 404))) writeFleetWatch(key, on && ok);
    return ok;
  } catch {
    return false;
  }
}

/* ---- web push ---- */

let pushKey: Promise<string | null> | null = null;
let pushDisabled = false;

async function fetchPushKey(): Promise<string | null> {
  if (pushDisabled) return null;
  if (!pushKey) {
    pushKey = fetchJSON<{ key: string }>("/api/push").then(
      (r) => r.key,
      (err: unknown) => {
        // 404 = push genuinely off on this server; transient errors clear the cache so later attempts retry
        if (err && typeof err === "object" && "status" in err && (err as { status?: number }).status === 404) {
          pushDisabled = true;
        } else {
          pushKey = null;
        }
        return null;
      },
    );
  }
  return pushKey;
}

function decodeBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  return atob(b64 + pad);
}

async function pushSubscription(create: boolean): Promise<PushSubscription | null> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return null;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg?.pushManager) return null;
  const sub = await reg.pushManager.getSubscription();
  if (sub || !create) return sub;
  const key = await fetchPushKey();
  if (!key) return null;
  const raw = decodeBase64Url(key);
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
}
