import type { ReactNode } from "react";
import { CalendarCheckIcon } from "@phosphor-icons/react";
import { formatClock, formatDay, localDate, type Availability } from "@three-acts/sdk/forms";
import { calendarHours, fillText, timelineRows, weekDays, type Booked, type CalendarEntry } from "../../lib/bookings";
import { cn } from "../../lib/class-names";
import { focusRing, ScrollArea } from "../atoms";
import { CapacityRing } from "./capacity-ring";

/** "Wed 30" */
const shortDay = (date: string) => formatDay(date).split(" ").slice(0, 2).join(" ");
const bookingCount = (count: number) => count === 1 ? "1 booking" : `${count} bookings`;

const blockClass = (selected: boolean) => cn(
  "rounded-cms border text-left text-ui transition-colors",
  selected ? "border-cms-accent bg-cms-accent-surface text-cms-text forced-colors:border-[Highlight]" : "border-cms-line-strong bg-cms-raised text-cms-muted hover:bg-cms-elevated",
  focusRing
);

function DayNames({ days, today }: { days: string[]; today: string }) {
  return days.map((day) => (
    <div
      aria-current={day === today ? "date" : undefined}
      className={cn("flex min-w-0 items-center border-l border-cms-line px-2 text-ui tabular-nums", day === today ? "font-medium text-cms-text" : "text-cms-muted")}
      key={day}
    >
      <span className="truncate">{shortDay(day)}</span>
    </div>
  ));
}

type WeekProps = {
  monday: string;
  /** The time there, "2026-12-29T14:05". */
  now: string;
  children: ReactNode;
  /** What the first column holds. */
  columns: string;
};

/** The row of days over a week. It stays while the week under it scrolls. */
function Week({ children, columns, monday, now }: WeekProps) {
  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1">
      <div className="min-w-160">
        <div className={cn("sticky top-0 z-10 grid h-8 border-b border-cms-line-strong bg-cms-bg", columns)}>
          <div />
          <DayNames days={weekDays(monday)} today={localDate(now)} />
        </div>
        {children}
      </div>
    </ScrollArea>
  );
}

type BookingCalendarProps = {
  availability: Availability;
  entries: CalendarEntry[];
  monday: string;
  now: string;
  onOpen: (entry: CalendarEntry) => void;
  /** The key of the block that's open, or the start of the one being booked. */
  selected?: string;
};

/** A week of bookings. Every block is a session, or everyone who starts in the same hour. */
export function BookingCalendar({ availability, entries, monday, now, onOpen, selected }: BookingCalendarProps) {
  const hours = calendarHours(availability, entries);
  const first = hours[0] * 60;
  return (
    <Week columns="grid-cols-[4rem_repeat(7,minmax(0,1fr))]" monday={monday} now={now}>
      <div className="grid grid-cols-[4rem_repeat(7,minmax(0,1fr))]">
        <div aria-hidden="true">
          {hours.map((hour) => (
            <div className="h-hour border-b border-cms-line pr-2 pt-1 text-right text-ui tabular-nums text-cms-muted" key={hour}>{formatClock(`${String(hour).padStart(2, "0")}:00`)}</div>
          ))}
        </div>
        {weekDays(monday).map((day) => (
          <div aria-label={formatDay(day)} className="relative border-l border-cms-line" key={day} role="group">
            {hours.map((hour) => <div aria-hidden="true" className="h-hour border-b border-cms-line" key={hour} />)}
            {entries.filter(({ date }) => date === day).map((entry) => (
              <CalendarBlock entry={entry} first={first} key={entry.key} onOpen={() => onOpen(entry)} selected={entry.key === selected || entry.start === selected} />
            ))}
          </div>
        ))}
      </div>
    </Week>
  );
}

