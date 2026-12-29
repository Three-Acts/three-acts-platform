import { useMemo } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { controlFrameClass, focusRing, inputVariants, popupClass } from "./styles";

type MultiPickerProps = {
  disabled?: boolean;
  /** What an option is, such as "workspace" and "workspaces". */
  noun: { one: string; many: string };
  onChange: (values: string[]) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string[];
};

/**
 * Several choices as chips in one field: type to find one, Enter or a click
 * adds it, Backspace or a chip's × removes it. Its label comes from the
 * surrounding `FormField`.
 */
export function MultiPicker({ disabled, noun, onChange, options, value }: MultiPickerProps) {
  const names = useMemo(() => new Map(options.map((option) => [option.value, option.label])), [options]);
  const keys = useMemo(() => options.map((option) => option.value), [options]);
  const nameOf = (key: string) => names.get(key) ?? key;

  return (
    // The first match is highlighted as you type, so Enter adds it.
    <Combobox.Root
      autoHighlight
      disabled={disabled}
      items={keys}
      itemToStringLabel={nameOf}
      multiple
      // Escape closes the list. With the list closed it would clear every choice; it belongs to the dialog around it instead.
      onValueChange={(next, details) => { if (details.reason === "escape-key") details.allowPropagation(); else onChange(next); }}
      value={value}
    >
      <Combobox.InputGroup
        className={cn(
          inputVariants(),
          controlFrameClass,
          "flex h-auto min-h-8 cursor-text flex-wrap items-center gap-1 px-0.75 py-0.5",
          "has-[input:focus-visible]:border-cms-accent has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-offset-0",
          disabled && "cursor-not-allowed opacity-50"
        )}
      >
        <Combobox.Chips aria-label={value.length ? `Chosen ${noun.many}` : undefined} className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {value.map((key) => (
            <Combobox.Chip
              aria-description="Press Backspace or Delete to remove"
              className="inline-flex h-5 max-w-full items-center gap-0.5 rounded-cms-sm border border-cms-line-strong bg-cms-raised pl-2 text-ui text-cms-text outline-none focus-within:border-cms-accent"
              key={key}
            >
              <span className="truncate">{nameOf(key)}</span>
              <Combobox.ChipRemove
                aria-label={`Remove ${nameOf(key)}`}
                className={cn("grid size-5 shrink-0 place-items-center rounded-cms-sm text-cms-muted transition-colors hover:bg-cms-action-hover hover:text-cms-text", focusRing)}
              >
                <XIcon aria-hidden="true" size={11} />
              </Combobox.ChipRemove>
            </Combobox.Chip>
          ))}
          <Combobox.Input
            // Enter picks an option here; it never sends the surrounding form.
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className="h-6 min-w-24 flex-1 border-0 bg-transparent px-1 text-field text-cms-text outline-none placeholder:text-cms-subtle"
            placeholder={`${value.length ? "Add" : "Find"} a ${noun.one}`}
          />
        </Combobox.Chips>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner className="z-60 outline-none" sideOffset={4}>
          <Combobox.Popup className={cn(popupClass, "max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto p-1 text-ui")}>
            <Combobox.Empty className="px-2 py-1.5 text-cms-subtle empty:hidden">No {noun.one} by that name.</Combobox.Empty>
            <Combobox.List>
              {(key: string) => (
                <Combobox.Item
                  className="flex cursor-default items-center gap-2 rounded-cms-sm px-2 py-1.5 text-cms-text outline-none data-highlighted:bg-cms-raised"
                  key={key}
                  value={key}
                >
                  <span className="min-w-0 flex-1 truncate">{nameOf(key)}</span>
                  <Combobox.ItemIndicator className="text-cms-accent">
                    <CheckIcon aria-hidden="true" size={13} />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
