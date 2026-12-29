---
paths:
  - "lib/client/vehicleAnimator.ts"
  - "lib/client/vehicleMotion.ts"
  - "lib/client/motionSchedule.ts"
  - "lib/client/smoothMotion.ts"
  - "components/VehicleLayer.svelte"
  - "components/TripLayer.svelte"
  - "test/vehicle-motion*.test.ts"
---

# Vehicle motion

- **Vehicle motion ("Płynny ruch pojazdów").** `lib/client/vehicleAnimator.ts` (one per map, ref-counted) is the ONLY writer of live-vehicle marker positions and arrow angles. It drives the pure dead-reckoning engine `lib/client/vehicleMotion.ts` (along the road shape at the server's cruise speed, capped before the next stop, held while dwelling, smooth catch-up and never visibly driving backwards; tuned with `test/vehicle-motion-sim.test.ts`) from a rAF loop outside Svelte: fleet at a zoom-scaled rate, the tracked bus every frame, paused only while a zoom animation runs (a frame gate, never a sticky flag) and while the tab is hidden. Fleet shapes come from `/api/shapes` (`lib/client/shapes.ts`) at zoom ≥ 13 in view. The per-browser switch is `lib/client/smoothMotion.ts` (`kb:smoothMotion`, on unless the user switched it off); off = passthrough (raw fixes: the fleet canvas glides to each in 900 ms, `GLIDE_MS`, the tracked DOM marker by its 0.9 s CSS transition). `VehicleLayer` ingests every poll even while hidden so tracks stay warm. Traffic (an experiment, never run against live TomTom data: whether it brings the marker closer to real buses in jams is untested): while TripLayer tracks a bus or trolleybus (not a tram, metro or `scheduled` one, smooth motion on) it asks `/api/traffic?lat=&lon=` at the displayed position (`getTrafficSpeed`, `lib/client/api.ts`), again after 500 m or 2 min, and hands the answer to `store.setTraffic`: from the next fix on `plan()` caps `vPred` at that road speed for `trafficMaxAgeMs` (180 s), lowering the pace in a jam and never raising it. The route answers `{speed}` in m/s or null; 404 = traffic not configured, after which the page never asks again; 429 = daily budget spent. Only the tracked bus asks, never the fleet.
