<script module lang="ts">
  import L from "leaflet";

  import { CITY, cityOfId } from "@/lib/client/city";
  import { delayClass, delayTxt, displayStopName, vehColor } from "@/lib/client/format";
  import type { LineInfo, Vehicle } from "@/lib/client/types";
  import type { VehicleAnimator } from "@/lib/client/vehicleAnimator";

  interface MarkerView {
    marker: L.Marker | L.CircleMarker;
    iconKey: string;
    dot: boolean;
  }

  /** Tooltip DOM (textContent only: upstream strings are never parsed as HTML): the line and where it goes on top,
   *  the state as one tinted chip, then which vehicle it is. */
  function buildVehicleTooltip(v: Vehicle | undefined): HTMLElement {
    const root = document.createElement("div");
    root.className = "flex w-max max-w-[260px] flex-col gap-1.5";
    if (!v) return root;
    const el = (tag: "div" | "span", className: string, ...children: (HTMLElement | string)[]) => {
      const e = document.createElement(tag);
      e.className = className;
      e.append(...children);
      return e;
    };
    const badge = el(
      "span",
      "flex h-6 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 text-[12px] font-bold tabular-nums tracking-tight text-white",
      v.line || "?",
    );
    badge.style.background = vehColor(v);
    root.append(
      el(
        "div",
        "flex items-center gap-2",
        badge,
        el(
          "span",
          "line-clamp-2 whitespace-normal text-[13px] font-semibold leading-tight tracking-tight text-text",
          v.headsign ? displayStopName(v.headsign) : `Linia ${v.line || "?"}`,
        ),
      ),
    );
    // the chip takes its tint from the state's own text colour
    const chip = (tone: string, text: string) =>
      el("span", `shrink-0 rounded-full bg-current/12 px-2 py-0.5 font-semibold tabular-nums ${tone}`, text);
    const state = v.not_started
      ? chip("text-late", "czeka na odjazd")
      : v.scheduled
        ? chip("text-text-mute", "z rozkładu")
        : v.delay != null
          ? chip(delayClass(v.delay), delayTxt(v.delay))
          : null;
    const who = [v.side_number && `${CITY[cityOfId(v.id)].rail ? "" : "#"}${v.side_number}`, v.model].filter(Boolean).join(" · ");
    if (state || who) {
      const row = el("div", "flex items-center gap-2 text-[11.5px] leading-tight text-text-mute");
      if (state) row.append(state);
      if (who) row.append(el("span", "min-w-0 truncate tabular-nums", who));
      root.append(row);
    }
    return root;
  }
</script>

