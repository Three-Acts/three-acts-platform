import { z } from "zod";
import { cms, confirm, site } from "./client.mjs";

const day = z.iso.date().describe("A calendar day, such as 2026-03-01.");
const annotations = cms + "/analytics/annotations";
const annotationId = z.string().regex(/^\d{1,30}$/);
const annotation = { title: z.string().min(1).max(60), description: z.string().max(150).optional(), from: day, to: day.optional().describe("The last day, only for something that lasted several days.") };
const input = ({ title, description, from, to }) => ({ title, description, from, to });

export function analytics({ request, read, create, change }) {
  read("list_annotations", "List the notes on the website's analytics charts that touch a period of up to two years. They are kept in Google Analytics. One that is fixed was added by Google.",
    { ...site, from: day, to: day }, a => request(a, annotations, "GET", undefined, { from: a.from, to: a.to }));
  create("add_annotation", "Note something that happened on the website, such as a new page or a redesign, on the day or days it happened.",
    { ...site, ...annotation }, a => request(a, annotations, "POST", input(a)));
  change("update_annotation", "Replace a note's title, description and days. Send all of them.",
    { ...site, annotationId, ...annotation }, a => request(a, annotations + "/" + a.annotationId, "PATCH", input(a)));
  change("delete_annotation", "Delete a note from Google Analytics for good.",
    { ...site, annotationId, ...confirm }, a => request(a, annotations + "/" + a.annotationId, "DELETE"));
}
