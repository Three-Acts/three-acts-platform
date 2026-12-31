import {
  addChecks, ANALYTICS_BREAKDOWNS, checkForm, missedBy, emptyTally, isAnalyticsBreakdown, isAnalyticsReport, isFormRecording, isReportFilter, periodBefore, REPORT_FILTERS,
  ROW_FILTERS, SCROLL_DEPTHS, trafficKind,
  type AnalyticsBreakdownId, type AnalyticsReport, type AnalyticsReportId, type FormCheck, type FormTally, type ReportFilter, type ReportRow, type RowFilter
} from "../../contracts/analytics/index.js";
import { countSubmissions } from "../forms/counts.js";
import type { SubmissionCount } from "../forms/shared-submissions.js";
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
type Query = { dimensions: Record<string, string>; metrics: Metric[]; events?: string[] };
/** `parts` are read for the period and for the one before it, and `only` for the period alone. Google answers at most five in one request. */
type Report = { parts: Query[]; shape?: (...parts: ReportRow[][]) => ReportRow[]; key?: string; only?: Query[]; add?: (rows: ReportRow[], ...only: ReportRow[][]) => ReportRow[] };

const visits: Metric[] = ["visitors", "sessions", "engaged", "time"];
const share = (part: number, whole: number) => whole ? Math.min(part / whole, 1) : 0;
const sum = (rows: ReportRow[], key: string) => rows.reduce((total, row) => total + Number(row[key]), 0);

function groupBy(rows: ReportRow[], key: string): Map<string, ReportRow[]> {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const name = String(row[key]);
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}

/** Turns one row for each event into one row for each `key`. */
function gather(rows: ReportRow[], key: string, build: (total: (matches: (row: ReportRow) => boolean) => number) => ReportRow): ReportRow[] {
  return [...groupBy(rows, key)].map(([name, group]) => ({ [key]: name, ...build((matches) => sum(group.filter(matches), "count")) }));
}

/** Google lists the largest first, so the first row for each form is its top one. */
const topOf = (rows: ReportRow[], key: string) => {
  const top = new Map<string, string | number>();
  for (const { form, [key]: value } of rows) if (!top.has(String(form))) top.set(String(form), value);
  return top;
};

const sent = (dimensions: Record<string, string>): Query => ({ dimensions, metrics: ["count"], events: ["form_submit"] });
const counted = (rows: ReportRow[]) => rows.map(({ count, ...row }) => ({ ...row, submissions: count }));

