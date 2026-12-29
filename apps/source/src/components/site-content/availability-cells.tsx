import type { ReactNode } from "react";
import { Field } from "@base-ui/react/field";
import { Popover } from "@base-ui/react/popover";
import { CaretDownIcon } from "@phosphor-icons/react";
import { localDate, type BookingItem, type ClosedDate, type OpenTime } from "@three-acts/sdk/forms";
import { clockOptions, closedText, dayOptions, daysText, peopleRange } from "../../lib/availability";
import { cn } from "../../lib/class-names";
import { Checkbox, FormField, ListFieldCell, PopoverPopup, SegmentedControl, SegmentedControlText, Select, type SelectOption } from "../atoms";
import { NumberInput, Toggle } from "../atoms/editor";
import { DatePicker } from "../atoms/date-picker";
import { listCellButtonClass, listCellInputClass } from "../atoms/styles";
import { useNumberText } from "../atoms/use-number-text";

type CellProps<T> = {
  disabled?: boolean;
  invalid?: string;
  /** Names the control: "Length, Cut". */
  label: string;
  onChange: (value: T) => void;
  value: T;
};

/** A cell is a field of its own, so a control in it doesn't take the table's label. */
function CellField({ children, invalid }: { children: ReactNode; invalid?: string }) {
  return <Field.Root className="contents" invalid={Boolean(invalid)}>{children}</Field.Root>;
}

export function TextCell({ disabled, invalid, label, onChange, placeholder, value }: CellProps<string> & { placeholder?: string }) {
  return (
    <ListFieldCell editable flush invalid={invalid}>
      <input aria-invalid={invalid ? true : undefined} aria-label={label} className={listCellInputClass} disabled={disabled} maxLength={80} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} size={1} value={value} />
    </ListFieldCell>
  );
}

export function CountCell({ disabled, invalid, label, onChange, value }: CellProps<number>) {
  // Text that isn't a number stays as typed until it's put right, and the form can't be saved with it.
  const text = useNumberText(value, (next) => onChange((next ?? "") as number));
  return (
    <ListFieldCell className="min-w-20" editable flush invalid={invalid}>
      <input aria-invalid={invalid ? true : undefined} aria-label={label} className={cn(listCellInputClass, "tabular-nums")} disabled={disabled} size={1} {...text} />
    </ListFieldCell>
  );
}

export function SelectCell({ disabled, label, onChange, options, value }: CellProps<string> & { options: SelectOption[] }) {
  return (
    <ListFieldCell className="min-w-26" editable flush>
      <CellField><Select ariaLabel={label} bare className="h-full px-2" compactPopup disabled={disabled} onValueChange={onChange} options={options} value={value} /></CellField>
    </ListFieldCell>
  );
}

/** A cell that opens what it takes to change its value. */
function PopoverCell({ children, className, disabled, invalid, label, text }: { children: ReactNode; className?: string; disabled?: boolean; invalid?: string; label: string; text: string }) {
  return (
    <ListFieldCell className={className} flush invalid={invalid}>
      <Popover.Root>
        <Popover.Trigger aria-invalid={invalid ? true : undefined} className={listCellButtonClass} disabled={disabled}>
          <span className="sr-only">{label}: </span>
          <span className="min-w-0 flex-1 truncate">{text}</span>
          <CaretDownIcon aria-hidden="true" className="shrink-0 text-cms-muted" size={13} />
        </Popover.Trigger>
        <PopoverPopup align="start" aria-label={label} className="w-72">
          <CellField><div className="p-3">{children}</div></CellField>
        </PopoverPopup>
      </Popover.Root>
    </ListFieldCell>
  );
}

