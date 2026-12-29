/** Whole calendar days, as YYYY-MM-DD, counted in UTC so that no clock change adds or drops one. */
export type Period = { id: PresetId | "custom"; from: string; to: string };

export const PRESETS = [
  { id: "today", label: "Today", days: 1 },
  { id: "week", label: "Last 7 days", days: 7 },
  { id: "month", label: "Last 28 days", days: 28 },
  { id: "quarter", label: "Last 90 days", days: 90 },
  { id: "year", label: "Last 12 months", days: 365 }
] as const;
export type PresetId = typeof PRESETS[number]["id"];

const DAY_MS = 86_400_000;
/** What one report can cover. */
export const MAX_DAYS = 731;

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
export const daysIn = ({ from, to }: Pick<Period, "from" | "to">) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

/** Today where the reader is. */
export function localDay(now = new Date()): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

/** Every preset but Today ends yesterday: a day that isn't over would look like a drop. */
export function presetPeriod(id: PresetId, today = localDay()): Period {
  const { days } = PRESETS.find((preset) => preset.id === id)!;
  const to = id === "today" ? today : addDays(today, -1);
  return { id, from: addDays(to, 1 - days), to };
}

const format = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const periodDates = ({ from, to }: Pick<Period, "from" | "to">) => from === to ? format.format(Date.parse(from)) : format.formatRange(Date.parse(from), Date.parse(to));
/** The same beside a preset's name, where this year goes without saying. */
export const shortDates = ({ from, to }: Pick<Period, "from" | "to">) => from.slice(0, 4) === to.slice(0, 4) ? periodDates({ from, to }).replaceAll(` ${to.slice(0, 4)}`, "") : periodDates({ from, to });
export const periodLabel = (period: Period) => PRESETS.find(({ id }) => id === period.id)?.label ?? periodDates(period);

/** What's wrong with dates someone typed, if anything. */
export function periodProblem({ from, to }: { from: string; to: string }, today = localDay()): string | undefined {
  if (!from || !to) return "Choose both dates.";
  if (to < from) return "The end can’t be before the start.";
  if (to > today) return "The end can’t be in the future.";
  if (daysIn({ from, to }) > MAX_DAYS) return "Choose up to two years.";
}