const reports: Record<Exclude<AnalyticsReportId, "overview"> | AnalyticsBreakdownId, Report> = {
  pages: { parts: [{ dimensions: { page: "pagePath" }, metrics: ["views", "visitors", "engaged", "time"] }] },
  sources: { parts: [{ dimensions: { source: "sessionSource", medium: "sessionMedium" }, metrics: visits }] },
  countries: { parts: [{ dimensions: { country: "country" }, metrics: visits }] },
  devices: { parts: [{ dimensions: { device: "deviceCategory" }, metrics: visits }] },
  languages: { parts: [{ dimensions: { language: "language" }, metrics: visits }] },
  clicks: {
    parts: [{ dimensions: { text: "linkText", link: "linkUrl", page: "pagePath" }, metrics: ["count", "visitors"], events: ["click"] }],
    shape: (rows) => rows.map(({ count, ...row }) => ({ ...row, clicks: count }))
  },
  scroll: {
    parts: [{ dimensions: { page: "pagePath", event: "eventName", depth: "percentScrolled" }, metrics: ["count"], events: ["page_view", "scroll"] }],
    key: "page",
    shape: (rows) => gather(rows, "page", (total) => {
      const views = total(({ event }) => event === "page_view");
      return {
        views,
        ...Object.fromEntries(SCROLL_DEPTHS.map((depth) => [`depth${depth}`, share(total((row) => row.event === "scroll" && row.depth === String(depth)), views)]))
      };
    }).filter(({ views }) => views)
  },
  submissions: {
    parts: [{ dimensions: { form: "contentId", event: "eventName" }, metrics: ["count"], events: ["form_start", "form_submit"] }],
    key: "form",
    shape: (rows) => gather(rows, "form", (total) => {
      const starts = total(({ event }) => event === "form_start");
      const submissions = total(({ event }) => event === "form_submit");
      return { submissions, completed: share(submissions, starts), starts };
    }).sort((left, right) => Number(right.submissions) - Number(left.submissions)),
    only: [sent({ form: "contentId", page: "pagePath" }), sent({ form: "contentId", source: "sessionSource" }), sent({ form: "contentId", country: "country" })],
    add: (rows, pages, sources, countries) => {
      const tops = [["topPage", topOf(pages, "page")], ["topSource", topOf(sources, "source")], ["topCountry", topOf(countries, "country")]] as const;
      // A form nobody has sent yet has no top anything, which isn't the same as one Google doesn't know.
      return rows.map((row) => ({ ...row, ...Object.fromEntries(tops.flatMap(([key, top]) => top.has(String(row.form)) ? [[key, top.get(String(row.form))!]] : [])) }));
    }
  },
  landing: {
    parts: [
      { dimensions: { landing: "landingPage", source: "sessionSource", medium: "sessionMedium" }, metrics: ["sessions", "engaged", "time"] },
      sent({ landing: "landingPage" })
    ],
    key: "landing",
    shape: (visits, sends) => {
      const submissions = new Map(sends.map(({ landing, count }) => [landing, Number(count)]));
      return [...groupBy(visits, "landing")].map(([landing, group]) => {
        const sessions = sum(group, "sessions");
        const from = { search: 0, direct: 0, links: 0, email: 0, ai: 0 };
        for (const row of group) from[trafficKind(String(row.source), String(row.medium))] += Number(row.sessions);
        // Google gives a rate for each source, so a page's own rate weighs them by their sessions.
        const average = (key: string) => sessions ? group.reduce((total, row) => total + Number(row[key]) * Number(row.sessions), 0) / sessions : 0;
        const submitted = submissions.get(landing) ?? 0;
        return { landing, sessions, ...from, submissionRate: share(submitted, sessions), submissions: submitted, engaged: average("engaged"), time: average("time") };
      }).sort((left, right) => right.sessions - left.sessions);
    }
  },
  "form-pages": { parts: [sent({ page: "pagePath" })], shape: counted },
  "form-sources": { parts: [sent({ source: "sessionSource" })], shape: counted },
  "form-countries": { parts: [sent({ country: "country" })], shape: counted },
  "form-devices": { parts: [sent({ device: "deviceCategory" })], shape: counted },
  "landing-sources": { parts: [{ dimensions: { source: "sessionSource" }, metrics: ["sessions"] }] },
  "landing-pages": { parts: [{ dimensions: { page: "pagePath" }, metrics: ["views"] }] },
  "landing-forms": { parts: [sent({ form: "contentId" })], shape: counted },
  "landing-countries": { parts: [{ dimensions: { country: "country" }, metrics: ["sessions"] }] }
};

export type ReportRequest = { report: AnalyticsReportId | AnalyticsBreakdownId; from: string; to: string; filters: Array<[ReportFilter | RowFilter, string]> };
/** What Google answered. The reports that count forms also need its own number for each form and the zone its days are in. */
type GoogleAnswer = { report: AnalyticsReport; sent?: ReportRow[]; zone?: string };

/** The reader's own zone, for a website whose reports have none. */
export function readZone(value: unknown): string {
  if (value === undefined) return "UTC";
  try {
    if (typeof value === "string" && /^[A-Za-z]/.test(value)) return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    // Said below.
  }
  throw badQuery("Use a time zone such as Europe/Paris.");
}

const badQuery = (message: string) => new ApiError(400, "invalid_query", message);
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

export function readDay(value: unknown): number {
  const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time) || day(time) !== value) throw badQuery("Use calendar days such as 2026-01-31.");
  return time;
}

