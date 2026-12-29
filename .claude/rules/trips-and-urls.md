---
paths:
  - "components/MapApp.svelte"
  - "components/TripView.svelte"
  - "components/TripLayer.svelte"
  - "lib/client/tripCourse.ts"
  - "lib/client/format.ts"
  - "lib/client/urlState.ts"
  - "test/trip-*.test.ts"
---

# Open trips and deep links

- Trip opening uses generation-counter cancellation (`tripSeq` in MapApp): every async step re-checks `gen !== tripSeq` before assigning state. New async paths there must do the same or stale trips overwrite newer ones. A live trip re-fetches `/api/trip_execution` every 30 s (`TRIP_REFRESH_MS`, none in a hidden tab, caught up on return, never two in flight), and `courseStep` (`lib/client/tripCourse.ts`, pure, `test/trip-course.test.ts`) guards each answer: a trip opened without times adopts the first answer with times (line, direction, note); an answer of another course (line, direction or first stop and time differ; a missing field is no evidence) is applied for a BB trip, but for a zbiorkom one, whose exec id is the vehicle and answers the bus's next course past the terminus, it is dropped, and a second in a row ends the refresh, leaving the last timeline. Without a GPS fix the active stop comes from the clock (`clockActiveStop`, `lib/client/format.ts`, `test/trip-timing.test.ts`): a timetabled course opened from a stop's row (a board or timetable row, `onShowStatic`) carries that row's planned departure as `stopPlanTs` (epoch s, `TripView` state), and `stopVisitAt` finds that stop's visit planned at the same minute (none, or more than one: no anchor); the anchor puts "now" at that visit's time plus `wallElapsed` (Warsaw wall-clock seconds since the planned departure, a DST change included). Without an anchor (a deep link, a course opened elsewhere) the old guess stays: a course across midnight reads "now" on its side, else "now" moved a day only when that brings it within 6 h of the course.
- Deep links: view state lives in the URL (`?stop=`, `?exec=`, `?trip=`, `?map=`; codec in `lib/client/urlState.ts`) via the **plain History API**, written from one effect (a reactive URL store would wake the whole map tree on every `moveend` replaceState). MapApp's single sync effect is the only URL writer; `popstate` is close-only (Android back closes sheets, state stays authoritative). `exec=` and `trip=` are separate params because the two trip-ID spaces can't be told apart heuristically.
