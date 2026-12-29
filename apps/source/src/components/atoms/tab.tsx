import type { ComponentPropsWithRef } from "react";
import { cn } from "../../lib/class-names";
import { focusRing, forcedCurrentClass } from "./styles";

/** Navigation link in the dashboard top bar. Location is carried by fill and weight, as in `NavItem`. */
export function Tab({ active = false, className, ...props }: ComponentPropsWithRef<"a"> & { active?: boolean }) {
  return (
    <a
      aria-current={active ? "page" : undefined}
      {...props}
      className={cn(
        "flex h-7 items-center rounded-cms px-2 text-ui transition-colors",
        active ? cn("bg-cms-raised font-medium text-cms-text", forcedCurrentClass) : "text-cms-muted hover:bg-cms-surface hover:text-cms-text",
        focusRing,
        className
      )}
    />
  );
}
