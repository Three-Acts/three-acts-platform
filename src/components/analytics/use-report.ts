import { useEffect, useState } from "react";
import type { AnalyticsReport } from "@three-acts/sdk/analytics";
import type { ReportQuery } from "../../cms/analytics";
import { useCmsConnection } from "../../cms/backend-context";

type Result = { key: string; data?: AnalyticsReport; error?: unknown };

/** One report. While the next one loads, `data` stays on the last answer for the same report, so nothing jumps. */
export function useReport(query: ReportQuery) {
  const { analytics } = useCmsConnection().backend;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ key: "" });
  const request = JSON.stringify(query);
  const key = `${attempt} ${request}`;

  useEffect(() => {
    const controller = new AbortController();
    const settle = (next: Omit<Result, "key">) => { if (!controller.signal.aborted) setResult({ key, ...next }); };
    analytics?.report(JSON.parse(request) as ReportQuery, controller.signal).then((data) => settle({ data }), (error: unknown) => settle({ error }));
    return () => controller.abort();
  }, [analytics, key, request]);

  const loading = result.key !== key;
  return {
    data: result.data?.report === query.report ? result.data : undefined,
    error: loading ? undefined : result.error,
    loading,
    retry: () => setAttempt((count) => count + 1)
  };
}
