import { useRef, type ReactNode } from "react";
import { addDays, bookingLimits, bookingTypes, localDate, type Availability, type BookingItem, type BookingService, type BookingType, type ClosedDate, type OpenTime, type Session } from "@three-acts/sdk/forms";
import {
  breakOptions, clockOptions, closesOptions, countOptions, daysText, itemProblem, lengthOptions, minimumOptions, newItem, newService, newSession, newTime,
  opensOptions, placeProblem, startAvailability, type AvailabilityPlace
} from "../../lib/availability";
import { typeNames } from "../../lib/bookings";
import { moveValue } from "../../cms/types";
import { eyebrowClass, FormField, ListField, ListFieldEmpty, ListFieldFooter, ListFieldRow, SegmentedControl, SegmentedControlText, Select, type ListColumn, type SelectOption } from "../atoms";
import { Toggle } from "../atoms/editor";
import { useSortable } from "../atoms/use-sortable";
import { ClosedCell, CountCell, DateCell, DaysCell, PeopleCell, SelectCell, TextCell } from "./availability-cells";

type AvailabilityEditorProps = {
  /** What's wrong is only said once someone has tried to save. */
  checked: boolean;
  disabled: boolean;
  onChange: (availability: Availability | undefined) => void;
  /** As it was saved. Switching off keeps it for later. */
  saved: Availability | undefined;
  /** The time at the business. */
  now: string;
  value: Availability | undefined;
};

/** When people can book through this form, and what. */
export function AvailabilityEditor({ checked, disabled, now, onChange, saved, value }: AvailabilityEditorProps) {
  // What was filled in before switching off or to another type comes back with it.
  const kept = useRef(new Map<BookingType, Availability>());
  const last = useRef(value?.type ?? "appointments");
  const on = value !== undefined && value.enabled !== false;
  const problem = checked ? placeProblem(value) : undefined;
  const today = localDate(now);

  function switchTo(next: boolean) {
    if (value && on) kept.current.set(value.type, value);
    if (!next) return onChange(saved && { ...saved, enabled: false });
    const type = last.current;
    const stored = { ...(kept.current.get(type) ?? (value?.type === type ? value : startAvailability(type))) };
    delete stored.enabled;
    onChange(stored);
  }
  function choose(type: BookingType) {
    if (!value || type === value.type) return;
    kept.current.set(value.type, value);
    last.current = type;
    const { closed, closes, opens } = value;
    onChange({ ...(kept.current.get(type) ?? startAvailability(type, value)), closed, closes, opens });
  }

  return (
    <section aria-label="Availability" className="mb-4">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <h3 className={`${eyebrowClass} m-0`}>Availability</h3>
        <Toggle ariaLabel="Take bookings" checked={on} disabled={disabled} onChange={switchTo} />
      </div>
      {value && on ? (
        <div className="mt-4">
          <div className="mb-4 flex">
            <SegmentedControl<BookingType> aria-label="What people book" onValueChange={choose} value={value.type}>
              {bookingTypes.map((type) => <SegmentedControlText disabled={disabled} key={type} value={type}>{typeNames[type]}</SegmentedControlText>)}
            </SegmentedControl>
          </div>
          <Rules disabled={disabled} onChange={onChange} problem={problem} today={today} value={value} />
          <Table<ClosedDate>
            add="Add closed date"
            columns={closedColumns}
            disabled={disabled}
            label="Closed dates"
            make={(rows) => ({ date: rows.length ? addDays(rows.at(-1)!.date, 1) : today })}
            max={bookingLimits.closed}
            name={({ date }) => date}
            onChange={(closed) => onChange({ ...value, closed })}
            row={(entry, change, name) => <>
              <DateCell disabled={disabled} label={`Date, ${name}`} onChange={(date) => change({ ...entry, date })} today={today} value={entry.date} />
              <ClosedCell disabled={disabled} label={`Closed, ${name}`} onChange={change} value={entry} />
            </>}
            rows={value.closed}
          />
          <Choice disabled={disabled} label="Bookings open" onChange={(opens) => onChange({ ...value, opens: Number(opens) })} options={opensOptions(value.opens)} value={value.opens} />
          <Choice disabled={disabled} label="Bookings close" onChange={(closes) => onChange({ ...value, closes: Number(closes) })} options={closesOptions(value.closes)} value={value.closes} />
        </div>
      ) : null}
    </section>
  );
}

