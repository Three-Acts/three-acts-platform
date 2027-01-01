import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CaretDownIcon, CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { addDays, addMonths, dayInMonth, dayOf, localNow, monthDays, monthOf, SHORT_MONTHS, showMonth, spokenDay, weekdayOf } from "../../lib/calendar";
import { BareIconButton } from "./bare-icon-button";
import { Button } from "./button";
import { focusRing, forcedCurrentClass } from "./styles";

const WEEKDAYS = [["Mo", "Monday"], ["Tu", "Tuesday"], ["We", "Wednesday"], ["Th", "Thursday"], ["Fr", "Friday"], ["Sa", "Saturday"], ["Su", "Sunday"]];
const pickedClass = cn("bg-cms-accent font-medium text-cms-accent-ink", forcedCurrentClass);

export type CalendarProps = {
  /** The month on show, "YYYY-MM". */
  month: string;
  onMonthChange: (month: string) => void;
  /** The chosen day, "YYYY-MM-DD", or the first of a range. */
  from?: string;
  /** The last day of a range. */
  to?: string;
  onPick: (day: string) => void;
  /** The next press ends the range, so the days up to the pointer show as part of it. */
  ending?: boolean;
  /** The first and last day that can be chosen. */
  min?: string;
  max?: string;
  /** The day to mark as today, when it isn't the reader's own. */
  today?: string;
};

