import { z } from "zod";
import { ANNOTATION_LIMITS, type ChartAnnotation, type ChartAnnotationInput } from "../../contracts/analytics/index.js";
import { ApiError } from "../http.js";
import { createAnnotation, deleteAnnotation, listAnnotations, patchAnnotation, type GoogleAnnotation } from "./google.js";
import { readDay, requireProperty } from "./reports.js";

/** Annotations live in Google Analytics, so they also show there and a site's history stays with its property. */

const invalid = (message: string) => new ApiError(400, "validation_error", message);
const schema = z.strictObject({
  title: z.string().trim().min(1).max(ANNOTATION_LIMITS.title),
  description: z.string().trim().max(ANNOTATION_LIMITS.description).optional(),
  from: z.string(),
  to: z.string().optional()
});

export function readAnnotationInput(body: unknown): ChartAnnotationInput {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw invalid(`Give a title of up to ${ANNOTATION_LIMITS.title} characters, a day, and a description of up to ${ANNOTATION_LIMITS.description}.`);
  }
  const { from, to } = parsed.data;
  if (to !== undefined && readDay(to) < readDay(from)) throw invalid("The end can’t be before the start.");
  readDay(from);
  return parsed.data;
}

export function readAnnotationId(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,30}$/.test(value)) throw new ApiError(404, "not_found", "This annotation doesn’t exist.");
  return value;
}

type GoogleDate = NonNullable<GoogleAnnotation["annotationDate"]>;
const toDate = (value: string): GoogleDate => {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
};
const fromDate = ({ year, month, day }: GoogleDate = {}) => year && month && day
  ? [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-") : undefined;

const toGoogle = ({ title, description = "", from, to }: ChartAnnotationInput): GoogleAnnotation => ({
  title, description,
  ...(to && to !== from ? { annotationDateRange: { startDate: toDate(from), endDate: toDate(to) } } : { annotationDate: toDate(from) })
});

function fromGoogle({ name, title = "", description = "", systemGenerated, annotationDate, annotationDateRange }: GoogleAnnotation): ChartAnnotation | undefined {
  const id = name?.split("/").at(-1);
  const from = fromDate(annotationDate ?? annotationDateRange?.startDate);
  const to = fromDate(annotationDateRange?.endDate);
  if (!id || !from) return undefined;
  return { id, title, description, from, ...(to && to !== from && { to }), ...(systemGenerated && { fixed: true as const }) };
}

const saved = (annotation: GoogleAnnotation): ChartAnnotation => {
  const result = fromGoogle(annotation);
  if (!result) throw new ApiError(502, "analytics_unavailable", "Google Analytics didn’t confirm the change. Load the report again to check it.");
  return result;
};

/** The annotations that touch these days, earliest first. */
export async function readAnnotations({ from, to }: { from: string; to: string }): Promise<ChartAnnotation[]> {
  const all = (await listAnnotations(requireProperty())).flatMap((annotation) => fromGoogle(annotation) ?? []);
  return all.filter((annotation) => annotation.from <= to && (annotation.to ?? annotation.from) >= from)
    .sort((left, right) => left.from < right.from ? -1 : left.from > right.from ? 1 : left.title.localeCompare(right.title));
}

/** Google needs a colour. Source draws every annotation the same way. */
export const addAnnotation = async (input: ChartAnnotationInput) => saved(await createAnnotation(requireProperty(), { ...toGoogle(input), color: "BLUE" }));
export const changeAnnotation = async (id: string, input: ChartAnnotationInput) => saved(await patchAnnotation(requireProperty(), id, toGoogle(input)));
export const removeAnnotation = (id: string) => deleteAnnotation(requireProperty(), id);
