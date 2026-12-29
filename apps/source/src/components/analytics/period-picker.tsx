import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { CalendarBlankIcon, CaretUpDownIcon, CheckIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { Button, insetFocusRing, menuItemClass, PopoverPopup } from "../atoms";
import { DatePickerBody } from "../atoms/date-picker";
import { useDateDraft } from "../atoms/use-date-draft";
import { FIRST_DAY, localDay, periodLabel, periodProblem, presetPeriod, PRESETS, shortDates, type Period } from "./period";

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
      <PopoverPopup className="w-auto min-w-72">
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

/** Your own dates, with the calendar always in view (Figma Period menu). */
function CustomPeriod({ onApply, period }: { onApply: (period: Period) => void; period: Period }) {
  const [problem, setProblem] = useState<string>();
  const draft = useDateDraft({ endDate: "required", max: localDay(), min: FIRST_DAY, onChange: () => setProblem(undefined), value: { from: period.from, to: period.to } });

  function apply() {
    const dates = draft.settle();
    if (!dates) return setProblem(undefined);
    const chosen = { from: dates.from, to: dates.to ?? dates.from };
    const found = periodProblem(chosen);
    if (found) setProblem(found);
    else onApply({ id: "custom", ...chosen });
  }

  return (
    <div aria-label="Your own dates" className="grid gap-3 border-t border-cms-line p-3" role="group">
      <DatePickerBody draft={draft} labels={["From", "To"]} onEnter={apply} />
      {problem ? <p className="m-0 text-cms-danger" role="alert">{problem}</p> : null}
      <Button className="w-full" onClick={apply}>Use these dates</Button>
    </div>
  );
}
