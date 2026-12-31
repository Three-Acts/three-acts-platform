/**
 * Dates and times on a website's own clock. A stored date is a moment in UTC.
 * What someone types, and what the website shows, is that moment on the clock
 * of the site's time zone.
 */
const clocks = new Map<string, Intl.DateTimeFormat>();

function clock(timeZone: string): Intl.DateTimeFormat {
  let format = clocks.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23", era: "short",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    clocks.set(timeZone, format);
  }
  return format;
}

/** What the clock in a time zone shows at a moment, as if it were UTC. Milliseconds pass through. */
function shownAt(at: number, timeZone: string): number {
  const parts = Object.fromEntries(clock(timeZone).formatToParts(at).map(({ type, value }) => [type, value]));
  const shown = new Date(0);
  shown.setUTCFullYear(parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  shown.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second), ((at % 1000) + 1000) % 1000);
  return shown.getTime();
}

const DAY = 86_400_000;

/**
 * The moment the clock in a time zone shows this date and time, given as if it
 * were UTC. When clocks go back, a time that comes twice is the first one. When
 * they go forward, a time that is skipped moves on by what was skipped.
 */
export function momentAt(shown: number, timeZone: string): number {
  if (Number.isNaN(shown)) return NaN;
  const offset = (near: number) => shownAt(near, timeZone) - near;
  const before = shown - offset(shown - DAY);
  if (shownAt(before, timeZone) === shown) return before;
  const after = shown - offset(shown + DAY);
  return shownAt(after, timeZone) === shown ? after : before;
}

/** A stored date as "YYYY-MM-DDTHH:mm" on the site's clock, for a date field. "" when it isn't a date. */
export function toSiteTime(iso: string, timeZone: string): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? "" : new Date(shownAt(at, timeZone)).toISOString().slice(0, 16);
}

/** The inverse: a date field's "YYYY-MM-DDTHH:mm" on the site's clock as ISO UTC. "" when it isn't a date. */
export function fromSiteTime(local: string, timeZone: string): string {
  const at = momentAt(Date.parse(`${local}Z`), timeZone);
  return Number.isNaN(at) ? "" : new Date(at).toISOString();
}
