import { useState, type ReactNode } from "react";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, isReportFilter, type AnalyticsReportId, type ReportColumn, type ReportFilter, type ReportRow } from "@three-acts/sdk/analytics";
import type { Days } from "../../cms/analytics";
import { cn } from "../../lib/class-names";
import { Button, columnHeaderClass, currentRowBarClass, focusRing, ScrollArea } from "../atoms";
import { ColumnPicker } from "../workspace/column-picker";
import { ChangeArrow } from "./change-arrow";
import { ChangeCard } from "./change-card";
import { Mark } from "./marks";
import { cellText, changeSince, valueKind, type ReportLine, type Sort } from "./report-values";
import { useChangeCard } from "./use-change-card";

const PAGE = 100;

/** Each column's share of the table (Figma ReportTable), so rows don't shift when a report loads or is sorted. */
const WIDTHS: Record<AnalyticsReportId, Record<string, number>> = {
  overview: { date: 190, visitors: 205, sessions: 150, views: 130, engaged: 140, time: 160, submissions: 180 },
  pages: { page: 364, views: 214, visitors: 171, engaged: 174, time: 232 },
  sources: { source: 223, medium: 222, sessions: 192, visitors: 153, engaged: 156, time: 209 },
  countries: { country: 224, visitors: 249, sessions: 208, engaged: 203, time: 271 },
  devices: { device: 224, visitors: 249, sessions: 208, engaged: 203, time: 271 },
  languages: { language: 224, visitors: 249, sessions: 208, engaged: 203, time: 271 },
  clicks: { text: 239, link: 339, page: 221, clicks: 198, visitors: 158 },
  scroll: { page: 393, views: 150, depth25: 153, depth50: 153, depth75: 153, depth90: 153 },
  submissions: { form: 180, submissions: 215, missed: 110, spam: 90, provider: 90, completed: 155, topPage: 165, topSource: 155, topCountry: 160 },
  landing: { landing: 250, sessions: 190, search: 105, direct: 105, links: 105, email: 105, ai: 105, submissionRate: 190 }
};
const OTHER_WIDTH = 150;
/** Narrower than this share of its drawn width, the table scrolls sideways instead. */
const TIGHTEST = 0.72;
/** Room for a heading in capitals: each letter, then the arrow and padding. */
const headingWidth = (label: string) => label.length * 9 + 38;

/** Cells shaded by their part of a whole, so the strong ones show at a glance. */
function shade(report: AnalyticsReportId, { key }: ReportColumn, row: ReportRow): number | undefined {
  if (report === "scroll" && key.startsWith("depth")) return Number(row[key]);
  if (report === "landing" && ["search", "direct", "links", "email", "ai"].includes(key)) return Number(row.sessions) ? Number(row[key]) / Number(row.sessions) : 0;
}

type ReportTableProps = {
  columns: readonly ReportColumn[];
  days: Days;
  /** The first column that only the provider knows, when the ones before it are the platform's own. */
  from?: string;
  /** The columns someone hid, which `columns` leaves out. */
  hidden: readonly string[];
  label: string;
  lines: ReportLine[];
  onFilter?: (filter: ReportFilter, value: string) => void;
  /** A row opens beside the list, which then shows only its names and first number. */
  onOpen?: (value: string) => void;
  onSort: (sort: Sort) => void;
  onToggleColumn: (key: string) => void;
  opened?: string;
  report: AnalyticsReportId;
  sort: Sort;
};

