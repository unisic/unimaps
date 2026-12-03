<script lang="ts">
  import L from "leaflet";
  import { onDestroy } from "svelte";

  import { CaretRightIcon } from "@/components/icon-paths";
  import { KeyedLayers, svgIcon } from "@/components/leafletLayers";
  import { calloutAnchors, legPoints, routeKey } from "@/lib/client/journey";
  import { makeJourneyCalloutIcon } from "@/lib/client/leafletIcons";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import type { ConnectionItinerary, JourneyLegResolved, LatLng } from "@/lib/client/types";

  /** Every route of a search, paler, under the chosen one (JourneyLayer), each with a callout of its travel time: a
   *  click on either opens that route's journey. The chosen route is drawn here too, hidden under its own casing, so
   *  a hover down the list redraws nothing here and only restyles the callouts. */
  let {
    map,
    routes,
    active,
    fit,
    onPick,
  }: {
    map: L.Map;
    routes: readonly { it: ConnectionItinerary; legs: JourneyLegResolved[] }[];
    /** the drawn journey: a click on its route opens this departure, not the route's first one */
    active: ConnectionItinerary | null;
    /** frame them all, once per result list (the desktop search panel) */
    fit: boolean;
    onPick: (it: ConnectionItinerary) => void;
  } = $props();

  const ROUND = { lineCap: "round", lineJoin: "round" } as const;
  const CASING: L.PolylineOptions = { ...ROUND, color: "#0d1013", className: "route-casing", weight: 7, opacity: 0.6, interactive: false };
  const LINE: L.PolylineOptions = { ...ROUND, className: "journey-alt", weight: 4, opacity: 0.6, interactive: false };
  const LINE_HOT: L.PolylineOptions = { ...LINE, opacity: 1 };
  // transparent and wide: a finger can hit a 4 px line
  const HIT: L.PolylineOptions = { ...ROUND, weight: 22, opacity: 0 };
  // --ease-out-soft
  const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

  let fitted: ConnectionItinerary | null = null;
  $effect(() => {
    const first = routes[0]?.it ?? null;
    if (!first) {
      fitted = null;
      return;
    }
    if (!fit || first === fitted) return;
    const pts = routes.flatMap((r) => r.legs.flatMap(legPoints));
    if (pts.length < 2) return;
    fitted = first;
    const reduce = prefersReducedMotion();
    if (!reduce) map.getContainer().classList.add("map-moving");
    map.fitBounds(L.latLngBounds(pts), {
      paddingTopLeft: [440, 60],
      paddingBottomRight: [60, 40],
      maxZoom: 16,
      animate: !reduce,
      duration: reduce ? 0 : 0.9,
    });
  });

  // svelte-ignore state_referenced_locally
  const layers = new KeyedLayers(map);
  onDestroy(() => layers.clear());
  /* per route key, rebuilt each pass: the layers outlive a result list, the handlers read the current one */
  const pick = new Map<string, ConnectionItinerary>();
  const lines = new Map<string, L.Polyline[]>();
  const callouts = new Map<string, L.Marker>();
  const hot = (key: string, on: boolean) => {
    lines.get(key)?.forEach((l) => l.setStyle(on ? LINE_HOT : LINE));
    callouts.get(key)?.getElement()?.classList.toggle("is-hot", on);
  };
  const choose = (key: string) => {
    const cur = pick.get(key);
    if (cur) onPick(cur);
  };
  const mins = (it: ConnectionItinerary) => `${it.totalDurationMins} min`;

  function callout(key: string, it: ConnectionItinerary, at: LatLng, order: number): L.Marker {
    const m = L.marker(at, { icon: makeJourneyCalloutIcon(mins(it)), zIndexOffset: 400 });
    return m
      .on("click", () => choose(key))
      .on("keydown", ({ originalEvent: e }) => {
        // Leaflet makes the icon a focusable button but fires no click from the keyboard
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        choose(key);
      })
      .on("mouseover", () => hot(key, true))
      .on("mouseout", () => hot(key, false))
      .once("add", () => {
        const e = m.getElement();
        if (!e) return;
        // Leaflet forwards no focus events: a callout reached from the keyboard lights its route like a hover
        e.addEventListener("focus", () => hot(key, e.matches(":focus-visible")));
        e.addEventListener("blur", () => hot(key, false));
        // the bubble, not the icon Leaflet positions with its own transform; it grows from the tail (CSS origin),
        // one route after another, once the lines started fading in
        e.firstElementChild?.animate(
          prefersReducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "scale(0.9)" }, { opacity: 1, transform: "none" }],
          { duration: 220, delay: 150 + order * 40, easing: EASE_OUT, fill: "backwards" },
        );
      });
  }

  /* a callout's text and state, set in place: a new icon would rebuild its DOM, replay the entrance and cut the
     colour transition short */
  function mark(m: L.Marker, it: ConnectionItinerary, chosen: boolean): void {
    const e = m.getElement();
    const [time, names] = e?.firstElementChild?.children ?? [];
    if (!e || !time || !names) return;
    const chain = it.legs.map((l) => l.line);
    const label = `Trasa ${chain.join(", ")}: odjazd ${it.departureTime}, przyjazd ${it.arrivalTime}, ${mins(it)}`;
    time.textContent = mins(it);
    // a route's lines never change (routeKey holds them): built once, the icons carry no text
    if (names.textContent !== chain.join(""))
      names.replaceChildren(...chain.flatMap((name, i) => (i ? [svgIcon(CaretRightIcon, "shrink-0 text-[0.85em]"), name] : [name])));
    e.title = label;
    e.setAttribute("aria-label", label);
    e.setAttribute("aria-current", String(chosen));
    e.classList.toggle("is-chosen", chosen);
    // over the journey's pins (300 at most), the chosen one over every other callout
    m.setZIndexOffset(chosen ? 1000 : 400);
  }

  $effect(() => {
    const fade = !prefersReducedMotion();
    const shapes = routes.map((r) => r.legs.map(legPoints));
    const anchors = calloutAnchors(shapes);
    lines.clear();
    callouts.clear();
    routes.forEach(({ it, legs }, r) => {
      const key = routeKey(it);
      const own: L.Polyline[] = [];
      lines.set(key, own);
      const at = anchors[r];
      if (at) {
        const m = layers.put(
          `${key}#callout`,
          () => callout(key, it, at, r),
          (c) => c.setLatLng(at),
        );
        callouts.set(key, m);
      }
      legs.forEach((leg, i) => {
        const pts = shapes[r][i];
        if (pts.length < 2) return;
        const made: L.Polyline[] = [];
        const put = (part: string, style: L.PolylineOptions, init?: (p: L.Polyline) => L.Polyline) =>
          layers.put(
            `${key}#${i}-${part}`,
            () => {
              const p = L.polyline(pts, style);
              made.push(p);
              return init ? init(p) : p;
            },
            (p) => p.setLatLngs(pts),
          );
        // no tooltip here: its focus listeners made the path take focus on a click, and the outline boxed the leg
        const hit = put("hit", HIT, (p) =>
          p
            .on("click", () => choose(key))
            .on("mouseover", () => hot(key, true))
            .on("mouseout", () => hot(key, false)),
        );
        const line = put("line", LINE);
        own.push(line);
        // the leg's own colour, paled in CSS (.journey-alt): the stroke attribute Leaflet writes cannot hold var()
        const path = line.getElement();
        if (path instanceof SVGElement) path.style.setProperty("--alt-c", leg.lineColor);
        put("casing", CASING);
        // under everything drawn already (the chosen route above all); each goes to the back, so the casing ends lowest
        for (const p of made) {
          p.bringToBack();
          // decoration: fades in place while the chosen route draws in
          if (fade && p !== hit)
            p.getElement()?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 150, easing: EASE_OUT, fill: "backwards" });
        }
      });
    });
    layers.sweep();
  });

  /* after the pass above, which makes the callouts: the departure a route opens, and its callout's text and state */
  $effect(() => {
    const activeKey = active ? routeKey(active) : null;
    pick.clear();
    for (const { it } of routes) {
      const key = routeKey(it);
      const cur = active && activeKey === key ? active : it;
      pick.set(key, cur);
      const m = callouts.get(key);
      if (m) mark(m, cur, activeKey === key);
    }
  });
</script>
