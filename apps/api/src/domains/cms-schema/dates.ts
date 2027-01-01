import { momentAt } from "./site-time.js";

/**
 * Which part of a date like 01/02/2027 comes first. The text can't say, so a
 * person importing a file chooses, and nothing here ever assumes one.
 */
export type DateOrder = "day-first" | "month-first" | "year-first";

type Day = [year: number, month: number, day: number];
/** A date found in a text: its day, or its three numbers when their order is unknown, and what is left of the text. */
type Found = { day: Day; rest: string } | { parts: [string, string, string]; rest: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\\.?";
const BETWEEN = "\\s*[-/.,\\s]\\s*";
const YEAR = "(\\d{4}|'?\\d{2})(?![\\d:])";
const DAY = "(?<![\\d:])(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR_FIRST = new RegExp(`(?<!\\d)(\\d{4})${BETWEEN}(\\d{1,2})${BETWEEN}(\\d{1,2})(?![\\d:])`);
const YEAR_MONTH_DAY = new RegExp(`(?<!\\d)(\\d{4})(?:${BETWEEN})?${MONTH}(?:${BETWEEN})?(\\d{1,2})(?![\\d:])`, "i");
const DAY_MONTH_YEAR = new RegExp(`${DAY}(?:${BETWEEN})?${MONTH}(?:${BETWEEN})?${YEAR}`, "i");
const MONTH_DAY_YEAR = new RegExp(`(?<![a-z])${MONTH}(?:${BETWEEN})?(\\d{1,2})(?:st|nd|rd|th)?${BETWEEN}${YEAR}`, "i");
/** 01/02/2027, 1.2.27 or 01-02 2027. */
const UNORDERED = new RegExp(`(?<![\\d:])(\\d{1,2})${BETWEEN}(\\d{1,2})${BETWEEN}${YEAR}`);
/** March 2027, or only a year. They start on their first day. */
const PERIOD = new RegExp(`^(?:${MONTH}${BETWEEN}(\\d{4})|(\\d{4})(?:-(\\d{2}))?)$`, "i");
const WEEKDAY = /(?<![a-z])(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?(?![a-z])/i;
const TIME = /^(T|at )?\s*(\d{1,2}(?::\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:\s*[ap]\.?m\.?)?)\s*((?:Z|UTC|GMT|[ECMP][SD]T)?)\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/i;
const MIDNIGHT = /^(?:0?0:00(?::00(?:\.0+)?)?|12(?::00(?::00)?)?\s*a\.?m\.?)$/i;

/** Two digits as browsers read them: 27 is 2027 and 98 is 1998. */
function fullYear(text: string): number {
  const digits = text.replace("'", "");
  return Number(digits) + (digits.length > 2 ? 0 : Number(digits) < 50 ? 2000 : 1900);
}
const daysIn = ([year, month]: Day) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const isRealDay = (date: Day) => date[1] >= 1 && date[1] <= 12 && date[2] >= 1 && date[2] <= daysIn(date);
const isoDay = ([year, month, day]: Day) => [String(year).padStart(4, "0"), ...[month, day].map((part) => String(part).padStart(2, "0"))].join("-");
const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** Longer than any date, with its weekday, time and the name of its time zone. */
const LONGEST = 100;

function findDate(text: string): Found | null {
  if (text.length > LONGEST) return null;
  const without = (match: RegExpExecArray) => text.slice(0, match.index) + " " + text.slice(match.index + match[0].length);
  let match = YEAR_FIRST.exec(text);
  if (match) return { day: [Number(match[1]), Number(match[2]), Number(match[3])], rest: without(match) };
  if ((match = YEAR_MONTH_DAY.exec(text))) return { day: [Number(match[1]), monthNumber(match[2]), Number(match[3])], rest: without(match) };
  if ((match = DAY_MONTH_YEAR.exec(text))) return { day: [fullYear(match[3]), monthNumber(match[2]), Number(match[1])], rest: without(match) };
  if ((match = MONTH_DAY_YEAR.exec(text))) return { day: [fullYear(match[3]), monthNumber(match[1]), Number(match[2])], rest: without(match) };
  if ((match = UNORDERED.exec(text))) {
    const [, first, second, last] = match;
    // 05/05/2027 is one day either way. 05/05/27 could still be the year first.
    if (Number(first) === Number(second) && last.length === 4) return { day: [Number(last), Number(second), Number(first)], rest: without(match) };
    return { parts: [first, second, last], rest: without(match) };
  }
  if ((match = PERIOD.exec(text))) {
    return { day: match[1] ? [Number(match[2]), monthNumber(match[1]), 1] : [Number(match[3]), Number(match[4] ?? 1), 1], rest: "" };
  }
  return null;
}

function inOrder([first, second, last]: [string, string, string], order: DateOrder): Day | null {
  if (order === "year-first") return last.length === 2 && first.length === 2 ? [fullYear(first), Number(second), Number(last)] : null;
  return order === "day-first" ? [fullYear(last), Number(second), Number(first)] : [fullYear(last), Number(first), Number(second)];
}

/**
 * The orders that make a real date of this text, or null when it needs none:
 * the year comes first in four digits, or the month is a word. "13/02/2027"
 * can only be day first, "01/02/2027" is either, and "31/02/2027" is neither.
 */
export function possibleDateOrders(text: string): DateOrder[] | null {
  const found = findDate(text.trim());
  if (!found || !("parts" in found)) return null;
  return (["day-first", "month-first", "year-first"] as const).filter((order) => {
    const day = inOrder(found.parts, order);
    return day !== null && isRealDay(day);
  });
}

/** Whether a text names a month or a year but no day, such as "December 2027". */
export const namesNoDay = (text: string): boolean => text.length <= LONGEST && PERIOD.test(text.trim());

/** Why a date like 31 June can't be one: the month it names and how many days that has. */
export function daysInMonthOf(text: string, order?: DateOrder): { year: number; month: number; days: number } | null {
  const found = findDate(text.trim());
  const date = !found ? null : "day" in found ? found.day : order ? inOrder(found.parts, order) : null;
  return date && date[1] >= 1 && date[1] <= 12 && date[2] > daysIn(date) && date[2] <= 31 ? { year: date[0], month: date[1], days: daysIn(date) } : null;
}

/** The time in what a date leaves of its text: "" for none, and null when something else is there. */
function readTime(rest: string): { clock: string; zone: string } | null {
  // A time zone's name in brackets repeats the offset before it.
  const text = rest.replace(/([+-]\d{2}:?\d{2})\s*\([^)\d]*\)/, "$1").replace(WEEKDAY, " ").replace(/^[\s,.()]+|[\s,.()]+$/g, "");
  if (!text) return { clock: "", zone: "" };
  const [, mark = "", clock, name, sign, hours, minutes = "00"] = TIME.exec(text) ?? [];
  // "7" is no time without a.m. or p.m.
  if (!clock || !/:|m/i.test(clock)) return null;
  if (sign) {
    // "19:30-21:00" is from half past seven to nine, not a time zone. One follows GMT, a T, or seconds.
    const written = name ? /^(?:UTC|GMT)$/i.test(name) : hours.length === 2 && (/^T$/i.test(mark) || /:\d+:/.test(clock));
    if (!written || Number(minutes) > 59 || Number(hours) > (sign === "-" ? 12 : 14)) return null;
  }
  const zone = sign ? `GMT${sign}${hours.padStart(2, "0")}${minutes}` : name;
  // Spreadsheets write midnight behind a plain date.
  return { clock: MIDNIGHT.test(clock) && !zone ? "" : clock, zone };
}

/** Whether a date's text gives a time as well as a day. Midnight is how spreadsheets write a day. */
export const writesTime = (text: string): boolean => Boolean(readTime(findDate(text.trim())?.rest ?? "")?.clock);

/** "7:30 pm" as milliseconds into its day, or null for a time no clock shows. */
function clockTime(text: string): number | null {
  const [, hour, minute = "0", second = "0", fraction = "", half] = /^(\d{1,2})(?::(\d{2})(?::(\d{2})(\.\d+)?)?)?(?:\s*([ap])\.?m\.?)?$/i.exec(text) ?? [];
  if (!hour || Number(minute) > 59 || Number(second) > 59) return null;
  if (half ? Number(hour) < 1 || Number(hour) > 12 : Number(hour) > 23) return null;
  const hours = half ? (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0) : Number(hour);
  return ((hours * 60 + Number(minute)) * 60 + Number(second)) * 1000 + Number(fraction.slice(1, 4).padEnd(3, "0"));
}

/** How to read a date's text: which part of 01/02/2027 comes first, and whose clock a time without a zone is on. */
export type DateReading = { order?: DateOrder; timeZone?: string };

/**
 * A date as ISO UTC. `unclear` is a date that needs an order and has none.
 * Everything in the text has to be understood, so nothing is ever read as some
 * other day: `Date.parse` alone rolls 30 February into March and takes the
 * month first. A day without a time starts at midnight on the site's clock, and
 * a time without a zone is on that clock too, because websites show dates on it.
 */
export function readDateTime(raw: string, { order, timeZone = "UTC" }: DateReading = {}): { iso: string } | { problem: "unclear" | "invalid" } {
  const invalid = { problem: "invalid" } as const;
  const found = findDate(raw.trim());
  if (!found) return invalid;
  if ("parts" in found && !order) return { problem: "unclear" };
  const day = "parts" in found ? inOrder(found.parts, order!) : found.day;
  const time = readTime(found.rest);
  // The database stores years 0001 to 9999.
  if (!day || !day[0] || !isRealDay(day) || !time) return invalid;
  const clock = time.clock ? clockTime(time.clock) : 0;
  if (clock === null) return invalid;
  const shown = Date.parse(`${isoDay(day)}T00:00:00Z`) + clock;
  // Date.parse knows the zones a text can name, such as Z, EST or +0200. Read any day with it for the difference.
  const zone = time.zone.replace(/^Z$/i, "UTC");
  const at = zone ? shown + Date.parse(`2000/01/01 00:00 ${zone}`) - Date.UTC(2000, 0, 1) : momentAt(shown, timeZone);
  const iso = Number.isNaN(at) ? "" : new Date(at).toISOString();
  return /^(?!0000)\d{4}-/.test(iso) ? { iso } : invalid;
}
