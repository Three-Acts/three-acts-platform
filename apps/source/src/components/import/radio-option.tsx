import type { ReactNode } from "react";
import { cn } from "../../lib/class-names";

/** One answer to a question about the file: a native radio, styled as a dot. */
export function RadioOption({ checked, disabled, label, name, onSelect }: { checked: boolean; disabled?: boolean; label: ReactNode; name: string; onSelect: () => void }) {
  return (
    <label className="cursor-default">
      <input checked={checked} className="peer sr-only" disabled={disabled} name={name} onChange={onSelect} type="radio" />
      <span className="flex items-center gap-2 rounded-cms-sm px-1.5 py-1.5 text-cms-text hover:bg-cms-raised peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-solid peer-focus-visible:outline-cms-accent">
        <span aria-hidden="true" className={cn("size-3.5 shrink-0 rounded-full border bg-cms-surface", checked ? "border-4 border-cms-accent" : "border-cms-subtle")} />
        {label}
      </span>
    </label>
  );
}
