import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { Menu } from "@base-ui/react/menu";
import { cn } from "../../lib/class-names";
import { buttonVariants, type ButtonSize, type ButtonVariant } from "./styles";
import { MenuItems, MenuPopup, type MenuItemOption } from "./menu";
import { Button } from "./button";

type SplitButtonProps = Omit<ComponentPropsWithRef<typeof Button>, "count" | "size" | "variant"> & {
  /** What else can be done: menu items, behind the arrow. */
  menu: ReactNode;
  menuLabel: string;
  /** Disables only the action, e.g. when it's already done. The menu stays usable. */
  primaryDisabled?: boolean;
};

/** One action with its alternatives behind an arrow (Figma SplitButton). `disabled` covers both halves; every other prop goes to the action. */
export function SplitButton({ className, disabled, menu, menuLabel, primaryDisabled, ...action }: SplitButtonProps) {
  return (
    <div className="inline-flex shrink-0">
      <Button className={cn("rounded-r-none focus-visible:z-1", className)} disabled={disabled || primaryDisabled} {...action} />
      <Menu.Root>
        <Menu.Trigger
          aria-label={menuLabel}
          className={cn(buttonVariants(), "group w-7.25 rounded-l-none border-l border-cms-elevated px-0")}
          disabled={disabled}
        >
          <CaretDownIcon aria-hidden="true" className="transition-transform group-data-popup-open:rotate-180" size={12} />
        </Menu.Trigger>
        <MenuPopup className="min-w-46">{menu}</MenuPopup>
      </Menu.Root>
    </div>
  );
}

type MenuButtonProps = Omit<ComponentPropsWithRef<typeof Menu.Trigger>, "children" | "className"> & {
  align?: "end" | "start";
  className?: string;
  /** Compose the trigger with a Base UI part, e.g. `<Toolbar.Button />` for a toolbar-hosted menu. */
  render?: ReactElement<Record<string, unknown>>;
  label: string;
  options: MenuItemOption[];
  /** `md` when it shares a row with a text field (the records toolbar). */
  size?: ButtonSize;
  variant?: ButtonVariant;
};

/** A single trigger that opens a menu of actions, for when none of them is the usual one. The primary one is drawn like `SplitButton`. */
export function MenuButton({ align = "end", className, disabled, label, options, render, size, variant = "normal", ...triggerProps }: MenuButtonProps) {
  return (
    <Menu.Root>
      <Menu.Trigger {...triggerProps} className={cn(buttonVariants({ variant, size }), "group gap-1.5 pointer-coarse:min-h-10", variant === "primary" && "gap-0 pr-0", className)} disabled={disabled} render={render}>
        {label}
        {variant === "primary" ? (
          <span className="ml-2 grid w-7.25 place-items-center self-stretch border-l border-cms-accent-press">
            <CaretDownIcon aria-hidden="true" className="transition-transform group-data-popup-open:rotate-180" size={12} />
          </span>
        ) : <CaretDownIcon aria-hidden="true" size={13} />}
      </Menu.Trigger>
      <MenuPopup align={align} className="min-w-46">
        <MenuItems items={options} />
      </MenuPopup>
    </Menu.Root>
  );
}
