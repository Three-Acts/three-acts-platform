import { cn } from "../../lib/class-names";
import { fillText, type Fill } from "../../lib/bookings";

const LENGTH = 2 * Math.PI * 6;

/** How full a session is. The words beside it say the same, so it's hidden from screen readers. */
export function CapacityRing({ className, fill: { slots, taken } }: { className?: string; fill: Fill }) {
  const part = slots ? Math.min(1, taken / slots) : 1;
  return (
    <svg aria-hidden="true" className={cn("size-4 shrink-0 -rotate-90 fill-none stroke-[2.5]", className)} viewBox="0 0 16 16">
      <circle className="stroke-cms-track" cx="8" cy="8" r="6" />
      <circle className="stroke-cms-accent" cx="8" cy="8" r="6" strokeDasharray={`${LENGTH * part} ${LENGTH}`} />
    </svg>
  );
}

/** "9 of 12" with its ring. In a narrow list only the ring shows. */
export function CapacityText({ compact, fill }: { compact?: boolean; fill: Fill }) {
  return (
    <span className="flex shrink-0 items-center gap-3 font-normal tabular-nums text-cms-muted" title={compact ? fillText(fill) : undefined}>
      <span className={compact ? "sr-only" : undefined}>{fillText(fill)}</span>
      <CapacityRing fill={fill} />
    </span>
  );
}
