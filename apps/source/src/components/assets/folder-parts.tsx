/* eslint-disable react-refresh/only-export-components */
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { FolderIcon, FolderOpenIcon, FolderPlusIcon, FoldersIcon, PencilSimpleIcon, TrashIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { plural } from "../../lib/plural";
import { Button, CONTEXT_MENU_HINT, ContextMenu, focusRing, FormField, Input, MenuItem, MenuItems, MenuSeparator, Modal, NavItem, Select, type MenuItemOption, type SelectOption } from "../atoms";
import type { Asset } from "./asset-files";
import { folderAndInside, folderLabel, folderNameTaken, folderPath, folderTree, TOP, type AssetFolder, type FolderValues } from "./asset-folders";
import { Thumbnail } from "./asset-preview";
import type { FolderDrag } from "./folder-drag";

const COLORS = [
  { value: "", label: "No colour", icon: "text-cms-subtle", fill: "bg-cms-subtle" },
  { value: "red", label: "Red", icon: "text-cms-folder-red", fill: "bg-cms-folder-red" },
  { value: "orange", label: "Orange", icon: "text-cms-folder-orange", fill: "bg-cms-folder-orange" },
  { value: "yellow", label: "Yellow", icon: "text-cms-folder-yellow", fill: "bg-cms-folder-yellow" },
  { value: "green", label: "Green", icon: "text-cms-folder-green", fill: "bg-cms-folder-green" },
  { value: "blue", label: "Blue", icon: "text-cms-folder-blue", fill: "bg-cms-folder-blue" },
  { value: "purple", label: "Purple", icon: "text-cms-folder-purple", fill: "bg-cms-folder-purple" },
  { value: "pink", label: "Pink", icon: "text-cms-folder-pink", fill: "bg-cms-folder-pink" }
];

/** One folder, several for one with folders in it, or an open one. */
export function FolderGlyph({ color, holds, open, size = 14 }: { color: string; /** It has folders in it. */ holds?: boolean; open?: boolean; size?: number }) {
  const { icon } = COLORS.find(({ value }) => value === color) ?? COLORS[0];
  const Glyph = open ? FolderOpenIcon : holds ? FoldersIcon : FolderIcon;
  return <Glyph aria-hidden="true" className={cn("shrink-0", icon)} size={size} weight="fill" />;
}

const dropOver = "data-drop-over:bg-cms-raised data-drop-over:outline-solid data-drop-over:outline-1 data-drop-over:-outline-offset-1 data-drop-over:outline-cms-accent";

/** A place to drop other than a folder's own row or card, such as All assets or a step of the path. */
export function DropPlace({ children, folder }: { children: ReactNode; folder: string }) {
  return <div className={cn("min-w-0 rounded-cms", dropOver)} data-drop-folder={folder}>{children}</div>;
}

export type FolderActions = {
  open: (id: string) => void;
  create: (parent: string) => void;
  edit: (folder: AssetFolder) => void;
  remove: (folder: AssetFolder) => void;
};

function folderMenu(folder: AssetFolder, { create, edit, remove }: FolderActions): MenuItemOption[] {
  return [
    { label: "New folder inside", icon: <FolderPlusIcon size={13} />, onSelect: () => create(folder.id) },
    { label: "Name, colour and place", icon: <PencilSimpleIcon size={13} />, onSelect: () => edit(folder) },
    { label: "Remove folder", icon: <TrashIcon size={13} />, danger: true, onSelect: () => remove(folder) }
  ];
}

/** The same menu, for a button. */
export const FolderMenu = ({ actions, folder }: { actions: FolderActions; folder: AssetFolder }) => <MenuItems items={folderMenu(folder, actions)} />;

/** The folders under the kinds of file in the Assets panel. */
export function FolderTree({ actions, counts, current, drag, folders }: {
  actions: FolderActions;
  counts: ReadonlyMap<string, number>;
  current: string;
  drag: FolderDrag;
  folders: AssetFolder[];
}) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // The way to the open folder always shows. A folder stays open until it is selected again.
  const way = new Set(folderPath(folders, folders.find(({ id }) => id === current)?.parent ?? TOP).map(({ id }) => id));
  const isOpen = (id: string) => way.has(id) || (toggled[id] ?? id === current);
  const hidden = (folder: AssetFolder) => folderPath(folders, folder.parent).some(({ id }) => !isOpen(id));
  return folderTree(folders).filter(({ folder }) => !hidden(folder)).map(({ folder, depth }) => {
    const holds = folders.some(({ parent }) => parent === folder.id);
    const active = folder.id === current;
    return (
      <ContextMenu items={folderMenu(folder, actions)} key={folder.id}>
        <div className={cn("rounded-cms", dropOver)} data-drop-folder={folder.id} onPointerDown={(event) => drag.press(event, { folder: folder.id })}>
          <NavItem
            active={active}
            count={counts.get(folder.id) ?? 0}
            description={CONTEXT_MENU_HINT}
            expanded={holds ? isOpen(folder.id) : undefined}
            onSelect={() => {
              setToggled((now) => ({ ...now, [folder.id]: !active || !isOpen(folder.id) }));
              if (!active) actions.open(folder.id);
            }}
          >
            {/* Only what is in the row moves in. Deep folders stop, so their names stay readable. */}
            <span className="flex items-center gap-1.5" style={{ paddingInlineStart: `${Math.min(depth, 5) * 14}px` }}>
              <FolderGlyph color={folder.color} holds={holds} open={holds && isOpen(folder.id)} />
              <span className="truncate">{folder.name}</span>
            </span>
          </NavItem>
        </div>
      </ContextMenu>
    );
  });
}

