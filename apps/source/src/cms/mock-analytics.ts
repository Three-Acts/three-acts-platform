import { ApiRequestError } from "@three-acts/sdk";
import { addChecks, ANALYTICS_BREAKDOWNS, ANALYTICS_REPORTS, checkForm, emptyTally, isAnalyticsBreakdown, missedBy, periodBefore, SCROLL_DEPTHS, trafficKind, type AnalyticsBreakdownId, type AnalyticsReport, type AnalyticsReportId, type ChartAnnotation, type FormTally, type ReportFilter, type ReportRow } from "@three-acts/sdk/analytics";
import type { CmsAnalyticsAdapter } from "./analytics";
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
const shares: Record<ReportFilter, Array<[value: string, share: number]>> = {
  page: [["/", 0.31], ["/shop", 0.17], ["/shop/oak-side-table", 0.09], ["/about", 0.08], ["/blog", 0.07], ["/contact", 0.06], ["/blog/case-study-specialty-coffee", 0.05], ["/faq", 0.05], ["/fr", 0.04], ["/shop/linen-throw", 0.04], ["/fr/shop", 0.02], ["/privacy", 0.02]],
  source: [["google", 0.43], ["(direct)", 0.24], ["instagram.com", 0.13], ["newsletter", 0.08], ["bing", 0.05], ["pinterest.com", 0.035], ["chatgpt.com", 0.012], ["gemini.google.com", 0.006], ["perplexity.ai", 0.005], ["designhunter.example", 0.005], ["claude.ai", 0.004], ["grok.com", 0.003]],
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

const FORMS = [["newsletter", 0.05, 0.81], ["contact", 0.027, 0.62], ["trade-enquiry", 0.006, 0.44]] as const;
const sent = (visitors: number) => round(visitors * FORMS.reduce((sum, [, share, completed]) => sum + share * completed, 0));
const top = (report: AnalyticsBreakdownId, rows: typeof shares, form: string) => Object.values(breakdownRows(report, 1000, rows, form)[0] ?? {})[0] ?? "";

const reportRows: Record<Exclude<AnalyticsReportId, "overview">, (visitors: number, rows: typeof shares, period: string) => ReportRow[]> = {
  pages: (visitors, { page }, period) => page.map(([value, share]) => ({ page: value, ...measures(visitors * share, value + period), visitors: round(visitors * share * 1.9) })),
  sources: (visitors, { source }, period) => source.map(([value, share]) => ({ source: value, medium: mediums[value] ?? "referral", ...measures(visitors * share, value + period) })),
  countries: (visitors, { country }, period) => country.map(([value, share]) => ({ country: value, ...measures(visitors * share, value + period) })),
  devices: (visitors, { device }, period) => device.map(([value, share]) => ({ device: value, ...measures(visitors * share, value + period) })),
  languages: (visitors, { language }, period) => language.map(([value, share]) => ({ language: value, ...measures(visitors * share, value + period) })),
  clicks: (visitors, { page }) => ([
    ["Shop now", "/shop", "/"], ["Add to cart", "", "/shop/oak-side-table"], ["Contact us", "/contact", "/about"], ["Instagram", "https://instagram.com/cedarhouse", "/"],
    ["Read the case study", "/blog/case-study-specialty-coffee", "/blog"], ["Send message", "", "/contact"], ["View all products", "/shop", "/shop/linen-throw"]
  ] as const).flatMap(([text, link, on], index) => page.some(([value]) => value === on)
    ? [{ text, link, page: on, clicks: round(visitors * 0.21 / (index + 1)), visitors: round(visitors * 0.18 / (index + 1)) }] : []),
  scroll: (visitors, { page }, period) => page.map(([value, share]) => {
    const drop = 0.72 + chance(`${value} scroll ${period}`) * 0.22;
    return { page: value, views: round(visitors * share * 3.1), ...Object.fromEntries(SCROLL_DEPTHS.map((depth, index) => [`depth${depth}`, drop ** (index * 1.4 + 0.5)])) };
  }),
  submissions: (visitors, rows, period) => FORMS.map(([form, share, rate]) => {
    const starts = round(visitors * share);
    const submissions = Math.min(starts, round(starts * rate * (0.94 + chance(form + period) * 0.12)));
    return {
      form, submissions, completed: starts ? submissions / starts : 0, topPage: top("form-pages", rows, form),
      topSource: top("form-sources", rows, form), topCountry: top("form-countries", rows, form), starts
    };
  }),
  landing: (visitors, { page, source }, period) => page.map(([landing, share]) => {
    const from = { search: 0, direct: 0, links: 0, email: 0, ai: 0 };
    for (const [name, part] of source) from[trafficKind(name, mediums[name] ?? "referral")] += round(visitors * 1.24 * share * part * (0.4 + chance(landing + name + period) * 1.2));
    const sessions = Object.values(from).reduce((sum, count) => sum + count, 0);
    const submissions = Math.min(sessions, round(sessions * (0.02 + chance(`${landing} form`) * 0.09)));
    const { engaged, time } = measures(sessions, landing + period);
    return { landing, sessions, ...from, submissionRate: sessions ? submissions / sessions : 0, submissions, engaged, time };
  })
};

/** Shares out one row's count over a breakdown's names. */
function breakdownRows(report: AnalyticsBreakdownId, total: number, rows: typeof shares, about: string): ReportRow[] {
  const [{ key }, { key: measure }] = ANALYTICS_BREAKDOWNS[report].columns;
  const names: Array<[string, number]> = key === "form" ? FORMS.map(([form, share]) => [form, share]) : rows[key as ReportFilter];
  const weighed = names.filter(([name]) => name !== about)
    // The contact form is mostly on its own page.
    .map(([name, share]) => [name, (name === `/${about}` ? 1 : share) * (0.6 + chance(about + name) * 0.8)] as const);
  const whole = weighed.reduce((sum, [, share]) => sum + share, 0) || 1;
  const listed: ReportRow[] = weighed.map(([name, share]) => ({ [key]: name, [measure]: round(total * share / whole) })).sort((left, right) => Number(right[measure]) - Number(left[measure]));
  // What rounding lost or gained goes to the first, so the list adds up to its total.
  if (listed[0]) listed[0][measure] = listed.slice(1).reduce((rest, row) => rest - Number(row[measure]), round(total));
  return listed.filter((row) => row[measure]);
}

let nextAnnotation = 4;
/** On days near today, so the sample chart always shows some. */
let annotations: ChartAnnotation[] | undefined;
const sampleAnnotations = (): ChartAnnotation[] => {
  const daysAgo = (days: number) => dayOf(Date.now() - days * DAY_MS);
  return [
    { id: "1", title: "New homepage", description: "New hero and a shorter page, with the shop near the top.", from: daysAgo(20) },
    { id: "2", title: "Shorter contact form", description: "Phone number and company are gone.", from: daysAgo(12) },
    { id: "3", title: "Winter sale", description: "Banner on the homepage and sale prices in the shop.", from: daysAgo(6), to: daysAgo(3) }
  ];
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 280));