type RulesProps = {
  disabled: boolean;
  onChange: (availability: Availability) => void;
  problem?: { message: string; place: AvailabilityPlace };
  today: string;
  value: Availability;
};

/** What each type asks for, besides the closed dates and when bookings open and close. */
function Rules({ disabled, onChange, problem, today, value }: RulesProps) {
  const wrong = (place: AvailabilityPlace) => problem?.place === place ? problem.message : undefined;
  const times = (rows: OpenTime[], change: (rows: OpenTime[]) => void) => <Times disabled={disabled} error={wrong("times")} onChange={change} rows={rows} today={today} />;
  const items = (rows: BookingItem[], change: (rows: BookingItem[]) => void) => <Items disabled={disabled} error={wrong("items")} onChange={change} rows={rows} />;

  switch (value.type) {
    case "appointments": return <>
      <Table<BookingService>
        add="Add service"
        columns={serviceColumns}
        disabled={disabled}
        error={wrong("services")}
        label="Services"
        make={newService}
        max={bookingLimits.services}
        name={({ label }) => label}
        onChange={(services) => onChange({ ...value, services })}
        row={(service, change, name) => <>
          <TextCell disabled={disabled} invalid={wrong("services") && !service.label.trim() ? "Enter a name." : undefined} label={`Service, ${name}`} onChange={(label) => change({ ...service, label })} placeholder="Name" value={service.label} />
          <SelectCell disabled={disabled} label={`Length, ${name}`} onChange={(length) => change({ ...service, length: Number(length) })} options={lengthOptions(service.length)} value={String(service.length)} />
          <SelectCell
            disabled={disabled}
            label={`Break after, ${name}`}
            onChange={(length) => change({ id: service.id, label: service.label, length: service.length, ...(Number(length) ? { break: Number(length) } : {}) })}
            options={breakOptions(service.break)}
            value={String(service.break ?? 0)}
          />
        </>}
        rows={value.services}
      />
      <Choice disabled={disabled} label="Bookings at the same time" onChange={(atOnce) => onChange({ ...value, atOnce: Number(atOnce) })} options={countOptions(value.atOnce)} value={value.atOnce} />
      {times(value.times, (rows) => onChange({ ...value, times: rows }))}
    </>;
    case "reservations": return <>
      {items(value.items, (rows) => onChange({ ...value, items: rows }))}
      <Switch checked={value.chooseItem === true} disabled={disabled} label="Visitors choose the item" onChange={(on) => {
        const next = { ...value };
        if (on) next.chooseItem = true;
        else delete next.chooseItem;
        onChange(next);
      }} />
      <Choice
        disabled={disabled}
        label="Booking length"
        onChange={(next) => onChange({ ...value, length: Number(next), maxLength: Math.max(Number(next), value.maxLength) })}
        options={lengthOptions(value.length)}
        value={value.length}
      />
      <Choice disabled={disabled} label="Maximum booking length" onChange={(next) => onChange({ ...value, maxLength: Number(next) })} options={lengthOptions(value.maxLength, value.length)} value={value.maxLength} />
      {times(value.times, (rows) => onChange({ ...value, times: rows }))}
    </>;
    case "sessions": return (
      <Table<Session>
        add="Add time"
        columns={sessionColumns}
        disabled={disabled}
        error={wrong("times")}
        label="Times"
        make={newSession}
        max={bookingLimits.times}
        name={daysText}
        onChange={(rows) => onChange({ ...value, times: rows })}
        row={(session, change, name) => <>
          <TimeCells disabled={disabled} name={name} onChange={(time) => change({ ...time, slots: session.slots })} today={today} value={session} />
          <CountCell disabled={disabled} invalid={wrong("times") && !(session.slots >= 1) ? "Enter how many." : undefined} label={`Slots, ${name}`} onChange={(slots) => change({ ...session, slots })} value={session.slots} />
        </>}
        rows={value.times}
      />
    );
    case "multi-day": {
      const { closed, closes, items: rows, minimum, opens, type } = value;
      const common = { type, items: rows, minimum, closed, closes, opens };
      return <>
        {items(rows, (next) => onChange({ ...value, items: next }))}
        <Switch
          checked={value.times !== undefined}
          disabled={disabled}
          label="Visitors choose the times"
          onChange={(on) => onChange(on ? { ...common, times: [newTime([])] } : { ...common, start: "14:00", end: "10:00" })}
        />
        {value.times ? <>
          {times(value.times, (next) => onChange({ ...value, times: next }))}
          <Choice
            disabled={disabled}
            label="Break after"
            onChange={(length) => onChange({ ...common, times: value.times, ...(Number(length) ? { break: Number(length) } : {}) })}
            options={breakOptions(value.break)}
            value={value.break ?? 0}
          />
        </> : <>
          <Choice disabled={disabled} label="Start time" onChange={(start) => onChange({ ...value, start })} options={clockOptions(value.start)} value={value.start} />
          <Choice disabled={disabled} label="End time" onChange={(end) => onChange({ ...value, end })} options={clockOptions(value.end)} value={value.end} />
        </>}
        <Choice disabled={disabled} label="Minimum length" onChange={(next) => onChange({ ...value, minimum: Number(next) })} options={minimumOptions(minimum, value.times ? "day" : "night")} value={minimum} />
      </>;
    }
  }
}

