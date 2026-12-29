import { useState } from "react";
import type { ReportColumn, ReportRow } from "@three-acts/sdk/analytics";
import { cn } from "../../lib/class-names";
import { axisTicks, cellText, formatNumber } from "./report-values";

const DATE: ReportColumn = { key: "date", label: "Date", format: "text" };
const shortDay = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const at = (share: number) => `${share * 100}%`;

/**
 * One measure, day by day. A slider covers the plot, so arrow keys and touch
 * read each day as the pointer does, and a screen reader hears its value.
 */
export function VisitsChart({ column, rows }: { column: ReportColumn; rows: ReportRow[] }) {
  const [active, setActive] = useState<number | null>(null);
  const values = rows.map((row) => Number(row[column.key]) || 0);
  const ticks = axisTicks(Math.max(...values, column.format === "percent" ? 0.04 : 4), column.format);
  const top = ticks[ticks.length - 1];
  const last = Math.max(rows.length - 1, 1);
  const x = (index: number) => rows.length === 1 ? 0.5 : index / last;
  const y = (value: number) => 1 - value / top;
  const line = values.map((value, index) => `${index ? "L" : "M"}${x(index) * 100} ${y(value) * 100}`).join("");
  const labels = Math.min(rows.length, 6);
  const dates = Array.from({ length: labels }, (_, index) => labels === 1 ? 0 : Math.round(index * (rows.length - 1) / (labels - 1)));
  const day = active === null ? null : Math.min(active, rows.length - 1);
  const said = (index: number) => `${cellText(DATE, rows[index])}: ${cellText(column, rows[index])} ${column.label.toLowerCase()}`;

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-ui tabular-nums text-cms-subtle">
      <div aria-hidden="true" className="relative">
        {/* The widest label sets the column; the rest sit on their gridlines. */}
        <span className="invisible">{ticks.map((tick) => formatNumber(tick, column.format, true)).reduce((left, right) => right.length > left.length ? right : left)}</span>
        {ticks.map((tick) => <span className="absolute right-0 -translate-y-1/2" key={tick} style={{ top: at(y(tick)) }}>{formatNumber(tick, column.format, true)}</span>)}
      </div>
      <div
        className="relative h-56 rounded-cms-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-solid has-focus-visible:outline-cms-accent"
        onPointerLeave={() => setActive(null)}
        onPointerMove={({ clientX, currentTarget }) => {
          const { left, width } = currentTarget.getBoundingClientRect();
          setActive(Math.min(rows.length - 1, Math.max(0, Math.round((clientX - left) / width * last))));
        }}
      >
        {ticks.map((tick) => <span aria-hidden="true" className={cn("absolute inset-x-0 h-px", tick ? "bg-cms-line" : "bg-cms-line-strong")} key={tick} style={{ top: at(y(tick)) }} />)}
        <svg aria-hidden="true" className="absolute inset-0 size-full overflow-visible text-cms-accent forced-colors:text-[Highlight]" preserveAspectRatio="none" viewBox="0 0 100 100">
          {rows.length > 1 ? <path d={`${line}L100 100L0 100Z`} fill="currentColor" opacity="0.1" /> : null}
          <path d={rows.length > 1 ? line : `${line}h0`} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={rows.length > 1 ? 2 : 8} vectorEffect="non-scaling-stroke" />
        </svg>
        {day === null ? null : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0" style={{ left: at(x(day)) }}>
            <span className="absolute inset-y-0 w-px bg-cms-track" />
            <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cms-accent ring-2 ring-cms-bg" style={{ top: at(y(values[day])) }} />
            <span className={cn("absolute top-0 grid gap-0.5 whitespace-nowrap rounded-cms border border-cms-line-strong bg-cms-elevated px-2 py-1.5 shadow-cms-popup", x(day) > 0.5 ? "right-3" : "left-3")}>
              <span className="text-ui-lg font-semibold text-cms-text">{cellText(column, rows[day])}</span>
              <span className="text-cms-muted">{cellText(DATE, rows[day])}</span>
            </span>
          </div>
        )}
        <input
          aria-label={`${column.label} by day`}
          aria-valuetext={said(day ?? rows.length - 1)}
          className="absolute inset-0 m-0 size-full cursor-crosshair appearance-none opacity-0"
          max={rows.length - 1}
          min={0}
          onBlur={() => setActive(null)}
          onChange={({ currentTarget }) => setActive(Number(currentTarget.value))}
          onFocus={({ currentTarget }) => { if (currentTarget.matches(":focus-visible")) setActive(day ?? rows.length - 1); }}
          type="range"
          value={day ?? rows.length - 1}
        />
      </div>
      <div aria-hidden="true" className="relative col-start-2 mt-2 h-4">
        {dates.map((index, place) => (
          <span
            className={cn("absolute whitespace-nowrap", labels === 1 ? "-translate-x-1/2" : place === labels - 1 ? "-translate-x-full" : place ? "-translate-x-1/2" : "")}
            key={index}
            style={{ left: at(x(index)) }}
          >
            {shortDay.format(Date.parse(String(rows[index].date)))}
          </span>
        ))}
      </div>
    </div>
  );
}