/** A report's rows. The first number also shows as a bar, so the biggest rows stand out. */
export function ReportTable({ columns: allColumns, days, from, hidden, label, lines, onFilter, onOpen, onSort, onToggleColumn, opened, report, sort }: ReportTableProps) {
  const [limit, setLimit] = useState(PAGE);
  const { hide, listeners, remember, shown } = useChangeCard();
  const beside = opened !== undefined;
  const measure = allColumns.find(({ format }) => format !== "text");
  const columns = beside ? allColumns.filter((column, index) => !index || column === measure) : allColumns;
  const most = measure ? Math.max(...lines.map(({ row }) => Number(row[measure.key]) || 0), 0) : 0;
  const barred = !beside && report !== "scroll" ? measure : undefined;
  const own = beside ? -1 : columns.findIndex(({ key }) => key === from);
  const widths = columns.map(({ key }) => WIDTHS[report][key] ?? OTHER_WIDTH);
  const whole = widths.reduce((sum, width) => sum + width, 0);
  const tightest = Math.max(TIGHTEST, ...columns.map(({ label }, index) => headingWidth(label) / widths[index]));

  return (
    <ScrollArea className="min-h-0 flex-1">
      <table
        aria-label={label}
        className="w-full table-fixed border-separate border-spacing-0 text-left text-ui text-cms-muted"
        onWheel={hide}
        style={beside ? undefined : { minWidth: `calc(${whole * tightest}px + var(--spacing-select-col))` }}
        {...listeners}
      >
        <colgroup>{widths.map((width, index) => <col key={columns[index].key} style={{ width: `${width / whole * 100}%` }} />)}{beside ? null : <col className="w-select-col" />}</colgroup>
        <thead>
          {own > 0 ? (
            <tr>
              <td className="sticky top-0 z-10 h-7 bg-cms-bg p-0" colSpan={own} />
              <th className="sticky top-0 z-10 h-7 border-l border-cms-line bg-cms-bg px-3 pt-1 font-medium text-cms-text" colSpan={columns.length - own + 1} scope="colgroup">From Google Analytics <span className="font-normal text-cms-subtle">about the submissions it saw</span></th>
            </tr>
          ) : null}
          <tr>
            {columns.map((column, index) => {
              const sorted = sort.key === column.key;
              const Arrow = sorted && !sort.descending ? CaretUpIcon : CaretDownIcon;
              return (
                <th aria-sort={sorted ? (sort.descending ? "descending" : "ascending") : undefined} className={cn(columnHeaderClass, "sticky z-10 bg-cms-bg px-2 py-0", own > 0 ? "top-7" : "top-0", index === own && "border-l")} key={column.key} scope="col">
                  <button
                    className={cn("flex h-6 max-w-full items-center gap-1 whitespace-nowrap rounded-cms-sm px-1 uppercase tracking-label hover:text-cms-text", focusRing, column.format !== "text" && "ml-auto flex-row-reverse", sorted && "text-cms-text")}
                    onClick={() => onSort({ key: column.key, descending: sorted ? !sort.descending : column.format !== "text" })}
                    type="button"
                  >
                    <span className="truncate">{column.label}</span>
                    <Arrow aria-hidden="true" className={cn("shrink-0", !sorted && "opacity-0")} size={10} weight="bold" />
                  </button>
                </th>
              );
            })}
            {beside ? null : (
              <th className={cn(columnHeaderClass, "sticky right-0 z-20 bg-cms-bg p-0", own > 0 ? "top-7" : "top-0")} scope="col">
                <span className="flex justify-center"><ColumnPicker columns={ANALYTICS_REPORTS[report].columns.slice(1)} hidden={hidden} onToggle={onToggleColumn} /></span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {lines.slice(0, limit).map(({ before, row }) => {
            const value = String(row[allColumns[0].key] ?? "");
            const current = beside && value === opened;
            const opens = onOpen && value;
            return (
              <tr
                className={cn("text-cms-muted", current ? "bg-cms-raised text-cms-text" : "hover:bg-cms-surface hover:text-cms-text", opens && "cursor-pointer")}
                key={allColumns.filter(({ format }) => format === "text").map(({ key }) => row[key]).join("\n")}
                onClick={opens ? () => onOpen(value) : undefined}
              >
                {columns.map((column, index) => column.format === "text" ? (
                  <TextCell column={column} current={current} key={column.key} name={index === 0} onFilter={onFilter} onOpen={opens ? onOpen : undefined} row={row} />
                ) : (
                  <NumberCell bar={column === barred ? Number(row[column.key]) / (most || 1) : undefined} before={before} column={column} key={column.key} remember={remember} row={row} share={beside ? undefined : shade(report, column, row)} strong={column === measure && !beside} />
                ))}
                {beside ? null : <td className={cellClass} />}
              </tr>
            );
          })}
        </tbody>
      </table>
      {lines.length > limit ? (
        <div className="p-3 text-center"><Button onClick={() => setLimit((count) => count + PAGE)}>Show {Math.min(PAGE, lines.length - limit)} more</Button></div>
      ) : null}
      {shown ? <ChangeCard days={days} {...shown} /> : null}
    </ScrollArea>
  );
}

const cellClass = "h-10 border-b border-cms-line py-0";

type NumberCellProps = { bar?: number; before?: ReportRow; column: ReportColumn; remember: ReturnType<typeof useChangeCard>["remember"]; row: ReportRow; share?: number; strong: boolean };

function NumberCell({ bar, before, column, remember, row, share, strong }: NumberCellProps) {
  const now = Number(row[column.key]) || 0;
  const then = Number(before?.[column.key]) || 0;
  // Fewer of these is good news, and an arrow down would say the opposite.
  const change = column.key === "spam" || column.key === "missed" ? undefined : changeSince(now, then, column.format);
  const number: ReactNode = (
    <span className="inline-flex items-center justify-end gap-1">
      {change ? <ChangeArrow change={change} shaded={share !== undefined} was={cellText(column, before!)} /> : null}
      {cellText(column, row)}
    </span>
  );
  const day = (line?: ReportRow) => ({ from: String(line?.date), to: String(line?.date) });
  const said = change ? { "data-change": "", ref: remember({ before: then, column, now, on: row.date ? [day(row), day(before)] : undefined }) } : {};
  if (share !== undefined) {
    return (
      <td className={cn(cellClass, "p-px tabular-nums")} {...said}>
        <span className="flex h-full items-center justify-end rounded-cms-sm px-2.75 text-cms-text" style={{ backgroundColor: `color-mix(in srgb, var(--color-cms-accent) ${Math.round(share * 80)}%, transparent)` }}>{number}</span>
      </td>
    );
  }
  return (
    <td className={cn(cellClass, "px-3 text-right tabular-nums", strong && "text-cms-text")} {...said}>
      {bar === undefined ? number : (
        <span className="flex items-center gap-3">
          <span aria-hidden="true" className="min-w-0 flex-1"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-accent forced-colors:bg-[Highlight]" style={{ width: `${bar * 100}%` }} /></span>
          <span className="w-16 shrink-0">{number}</span>
        </span>
      )}
    </td>
  );
}

type TextCellProps = { column: ReportColumn; current: boolean; name: boolean; onFilter: ReportTableProps["onFilter"]; onOpen: ReportTableProps["onOpen"]; row: ReportRow };

const buttonClass = "-mx-1.5 block max-w-[calc(100%+var(--spacing)*3)] truncate rounded-cms-sm px-1.5 py-0.5 text-left transition-colors hover:bg-cms-raised";
const MARKED = ["source", "country", "device", "language"];

function TextCell({ column, current, name, onFilter, onOpen, row }: TextCellProps) {
  const { key } = column;
  const text = cellText(column, row);
  const value = row[key] === undefined ? undefined : String(row[key]);
  const marked = value !== undefined && MARKED.includes(valueKind(key));
  const act = name && onOpen && value ? () => onOpen(value) : onFilter && value && isReportFilter(key) ? () => onFilter(key, value) : undefined;
  return (
    <td className={cn(cellClass, "px-3", name && "relative text-cms-text", current && name && currentRowBarClass)}>
      <span className="flex min-w-0 items-center gap-2">
        {marked ? <Mark name={key} value={value} /> : null}
        {act ? (
          <button
            aria-current={current || undefined}
            aria-label={onOpen ? undefined : `Show only ${text}`}
            className={cn(buttonClass, focusRing, marked && "ml-0 -translate-x-1.5")}
            data-row={onOpen ? value : undefined}
            onClick={(event) => { event.stopPropagation(); act(); }}
            title={text}
            type="button"
          >
            {text}
          </button>
        ) : <span className="block truncate" title={text || undefined}>{text || <span className="text-cms-subtle">{name || marked ? "Not known" : "–"}</span>}</span>}
      </span>
    </td>
  );
}
