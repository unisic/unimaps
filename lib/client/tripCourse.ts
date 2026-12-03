import type { Trip, TripTime } from "@/lib/client/types";

/** The open trip as the 30 s refresh compares it: its header and its first scheduled stop. */
export interface OpenCourse {
  line: string;
  direction: string;
  first: TripTime | undefined;
}

/** What the 30 s refresh does with one answer for the open trip.
 *  `vehicleExec`: the exec id is the vehicle (zbiorkom), so past the terminus the answer is the bus's next course.
 *  `misses`: consecutive answers of another course so far. */
export function courseStep(
  open: OpenCourse,
  ans: Trip,
  misses: number,
  vehicleExec: boolean,
): { apply: boolean; adopt: boolean; misses: number; end: boolean } {
  const times = ans.times ?? [];
  // opened without times (before departure, no matched trip yet): the first answer with times names the course
  if (!open.first) return { apply: true, adopt: times.length > 0, misses: 0, end: false };
  const first = times[0];
  // a field the answer lacks is no evidence of another course
  const other =
    (!!ans.line?.name && ans.line.name !== open.line) ||
    (!!ans.direction && ans.direction !== open.direction) ||
    (first != null &&
      (first.place_id !== open.first.place_id ||
        first.designator !== open.first.designator ||
        first.departure_time !== open.first.departure_time));
  if (!other || !vehicleExec) return { apply: true, adopt: false, misses: 0, end: false };
  // the server's trip match can flap for one poll: only a second answer in a row ends the course
  return { apply: false, adopt: false, misses: misses + 1, end: misses + 1 >= 2 };
}
