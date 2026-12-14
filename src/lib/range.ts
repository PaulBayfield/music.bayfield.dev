// The date range a page shows, read from the query string.

import {
  addDays,
  rangeDays as sharedRangeDays,
  rangeParams as sharedRangeParams,
  shiftRange as sharedShiftRange,
  type Query,
  type RangeUser,
  zonedMidnight,
} from "@paulbayfield/ui";

export { previousRange } from "@paulbayfield/ui";

/** The range a page shows when the address names none. */
export const DEFAULT_RANGE = "last_30_days";

export const rangeParams = (q: Query) => sharedRangeParams(q, DEFAULT_RANGE);
export const rangeDays = (q: Query, me: RangeUser) => sharedRangeDays(q, me, DEFAULT_RANGE);
export const shiftRange = (q: Query, me: RangeUser, dir: 1 | -1) => sharedShiftRange(q, me, dir, DEFAULT_RANGE);

/** The current range as instants (start included, end excluded), for the YourSpotify routes. */
export function rangeInstants(
  q: Record<string, string>,
  me: { timezone: string; weekStart: number; firstListenedAt: string | null },
): { start: string; end: string; from: string; to: string } {
  const d = rangeDays(q, me);
  const from = d.from ?? (me.firstListenedAt ? new Date(me.firstListenedAt).toISOString().slice(0, 10) : "2008-01-01");
  return { start: zonedMidnight(from, me.timezone).toISOString(), end: zonedMidnight(addDays(d.to, 1), me.timezone).toISOString(), from, to: d.to };
}
