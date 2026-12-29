import { useState } from "react";
import { ANALYTICS_REPORTS, type AnalyticsReportId, type ReportColumn } from "@three-acts/sdk/analytics";
import { keepChoice, readChoice } from "../../lib/stored-choice";

const STORAGE_KEY = "three-acts:analytics-hidden-columns:v2";
type Hidden = Record<AnalyticsReportId, string[]>;

/** The columns someone hid in a report. Until they choose, the ones that start out hidden. */
export function useHiddenColumns(report: AnalyticsReportId) {
  const [hidden, setHidden] = useState<string[]>(() => {
    const keys = readChoice<Hidden>(STORAGE_KEY)[report];
    const columns: readonly ReportColumn[] = ANALYTICS_REPORTS[report].columns;
    return Array.isArray(keys) ? keys : columns.filter((column) => column.hidden).map(({ key }) => key);
  });
  function toggle(key: string) {
    const next = hidden.includes(key) ? hidden.filter((item) => item !== key) : [...hidden, key];
    setHidden(next);
    keepChoice(STORAGE_KEY, { ...readChoice<Hidden>(STORAGE_KEY), [report]: next });
  }
  return { hidden, toggle };
}
