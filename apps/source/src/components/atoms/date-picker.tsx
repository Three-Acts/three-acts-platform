import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Field } from "@base-ui/react/field";
import { Popover } from "@base-ui/react/popover";
import { CalendarBlankIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { dayOf, outsideLimits, showDate, timeOf, withTime } from "../../lib/calendar";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { InputFrame } from "./input";
import { PopoverFooter, PopoverPopup } from "./popover";
import { focusRing, forcedCurrentClass, frameInputClass, inputVariants } from "./styles";
import { Toggle } from "./toggle";
import { useDateDraft, type DateDraft, type DateDraftOptions, type DatePart, type DateValue } from "./use-date-draft";

const HOURS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, step) => String(step * 5).padStart(2, "0"));

/** One scrolling column of the time: the arrow keys choose, as in a list. */
function TimeColumn({ label, off, onPick, options, value }: { label: string; off: (option: string) => boolean; onPick: (option: string) => void; options: string[]; value: string }) {
  const column = useRef<HTMLDivElement>(null);
  const chosen = options.includes(value);
  useEffect(() => {
    const box = column.current;
    const option = box?.querySelector<HTMLElement>("[aria-selected=true]");
    // Only the column scrolls, never the page, and only when the choice is out of sight.
    if (box && option && (option.offsetTop < box.scrollTop || option.offsetTop + option.offsetHeight > box.scrollTop + box.clientHeight)) {
      box.scrollTop = option.offsetTop - 2 * (option.offsetHeight + 2);
    }
  }, [value]);

  function move(event: KeyboardEvent, index: number) {
    const allowed = options.filter((option) => !off(option));
    const at = allowed.indexOf(options[index]);
    const next = { ArrowUp: allowed[at - 1], ArrowDown: allowed[at + 1], Home: allowed[0], End: allowed.at(-1) }[event.key];
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) event.preventDefault();
    if (!next) return;
    onPick(next);
    column.current?.querySelector<HTMLElement>(`[data-option="${next}"]`)?.focus();
  }

  const tabStop = chosen && !off(value) ? value : options.find((option) => !off(option));
  return (
    <div aria-label={label} className="relative flex min-w-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain [scrollbar-width:none]" ref={column} role="listbox">
      {options.map((option, index) => (
        <button
          aria-selected={option === value}
          className={cn(
            "h-control-sm shrink-0 rounded-cms text-ui tabular-nums transition-colors -outline-offset-2! disabled:cursor-not-allowed disabled:text-cms-subtle disabled:opacity-50",
            focusRing,
            option === value ? cn("bg-cms-accent font-medium text-cms-accent-ink focus-visible:outline-cms-accent-ink", forcedCurrentClass) : "text-cms-text enabled:hover:bg-cms-raised"
          )}
          data-option={option}
          disabled={off(option)}
          key={option}
          onClick={() => onPick(option)}
          onKeyDown={(event) => move(event, index)}
          role="option"
          tabIndex={option === tabStop ? 0 : -1}
          type="button"
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function TimeColumns({ draft }: { draft: DateDraft }) {
  const at = draft.value[draft.active] ?? draft.value.from;
  const day = dayOf(at);
  const [hour, minute] = timeOf(at).split(":");
  const off = (clock: string) => outsideLimits(withTime(day, clock), draft.min, draft.max);
  return (
    <div aria-label="Time" className="flex w-21 flex-col gap-1 border-l border-cms-line pl-3 box-content" role="group">
      <div className="flex h-control-sm shrink-0 items-center justify-center text-ui font-medium tabular-nums">{hour}:{minute}</div>
      {/* Out of the flow, so the calendar beside it sets the height. */}
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 flex gap-1">
          <TimeColumn label="Hour" off={(option) => off(`${option}:59`) === "early" || off(`${option}:00`) === "late"} onPick={(option) => draft.pickTime(`${option}:${minute}`)} options={HOURS} value={hour} />
          <TimeColumn label="Minute" off={(option) => off(`${hour}:${option}`) !== undefined} onPick={(option) => draft.pickTime(`${hour}:${option}`)} options={MINUTES} value={minute} />
        </div>
      </div>
    </div>
  );
}

type DatePickerBodyProps = {
  draft: DateDraft;
  /** Labels over the two fields, for a form that has no other name for them. */
  labels?: [from: ReactNode, to: ReactNode];
  /** Enter in the last field, once what was typed is right. */
  onEnter?: () => void;
};

/**
 * The fields, the calendar and the time, without a popover: for a menu that shows
 * the calendar all the time. Pair it with `useDateDraft`.
 */
export function DatePickerBody({ draft, labels, onEnter }: DatePickerBodyProps) {
  const id = useId();
  const { active, hasEnd, hasTime, problem, typed, value } = draft;
  const parts: DatePart[] = hasEnd ? ["from", "to"] : ["from"];
  const names = { from: hasEnd ? "Start date" : "Date", to: "End date" };

  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex gap-2"
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && Object.keys(typed).length) draft.settle(); }}
      >
        {parts.map((part, index) => (
          <div className="grid min-w-0 flex-1 gap-1" key={part}>
            {labels ? <label className="text-ui font-medium text-cms-muted" htmlFor={`${id}${part}`}>{labels[index]}</label> : null}
            <InputFrame className={cn(hasEnd && active === part && "border-cms-accent")} invalid={problem?.part === part}>
              {/* A plain input: a Base UI one would answer to the form field around the picker. */}
              <input
                aria-describedby={problem?.part === part ? `${id}problem` : undefined}
                aria-invalid={problem?.part === part || undefined}
                aria-label={labels ? undefined : names[part] + (hasTime ? " and time" : "")}
                autoComplete="off"
                className={frameInputClass}
                id={`${id}${part}`}
                onChange={(event) => draft.type(part, event.target.value)}
                onFocus={() => draft.focusPart(part)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") draft.forgetTyped();
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (part === "from" && hasEnd) draft.inputs.current.to?.focus();
                  else if (draft.settle()) onEnter?.();
                }}
                ref={(node) => { draft.inputs.current[part] = node; }}
                // Its own width would stretch the popover past the calendar.
                size={1}
                spellCheck={false}
                type="text"
                value={typed[part] ?? showDate(value[part]!)}
              />
              <CalendarBlankIcon aria-hidden="true" className="shrink-0 text-cms-muted" size={13} />
            </InputFrame>
          </div>
        ))}
      </div>
      <div className="flex gap-3">
        <Calendar
          ending={hasEnd && active === "to"}
          from={dayOf(value.from)}
          max={draft.max}
          min={draft.min}
          month={draft.month}
          onMonthChange={draft.setMonth}
          onPick={draft.pickDay}
          today={draft.today}
          to={value.to && dayOf(value.to)}
        />
        {hasTime ? <TimeColumns draft={draft} /> : null}
      </div>
      {problem ? <p className="m-0 text-ui text-cms-danger" id={`${id}problem`} role="alert">{problem.message}</p> : null}
    </div>
  );
}

