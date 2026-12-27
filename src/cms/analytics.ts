import type { AnalyticsReport, AnalyticsReportId, ReportFilter } from "@three-acts/sdk/analytics";

export type ReportFilters = Partial<Record<ReportFilter, string>>;
/** `from` and `to` are inclusive calendar days, such as 2026-01-31. */
export type ReportQuery = { report: AnalyticsReportId; from: string; to: string; filters: ReportFilters };

export type CmsAnalyticsAdapter = { report: (query: ReportQuery, signal?: AbortSignal) => Promise<AnalyticsReport> };

export function reportPath({ report, from, to, filters }: ReportQuery): `/${string}` {
  const params = new URLSearchParams({ report, from, to });
  for (const [key, value] of Object.entries(filters)) params.append("filter", `${key}:${value}`);
  return `/api/cms/analytics?${params}`;
}
