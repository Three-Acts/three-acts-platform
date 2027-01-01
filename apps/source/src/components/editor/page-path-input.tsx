import { useState, type Ref } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { CaretDownIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { inputVariants, menuItemClass, popupClass } from "../atoms";

type Page = { path: string; title: string };

/** An address: one of these pages by name, or anything typed. Its label comes from the surrounding `FormField`. */
export function PagePathInput({ inputRef, onChange, pages, value }: { inputRef?: Ref<HTMLInputElement>; onChange: (path: string) => void; pages: readonly Page[]; value: string }) {
  const [open, setOpen] = useState(false);
  // Opening the list offers every page. Typing narrows it, until the address is complete.
  const [typing, setTyping] = useState(false);
  const typed = value.trim().toLowerCase();
  // Shown by its name once chosen.
  const page = typing ? undefined : pages.find(({ path }) => path === value.trim());
  const found = !typing ? pages : pages.some(({ path }) => path === typed) ? []
    : pages.filter(({ path, title }) => `${title} ${path}`.toLowerCase().includes(typed));
  return (
    <Autocomplete.Root filter={null} itemToStringValue={({ path }: Page) => path} items={found} onOpenChange={(next) => { setOpen(next); if (!next) setTyping(false); }} onValueChange={(next, { reason }) => { setTyping(reason !== "item-press"); onChange(next); }} open={open && found.length > 0} openOnInputClick value={page?.title ?? value}>
      <div className="relative">
        <Autocomplete.Input ref={inputRef} className={cn(inputVariants(), "h-control-sm", pages.length > 0 && "pr-7", page && "pr-[50%]")}
          onBlur={() => { setOpen(false); setTyping(false); }}
          onFocus={(event) => event.currentTarget.select()}
          placeholder="Choose a page, or type an address" />
        {page ? <span className="pointer-events-none absolute top-1/2 right-7 max-w-2/5 -translate-y-1/2 truncate text-cms-muted">{page.path}</span> : null}
        {pages.length ? <CaretDownIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-cms-subtle" size={12} /> : null}
      </div>
      <Autocomplete.Portal>
        <Autocomplete.Positioner className="z-60 outline-none" sideOffset={4}>
          <Autocomplete.Popup className={cn(popupClass, "max-h-[min(var(--available-height),14rem)] w-(--anchor-width) overflow-y-auto p-1 text-ui")}>
            <Autocomplete.List>
              {(page: Page) => (
                <Autocomplete.Item className={menuItemClass} key={page.path} value={page}>
                  <span className="min-w-0 flex-1 truncate text-cms-text">{page.title}</span>
                  <span className="max-w-1/2 truncate text-cms-muted">{page.path}</span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
