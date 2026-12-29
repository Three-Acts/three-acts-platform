import {
  asksPeople, bookingLengths, formatClock, formatLength, formatStart, localDate, mostPeople, upcomingSessions,
  type Availability, type BookableTime, type BookingContext
} from "@three-acts/sdk/forms";
import { cn } from "../../lib/class-names";
import { DatePicker } from "../atoms/date-picker";
import { FormField, ScrollArea, Select, type SelectOption } from "../atoms";
import { freeItems, freeTimes, type BookingDraft } from "./booking-draft";

const leftText = ({ free, left }: BookableTime) => free ? `${left} left` : "Full";
const left = (count: number) => <span className="ml-auto pl-3 tabular-nums text-cms-subtle">{count} left</span>;

type BookingFieldsProps = {
  availability: Availability;
  context: BookingContext;
  draft: BookingDraft;
  disabled?: boolean;
  onChange: (draft: BookingDraft) => void;
  /** Set when moving a booking: what it already has stays as it is, and it can't move to where it is. */
  moving?: { from: string; keeps: BookingDraft };
};

/** When a booking is, and what the rules need to know to find room for it. */
export function BookingFields({ availability, context, disabled, draft, moving, onChange }: BookingFieldsProps) {
  const change = (part: Partial<BookingDraft>) => onChange({ ...draft, ...part });
  const asks = (part: keyof BookingDraft) => moving?.keeps[part] === undefined;

  const people = (most: number, together: Partial<BookingDraft> = {}) => asksPeople(availability) && asks("people") ? (
    <FormField label="People" required>
      <Select
        compactPopup
        disabled={disabled}
        onValueChange={(value) => change({ people: Number(value), ...together })}
        options={Array.from({ length: Math.max(most, draft.people ?? 1) }, (_, index) => ({ label: String(index + 1), value: String(index + 1) }))}
        size="sm"
        value={String(draft.people ?? 1)}
      />
    </FormField>
  ) : null;

  if (availability.type === "sessions") {
    const sessions = upcomingSessions(availability, context, { people: draft.people }).filter(({ start }) => start !== moving?.from);
    const chosen = sessions.find(({ start }) => start === draft.start);
    return <>
      <FormField label="When" required>
        {moving ? <SessionList disabled={disabled} onPick={(start) => change({ start })} sessions={sessions} value={draft.start} /> : (
          <Select
            compactPopup
            disabled={disabled}
            onValueChange={(start) => change({ start: start || undefined })}
            options={[
              { label: "Choose a time", value: "", placeholder: true, hidden: true },
              ...sessions.filter((session) => session.free || session === chosen).map((session) => ({ label: formatStart(session.start), value: session.start, trailing: left(session.left) }))
            ]}
            renderValue={({ label, placeholder }) => placeholder ? <span className="text-cms-subtle">{label}</span> : label}
            size="sm"
            value={draft.start ?? ""}
          />
        )}
      </FormField>
      {people(Math.max(1, chosen?.left ?? mostPeople(availability)))}
    </>;
  }

  if (availability.type === "multi-day") {
    const items = freeItems(availability, draft, context);
    const timed = availability.times !== undefined;
    return <>
      <FormField label="When" required>
        <DatePicker
          disabled={disabled}
          endDate="required"
          min={localDate(context.now)}
          onChange={(value) => change({ start: value?.from, end: value?.to, item: moving?.keeps.item })}
          placeholder="Choose dates"
          time={timed ? "required" : "none"}
          value={draft.start ? { from: draft.start, ...(draft.end ? { to: draft.end } : {}) } : undefined}
        />
      </FormField>
      {people(mostPeople(availability))}
      <FormField label="Item" required>
        <Choice
          disabled={disabled}
          empty={draft.start && draft.end ? "Nothing is free on these dates" : "Choose the dates first"}
          onPick={(item) => change({ item })}
          options={items.map((item) => ({ label: item.label, value: item.id, trailing: left(item.left) }))}
          value={draft.item}
        />
      </FormField>
    </>;
  }

  const times = freeTimes(availability, draft, context);
  const lengths = availability.type === "reservations" ? bookingLengths(availability) : [];
  const waits = availability.type === "appointments" && !draft.service;
  return <>
    {availability.type === "appointments" && asks("service") ? (
      <FormField label="Service" required>
        <Choice
          disabled={disabled}
          empty="No services"
          onPick={(service) => change({ service, start: undefined })}
          options={availability.services.map(({ id, label, length }) => ({ label: `${label}, ${formatLength(length)}`, value: id }))}
          value={draft.service}
        />
      </FormField>
    ) : null}
    {people(mostPeople(availability), { start: undefined })}
    {availability.type === "reservations" && availability.chooseItem && asks("item") ? (
      <FormField label="Item" required>
        <Choice disabled={disabled} empty="No items" onPick={(item) => change({ item, start: undefined })} options={availability.items.map(({ id, label }) => ({ label, value: id }))} value={draft.item} />
      </FormField>
    ) : null}
    {lengths.length > 1 ? (
      <FormField label="Length" required>
        <Select
          compactPopup
          disabled={disabled}
          onValueChange={(length) => change({ length: Number(length), start: undefined })}
          options={lengths.map((length) => ({ label: formatLength(length), value: String(length) }))}
          size="sm"
          value={String(draft.length)}
        />
      </FormField>
    ) : null}
    <FormField label="When" required>
      <DatePicker
        disabled={disabled}
        endDate="none"
        min={localDate(context.now)}
        onChange={(value) => change({ date: value?.from, start: undefined })}
        time="none"
        value={draft.date ? { from: draft.date } : undefined}
      />
    </FormField>
    <FormField label="Time" required>
      <Choice
        disabled={disabled}
        empty={waits ? "Choose a service first" : draft.date ? "Nothing is free on this day" : "Choose a day first"}
        onPick={(start) => change({ start })}
        options={times.filter(({ start }) => start !== moving?.from).map(({ start }) => ({ label: formatClock(start), value: start }))}
        value={draft.start}
      />
    </FormField>
  </>;
}

