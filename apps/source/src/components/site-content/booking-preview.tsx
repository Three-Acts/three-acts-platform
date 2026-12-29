import {
  addDays, asksPeople, bookableItems, bookableTimes, busyTime, formatClock, formatLength, formatStart, localDate, upcomingSessions,
  type Availability, type BookingContext
} from "@three-acts/sdk/forms";
import { useMemo } from "react";
import type { Booked } from "../../lib/bookings";
import { cn } from "../../lib/class-names";
import { FormField, Select } from "../atoms";
import { DatePicker } from "../atoms/date-picker";

const nothing = () => {};
/** How far ahead to look for a day with something free, so that typing in the editor stays quick. */
const DAYS = 45;

type BookingPreviewProps = { availability: Availability; booked: readonly Booked[]; now: string };

/** What a booking form asks for on the website, with the first free time chosen. */
export function BookingPreview({ availability, booked, now }: BookingPreviewProps) {
  const context = useMemo<BookingContext>(() => ({ now, busy: booked.map(({ booking }) => busyTime(booking)) }), [booked, now]);
  const example = useMemo(() => exampleOf(availability, context), [availability, context]);
  const { date, items, people, sessions, stay, times } = example;
  const shown = (label: string, value: string) => <FormField label={label} required><Select ariaLabel={label} onValueChange={nothing} options={[{ label: value, value: "it" }]} size="sm" value="it" /></FormField>;
  const day = (label: string, value: string | undefined) => (
    <FormField className="mb-0" label={label} required><DatePicker endDate="none" onChange={nothing} time={value?.includes("T") ? "required" : "none"} value={value ? { from: value } : undefined} /></FormField>
  );
  const group = people === undefined ? null : shown("People", String(people));

  switch (availability.type) {
    case "sessions": return <>
      <FormField label="When" required><Options options={sessions.map(({ free, left, start }) => ({ key: start, label: formatStart(start), free, note: free ? `${left} left` : "Full" }))} /></FormField>
      {group}
    </>;
    case "multi-day": return <>
      <div className="mb-4 grid grid-cols-2 gap-3">{day("From", stay?.start)}{day("To", stay?.end)}</div>
      {group}
      <FormField label="Available" required><Options options={items.map(({ free, id, label, left }) => ({ key: id, label: label || "Item", free, note: free ? `${left} left` : "Full" }))} /></FormField>
    </>;
    default: {
      const service = availability.type === "appointments" ? availability.services[0] : undefined;
      const item = availability.type === "reservations" && availability.chooseItem ? availability.items[0]?.label || "Item" : undefined;
      return <>
        {service ? shown("Service", `${service.label || "Service"}, ${formatLength(service.length)}`) : null}
        {group}
        {item ? shown("Item", item) : null}
        <FormField label="When" required>
          <DatePicker endDate="none" onChange={nothing} time="none" value={date ? { from: date } : undefined} />
          {times.length ? <Times times={times} /> : null}
        </FormField>
        {availability.type === "reservations" && availability.maxLength > availability.length ? shown("Length", formatLength(availability.length)) : null}
      </>;
    }
  }
}

type Free = { free: boolean };
const firstFree = (options: readonly Free[]) => options.findIndex(({ free }) => free);

function Times({ times }: { times: readonly (Free & { start: string })[] }) {
  const chosen = firstFree(times);
  return (
    <div className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
      {times.map(({ free, start }, index) => (
        <span
          className={cn(
            "grid h-7 place-items-center rounded-cms border text-ui tabular-nums",
            index === chosen ? "border-cms-accent bg-cms-raised text-cms-text" : "border-cms-line-strong bg-cms-surface",
            free ? "text-cms-text" : "text-cms-subtle"
          )}
          key={start}
        >
          {formatClock(start)}
        </span>
      ))}
    </div>
  );
}

function Options({ options }: { options: readonly (Free & { key: string; label: string; note: string })[] }) {
  const chosen = firstFree(options);
  if (!options.length) return <p className="m-0 rounded-cms border border-cms-line-strong bg-cms-surface p-3 text-ui text-cms-subtle">Nothing to book yet.</p>;
  return (
    <ul className="m-0 list-none overflow-hidden rounded-cms border border-cms-line-strong bg-cms-surface p-0">
      {options.map(({ free, key, label, note }, index) => (
        <li className={cn("flex h-9 items-center justify-between gap-3 border-b border-cms-line px-3 text-ui tabular-nums last:border-b-0", index === chosen && "bg-cms-raised", free ? "text-cms-text" : "text-cms-subtle")} key={key}>
          <span className="min-w-0 truncate">{label}</span>
          <span className="shrink-0 text-cms-muted">{note}</span>
        </li>
      ))}
    </ul>
  );
}

type Example = {
  people?: number;
  date?: string;
  times: { start: string; free: boolean }[];
  sessions: { start: string; free: boolean; left: number }[];
  stay?: { start: string; end: string };
  items: { id: string; label: string; free: boolean; left: number }[];
};

/** The first day that has something free, as a visitor would find it. */
function exampleOf(availability: Availability, context: BookingContext): Example {
  const people = asksPeople(availability) ? 2 : undefined;
  const none: Example = { people, times: [], sessions: [], items: [] };
  const today = localDate(context.now);
  if (availability.type === "sessions") return { ...none, sessions: upcomingSessions(availability, context, { limit: 4, people: people ?? 1 }) };
  for (let offset = 0; offset < Math.min(DAYS, availability.opens); offset++) {
    const date = addDays(today, offset);
    if (availability.type === "multi-day") {
      const end = addDays(date, availability.minimum);
      const open = availability.times?.[0]?.from;
      const stay = open ? { start: `${date}T${open}`, end: `${end}T${open}` } : { start: date, end };
      const items = bookableItems(availability, { ...stay, people }, context);
      if (firstFree(items) >= 0) return { ...none, stay, items };
      continue;
    }
    const times = bookableTimes(availability, { date, people, service: availability.type === "appointments" ? availability.services[0]?.id : undefined }, context);
    if (firstFree(times) >= 0) return { ...none, date, times: times.slice(0, 10).some(({ free }) => free) ? times.slice(0, 10) : times.slice(firstFree(times), firstFree(times) + 10) };
  }
  return none;
}
