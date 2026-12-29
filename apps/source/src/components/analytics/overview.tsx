import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, type AnalyticsReport, type AnalyticsReportId, type ReportFilter } from "@three-acts/sdk/analytics";
import type { ReportFilters } from "../../cms/analytics";
import { cn } from "../../lib/class-names";
import { Button, focusRing, ScrollArea, Skeleton } from "../atoms";
import { daysIn, type Period } from "./period";
import { cellText, changeSince, formatNumber } from "./report-values";
import { useReport } from "./use-report";
import { VisitsChart } from "./visits-chart";

const MEASURES = ANALYTICS_REPORTS.overview.columns.slice(1);
const MEANINGS: Record<string, string> = {
  visitors: "People who came to the website. In the total, each is counted once.",
  sessions: "Visits. One person can make several.",
  views: "Pages opened.",
  engaged: "Visits that lasted over 10 seconds or opened a second page.",
  time: "How long a visit lasted."
};

type Props = {
  data: AnalyticsReport;
  filters: ReportFilters;
  onNarrow: (key: ReportFilter, value: string) => void;
  onOpen: (report: AnalyticsReportId) => void;
  period: Period;
};

/** The period in five numbers. Each one is a button that charts it. */
export function Overview({ data: { from, previous, rows, to, totals = {} }, filters, onNarrow, onOpen, period }: Props) {
  const [chosen, setChosen] = useState(MEASURES[0].key);
  const measure = MEASURES.find(({ key }) => key === chosen) ?? MEASURES[0];
  const days = daysIn({ from, to });
  const before = days === 1 ? "the day before" : `the ${days} days before`;

  return (
    <ScrollArea className="@container min-h-0 flex-1">
      <div aria-label="Totals" className="grid grid-cols-2 border-b border-cms-line-strong @xl:grid-cols-5" role="group">
        {MEASURES.map(({ format, key, label }) => {
          const change = previous ? changeSince(Number(totals[key]), Number(previous[key]), format) : undefined;
          const Arrow = change?.direction === "down" ? ArrowDownIcon : ArrowUpIcon;
          return (
            <button
              aria-pressed={key === measure.key}
              className={cn(
                "relative grid content-start gap-1 border-r border-cms-line px-4 py-3 text-left transition-colors last:border-r-0 hover:bg-cms-surface",
                key === measure.key && "bg-cms-surface after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-cms-accent forced-colors:after:bg-[Highlight]",
                focusRing, "focus-visible:-outline-offset-2"
              )}
              key={key}
              onClick={() => setChosen(key)}
              type="button"
            >
              <span className="text-ui text-cms-muted">{label}</span>
              <span className="text-figure font-semibold text-cms-text">{formatNumber(Number(totals[key]) || 0, format, true)}</span>
              <span className="flex items-center gap-1 text-ui text-cms-subtle">
                {!change ? "Nothing to compare" : change.direction === "same" ? "No change" : (
                  <>
                    <span className={cn("inline-flex items-center gap-0.5", change.direction === "up" ? "text-cms-success" : "text-cms-danger")}>
                      <Arrow aria-hidden="true" size={11} weight="bold" />
                      <span className="sr-only">{change.direction === "up" ? "Up" : "Down"} </span>{change.text}
                    </span>
                    <span className="sr-only">from {before}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>
      <section aria-labelledby="analytics-by-day" className="grid gap-5 border-b border-cms-line-strong p-4">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="m-0 text-ui-lg font-semibold text-cms-text" id="analytics-by-day">{measure.label} by day</h2>
          <p className="m-0 mr-auto text-ui text-cms-muted">{MEANINGS[measure.key]}</p>
          {previous ? <p className="m-0 text-ui text-cms-subtle">Changes are from {before}</p> : null}
        </div>
        <VisitsChart column={measure} rows={rows} />
      </section>
      <div className="grid @3xl:grid-cols-2">
        <Top filters={filters} onNarrow={onNarrow} onOpen={onOpen} period={period} report="pages" title="Most viewed pages" />
        <Top filters={filters} onNarrow={onNarrow} onOpen={onOpen} period={period} report="sources" title="Where visitors came from" />
      </div>
    </ScrollArea>
  );
}

type TopProps = Pick<Props, "filters" | "onNarrow" | "onOpen" | "period"> & { report: "pages" | "sources"; title: string };

function Top({ filters, onNarrow, onOpen, period: { from, to }, report, title }: TopProps) {
  const { data, error, loading, retry } = useReport({ report, from, to, filters });
  const { columns } = ANALYTICS_REPORTS[report];
  const [name] = columns;
  const measure = columns.find(({ format }) => format !== "text")!;
  const rows = data?.rows.slice(0, 6) ?? [];
  const most = Math.max(...rows.map((row) => Number(row[measure.key])), 1);
  return (
    <section aria-label={title} className="border-b border-cms-line-strong p-4 @3xl:border-b-0 @3xl:odd:border-r">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="m-0 text-ui-lg font-semibold text-cms-text">{title}</h2>
        <Button onClick={() => onOpen(report)} variant="ghost">See all<span className="sr-only"> {columns[0].label.toLowerCase()}s</span></Button>
      </div>
      {error ? <p className="m-0 flex items-center gap-2 text-ui text-cms-muted" role="alert">Couldn’t load these. <Button onClick={retry}>Retry</Button></p>
        : !data ? <Skeleton className="h-48 w-full" />
        : (
          <ol className={cn("m-0 grid list-none gap-px p-0 transition-opacity", loading && "opacity-50")}>
            {rows.map((row) => {
              const text = cellText(name, row) || "Not known";
              const value = String(row[name.key]);
              const count = formatNumber(Number(row[measure.key]), measure.format);
              return (
                <li key={`${value} ${row.medium ?? ""}`}>
                  <button
                    className={cn("grid h-8 w-full grid-cols-[minmax(0,1fr)_30%_3.5rem] items-center gap-3 rounded-cms-sm px-2 text-left text-ui text-cms-muted transition-colors enabled:hover:bg-cms-surface enabled:hover:text-cms-text", focusRing)}
                    disabled={!value}
                    onClick={() => onNarrow(name.key as ReportFilter, value)}
                    type="button"
                  >
                    <span className="truncate text-cms-text" title={text}>{text}</span>
                    <span aria-hidden="true"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-accent forced-colors:bg-[Highlight]" style={{ width: `${Number(row[measure.key]) / most * 100}%` }} /></span>
                    <span className="text-right tabular-nums">{count}<span className="sr-only"> {measure.label.toLowerCase()}. Show only this {name.label.toLowerCase()}</span></span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
    </section>
  );
}
