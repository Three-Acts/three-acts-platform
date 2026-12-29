/**
 * Bookings on a form. A form with `availability` also asks for a time, and the
 * same rules decide what a visitor sees, what the API accepts and what Source
 * shows. Every time is the business's own wall-clock time, "2026-12-30T18:00",
 * so a booking stays at six o'clock whatever the visitor's time zone is.
 */
export type BookingType = "appointments" | "reservations" | "sessions" | "multi-day";
export const bookingTypes: readonly BookingType[] = ["appointments", "reservations", "sessions", "multi-day"];

/** Open on some weekdays (1 is Monday, 7 is Sunday), or on one date. An end at or before the start is on the next day. */
export type OpenTime = { id: string; days: number[]; date?: string; from: string; to: string };
export type Session = OpenTime & { slots: number };
/** The whole day without `from` and `to`. */
export type ClosedDate = { date: string; from?: string; to?: string };
/** Lengths are in minutes. */
export type BookingService = { id: string; label: string; length: number; break?: number };
/** `quantity` of the same thing: four tables for two. Without `people`, any group fits. */
export type BookingItem = { id: string; label: string; quantity: number; people?: { min: number; max: number } };

type Rules = {
  closed: ClosedDate[];
  /** How many days ahead people can book. */
  opens: number;
  /** How many minutes before the start bookings stop. */
  closes: number;
  /** Kept in Source but not offered. */
  enabled?: false;
};
export type Appointments = Rules & { type: "appointments"; services: BookingService[]; atOnce: number; times: OpenTime[] };
export type Reservations = Rules & { type: "reservations"; items: BookingItem[]; chooseItem?: true; length: number; maxLength: number; times: OpenTime[] };
export type Sessions = Rules & { type: "sessions"; times: Session[] };
/** `minimum` counts nights with fixed times, and days when visitors choose the times. */
export type FixedStay = Rules & { type: "multi-day"; items: BookingItem[]; minimum: number; start: string; end: string; times?: undefined };
export type ChosenStay = Rules & { type: "multi-day"; items: BookingItem[]; minimum: number; times: OpenTime[]; break?: number };
export type MultiDay = FixedStay | ChosenStay;
export type Availability = Appointments | Reservations | Sessions | MultiDay;

/** What a visitor sends. `end` is for reservations and multi-day bookings. */
export type BookingRequest = { start: string; end?: string; people?: number; item?: string; service?: string };

/** What a form holds for one booking. It keeps the names it was made with when the form changes. */
export type Booking = {
  type: BookingType;
  start: string;
  end: string;
  /** Free again from here, when there is a break after it. */
  until?: string;
  people?: number;
  /** What it takes up: an item, a session or, for appointments, nothing in particular. */
  resource: string;
  /** How much of that it takes: the people in a session, otherwise 1. */
  amount: number;
  item?: { id: string; label: string };
  service?: { id: string; label: string };
  /** How many slots the session had. */
  slots?: number;
  status?: "cancelled";
};

/** Time that is taken, without saying by whom. */
export type BusyTime = { resource: string; start: string; until: string; amount: number };
export type BookingContext = { now: string; busy: readonly BusyTime[] };
/** Response of `GET /api/forms/availability`. */
export type BookingAvailability = BookingContext & { timeZone: string; availability: Availability };

export type BookableTime = { start: string; end: string; left: number; free: boolean };
export type BookableItem = { id: string; label: string; left: number; free: boolean };

const minute = 60_000;
const day = 1440;

/** Whole minutes on a clock without time zones. */
export const toMinutes = (local: string): number => Date.parse((local.length === 10 ? local + "T00:00" : local) + "Z") / minute;
export const toLocal = (minutes: number): string => new Date(minutes * minute).toISOString().slice(0, 16);
export const localDate = (local: string): string => local.slice(0, 10);
export const addDays = (date: string, days: number): string => localDate(toLocal(toMinutes(localDate(date)) + days * day));
/** 1 is Monday. */
export const weekday = (date: string): number => new Date(toMinutes(localDate(date)) * minute).getUTCDay() || 7;

