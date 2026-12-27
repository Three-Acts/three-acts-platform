import { Menu } from "@base-ui/react/menu";
import { CaretUpDownIcon, CheckIcon, PlusIcon, SlidersHorizontalIcon, TranslateIcon, WarningIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { useLanguages, useWorkspaceActions } from "../../workspace";
import { buttonVariants, MenuItem, menuItemClass, MenuPopup, MenuSeparator, Tooltip } from "../atoms";

type LanguageSwitcherProps = {
  /** Why this screen looks the same in every language, such as Orders. The choice still holds for the other screens. */
  sharedReason?: string;
  /** Opens the settings where the site's languages are chosen. */
  onManage: () => void;
};

/**
 * The one place to change language. It sits in the site's top bar on every
 * screen, and items, pages, settings and the preview all follow it.
 */
export function LanguageSwitcher({ onManage, sharedReason }: LanguageSwitcherProps) {
  const { current, nameOf, offered, original, others, status } = useLanguages();
  const { languages } = useWorkspaceActions();
  const name = nameOf(current);
  // Without this, a site whose languages didn't load looks like one that has none.
  const failure = status === "failed" ? "The other languages couldn’t be loaded. Open to try again." : undefined;
  const trigger = (
    <Menu.Trigger
      aria-label={`Language: ${name}${failure ? `. ${failure}` : ""}`}
      className={cn(buttonVariants(), sharedReason && "text-cms-subtle")}
      data-language-switcher=""
    >
      {/* Blue away from the original, so nobody edits a translation by mistake. */}
      {failure ? <WarningIcon aria-hidden="true" className="shrink-0 text-cms-draft" size={14} />
        : <TranslateIcon aria-hidden="true" className={cn("shrink-0", sharedReason ? undefined : current ? "text-cms-light" : "text-cms-muted")} size={14} />}
      <span className="max-w-30 truncate" lang={current || original}>{name}</span>
      <CaretUpDownIcon aria-hidden="true" className="shrink-0 text-cms-subtle" size={13} />
    </Menu.Trigger>
  );
  return (
    <Menu.Root onOpenChange={(open) => { if (open && status === "failed") void languages.load(); }}>
      <Tooltip content={failure ?? sharedReason ?? "Language you’re viewing and editing"}>{trigger}</Tooltip>
      <MenuPopup align="end" className="flex w-60 flex-col overflow-hidden" sideOffset={6}>
        {sharedReason ? <p className="m-0 px-2 py-1.5 text-cms-muted">{sharedReason}</p> : null}
        <Menu.RadioGroup aria-label="Language" className="min-h-0 overflow-y-auto overscroll-contain" onValueChange={languages.select} value={current}>
          {offered.map((tag, index) => (
            <Menu.RadioItem className={cn(menuItemClass, "text-cms-text")} closeOnClick key={tag} value={index ? tag : ""}>
              <span className="grid size-3.25 shrink-0 place-items-center text-cms-accent">
                <Menu.RadioItemIndicator><CheckIcon aria-hidden="true" size={13} /></Menu.RadioItemIndicator>
              </span>
              <span className="min-w-0 flex-1 truncate" lang={tag}>{nameOf(tag)}</span>
              {index === 0 && others.length ? <span className="shrink-0 text-cms-subtle">Original</span> : null}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
        {status === "failed" ? <p className="m-0 px-2 py-1.5 text-cms-danger" role="status">Couldn’t load the other languages. Trying again…</p> : null}
        <MenuSeparator className="shrink-0" />
        <MenuItem
          className="shrink-0"
          icon={others.length ? <SlidersHorizontalIcon size={13} /> : <PlusIcon size={13} />}
          onClick={onManage}
        >
          {others.length ? "Manage languages" : "Add a language"}
        </MenuItem>
      </MenuPopup>
    </Menu.Root>
  );
}