<script lang="ts">
  import { vehiclesClock } from "@/lib/client/api";
  import type { City } from "@/lib/client/city";
  import { getDeviceProfile } from "@/lib/client/deviceProfile";
  import { fleetMarkers } from "@/lib/client/fleetMarkers";
  import { transitMode } from "@/lib/client/format";
  import { makeVehicleIcon } from "@/lib/client/leafletIcons";
  import { onLine } from "@/lib/client/lineRoute";
  import { acquireVehicleAnimator, releaseVehicleAnimator } from "@/lib/client/vehicleAnimator";

  /**
   * Live vehicle markers: an imperative layer (like StopsLayer): markers are
   * diffed by id, never re-created per poll, and their positions/arrows are
   * written only by the shared VehicleAnimator (smooth dead-reckoned motion, or
   * raw fixes + CSS glide when "Płynny ruch pojazdów" is off). Do not convert
   * to declarative markers: a `position` prop would snap every animated marker
   * back to the raw fix on each 4 s poll.
   * Every fleet (GZM, BB, the rail overlay's trains) is canvas dots zoomed out
   * and pills only around the viewport zoomed in (lib/client/fleetMarkers.ts).
   */
  let {
    map,
    vehicles,
    ingest = undefined,
    onVehicleClick,
    hidden = false,
    line = null,
    lineCity = "bb",
    only = null,
    operatorFilter = "all",
    sharedCanvas = null,
  }: {
    map: L.Map;
    vehicles: Vehicle[];
    /** what this layer feeds the map's one animator, when not `vehicles`: the whole fleet (the page's and the rail
     *  overlay's trains, the animator keeps one fleet), or null when another layer feeds it. Each layer reconciles
     *  only its own `vehicles`, so a 10 s train poll never re-diffs a GZM fleet of a thousand markers. */
    ingest?: Vehicle[] | null;
    onVehicleClick: (v: Vehicle) => void;
    /** hide every live marker (e.g. while a trip route is drawn) so the selected
     *  vehicle isn't duplicated by TripLayer and the others don't obscure it */
    hidden?: boolean;
    /** the open line view's line: only its vehicles are drawn, whatever the operator filter */
    line?: LineInfo | null;
    /** the open line's network (a rail line opened on any page, lib/client/railOverlay.ts) */
    lineCity?: City;
    /** draw only these vehicle ids (an open journey's buses), whatever the other filters */
    only?: ReadonlySet<string> | null;
    /** filter by operator (BB's KB / MZK); the rail overlay's trains are never filtered out */
    operatorFilter?: "all" | "kb" | "mzk";
    /** optional map-wide L.Canvas so bus and rail dot layers share one backing bitmap */
    sharedCanvas?: L.Canvas | null;
  } = $props();

  let animator: VehicleAnimator | null = null;
  let layerGroup: L.LayerGroup | null = null;
  let canvas: L.Canvas | null = null;
  const views = new Map<string, MarkerView>();
  // bumped on moveend/zoomend: the cull box and the dot/pill switch follow the view
  let viewTick = $state(0);

  // lifecycle: one layer group + the map's shared animator
  $effect(() => {
    const anim = acquireVehicleAnimator(map);
    const group = L.layerGroup();
    const ownedCanvas = sharedCanvas ? null : L.canvas({ tolerance: 4 });
    const renderer = sharedCanvas ?? ownedCanvas!;
    let rafId = 0;
    const onViewEnd = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        viewTick += 1;
      });
    };
    animator = anim;
    layerGroup = group;
    canvas = renderer;
    map.on("moveend zoomend", onViewEnd);
    return () => {
      map.off("moveend zoomend", onViewEnd);
      if (rafId) cancelAnimationFrame(rafId);
      for (const id of views.keys()) anim.removeView(id);
      views.clear();
      group.remove();
      ownedCanvas?.remove();
      layerGroup = null;
      canvas = null;
      animator = null;
      releaseVehicleAnimator(map);
    };
  });

  // every poll feeds the motion engine: all vehicles, regardless of filters or
  // `hidden`, so tracks stay warm (a tapped bus continues from where it was)
  $effect(() => {
    const feed = ingest === undefined ? vehicles : ingest;
    if (feed) animator?.ingest(feed, vehiclesClock.get(feed) ?? null);
  });

  // reconcile markers with the filtered set
  $effect(() => {
    // read first: every moveend/zoomend re-runs the reconcile against the new view
    void viewTick;
    const anim = animator;
    const group = layerGroup;
    const renderer = canvas;
    if (!anim || !group || !renderer) return;
    if (hidden) {
      for (const id of views.keys()) anim.removeView(id);
      views.clear();
      group.clearLayers();
      group.remove();
      return;
    }
    group.addTo(map);

    let shown = vehicles;
    const ids = only;
    const ln = line;
    const lnCity = lineCity;
    if (ids) shown = shown.filter((v) => ids.has(v.id));
    else if (ln) shown = shown.filter((v) => onLine(v, ln) && cityOfId(v.id) === lnCity);
    else if (operatorFilter === "kb") shown = shown.filter((v) => v.operator !== "MZK");
    else if (operatorFilter === "mzk") shown = shown.filter((v) => v.operator === "MZK" || !!CITY[cityOfId(v.id)].rail);
    const b = map.getBounds().pad(getDeviceProfile().markerBoundsPad);
    const { dots, list } = fleetMarkers(
      shown,
      map.getZoom(),
      {
        s: b.getSouth(),
        w: b.getWest(),
        n: b.getNorth(),
        e: b.getEast(),
      },
      Boolean(ln || ids),
    );

    const want = new Set(list.map((v) => v.id));
    for (const [id, view] of views) {
      if (want.has(id) && view.dot === dots) continue;
      anim.removeView(id);
      group.removeLayer(view.marker);
      views.delete(id);
    }

    for (const v of list) {
      const color = vehColor(v);
      // heading is applied by the animator, never part of the icon key:
      // rebuilding the DivIcon replays its pop animation and kills the glide
      const hasHeading = anim.headingKnown(v.id) || v.bearing != null;
      const mode = transitMode(v.operator, v.vehicle_type);
      // the vehicle's own network: a train of the rail overlay wears its mark on any page
      const net = cityOfId(v.id);
      const key = dots ? color : `${v.line}|${color}|${v.operator ?? ""}|${v.agency ?? ""}|${mode}|${hasHeading ? 1 : 0}|${v.scheduled ? 1 : 0}|${net}`;
      const existing = views.get(v.id);
      if (!existing) {
        const d = anim.displayed(v.id);
        const at: L.LatLngExpression = d ? [d.lat, d.lon] : [v.lat, v.lon];
        const heading = hasHeading ? (d?.heading ?? v.bearing ?? 0) : null;
        const marker = dots
          ? L.circleMarker(at, {
              renderer,
              radius: 5,
              color: "#fff",
              weight: 1.5,
              fillColor: color,
              fillOpacity: 1,
              bubblingMouseEvents: false, // like a marker: a tap on a dot is not a map click
            })
          : L.marker(at, {
              icon: makeVehicleIcon(v.line, color, heading, v.operator, mode, v.scheduled, v.agency, net),
              zIndexOffset: 100,
              keyboard: false,
            });
        const id = v.id;
        marker.bindTooltip(() => buildVehicleTooltip(anim.latest(id) ?? undefined), {
          direction: "top",
          offset: [0, dots ? -6 : -16],
          opacity: 1, // Leaflet's default 0.9 lets the markers underneath show through the card
          className: "kb-tooltip veh-tooltip",
        });
        marker.on("click", () => {
          const cur = anim.latest(id);
          if (cur) onVehicleClick(cur);
        });
        marker.addTo(group);
        views.set(id, { marker, iconKey: key, dot: dots });
        anim.addView(id, id, marker, "fleet");
        continue;
      }
      if (existing.iconKey !== key) {
        if (existing.marker instanceof L.Marker) {
          const d = anim.displayed(v.id);
          existing.marker.setIcon(
            makeVehicleIcon(v.line, color, hasHeading ? (d?.heading ?? v.bearing ?? 0) : null, v.operator, mode, v.scheduled, v.agency, net),
          );
          anim.refreshViewDom(v.id);
        } else existing.marker.setStyle({ fillColor: color });
        existing.iconKey = key;
      }
      // keep an open tooltip's text (delay, headsign) current
      const tip = existing.marker.getTooltip();
      if (tip?.isOpen()) tip.update();
    }
  });
</script>