function CalendarBlock({ entry, first, onOpen, selected }: { entry: CalendarEntry; first: number; onOpen: () => void; selected: boolean }) {
  const { booked, date, fill, from, lane, lanes, start, to } = entry;
  const length = to - from;
  const summary = fill ? `${fillText(fill)}, ${bookingCount(booked.length)}` : booked.length === 1 ? nameOf(booked[0]) : bookingCount(booked.length);
  return (
    <button
      aria-label={`${formatDay(date)}, ${formatClock(start)}, ${summary}`}
      aria-pressed={selected}
      data-entry=""
      className={cn("absolute flex flex-col overflow-hidden", length < 60 ? "px-2 py-0.5" : "p-2", blockClass(selected))}
      onClick={onOpen}
      style={{
        // An inset of 2px keeps the lines of the grid visible around it.
        top: `calc(var(--spacing-hour) * ${(from - first) / 60} + 2px)`,
        height: `max(calc(var(--spacing-hour) * ${length / 60} - 5px), 1.25rem)`,
        left: `calc(${100 / lanes * lane}% + 2px)`,
        width: `calc(${100 / lanes}% - 5px)`
      }}
      type="button"
    >
      <span className="shrink-0 font-semibold tabular-nums text-cms-text">{formatClock(start)}</span>
      {length < 45 ? null : fill ? (
        <span className="mt-1 flex min-w-0 shrink-0 items-center gap-1.5"><CapacityRing fill={fill} /><span className="truncate tabular-nums">{fillText(fill)}</span></span>
      ) : <span className="mt-1 truncate">{summary}</span>}
      {fill && length >= 80 ? (
        <span className={cn("mt-auto flex min-w-0 shrink-0 items-center gap-1.5", !selected && "text-cms-subtle")}>
          <CalendarCheckIcon aria-hidden="true" className="shrink-0" size={16} /><span className="truncate">{bookingCount(booked.length)}</span>
        </span>
      ) : null}
    </button>
  );
}

const nameOf = ({ record }: Booked) => String(record.values.submittedBy || "No name");

type BookingTimelineProps = {
  availability: Extract<Availability, { type: "multi-day" }>;
  booked: Booked[];
  monday: string;
  now: string;
  onOpen: (recordId: string) => void;
  selected?: string;
};

/** Longer bookings: a row for each item, with a bar from the start of a booking to its end. */
export function BookingTimeline({ availability, booked, monday, now, onOpen, selected }: BookingTimelineProps) {
  const days = weekDays(monday);
  const rows = timelineRows(availability, booked, monday);
  // Empty rows carry the grid to the bottom of a tall screen.
  const spare = Math.max(0, 14 - rows.length);
  return (
    <Week columns="grid-cols-[8.75rem_repeat(7,minmax(0,1fr))]" monday={monday} now={now}>
      {rows.map(({ bars, key, label }) => (
        <div aria-label={label} className="flex h-hour border-b border-cms-line" key={key} role="group">
          <div className="flex w-35 shrink-0 items-center px-3 text-ui text-cms-text"><span className="truncate" title={label}>{label}</span></div>
          <div className="relative grid min-w-0 flex-1 grid-cols-7">
            {days.map((day) => <div aria-hidden="true" className="border-l border-cms-line" key={day} />)}
            {bars.map((bar) => {
              const { booking, from, record, to } = bar;
              return (
                <button
                  aria-label={`${nameOf(bar)}, ${formatDay(booking.start)} to ${formatDay(booking.end)}`}
                  aria-pressed={record.id === selected}
                  data-entry=""
                  className={cn("absolute top-1/2 flex h-8.5 -translate-y-1/2 items-center overflow-hidden px-2 font-semibold", blockClass(record.id === selected))}
                  key={record.id}
                  onClick={() => onOpen(record.id)}
                  style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
                  type="button"
                >
                  <span className="truncate text-cms-text">{nameOf(bar)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div aria-hidden="true">
        {Array.from({ length: spare }, (_, index) => (
          <div className="flex h-hour border-b border-cms-line" key={index}>
            <div className="w-35 shrink-0" />
            <div className="grid min-w-0 flex-1 grid-cols-7">{days.map((day) => <div className="border-l border-cms-line" key={day} />)}</div>
          </div>
        ))}
      </div>
    </Week>
  );
}
