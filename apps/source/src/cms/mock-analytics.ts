import { ApiRequestError } from "@three-acts/sdk";
import { ANALYTICS_REPORTS, SCROLL_DEPTHS, type AnalyticsReport, type AnalyticsReportId, type ReportRow } from "@three-acts/sdk/analytics";
import type { CmsAnalyticsAdapter, ReportFilters } from "./analytics";
import { mockSetting } from "./mock-faults";

/** Mock-only switch (sessionStorage): `empty`, or the API's code for a refusal, such as `analytics_not_connected`. */
const MOCK_ANALYTICS_KEY = "three-acts:mock-analytics";
const DAY_MS = 86_400_000;

/** Always the same number from 0 to 1 for the same text, so a reload shows the same visits. */
function chance(text: string): number {
  let hash = 2166136261;
  for (const letter of text) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}

/** Each value's share of all visits. */
const shares: Record<keyof ReportFilters, Array<[value: string, share: number]>> = {
  page: [["/", 0.31], ["/shop", 0.17], ["/shop/oak-side-table", 0.09], ["/about", 0.08], ["/blog", 0.07], ["/contact", 0.06], ["/blog/case-study-specialty-coffee", 0.05], ["/faq", 0.05], ["/fr", 0.04], ["/shop/linen-throw", 0.04], ["/fr/shop", 0.02], ["/privacy", 0.02]],
  source: [["google", 0.44], ["(direct)", 0.24], ["instagram.com", 0.13], ["newsletter", 0.08], ["bing", 0.05], ["pinterest.com", 0.04], ["designhunter.example", 0.02]],
  country: [["South Africa", 0.52], ["United Kingdom", 0.14], ["France", 0.12], ["United States", 0.09], ["Germany", 0.05], ["Netherlands", 0.04], ["Namibia", 0.03], ["", 0.01]],
  device: [["mobile", 0.61], ["desktop", 0.35], ["tablet", 0.04]],
  language: [["English", 0.71], ["French", 0.14], ["Afrikaans", 0.06], ["German", 0.05], ["Dutch", 0.04]]
};
const mediums: Record<string, string> = { google: "organic", bing: "organic", "(direct)": "(none)", newsletter: "email" };

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const round = (value: number) => Math.max(0, Math.round(value));

function visitorsOn(date: string): number {
  const time = Date.parse(date);
  const weekday = new Date(time).getUTCDay();
  const season = 1 + 0.18 * Math.sin(time / DAY_MS / 17);
  return (weekday === 0 || weekday === 6 ? 118 : 172) * season * (0.86 + chance(date) * 0.3);
}

function measures(visitors: number, seed: string): ReportRow {
  return { visitors: round(visitors), sessions: round(visitors * 1.24), views: round(visitors * 3.1), engaged: visitors ? 0.44 + chance(seed) * 0.28 : 0, time: visitors ? round(48 + chance(`${seed} time`) * 150) : 0 };
}

const reportRows: Record<Exclude<AnalyticsReportId, "overview">, (visitors: number, rows: typeof shares) => ReportRow[]> = {
  pages: (visitors, { page }) => page.map(([value, share]) => ({ page: value, ...measures(visitors * share, value), visitors: round(visitors * share * 1.9) })),
  sources: (visitors, { source }) => source.map(([value, share]) => ({ source: value, medium: mediums[value] ?? "referral", ...measures(visitors * share, value) })),
  countries: (visitors, { country }) => country.map(([value, share]) => ({ country: value, ...measures(visitors * share, value) })),
  devices: (visitors, { device }) => device.map(([value, share]) => ({ device: value, ...measures(visitors * share, value) })),
  languages: (visitors, { language }) => language.map(([value, share]) => ({ language: value, ...measures(visitors * share, value) })),
  clicks: (visitors, { page }) => ([
    ["Shop now", "/shop", "/"], ["Add to cart", "", "/shop/oak-side-table"], ["Contact us", "/contact", "/about"], ["Instagram", "https://instagram.com/cedarhouse", "/"],
    ["Read the case study", "/blog/case-study-specialty-coffee", "/blog"], ["Send message", "", "/contact"], ["View all products", "/shop", "/shop/linen-throw"]
  ] as const).flatMap(([text, link, on], index) => page.some(([value]) => value === on)
    ? [{ text, link, page: on, clicks: round(visitors * 0.21 / (index + 1)), visitors: round(visitors * 0.18 / (index + 1)) }] : []),
  scroll: (visitors, { page }) => page.map(([value, share]) => {
    const drop = 0.72 + chance(`${value} scroll`) * 0.22;
    return { page: value, views: round(visitors * share * 3.1), ...Object.fromEntries(SCROLL_DEPTHS.map((depth, index) => [`depth${depth}`, drop ** (index * 1.4 + 0.5)])) };
  }),
  forms: (visitors) => ([["contact", 0.05, 0.62], ["newsletter", 0.09, 0.81], ["trade-enquiry", 0.012, 0.44]] as const)
    .map(([form, share, completed]) => ({ form, starts: round(visitors * share), submits: round(visitors * share * completed), completed }))
};

export const mockAnalytics: CmsAnalyticsAdapter = {
  async report({ report, from, to, filters }) {
    await new Promise((resolve) => setTimeout(resolve, 280));
    const mode = mockSetting(MOCK_ANALYTICS_KEY);
    if (mode && mode !== "empty") throw new ApiRequestError("api", mode, "The reports couldn’t be read.", 502);

    const kept = { ...shares };
    let share = mode === "empty" ? 0 : 1;
    for (const [key, value] of Object.entries(filters) as Array<[keyof ReportFilters, string]>) {
      kept[key] = shares[key].filter(([name]) => name === value).map(([name]) => [name, 1]);
      share *= shares[key].find(([name]) => name === value)?.[1] ?? 0;
    }
    const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
    const days = (start: number) => Array.from({ length }, (_, index) => dayOf(start + index * DAY_MS));
    // People come back on other days, so a period has fewer visitors than its days added up.
    const total = (dates: string[]) => dates.reduce((sum, date) => sum + visitorsOn(date), 0) * share * (length > 1 ? 0.78 : 1);
    const dates = days(Date.parse(from));
    const base = { report, from, to };
    const shown = (rows: ReportRow[]) => rows.map((row) => Object.fromEntries(ANALYTICS_REPORTS[report].columns.map(({ key }) => [key, row[key]])));
    if (report !== "overview") return { ...base, rows: share ? shown(reportRows[report](total(dates), kept)) : [] } satisfies AnalyticsReport;
    return {
      ...base,
      rows: dates.map((date) => ({ date, ...measures(visitorsOn(date) * share, date) })),
      totals: measures(total(dates), `${from}${to}`),
      previous: measures(total(days(Date.parse(from) - length * DAY_MS)) * 0.93, `before ${from}${to}`)
    } satisfies AnalyticsReport;
  }
};
