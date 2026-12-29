import type { AnalyticsBreakdownId, AnalyticsReport, AnalyticsReportId, ChartAnnotation, ChartAnnotationInput, ReportFilter, RowFilter } from "@three-acts/sdk/analytics";

export type ReportFilters = Partial<Record<ReportFilter, string>>;
/** Inclusive calendar days, such as 2026-01-31. */
export type Days = { from: string; to: string };
/** A breakdown also names the one form or landing page it's about. */
export type ReportQuery = Days & { report: AnalyticsReportId | AnalyticsBreakdownId; filters: ReportFilters & Partial<Record<RowFilter, string>> };

export type CmsAnalyticsAdapter = {
  report: (query: ReportQuery, signal?: AbortSignal) => Promise<AnalyticsReport>;
  annotations: (days: Days, signal?: AbortSignal) => Promise<ChartAnnotation[]>;
  /** Adds one, or replaces the one with this id. */
  saveAnnotation: (annotation: ChartAnnotationInput, id?: string) => Promise<ChartAnnotation>;
  deleteAnnotation: (id: string) => Promise<void>;
};

export function reportPath({ report, from, to, filters }: ReportQuery): `/${string}` {
  const params = new URLSearchParams({ report, from, to });
  for (const [key, value] of Object.entries(filters)) params.append("filter", `${key}:${value}`);
  return `/api/cms/analytics?${params}`;
}

export const annotationsPath = (days?: Days): `/${string}` => `/api/cms/analytics/annotations${days ? `?${new URLSearchParams({ from: days.from, to: days.to })}` : ""}`;
export const annotationPath = (id: string): `/${string}` => `/api/cms/analytics/annotations/${encodeURIComponent(id)}`;
