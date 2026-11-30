/**
 * "Zapowiedzi przystanków": plays ZTM's recorded "Następny przystanek" and the stop's recorded name
 * (/api/announce/<name>). A settings switch (TopBar), module-level external store like smoothMotion.ts, stored as
 * "1"/"0" under kb:announce (absent = off), no cross-tab sync.
 *
 * A browser allows audio only after a user gesture, and iOS Safari only on an element that has already played inside
 * one. A page that loads with the switch on has had none, so while the switch is on and the shared element is not
 * unlocked, every gesture plays a silent clip on it; the first play() that resolves ends that.
 */
import { external } from "@/lib/client/external";
import { announceKey } from "@/lib/shared/announce";

const KEY = "kb:announce";
/* 10 ms of 8-bit silence */
const SILENCE =
  "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
const GESTURES = ["pointerup", "click", "keydown"] as const;

let on: boolean | null = null;
let unlocked = false;
let armed = false;
const subs = new Set<() => void>();
let audio: HTMLAudioElement | null = null;
let ctl: AbortController | null = null;
let urls: string[] = [];
/* the one blob kept in JS (~50 KB); stop names come from the HTTP cache */
let phrase: Blob | null = null;

/** Ends the current announcement: its fetches, its playback and its object URLs. The switch stays as it is. */
export function endAnnouncement(): void {
  ctl?.abort();
  ctl = null;
  // `onended` is set only while an announcement owns the element: a pause() here would reject a pending unlock
  if (audio?.onended) {
    audio.onended = audio.onerror = null;
    audio.pause();
  }
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
}

function disarm(): void {
  if (!armed) return;
  armed = false;
  GESTURES.forEach((t) => window.removeEventListener(t, unlock, true));
}

function arm(): void {
  if (armed || unlocked || typeof Audio === "undefined") return;
  armed = true;
  GESTURES.forEach((t) => window.addEventListener(t, unlock, true));
}

/** One unlock attempt, to be called inside a user gesture. Never while an announcement plays: it would cut it. */
function unlock(): void {
  if (unlocked || typeof Audio === "undefined" || audio?.onended) return;
  const a = (audio ??= new Audio());
  a.src = SILENCE;
  a.play().then(
    () => {
      unlocked = true;
      disarm();
      if (!a.onended) a.pause();
    },
    // not a gesture the browser accepts, or an announcement took the element: the listeners stay for the next one
    () => {},
  );
}

function isOn(): boolean {
  if (typeof window === "undefined") return false;
  if (on === null) {
    try {
      on = window.localStorage.getItem(KEY) === "1";
    } catch {
      on = false;
    }
    if (on) arm();
  }
  return on;
}

/** Call from the switch's own tap: that gesture is the first unlock attempt. */
export function setAnnouncer(v: boolean): void {
  const was = isOn();
  try {
    window.localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    /* private mode: keep it for this session only */
  }
  on = v;
  if (v) {
    arm();
    unlock();
  } else {
    endAnnouncement();
    disarm();
  }
  if (v !== was) subs.forEach((fn) => fn());
}

async function clip(name: string, signal: AbortSignal): Promise<Blob | null> {
  const res = await fetch(`/api/announce/${name}`, { signal });
  return res.ok ? res.blob() : null;
}

/** Announces a stop: "Następny przystanek" + the name (`approaching`, said on leaving the previous stop) or the
 *  name alone (the repeat near / at the stop). The latest call wins, a stop without a recording stays silent. */
export function announceStop(name: string, approaching = true): void {
  const key = announceKey(name);
  if (!isOn() || !key || typeof Audio === "undefined") return;
  endAnnouncement();
  const c = (ctl = new AbortController());
  Promise.all([clip(`s-${key}`, c.signal), approaching ? (phrase ?? clip("p-next", c.signal)) : null])
    .then(([stopClip, phraseClip]) => {
      if (c.signal.aborted || !stopClip || (approaching && !phraseClip)) return;
      if (phraseClip) phrase = phraseClip;
      const a = (audio ??= new Audio());
      const queue = (urls = (phraseClip ? [phraseClip, stopClip] : [stopClip]).map((b) => URL.createObjectURL(b))).slice();
      const next = (): void => {
        const url = queue.shift();
        if (!url) return endAnnouncement();
        a.src = url;
        // a rejected play() is the autoplay policy (or a newer announcement's pause): stay silent, the switch stays on
        a.play().then(
          () => {
            unlocked = true;
            disarm();
          },
          () => {
            if (ctl === c) endAnnouncement();
          },
        );
      };
      a.onended = next;
      a.onerror = endAnnouncement;
      next();
    })
    // offline or aborted by a newer announcement: nothing to play, the next stop asks again
    .catch(() => {});
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

/** Reactive switch state (`.current`); write with setAnnouncer. */
export const announcer = external(subscribe, isOn);