/** Google refuses days before August 2015, and every report also asks for the same number of days before `from`. */
export function readPeriod(query: Record<string, unknown>): { from: string; to: string } {
  const from = readDay(query.from);
  const to = readDay(query.to);
  if (to < from || to - from >= MAX_DAYS * DAY_MS || day(from) < "2018-01-01") throw badQuery("Choose a period of up to two years, from 2018 on.");
  return { from: day(from), to: day(to) };
}

/** Every name that reaches Google comes from a fixed list. Only the values to match are free text. */
export function readReportRequest(query: Record<string, unknown>): ReportRequest {
  const { report } = query;
  if (!isAnalyticsReport(report) && !isAnalyticsBreakdown(report)) throw badQuery("Choose a report.");
  const period = readPeriod(query);
  const about = isAnalyticsBreakdown(report) ? ANALYTICS_BREAKDOWNS[report].of : undefined;
  const raw = query.filter === undefined ? [] : [query.filter].flat();
  const filters = new Map<ReportFilter | RowFilter, string>();
  for (const item of raw) {
    const [, key, value] = /^([a-z]+):(.{1,500})$/u.exec(String(item)) ?? [];
    if (!key || !(isReportFilter(key) || key === about) || filters.has(key)) throw badQuery("Use each supported filter once.");
    filters.set(key, value);
  }
  if (about && !filters.has(about)) throw badQuery(`Choose one ${about === "form" ? "form" : "landing page"}.`);
  return { report, ...period, filters: [...filters] };
}

function readRows(query: Query, { rows = [] }: GoogleReport): ReportRow[] {
  const dimensions = Object.keys(query.dimensions);
  return rows.map(({ dimensionValues = [], metricValues = [] }) => ({
    ...Object.fromEntries(dimensions.map((key, index) => [key, dimensionValues[index]?.value === "(not set)" ? "" : dimensionValues[index]?.value ?? ""])),
    ...Object.fromEntries(query.metrics.map((key, index) => [key, Number(metricValues[index]?.value) || 0]))
  }));
}

const DAILY: Query = { dimensions: { date: "date" }, metrics: ["visitors", "sessions", "views", "engaged", "time"] };
const DAILY_EVENTS: Query = { dimensions: { date: "date", event: "eventName" }, metrics: ["count"], events: ["form_submit", "form_start", "click"] };

const eventCounts = (rows: ReportRow[], sessions: number): ReportRow => {
  const [submissions, starts, clicks] = DAILY_EVENTS.events!.map((name) => sum(rows.filter(({ event }) => event === name), "count"));
  return { submissions, submissionRate: share(submissions, sessions), starts, clicks };
};

/** Google leaves out days without visits, which would draw a line straight across them. */
function everyDay(visits: Map<string, ReportRow[]>, events: Map<string, ReportRow[]>, { from, to }: { from: string; to: string }): ReportRow[] {
  const empty = Object.fromEntries(DAILY.metrics.map((key) => [key, 0]));
  const result: ReportRow[] = [];
  for (let time = Date.parse(from); time <= Date.parse(to); time += DAY_MS) {
    const date = day(time);
    const code = date.replaceAll("-", "");
    const row: ReportRow = { ...empty, ...visits.get(code)?.[0], date };
    result.push({ ...row, ...eventCounts(events.get(code) ?? [], Number(row.sessions)) });
  }
  return result;
}