const serviceColumns: ListColumn[] = [{ key: "label", label: "Service", width: "fill" }, { key: "length", label: "Length", width: "fit" }, { key: "break", label: "Break after", width: "fit" }];
const itemColumns: ListColumn[] = [{ key: "label", label: "Item", width: "fill" }, { key: "quantity", label: "How many", width: "fit" }, { key: "people", label: "People", width: "fit" }];
const timeColumns: ListColumn[] = [{ key: "days", label: "Day", width: "fill" }, { key: "from", label: "From", width: "fit" }, { key: "to", label: "To", width: "fit" }];
const sessionColumns: ListColumn[] = [...timeColumns, { key: "slots", label: "Slots", width: "fit" }];
const closedColumns: ListColumn[] = [{ key: "date", label: "Date", width: "fill" }, { key: "closed", label: "Closed", width: "fit" }];

type RowsProps<Row> = { disabled: boolean; error?: string; onChange: (rows: Row[]) => void; rows: Row[] };

function Times({ today, ...props }: RowsProps<OpenTime> & { today: string }) {
  return (
    <Table<OpenTime>
      {...props}
      add="Add time"
      columns={timeColumns}
      label="Times"
      make={newTime}
      max={bookingLimits.times}
      name={daysText}
      row={(time, change, name) => <TimeCells disabled={props.disabled} name={name} onChange={change} today={today} value={time} />}
    />
  );
}

function Items({ disabled, error, ...props }: RowsProps<BookingItem>) {
  return (
    <Table<BookingItem>
      {...props}
      add="Add item"
      columns={itemColumns}
      disabled={disabled}
      error={error}
      label="Items"
      make={newItem}
      max={bookingLimits.items}
      name={({ label }) => label}
      row={(item, change, name) => {
        const problem = error ? itemProblem(item) : undefined;
        return <>
          <TextCell disabled={disabled} invalid={problem === "label" ? "Enter a name." : undefined} label={`Item, ${name}`} onChange={(label) => change({ ...item, label })} placeholder="Name" value={item.label} />
          <CountCell disabled={disabled} invalid={problem === "quantity" ? "Enter how many." : undefined} label={`How many, ${name}`} onChange={(quantity) => change({ ...item, quantity })} value={item.quantity} />
          <PeopleCell
            disabled={disabled}
            invalid={problem === "people" ? "Check the smallest and largest group." : undefined}
            label={`People, ${name}`}
            onChange={(people) => change({ id: item.id, label: item.label, quantity: item.quantity, ...(people ? { people } : {}) })}
            value={item.people}
          />
        </>;
      }}
    />
  );
}

