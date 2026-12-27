export const clock = { now: () => Date.now() };
export type Slot = 'morning' | 'afternoon' | 'evening';
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
const IST = 5.5 * 3600_000;

/** A Date whose UTC fields read as Indian wall-clock time. */
export const ist = (ms = clock.now()) => new Date(ms + IST);
export const istHour = (ms = clock.now()) => ist(ms).getUTCHours();
export const isoDay = (offset: number) => new Date(ist().getTime() + offset * 86400_000).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
export const isSunday = (date: string) => weekday(date) === 0;
export const offsetOf = (date: string) =>
  Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(isoDay(0) + 'T00:00:00Z')) / 86400_000);

export const MAX_OFFSET = 3;
/** IST hour at which a slot is over and can no longer be booked for the same day. */
const CUTOFF: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 21 };

export type SlotProblem = 'sunday' | 'too_far' | 'past' | null;
export function checkSlot(date: string, slot?: Slot): SlotProblem {
  const off = offsetOf(date);
  if (off < 0) return 'past';
  if (off > MAX_OFFSET) return 'too_far';
  if (isSunday(date)) return 'sunday';
  if (off === 0 && istHour() >= (slot ? CUTOFF[slot] : CUTOFF.evening)) return 'past';
  return null;
}
/** Next bookable date at or after `from`, or null if the 3-day window has none. */
export function nextValid(from: string, slot?: Slot): string | null {
  for (let o = Math.max(0, offsetOf(from)); o <= MAX_OFFSET; o++) if (!checkSlot(isoDay(o), slot)) return isoDay(o);
  return null;
}
export const quietNow = (start: number, end: number) => {
  const h = istHour();
  return start > end ? h >= start || h < end : h >= start && h < end;
};
