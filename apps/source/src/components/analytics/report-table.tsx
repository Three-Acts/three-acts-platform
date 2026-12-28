import { useState } from "react";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { isReportFilter, type ReportColumn, type ReportFilter, type ReportRow } from "@three-acts/sdk/analytics";
import { cn } from "../../lib/class-names";
import { Button, columnHeaderClass, focusRing, ScrollArea } from "../atoms";
import { cellText, type Sort } from "./report-values";

const PAGE = 100;

type ReportTableProps = {
  columns: readonly ReportColumn[];
  /** The scroll report shades each share, so where readers stop shows at a glance. */
  heat?: boolean;
  label: string;
  onFilter?: (filter: ReportFilter, value: string) => void;
  onSort: (sort: Sort) => void;
  rows: ReportRow[];
  sort: Sort;
};

/** A report's rows. The first number also shows as a bar, so the biggest rows stand out. */
export function ReportTable({ columns, heat, label, onFilter, onSort, rows, sort }: ReportTableProps) {
  const [limit, setLimit] = useState(PAGE);
  const measure = columns.find(({ format }) => format !== "text");
  const most = measure ? Math.max(...rows.map((row) => Number(row[measure.key]) || 0), 0) : 0;

  return (
    <ScrollArea className="min-h-0 flex-1">
      <table aria-label={label} className="w-full border-separate border-spacing-0 text-left text-ui text-cms-muted">
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort.key === column.key;
              const Arrow = sorted && !sort.descending ? CaretUpIcon : CaretDownIcon;
              return (
                <th aria-sort={sorted ? (sort.descending ? "descending" : "ascending") : undefined} className={cn(columnHeaderClass, "sticky top-0 z-10 bg-cms-bg px-2 py-0")} key={column.key} scope="col">
                  <button
                    className={cn("flex h-6 items-center gap-1 whitespace-nowrap rounded-cms-sm px-1 uppercase tracking-label hover:text-cms-text", focusRing, column.format !== "text" && "ml-auto flex-row-reverse", sorted && "text-cms-text")}
                    onClick={() => onSort({ key: column.key, descending: sorted ? !sort.descending : column.format !== "text" })}
                    type="button"
                  >
                    {column.label}
                    <Arrow aria-hidden="true" className={cn("shrink-0", !sorted && "opacity-0")} size={10} weight="bold" />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((row) => (
            <tr className="hover:bg-cms-surface hover:text-cms-text" key={Object.values(row).filter((value) => typeof value === "string").join("\n")}>
              {columns.map((column, index) => (
                <Cell bar={column === measure && !heat ? Number(row[column.key]) / (most || 1) : undefined} column={column} heat={heat} key={column.key} name={index === 0} onFilter={onFilter} row={row} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit ? (
        <div className="p-3 text-center"><Button onClick={() => setLimit((count) => count + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>
      ) : null}
    </ScrollArea>
  );
}

type CellProps = { bar?: number; column: ReportColumn; heat?: boolean; name: boolean; onFilter: ReportTableProps["onFilter"]; row: ReportRow };

function Cell({ bar, column, heat, name, onFilter, row }: CellProps) {
  const text = cellText(column, row);
  const value = String(row[column.key] ?? "");
  const { key } = column;
  if (column.format !== "text") {
    const share = heat && column.format === "percent" ? Number(row[key]) : undefined;
    return (
      <td className={cn("h-10 border-b border-cms-line px-3 py-0 text-right tabular-nums", share !== undefined && "p-px")}>
        {share === undefined ? bar === undefined ? text : (
          <span className="flex items-center justify-end gap-3">
            <span aria-hidden="true" className="w-full max-w-40 min-w-10"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-accent forced-colors:bg-[Highlight]" style={{ width: `${bar * 100}%` }} /></span>
            <span className="min-w-12 text-cms-text">{text}</span>
          </span>
        ) : (
          <span className="flex h-full min-w-20 items-center justify-end rounded-cms-sm px-3 text-cms-text" style={{ backgroundColor: `color-mix(in srgb, var(--color-cms-accent) ${Math.round(share * 80)}%, transparent)` }}>{text}</span>
        )}
      </td>
    );
  }
  const content = text || <span className="text-cms-subtle">{name ? "Not known" : "–"}</span>;
  return (
    <td className={cn("h-10 max-w-90 border-b border-cms-line px-3 py-0", name && "text-cms-text")}>
      {value && onFilter && isReportFilter(key) ? (
        <button
          aria-label={`Show only ${text}`}
          className={cn("-mx-1.5 block max-w-[calc(100%+var(--spacing)*3)] truncate rounded-cms-sm px-1.5 py-0.5 text-left transition-colors hover:bg-cms-raised", focusRing)}
          onClick={() => onFilter(key, value)}
          title={text}
          type="button"
        >
          {text}
        </button>
      ) : <span className="block truncate" title={text || undefined}>{content}</span>}
    </td>
  );
}
