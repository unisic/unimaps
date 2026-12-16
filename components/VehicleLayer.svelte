<script lang="ts">
  import type L from "leaflet";

  import { vehiclesClock } from "@/lib/client/api";
  import { CITY, cityOfId, type City } from "@/lib/client/city";
  import { onLine } from "@/lib/client/lineRoute";
  import type { LineInfo, Vehicle } from "@/lib/client/types";
  import { acquireVehicleAnimator, releaseVehicleAnimator, type VehicleAnimator } from "@/lib/client/vehicleAnimator";
  import { acquireVehicleCanvas, releaseVehicleCanvas, type VehicleCanvasRenderer } from "@/lib/client/vehicleCanvas";

  /**
   * Live vehicle markers: an imperative escape hatch backed by one shared high-DPI
   * Canvas renderer per map (`lib/client/vehicleCanvas.ts`), driven directly by the
   * shared `VehicleAnimator`. Both zoomed-out dots (color-batched) and zoomed-in
   * pills (LRU offscreen sprite cache + rotating Path2D heading arrow) render on the
   * single canvas with 0 DOM marker nodes and 0 per-marker GPU layers.
   */
  let {
    map,
    vehicles,
    ingest = undefined,
    onVehicleClick,
    onVehiclesPick = undefined,
    hidden = false,
    line = null,
    lineCity = "bb",
    only = null,
    operatorFilter = "all",
  }: {
    map: L.Map;
    vehicles: Vehicle[];
    /** what this layer feeds the map's one animator, when not `vehicles`: the whole fleet (the page's and the rail
     *  overlay's trains, the animator keeps one fleet), or null when another layer feeds it. Each layer reconciles
     *  only its own `vehicles`, so a 10 s train poll never re-filters a GZM fleet of a thousand vehicles. */
    ingest?: Vehicle[] | null;
    onVehicleClick: (v: Vehicle) => void;
    /** a tap that hits more than one marker: every vehicle under it, top-most first (at most 12) */
    onVehiclesPick?: (vs: Vehicle[]) => void;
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
  } = $props();

  const bucketKey = Symbol("vehicle-layer");
  let animator: VehicleAnimator | null = null;
  let canvasRenderer: VehicleCanvasRenderer | null = null;

  // lifecycle: acquire the map's shared animator + shared fleet canvas
  $effect(() => {
    const anim = acquireVehicleAnimator(map);
    const renderer = acquireVehicleCanvas(map);
    animator = anim;
    canvasRenderer = renderer;
    return () => {
      renderer.removeBucket(bucketKey);
      canvasRenderer = null;
      animator = null;
      releaseVehicleCanvas(map);
      releaseVehicleAnimator(map);
    };
  });

  // every poll feeds the motion engine: all vehicles, regardless of filters or
  // `hidden`, so tracks stay warm (a tapped bus continues from where it was)
  $effect(() => {
    const feed = ingest === undefined ? vehicles : ingest;
    if (feed) animator?.ingest(feed, vehiclesClock.get(feed) ?? null);
  });

  // push the filtered vehicle slice into this layer's bucket on the shared canvas
  $effect(() => {
    const renderer = canvasRenderer;
    if (!renderer) return;
    if (hidden) {
      renderer.removeBucket(bucketKey);
      return;
    }

    let shown = vehicles;
    const ids = only;
    const ln = line;
    const lnCity = lineCity;
    if (ids) shown = shown.filter((v) => ids.has(v.id));
    else if (ln) shown = shown.filter((v) => onLine(v, ln) && cityOfId(v.id) === lnCity);
    else if (operatorFilter === "kb") shown = shown.filter((v) => v.operator !== "MZK");
    else if (operatorFilter === "mzk") shown = shown.filter((v) => v.operator === "MZK" || !!CITY[cityOfId(v.id)].rail);

    renderer.setBucket(bucketKey, shown, onVehicleClick, Boolean(ln || ids), onVehiclesPick);
  });
</script>
