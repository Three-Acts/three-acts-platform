import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import type { Change } from "./report-values";

const ICONS = { up: ArrowUpIcon, down: ArrowDownIcon, same: MinusIcon };
const COLOURS = { up: "text-cms-success", down: "text-cms-danger", same: "text-cms-subtle" };
const SHADED = { up: "text-cms-success-light", down: "text-cms-danger-light", same: "text-cms-text" };

/** Which way a number moved since the period before, with the words for a screen reader. */
export function ChangeArrow({ change, shaded, was }: { change: Change; /** On a cell filled with the accent. */ shaded?: boolean; was: string }) {
  const Arrow = ICONS[change.direction];
  return (
    <span className={cn("inline-flex shrink-0", (shaded ? SHADED : COLOURS)[change.direction])}>
      <Arrow aria-hidden="true" size={12} />
      <span className="sr-only">{change.direction === "same" ? "No change" : `${change.direction === "up" ? "Up" : "Down"} ${change.text}`} from {was}, </span>
    </span>
  );
}
