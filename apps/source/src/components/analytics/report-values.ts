import { trafficKind, type AnalyticsReport, type ReportColumn, type ReportFormat, type ReportRow } from "@three-acts/sdk/analytics";

const plain = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const wholePercent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });

function duration(seconds: number): string {
  const total = Math.round(seconds);
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return [hours && `${hours}h`, minutes && `${minutes}m`, (rest || total < 60) && !hours && `${rest}s`].filter(Boolean).join(" ");
}

/** `short` is for a tile or an axis, where 12,934 reads 12.9K. */
export function formatNumber(value: number, format: ReportFormat, short = false): string {
  if (format === "percent") return (short ? wholePercent : percent).format(value);
  if (format === "duration") return duration(value);
  return (short && value >= 10_000 ? compact : plain).format(value);
}

/** The provider's own codes, in words. Anything else stays as the provider wrote it. */
const NAMES: Record<string, Record<string, string>> = {
  source: { "(direct)": "Direct" },
  medium: { "(none)": "Typed or bookmarked", organic: "Search", referral: "Link", cpc: "Paid search", email: "Email", social: "Social" },
  device: { desktop: "Desktop", mobile: "Phone", tablet: "Tablet", "smart tv": "TV" }
};
/** What a column holds, where its own key doesn't say. */
const KINDS: Record<string, string> = { landing: "page", topPage: "page", topSource: "source", topCountry: "country" };
export const valueKind = (key: string) => KINDS[key] ?? key;

const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** The text of a cell. Empty when the provider doesn't know. */
export function cellText(column: ReportColumn, row: ReportRow): string {
  const value = row[column.key];
  if (column.format !== "text") return formatNumber(Number(value) || 0, column.format);
  const text = String(value ?? "");
  if (column.key === "date" && text) return day.format(Date.parse(text));
  // The provider passes on whatever a link was tagged with, so only these exact codes count.
  if (column.key === "medium" && trafficKind(String(row.source ?? ""), text) === "ai") return "AI chat";
  const names = NAMES[valueKind(column.key)] ?? {};
  return Object.hasOwn(names, text) ? names[text] : text;
}

/** A row beside the same one in the period before. */
export type ReportLine = { row: ReportRow; before?: ReportRow };
export const reportLines = ({ before, rows }: Pick<AnalyticsReport, "before" | "rows">): ReportLine[] => rows.map((row, index) => ({ row, before: before?.[index] }));

export type Sort = { key: string; descending: boolean };

/** The rows whose names in one of these columns contain the search. */
export function searchRows<Line extends { row: ReportRow }>(lines: readonly Line[], columns: readonly ReportColumn[], search: string): readonly Line[] {
  const words = search.trim().toLowerCase();
  const names = columns.filter(({ format }) => format === "text");
  return words ? lines.filter(({ row }) => names.some((column) => cellText(column, row).toLowerCase().includes(words))) : lines;
}

/** Takes every column of the report, so hiding the one it's ordered by keeps the order. */
export function sortRows<Line extends { row: ReportRow }>(lines: readonly Line[], columns: readonly ReportColumn[], sort: Sort): Line[] {
  const column = columns.find(({ key }) => key === sort.key) ?? columns[0];
  const order = column.format === "text" && column.key !== "date"
    ? (left: ReportRow, right: ReportRow) => cellText(column, left).localeCompare(cellText(column, right))
    : (left: ReportRow, right: ReportRow) => left[column.key] < right[column.key] ? -1 : left[column.key] > right[column.key] ? 1 : 0;
  return [...lines].sort((left, right) => order(left.row, right.row) * (sort.descending ? -1 : 1));
}

export type Change = { text: string; direction: "up" | "down" | "same" };

/** How a total moved since the period before. A percentage moves in points: 40% to 50% is 10 points, not 25%. */
export function changeSince(now: number, before: number, format: ReportFormat): Change | undefined {
  if (!before) return undefined;
  const moved = format === "percent" ? Math.round((now - before) * 100) : Math.round((now / before - 1) * 100);
  return { text: `${Math.abs(moved).toLocaleString("en")}${format === "percent" ? " pts" : "%"}`, direction: moved > 0 ? "up" : moved < 0 ? "down" : "same" };
}

/** How far it moved in the column's own unit, such as +176, −12s or +2.1 pts. */
export function difference(now: number, before: number, format: ReportFormat): string {
  const moved = now - before;
  const size = Math.abs(moved);
  const text = format === "percent" ? `${(size * 100).toFixed(1)} pts` : formatNumber(size, format);
  return `${moved < 0 ? "−" : "+"}${text}`;
}

const DURATION_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];

/** Round values from zero to just past `max`, at most five of them. */
export function axisTicks(max: number, format: ReportFormat): number[] {
  const fits = (step: number) => max / step <= 4;
  let step = format === "duration" ? DURATION_STEPS.find(fits) : undefined;
  if (!step) {
    // Percentages count in hundredths, so 0.02 is the smallest step that reads as a whole number.
    const unit = format === "percent" ? 0.01 : 1;
    let power = 1;
    while (!step) {
      step = [1, 2, 5].map((digit) => digit * power * unit).find(fits);
      power *= 10;
    }
  }
  const count = Math.max(1, Math.ceil(max / step - 1e-9));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}
