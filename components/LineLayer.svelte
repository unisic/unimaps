<script lang="ts">
  import L from "leaflet";
  import { onDestroy, untrack } from "svelte";

  import { el, KeyedLayers, RAIL_TIES, ROUTE_CASING, routeLine, routeStation, routeStop, setRouteColor } from "@/components/leafletLayers";
  import type { City } from "@/lib/client/city";
  import { displayStopName, operatorColor } from "@/lib/client/format";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import { fetchRoute } from "@/lib/client/api";
  import { loadShapeLatest } from "@/lib/client/shapes";
  import { offTrunkRuns, type LinePattern } from "@/lib/client/lineRoute";
  import { RAIL_SMOOTH_M, RAIL_SNAP_M } from "@/lib/client/rail";
  import { offRoute, pointAt, preparePolyline, projectOnPolyline, smoothRoute, snapStopsOnto, type Polyline } from "@/lib/shared/polyline";
  import type { LatLng, LineInfo, Stop } from "@/lib/client/types";

  /** The open line view's pattern on the map: the stored road shape, else OSRM's (straight stop-to-stop until it lands), stops tappable.
   *  A rail line: its feed shape (never OSRM; straight station to station without one), in the railway symbol. */
  let {
    map,
    line,
    variant,
    desktop,
    city,
    rail = false,
    resolveStop,
    onSelectStop,
  }: {
    map: L.Map;
    line: LineInfo | null;
    /** the pattern the line view shows; null = nothing drawn */
    variant: LinePattern | null;
    desktop: boolean;
    /** the line's network (its colours), not necessarily the page's */
    city: City;
    /** a rail network: no road routing */
    rail?: boolean;
    resolveStop: (id: string) => Stop | null;
    onSelectStop: (s: Stop) => void;
  } = $props();

  const stops = $derived(
    (variant?.stops ?? []).flatMap((s) => (s.lat != null && s.lon != null ? [{ ...s, lat: s.lat, lon: s.lon }] : [])),
  );
  const stopPts = $derived(stops.map((s): LatLng => [s.lat, s.lon]));
  // the solid route and its OSRM request: the trunk's stops only, the other patterns' own stops are dashed branches
  const trunkPts = $derived(stops.flatMap((s): LatLng[] => (s.trunk ? [[s.lat, s.lon]] : [])));

  /** A stored shape, else OSRM through `via` (the trip view's fallback); a rail network's stays straight (null). */
  async function roadOf(shape: string | null | undefined, via: LatLng[]): Promise<LatLng[] | null> {
    const stored = shape ? (await loadShapeLatest(shape))?.pts : undefined;
    return stored ?? (rail ? null : fetchRoute(via));
  }

  /* keyed by the shape, or the stop ids without one, so a re-emitted pattern does not refetch */
  let road = $state.raw<{ key: string; pts: LatLng[] } | null>(null);
  const shapeId = $derived(variant?.shape ?? null);
  const roadKey = $derived(shapeId ?? stops.flatMap((s) => (s.trunk ? [s.id] : [])).join(" "));
  $effect(() => {
    const key = roadKey;
    const id = shapeId;
    const via = untrack(() => trunkPts);
    if (!id && via.length < 2) return;
    let live = true;
    void roadOf(id, via).then((p) => {
      if (live && p) road = { key, pts: p };
    });
    return () => {
      live = false;
    };
  });
  const pts = $derived<LatLng[]>(
    road && road.key === roadKey ? smoothRoute(road.pts, untrack(() => trunkPts), rail ? RAIL_SMOOTH_M : undefined) : trunkPts,
  );

  /* each other pattern's road: its stored shape, else OSRM only through its own stops off the trunk (one request per
     such run, cached by fetchRoute); null = straight */
  let branchRoads = $state.raw<{ key: string; lines: (LatLng[][] | null)[] } | null>(null);
  const branchKey = $derived((variant?.branches ?? []).map((b) => b.shape ?? b.stops.map((s) => s.id).join(",")).join(" "));
  $effect(() => {
    const key = branchKey;
    const v = untrack(() => variant);
    if (!v?.branches.length) return;
    const trunk = new Set(v.stops.filter((s) => s.trunk).map((s) => s.id));
    let live = true;
    void Promise.all(
      v.branches.map(async (b): Promise<LatLng[][] | null> => {
        if (b.shape) {
          const stored = await roadOf(b.shape, []);
          if (stored) return [stored];
        }
        if (rail) return null;
        const routed = await Promise.all(offTrunkRuns(b, trunk).map((run) => roadOf(null, run)));
        return routed.flatMap((r) => (r ? [r] : []));
      }),
    ).then((lines) => {
      if (live) branchRoads = { key, lines };
    });
    return () => {
      live = false;
    };
  });
  /* where the other patterns leave the trunk, along their own road (stop-to-stop until it loads): the stops only some
     courses serve get a dashed line instead of floating off the route. O(branch x drawn vertices), once per pattern */
  const branchLines = $derived.by(() => {
    const trunk = preparePolyline(pts);
    if (!variant || !trunk) return [];
    const drawn: Polyline[] = [trunk];
    const out: LatLng[][] = [];
    variant.branches.forEach((b, i) => {
      const own = b.stops.flatMap((s): LatLng[] => (s.lat != null && s.lon != null ? [[s.lat, s.lon]] : []));
      const roads = branchRoads?.key === branchKey ? branchRoads.lines[i] : null;
      for (const line of roads ? roads.map((r) => smoothRoute(r, own, rail ? RAIL_SMOOTH_M : undefined)) : [own]) {
        for (const run of offRoute(line, drawn)) {
          out.push(run);
          drawn.push(preparePolyline(run)!);
        }
      }
    });
    return out;
  });
  // the circles sit ON the road shape (TripLayer's stopAt), a branch's own stop on its dashed line
  const stopAt = $derived.by(() => {
    const on = pts === trunkPts ? stopPts : snapStopsOnto(pts, stopPts, rail ? RAIL_SNAP_M : undefined);
    const branches = branchLines.map(preparePolyline);
    return on.map((snapped, i): LatLng => {
      if (stops[i].trunk) return snapped;
      // not pulled onto the trunk road it does not lie on
      const p = stopPts[i];
      let best: { pl: Polyline; s: number; d: number } | null = null;
      for (const pl of branches) {
        const hit = pl && projectOnPolyline(pl, p[0], p[1]);
        if (pl && hit && hit.d <= (rail ? RAIL_SNAP_M : 80) && (!best || hit.d < best.d)) best = { pl, s: hit.s, d: hit.d };
      }
      if (!best) return p;
      const q = pointAt(best.pl, best.s);
      return [q.lat, q.lon];
    });
  });

  // frame the pattern once per variant, clear of the sheet (mobile) / the panel (desktop)
  let fittedKey: string | null = null;
  $effect(() => {
    if (!variant) {
      fittedKey = null;
      return;
    }
    const key = roadKey;
    const list = stops;
    if (list.length < 2 || fittedKey === key) return;
    fittedKey = key;
    untrack(() => {
      const opts: L.FitBoundsOptions = desktop
        ? { paddingTopLeft: [440, 60], paddingBottomRight: [60, 40] }
        : { paddingTopLeft: [24, 80], paddingBottomRight: [24, Math.round(window.innerHeight * 0.3)] };
      const reduce = prefersReducedMotion();
      if (!reduce) map.getContainer().classList.add("map-moving");
      map.fitBounds(L.latLngBounds(list.map((s): LatLng => [s.lat, s.lon])), {
        ...opts,
        maxZoom: 16,
        animate: !reduce,
        duration: reduce ? 0 : 0.9,
      });
    });
  });

  // svelte-ignore state_referenced_locally
  const layers = new KeyedLayers(map);
  onDestroy(() => layers.clear());

  $effect(() => {
    const color = operatorColor(line?.operator, line?.name, city, line?.agency);
    if (variant && pts.length >= 2) {
      const path = pts;
      const casing = layers.put(
        "casing",
        () => L.polyline(path, ROUTE_CASING),
        (l) => l.setLatLngs(path),
      );
      const route = routeLine(color);
      const trunk = layers.put(
        "route",
        () => L.polyline(path, route),
        (l) => l.setLatLngs(path).setStyle(route),
      );
      setRouteColor(trunk, color);
      const ties = rail
        ? layers.put(
            "ties",
            () => L.polyline(path, RAIL_TIES),
            (l) => l.setLatLngs(path),
          )
        : null;
      // a rail shape lands after its stations: under their circles
      ties?.bringToBack();
      trunk.bringToBack();
      casing.bringToBack();
      const dashedCasing: L.PolylineOptions = { ...ROUTE_CASING, weight: 7, opacity: 0.75, dashArray: "6 9" };
      const dashed: L.PolylineOptions = { ...routeLine(color), weight: 4, opacity: 0.9, dashArray: "6 9" };
      branchLines.forEach((run, i) => {
        // under the trunk and the circles, with a contrast casing so light colours stay legible on bright basemaps
        const branch = layers.put(
          `branch-${i}`,
          () => L.polyline(run, dashed),
          (l) => l.setLatLngs(run).setStyle(dashed),
        );
        setRouteColor(branch, color);
        branch.bringToBack();
        layers
          .put(
            `branch-casing-${i}`,
            () => L.polyline(run, dashedCasing),
            (l) => l.setLatLngs(run).setStyle(dashedCasing),
          )
          .bringToBack();
      });
    }
    if (variant && pts.length >= 2) {
      stops.forEach((s, i) => {
        const style = rail ? routeStation(i === 0 || i === stops.length - 1) : routeStop(color);
        const center = stopAt[i];
        const tip = () => el("span", "", displayStopName(s.name));
        const stop = layers.put(
          `${s.id}-${i}`,
          () =>
            L.circleMarker(center, style)
              .bindTooltip(tip, { direction: "top", sticky: true, className: "kb-tooltip" })
              .on("click", () => {
                const st = resolveStop(s.id);
                if (st) onSelectStop(st);
              }),
          (m) => m.setLatLng(center).setStyle(style).getTooltip()?.setContent(tip),
        );
        setRouteColor(stop, color);
      });
    }
    layers.sweep();
  });
</script>
