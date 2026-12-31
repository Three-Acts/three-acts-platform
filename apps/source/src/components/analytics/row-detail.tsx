import { useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import { ANALYTICS_BREAKDOWNS, ANALYTICS_REPORTS, type AnalyticsBreakdownId, type FormCheck, type ReportColumn } from "@three-acts/sdk/analytics";
import type { Days, ReportFilters } from "../../cms/analytics";
import { Bar, BareIconButton, Button, ScrollArea } from "../atoms";
import { DETAILS, type DetailedReport } from "./details";
import { Figure } from "./figure";
import { FormTiles, MissedReasons, type OpenMessages } from "./form-check";
import { formatNumber, type ReportLine } from "./report-values";
import { TOP, TopList } from "./top-list";
import { useReport } from "./use-report";

type RowDetailProps = { /** Where the days of `check` start and end. */ zone?: string; /** A form's own count beside the provider's. */ check?: FormCheck; /** The provider's reports could be read. */ compared: boolean; days: Days; filters: ReportFilters; line: ReportLine; onClose: () => void; onOpenMessages?: OpenMessages; report: DetailedReport; value: string };

/** One form or landing page (Figma SubmissionDetail, LandingPageDetail): its numbers, then where they came from. */
export function RowDetail({ check, compared, days, filters, line: { before, row }, onClose, onOpenMessages, report, value, zone = "" }: RowDetailProps) {
  const { about, figures, lists, noun } = DETAILS[report];
  const columns: readonly ReportColumn[] = ANALYTICS_REPORTS[report].columns;
  // A form's own tiles have its submissions already.
  const shown = compared ? figures.filter((key) => !check || key !== "submissions") : [];
  return (
    <section aria-label={value} className="flex min-w-0 flex-1 flex-col border-l border-cms-line">
      <Bar
        end={<BareIconButton aria-label={`Close this ${noun}`} onClick={onClose}><XIcon aria-hidden="true" size={13} /></BareIconButton>}
        render={<header />}
        size="sm"
        start={<h2 className="m-0 min-w-0 flex-1 truncate text-title font-semibold text-cms-text" title={value}>{value}</h2>}
      />
      <ScrollArea className="@container min-h-0 flex-1">
        {check ? <FormTiles before={before} check={check} form={value} onOpenMessages={onOpenMessages} zone={zone} /> : null}
        {check && compared ? <MissedReasons check={check} /> : null}
        {check && compared ? (
          <div className="border-b border-cms-line px-4 py-3 text-ui">
            <h3 className="m-0 text-ui-lg font-semibold text-cms-text">What Google Analytics saw</h3>
            <p className="m-0 mt-1 text-cms-subtle">Everything below leaves out the visitors it missed.</p>
          </div>
        ) : null}
        {shown.length ? (
          <div aria-label={check ? "In Google Analytics" : "Totals"} className="grid auto-cols-fr grid-flow-col border-b border-cms-line" role="group">
            {shown.map((key) => (
              <div className="grid min-w-0 content-start gap-1 border-r border-cms-line px-4 py-3 last:border-r-0" key={key}>
                <Figure before={before} column={columns.find((column) => column.key === key)!} exact row={row}>
                  {check && key === "completed" ? `${formatNumber(Number(row.provider) || 0, "number")} of ${formatNumber(Number(row.starts) || 0, "number")} started` : null}
                </Figure>
              </div>
            ))}
          </div>
        ) : null}
        <div className="grid @xl:grid-cols-2 *:border-b @xl:*:odd:border-r">
          {!compared ? null : lists.map((id) => <Breakdown days={days} filters={{ ...filters, [about]: value }} id={id} key={id} />)}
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