function requireConnection(): string {
  const mode = mockSetting(MOCK_ANALYTICS_KEY);
  if (mode && mode !== "empty") throw new ApiRequestError("api", mode, "The reports couldn’t be read.", 502);
  return mode;
}

/** The platform's own count for a form the provider counted `provider` times. */
function keptBy(form: string, provider: number, seed: string): FormTally {
  const part = (name: string, share: number) => round(provider * share * (0.6 + chance(`${form} ${name} ${seed}`) * 0.8));
  return {
    ...emptyTally(), recorded: provider, refused: part("refused", 0.09), unanswered: part("unanswered", 0.12), blocked: part("blocked", 0.06),
    unrecorded: form === "newsletter" ? part("unrecorded", 0.05) : 0, untold: part("untold", 0.02), spam: form === "contact" ? part("spam", 0.16) : 0
  };
}

/** Shares a period's count out over its days, so that they add up to it. */
function spread(total: number, dates: string[]): number[] {
  const weights = dates.map(visitorsOn);
  const whole = weights.reduce((sum, weight) => sum + weight, 0);
  let passed = 0;
  return weights.map((weight) => {
    const before = Math.round(total * passed / whole);
    passed += weight;
    return Math.round(total * passed / whole) - before;
  });
}

/** Puts the platform's own count where the provider's was, as the API does. */
function withForms(answer: AnalyticsReport, sent: ReportRow[], sentBefore: ReportRow[], unavailable?: string): AnalyticsReport {
  const checksOf = (rows: ReportRow[], seed: string) => new Map(rows.map((row) => {
    const provider = Number(row.submissions);
    return [String(row.form), checkForm(keptBy(String(row.form), provider, seed), unavailable ? undefined : provider)] as const;
  }));
  const [now, then] = [checksOf(sent, answer.from), checksOf(sentBefore, periodBefore(answer).from)];
  const [total, earlier] = [now, then].map((checks) => addChecks([...checks.values()]));
  const base = { report: answer.report, from: answer.from, to: answer.to, forms: { total, byForm: Object.fromEntries(now), zone: "Africa/Johannesburg" }, ...(unavailable && { unavailable }) };
  if (answer.report === "submissions") {
    const line = (row: ReportRow, checks: typeof now): ReportRow => {
      const check = checks.get(String(row.form))!;
      const { provider, spam, submissions } = check;
      return { ...(unavailable ? { form: row.form } : row), submissions, ...(provider !== undefined && { provider, missed: missedBy(check) }), spam };
    };
    return { ...base, rows: sent.map((row) => line(row, now)), before: sentBefore.map((row) => line(row, then)) };
  }
  const daily = (rows: ReportRow[], count: number) => {
    const counts = spread(count, rows.map(({ date }) => String(date)));
    return rows.map((row, index) => ({ ...(unavailable ? { date: row.date } : row), submissions: counts[index] }));
  };
  return {
    ...base, rows: daily(answer.rows, total.submissions), before: daily(answer.before!, earlier.submissions),
    totals: { ...(!unavailable && answer.totals), submissions: total.submissions }, previous: { ...(!unavailable && answer.previous), submissions: earlier.submissions }
  };
}