function TimeCells({ disabled, name, onChange, today, value }: { disabled: boolean; name: string; onChange: (time: OpenTime) => void; today: string; value: OpenTime }) {
  const { from, id, to } = value;
  return <>
    <DaysCell disabled={disabled} label={`Day, ${name}`} onChange={(days) => onChange({ id, from, to, ...days })} today={today} value={value} />
    <SelectCell disabled={disabled} label={`From, ${name}`} onChange={(next) => onChange({ ...time(value), from: next })} options={clockOptions(from)} value={from} />
    <SelectCell disabled={disabled} label={`To, ${name}`} onChange={(next) => onChange({ ...time(value), to: next })} options={clockOptions(to, from)} value={to} />
  </>;
}
const time = ({ date, days, from, id, to }: OpenTime): OpenTime => ({ id, days, ...(date ? { date } : {}), from, to });

type TableProps<Row> = RowsProps<Row> & {
  add: string;
  columns: ListColumn[];
  label: string;
  make: (rows: Row[]) => Row;
  max: number;
  /** What a row is called, for its controls. */
  name: (row: Row) => string;
  row: (row: Row, change: (row: Row) => void, name: string) => ReactNode;
};

/** Rows of settings, as the CMS shows a list. */
function Table<Row extends object>({ add, columns, disabled, error, label, make, max, name, onChange, row, rows }: TableProps<Row>) {
  const naming = (index: number) => (rows[index] && name(rows[index])) || `row ${index + 1}`;
  const sortable = useSortable({
    items: rows, disabled: disabled || rows.length < 2, rowLabel: naming,
    onMove: (from, to) => onChange(moveValue(rows, from, to))
  });
  return (
    <div aria-label={label} className="mb-4" role="group">
      <p aria-hidden="true" className="m-0 mb-1 text-ui font-medium text-cms-muted">{label}</p>
      <ListField
        actions
        columns={columns}
        footer={<ListFieldFooter addDisabled={disabled || rows.length >= max} addLabel={add} count={rows.length} onAdd={() => onChange([...rows, make(rows)])} />}
        label={label}
        rowsRef={sortable.rootRef}
      >
        {rows.map((entry, index) => (
          <ListFieldRow
            dragging={sortable.drag?.from === index}
            dropTarget={sortable.drag && sortable.drag.from !== index && sortable.drag.to === index ? sortable.drag.from < index ? "after" : "before" : undefined}
            handleProps={sortable.handleProps(index)}
            key={"id" in entry ? String(entry.id) : index}
            onRemove={() => onChange(rows.filter((_, other) => other !== index))}
            removeDisabled={disabled}
            removeLabel={`Remove ${naming(index)}`}
          >
            {row(entry, (next) => onChange(rows.map((other, at) => at === index ? next : other)), naming(index))}
          </ListFieldRow>
        ))}
        {rows.length ? null : <ListFieldEmpty />}
      </ListField>
      <span aria-live="polite" className="sr-only">{sortable.announcement}</span>
      {error ? <p className="m-0 mt-1 text-ui text-cms-danger" data-field-error="" role="alert">{error}</p> : null}
    </div>
  );
}

function Choice({ disabled, label, onChange, options, value }: { disabled: boolean; label: string; onChange: (value: string) => void; options: SelectOption[]; value: number | string }) {
  return <FormField label={label}><Select compactPopup disabled={disabled} onValueChange={onChange} options={options} size="sm" value={String(value)} /></FormField>;
}

function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (checked: boolean) => void }) {
  return <FormField inline label={<span className="text-cms-text">{label}</span>}><Toggle checked={checked} disabled={disabled} onChange={onChange} /></FormField>;
}
