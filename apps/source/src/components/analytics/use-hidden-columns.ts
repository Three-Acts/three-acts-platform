import { useState } from "react";
import type { AnalyticsReportId } from "@three-acts/sdk/analytics";

const STORAGE_KEY = "three-acts:analytics-hidden-columns:v1";
type Hidden = Partial<Record<AnalyticsReportId, string[]>>;

function saved(): Hidden {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return value && typeof value === "object" ? value as Hidden : {};
  } catch {
    return {};
  }
}

/** The columns someone hid in a report, kept in this browser. */
export function useHiddenColumns(report: AnalyticsReportId) {
  const [hidden, setHidden] = useState<string[]>(() => {
    const keys = saved()[report];
    return Array.isArray(keys) ? keys : [];
  });
  function toggle(key: string) {
    const next = hidden.includes(key) ? hidden.filter((item) => item !== key) : [...hidden, key];
    setHidden(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved(), [report]: next }));
    } catch {
      // Private browsing: the choice lasts until the report closes.
    }
  }
  return { hidden, toggle };
}