/** Some days of every week, or one date. */
export function DaysCell({ disabled, label, onChange, today, value }: CellProps<Pick<OpenTime, "date" | "days">> & { today: string }) {
  const { date, days } = value;
  const toggle = (day: number, on: boolean) => {
    const next = on ? [...days, day].sort((left, right) => left - right) : days.filter((other) => other !== day);
    // A time without a day never comes, so the last one stays.
    if (next.length) onChange({ days: next });
  };
  return (
    <PopoverCell disabled={disabled} label={label} text={daysText(value)}>
      <div className="mb-3 flex">
        <SegmentedControl<"weekly" | "once"> aria-label="Repeats" onValueChange={(next) => onChange(next === "once" ? { days: [], date: date ?? today } : { days: days.length ? days : [1] })} value={date ? "once" : "weekly"}>
          <SegmentedControlText value="weekly">Every week</SegmentedControlText>
          <SegmentedControlText value="once">One date</SegmentedControlText>
        </SegmentedControl>
      </div>
      {date ? (
        <DatePicker aria-label="Date" endDate="none" min={today < date ? today : date} onChange={(next) => { if (next) onChange({ days: [], date: localDate(next.from) }); }} time="none" value={{ from: date }} />
      ) : (
        <div aria-label="Days" className="grid" role="group">
          {dayOptions.map(({ label: name, value: day }) => (
            <label className="flex h-7 items-center gap-2 text-ui text-cms-text" key={day}>
              <Checkbox ariaLabel={name} checked={days.includes(day)} onChange={(on) => toggle(day, on)} />
              {name}
            </label>
          ))}
        </div>
      )}
    </PopoverCell>
  );
}

/** How many people an item is for. */
export function PeopleCell({ disabled, invalid, label, onChange, value }: CellProps<BookingItem["people"]>) {
  const change = (part: Partial<NonNullable<BookingItem["people"]>>) => onChange({ min: 1, max: 1, ...value, ...part });
  return (
    <PopoverCell className="min-w-26" disabled={disabled} invalid={invalid} label={label} text={peopleRange(value)}>
      <FormField inline label={<span className="text-cms-text">Set how many people</span>}>
        <Toggle checked={value !== undefined} onChange={(on) => onChange(on ? { min: 1, max: 2 } : undefined)} />
      </FormField>
      {value ? (
        <div className="grid grid-cols-2 gap-2">
          <FormField className="mb-0" label="From"><NumberInput onValueChange={(min) => change({ min: (min ?? "") as number })} value={value.min} /></FormField>
          <FormField className="mb-0" error={value.max < value.min ? "Can’t be fewer." : undefined} label="To"><NumberInput onValueChange={(max) => change({ max: (max ?? "") as number })} value={value.max} /></FormField>
        </div>
      ) : null}
    </PopoverCell>
  );
}

/** A date nobody can book, in place in the table. */
export function DateCell({ disabled, label, onChange, today, value }: CellProps<string> & { today: string }) {
  return (
    <ListFieldCell editable flush>
      <CellField>
        <DatePicker
          aria-label={label}
          className="h-full w-full rounded-cms border-0 bg-transparent px-2 shadow-none"
          disabled={disabled}
          endDate="none"
          min={today < value ? today : value}
          onChange={(next) => { if (next) onChange(localDate(next.from)); }}
          time="none"
          value={{ from: value }}
        />
      </CellField>
    </ListFieldCell>
  );
}

/** All of a date, or part of it. */
export function ClosedCell({ disabled, label, onChange, value }: CellProps<ClosedDate>) {
  const { date, from, to } = value;
  return (
    <PopoverCell className="min-w-40" disabled={disabled} label={label} text={closedText(value)}>
      <FormField inline label={<span className="text-cms-text">All day</span>}>
        <Toggle checked={!from} onChange={(on) => onChange(on ? { date } : { date, from: "12:00", to: "17:00" })} />
      </FormField>
      {from && to ? (
        <div className="grid grid-cols-2 gap-2">
          <FormField className="mb-0" label="From"><Select compactPopup onValueChange={(next) => onChange({ date, from: next, to: next < to ? to : lastQuarter(next) })} options={clockOptions(from).filter((option) => option.value < "23:45")} size="sm" value={from} /></FormField>
          <FormField className="mb-0" label="To"><Select compactPopup onValueChange={(next) => onChange({ date, from, to: next })} options={clockOptions(to, from).filter((option) => option.value > from)} size="sm" value={to} /></FormField>
        </div>
      ) : null}
    </PopoverCell>
  );
}

/** An hour later, within the same day. */
function lastQuarter(from: string): string {
  const hour = Number(from.slice(0, 2)) + 1;
  return hour > 23 ? "23:45" : `${String(hour).padStart(2, "0")}${from.slice(2)}`;
}
