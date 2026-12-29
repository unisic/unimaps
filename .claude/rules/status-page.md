---
paths:
  - "components/StatusApp.svelte"
  - "components/status/**"
  - "lib/client/statusDays.ts"
  - "lib/client/outage.ts"
  - "lib/shared/status.ts"
  - "test/status-days.test.ts"
---

# Status page

- **Status page (`/status`).** `components/StatusApp.svelte` reads one `GET /api/status` (types `lib/shared/status.ts`; `fetchJSON` with `timeoutMs` 60 s), again every 60 s while the tab is visible and on return when half a period has passed (`refreshDue`); a failed refresh keeps the last body and says so. Banner: `cityLevel` is the server's region level raised to degraded when any of its sources (a secondary one such as SDIP included) is down; GZM lists a source `GTFS-RT` only while the operator's own feed stands in for zbiorkom (region degraded, and `outageText`, `lib/client/outage.ts`, shows no notice while it delivers); `bannerOf` lists the regions in trouble, outages first; the visible lines carry the outage's growing duration, so the only live region is a screen-reader-only line, `bannerLive` (level and region names, `; ` between names since a name holds a comma). Each region the server lists (bb, gzm, rybnik, ks) and each of its sources gets an `UptimeStrip` (`components/status/`: one `role="slider"` over the day bars, keys move a day or a week) of 30, 60 or 90 days by viewport (`daysFor`: 640 and 1024 px steps) with the window's uptime (`windowPct`: the server's `d30` / `d90`, any other length, 60 days or a shorter `days`, summed from the bars shown by `uptimeOf`); bar dates count back from today's Warsaw day of `checked_at` (`barDay`), `days_from` is not read. `IncidentList` (`incidentView`) shows open incidents first, then the ended ones that began in the last 14 Warsaw days, "Pokaż starsze" up to 90; an open incident has lasted `checked_at - start` (`lastedSec`). These rules (`dayLevel`: a day with 300 s down is down, any down or 300 s degraded is degraded; Warsaw days; Polish formatting) are pure, in `lib/client/statusDays.ts` (`test/status-days.test.ts`). MapApp's outage banner asks `/api/status?history=0` (the legacy body without history) every 5 min while visible (`outageText`, `lib/client/outage.ts`).
