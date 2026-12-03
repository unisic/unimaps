<script module lang="ts">
  import type { Stop } from "@/lib/client/types";

  /** One zoom for every marker of every network (poles, bus and railway stations): below it the map shows vehicles
   *  only. At 15 the densest view (GZM's Katowice on a 1920x1080 screen, padded) holds ~460 markers, at 14 ~1190. */
  const STOP_MIN_ZOOM = 15;
  /** Spatial grid cell size (~1.1 km lat, ~0.7 km lon in Poland): avoids scanning 7,000+ stops on every pan. */
  const CELL = 0.01;
  const cellKey = (gx: number, gy: number): number => (gx + 100_000) * 200_000 + (gy + 100_000);

  function buildGrid(stops: Stop[]): Map<number, Stop[]> {
    const grid = new Map<number, Stop[]>();
    for (const s of stops) {
      const k = cellKey(Math.floor(s.lat / CELL), Math.floor(s.lon / CELL));
      let bucket = grid.get(k);
      if (!bucket) {
        bucket = [];
        grid.set(k, bucket);
      }
      bucket.push(s);
    }
    return grid;
  }
</script>

<script lang="ts">
  import L from "leaflet";

  import { CITY, cityOfId } from "@/lib/client/city";
  import { getDeviceProfile } from "@/lib/client/deviceProfile";
  import { displayStopName, isBusStation } from "@/lib/client/format";
  import { makeStopIcon } from "@/lib/client/leafletIcons";
  import { agencyStyle } from "@/lib/shared/cities";
  import { gzmStopKey } from "@/lib/shared/gzm-stop-key";

  /**
   * Every stop marker on the map (the page's stops and the rail overlay's) with GTFS-derived direction arrows.
   * Shown only from STOP_MIN_ZOOM and culled to the padded viewport via a spatial grid; markers are diffed in/out
   * on moveend and zoomend so panning or toggling trip views never re-pops the whole set.
   */
  let {
    map,
    stops,
    visible,
    onSelect,
  }: {
    map: L.Map;
    stops: Stop[];
    visible: boolean;
    onSelect: (stop: Stop) => void;
  } = $props();

  /** an element, never a string: Leaflet writes a string tooltip as innerHTML, and stop names come from the feeds */
  const tooltipLabel = (s: Stop): HTMLElement => {
    const opBadge =
      s.operator === "BOTH"
        ? " · KB + MZK"
        : s.operator === "MZK"
          ? " · MZK"
          : s.operator === "GZM"
            ? ` · ${agencyStyle(cityOfId(s.id), s.agency)?.name ?? CITY[cityOfId(s.id)].name}`
            : " · KB";
    const label = document.createElement("span");
    label.textContent = `${displayStopName(s.name)}${s.symbol ? ` (${s.symbol})` : ""}${opBadge}`;
    return label;
  };

  interface ShownStop {
    marker: L.Marker;
    stop: Stop;
    iconKey: string;
  }

  let group: L.LayerGroup | null = null;
  let attached = false;
  let rafId = 0;
  const shown = new Map<string, ShownStop>();
  const iconCache = new Map<string, L.DivIcon>();

  const grid = $derived(buildGrid(stops));

  const iconKeyAndIcon = (s: Stop): { key: string; icon: L.DivIcon } => {
    const isStation = s.rail || isBusStation(s.name, s);
    const dirs = isStation ? [] : (s.dirs ?? []);
    const op = s.operator ?? "KB";
    // a zbiorkom name ends in the pole's post number ("Katowice Dworzec 02"); BB names never carry one
    const pole = op === "GZM" && !s.rail ? s.name.slice(gzmStopKey(s.name).length).trim() : "";
    const key = `${s.rail ? "rail" : isStation ? "stn" : "stop"}-${op}-${s.agency ?? ""}-${dirs.length ? dirs.join(",") : "-"}-${pole}`;
    let icon = iconCache.get(key);
    if (!icon) {
      icon = makeStopIcon(dirs, isStation, op, pole, s.rail, s.agency);
      iconCache.set(key, icon);
    }
    return { key, icon };
  };

  const render = (): void => {
    const g = group;
    if (!g) return;
    if (!visible) {
      if (attached) {
        g.remove();
        attached = false;
      }
      return;
    }
    if (!attached) {
      g.addTo(map);
      attached = true;
    }

    const desired = new Set<string>();
    if (stops.length && map.getZoom() >= STOP_MIN_ZOOM) {
      const b = map.getBounds().pad(getDeviceProfile().markerBoundsPad);
      const minX = Math.floor(b.getSouth() / CELL);
      const maxX = Math.floor(b.getNorth() / CELL);
      const minY = Math.floor(b.getWest() / CELL);
      const maxY = Math.floor(b.getEast() / CELL);
      const curGrid = grid;
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gy = minY; gy <= maxY; gy++) {
          const bucket = curGrid.get(cellKey(gx, gy));
          if (!bucket) continue;
          for (const s of bucket) {
            if (!b.contains([s.lat, s.lon])) continue;
            desired.add(s.id);
            const cur = shown.get(s.id);
            if (cur) {
              if (cur.stop.lat !== s.lat || cur.stop.lon !== s.lon) {
                cur.marker.setLatLng([s.lat, s.lon]);
              }
              cur.stop = s;
              const { key, icon } = iconKeyAndIcon(s);
              if (cur.iconKey !== key) {
                cur.marker.setIcon(icon);
                cur.iconKey = key;
              }
              continue;
            }
            const { key, icon } = iconKeyAndIcon(s);
            const m = L.marker([s.lat, s.lon], {
              icon,
              keyboard: false,
              zIndexOffset: -50, // below the live vehicle pills
            });
            const entry: ShownStop = { marker: m, stop: s, iconKey: key };
            // built on first hover only: a pan adds hundreds of markers, few are ever hovered
            m.bindTooltip(() => tooltipLabel(entry.stop), { direction: "top", offset: [0, -14], opacity: 1, className: "kb-tooltip" });
            m.on("click", () => onSelect(entry.stop));
            m.addTo(g);
            shown.set(s.id, entry);
          }
        }
      }
    }
    // drop markers that scrolled out of view (or that a zoom-out hid entirely)
    for (const [id, entry] of shown) {
      if (!desired.has(id)) {
        g.removeLayer(entry.marker);
        shown.delete(id);
      }
    }
  };

  const scheduleRender = (): void => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      render();
    });
  };

  // Lifecycle: own one LayerGroup and map listeners for the lifetime of `map`
  $effect(() => {
    const m = map;
    const g = L.layerGroup();
    group = g;
    attached = false;
    m.on("moveend zoomend", scheduleRender);
    return () => {
      m.off("moveend zoomend", scheduleRender);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      g.clearLayers();
      g.remove();
      shown.clear();
      iconCache.clear();
      group = null;
      attached = false;
    };
  });

  // React to stop list or visibility changes without rebuilding the LayerGroup or iconCache
  $effect(() => {
    void grid;
    void visible;
    render();
  });
</script>
