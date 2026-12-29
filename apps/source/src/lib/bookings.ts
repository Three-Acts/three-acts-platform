import {
  addDays, busyTime, formatBooking, formatClock, formatDay, formatStart, localDate, localNow, parseBooking, toMinutes,
  type Availability, type Booking, type BookingContext, type BookingType
} from "@three-acts/sdk/forms";
import type { CmsCollectionSummary, CmsRecord } from "../cms/types";

type BookingSettings = NonNullable<CmsCollectionSummary["bookings"]>;
export type BookingForm = BookingSettings["forms"][number] & { timeZone: string };
/** A submission that takes up time. */
export type Booked = { record: CmsRecord; booking: Booking };

const read = new WeakMap<CmsRecord, Booking | null>();

/** The booking a submission holds. Read once for each record, because the table, its order and the calendar all ask. */
export function bookingOf(record: CmsRecord): Booking | null {
  let booking = read.get(record);
  if (booking === undefined) {
    booking = parseBooking(record.values.booking);
    read.set(record, booking);
  }
  return booking;
}

export const isCancelled = (record: CmsRecord) => bookingOf(record)?.status === "cancelled";

/** A form that takes bookings, or one that no longer does but still has some. */
export function bookingForm(collection: Pick<CmsCollectionSummary, "bookings"> | undefined, id: string | undefined, records: readonly CmsRecord[]): BookingForm | undefined {
  const form = collection?.bookings?.forms.find((entry) => entry.id === id);
  if (!form || (form.availability.enabled === false && !records.some((record) => record.values.form === id && bookingOf(record)))) return undefined;
  return { ...form, timeZone: collection!.bookings!.timeZone };
}

/** Bookings that stand, for one form. */
export function bookedFor(records: readonly CmsRecord[], form: string): Booked[] {
  return records.flatMap((record) => {
    const booking = record.values.form === form ? bookingOf(record) : null;
    return booking && booking.status !== "cancelled" ? [{ record, booking }] : [];
  });
}

/** What the booking rules need to know: the time there and what is taken. `without` is the booking being moved. */
export function bookingContext({ id, timeZone }: BookingForm, records: readonly CmsRecord[], without?: string): BookingContext {
  return { now: localNow(timeZone), busy: bookedFor(records, id).filter(({ record }) => record.id !== without).map(({ booking }) => busyTime(booking)) };
}

/** Staff aren't held to when bookings open and close. */
export const forStaff = <T extends Availability>(availability: T): T => ({ ...availability, opens: 730, closes: 0 });

/** What's next first, then the past from the latest. */
export function compareBookings(left: CmsRecord, right: CmsRecord, now: string): number {
  const [a, b] = [bookingOf(left), bookingOf(right)];
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const [aOver, bOver] = [a.end <= now, b.end <= now];
  if (aOver !== bOver) return aOver ? 1 : -1;
  const order = a.start.localeCompare(b.start) || a.resource.localeCompare(b.resource);
  return aOver ? -order : order;
}

export type Fill = { taken: number; slots: number };
export type BookingGroup = { key: string; label: string; fill?: Fill };

/** A session can have more or fewer slots now than when this was booked. */
function slotsOf({ resource, slots = 0 }: Booking, availability: Availability | undefined): number {
  return (availability?.type === "sessions" ? availability.times.find(({ id }) => id === resource)?.slots : undefined) ?? slots;
}

/** The session a booking is part of, or its day. Longer bookings have dates of their own. */
export function groupOf(booking: Booking, availability?: Availability): BookingGroup | undefined {
  const { resource, start, type } = booking;
  if (type === "multi-day") return undefined;
  if (type === "sessions") return { key: `${start} ${resource}`, label: formatStart(start), fill: { taken: 0, slots: slotsOf(booking, availability) } };
  return { key: localDate(start), label: formatDay(start) };
}

