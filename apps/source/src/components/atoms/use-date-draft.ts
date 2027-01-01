import { useRef, useState } from "react";
import { clampDate, dayOf, localNow, monthOf, outsideLimits, parseDate, showDate, timeOf, withTime } from "../../lib/calendar";

/**
 * "YYYY-MM-DD", or "YYYY-MM-DDTHH:mm" once it has a time, in the reader's own zone or the one given.
 * Without an end date there is no `to`.
 */
export type DateValue = { from: string; to?: string };
export type DatePart = "from" | "to";
/** `optional` shows a switch. `required` is there from the start, without one. */
export type DateExtra = "none" | "optional" | "required";

export type DateDraftOptions = {
  /** Where to start. Without one it opens on today, which counts only once something is chosen. */
  value?: DateValue;
  /** Every complete choice, as it is made. */
  onChange?: (value: DateValue) => void;
  endDate?: DateExtra;
  time?: DateExtra;
  min?: string;
  max?: string;
  /** Whose clock "now" and today are on. The reader's own without one. */
  timeZone?: string;
};

const same = (one: DateValue, other?: DateValue) => one.from === other?.from && one.to === other?.to;

function startingValue({ endDate, max, min, time, timeZone, value }: DateDraftOptions): DateValue {
  const timed = time === "required" || (time === "optional" && Boolean(value && timeOf(value.from)));
  const fit = (at: string) => (timed ? withTime(dayOf(at), timeOf(at) || timeOf(localNow(true, undefined, timeZone))) : dayOf(at));
  const from = value ? fit(value.from) : clampDate(localNow(timed, undefined, timeZone), min, max);
  const to = endDate === "required" ? value?.to ?? from : endDate === "optional" ? value?.to : undefined;
  return to === undefined ? { from } : { from, to: fit(to) };
}

/** What `DatePickerBody` shows and changes. A form with its own button calls `settle` before using the value. */
export function useDateDraft(options: DateDraftOptions) {
  const { endDate = "none", max, min, onChange, time = "none", timeZone } = options;
  const now = (timed: boolean) => localNow(timed, undefined, timeZone);
  const [value, setValue] = useState(() => startingValue(options));
  const [month, setMonth] = useState(() => monthOf(value.to ?? value.from));
  const [active, setActive] = useState<DatePart>("from");
  const [typed, setTyped] = useState<Partial<Record<DatePart, string>>>({});
  const [problem, setProblem] = useState<{ part: DatePart; message: string }>();
  const inputs = useRef<Partial<Record<DatePart, HTMLInputElement | null>>>({});
  const hasEnd = value.to !== undefined;
  const hasTime = timeOf(value.from) !== "";

  function commit(next: DateValue, show?: string) {
    setValue(next);
    setTyped({});
    setProblem(undefined);
    if (show) setMonth(monthOf(show));
    // Opening on today chooses nothing until it is pressed or accepted.
    if (!same(next, value) || !same(next, options.value)) onChange?.(next);
  }

  /** Takes in what was typed. The value to use, or nothing while a field is wrong. */
  function settle(): DateValue | undefined {
    const next: DateValue = { ...value };
    const wrong = (part: DatePart, message: string) => { setProblem({ part, message }); return undefined; };
    for (const part of ["from", "to"] as const) {
      const text = typed[part];
      if (text === undefined || next[part] === undefined) continue;
      const read = parseDate(text, hasTime ? timeOf(value[part]!) : undefined, now(false));
      if (!read) return wrong(part, `Enter a date like ${showDate(value[part]!)}.`);
      const side = outsideLimits(read, min, max);
      if (side === "early") return wrong(part, `Choose ${showDate(min!)} or later.`);
      if (side === "late") return wrong(part, `Choose ${showDate(max!)} or earlier.`);
      next[part] = read;
    }
    if (next.to !== undefined && next.to < next.from) return wrong("to", "The end can’t be before the start.");
    commit(next, Object.keys(typed).length ? next[active] ?? next.from : undefined);
    return next;
  }

  function pickDay(day: string) {
    const at = (part: DatePart, on = day) => clampDate(withTime(on, timeOf(value[part] ?? value.from)), min, max);
    if (!hasEnd) return commit({ from: at("from") }, day);
    if (active === "from") {
      const from = at("from");
      // A later start takes the end along, which keeps its own time where it can.
      const to = value.to! < from ? at("to") : value.to!;
      commit({ from, to: to < from ? from : to }, day);
      setActive("to");
      return;
    }
    // An end before the start swaps the two, and each keeps its own time.
    const earlier = day < dayOf(value.from);
    const from = earlier ? at("from") : value.from;
    const to = earlier ? at("to", dayOf(value.from)) : at("to");
    commit({ from, to: to < from ? from : to }, day);
    setActive("from");
  }

  function pickTime(clock: string) {
    const part = hasEnd ? active : "from";
    const at = clampDate(withTime(dayOf(value[part]!), clock), min, max);
    const next = { ...value, [part]: at };
    // On one day, the other time gives way rather than leaving the end before the start.
    if (next.to !== undefined && next.to < next.from) next[part === "from" ? "to" : "from"] = at;
    commit(next);
  }

  function toggleEnd(on: boolean) {
    setActive(on ? "to" : "from");
    commit(on ? { from: value.from, to: value.from } : { from: value.from }, value.from);
  }

  function toggleTime(on: boolean) {
    const clock = on ? timeOf(now(true)) : "";
    const at = (one: string) => (on ? clampDate(withTime(dayOf(one), clock), min, max) : dayOf(one));
    commit(value.to === undefined ? { from: at(value.from) } : { from: at(value.from), to: at(value.to) });
  }

  return {
    value, month, active, typed, problem, hasEnd, hasTime, endDate, time, min, max, today: now(false), inputs,
    setMonth, settle, pickDay, pickTime, toggleEnd, toggleTime,
    focusPart: (part: DatePart) => { setActive(part); setMonth(monthOf(value[part] ?? value.from)); },
    type: (part: DatePart, text: string) => { setTyped((now) => ({ ...now, [part]: text })); setProblem(undefined); },
    forgetTyped: () => { setTyped({}); setProblem(undefined); },
    /** Today, or this moment with a time. */
    pickNow: () => commit({ from: now(hasTime) }, now(false)),
    nowOff: outsideLimits(now(hasTime), min, max) !== undefined
  };
}

export type DateDraft = ReturnType<typeof useDateDraft>;
