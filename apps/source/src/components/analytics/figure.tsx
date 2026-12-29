import type { ReportColumn, ReportRow } from "@three-acts/sdk/analytics";
import { ChangeArrow } from "./change-arrow";
import { cellText, changeSince, formatNumber } from "./report-values";

/** One total and how it moved since the period before. `exact` keeps a percentage's decimal. */
export function Figure({ before, column, exact, row }: { before?: ReportRow; column: ReportColumn; exact?: boolean; row: ReportRow }) {
  const { format, key, label } = column;
  const change = changeSince(Number(row[key]), Number(before?.[key]), format);
  return (
    <>
      <span className="truncate text-ui text-cms-muted">{label}</span>
      <span className="text-figure font-semibold text-cms-text">{formatNumber(Number(row[key]) || 0, format, !exact)}</span>
      <span className="flex items-center gap-1 text-ui text-cms-subtle">
        {!change ? "Nothing to compare" : change.direction === "same" ? "No change" : (
          <>
            <ChangeArrow change={change} was={cellText(column, before!)} />
            <span aria-hidden="true" className={change.direction === "up" ? "text-cms-success" : "text-cms-danger"}>{change.text}</span>
          </>
        )}
      </span>
    </>
  );
}