/** A folder among the files: a look at what is inside, its name and how much it holds. */
export function FolderCard({ actions, drag, folder, folders, inside }: { actions: FolderActions; drag: FolderDrag; folder: AssetFolder; folders: AssetFolder[]; /** Every file in it, those of its folders too. */ inside: Asset[] }) {
  const look = [...inside.filter(({ kind }) => kind === "image"), ...inside.filter(({ kind }) => kind !== "image")].slice(0, 4);
  const within = folders.filter(({ parent }) => parent === folder.id).length;
  return (
    <li>
      <ContextMenu items={folderMenu(folder, actions)}>
        <button
          aria-description={CONTEXT_MENU_HINT}
          className={cn(
            "relative grid w-full overflow-hidden rounded-cms border bg-cms-surface text-left transition-colors",
            "border-cms-line-strong hover:border-cms-track data-drop-over:border-cms-accent data-drop-over:bg-cms-raised", focusRing
          )}
          data-drop-folder={folder.id}
          onClick={() => actions.open(folder.id)}
          onPointerDown={(event) => drag.press(event, { folder: folder.id })}
          type="button"
        >
          <span className={cn("grid h-28 gap-px overflow-hidden border-b border-cms-line bg-cms-line", look.length > 1 && "grid-cols-2", look.length > 2 && "grid-rows-2")}>
            {look.length
              ? look.map((asset, index) => <Thumbnail asset={asset} className={cn("size-full", look.length === 3 && index === 2 && "col-span-2")} key={asset.id} still />)
              : <span className="grid place-items-center bg-cms-surface"><FolderGlyph color={folder.color} holds={within > 0} size={32} /></span>}
          </span>
          <span className="grid min-w-0 gap-0.5 px-3 py-2">
            <span className="flex min-w-0 items-center gap-1.5 text-ui text-cms-text">
              <FolderGlyph color={folder.color} holds={within > 0} />
              <span className="truncate">{folder.name}</span>
            </span>
            <span className="truncate text-micro text-cms-subtle">
              {[within ? plural(within, "folder") : "", plural(inside.length, "file")].filter(Boolean).join(" · ")}
            </span>
          </span>
        </button>
      </ContextMenu>
    </li>
  );
}

