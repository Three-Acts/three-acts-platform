import { Menu } from "@base-ui/react/menu";
import { CheckIcon, PushPinIcon } from "@phosphor-icons/react";
import { BareIconButton, menuItemClass, MenuPopup } from "../atoms";

type ColumnPickerProps = {
  /** Every column that can be shown or hidden. Leave out the first one, which names the row and always shows. */
  columns: ReadonlyArray<{ key: string; label: string }>;
  hidden: readonly string[];
  onToggle: (key: string) => void;
};

/**
 * Shows and hides a table's columns, from the right end of its header row. The table gives it
 * a last column of its own, `select-col` wide and empty in every row, that stays in view when the table scrolls.
 */
export function ColumnPicker({ columns, hidden, onToggle }: ColumnPickerProps) {
  return (
    <Menu.Root>
      <Menu.Trigger aria-label="Columns" render={<BareIconButton className="pointer-coarse:size-8 focus-visible:-outline-offset-2 aria-expanded:bg-cms-raised aria-expanded:text-cms-text" title="Columns" />}>
        <PushPinIcon aria-hidden="true" size={14} />
      </Menu.Trigger>
      <MenuPopup className="w-52">
        {columns.map(({ key, label }) => (
          <Menu.CheckboxItem checked={!hidden.includes(key)} className={menuItemClass} closeOnClick={false} key={key} onCheckedChange={() => onToggle(key)}>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <Menu.CheckboxItemIndicator className="text-cms-accent"><CheckIcon aria-hidden="true" size={13} /></Menu.CheckboxItemIndicator>
          </Menu.CheckboxItem>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
