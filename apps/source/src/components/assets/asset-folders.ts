import type { ApiFetch } from "@three-acts/sdk/auth";
import type { CmsBackend, CmsRecord } from "../../cms/types";

export const ASSET_FOLDERS = "asset-folders";

/** An empty id is the top of Assets, outside every folder. */
export const TOP = "";

export type AssetFolder = { id: string; name: string; parent: string; color: string; record: CmsRecord };
export type FolderValues = Pick<AssetFolder, "name" | "parent" | "color">;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The folders A to Z. One whose parent is gone, or that would be inside itself, shows at the top. */
export function toFolders(records: readonly CmsRecord[]): AssetFolder[] {
  const parents = new Map(records.map(({ id, values }) => [id, text(values.parent)]));
  const reachesTop = (id: string) => {
    const seen = new Set<string>();
    for (let at = id; at !== TOP; at = parents.get(at)!) {
      if (seen.has(at) || !parents.has(at)) return false;
      seen.add(at);
    }
    return true;
  };
  return records.map((record) => {
    const parent = text(record.values.parent);
    return {
      id: record.id,
      name: text(record.values.name).trim() || "Untitled folder",
      parent: reachesTop(parent) ? parent : TOP,
      color: text(record.values.color),
      record
    };
  }).sort((a, b) => byName.compare(a.name, b.name));
}

/** From the top down to the folder itself. */
export function folderPath(folders: readonly AssetFolder[], id: string): AssetFolder[] {
  const folder = folders.find((entry) => entry.id === id);
  return folder ? [...folderPath(folders, folder.parent), folder] : [];
}

/** "Brand / Logos". */
export const folderLabel = (folders: readonly AssetFolder[], id: string) => folderPath(folders, id).map(({ name }) => name).join(" / ");

/** The folder and every folder inside it. */
export function folderAndInside(folders: readonly AssetFolder[], id: string): Set<string> {
  const inside = new Set([id]);
  const visit = (parent: string) => {
    for (const folder of folders) if (folder.parent === parent) { inside.add(folder.id); visit(folder.id); }
  };
  visit(id);
  return inside;
}

/** Every folder in the order of the tree, with how deep it is. */
export function folderTree(folders: readonly AssetFolder[], parent = TOP, depth = 0): Array<{ folder: AssetFolder; depth: number }> {
  return folders.filter((folder) => folder.parent === parent)
    .flatMap((folder) => [{ folder, depth }, ...folderTree(folders, folder.id, depth + 1)]);
}

/** Whether the name is free beside its neighbours, so two folders never look the same. */
export function folderNameTaken(folders: readonly AssetFolder[], { name, parent }: Pick<AssetFolder, "name" | "parent">, except?: string): boolean {
  return folders.some((folder) => folder.id !== except && folder.parent === parent && byName.compare(folder.name, name.trim()) === 0);
}

/** Few enough that a long move shows how far it is. Each group moves whole or not at all. */
const MOVE_AT_ONCE = 50;

/** Puts files in a folder, or at the top. `onMoved` gets each group of them as saved. */
export async function moveAssets({ apiFetch, backend, collectionId, folder, onMoved, records }: {
  apiFetch: ApiFetch;
  backend: CmsBackend;
  collectionId: string;
  folder: string;
  onMoved: (records: CmsRecord[]) => void;
  records: CmsRecord[];
}): Promise<void> {
  for (let index = 0; index < records.length; index += MOVE_AT_ONCE) {
    const group = records.slice(index, index + MOVE_AT_ONCE);
    if (backend.name === "mock") {
      onMoved(await Promise.all(group.map((record) =>
        backend.data.saveRecord(collectionId, { ...record, values: { ...record.values, folder } }, { expectedModifiedAt: record.modifiedAt }))));
      continue;
    }
    const moved = await apiFetch<{ records: CmsRecord[] }>("/cms/media/move", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: group.map(({ id }) => id), folder })
    });
    onMoved(moved.records);
  }
}