async function load(propertyId: string, { report, from, to, filters }: ReportRequest): Promise<GoogleAnswer> {
  const period = { from, to };
  const earlier = periodBefore(period);
  const names = { ...REPORT_FILTERS, ...ROW_FILTERS };
  const ask = (query: Query, range: { from: string; to: string }, limit: number) => {
    const conditions = [
      ...(query.events ? [{ filter: { fieldName: "eventName", inListFilter: { values: query.events } } }] : []),
      ...filters.map(([key, value]) => ({ filter: { fieldName: names[key], stringFilter: { value, caseSensitive: true } } }))
    ];
    const dimensions = Object.values(query.dimensions).map((name) => ({ name }));
    return {
      ...(dimensions.length && { dimensions }),
      metrics: query.metrics.map((key) => ({ name: metrics[key] })),
      ...(conditions.length && { dimensionFilter: { andGroup: { expressions: conditions } } }),
      dateRanges: [{ startDate: range.from, endDate: range.to }],
      ...(dimensions.length && { limit: String(limit), orderBys: [{ metric: { metricName: metrics[query.metrics[0]] }, desc: true }] })
    };
  };

  if (report === "overview") {
    // The period before ends where this one starts, so one request covers the days of both.
    const both = { from: earlier.from, to };
    // Visitors can return on another day, so a period's total isn't the sum of its days.
    const totals: Query = { ...DAILY, dimensions: {} };
    const forms = sent({ form: "contentId" });
    const [visits, events, total, previous, submitted] = await runReports(propertyId, [
      ask(DAILY, both, MAX_EVENT_ROWS), ask(DAILY_EVENTS, both, MAX_EVENT_ROWS), ask(totals, period, 1), ask(totals, earlier, 1), ask(forms, period, MAX_EVENT_ROWS)
    ]);
    const [byDay, eventsByDay] = [groupBy(readRows(DAILY, visits), "date"), groupBy(readRows(DAILY_EVENTS, events), "date")];
    const [rows, before] = [period, earlier].map((range) => everyDay(byDay, eventsByDay, range));
    const totalOf = (result: GoogleReport, days: ReportRow[]): ReportRow => {
      const row = readRows(totals, result)[0] ?? Object.fromEntries(DAILY.metrics.map((key) => [key, 0]));
      const submissions = sum(days, "submissions");
      return { ...row, submissions, submissionRate: share(submissions, Number(row.sessions)), starts: sum(days, "starts"), clicks: sum(days, "clicks") };
    };
    return {
      report: { report, from, to, rows, before, totals: totalOf(total, rows), previous: totalOf(previous, before) },
      sent: counted(readRows(forms, submitted)), zone: visits.metadata?.timeZone
    };
  }

  const { parts, shape = (rows: ReportRow[]) => rows, key, only = [], add = (rows: ReportRow[]) => rows } = reports[report];
  const limit = key ? MAX_EVENT_ROWS : MAX_ROWS;
  const results = await runReports(propertyId, [
    ...parts.map((part) => ask(part, period, limit)),
    // A row on this list can have been far down the one before, so that one is read further.
    ...parts.map((part) => ask(part, earlier, MAX_EVENT_ROWS)),
    ...only.map((part) => ask(part, period, MAX_EVENT_ROWS))
  ]);
  const read = [...parts, ...parts, ...only].map((part, index) => readRows(part, results[index]));
  // The page itself was viewed in every one of its visits. Google leaves the last slash off a landing page.
  const landing = report === "landing-pages" && filters.find(([filter]) => filter === "landing")?.[1];
  const path = (value: unknown) => String(value).replace(/(.)\/$/, "$1");
  const all = shape(...read.slice(0, parts.length)).filter(({ page }) => !landing || path(page) !== path(landing));
  const rows = add(all.slice(0, MAX_ROWS), ...read.slice(parts.length * 2));
  const name = (row: ReportRow) => JSON.stringify((key ? [key] : Object.keys(parts[0].dimensions)).map((column) => row[column]));
  const past = new Map(shape(...read.slice(parts.length, parts.length * 2)).map((row) => [name(row), row]));
  const more = parts.some((_, index) => (results[index].rowCount ?? 0) > read[index].length) || all.length > MAX_ROWS;
  return {
    report: { report, from, to, rows, before: rows.map((row) => past.get(name(row)) ?? {}), ...(more && { more }) },
    ...(report === "submissions" && { sent: all, zone: results[0].metadata?.timeZone })
  };
}

/** An agency's administrator chooses it, because the shared account can read every client's reports. */
export const reportProperty = () => currentSite()?.config?.analytics?.propertyId ?? workspaceEnv("GA4_PROPERTY_ID")?.trim();

const cache = new Map<string, { report: Promise<GoogleAnswer>; until: number }>();

export function requireProperty(): string {
  const propertyId = reportProperty();
  if (!propertyId || !/^\d{1,20}$/.test(propertyId)) throw notConnected();
  return propertyId;
}

