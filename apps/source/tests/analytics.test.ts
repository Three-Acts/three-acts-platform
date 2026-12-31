import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiRequestError, createApiClient } from "@three-acts/sdk";
import { ANALYTICS_BREAKDOWNS, ANALYTICS_REPORTS, missedBy, periodBefore, type AnalyticsBreakdownId, type AnalyticsReportId } from "@three-acts/sdk/analytics";
import { reportPath } from "../src/cms/analytics";
import { requestProblem } from "../src/cms/errors";
import { mockAnalytics } from "../src/cms/mock-analytics";
import { createRestCmsBackend } from "../src/cms/rest-backend";
import { countryCode, languageCode } from "../src/components/analytics/codes";
import { daysIn, periodDates, periodProblem, presetPeriod, PRESETS, shortDates } from "../src/components/analytics/period";
import { axisTicks, cellText, changeSince, difference, formatNumber, reportLines, searchRows, sortRows } from "../src/components/analytics/report-values";

const pages = ANALYTICS_REPORTS.pages.columns;
const rows = [
  { page: "/", views: 9, visitors: 4, engaged: 0.5, time: 61 },
  { page: "/shop", views: 120, visitors: 80, engaged: 0.254, time: 3_725 },
  { page: "/about", views: 30, visitors: 20, engaged: 1, time: 8 }
];

test("periods are whole days, end yesterday, and never lose one to a clock change", () => {
  assert.deepEqual(presetPeriod("week", "2026-03-10"), { id: "week", from: "2026-03-03", to: "2026-03-09" });
  assert.deepEqual(presetPeriod("today", "2026-03-10"), { id: "today", from: "2026-03-10", to: "2026-03-10" });
  for (const { days, id } of PRESETS) {
    for (const today of ["2026-03-30", "2026-10-26", "2028-03-01"]) assert.equal(daysIn(presetPeriod(id, today)), days);
  }
  assert.equal(periodDates({ from: "2026-03-03", to: "2026-03-03" }), "3 Mar 2026");
  assert.match(shortDates({ from: "2026-03-03", to: "2026-03-09" }), /^3\s?–\s?9 Mar$/);
  assert.match(shortDates({ from: "2025-12-03", to: "2026-01-09" }), /2025.+2026/, "both years show when they differ");
});

