import { useState, type ReactNode } from "react";
import { ANALYTICS_REPORTS, type AnalyticsReport, type AnalyticsReportId, type ReportFilter } from "@three-acts/sdk/analytics";
import type { ReportFilters } from "../../cms/analytics";
import { cn } from "../../lib/class-names";
import { Button, focusRing, ScrollArea } from "../atoms";
import { ChartAnnotations, type AnnotationDraft } from "./chart-annotations";
import { Figure } from "./figure";
import { SubmissionsHint } from "./form-check";
import { TopList } from "./top-list";
import { useAnnotations } from "./use-annotations";
import { useReport } from "./use-report";
import { MEASURES } from "./use-tiles";
import { VisitsChart } from "./visits-chart";

type Props = {
  /** What to do about reports that can't be read, in place of the lists that come from them. */
  connect?: ReactNode;
  data: AnalyticsReport;
  filters: ReportFilters;
  onNarrow: (key: ReportFilter, value: string) => void;
  onOpen: (report: AnalyticsReportId) => void;
  tiles: string[];
};

/** The period in a few numbers. Each one is a button that charts it. Without the provider's reports only the platform's own count is left. */
export function Overview({ connect, data: { forms, from, previous, rows, to, totals = {}, unavailable }, filters, onNarrow, onOpen, tiles }: Props) {
  const [chosen, setChosen] = useState<string>();
  const [draft, setDraft] = useState<AnnotationDraft>();
  const annotations = useAnnotations({ from, to });
  const shown = MEASURES.filter(({ key }) => unavailable ? key === "submissions" : tiles.includes(key));
  const measure = shown.find(({ key }) => key === chosen) ?? shown[0];

  return (
    <ScrollArea className="@container min-h-0 flex-1">
      <div aria-label="Totals" className="grid border-b border-cms-line" role="group" style={{ gridTemplateColumns: shown.length > 1 ? `repeat(${shown.length}, minmax(0, 1fr))` : "minmax(0, 20rem)" }}>
        {shown.map((column) => (
          <div className="relative grid min-w-0 border-r border-cms-line last:border-r-0" data-tile="" key={column.key}>
            <button
              aria-pressed={column === measure}
              className={cn(
                "relative grid min-w-0 content-start gap-1 px-4 py-3 text-left transition-colors hover:bg-cms-surface",
                column === measure && "bg-cms-surface after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-cms-accent forced-colors:after:bg-[Highlight]",
                focusRing, "focus-visible:-outline-offset-2"
              )}
              onClick={() => setChosen(column.key)}
              type="button"
            >
              <Figure before={previous} column={column} exact={column.key === "submissionRate"} row={totals} />
            </button>
            {column.key === "submissions" ? (
              // The same words again, unseen, put the icon right after the tile's label.
              <span className="pointer-events-none absolute top-2 left-4 flex max-w-[calc(100%-1.25rem)] items-center gap-1 text-ui">
                <span aria-hidden="true" className="invisible truncate">{column.label}</span>
                <SubmissionsHint className="pointer-events-auto shrink-0" filtered={Object.keys(filters).length > 0} forms={forms} onReasons={() => onOpen("submissions")} />
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <section aria-labelledby="analytics-by-day" className="grid gap-4 border-b border-cms-line p-4">
        <div className="flex h-5 items-center justify-between gap-3">
          <h2 className="m-0 text-ui-lg font-semibold text-cms-text" id="analytics-by-day">{measure.label} by day</h2>
          {annotations.failed && !unavailable ? <p className="m-0 flex items-center gap-2 text-ui text-cms-muted" role="alert">Couldn’t load annotations. <Button onClick={annotations.retry} variant="ghost">Retry</Button></p> : null}
        </div>
        <VisitsChart column={measure} onPick={(days) => { if (!unavailable) setDraft({ title: "", ...days }); }} quiet={Boolean(draft)} rows={rows}>
          {(x) => <ChartAnnotations annotations={annotations} days={{ from, to }} draft={draft} onDraft={setDraft} x={x} />}
        </VisitsChart>
      </section>
      {unavailable ? <div className="p-4">{connect}</div> : (
        <div className="grid @3xl:grid-cols-2 @3xl:*:odd:border-r">
          <Top filters={filters} from={from} onNarrow={onNarrow} onOpen={onOpen} report="pages" title="Most viewed pages" to={to} />
          <Top filters={filters} from={from} onNarrow={onNarrow} onOpen={onOpen} report="sources" title="Where visitors came from" to={to} />
        </div>
      )}
    </ScrollArea>
  );
}

type TopProps = Pick<Props, "filters" | "onNarrow" | "onOpen"> & { from: string; report: "pages" | "sources"; title: string; to: string };

function Top({ filters, from, onNarrow, onOpen, report, title, to }: TopProps) {
  const { columns } = ANALYTICS_REPORTS[report];
  return (
    <TopList
      action={<Button onClick={() => onOpen(report)} variant="ghost">See all<span className="sr-only"> {ANALYTICS_REPORTS[report].label.toLowerCase()}</span></Button>}
      columns={columns}
      onSelect={(value) => onNarrow(columns[0].key as ReportFilter, value)}
      result={useReport({ report, from, to, filters })}
      title={title}
    />
  );
}
