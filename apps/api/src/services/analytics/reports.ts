import {
  isAnalyticsReport, isReportFilter, REPORT_FILTERS, SCROLL_DEPTHS,
  type AnalyticsReport, type AnalyticsReportId, type ReportFilter, type ReportRow
} from "../../contracts/analytics/index.js";
import { ApiError } from "../http.js";
import { currentSite, siteKey, workspaceEnv } from "../workspaces.js";
import { notConnected, runReports, type GoogleReport } from "./google.js";

const DAY_MS = 86_400_000;
const MAX_DAYS = 731;
const MAX_ROWS = 1000;
/** Several of these make one row of a shaped report. Too few would leave out the rarest events and show them as zero. */
const MAX_EVENT_ROWS = 25_000;
const CACHE_MS = 5 * 60_000;
const CACHE_SIZE = 200;

const metrics = {
  visitors: "totalUsers",
  sessions: "sessions",
  views: "screenPageViews",
  engaged: "engagementRate",
  time: "averageSessionDuration",
  count: "eventCount"
} as const;
type Metric = keyof typeof metrics;
type Query = { dimensions: Record<string, string>; metrics: Metric[]; events?: string[]; shape?: (rows: ReportRow[]) => ReportRow[] };

const visits: Metric[] = ["visitors", "sessions", "engaged", "time"];
const share = (part: number, whole: number) => whole ? Math.min(part / whole, 1) : 0;

/** Turns one row for each event into one row for each `key`. */
function gather(rows: ReportRow[], key: string, build: (total: (matches: (row: ReportRow) => boolean) => number) => ReportRow): ReportRow[] {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const name = String(row[key]);
    groups.set(name, [...groups.get(name) ?? [], row]);
  }
  return [...groups].map(([name, group]) => ({
    [key]: name,
    ...build((matches) => group.filter(matches).reduce((sum, { count }) => sum + Number(count), 0))
  }));
}

const queries: Record<AnalyticsReportId, Query> = {
  overview: { dimensions: { date: "date" }, metrics: ["visitors", "sessions", "views", "engaged", "time"] },
  pages: { dimensions: { page: "pagePath" }, metrics: ["views", "visitors", "engaged", "time"] },
  sources: { dimensions: { source: "sessionSource", medium: "sessionMedium" }, metrics: visits },
  countries: { dimensions: { country: "country" }, metrics: visits },
  devices: { dimensions: { device: "deviceCategory" }, metrics: visits },
  languages: { dimensions: { language: "language" }, metrics: visits },
  clicks: {
    dimensions: { text: "linkText", link: "linkUrl", page: "pagePath" }, metrics: ["count", "visitors"], events: ["click"],
    shape: (rows) => rows.map(({ count, ...row }) => ({ ...row, clicks: count }))
  },
  scroll: {
    dimensions: { page: "pagePath", event: "eventName", depth: "percentScrolled" }, metrics: ["count"], events: ["page_view", "scroll"],
    shape: (rows) => gather(rows, "page", (total) => {
      const views = total(({ event }) => event === "page_view");
      return {
        views,
        ...Object.fromEntries(SCROLL_DEPTHS.map((depth) => [`depth${depth}`, share(total((row) => row.event === "scroll" && row.depth === String(depth)), views)]))
      };
    }).filter(({ views }) => views)
  },
  forms: {
    dimensions: { form: "contentId", event: "eventName" }, metrics: ["count"], events: ["form_start", "form_submit"],
    shape: (rows) => gather(rows, "form", (total) => {
      const starts = total(({ event }) => event === "form_start");
      const submits = total(({ event }) => event === "form_submit");
      return { starts, submits, completed: share(submits, starts) };
    })
  }
};

export type ReportRequest = { report: AnalyticsReportId; from: string; to: string; filters: Array<[ReportFilter, string]> };

const badQuery = (message: string) => new ApiError(400, "invalid_query", message);
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

function readDay(value: unknown): number {
  const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time) || day(time) !== value) throw badQuery("Use calendar days such as 2026-01-31.");
  return time;
}

/** Every name that reaches Google comes from a fixed list. Only the values to match are free text. */
export function readReportRequest(query: Record<string, unknown>): ReportRequest {
  if (!isAnalyticsReport(query.report)) throw badQuery("Choose a report.");
  const from = readDay(query.from);
  const to = readDay(query.to);
  // Google refuses days before August 2015, and an overview also asks for the same number of days before `from`.
  if (to < from || to - from >= MAX_DAYS * DAY_MS || day(from) < "2018-01-01") throw badQuery("Choose a period of up to two years, from 2018 on.");
  const raw = query.filter === undefined ? [] : [query.filter].flat();
  const filters = new Map<ReportFilter, string>();
  for (const item of raw) {
    const [, key, value] = /^([a-z]+):(.{1,500})$/u.exec(String(item)) ?? [];
    if (!key || !isReportFilter(key) || filters.has(key)) throw badQuery("Use each supported filter once.");
    filters.set(key, value);
  }
  return { report: query.report, from: day(from), to: day(to), filters: [...filters] };
}

