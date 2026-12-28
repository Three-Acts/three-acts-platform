import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { CalendarBlankIcon, CaretUpDownIcon, CheckIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { Button, FormField, Input, insetFocusRing, menuItemClass, PopoverPopup } from "../atoms";
import { localDay, periodLabel, periodProblem, presetPeriod, PRESETS, shortDates, type Period } from "./period";

export function PeriodPicker({ onChange, period }: { onChange: (period: Period) => void; period: Period }) {
  const [open, setOpen] = useState(false);
  const choose = (next: Period) => { onChange(next); setOpen(false); };
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Popover.Trigger aria-label={`Period: ${periodLabel(period)}`} render={<Button />}>
        <CalendarBlankIcon aria-hidden="true" className="text-cms-muted" size={13} />
        {periodLabel(period)}
        <CaretUpDownIcon aria-hidden="true" className="text-cms-subtle" size={13} />
      </Popover.Trigger>
      <PopoverPopup className="w-72">
        <Popover.Title className="sr-only">Period</Popover.Title>
        <div className="p-1">
          {PRESETS.map(({ id, label }) => {
            const preset = presetPeriod(id);
            return (
              <button aria-pressed={period.id === id} className={cn(menuItemClass, insetFocusRing, "w-full text-left hover:bg-cms-raised")} key={id} onClick={() => choose(preset)} type="button">
                <span className="flex-1">{label}</span>
                {period.id === id ? <CheckIcon aria-hidden="true" className="text-cms-accent" size={13} /> : <span className="text-cms-subtle">{id === "today" ? null : shortDates(preset)}</span>}
              </button>
            );
          })}
        </div>
        <CustomPeriod key={`${period.from}${period.to}`} onApply={choose} period={period} />
      </PopoverPopup>
    </Popover.Root>
  );
}

function CustomPeriod({ onApply, period }: { onApply: (period: Period) => void; period: Period }) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [problem, setProblem] = useState<string>();
  const field = (label: string, value: string, set: (value: string) => void) => (
    <FormField className="mb-0" label={label}>
      <Input max={localDay()} onValueChange={(next) => { set(next); setProblem(undefined); }} type="date" value={value} />
    </FormField>
  );
  return (
    <form
      aria-label="Your own dates"
      className="grid grid-cols-2 gap-2 border-t border-cms-line p-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const found = periodProblem({ from, to });
        if (found) setProblem(found);
        else onApply({ id: "custom", from, to });
      }}
    >
      {field("From", from, setFrom)}
      {field("To", to, setTo)}
      {problem ? <p className="col-span-2 m-0 text-cms-danger" role="alert">{problem}</p> : null}
      <Button className="col-span-2" type="submit">Use these dates</Button>
    </form>
  );
}
