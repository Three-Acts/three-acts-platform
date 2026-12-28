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
export type ReportColumn = { key: string; label: string; format: ReportFormat };

/** Values a report can be narrowed to, and the provider's name for each. */
export const REPORT_FILTERS = {
  page: "pagePath",
  source: "sessionSource",
  country: "country",
  device: "deviceCategory",
  language: "language"
} as const;
export type ReportFilter = keyof typeof REPORT_FILTERS;

const text = (key: string, label: string): ReportColumn => ({ key, label, format: "text" });
const number = (key: string, label: string): ReportColumn => ({ key, label, format: "number" });
const visitors = number("visitors", "Visitors");
const sessions = number("sessions", "Sessions");
const views = number("views", "Views");
const engaged: ReportColumn = { key: "engaged", label: "Engaged", format: "percent" };
const time: ReportColumn = { key: "time", label: "Average time", format: "duration" };

type Report = { label: string; columns: readonly ReportColumn[] };

/** The first text column names the row. Everything after it can be sorted. */
export const ANALYTICS_REPORTS = {
  overview: { label: "Overview", columns: [text("date", "Date"), visitors, sessions, views, engaged, time] },
  pages: { label: "Pages", columns: [text("page", "Page"), views, visitors, engaged, time] },
  sources: { label: "Sources", columns: [text("source", "Source"), text("medium", "Type"), sessions, visitors, engaged, time] },
  countries: { label: "Countries", columns: [text("country", "Country"), visitors, sessions, engaged, time] },
  devices: { label: "Devices", columns: [text("device", "Device"), visitors, sessions, engaged, time] },
  languages: { label: "Languages", columns: [text("language", "Browser language"), visitors, sessions, engaged, time] },
  clicks: { label: "Clicks", columns: [text("text", "Link or button"), text("link", "Goes to"), text("page", "On page"), number("clicks", "Clicks"), visitors] },
  scroll: { label: "Scroll depth", columns: [text("page", "Page"), views, ...SCROLL_DEPTHS.map((depth): ReportColumn => ({ key: `depth${depth}`, label: `${depth}%`, format: "percent" }))] },
  forms: { label: "Forms", columns: [text("form", "Form"), number("starts", "Started"), number("submits", "Sent"), { key: "completed", label: "Completed", format: "percent" }] }
} as const satisfies Record<string, Report>;
export type AnalyticsReportId = keyof typeof ANALYTICS_REPORTS;

export type ReportRow = Record<string, string | number>;

export type AnalyticsReport = {
  report: AnalyticsReportId;
  /** Inclusive calendar days, in the reporting property's time zone. */
  from: string;
  to: string;
  rows: ReportRow[];
  /** Only the overview has totals, with those of the same number of days before it. */
  totals?: ReportRow;
  previous?: ReportRow;
  /** The provider had more rows than one report returns. */
  more?: boolean;
};

export function isAnalyticsReport(value: unknown): value is AnalyticsReportId {
  return typeof value === "string" && Object.hasOwn(ANALYTICS_REPORTS, value);
}

export function isReportFilter(value: string): value is ReportFilter {
  return Object.hasOwn(REPORT_FILTERS, value);
}