function readRows(query: Query, { rows = [] }: GoogleReport): ReportRow[] {
  const dimensions = Object.keys(query.dimensions);
  return rows.map(({ dimensionValues = [], metricValues = [] }) => ({
    ...Object.fromEntries(dimensions.map((key, index) => [key, dimensionValues[index]?.value === "(not set)" ? "" : dimensionValues[index]?.value ?? ""])),
    ...Object.fromEntries(query.metrics.map((key, index) => [key, Number(metricValues[index]?.value) || 0]))
  }));
}

/** Google leaves out days without visits, which would draw a line straight across them. */
function everyDay(rows: ReportRow[], from: string, to: string): ReportRow[] {
  const byDate = new Map(rows.map((row) => [String(row.date), row]));
  const empty = Object.fromEntries(queries.overview.metrics.map((key) => [key, 0]));
  const result: ReportRow[] = [];
  for (let time = Date.parse(from); time <= Date.parse(to); time += DAY_MS) {
    const date = day(time);
    result.push({ ...empty, ...byDate.get(date.replaceAll("-", "")), date });
  }
  return result;
}

async function load(propertyId: string, { report, from, to, filters }: ReportRequest): Promise<AnalyticsReport> {
  const query = queries[report];
  const conditions = [
    ...(query.events ? [{ filter: { fieldName: "eventName", inListFilter: { values: query.events } } }] : []),
    ...filters.map(([key, value]) => ({ filter: { fieldName: REPORT_FILTERS[key], stringFilter: { value, caseSensitive: true } } }))
  ];
  const base = {
    metrics: query.metrics.map((key) => ({ name: metrics[key] })),
    ...(conditions.length && { dimensionFilter: { andGroup: { expressions: conditions } } })
  };
  const dimensions = Object.values(query.dimensions).map((name) => ({ name }));
  const period = { startDate: from, endDate: to };
  const limit = String(query.shape ? MAX_EVENT_ROWS : MAX_ROWS);

  if (report === "overview") {
    const length = Date.parse(to) - Date.parse(from) + DAY_MS;
    const before = { startDate: day(Date.parse(from) - length), endDate: day(Date.parse(from) - DAY_MS) };
    // Visitors can return on another day, so a period's total isn't the sum of its days.
    const [days, total, earlier] = await runReports(propertyId, [{ ...base, dimensions, dateRanges: [period], limit },
      ...[period, before].map((range) => ({ ...base, dateRanges: [range] }))]);
    const sum = (result: GoogleReport) => readRows({ ...query, dimensions: {} }, result)[0] ?? Object.fromEntries(query.metrics.map((key) => [key, 0]));
    return { report, from, to, rows: everyDay(readRows(query, days), from, to), totals: sum(total), previous: sum(earlier) };
  }

  const [result] = await runReports(propertyId, [{
    ...base, dimensions, dateRanges: [period], limit, orderBys: [{ metric: { metricName: metrics[query.metrics[0]] }, desc: true }]
  }]);
  const read = readRows(query, result);
  const rows = query.shape?.(read) ?? read;
  const more = (result.rowCount ?? 0) > read.length || rows.length > MAX_ROWS;
  return { report, from, to, rows: rows.slice(0, MAX_ROWS), ...(more && { more }) };
}

/** An agency's administrator chooses it, because the shared account can read every client's reports. */
export const reportProperty = () => currentSite()?.config?.analytics?.propertyId ?? workspaceEnv("GA4_PROPERTY_ID")?.trim();

const cache = new Map<string, { report: Promise<AnalyticsReport>; until: number }>();

export async function readReport(request: ReportRequest): Promise<AnalyticsReport> {
  const propertyId = reportProperty();
  if (!propertyId || !/^\d{1,20}$/.test(propertyId)) throw notConnected();
  const key = JSON.stringify([siteKey(), propertyId, request]);
  const saved = cache.get(key);
  if (saved && saved.until > Date.now()) return saved.report;
  const report = load(propertyId, request);
  cache.delete(key);
  cache.set(key, { report, until: Date.now() + CACHE_MS });
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  report.catch(() => { if (cache.get(key)?.report === report) cache.delete(key); });
  return report;
}