/** Every place a file can go, for a Select. */
export function folderOptions(folders: AssetFolder[]): SelectOption[] {
  return [
    { label: "Not in a folder", value: TOP },
    ...folderTree(folders).map(({ folder }) => ({ label: folderLabel(folders, folder.id), value: folder.id, icon: <FolderGlyph color={folder.color} /> }))
  ];
}

/** The same places as the items of a menu, with a way to make a new one. */
export function FolderMenuItems({ folders, onCreate, onPick }: { folders: AssetFolder[]; onCreate: () => void; onPick: (folder: string) => void }) {
  return (
    <>
      <MenuItem icon={<FolderPlusIcon size={13} />} onClick={onCreate}>New folder…</MenuItem>
      <MenuSeparator />
      {folderTree(folders).map(({ folder }) => (
        <MenuItem icon={<FolderGlyph color={folder.color} size={13} />} key={folder.id} onClick={() => onPick(folder.id)}>
          <span className="truncate">{folderLabel(folders, folder.id)}</span>
        </MenuItem>
      ))}
      {folders.length ? <MenuSeparator /> : null}
      <MenuItem onClick={() => onPick(TOP)}>Not in a folder</MenuItem>
    </>
  );
}

/** Makes a folder, or changes one. `onSave` resolves to what went wrong, if anything did. */
export function FolderDialog({ folder, folders, onClose, onSave, parent }: {
  folder?: AssetFolder;
  folders: AssetFolder[];
  onClose: () => void;
  onSave: (values: FolderValues) => Promise<string | undefined>;
  parent: string;
}) {
  const form = useId();
  const [values, setValues] = useState<FolderValues>(folder ? { name: folder.name, parent: folder.parent, color: folder.color } : { name: "", parent, color: "" });
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<FolderValues>) => { setProblem(undefined); setValues((now) => ({ ...now, ...change })); };
  // A folder can't go into itself or into one of its own.
  const own = folder ? folderAndInside(folders, folder.id) : new Set<string>();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const next = { ...values, name: values.name.trim() };
    if (!next.name) return setProblem("Give the folder a name.");
    if (folderNameTaken(folders, next, folder?.id)) return setProblem("There is already a folder with this name here.");
    setSaving(true);
    const failure = await onSave(next);
    setSaving(false);
    if (failure) setProblem(failure);
    else onClose();
  }

  return (
    <Modal
      className="w-95"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button disabled={saving} form={form} type="submit" variant="primary">{folder ? "Save" : "Create folder"}</Button>
        </>
      }
      onClose={onClose}
      open
      title={folder ? "Folder" : "New folder"}
    >
      <form className="grid gap-1" id={form} onSubmit={(event) => void save(event)}>
        <FormField error={problem} label="Name">
          <Input autoFocus maxLength={80} onValueChange={(name) => set({ name })} value={values.name} />
        </FormField>
        <fieldset className="m-0 mb-3 grid gap-1.5 border-0 p-0">
          <legend className="mb-1.5 p-0 text-ui font-medium text-cms-muted">Colour</legend>
          <div className="flex flex-wrap gap-2">
            {COLORS.map(({ value, label, fill }) => (
              <label className="relative grid size-6 cursor-pointer place-items-center" key={label} title={label}>
                <input aria-label={label} checked={values.color === value} className="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full outline-none" name={`${form}-color`} onChange={() => set({ color: value })} type="radio" />
                <span className={cn("pointer-events-none size-4 rounded-full ring-offset-2 ring-offset-cms-bg forced-color-adjust-none peer-checked:ring-2 peer-checked:ring-cms-text peer-focus-visible:ring-2 peer-focus-visible:ring-cms-accent", fill)} />
              </label>
            ))}
          </div>
        </fieldset>
        {folders.length > own.size || values.parent ? (
          <FormField label="Inside">
            <Select
              onValueChange={(next) => set({ parent: next })}
              options={folderOptions(folders).filter(({ value }) => !own.has(value)).map((option) => option.value === TOP ? { ...option, label: "All assets" } : option)}
              value={values.parent}
            />
          </FormField>
        ) : null}
      </form>
    </Modal>
  );
}
