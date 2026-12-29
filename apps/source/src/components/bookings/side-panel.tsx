import type { ReactNode } from "react";
import { CaretLeftIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { Bar, BareIconButton, ScrollArea, Tooltip } from "../atoms";

type SidePanelProps = {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Goes back to what was open before this. */
  onBack?: () => void;
  backLabel?: string;
  onClose: () => void;
};

/** What's open in the calendar, beside it. Its header lines up with the row of days. */
export function SidePanel({ backLabel = "Back", children, footer, onBack, onClose, title }: SidePanelProps) {
  return (
    <aside
      aria-label={title}
      className="flex min-h-0 w-side-panel shrink-0 flex-col border-l border-cms-line-strong bg-cms-surface"
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) onClose(); }}
    >
      <Bar
        end={<Tooltip content="Close"><BareIconButton aria-label="Close" onClick={onClose}><XIcon aria-hidden="true" size={14} /></BareIconButton></Tooltip>}
        render={<header />}
        size="sm"
        start={<>
          {onBack ? <Tooltip content={backLabel}><BareIconButton aria-label={backLabel} onClick={onBack}><CaretLeftIcon aria-hidden="true" size={14} /></BareIconButton></Tooltip> : null}
          <h2 className="m-0 min-w-0 truncate text-ui font-semibold tabular-nums text-cms-text outline-none" data-panel-heading="" tabIndex={-1}>{title}</h2>
        </>}
      />
      <ScrollArea className="min-h-0 flex-1">{children}</ScrollArea>
      {footer ? <Bar className="gap-1.5 pl-2" edge="top" render={<footer />}>{footer}</Bar> : null}
    </aside>
  );
}

/** One fact with its icon: side by side in a pane, one above the other in a side panel. */
export function DetailLine({ children, icon, label, stacked }: { children: ReactNode; icon: ReactNode; label: ReactNode; stacked?: boolean }) {
  return (
    <div className={cn("py-3 text-ui", stacked ? "grid gap-1.5" : "flex items-start gap-1.5")}>
      <dt className={cn("flex items-center gap-2 text-cms-muted", !stacked && "w-40 shrink-0")}>
        <span aria-hidden="true" className="flex shrink-0">{icon}</span>
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </dt>
      <dd className="m-0 min-w-0 max-w-115 whitespace-pre-wrap wrap-anywhere text-cms-text">{children}</dd>
    </div>
  );
}