async function readGoogle(request: ReportRequest): Promise<GoogleAnswer> {
  const propertyId = requireProperty();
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

/** A filter is about the visitor, and a submission doesn't say who sent it, from where or on which page. */
const countsForms = ({ filters, report }: ReportRequest): boolean => !filters.length && (report === "overview" || report === "submissions");

const received = (counts: SubmissionCount[]) => counts.reduce((sum, { count, spam }) => spam ? sum : sum + count, 0);

function tally(counts: SubmissionCount[]): FormTally {
  const result = emptyTally();
  for (const { analytics, count, spam } of counts) {
    if (!spam) result[isFormRecording(analytics) ? analytics : "untold"] += count;
    else {
      result.spam += count;
      if (analytics === "recorded") result.spamRecorded += count;
    }
  }
  return result;
}

const daysOf = ({ from, to }: { from: string; to: string }): ReportRow[] =>
  Array.from({ length: (Date.parse(to) - Date.parse(from)) / DAY_MS + 1 }, (_, index) => ({ date: day(Date.parse(from) + index * DAY_MS) }));

/** Puts the platform's own count where Google's was. The submission rate stays Google's, because its visits leave out the same people. */
function withForms({ report, from, to }: ReportRequest, counts: SubmissionCount[], zone: string, google?: GoogleAnswer): AnalyticsReport {
  const seen = google?.report;
  const [past, now] = [counts.filter((count) => count.day < from), counts.filter((count) => count.day >= from)];
  const names = new Set([...now.map(({ form }) => form), ...google?.sent?.map(({ form }) => String(form)) ?? []]);
  const byForm = Object.fromEntries([...names].map((form): [string, FormCheck] => [form, checkForm(
    tally(now.filter((count) => count.form === form)),
    google && Number(google.sent?.find((row) => row.form === form)?.submissions ?? 0)
  )]));
  const total = addChecks(Object.values(byForm));
  if (google) total.provider ??= 0;
  const base = { report, from, to, forms: { total, byForm, zone } };

  if (report === "overview") {
    const daily = (rows: ReportRow[], some: SubmissionCount[]) => rows.map((row) => ({ ...row, submissions: received(some.filter((count) => count.day === row.date)) }));
    return {
      ...base, rows: daily(seen?.rows ?? daysOf({ from, to }), now), before: daily(seen?.before ?? daysOf(periodBefore({ from, to })), past),
      totals: { ...seen?.totals, submissions: total.submissions }, previous: { ...seen?.previous, submissions: received(past) }
    };
  }

  const lines = [...names].map((form) => {
    const index = seen?.rows.findIndex((row) => row.form === form) ?? -1;
    const before = seen?.before?.[index];
    const { provider, spam, submissions } = byForm[form];
    return {
      row: { ...seen?.rows[index], form, submissions, ...(provider !== undefined && { provider, missed: missedBy(byForm[form]) }), spam },
      before: { ...before, ...(before?.submissions !== undefined && { provider: before.submissions }), submissions: received(past.filter((count) => count.form === form)) }
    };
  }).sort((left, right) => right.row.submissions - left.row.submissions).slice(0, MAX_ROWS);
  return { ...base, rows: lines.map(({ row }) => row), before: lines.map(({ before }) => before), ...(seen?.more && { more: true }) };
}

/** `zone` is the reader's, for a website whose reports have none. */
export async function readReport(request: ReportRequest, zone = "UTC"): Promise<AnalyticsReport> {
  if (!countsForms(request)) return (await readGoogle(request)).report;
  let refusal: ApiError | undefined;
  const google = await readGoogle(request).catch((error: unknown) => {
    if (!(error instanceof ApiError)) throw error;
    refusal = error;
  }) ?? undefined;
  // Read each time: marking spam or deleting a message changes the number at once.
  const days = google?.zone ?? zone;
  const counts = await countSubmissions(periodBefore(request).from, request.to, days);
  if (counts) return { ...withForms(request, counts, days, google), ...(refusal && { unavailable: refusal.code }) };
  if (!google) throw refusal;
  return google.report;
}
