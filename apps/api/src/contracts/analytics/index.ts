/** What every website records, and the reports Source shows from it. */

export type AnalyticsEvent = { name: string; label: string; when: string };

/** Sent by every website, with no setup in the provider. */
export const ANALYTICS_EVENTS = [
  { name: "page_view", label: "Page view", when: "A page opens." },
  { name: "scroll", label: "Scroll", when: "A visitor first reaches 25%, 50%, 75% and 90% of a page." },
  { name: "click", label: "Click", when: "A visitor follows a link or presses a button." },
  { name: "form_start", label: "Form start", when: "A visitor first types in a form." },
  { name: "form_submit", label: "Form submit", when: "A form is sent and accepted." },
  { name: "contact_submitted", label: "Contact submitted", when: "The contact form is sent and accepted." },
  { name: "enquiry_submitted", label: "Enquiry submitted", when: "An enquiry form is sent and accepted." },
  { name: "newsletter_signup_requested", label: "Newsletter signup requested", when: "Someone asks to join the newsletter." }
] as const satisfies readonly AnalyticsEvent[];

export const SCROLL_DEPTHS = [25, 50, 75, 90] as const;

export type ReportFormat = "text" | "number" | "percent" | "duration";
/** A column that starts out `hidden` shows once someone adds it. */
export type ReportColumn = { key: string; label: string; format: ReportFormat; hidden?: true };

/** Values a report can be narrowed to, and the provider's name for each. */
export const REPORT_FILTERS = {
  page: "pagePath",
  source: "sessionSource",
  country: "country",
  device: "deviceCategory",
  language: "language"
} as const;
export type ReportFilter = keyof typeof REPORT_FILTERS;

/** The one row a breakdown is about, and the provider's name for it. */
export const ROW_FILTERS = { form: "contentId", landing: "landingPage" } as const;
export type RowFilter = keyof typeof ROW_FILTERS;

const text = (key: string, label: string): ReportColumn => ({ key, label, format: "text" });
const number = (key: string, label: string): ReportColumn => ({ key, label, format: "number" });
const visitors = number("visitors", "Visitors");
const sessions = number("sessions", "Sessions");
const views = number("views", "Views");
const engaged: ReportColumn = { key: "engaged", label: "Engaged", format: "percent" };
const time: ReportColumn = { key: "time", label: "Average time", format: "duration" };
const submissions = number("submissions", "Submissions");
const submissionRate: ReportColumn = { key: "submissionRate", label: "Submission rate", format: "percent" };
const hidden = (column: ReportColumn): ReportColumn => ({ ...column, hidden: true });

type Report = { label: string; columns: readonly ReportColumn[] };

/** The first text column names the row. Everything after it can be sorted. */
export const ANALYTICS_REPORTS = {
  overview: { label: "Overview", columns: [text("date", "Date"), visitors, sessions, views, engaged, time, submissions, hidden(submissionRate), hidden(number("starts", "Forms started")), hidden(number("clicks", "Clicks"))] },
  pages: { label: "Pages", columns: [text("page", "Page"), views, visitors, engaged, time] },
  sources: { label: "Sources", columns: [text("source", "Source"), text("medium", "Type"), sessions, visitors, engaged, time] },
  countries: { label: "Countries", columns: [text("country", "Country"), visitors, sessions, engaged, time] },
  devices: { label: "Devices", columns: [text("device", "Device"), visitors, sessions, engaged, time] },
  languages: { label: "Languages", columns: [text("language", "Browser language"), visitors, sessions, engaged, time] },
  clicks: { label: "Clicks", columns: [text("text", "Link or button"), text("link", "Goes to"), text("page", "On page"), number("clicks", "Clicks"), visitors] },
  scroll: { label: "Scroll depth", columns: [text("page", "Page"), views, ...SCROLL_DEPTHS.map((depth): ReportColumn => ({ key: `depth${depth}`, label: `${depth}%`, format: "percent" }))] },
  submissions: {
    label: "Submissions",
    columns: [
      text("form", "Form"), submissions, { key: "completed", label: "Completed", format: "percent" },
      text("topPage", "Top page"), text("topSource", "Top source"), text("topCountry", "Top country"), hidden(number("starts", "Started"))
    ]
  },
  // Every session came from one of the five sources, so those columns add up to Sessions.
  landing: {
    label: "Landing pages",
    columns: [
      text("landing", "Landing page"), sessions, number("search", "Search"), number("direct", "Direct"), number("links", "Links"), number("email", "Email"),
      number("ai", "AI chat"), submissionRate, hidden(submissions), hidden(engaged), hidden(time)
    ]
  }
} as const satisfies Record<string, Report>;
export type AnalyticsReportId = keyof typeof ANALYTICS_REPORTS;

