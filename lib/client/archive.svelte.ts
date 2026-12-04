/**
 * The /archiwum polls (lib/client/swr.svelte.ts). Arguments are getters. A past day never changes, so it is not
 * polled; today's figures refresh every minute while the tab is visible.
 */
import { swr } from "@/lib/client/swr.svelte";

import { archiveFetcher, type ArchiveCity, archiveUrl } from "./archive";
import type { ArchiveDayResponse, ArchiveDaysResponse, ArchiveRunsResponse, ArchiveVehiclesResponse } from "../shared/archive";
import { HttpError } from "./api";

const refresh = (d: { complete: boolean } | undefined) => (d && d.complete ? 0 : 60_000);
const notFoundFinal = (err: unknown) => !(err instanceof HttpError && err.status === 404);

export function useArchiveDays(city: () => ArchiveCity) {
  return swr<ArchiveDaysResponse>(() => archiveUrl("days", city()), archiveFetcher, {
    refreshInterval: 10 * 60_000,
    dedupingInterval: 60_000,
  });
}

export function useArchiveDay(city: () => ArchiveCity, date: () => string | null) {
  return swr<ArchiveDayResponse>(() => (date() ? archiveUrl("day", city(), date()!) : null), archiveFetcher, {
    refreshInterval: refresh,
    dedupingInterval: 20_000,
    shouldRetryOnError: notFoundFinal,
  });
}

export function useArchiveVehicles(city: () => ArchiveCity, date: () => string | null, enabled: () => boolean) {
  return swr<ArchiveVehiclesResponse>(
    () => (enabled() && date() ? archiveUrl("vehicles", city(), date()!) : null),
    archiveFetcher,
    { refreshInterval: refresh, dedupingInterval: 20_000, shouldRetryOnError: notFoundFinal },
  );
}

/** One vehicle's courses (`side`), one operator's vehicles with theirs (`op`), or (kb) one line's courses (`line`). */
export function useArchiveRuns(city: () => ArchiveCity, date: () => string | null, filter: () => { side?: string; op?: string; line?: string } | null) {
  return swr<ArchiveRunsResponse>(
    () => {
      const f = filter();
      const d = date();
      return f && d ? archiveUrl("runs", city(), d, f) : null;
    },
    archiveFetcher,
    { refreshInterval: refresh, dedupingInterval: 20_000, shouldRetryOnError: notFoundFinal },
  );
}