/** The group of each listed booking. A session counts everyone in it, also those a search leaves out. */
export function bookingGroups(listed: readonly CmsRecord[], booked: readonly Booked[], availability?: Availability): Map<string, BookingGroup> {
  const taken = new Map<string, number>();
  for (const { booking } of booked) {
    const key = groupOf(booking)?.key;
    if (key) taken.set(key, (taken.get(key) ?? 0) + booking.amount);
  }
  const groups = new Map<string, BookingGroup>();
  const byRecord = new Map<string, BookingGroup>();
  for (const record of listed) {
    const booking = bookingOf(record);
    const group = booking && groupOf(booking, availability);
    if (!group) continue;
    if (!groups.has(group.key)) groups.set(group.key, group.fill ? { ...group, fill: { ...group.fill, taken: taken.get(group.key) ?? 0 } } : group);
    byRecord.set(record.id, groups.get(group.key)!);
  }
  return byRecord;
}

export const fillText = ({ slots, taken }: Fill) => taken >= slots ? "Full" : `${taken} of ${slots}`;
export const peopleText = (people: number) => people === 1 ? "1 person" : `${people} people`;

/** The few words beside a name in a list that already gives the day. */
export function bookingNote({ item, people, service, start, type }: Booking): string {
  if (type === "multi-day") return formatDay(start);
  if (type === "sessions") return peopleText(people ?? 1);
  const what = type === "appointments" ? service?.label : people ? peopleText(people) : item?.label;
  return what ? `${what}, ${formatClock(start)}` : formatClock(start);
}

/** "18:00 to 19:30" */
export const bookingHours = ({ end, start }: Pick<Booking, "start" | "end">) => `${formatClock(start)} to ${formatClock(end)}`;

/** Monday of the week a date is in. */
export function weekOf(date: string): string {
  const day = new Date(toMinutes(localDate(date)) * 60_000).getUTCDay();
  return addDays(date, day ? 1 - day : -6);
}
export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, index) => addDays(monday, index));

/** "28 Dec – 3 Jan" */
export function weekLabel(monday: string): string {
  const short = (date: string) => formatDay(date).replace(/^\S+ /, "");
  return `${short(monday)} – ${short(addDays(monday, 6))}`;
}

/** One block of the calendar: a session, or everyone who starts within the same hour. */
export type CalendarEntry = {
  key: string;
  date: string;
  /** Minutes from midnight. */
  from: number;
  to: number;
  start: string;
  booked: Booked[];
  fill?: Fill;
  /** Sessions that overlap sit side by side. */
  lane: number;
  lanes: number;
};

const minutesOfDay = (local: string) => toMinutes(local) - toMinutes(localDate(local));

export function calendarEntries(booked: readonly Booked[], monday: string, availability?: Availability): CalendarEntry[] {
  const days = new Set(weekDays(monday));
  const entries = new Map<string, CalendarEntry>();
  for (const entry of booked) {
    const { booking } = entry;
    const date = localDate(booking.start);
    if (booking.type === "multi-day" || !days.has(date)) continue;
    const session = booking.type === "sessions";
    const from = session ? minutesOfDay(booking.start) : Math.floor(minutesOfDay(booking.start) / 60) * 60;
    const key = session ? groupOf(booking)!.key : `${date} ${from}`;
    let found = entries.get(key);
    if (!found) {
      const to = session ? Math.min(1440, from + toMinutes(booking.end) - toMinutes(booking.start)) : from + 60;
      found = { key, date, from, to, start: session ? booking.start : `${date}T${formatHour(from)}`, booked: [], lane: 0, lanes: 1, ...(session ? { fill: { taken: 0, slots: slotsOf(booking, availability) } } : {}) };
      entries.set(key, found);
    }
    found.booked.push(entry);
    if (found.fill) found.fill.taken += booking.amount;
  }
  const sorted = [...entries.values()].sort((left, right) => left.date.localeCompare(right.date) || left.from - right.from);
  for (const entry of sorted) entry.booked.sort((left, right) => left.booking.start.localeCompare(right.booking.start));
  return inLanes(sorted);
}

