import { toSiteTime } from "@three-acts/authoring/cms";

/**
 * Dates and times as people pick them: wall-clock text, "YYYY-MM-DD" for a day and
 * "YYYY-MM-DDTHH:mm" for a day with a time. Both sort as text, and neither has a zone.
 */
const DAY_MS = 86_400_000;
const pad = (part: number) => String(part).padStart(2, "0");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const dayOf = (value: string) => value.slice(0, 10);
/** "HH:mm", or "" for a day without a time. */
export const timeOf = (value: string) => value.slice(11, 16);
export const monthOf = (value: string) => value.slice(0, 7);
export const withTime = (day: string, time: string) => (time ? `${day}T${time}` : day);

/** Now where the reader is, or in a time zone, on the next five minutes, or only the day. */
export function localNow(time: boolean, now = new Date(), timeZone?: string): string {
  const at = time ? new Date(Math.ceil(now.getTime() / 300_000) * 300_000) : now;
  if (timeZone) return toSiteTime(at.toISOString(), timeZone).slice(0, time ? 16 : 10);
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return time ? `${day}T${pad(at.getHours())}:${pad(at.getMinutes())}` : day;
}

export const addDays = (day: string, days: number) => iso(Date.parse(day) + days * DAY_MS);

export function addMonths(month: string, months: number): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + months, 1)).toISOString().slice(0, 7);
}

/** The same day in another month, or that month's last day when it is shorter. */
export function dayInMonth(day: string, month: string): string {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const same = `${month}-${day.slice(8, 10)}`;
  return same > last ? last : same;
}

/** Monday is 0. */
export const weekdayOf = (day: string) => (new Date(day).getUTCDay() + 6) % 7;

/** Six weeks from Monday, always, so the calendar's height never changes. */
export function monthDays(month: string): string[] {
  const first = `${month}-01`;
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

/** A limit given as a day covers all of it. */
const limits = (time: boolean, min?: string, max?: string) => [
  min && (time ? withTime(dayOf(min), timeOf(min) || "00:00") : dayOf(min)),
  max && (time ? withTime(dayOf(max), timeOf(max) || "23:59") : dayOf(max))
];

export function outsideLimits(value: string, min?: string, max?: string): "early" | "late" | undefined {
  const [from, to] = limits(Boolean(timeOf(value)), min, max);
  if (from && value < from) return "early";
  if (to && value > to) return "late";
}

export function clampDate(value: string, min?: string, max?: string): string {
  const [from, to] = limits(Boolean(timeOf(value)), min, max);
  const side = outsideLimits(value, min, max);
  return side === "early" ? from! : side === "late" ? to! : value;
}

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const longFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const monthFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
const shortMonthFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short" });

/** "26 Dec 2026", or "26 Dec 2026, 11:00" with a time. */
export const showDate = (value: string) => dayFormat.format(new Date(dayOf(value))) + (timeOf(value) ? `, ${timeOf(value)}` : "");
/** "Saturday 26 December 2026", for screen readers. */
export const spokenDay = (day: string) => longFormat.format(new Date(day)).replace(",", "");
export const showMonth = (month: string) => monthFormat.format(new Date(`${month}-01`));
export const SHORT_MONTHS = Array.from({ length: 12 }, (_, index) => shortMonthFormat.format(Date.UTC(2026, index, 1)));

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * A date someone typed: "26 Dec 2026", "Dec 26, 2026", "26/12/2026" (day first) or "2026-12-26",
 * with "11:00" or "11:00 am" after it. Without a year it is this one.
 * `time` is the time to keep when none is typed; leave it out where only a day is wanted.
 */
export function parseDate(text: string, time?: string, today = localNow(false)): string | undefined {
  let rest = text.trim().toLowerCase().replace(/,/g, " ").replace(/(\d)t(?=\d)/, "$1 ").replace(/\s+/g, " ");
  let typedTime = "";
  const clock = /\s(\d{1,2}):(\d{2})(?:\s?(am|pm))?$/.exec(rest);
  if (clock) {
    if (time === undefined) return undefined;
    let hour = Number(clock[1]);
    if (clock[3]) {
      if (hour < 1 || hour > 12) return undefined;
      hour = (hour % 12) + (clock[3] === "pm" ? 12 : 0);
    }
    if (hour > 23 || Number(clock[2]) > 59) return undefined;
    typedTime = `${pad(hour)}:${clock[2]}`;
    rest = rest.slice(0, clock.index).trim();
  }

  const thisYear = today.slice(0, 4);
  let year: string | undefined, month: number, day: string;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(rest);
  if (match) [year, month, day] = [match[1], Number(match[2]), match[3]];
  else if ((match = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d{2}))?$/.exec(rest))) [day, month, year] = [match[1], Number(match[2]), match[3]];
  else {
    let name: string;
    if ((match = /^(\d{1,2})(?:st|nd|rd|th)?[ -]?([a-z]{3,9})\.?[ -]?(\d{4}|\d{2})?$/.exec(rest))) [day, name, year] = [match[1], match[2], match[3]];
    else if ((match = /^([a-z]{3,9})\.? ?(\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(rest))) [name, day, year] = [match[1], match[2], match[3]];
    else return undefined;
    month = MONTHS.findIndex((full) => full.startsWith(name)) + 1;
  }
  const full = `${!year ? thisYear : year.length === 2 ? `20${year}` : year}-${pad(month)}-${pad(Number(day))}`;
  // 31 February rolls over or fails, so it doesn't come back as itself.
  const at = Date.parse(full);
  if (Number.isNaN(at) || iso(at) !== full) return undefined;
  return withTime(full, time === undefined ? "" : typedTime || time);
}