/** One month (Figma DatePicker / Calendar), without a popover, a field or a value of its own. */
export function Calendar({ ending, from, max, min, month, onMonthChange, onPick, to, today = localNow(false) }: CalendarProps) {
  const [picking, setPicking] = useState<"days" | "months">("days");
  const [cursor, setCursor] = useState<string>();
  const [pointed, setPointed] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const first = min && dayOf(min);
  const last = max && dayOf(max);
  const off = (day: string) => Boolean((first && day < first) || (last && day > last));
  const monthOff = (value: string) => Boolean((first && value < monthOf(first)) || (last && value > monthOf(last)));
  const days = monthDays(month);
  const inMonth = (day?: string): day is string => Boolean(day) && monthOf(day!) === month && !off(day!);
  // One day takes Tab; the arrow keys move between the rest.
  const tabStop = [cursor, ending ? to : from, from, to, today].find(inMonth) ?? days.find(inMonth);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [cursor, month]);

  // While the end is being chosen, the range runs to the pointer.
  const preview = ending && from && pointed && !off(pointed) ? pointed : undefined;
  const [start, end] = preview ? [preview < from! ? preview : from!, preview < from! ? from! : preview] : [from, to];

  function move(event: KeyboardEvent, day: string) {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(day, -1), ArrowRight: () => addDays(day, 1), ArrowUp: () => addDays(day, -7), ArrowDown: () => addDays(day, 7),
      Home: () => addDays(day, -weekdayOf(day)), End: () => addDays(day, 6 - weekdayOf(day)),
      PageUp: () => dayInMonth(day, addMonths(monthOf(day), event.shiftKey ? -12 : -1)),
      PageDown: () => dayInMonth(day, addMonths(monthOf(day), event.shiftKey ? 12 : 1))
    };
    const target = moves[event.key]?.();
    if (!target) return;
    event.preventDefault();
    const next = first && target < first ? first : last && target > last ? last : target;
    refocus.current = true;
    setCursor(next);
    setPointed(next);
    onMonthChange(monthOf(next));
  }

  const step = picking === "days" ? 1 : 12;
  const year = month.slice(0, 4);
  const [previous, following] = [addMonths(month, -step), addMonths(month, step)];
  const yearOff = (value: string) => Boolean((first && value.slice(0, 4) < first.slice(0, 4)) || (last && value.slice(0, 4) > last.slice(0, 4)));
  const stepOff = picking === "days" ? monthOff : yearOff;

  return (
    <div className="flex w-65 flex-col gap-1">
      <div className="flex items-center justify-between">
        <BareIconButton aria-label={picking === "days" ? "Previous month" : "Previous year"} disabled={stepOff(previous)} onClick={() => onMonthChange(previous)}>
          <CaretLeftIcon aria-hidden="true" size={14} />
        </BareIconButton>
        <Button aria-label={picking === "days" ? `${showMonth(month)}, choose a month` : `${year}, back to days`} onClick={() => setPicking(picking === "days" ? "months" : "days")} variant="ghost">
          <span aria-live="polite">{picking === "days" ? showMonth(month) : year}</span>
          {picking === "days" ? <CaretDownIcon aria-hidden="true" size={12} /> : null}
        </Button>
        <BareIconButton aria-label={picking === "days" ? "Next month" : "Next year"} disabled={stepOff(following)} onClick={() => onMonthChange(following)}>
          <CaretRightIcon aria-hidden="true" size={14} />
        </BareIconButton>
      </div>
      {picking === "months" ? (
        <div aria-label={`Months of ${year}`} className="grid h-50.5 grid-cols-3 grid-rows-4 gap-0.5" role="group">
          {SHORT_MONTHS.map((label, index) => {
            const value = `${year}-${String(index + 1).padStart(2, "0")}`;
            return (
              <button
                aria-label={showMonth(value)}
                aria-pressed={value === month}
                className={cn("rounded-cms text-ui transition-colors disabled:cursor-not-allowed disabled:text-cms-subtle disabled:opacity-50", focusRing, value === month ? pickedClass : "text-cms-text enabled:hover:bg-cms-raised")}
                disabled={monthOff(value)}
                key={value}
                onClick={() => { onMonthChange(value); setPicking("days"); }}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : (
        <div aria-label={showMonth(month)} aria-multiselectable={to !== undefined || undefined} className="flex flex-col gap-1" onPointerLeave={() => setPointed(undefined)} ref={grid} role="grid">
          <div className="flex" role="row">
            {WEEKDAYS.map(([short, name]) => (
              <span aria-label={name} className="flex h-5 flex-1 items-center justify-center text-micro text-cms-subtle" key={name} role="columnheader">{short}</span>
            ))}
          </div>
          <div className="flex flex-col gap-0.5" role="rowgroup">
            {Array.from({ length: 6 }, (_, week) => (
              <div className="flex" key={week} role="row">
                {days.slice(week * 7, week * 7 + 7).map((day) => {
                  const edge = day === start || day === end;
                  const within = Boolean(start && end && start !== end && day >= start && day <= end);
                  return (
                    <div
                      aria-selected={edge || within}
                      className={cn("relative flex h-control-sm flex-1 justify-center", within && "before:absolute before:inset-y-0 before:bg-cms-accent/20", within && (day === start ? "before:right-0 before:left-1/2" : day === end ? "before:right-1/2 before:left-0" : "before:inset-x-0"))}
                      key={day}
                      role="gridcell"
                    >
                      <button
                        aria-current={day === today ? "date" : undefined}
                        aria-label={spokenDay(day)}
                        className={cn(
                          "relative size-control-sm rounded-cms text-ui tabular-nums transition-colors disabled:cursor-not-allowed disabled:text-cms-subtle disabled:opacity-50",
                          focusRing,
                          edge ? pickedClass : cn("enabled:hover:bg-cms-raised", within || monthOf(day) === month ? "text-cms-text" : "text-cms-subtle")
                        )}
                        data-day={day}
                        disabled={off(day)}
                        onClick={() => { setCursor(day); setPointed(undefined); onPick(day); }}
                        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setPointed(day); }}
                        onKeyDown={(event) => move(event, day)}
                        onPointerEnter={() => setPointed(day)}
                        tabIndex={day === tabStop ? 0 : -1}
                        type="button"
                      >
                        {Number(day.slice(8))}
                        {day === today ? <span aria-hidden="true" className="absolute bottom-0.75 left-1/2 size-0.75 -translate-x-1/2 rounded-full bg-current" /> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
