<script lang="ts">
  import type L from "leaflet";

  import { StopsCanvasRenderer } from "@/lib/client/stopsCanvas";
  import type { Stop } from "@/lib/client/types";

  /**
   * Every stop marker on the map (the page's stops and the rail overlay's) with GTFS-derived direction arrows.
   * Rendered on one high-DPI Canvas layer backed by a spatial hash grid and an LRU offscreen sprite cache
   * (`lib/client/stopsCanvas.ts`), eliminating ~460 DOM markers (~4,600 DOM nodes) in dense urban views.
   */
  let {
    map,
    stops,
    visible,
    only = null,
    onSelect,
  }: {
    map: L.Map;
    stops: Stop[];
    visible: boolean;
    /** an open stop: the only one drawn, at any zoom */
    only?: Stop | null;
    onSelect: (stop: Stop) => void;
  } = $props();

  let renderer: StopsCanvasRenderer | null = null;

  $effect(() => {
    const r = new StopsCanvasRenderer(map);
    renderer = r;
    return () => {
      renderer = null;
      r.dispose();
    };
  });

  $effect(() => {
    renderer?.setStops(stops);
  });

  $effect(() => {
    renderer?.setVisible(visible);
  });

  $effect(() => {
    renderer?.setOnSelect(onSelect);
  });

  $effect(() => {
    renderer?.setOnly(only);
  });
</script>
