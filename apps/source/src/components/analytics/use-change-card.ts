import { useRef, useState, type PointerEvent } from "react";
import type { ReportColumn } from "@three-acts/sdk/analytics";
import type { Days } from "../../cms/analytics";

type Moved = { column: ReportColumn; now: number; before: number; /** Only where a row is one day, not the whole period. */ on?: [now: Days, before: Days] };
export type Shown = Moved & { anchor: Element };

/**
 * The exact change, over the number someone points at. One card serves the
 * whole table, because a report can hold hundreds of numbers.
 */
export function useChangeCard() {
  const [shown, setShown] = useState<Shown>();
  const numbers = useRef(new WeakMap<Element, Moved>());
  const show = ({ target }: PointerEvent) => {
    const anchor = (target as Element).closest("[data-change]");
    const found = anchor && numbers.current.get(anchor);
    setShown((current) => !found ? undefined : current?.anchor === anchor ? current : { anchor, ...found });
  };
  const remember = (number: Moved) => (node: Element | null) => { if (node) numbers.current.set(node, number); };
  const hide = () => setShown(undefined);
  return { shown, listeners: { onPointerOver: show, onPointerLeave: hide }, remember, hide };
}
