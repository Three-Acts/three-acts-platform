import { useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import { ANALYTICS_BREAKDOWNS, ANALYTICS_REPORTS, type AnalyticsBreakdownId, type ReportColumn } from "@three-acts/sdk/analytics";
import type { Days, ReportFilters } from "../../cms/analytics";
import { BareIconButton, Button, ScrollArea } from "../atoms";
import { DETAILS, type DetailedReport } from "./details";
import { Figure } from "./figure";
import type { ReportLine } from "./report-values";
import { TOP, TopList } from "./top-list";
import { useReport } from "./use-report";

type RowDetailProps = { days: Days; filters: ReportFilters; line: ReportLine; onClose: () => void; report: DetailedReport; value: string };

/** One form or landing page (Figma SubmissionDetail, LandingPageDetail): its numbers, then where they came from. */
export function RowDetail({ days, filters, line: { before, row }, onClose, report, value }: RowDetailProps) {
  const { about, figures, lists, noun } = DETAILS[report];
  const columns: readonly ReportColumn[] = ANALYTICS_REPORTS[report].columns;
  return (
    <section aria-label={value} className="flex min-w-0 flex-1 flex-col border-l border-cms-line">
      <header className="flex h-8 shrink-0 items-center gap-2 border-b border-cms-line-strong pl-3 pr-3">
        <h2 className="m-0 min-w-0 flex-1 truncate text-title font-semibold text-cms-text" title={value}>{value}</h2>
        <BareIconButton aria-label={`Close this ${noun}`} onClick={onClose}><XIcon aria-hidden="true" size={13} /></BareIconButton>
      </header>
      <ScrollArea className="@container min-h-0 flex-1">
        <div aria-label="Totals" className="grid grid-cols-3 border-b border-cms-line" role="group">
          {figures.map((key) => (
            <div className="grid min-w-0 content-start gap-1 border-r border-cms-line px-4 py-3 last:border-r-0" key={key}>
              <Figure before={before} column={columns.find((column) => column.key === key)!} exact row={row} />
            </div>
          ))}
        </div>
        <div className="grid @xl:grid-cols-2 *:border-b @xl:*:odd:border-r">
          {lists.map((id) => <Breakdown days={days} filters={{ ...filters, [about]: value }} id={id} key={id} />)}
        </div>
      </ScrollArea>
    </section>
  );
}

function Breakdown({ days: { from, to }, filters, id }: { days: Days; filters: Parameters<typeof useReport>[0]["filters"]; id: AnalyticsBreakdownId }) {
  const [all, setAll] = useState(false);
  const { columns, label } = ANALYTICS_BREAKDOWNS[id];
  const result = useReport({ report: id, from, to, filters });
  const longer = (result.data?.rows.length ?? 0) > TOP;
  return (
    <TopList
      action={longer ? <Button aria-expanded={all} onClick={() => setAll(!all)} variant="ghost">{all ? "See fewer" : "See all"}<span className="sr-only"> {label.toLowerCase()}</span></Button> : null}
      columns={columns}
      limit={all ? Infinity : TOP}
      result={result}
      title={label}
    />
  );
}