/** Its own Base UI field, so the switch doesn't take the name of the one around the picker. */
function ExtraSwitch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <Field.Root className="flex items-center justify-between border-t border-cms-line px-3 py-1.5 text-ui">
      <span aria-hidden="true">{label}</span>
      <Toggle ariaLabel={label} checked={checked} label="" labelFirst onChange={onChange} />
    </Field.Root>
  );
}

type PanelProps = DateDraftOptions & { clearable: boolean; onChange: (value: DateValue | undefined) => void; onClose: () => void };

function DatePickerPanel({ clearable, onClose, ...options }: PanelProps) {
  const draft = useDateDraft(options);
  const { endDate, hasEnd, hasTime, time } = draft;

  function done() {
    if (draft.settle()) onClose();
  }

  return (
    <>
      <div className="p-3"><DatePickerBody draft={draft} onEnter={done} /></div>
      {endDate === "optional" ? <ExtraSwitch checked={hasEnd} label="End date" onChange={draft.toggleEnd} /> : null}
      {time === "optional" ? <ExtraSwitch checked={hasTime} label="Time" onChange={draft.toggleTime} /> : null}
      <PopoverFooter
        end={<>
          {hasEnd ? null : <Button disabled={draft.nowOff} onClick={draft.pickNow} variant="ghost">{hasTime ? "Now" : "Today"}</Button>}
          <Button onClick={done} variant="primary">Done</Button>
        </>}
        start={clearable ? <Button onClick={() => { options.onChange(undefined); onClose(); }} variant="ghost">Clear</Button> : null}
      />
    </>
  );
}

export type DatePickerProps = Omit<DateDraftOptions, "onChange"> & {
  /** Each choice as it is made, or nothing once cleared. */
  onChange: (value: DateValue | undefined) => void;
  /** Offers Clear. Leave it off where a date is required. */
  clearable?: boolean;
  /** Names the picker when no `FormField` label does. */
  "aria-label"?: string;
  autoFocus?: boolean;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  side?: "top" | "right" | "bottom" | "left";
};

/**
 * A date, with an end date, a time or both (Figma DatePicker). Put it in a `FormField`
 * for its label and error, like any other control.
 *
 * `endDate` and `time` are each `none`, `optional` (a switch adds it) or `required`
 * (there from the start, without a switch).
 */
export function DatePicker({ "aria-label": ariaLabel, autoFocus, className, clearable = false, disabled, placeholder = "Choose a date", side = "bottom", value, ...options }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const textId = useId();
  const popup = useRef<HTMLDivElement>(null);
  const text = value ? showDate(value.from) + (value.to === undefined ? "" : ` – ${showDate(value.to)}`) : undefined;

  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Field.Control
        autoFocus={autoFocus}
        className={cn(inputVariants(), "flex h-control-sm cursor-pointer items-center gap-2 text-left aria-expanded:border-cms-accent disabled:cursor-not-allowed", className)}
        disabled={disabled}
        render={({ "aria-labelledby": labelledBy, ref, ...props }) => (
          <Popover.Trigger
            {...(props as object)}
            aria-label={ariaLabel ? `${ariaLabel}: ${text ?? placeholder}` : undefined}
            // The label and the date, as a text field would say them.
            aria-labelledby={!ariaLabel && labelledBy ? `${labelledBy} ${textId}` : undefined}
            ref={ref as React.Ref<HTMLButtonElement>}
          >
            <span className={cn("min-w-0 flex-1 truncate tabular-nums", !text && "text-cms-subtle")} id={textId}>{text ?? placeholder}</span>
            <CalendarBlankIcon aria-hidden="true" className="shrink-0 text-cms-muted" size={13} />
          </Popover.Trigger>
        )}
        value={text ?? ""}
      />
      <PopoverPopup
        align="start"
        className="w-auto"
        collisionPadding={8}
        // On a touch screen the keyboard would cover the calendar.
        initialFocus={(type) => (type === "touch" ? popup.current : popup.current?.querySelector("input"))}
        ref={popup}
        side={side}
      >
        <Popover.Title className="sr-only">{placeholder}</Popover.Title>
        <DatePickerPanel {...options} clearable={clearable} onClose={() => setOpen(false)} value={value} />
      </PopoverPopup>
    </Popover.Root>
  );
}
