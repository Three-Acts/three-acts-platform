import { Tooltip } from "@base-ui/react/tooltip";
import { periodBefore } from "@three-acts/sdk/analytics";
import type { Days } from "../../cms/analytics";
import { cn } from "../../lib/class-names";
import { popupClass } from "../atoms";
import { ChangeArrow } from "./change-arrow";
import { shortDates } from "./period";
import { changeSince, difference, formatNumber } from "./report-values";
import type { Shown } from "./use-change-card";

/** The change since the period before, and both values. */
export function ChangeCard({ anchor, before, column: { format }, days, now, on = [days, periodBefore(days)] }: Shown & { days: Days }) {
  const change = changeSince(now, before, format);
  if (!change) return null;
  return (
    <Tooltip.Root open>
      <Tooltip.Portal>
        <Tooltip.Positioner align="end" anchor={anchor} className="pointer-events-none z-70" side="top" sideOffset={8}>
          <Tooltip.Popup className={cn(popupClass, "grid w-46 gap-1 rounded-cms px-2.5 py-2 text-ui tabular-nums text-cms-muted")}>
            <span className="flex items-center justify-between gap-3">
              {change.direction === "same" ? "No change" : (
                <span className={cn("flex items-center gap-1", change.direction === "up" ? "text-cms-success" : "text-cms-danger")}>
                  <ChangeArrow change={change} was={formatNumber(before, format)} /><span aria-hidden="true">{change.text}</span>
                </span>
              )}
              {difference(now, before, format)}
            </span>
            {[{ period: on[0], value: now, latest: true }, { period: on[1], value: before, latest: false }].map(({ latest, period, value }) => (
              <span className="flex justify-between gap-3" key={period.from}>
                <span className="truncate">{shortDates(period)}</span>
                <span className={cn(latest && "text-cms-text")}>{formatNumber(value, format)}</span>
              </span>
            ))}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
