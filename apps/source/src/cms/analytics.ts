import type { AnalyticsBreakdownId, AnalyticsReport, AnalyticsReportId, ChartAnnotation, ChartAnnotationInput, ReportFilter, RowFilter } from "@three-acts/sdk/analytics";

export type ReportFilters = Partial<Record<ReportFilter, string>>;
/** Inclusive calendar days, such as 2026-01-31. */
export type Days = { from: string; to: string };
/** A breakdown also names the one form or landing page it's about. */
export type ReportQuery = Days & { report: AnalyticsReportId | AnalyticsBreakdownId; filters: ReportFilters & Partial<Record<RowFilter, string>> };

/** The Google Analytics property the reports come from. */
export type ReportProperty = { id: string; name: string };

export type CmsAnalyticsAdapter = {
  property: (signal?: AbortSignal) => Promise<ReportProperty>;
  report: (query: ReportQuery, signal?: AbortSignal) => Promise<AnalyticsReport>;
  annotations: (days: Days, signal?: AbortSignal) => Promise<ChartAnnotation[]>;
  /** Adds one, or replaces the one with this id. */
  saveAnnotation: (annotation: ChartAnnotationInput, id?: string) => Promise<ChartAnnotation>;
  deleteAnnotation: (id: string) => Promise<void>;
};

/** Like every other path here, without `/api`: the client adds it. */
export function reportPath({ report, from, to, filters }: ReportQuery, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): `/${string}` {
  const params = new URLSearchParams({ report, from, to });
  for (const [key, value] of Object.entries(filters)) params.append("filter", `${key}:${value}`);
  // The reader's zone only counts for a website whose reports have none of their own.
  params.append("zone", zone);
  return `/cms/analytics?${params}`;
}

export const PROPERTY_PATH = "/cms/analytics/property";
export const annotationsPath = (days?: Days): `/${string}` => `/cms/analytics/annotations${days ? `?${new URLSearchParams({ from: days.from, to: days.to })}` : ""}`;
export const annotationPath = (id: string): `/${string}` => `/cms/analytics/annotations/${encodeURIComponent(id)}`;
