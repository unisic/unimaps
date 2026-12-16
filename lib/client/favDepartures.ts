/** The Ulubione page's departure boards: the next departures of a favourite stop, fetched a few at a time. */
import type { DepartureRow, Vehicle } from "@/lib/client/types";
import { rowVehicle, type VehicleIndex } from "@/lib/client/vehicleIndex";
import { resolveTiming, sortBoard, uniqueKeys, type Timing } from "@/lib/shared/departures";

export interface MiniDeparture {
  key: string;
  row: DepartureRow;
  veh: Vehicle | null;
  timing: Timing;
}

/** The first `n` departures of a board in the stop sheet's order, on the same canonical ETA (resolveTiming). */
export function nextDepartures(rows: readonly DepartureRow[], vix: VehicleIndex, nowTs: number, n = 2): MiniDeparture[] {
  const items = rows.map((row) => {
    const veh = rowVehicle(row, vix);
    return { row, veh, timing: resolveTiming(row, veh) };
  });
  const top = sortBoard(items, nowTs).slice(0, n);
  const keys = uniqueKeys(top.map((it) => it.row));
  return top.map((it, i) => ({ ...it, key: keys[i] }));
}

/** Runs `fn` over `items` in order, at most `limit` at a time, taking no new item once `signal` aborts.
 *  `fn` handles its own errors: one that throws stops its worker. */
export async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !signal.aborted) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
