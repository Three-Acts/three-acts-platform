import type { ReactNode } from "react";
import type { ReportColumn, ReportRow } from "@three-acts/sdk/analytics";
import { cn } from "../../lib/class-names";
import { Button, focusRing, Skeleton } from "../atoms";
import { Mark } from "./marks";
import { cellText, formatNumber } from "./report-values";
import type { useReport } from "./use-report";

export const TOP = 6;
const MARKED = ["source", "country", "device"];

type TopListProps = {
  /** A button at the end of the heading, such as See all. */
  action?: ReactNode;
  className?: string;
  columns: readonly ReportColumn[];
  limit?: number;
  /** Makes each row a button that narrows the reports to it. */
  onSelect?: (value: string) => void;
  result: ReturnType<typeof useReport>;
  title: string;
};

/** The largest rows of a report, under a heading of their own (Figma ReportList). It loads and fails by itself. */
export function TopList({ action, className, columns, limit = TOP, onSelect, result: { data, error, loading, retry }, title }: TopListProps) {
  const [name] = columns;
  const measure = columns.find(({ format }) => format !== "text")!;
  const rows = data?.rows.slice(0, limit) ?? [];
  const most = Math.max(...rows.map((row) => Number(row[measure.key])), 1);

  function line(row: ReportRow) {
    const value = String(row[name.key]);
    const text = cellText(name, row) || "Not known";
    const content = (
      <>
        <span className="flex min-w-0 items-center gap-2 text-cms-text">
          {MARKED.includes(name.key) ? <Mark name={name.key} small value={value} /> : null}
          <span className="truncate" title={text}>{text}</span>
        </span>
        <span aria-hidden="true"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-accent forced-colors:bg-[Highlight]" style={{ width: `${Number(row[measure.key]) / most * 100}%` }} /></span>
        <span className="text-right tabular-nums">
          {formatNumber(Number(row[measure.key]), measure.format)}
          <span className="sr-only"> {measure.label.toLowerCase()}{onSelect && value ? `. Show only this ${name.label.toLowerCase()}` : ""}</span>
        </span>
      </>
    );
    const rowClass = "grid h-8 w-full grid-cols-[minmax(0,1fr)_30%_3.5rem] items-center gap-3 px-2 text-left text-ui text-cms-muted";
    return (
      <li key={`${value} ${row.medium ?? ""}`}>
        {onSelect && value ? (
          <button className={cn(rowClass, "rounded-cms-sm transition-colors hover:bg-cms-surface hover:text-cms-text", focusRing)} onClick={() => onSelect(value)} type="button">{content}</button>
        ) : <div className={rowClass}>{content}</div>}
      </li>
    );
  }

  return (
    <section aria-label={title} className={cn("min-w-0 border-cms-line p-4", className)}>
      <div className="mb-2 flex h-control-sm items-center justify-between gap-3">
        <h2 className="m-0 truncate text-ui-lg font-semibold text-cms-text">{title}</h2>
        {action}
      </div>
      {error ? <p className="m-0 flex items-center gap-2 text-ui text-cms-muted" role="alert">Couldn’t load these. <Button onClick={retry}>Retry</Button></p>
        : !data ? <Skeleton className="h-49 w-full" />
        : rows.length ? <ol className={cn("m-0 grid list-none gap-px p-0 transition-opacity", loading && "opacity-50")}>{rows.map(line)}</ol>
        : <p className="m-0 px-2 py-1.5 text-ui text-cms-subtle">None in this period.</p>}
    </section>
  );
}