export function isLocalDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(toMinutes(value)) && localDate(toLocal(toMinutes(value))) === value;
}
export const isClockTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const isLocalTime = (value: unknown): value is string =>
  typeof value === "string" && value.length === 16 && value[10] === "T" && isLocalDate(value.slice(0, 10)) && isClockTime(value.slice(11));

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The clock on the wall in a time zone. */
export function localNow(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
  }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

const show = (local: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(toMinutes(local) * minute).replace(/\u202f/g, " ");
/** "6:00 PM" */
export const formatClock = (local: string): string => show(local.length === 5 ? `2000-01-01T${local}` : local, { hour: "numeric", minute: "2-digit" });
/** "Wed, Dec 30", or "Wed, Dec 30, 2026" */
export const formatDay = (local: string, year = false): string => show(local, { weekday: "short", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
/** "Wed, Dec 30, 6:00 PM" */
export const formatStart = (local: string): string => `${formatDay(local)}, ${formatClock(local)}`;
/** "45 minutes", "2 hours", "1.5 hours" */
export function formatLength(minutes: number): string {
  if (minutes < 60 || minutes % 30) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}
/** "Wed, Dec 30, 6:00 PM", or both ends of a booking over several days. */
export const formatBooking = ({ type, start, end }: Pick<Booking, "type" | "start" | "end">): string =>
  type === "multi-day" ? `${formatDay(start)} to ${formatDay(end)}` : formatStart(start);

/** The most of a resource that is taken at any moment between two times. */
export function mostTaken(busy: readonly BusyTime[], resource: string, start: string, until: string): number {
  const during = busy.filter((entry) => entry.resource === resource && entry.start < until && entry.until > start);
  return Math.max(0, ...[start, ...during.map((entry) => entry.start).filter((from) => from > start)].map((moment) =>
    during.reduce((sum, entry) => entry.start <= moment && entry.until > moment ? sum + entry.amount : sum, 0)));
}

type Span<T extends OpenTime> = { time: T; start: number; end: number };

/** When it's open, from the times that start on this date. */
function openSpans<T extends OpenTime>(times: readonly T[], date: string): Span<T>[] {
  return times.filter((time) => time.date ? time.date === date : time.days.includes(weekday(date))).map((time) => {
    const start = toMinutes(`${date}T${time.from}`);
    const end = toMinutes(`${date}T${time.to}`);
    return { time, start, end: end > start ? end : end + day };
  });
}

/** An evening that runs past midnight started the day before. */
const spansAround = <T extends OpenTime>(times: readonly T[], date: string) => [...openSpans(times, addDays(date, -1)), ...openSpans(times, date)];

function isClosed(closed: readonly ClosedDate[], start: number, end: number): boolean {
  return closed.some(({ date, from, to }) => {
    const opens = toMinutes(from ? `${date}T${from}` : date);
    const until = to ? toMinutes(`${date}T${to}`) : toMinutes(date) + day;
    return start < (until > opens ? until : until + day) && end > opens;
  });
}

/** Between "Bookings open" and "Bookings close". */
function inWindow({ opens, closes }: Availability, start: string, now: string): boolean {
  return toMinutes(start) >= toMinutes(now) + closes && localDate(start) <= addDays(now, opens);
}

const fits = ({ people }: BookingItem, group: number | undefined) => !people || (group !== undefined && group >= people.min && group <= people.max);

/** The items a group could get, smallest first. */
function itemsFor({ items }: Reservations | MultiDay, group: number | undefined, chosen?: string): BookingItem[] {
  const size = ({ people }: BookingItem) => people?.max ?? Infinity;
  return items.filter((item) => fits(item, group) && (chosen === undefined || item.id === chosen))
    .sort((left, right) => size(left) === size(right) ? 0 : size(left) - size(right));
}

/** Whether the form asks how many people are coming. */
export function asksPeople(availability: Availability): boolean {
  if (availability.type === "appointments") return false;
  return availability.type === "sessions" || availability.items.some(({ people }) => people);
}

/** The largest group anyone can book for. */
export function mostPeople(availability: Availability): number {
  if (availability.type === "appointments") return 1;
  if (availability.type === "sessions") return Math.max(1, ...availability.times.map(({ slots }) => slots));
  return Math.max(1, ...availability.items.map(({ people }) => people?.max ?? 1));
}

/** How often a reservation can start. */
const RESERVATION_STEP = 30;

/** Lengths a visitor can choose, up to the longest. */
export function bookingLengths({ length, maxLength }: Reservations): number[] {
  const lengths = [length];
  for (let next = length + RESERVATION_STEP; next <= maxLength; next += RESERVATION_STEP) lengths.push(next);
  return lengths;
}

type TimesFor = { date: string; service?: string; people?: number; item?: string; length?: number };

/** The times that start on one date, taken ones included so a page can show them as full. */
export function bookableTimes(availability: Appointments | Reservations | Sessions, wanted: TimesFor, { busy, now }: BookingContext): BookableTime[] {
  const { date } = wanted;
  const group = wanted.people ?? 1;
  const found: BookableTime[] = [];
  const add = (from: number, to: number, left: (start: string, end: string) => number, needed = 1) => {
    const start = toLocal(from);
    const end = toLocal(to);
    if (isClosed(availability.closed, from, to) || !inWindow(availability, start, now) || found.some((time) => time.start === start && availability.type !== "sessions")) return;
    const free = Math.max(0, left(start, end));
    found.push({ start, end, left: free, free: free >= needed });
  };
  if (availability.type === "sessions") {
    for (const { end, start, time } of openSpans(availability.times, date)) {
      add(start, end, (from, to) => time.slots - mostTaken(busy, time.id, from, to), group);
    }
  } else if (availability.type === "appointments") {
    const service = availability.services.find(({ id }) => id === wanted.service);
    if (!service) return [];
    const pause = service.break ?? 0;
    for (const { end, start } of openSpans(availability.times, date)) {
      for (let at = start; at + service.length <= end; at += service.length + pause) {
        add(at, at + service.length, (from) => availability.atOnce - mostTaken(busy, "", from, toLocal(at + service.length + pause)));
      }
    }
  } else {
    const length = wanted.length ?? availability.length;
    const items = itemsFor(availability, wanted.people, wanted.item);
    if (!items.length) return [];
    for (const { end, start } of openSpans(availability.times, date)) {
      for (let at = start; at + length <= end; at += RESERVATION_STEP) {
        add(at, at + length, (from, to) => items.reduce((sum, item) => sum + Math.max(0, item.quantity - mostTaken(busy, item.id, from, to)), 0));
      }
    }
  }
  return found.sort((left, right) => left.start < right.start ? -1 : left.start > right.start ? 1 : 0);
}

/** The next sessions, up to the last date people can book. */
export function upcomingSessions(availability: Sessions, context: BookingContext, { limit = 50, people = 1 }: { limit?: number; people?: number } = {}): BookableTime[] {
  const found: BookableTime[] = [];
  for (let offset = 0; offset <= availability.opens && found.length < limit; offset++) {
    found.push(...bookableTimes(availability, { date: addDays(context.now, offset), people }, context));
  }
  return found.slice(0, limit);
}

type Stay = { start: string; end: string };

/** Whole days between the two dates. */
const nights = ({ start, end }: Stay) => (toMinutes(localDate(end)) - toMinutes(localDate(start))) / day;

/** With fixed times only the dates are the visitor's. */
function stayTimes(availability: MultiDay, { start, end }: Stay): Stay {
  return availability.times ? { start, end } : { start: `${localDate(start)}T${availability.start}`, end: `${localDate(end)}T${availability.end}` };
}

function stayProblem(availability: MultiDay, stay: Stay): string | undefined {
  const { closed, minimum, times } = availability;
  if (stay.end <= stay.start) return "Choose an end after the start.";
  if (times) {
    if (toMinutes(stay.end) - toMinutes(stay.start) < minimum * day) return `Book at least ${minimum === 1 ? "1 day" : `${minimum} days`}.`;
    const open = (at: string) => {
      const moment = toMinutes(at);
      return spansAround(times, localDate(at)).some(({ start, end }) => start <= moment && end >= moment) && !isClosed(closed, moment, moment + 1);
    };
    return open(stay.start) && open(stay.end) ? undefined : "Choose times when we're open.";
  }
  if (nights(stay) < minimum) return `Book at least ${minimum === 1 ? "1 night" : `${minimum} nights`}.`;
  for (let night = localDate(stay.start); night < localDate(stay.end); night = addDays(night, 1)) {
    if (closed.some(({ date }) => date === night)) return `We're closed on ${formatDay(night)}.`;
  }
}

/** What is free throughout a booking over several days. Empty when the dates themselves can't be booked. */
export function bookableItems(availability: MultiDay, wanted: Stay & { people?: number }, { busy, now }: BookingContext): BookableItem[] {
  const stay = stayTimes(availability, wanted);
  if (stayProblem(availability, stay) || !inWindow(availability, stay.start, now)) return [];
  const until = toLocal(toMinutes(stay.end) + (availability.times ? availability.break ?? 0 : 0));
  return itemsFor(availability, wanted.people).map((item) => {
    const left = Math.max(0, item.quantity - mostTaken(busy, item.id, stay.start, until));
    return { id: item.id, label: item.label, left, free: left > 0 };
  });
}

/** One way to keep the booking. The first with room left is used. */
export type BookingCandidate = { resource: string; limit: number; item?: { id: string; label: string } };
export type BookingPlacement = { booking: Omit<Booking, "resource" | "item">; candidates: BookingCandidate[] };
export type BookingField = "start" | "end" | "people" | "item" | "service";
export type PlacementResult = { ok: true; value: BookingPlacement } | { ok: false; field: BookingField; message: string };

const requestKeys = new Set(["start", "end", "people", "item", "service"]);

/**
 * Checks a request against the form's rules, but not against other bookings:
 * the database does that while it holds the form's lock. `staff` can book
 * outside "Bookings open" and "Bookings close", for someone on the phone.
 */
export function placeBooking(availability: Availability, input: unknown, now: string, staff = false): PlacementResult {
  const refuse = (field: BookingField, message: string): PlacementResult => ({ ok: false, field, message });
  if (typeof input !== "object" || input === null || Array.isArray(input) || Object.keys(input).some((key) => !requestKeys.has(key))) return refuse("start", "Choose a time.");
  const { start, end, people, item, service } = input as Record<string, unknown>;
  const asked = asksPeople(availability);
  if (people !== undefined && (typeof people !== "number" || !Number.isInteger(people) || people < 1)) return refuse("people", "Enter how many people are coming.");
  if (asked && people === undefined) return refuse("people", "Enter how many people are coming.");
  const group = asked ? people as number : undefined;
  const size = group === undefined ? {} : { people: group };
  const { type } = availability;
  const outside = (at: string) => !staff && !inWindow(availability, at, now);
  const late = "This time can't be booked any more. Choose another one.";
  const away = "Choose one of the available times.";

  if (availability.type === "multi-day") {
    const usable = (value: unknown): value is string => isLocalTime(value) || (!availability.times && isLocalDate(value));
    if (!usable(start)) return refuse("start", "Choose when it starts.");
    if (!usable(end)) return refuse("end", "Choose when it ends.");
    const stay = stayTimes(availability, { start, end });
    const problem = stayProblem(availability, stay);
    if (problem) return refuse("end", problem);
    if (outside(stay.start)) return refuse("start", late);
    if (typeof item !== "string" || !availability.items.some(({ id }) => id === item)) return refuse("item", "Choose what to book.");
    const [chosen] = itemsFor(availability, group, item);
    if (!chosen) return refuse("people", "This is for a different number of people. Choose another one.");
    const pause = availability.times ? availability.break ?? 0 : 0;
    return { ok: true, value: {
      booking: { type, ...stay, ...(pause ? { until: toLocal(toMinutes(stay.end) + pause) } : {}), ...size, amount: 1 },
      candidates: [{ resource: chosen.id, limit: chosen.quantity, item: { id: chosen.id, label: chosen.label } }]
    } };
  }

  if (!isLocalTime(start)) return refuse("start", "Choose a time.");
  if (outside(start)) return refuse("start", late);
  const from = toMinutes(start);
  const { closed, times } = availability;

  if (availability.type === "sessions") {
    const session = openSpans(availability.times, localDate(start)).find((span) => span.start === from && !isClosed(closed, span.start, span.end));
    if (!session) return refuse("start", away);
    const { id, slots } = session.time;
    if (group! > slots) return refuse("people", `This is for up to ${slots} people. Contact us to bring more.`);
    return { ok: true, value: { booking: { type, start, end: toLocal(session.end), ...size, amount: group!, slots }, candidates: [{ resource: id, limit: slots }] } };
  }

  const isOpen = (to: number) => spansAround(times, localDate(start)).some((span) => span.start <= from && span.end >= to) && !isClosed(closed, from, to);
  if (availability.type === "appointments") {
    const chosen = availability.services.find(({ id }) => id === service);
    if (!chosen) return refuse("service", "Choose a service.");
    if (!isOpen(from + chosen.length)) return refuse("start", away);
    return { ok: true, value: {
      booking: {
        type, start, end: toLocal(from + chosen.length), ...(chosen.break ? { until: toLocal(from + chosen.length + chosen.break) } : {}),
        amount: 1, service: { id: chosen.id, label: chosen.label }
      },
      candidates: [{ resource: "", limit: availability.atOnce }]
    } };
  }

  if (end !== undefined && !isLocalTime(end)) return refuse("end", "Choose how long you're staying.");
  const length = end === undefined ? availability.length : toMinutes(end) - from;
  if (!bookingLengths(availability).includes(length)) return refuse("end", "Choose one of the listed lengths.");
  if (!isOpen(from + length)) return refuse("start", away);
  if (availability.chooseItem && !availability.items.some(({ id }) => id === item)) return refuse("item", "Choose what to book.");
  const items = itemsFor(availability, group, availability.chooseItem ? String(item) : undefined);
  if (!items.length) return refuse("people", "We don't have room for a group of this size. Contact us to arrange it.");
  return { ok: true, value: {
    booking: { type, start, end: toLocal(from + length), ...size, amount: 1 },
    candidates: items.map(({ id, label, quantity }) => ({ resource: id, limit: quantity, item: { id, label } }))
  } };
}

/** The booking with the first candidate that has room, or undefined when everything is taken. */
export function takeFirstFree({ booking, candidates }: BookingPlacement, busy: readonly BusyTime[]): Booking | undefined {
  const free = candidates.find(({ limit, resource }) => mostTaken(busy, resource, booking.start, booking.until ?? booking.end) + booking.amount <= limit);
  return free && { ...booking, resource: free.resource, ...(free.item ? { item: free.item } : {}) };
}

export const busyTime = ({ amount, end, resource, start, until }: Booking): BusyTime => ({ resource, start, until: until ?? end, amount });

/** A stored booking, or null when there is none or it can't be read. */
export function parseBooking(value: unknown): Booking | null {
  if (typeof value !== "string" || !value || value.length > 4096) return null;
  try {
    const { type, start, end, until, people, resource, amount, item, service, slots, status } = JSON.parse(value) as Record<string, unknown>;
    const named = (entry: unknown): entry is { id: string; label: string } =>
      typeof entry === "object" && entry !== null && "id" in entry && "label" in entry && typeof entry.id === "string" && typeof entry.label === "string";
    const count = (entry: unknown): entry is number => typeof entry === "number" && Number.isInteger(entry) && entry > 0;
    if (!bookingTypes.some((known) => known === type) || !isLocalTime(start) || !isLocalTime(end) || end <= start ||
      (until !== undefined && (!isLocalTime(until) || until < end)) || typeof resource !== "string" || !count(amount) ||
      (people !== undefined && !count(people)) || (slots !== undefined && !count(slots)) ||
      (item !== undefined && !named(item)) || (service !== undefined && !named(service)) ||
      (status !== undefined && status !== "cancelled")) return null;
    const name = ({ id, label }: { id: string; label: string }) => ({ id, label });
    return {
      type: type as BookingType, start, end, ...(until ? { until } : {}), ...(people ? { people } : {}), resource, amount,
      ...(item ? { item: name(item) } : {}), ...(service ? { service: name(service) } : {}), ...(slots ? { slots } : {}), ...(status ? { status } : {})
    };
  } catch {
    return null;
  }
}

export const bookingLimits = { services: 24, items: 24, times: 50, closed: 200, quantity: 500, people: 1000, opens: 730, closes: 90 * day, length: 24 * 60, minimum: 90 } as const;

/** Reads a form's availability strictly. Throws an Error that says what to change. */
export function parseAvailability(input: unknown): Availability {
  const record = (value: unknown, keys: readonly string[], what: string): Record<string, unknown> => {
    if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
      throw new Error(`${what} contains an unsupported property.`);
    }
    return value as Record<string, unknown>;
  };
  const whole = (value: unknown, min: number, max: number, message: string): number => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(message);
    return value;
  };
  const clock = (value: unknown): string => {
    if (!isClockTime(value)) throw new Error("Use 24-hour times such as 09:00.");
    return value;
  };
  const list = <T extends { id: string }>(value: unknown, max: number, none: string, read: (entry: unknown) => T): T[] => {
    if (!Array.isArray(value) || !value.length) throw new Error(none);
    if (value.length > max) throw new Error(`Add up to ${max}.`);
    const entries = value.map(read);
    if (new Set(entries.map(({ id }) => id)).size !== entries.length) throw new Error("Each row must have its own ID.");
    return entries;
  };
  const id = (value: unknown): string => {
    if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) throw new Error("Row IDs must be lowercase and up to 40 characters.");
    return value;
  };
  const label = (value: unknown, message: string): string => {
    if (typeof value !== "string" || !value.trim() || value.length > 80 || /[\p{Cc}\u2028\u2029]/u.test(value)) throw new Error(message);
    return value.trim();
  };
  const length = (value: unknown) => whole(value, 5, bookingLimits.length, "Choose a length between 5 minutes and 24 hours.");
  const pause = (value: unknown) => value === undefined || value === 0 ? {} : { break: whole(value, 1, 7 * day, "Choose a shorter break.") };
  const openTime = (value: unknown, session: boolean) => {
    const time = record(value, ["id", "days", "date", "from", "to", ...(session ? ["slots"] : [])], "A time");
    const days = Array.isArray(time.days) ? [...new Set(time.days as unknown[])] : [];
    if (time.date !== undefined && !isLocalDate(time.date)) throw new Error("Choose a date.");
    if (!days.every((entry) => typeof entry === "number" && Number.isInteger(entry) && entry >= 1 && entry <= 7) || (!days.length && !time.date)) throw new Error("Choose at least one day.");
    const from = clock(time.from);
    const to = clock(time.to);
    if (from === to) throw new Error("A time must end after it starts.");
    return { id: id(time.id), days: time.date ? [] : (days as number[]).sort((left, right) => left - right), ...(time.date ? { date: time.date } : {}), from, to };
  };
  const times = (value: unknown) => list(value, bookingLimits.times, "Add at least one time.", (entry) => openTime(entry, false));
  const items = (value: unknown) => list(value, bookingLimits.items, "Add at least one item.", (entry): BookingItem => {
    const item = record(entry, ["id", "label", "quantity", "people"], "An item");
    const people = item.people === undefined ? undefined : record(item.people, ["min", "max"], "People");
    const min = people && whole(people.min, 1, bookingLimits.people, "Enter a smallest group of at least 1.");
    return {
      id: id(item.id), label: label(item.label, "Give each item a name."),
      quantity: whole(item.quantity, 1, bookingLimits.quantity, "Enter how many there are of each item."),
      ...(people ? { people: { min: min!, max: whole(people.max, min!, bookingLimits.people, "The largest group can't be smaller than the smallest.") } } : {})
    };
  });

  const source = record(input, [
    "type", "enabled", "closed", "opens", "closes", "services", "atOnce", "times", "items", "chooseItem", "length", "maxLength", "minimum", "start", "end", "break"
  ], "Availability");
  if (source.enabled !== undefined && typeof source.enabled !== "boolean") throw new Error("Availability must be on or off.");
  if (!Array.isArray(source.closed) || source.closed.length > bookingLimits.closed) throw new Error(`Add up to ${bookingLimits.closed} closed dates.`);
  const rules: Rules = {
    closed: source.closed.map((entry: unknown): ClosedDate => {
      const { date, from, to } = record(entry, ["date", "from", "to"], "A closed date");
      if (!isLocalDate(date)) throw new Error("Choose a date to close.");
      if (from === undefined && to === undefined) return { date };
      return { date, from: clock(from), to: clock(to) };
    }),
    opens: whole(source.opens, 1, bookingLimits.opens, "Bookings can open up to two years before."),
    closes: whole(source.closes, 0, bookingLimits.closes, "Bookings can close up to 90 days before."),
    ...(source.enabled === false ? { enabled: false as const } : {})
  };
  switch (source.type) {
    case "appointments": return {
      type: source.type,
      services: list(source.services, bookingLimits.services, "Add at least one service.", (entry): BookingService => {
        const service = record(entry, ["id", "label", "length", "break"], "A service");
        return { id: id(service.id), label: label(service.label, "Give each service a name."), length: length(service.length), ...pause(service.break) };
      }),
      atOnce: whole(source.atOnce, 1, bookingLimits.quantity, "Enter how many bookings can be at the same time."),
      times: times(source.times), ...rules
    };
    case "reservations": {
      const usual = length(source.length);
      return {
        type: source.type, items: items(source.items), ...(source.chooseItem ? { chooseItem: true as const } : {}), length: usual,
        maxLength: whole(source.maxLength, usual, bookingLimits.length, "The maximum can't be shorter than the usual length."),
        times: times(source.times), ...rules
      };
    }
    case "sessions": {
      const sessions = list(source.times, bookingLimits.times, "Add at least one time.", (entry): Session => ({
        ...openTime(entry, true), slots: whole((entry as { slots?: unknown }).slots, 1, bookingLimits.people, "Enter how many slots each time has.")
      }));
      // A visitor asks for a start time, so two sessions can't share one.
      const starts = sessions.flatMap(({ days, date, from }) => (date ? [date] : days).map((on) => `${on} ${from}`));
      if (new Set(starts).size !== starts.length) throw new Error("Two times start at the same moment. Change one of them.");
      return { type: source.type, times: sessions, ...rules };
    }
    case "multi-day": {
      const common = { type: source.type, items: items(source.items), minimum: whole(source.minimum, 1, bookingLimits.minimum, "Choose a minimum length."), ...rules } as const;
      return source.times === undefined ? { ...common, start: clock(source.start), end: clock(source.end) } : { ...common, times: times(source.times), ...pause(source.break) };
    }
    default: throw new Error("Choose what people book.");
  }
}
