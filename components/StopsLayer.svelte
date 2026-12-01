<script module lang="ts">
  /** One zoom for every marker of every network (poles, bus and railway stations): below it the map shows vehicles
   *  only. At 15 the densest view (GZM's Katowice on a 1920x1080 screen, padded) holds ~460 markers, at 14 ~1190. */
  const STOP_MIN_ZOOM = 15;
  /** Render a margin beyond the viewport so a small pan doesn't pop-in markers. */
  const BOUNDS_PAD = 0.25;
</script>

<script lang="ts">
  import L from "leaflet";

  import { CITY, cityOfId } from "@/lib/client/city";
  import { displayStopName, isBusStation } from "@/lib/client/format";
  import { makeStopIcon } from "@/lib/client/leafletIcons";
  import type { Stop } from "@/lib/client/types";
  import { agencyStyle } from "@/lib/shared/cities";
  import { gzmStopKey } from "@/lib/shared/gzm-stop-key";

  /**
   * Every stop marker on the map (the page's stops and the rail overlay's) with GTFS-derived direction arrows.
   * Shown only from STOP_MIN_ZOOM and culled to the padded viewport; markers are diffed in/out on moveend and
   * zoomend (a cut glide fires zoomend alone, lib/client/mapGlide.ts) so panning never re-pops the whole set.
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

  $effect(() => {
    const list = stops;
    const on = visible;
    const group = L.layerGroup().addTo(map);
    const shown = new Map<string, L.Marker>();
    const iconCache = new Map<string, L.DivIcon>();

    const iconFor = (s: Stop): L.DivIcon => {
      const isStation = s.rail || isBusStation(s.name, s);
      const dirs = isStation ? [] : (s.dirs ?? []);
      const op = s.operator ?? "KB";
      // a zbiorkom name ends in the pole's post number ("Katowice Dworzec 02"); BB names never carry one
      const pole = op === "GZM" && !s.rail ? s.name.slice(gzmStopKey(s.name).length).trim() : "";
      const key = `${s.rail ? "rail" : isStation ? "stn" : "stop"}-${op}-${s.agency ?? ""}-${dirs.length ? dirs.join(",") : "-"}-${pole}`;
      let ic = iconCache.get(key);
      if (!ic) {
        ic = makeStopIcon(dirs, isStation, op, pole, s.rail, s.agency);
        iconCache.set(key, ic);
      }
      return ic;
    };

    const render = (): void => {
      const desired = new Set<string>();
      if (on && list.length && map.getZoom() >= STOP_MIN_ZOOM) {
        const b = map.getBounds().pad(BOUNDS_PAD);
        for (const s of list) {
          if (!b.contains([s.lat, s.lon])) continue;
          desired.add(s.id);
          if (shown.has(s.id)) continue;
          const m = L.marker([s.lat, s.lon], {
            icon: iconFor(s),
            keyboard: false,
            zIndexOffset: -50, // below the live vehicle pills
          });
          // built on first hover only: a pan adds hundreds of markers, few are ever hovered
          m.bindTooltip(() => tooltipLabel(s), { direction: "top", offset: [0, -14], opacity: 1, className: "kb-tooltip" });
          m.on("click", () => onSelect(s));
          m.addTo(group);
          shown.set(s.id, m);
        }
      }
      // drop markers that scrolled out of view (or that a zoom-out hid entirely)
      for (const [id, m] of shown) {
        if (!desired.has(id)) {
          group.removeLayer(m);
          shown.delete(id);
        }
      }
    };

    render();
    map.on("moveend", render);
    map.on("zoomend", render);
    return () => {
      map.off("moveend", render);
      map.off("zoomend", render);
      group.remove();
    };
  });
</script>