/** A select that says why there is nothing to choose yet. */
function Choice({ disabled, empty, onPick, options, value }: { disabled?: boolean; empty: string; onPick: (value: string) => void; options: SelectOption[]; value: string | undefined }) {
  const known = options.some((option) => option.value === value);
  return (
    <Select
      compactPopup
      disabled={disabled || !options.length}
      onValueChange={onPick}
      options={[{ label: options.length ? "Choose one" : empty, value: "", placeholder: true, hidden: true }, ...options]}
      size="sm"
      value={known ? value! : ""}
    />
  );
}

/** Every other session, full ones included, so that it's clear why one can't be chosen. */
function SessionList({ disabled, onPick, sessions, value }: { disabled?: boolean; onPick: (start: string) => void; sessions: BookableTime[]; value: string | undefined }) {
  if (!sessions.length) return <p className="m-0 rounded-cms border border-cms-line-strong bg-cms-surface p-3 text-ui text-cms-subtle">There are no other times to move to.</p>;
  return (
    <div className="overflow-hidden rounded-cms border border-cms-line-strong bg-cms-surface">
      <ScrollArea viewportClassName="max-h-72">
        <div aria-label="When" role="radiogroup">
          {sessions.map((session) => {
            const { free, start } = session;
            return (
              <label className={cn("block border-b border-cms-line last:border-b-0", free ? "cursor-pointer" : "cursor-not-allowed")} key={start}>
                <input checked={value === start} className="peer sr-only" disabled={disabled || !free} name="session" onChange={() => onPick(start)} type="radio" value={start} />
                <span className={cn(
                  "flex h-9 items-center justify-between gap-3 px-3 text-ui tabular-nums peer-checked:bg-cms-raised",
                  "peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-solid peer-focus-visible:outline-cms-accent",
                  free ? "text-cms-text hover:bg-cms-raised" : "text-cms-subtle"
                )}>
                  {formatStart(start)}
                  <span className="text-cms-muted">{leftText(session)}</span>
                </span>
              </label>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
