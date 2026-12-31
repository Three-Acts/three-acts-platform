import type { ReactNode } from "react";
import type { ReportColumn, ReportRow } from "@three-acts/sdk/analytics";
import { ChangeArrow } from "./change-arrow";
import { cellText, changeSince, formatNumber } from "./report-values";

type FigureProps = { before?: ReportRow; column: ReportColumn; exact?: boolean; row: ReportRow };

/** One total and how it moved since the period before, unless `children` say something else. `exact` keeps a percentage's decimal. */
export function Figure({ before, children, column, exact, row }: FigureProps & { children?: ReactNode }) {
  const { format, key, label } = column;
  return (
    <>
      <span className="truncate text-ui text-cms-muted">{label}</span>
      <span className="text-figure font-semibold text-cms-text">{formatNumber(Number(row[key]) || 0, format, !exact)}</span>
      {children ? <span className="truncate text-ui text-cms-subtle">{children}</span> : <SinceBefore before={before} column={column} row={row} />}
    </>
  );
}

/** How far a total moved since the period before. */
export function SinceBefore({ before, column, row }: Omit<FigureProps, "exact">) {
  const change = changeSince(Number(row[column.key]), Number(before?.[column.key]), column.format);
  return (
    <span className="flex items-center gap-1 text-ui text-cms-subtle">
      {!change ? "Nothing to compare" : change.direction === "same" ? "No change" : (
        <>
          <ChangeArrow change={change} was={cellText(column, before!)} />
          <span aria-hidden="true" className={change.direction === "up" ? "text-cms-success" : "text-cms-danger"}>{change.text}</span>
        </>
      )}
    </span>
  );
}
