import type { ReactNode } from "react";
import { cn } from "../../lib/class-names";
import { focusRing, forcedCurrentClass } from "./styles";

type NavItemProps = {
  active?: boolean;
  children: ReactNode;
  /** A tabular count after the label, e.g. records in a collection. */
  count?: number;
  onSelect: () => void;
  /** More about the row for a screen reader, such as how to open its menu. */
  description?: string;
  /** For a row with rows under it: whether they show. */
  expanded?: boolean;
  /** A short note after the label, e.g. that something needs attention. */
  status?: ReactNode;
};

/**
 * One row of a side navigation (Figma NavItem): the collections sidebar, settings
 * sections, pages, asset kinds. The accent is reserved for actions, so location
 * is carried by fill and weight.
 */
export function NavItem({ active = false, children, count, description, expanded, onSelect, status }: NavItemProps) {
  return (
    <button
      aria-current={active ? "page" : undefined}
      aria-description={description}
      aria-expanded={expanded}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-cms px-2 text-left text-ui transition-colors",
        active ? cn("bg-cms-raised font-medium text-cms-text", forcedCurrentClass) : "text-cms-muted hover:bg-cms-surface hover:text-cms-text",
        focusRing
      )}
      onClick={onSelect}
      type="button"
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {status ? <span className="flex shrink-0 items-center">{status}</span> : null}
      {count === undefined ? null : <span className={cn("shrink-0 tabular-nums text-cms-subtle", active && "forced-colors:text-[HighlightText]")}>{count}</span>}
    </button>
  );
}
