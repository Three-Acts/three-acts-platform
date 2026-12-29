import {
  formatClock, formatDay, formatLength,
  type Availability, type BookingItem, type BookingService, type BookingType, type ClosedDate, type OpenTime, type Session
} from "@three-acts/sdk/forms";
import { availabilityProblem } from "../cms/site-forms";
import type { SelectOption } from "../components/atoms";

/** The parts of a form's availability that are the same for every type, so changing the type keeps them. */
type Shared = Pick<Availability, "closed" | "opens" | "closes">;

export const newRowId = () => crypto.randomUUID().slice(0, 8);
const weekdays = [1, 2, 3, 4, 5];

export const newService = (): BookingService => ({ id: newRowId(), label: "", length: 60 });
export const newItem = (): BookingItem => ({ id: newRowId(), label: "", quantity: 1 });
/** Another time like the last one, on the day after it. */
export function newTime(times: readonly OpenTime[]): OpenTime {
  const last = times.at(-1);
  if (!last) return { id: newRowId(), days: weekdays, from: "09:00", to: "17:00" };
  return { id: newRowId(), days: [(Math.max(0, ...last.days) % 7) + 1], from: last.from, to: last.to };
}
export function newSession(times: readonly Session[]): Session {
  const last = times.at(-1);
  return last ? { ...newTime(times), slots: last.slots } : { id: newRowId(), days: [6], from: "10:00", to: "11:00", slots: 10 };
}

/** What a form starts with when it starts taking this kind of booking. */
export function startAvailability(type: BookingType, from?: Availability): Availability {
  const shared: Shared = { closed: from?.closed ?? [], opens: from?.opens ?? 60, closes: from?.closes ?? 120 };
  const items = from && "items" in from ? from.items : [newItem()];
  const times = from && from.type !== "sessions" && from.times?.length ? from.times : [newTime([])];
  switch (type) {
    case "appointments": return { type, services: [newService()], atOnce: 1, times, ...shared };
    case "reservations": return { type, items, length: 60, maxLength: 60, times, ...shared };
    case "sessions": return { type, times: [newSession([])], ...shared };
    case "multi-day": return { type, items, minimum: 1, start: "14:00", end: "10:00", ...shared };
  }
}

export type AvailabilityPlace = "services" | "items" | "times";

/** Why it can't be saved, and the table to change. The first one, in the order they're on the screen. */
export function placeProblem(availability: Availability | undefined): { message: string; place: AvailabilityPlace } | undefined {
  const message = availability && availability.enabled !== false ? availabilityProblem(availability) : undefined;
  if (!message || !availability) return undefined;
  if (availability.type === "appointments" && (!availability.services.length || availability.services.some(({ label }) => !label.trim()))) return { message, place: "services" };
  if ("items" in availability && (!availability.items.length || availability.items.some((item) => itemProblem(item)))) return { message, place: "items" };
  return { message, place: "times" };
}

const isCount = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1;
export function itemProblem({ label, people, quantity }: BookingItem): "label" | "quantity" | "people" | undefined {
  if (!label.trim()) return "label";
  if (!isCount(quantity)) return "quantity";
  return people && (!isCount(people.min) || !isCount(people.max) || people.max < people.min) ? "people" : undefined;
}

const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const dayOptions = dayNames.map((label, index) => ({ label, value: index + 1 }));

/** "Tue to Fri", "Mon, Wed", "Saturday", or the one date. */
export function daysText({ date, days }: Pick<OpenTime, "date" | "days">): string {
  if (date) return formatDay(date, true);
  const chosen = [...days].sort((left, right) => left - right);
  const short = (day: number) => dayNames[day - 1].slice(0, 3);
  if (chosen.length === 7) return "Every day";
  if (chosen.length === 1) return dayNames[chosen[0] - 1];
  if (chosen.length > 2 && chosen.at(-1)! - chosen[0] === chosen.length - 1) return `${short(chosen[0])} to ${short(chosen.at(-1)!)}`;
  return chosen.map(short).join(", ");
}

export const peopleRange = (people: BookingItem["people"]) => !people ? "Any" : people.min === people.max ? String(people.min) : `${people.min} to ${people.max}`;
export const closedText = ({ from, to }: ClosedDate) => from && to ? `${formatClock(from)} to ${formatClock(to)}` : "All day";

/** Every choice, and the one in use when someone's agent chose another. */
function choices(values: readonly number[], text: (value: number) => string, current: number | undefined): SelectOption[] {
  const all = current === undefined || values.includes(current) ? values : [...values, current].sort((left, right) => left - right);
  return all.map((value) => ({ label: text(value), value: String(value) }));
}

const lengths = [10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 480, 600, 720];
export const lengthOptions = (current: number, least = 0) => choices(lengths.filter((length) => length >= least), formatLength, current);
export const breakOptions = (current = 0) => choices([0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 720, 1440], (value) => value ? formatLength(value) : "None", current);
export const countOptions = (current: number, most = 20) => choices(Array.from({ length: most }, (_, index) => index + 1), String, current);

const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;
export const opensOptions = (current: number) => choices([7, 14, 30, 60, 90, 180, 365, 730], (days) =>
  `${days === 730 ? "24 months" : days === 365 ? "12 months" : days === 180 ? "6 months" : count(days, "day")} before`, current);
export const closesOptions = (current: number) => choices([0, 30, 60, 120, 240, 720, 1440, 2880, 4320, 10080], (minutes) =>
  minutes === 0 ? "When it starts" : `${minutes % 1440 ? formatLength(minutes) : count(minutes / 1440, "day")} before`, current);
export const minimumOptions = (current: number, unit: "night" | "day") => choices([1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 28], (value) => count(value, unit), current);

const toClock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const fromClock = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Every quarter of an hour. With `after`, from just past that time and round to it on the next day. */
export function clockOptions(current: string, after?: string): SelectOption[] {
  const first = after === undefined ? 0 : fromClock(after) + 15;
  const values = Array.from({ length: after === undefined ? 96 : 95 }, (_, index) => first + index * 15);
  const own = fromClock(current) + (after !== undefined && fromClock(current) <= fromClock(after) ? 1440 : 0);
  if (!values.includes(own) && current !== after) values.push(own);
  return values.sort((left, right) => left - right).map((minutes) => ({ label: toClock(minutes), value: toClock(minutes), ...(minutes > 1440 ? { group: "Next day" } : {}) }));
}