const source = text("source", "Source");
const country = text("country", "Country");

/** Short lists about one row of a report, most first. */
export const ANALYTICS_BREAKDOWNS = {
  "form-pages": { label: "Pages", of: "form", columns: [text("page", "Page"), submissions] },
  "form-sources": { label: "Sources", of: "form", columns: [source, submissions] },
  "form-countries": { label: "Countries", of: "form", columns: [country, submissions] },
  "form-devices": { label: "Devices", of: "form", columns: [text("device", "Device"), submissions] },
  "landing-sources": { label: "Sources", of: "landing", columns: [source, sessions] },
  "landing-pages": { label: "Also viewed", of: "landing", columns: [text("page", "Page"), views] },
  "landing-forms": { label: "Forms sent", of: "landing", columns: [text("form", "Form"), submissions] },
  "landing-countries": { label: "Countries", of: "landing", columns: [country, sessions] }
} as const satisfies Record<string, Report & { of: RowFilter }>;
export type AnalyticsBreakdownId = keyof typeof ANALYTICS_BREAKDOWNS;

export type ReportRow = Record<string, string | number>;

export type AnalyticsReport = {
  report: AnalyticsReportId | AnalyticsBreakdownId;
  /** Inclusive calendar days, in the reporting property's time zone. */
  from: string;
  to: string;
  rows: ReportRow[];
  /** The same rows in the same number of days before `from`, in the order of `rows`. An empty one had nothing then. */
  before?: ReportRow[];
  /** Only the overview has totals, with those of the days before it. */
  totals?: ReportRow;
  previous?: ReportRow;
  /** The provider had more rows than one report returns. */
  more?: boolean;
};

export function isAnalyticsReport(value: unknown): value is AnalyticsReportId {
  return typeof value === "string" && Object.hasOwn(ANALYTICS_REPORTS, value);
}

export function isAnalyticsBreakdown(value: unknown): value is AnalyticsBreakdownId {
  return typeof value === "string" && Object.hasOwn(ANALYTICS_BREAKDOWNS, value);
}

export function isReportFilter(value: string): value is ReportFilter {
  return Object.hasOwn(REPORT_FILTERS, value);
}

const DAY_MS = 86_400_000;
const calendarDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The same number of days, ending the day before `from`. */
export function periodBefore({ from, to }: { from: string; to: string }): { from: string; to: string } {
  const start = Date.parse(from);
  return { from: calendarDay(start - (Date.parse(to) - start) - DAY_MS), to: calendarDay(start - DAY_MS) };
}

export type TrafficKind = "search" | "direct" | "links" | "email" | "ai";

const AI_CHATS = ["chatgpt.com", "openai.com", "gemini.google.com", "bard.google.com", "claude.ai", "perplexity.ai", "perplexity", "copilot.microsoft.com", "copilot.com", "grok.com", "deepseek.com", "meta.ai", "mistral.ai"];
const SEARCH_ENGINES = /^(?:google|bing|yahoo|duckduckgo|ecosia\.org|baidu|yandex|brave|qwant\.com|startpage\.com)$/;

/** Where a visit came from, in the five kinds the reports count. The provider's own AI label misses several chats, so their addresses count too. */
export function trafficKind(source: string, medium: string): TrafficKind {
  const [from, by] = [source.toLowerCase(), medium.toLowerCase()];
  if (by === "ai-assistant" || AI_CHATS.some((host) => from === host || from.endsWith(`.${host}`))) return "ai";
  if (/^e-?mail$/.test(by) || from === "email" || from === "newsletter") return "email";
  if (by === "organic" || (/^(?:cpc|ppc|paidsearch|paid)$/.test(by) && SEARCH_ENGINES.test(from))) return "search";
  if (from === "(direct)" || (!from && (!by || by === "(none)"))) return "direct";
  return "links";
}

/** A note on a day, or on several, of the website's reports. */
export type ChartAnnotation = {
  id: string;
  title: string;
  description: string;
  /** Inclusive calendar days. A note on one day has no `to`. */
  from: string;
  to?: string;
  /** The provider added it itself, so nobody can change or delete it. */
  fixed?: true;
};
export type ChartAnnotationInput = Pick<ChartAnnotation, "title" | "from"> & Partial<Pick<ChartAnnotation, "description" | "to">>;
/** What Google Analytics itself accepts. */
export const ANNOTATION_LIMITS = { title: 60, description: 150 } as const;
