import { z } from "zod";
import { cms, confirm, site } from "./client.mjs";

const day = z.iso.date().describe("A calendar day, such as 2026-03-01.");
const annotations = cms + "/analytics/annotations";
const annotationId = z.string().regex(/^\d{1,30}$/);
const annotation = { title: z.string().min(1).max(60), description: z.string().max(150).optional(), from: day, to: day.optional().describe("The last day, only for something that lasted several days.") };
const input = ({ title, description, from, to }) => ({ title, description, from, to });

// The reports of src/contracts/analytics. A breakdown is about one form or one landing page.
const reports = ["overview", "pages", "sources", "countries", "devices", "languages", "clicks", "scroll", "submissions", "landing"];
const breakdowns = ["form-pages", "form-sources", "form-countries", "form-devices", "landing-sources", "landing-pages", "landing-forms", "landing-countries"];
const value = z.string().min(1).max(500).optional();

export function analytics({ request, read, create, change }) {
  read("get_analytics_property", "Read which Google Analytics property the reports come from: its name and number.", site, a => request(a, cms + "/analytics/property"));
  read("read_report", "Read a visitor report for a period of up to two years, with the same number of days before it under before. overview has one row for each day and totals. " +
    "A report that starts with form- needs form, and one that starts with landing- needs landing. Shares such as engaged are between 0 and 1, and time is in seconds. " +
    "submissions are what Source received without spam, and provider is what Google Analytics counted. unavailable says why Google's part is missing.",
    { ...site, report: z.enum([...reports, ...breakdowns]), from: day, to: day,
      filters: z.strictObject({ page: value, source: value, country: value, device: value, language: value, form: value, landing: value }).optional().describe("Exact values, as the reports show them."),
      limit: z.int().min(1).max(1000).optional().describe("Rows to return, 50 by default. overview always has every day.") }, async a => {
      const filter = Object.entries(a.filters ?? {}).filter(([, text]) => text !== undefined).map(([key, text]) => key + ":" + text);
      const result = await request(a, cms + "/analytics", "GET", undefined, { report: a.report, from: a.from, to: a.to, filter });
      if (a.report === "overview") return result;
      const limit = a.limit ?? 50;
      return { ...result, totalRows: result.rows.length, rows: result.rows.slice(0, limit), ...(result.before && { before: result.before.slice(0, limit) }) };
    });
  read("list_annotations", "List the notes on the website's analytics charts that touch a period of up to two years. They are kept in Google Analytics. One that is fixed was added by Google.",
    { ...site, from: day, to: day }, a => request(a, annotations, "GET", undefined, { from: a.from, to: a.to }));
  create("add_annotation", "Note something that happened on the website, such as a new page or a redesign, on the day or days it happened.",
    { ...site, ...annotation }, a => request(a, annotations, "POST", input(a)));
  change("update_annotation", "Replace a note's title, description and days. Send all of them.",
    { ...site, annotationId, ...annotation }, a => request(a, annotations + "/" + a.annotationId, "PATCH", input(a)));
  change("delete_annotation", "Delete a note from Google Analytics for good.",
    { ...site, annotationId, ...confirm }, a => request(a, annotations + "/" + a.annotationId, "DELETE"));
}