const formatHour = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:00`;

function inLanes(entries: CalendarEntry[]): CalendarEntry[] {
  let together: CalendarEntry[] = [];
  let until = 0;
  const settle = () => {
    const lanes = Math.max(1, ...together.map(({ lane }) => lane + 1));
    for (const entry of together) entry.lanes = lanes;
    together = [];
  };
  entries.forEach((entry, index) => {
    if (index && (entries[index - 1].date !== entry.date || entry.from >= until)) {
      settle();
      until = 0;
    }
    const used = new Set(together.filter(({ to }) => to > entry.from).map(({ lane }) => lane));
    while (used.has(entry.lane)) entry.lane++;
    together.push(entry);
    until = Math.max(until, entry.to);
  });
  settle();
  return entries;
}

/** The hours a week shows: from the first one in use, and at least enough to fill the screen. */
export function calendarHours(availability: Availability, entries: readonly CalendarEntry[]): number[] {
  const times = availability.type === "multi-day" ? [] : availability.times;
  const starts = [...times.map(({ from }) => toMinutes(`2000-01-01T${from}`) - toMinutes("2000-01-01")), ...entries.map(({ from }) => from)];
  const first = Math.min(9, ...starts.map((minutes) => Math.floor(minutes / 60)));
  return Array.from({ length: 24 - first }, (_, index) => first + index);
}

export type TimelineBar = Booked & { from: number; to: number };
export type TimelineRow = { key: string; label: string; bars: TimelineBar[] };

/**
 * A row for each of an item: "Double room 1", "Double room 2". Which one a booking
 * gets isn't stored, so they're dealt out in order of arrival, the same way every time.
 */
export function timelineRows(availability: Extract<Availability, { type: "multi-day" }>, booked: readonly Booked[], monday: string): TimelineRow[] {
  const longer = booked.filter(({ booking }) => booking.type === "multi-day");
  const known = new Set(availability.items.map(({ id }) => id));
  // Something booked that has since been taken off the form still needs a row.
  const gone = new Map(longer.filter(({ booking }) => !known.has(booking.resource)).map(({ booking }) => [booking.resource, booking.item?.label ?? "Other"]));
  const items = [...availability.items, ...[...gone].map(([id, label]) => ({ id, label, quantity: 1 }))];
  const start = toMinutes(monday);
  const week = 7 * 1440;
  return items.flatMap(({ id, label, quantity }) => {
    const rows: { until: string; bars: TimelineBar[] }[] = Array.from({ length: quantity }, () => ({ until: "", bars: [] }));
    const own = longer.filter(({ booking }) => booking.resource === id).sort((left, right) => left.booking.start.localeCompare(right.booking.start) || left.record.id.localeCompare(right.record.id));
    for (const entry of own) {
      const { booking } = entry;
      let row = rows.find(({ until }) => until <= booking.start);
      // The form can have fewer now than when this was booked.
      if (!row) rows.push(row = { until: "", bars: [] });
      row.until = booking.until ?? booking.end;
      const [from, to] = [(toMinutes(booking.start) - start) / week, (toMinutes(booking.end) - start) / week];
      if (to > 0 && from < 1) row.bars.push({ ...entry, from: Math.max(0, from), to: Math.min(1, to) });
    }
    return rows.map(({ bars }, index) => ({ key: `${id} ${index}`, label: rows.length > 1 ? `${label} ${index + 1}` : label, bars }));
  });
}

/** Bookings that a change to the closed dates would now fall on. They stay booked, so staff hear about them first. */
export function newlyClosed(before: Availability | undefined, after: Availability, booked: readonly Booked[], now: string): Booked[] {
  const same = new Set((before?.closed ?? []).map((entry) => JSON.stringify(entry)));
  const added = after.closed.filter((entry) => !same.has(JSON.stringify(entry)));
  return booked.filter(({ booking }) => booking.end > now && added.some(({ date, from, to }) => {
    const opens = from ? `${date}T${from}` : `${date}T00:00`;
    const until = to ? `${date}T${to}` : `${addDays(date, 1)}T00:00`;
    return booking.start < until && booking.end > opens;
  }));
}

export const replySubject = (booking: Booking) => `Your booking on ${formatBooking(booking)}`;
export const typeNames: Record<BookingType, string> = { appointments: "Appointments", reservations: "Reservations", sessions: "Sessions", "multi-day": "Multi-day" };