test("a chosen period is at most two years, and is compared with as many days before it", () => {
  assert.equal(periodProblem({ from: "2026-03-01", to: "2026-03-10" }), undefined);
  assert.match(periodProblem({ from: "2023-03-01", to: "2026-03-10" })!, /two years/);
  assert.deepEqual(periodBefore({ from: "2026-03-01", to: "2026-03-28" }), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(periodBefore({ from: "2026-01-01", to: "2026-01-01" }), { from: "2025-12-31", to: "2025-12-31" });
});

test("rows are searched by what they show and ordered by any column", () => {
  const order = (key: string, descending: boolean, search = "") => sortRows(searchRows(reportLines({ rows }), pages, search), pages, { key, descending }).map(({ row }) => row.page);
  assert.deepEqual(order("views", true), ["/shop", "/about", "/"]);
  assert.deepEqual(order("views", false), ["/", "/about", "/shop"]);
  assert.deepEqual(order("page", false), ["/", "/about", "/shop"]);
  assert.deepEqual(order("views", true, " SHOP "), ["/shop"]);
  assert.deepEqual(order("gone", false), ["/", "/about", "/shop"], "an unknown column falls back to the first one");
  const { columns } = ANALYTICS_REPORTS.sources;
  const direct = [{ source: "(direct)", medium: "(none)", sessions: 1, visitors: 1, engaged: 0, time: 0 }];
  assert.equal(searchRows(reportLines({ rows: direct }), columns, "typed").length, 1, "the provider's codes are searched by their words");
  const lines = reportLines({ rows, before: [{ views: 3 }, {}, { views: 40 }] });
  assert.deepEqual(sortRows(lines, pages, { key: "views", descending: true }).map(({ before }) => before?.views), [undefined, 40, 3], "each row keeps its own earlier figures");
  assert.equal(rows[0].page, "/", "the report itself keeps its order");
});

test("numbers read the same everywhere, and shorten only on tiles and axes", () => {
  assert.equal(formatNumber(12_934, "number"), "12,934");
  assert.equal(formatNumber(12_934, "number", true), "12.9K");
  assert.equal(formatNumber(9_934, "number", true), "9,934");
  assert.equal(formatNumber(0.5, "percent"), "50.0%");
  assert.equal(formatNumber(0.5, "percent", true), "50%");
  assert.deepEqual([0, 8, 60, 61, 3_600, 3_725].map((seconds) => formatNumber(seconds, "duration")), ["0s", "8s", "1m", "1m 1s", "1h", "1h 2m"]);
  assert.equal(cellText({ key: "device", label: "Device", format: "text" }, { device: "mobile" }), "Phone");
  assert.equal(cellText({ key: "device", label: "Device", format: "text" }, { device: "constructor" }), "constructor");
  const { columns: [, medium] } = ANALYTICS_REPORTS.sources;
  assert.equal(cellText(medium, { source: "claude.ai", medium: "referral" }), "AI chat");
  assert.equal(cellText(medium, { source: "example.com", medium: "referral" }), "Link");
  assert.equal(cellText({ key: "topSource", label: "Top source", format: "text" }, { topSource: "(direct)" }), "Direct");
});

test("a change is measured against the period before, and percentages in points", () => {
  assert.deepEqual(changeSince(150, 100, "number"), { text: "50%", direction: "up" });
  assert.deepEqual(changeSince(0.4, 0.5, "percent"), { text: "10 pts", direction: "down" });
  assert.deepEqual(changeSince(1_001, 1_000, "number"), { text: "0%", direction: "same" });
  assert.equal(changeSince(10, 0, "number"), undefined, "nothing came before, so there is no share to give");
  assert.deepEqual([difference(219, 43, "number"), difference(48, 60, "duration"), difference(0.8, 0.779, "percent")], ["+176", "−12s", "+2.1 pts"]);
});

test("a chart's axis starts at zero, ends at or past the highest value and has few, round steps", () => {
  assert.deepEqual(axisTicks(172, "number"), [0, 50, 100, 150, 200]);
  assert.deepEqual(axisTicks(4, "number"), [0, 1, 2, 3, 4]);
  for (const format of ["number", "percent", "duration"] as const) {
    for (const max of [0.04, 0.33, 1, 7, 99, 1_234, 86_400, 5_000_001]) {
      const ticks = axisTicks(max, format);
      assert.equal(ticks[0], 0);
      assert.ok(ticks.at(-1)! >= max - 1e-9 && ticks.length >= 2 && ticks.length <= 5, `${format} ${max}: ${ticks}`);
    }
  }
});

test("countries and languages are matched to their codes, however their names are written", () => {
  assert.deepEqual(["Germany", "Côte d’Ivoire", "Cote d'Ivoire", "Bosnia and Herzegovina", "Myanmar (Burma)", "Nowhere", ""].map(countryCode), ["DE", "CI", "CI", "BA", "MM", undefined, undefined]);
  assert.deepEqual(["English", "Afrikaans", "Klingon"].map(languageCode), ["EN", "AF", undefined]);
});

test("the API is asked for one report, with its filters and the editor's own access", async () => {
  const query = { report: "pages", from: "2026-03-01", to: "2026-03-31", filters: { country: "Côte d’Ivoire", page: "/a:b&c" } } as const;
  const params = new URL(reportPath(query), "https://api.example").searchParams;
  assert.deepEqual(params.getAll("filter"), ["country:Côte d’Ivoire", "page:/a:b&c"]);

  const requests: string[] = [];
  let answer = () => Response.json({ ok: true, data: { report: "pages", from: query.from, to: query.to, rows } });
  const { apiFetch } = createApiClient({
    workspace: "client", site: "shop", getAuthToken: () => "editor-token",
    fetch: async (url) => { requests.push(String(url)); return answer(); }
  });
  const { analytics } = createRestCmsBackend({ apiFetch });
  assert.equal((await analytics!.report(query)).rows.length, 3);
  assert.ok(requests[0].startsWith("/api/cms/analytics?report=pages&from=2026-03-01&to=2026-03-31&filter="), requests[0]);

  answer = () => Response.json({ ok: true, data: { id: "4", title: "Launch", description: "", from: "2026-03-02" } });
  await analytics!.saveAnnotation({ title: "Launch", from: "2026-03-02" });
  await analytics!.saveAnnotation({ title: "Launch", from: "2026-03-02" }, "4");
  await analytics!.deleteAnnotation("4");
  assert.deepEqual(requests.slice(1), ["/api/cms/analytics/annotations", "/api/cms/analytics/annotations/4", "/api/cms/analytics/annotations/4"]);

  answer = () => Response.json({ ok: false, error: { code: "analytics_not_connected", message: "This website isn’t connected to its reports yet." } }, { status: 503 });
  await assert.rejects(analytics!.report(query), (error) => requestProblem(error).code === "analytics_not_connected");
});

test("sample reports match the contract's columns, and filters narrow them", async () => {
  const period = { from: "2026-03-01", to: "2026-03-28" };
  for (const [report, { columns }] of Object.entries(ANALYTICS_REPORTS) as Array<[AnalyticsReportId, (typeof ANALYTICS_REPORTS)[AnalyticsReportId]]>) {
    const { rows: found } = await mockAnalytics.report({ report, ...period, filters: {} });
    assert.ok(found.length > 0, report);
    for (const row of found) assert.deepEqual(Object.keys(row).sort(), columns.map(({ key }) => key).sort(), report);
  }
  for (const [report, { columns, of }] of Object.entries(ANALYTICS_BREAKDOWNS) as Array<[AnalyticsBreakdownId, (typeof ANALYTICS_BREAKDOWNS)[AnalyticsBreakdownId]]>) {
    const { rows: found } = await mockAnalytics.report({ report, ...period, filters: { [of]: of === "form" ? "contact" : "/shop" } });
    assert.ok(found.length > 0, report);
    for (const row of found) assert.deepEqual(Object.keys(row).sort(), columns.map(({ key }) => key).sort(), report);
  }
  for (const row of (await mockAnalytics.report({ report: "landing", ...period, filters: {} })).rows) {
    assert.equal(["search", "direct", "links", "email", "ai"].reduce((sum, key) => sum + Number(row[key]), 0), row.sessions);
  }
  const overview = await mockAnalytics.report({ report: "overview", ...period, filters: {} });
  const french = await mockAnalytics.report({ report: "overview", ...period, filters: { country: "France" } });
  assert.equal(overview.rows.length, 28);
  assert.ok(Number(french.totals!.visitors) < Number(overview.totals!.visitors));
  assert.deepEqual((await mockAnalytics.report({ report: "countries", ...period, filters: { country: "France" } })).rows.map(({ country }) => country), ["France"]);
  assert.ok(!(await mockAnalytics.report({ report: "clicks", ...period, filters: { page: "/about" } })).rows.some(({ page }) => page !== "/about"));
});

test("sample submissions add up: what the provider has, what it missed by reason, and spam apart", async () => {
  const period = { from: "2026-03-01", to: "2026-03-28" };
  const { forms, rows: found } = await mockAnalytics.report({ report: "submissions", ...period, filters: {} });
  const sum = (key: string, list = found) => list.reduce((total, row) => total + Number(row[key]), 0);
  assert.ok(forms!.total.spam > 0 && missedBy(forms!.total) > 0);
  assert.equal(forms!.total.provider! + missedBy(forms!.total), forms!.total.submissions);
  assert.deepEqual([sum("submissions"), sum("provider"), sum("spam")], [forms!.total.submissions, forms!.total.provider, forms!.total.spam]);
  const overview = await mockAnalytics.report({ report: "overview", ...period, filters: {} });
  assert.deepEqual(overview.forms!.total, forms!.total, "both screens give the same number");
  assert.deepEqual([overview.totals!.submissions, sum("submissions", overview.rows)], [forms!.total.submissions, forms!.total.submissions]);
  assert.equal((await mockAnalytics.report({ report: "overview", ...period, filters: { country: "France" } })).forms, undefined, "a form doesn't say where its sender is");
});

test("a refusal's own words reach the editor, and a lost connection's don't pretend to be one", () => {
  assert.deepEqual(requestProblem(new ApiRequestError("network", "network_error", "x")).code, "network_error");
  assert.match(requestProblem(new ApiRequestError("network", "network_error", "x")).message, /Couldn’t reach the server/);
  assert.match(requestProblem(new ApiRequestError("api", "analytics_busy", "Google Analytics has had too many requests for this website. Try again in an hour.", 429)).message, /an hour/);
});