export const mockAnalytics: CmsAnalyticsAdapter = {
  async report({ report, from, to, filters: { form, landing, ...filters } }) {
    await wait();
    const counted = (report === "overview" || report === "submissions") && !Object.keys(filters).length;
    // The platform's own count doesn't need the provider.
    const unavailable = counted ? mockSetting(MOCK_ANALYTICS_KEY).replace("empty", "") || undefined : undefined;
    const mode = unavailable ? "" : requireConnection();
    const kept = { ...shares };
    let share = mode === "empty" ? 0 : 1;
    for (const [key, value] of Object.entries(filters) as Array<[ReportFilter, string]>) {
      kept[key] = shares[key].filter(([name]) => name === value).map(([name]) => [name, 1]);
      share *= shares[key].find(([name]) => name === value)?.[1] ?? 0;
    }
    const earlier = periodBefore({ from, to });
    const days = (period: { from: string; to: string }) =>
      Array.from({ length: Math.round((Date.parse(period.to) - Date.parse(period.from)) / DAY_MS) + 1 }, (_, index) => dayOf(Date.parse(period.from) + index * DAY_MS));
    // People come back on other days, so a period has fewer visitors than its days added up.
    const total = (dates: string[]) => dates.reduce((sum, date) => sum + visitorsOn(date), 0) * share * (dates.length > 1 ? 0.78 : 1);
    const base = { report, from, to };
    const now = total(days({ from, to }));
    const then = total(days(earlier)) * 0.93;

    if (isAnalyticsBreakdown(report)) {
      const about = form ?? landing ?? "";
      const row = reportRows[form ? "submissions" : "landing"](now, kept, from).find((item) => item.form === about || item.landing === about);
      const count = Number(row?.[report === "landing-forms" || form ? "submissions" : "sessions"] ?? 0) * (report === "landing-pages" ? 1.8 : 1);
      return { ...base, rows: breakdownRows(report, count, kept, about) } satisfies AnalyticsReport;
    }

    if (report !== "overview") {
      const { columns } = ANALYTICS_REPORTS[report];
      const shown = (row: ReportRow) => Object.fromEntries(columns.map(({ key }) => [key, row[key]]));
      const name = (row: ReportRow) => columns.filter(({ format, key }) => format === "text" && !key.startsWith("top")).map(({ key }) => row[key]).join();
      const rows = share ? reportRows[report](now, kept, from) : [];
      // The newest and smallest rows had nothing to compare with.
      const past = new Map(reportRows[report](then, kept, earlier.from).filter((row) => row.source !== "grok.com" && row.landing !== "/privacy").map((row) => [name(row), row]));
      const before = rows.map((row) => past.has(name(row)) ? shown(past.get(name(row))!) : {});
      if (counted && share) return withForms(base as AnalyticsReport, rows, before, unavailable);
      return { ...base, rows: rows.map(shown), before } satisfies AnalyticsReport;
    }

    const withEvents = (row: ReportRow): ReportRow => {
      const submissions = sent(Number(row.visitors));
      return { ...row, submissions, submissionRate: Number(row.sessions) ? submissions / Number(row.sessions) : 0, starts: round(submissions * 1.4), clicks: round(Number(row.views) * 0.23) };
    };
    const daily = (period: { from: string; to: string }) => days(period).map((date) => withEvents({ date, ...measures(visitorsOn(date) * share, date) }));
    const answer = {
      ...base,
      rows: daily({ from, to }),
      before: daily(earlier),
      totals: withEvents(measures(now, `${from}${to}`)),
      previous: withEvents(measures(then, `before ${from}${to}`))
    } satisfies AnalyticsReport;
    return counted && share ? withForms(answer, reportRows.submissions(now, kept, from), reportRows.submissions(then, kept, earlier.from), unavailable) : answer;
  },

  async property() {
    await wait();
    requireConnection();
    return { id: "412345678", name: "Journal" };
  },

  async annotations({ from, to }) {
    await wait();
    if (requireConnection() === "empty") return [];
    annotations ??= sampleAnnotations();
    return annotations.filter((annotation) => annotation.from <= to && (annotation.to ?? annotation.from) >= from);
  },

  async saveAnnotation({ title, description = "", from, to }, id) {
    await wait();
    requireConnection();
    const saved: ChartAnnotation = { id: id ?? String(nextAnnotation++), title, description, from, ...(to && to !== from && { to }) };
    annotations = [...(annotations ?? sampleAnnotations()).filter((annotation) => annotation.id !== id), saved].sort((left, right) => left.from < right.from ? -1 : 1);
    return saved;
  },

  async deleteAnnotation(id) {
    await wait();
    requireConnection();
    annotations = (annotations ?? sampleAnnotations()).filter((annotation) => annotation.id !== id);
  }
};
