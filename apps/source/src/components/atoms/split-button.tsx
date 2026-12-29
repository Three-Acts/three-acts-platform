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
          className={cn(buttonVariants(), "group w-7.25 rounded-l-none border-l border-cms-elevated px-0 disabled:border-cms-line data-disabled:border-cms-line")}
          disabled={disabled}
        >
          <CaretDownIcon aria-hidden="true" className="transition-transform group-data-popup-open:rotate-180" size={12} />
        </Menu.Trigger>
        <MenuPopup className="min-w-46">{menu}</MenuPopup>
      </Menu.Root>
    </div>
  );
}

type SplitTriggerProps = Omit<ComponentPropsWithRef<typeof Menu.Trigger>, "className"> & {
  className?: string;
  variant?: "normal" | "primary";
};

/**
 * One menu trigger drawn like `SplitButton`, for when both halves open the same
 * choice: the site's language, or New. Only the arrow half lights up while open.
 */
export function SplitTrigger({ children, className, variant = "normal", ...props }: SplitTriggerProps) {
  const primary = variant === "primary";
  return (
    <Menu.Trigger
      {...props}
      className={cn(buttonVariants({ variant }), "group gap-0 pr-0", primary ? "aria-expanded:bg-cms-accent" : "aria-expanded:bg-cms-raised", className)}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">{children}</span>
      <span
        className={cn(
          "ml-2 grid w-7.25 shrink-0 place-items-center self-stretch rounded-r-cms border-l transition-colors group-data-disabled:border-cms-line",
          primary ? "border-cms-accent-press group-data-popup-open:bg-cms-accent-press" : "border-cms-elevated group-data-popup-open:bg-cms-elevated"
        )}
      >
        <CaretDownIcon aria-hidden="true" className="transition-transform group-data-popup-open:rotate-180" size={12} />
      </span>
    </Menu.Trigger>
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

/** A single trigger that opens a menu of actions, for when none of them is the usual one. The primary one is a `SplitTrigger`. */
export function MenuButton({ align = "end", className, disabled, label, options, render, size, variant = "normal", ...triggerProps }: MenuButtonProps) {
  return (
    <Menu.Root>
      {variant === "primary" ? (
        <SplitTrigger {...triggerProps} className={cn(size === "md" && "h-control", className)} disabled={disabled} render={render} variant="primary">{label}</SplitTrigger>
      ) : (
        <Menu.Trigger {...triggerProps} className={cn(buttonVariants({ variant, size }), "gap-1.5 pointer-coarse:min-h-10", className)} disabled={disabled} render={render}>
          {label}
          <CaretDownIcon aria-hidden="true" size={13} />
        </Menu.Trigger>
      )}
      <MenuPopup align={align} className="min-w-46">
        <MenuItems items={options} />
      </MenuPopup>
    </Menu.Root>
  );
}
