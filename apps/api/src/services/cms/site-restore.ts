import { randomUUID } from "node:crypto";
import { validateRouteChanges } from "../../domains/cms-schema/redirects.js";
import {
  CmsError, defaultValueForField, hasPublishWorkflow, isLeaving, isSitePage, resolveSavedStatus, sameRecordValues, validateUniqueFieldValues,
  type CmsCollection, type CmsRecord, type RestoreEntry, type RestorePlan
} from "../../domains/cms-schema/index.js";
import { ApiError } from "../http.js";
import { currentSite } from "../workspaces.js";
import { countMissingFiles } from "./asset-uses.js";
import { nextModifiedAt } from "./collection-engine.js";
import { sharedStore, type PublishedVersion, type SharedRecord } from "./shared-store.js";
import { fieldContract, isShopCollection, parseSharedCollections, siteCollectionRegistry } from "./site-registry.js";
import { versionValues } from "./versions.js";

type Values = CmsRecord["values"];
type Content = Record<string, SharedRecord[]>;
/** One collection as it was, with only the fields that still exist and mean the same. */
type RestoredCollection = { collection: CmsCollection; items: Map<string, Values> };

/** The website's pages, items and settings. Redirects, the media library, products and messages stay as they are. */
const isRestored = (collection: CmsCollection) => !isShopCollection(collection) && hasPublishWorkflow(collection);

export function restoredCollections({ collections, records }: Pick<PublishedVersion, "collections" | "records">): RestoredCollection[] {
  const before = new Map(parseSharedCollections(JSON.stringify(collections)).map(({ id, fields }) =>
    [id, new Set(fields.map((field) => field.key + fieldContract(field)))]));
  return siteCollectionRegistry().filter(isRestored).map((collection) => {
    const own = collection.id.startsWith("custom-");
    const fields = collection.fields.filter((field) => !own || before.get(collection.id)?.has(field.key + fieldContract(field)));
    const items = new Map(records.filter((record) => record.collection === collection.id).map(({ id, values }) =>
      [id, Object.fromEntries(fields.filter(({ key }) => Object.hasOwn(values, key)).map(({ key }) => [key, values[key]]))]));
    return { collection, items };
  });
}

/**
 * The item with its old values, waiting for the next publish when they differ
 * from what is live. The replaced values stay in the item's history.
 */
function restoreItem(collection: CmsCollection, row: SharedRecord, restored: Values): SharedRecord {
  // A field added since keeps what is live, so nobody's draft of it goes live unseen.
  const values = { ...(row.liveValues ?? row.values), ...restored };
  const live = resolveSavedStatus(collection, row, "draft", values).publishStatus === "published";
  const publishStatus = live ? "published" : "queued_to_publish";
  const unchanged = sameRecordValues(row.values, values);
  if (unchanged && row.publishStatus === publishStatus) return row;
  const replaced = { id: randomUUID(), createdAt: row.modifiedAt, values: versionValues(collection, row.values, "capture") };
  return {
    ...row, values, publishStatus, modifiedAt: nextModifiedAt(row),
    ...(!unchanged && { editHistory: [replaced, ...row.editHistory ?? []] })
  };
}

/** An item that was deleted since. It existed by the time of the version, which is all that is known of its age. */
function recreate(collection: CmsCollection, id: string, restored: Values, createdAt: string): SharedRecord {
  return {
    id, createdAt, modifiedAt: new Date().toISOString(), publishStatus: "queued_to_publish", liveValues: null,
    values: Object.fromEntries(collection.fields.map((field) => [field.key, restored[field.key] ?? defaultValueForField(field)]))
  };
}

const keyOf = ({ collectionId, id }: Pick<RestoreEntry, "collectionId" | "id">) => `${collectionId}/${id}`;

/**
 * Changes the content in place, so that the next publish puts the website back
 * to this version. Nothing goes live here. Items that staff took down or
 * deleted since come back only when they are in `bringBack`. The plan always
 * names them, and says what else the publish will do.
 */
export function restoreContent(content: Content, restored: RestoredCollection[], publishedAt: string, bringBack: ReadonlySet<string> = new Set()): RestorePlan {
  const createdAt = new Date(publishedAt).toISOString();
  const plan: RestorePlan = { changing: [], leaving: [], missing: [] };
  for (const { collection, items } of restored) {
    const rows = content[collection.id] ?? [];
    const present = new Set(rows.map(({ id }) => id));
    const entry = (id: string, values: Values): RestoreEntry => ({
      collectionId: collection.id, collectionLabel: collection.label, id,
      title: String((collection.titleField ? values[collection.titleField] : "") || "Untitled")
    });
    const comesBack = (item: RestoreEntry, was: "unpublished" | "deleted") => {
      plan.missing.push({ ...item, was });
      return bringBack.has(keyOf(item));
    };
    const next = rows.map((row) => {
      const values = items.get(row.id);
      if (!values) {
        // Settings added since have nothing to go back to. The page itself comes from the website's code.
        if (collection.settingsView || !row.liveValues) return row;
        plan.leaving.push(entry(row.id, row.values));
        return isLeaving(row) ? row : { ...row, publishStatus: "queued_to_unpublish" as const, modifiedAt: nextModifiedAt(row) };
      }
      const item = entry(row.id, row.values);
      if (isSitePage(collection.id)) {
        const off = row.values.offline === true;
        values.offline = values.offline === true;
        if (off && !values.offline && !comesBack(item, "unpublished")) values.offline = true;
        else if (!off && values.offline === true) {
          plan.leaving.push(item);
          return restoreItem(collection, row, values);
        }
      } else if ((!row.liveValues || isLeaving(row)) && !comesBack(item, "unpublished")) return row;
      const result = restoreItem(collection, row, values);
      if (result.publishStatus === "queued_to_publish") plan.changing.push(item);
      return result;
    });
    for (const [id, values] of items) {
      if (present.has(id) || !comesBack(entry(id, values), "deleted")) continue;
      plan.changing.push(entry(id, values));
      next.push(recreate(collection, id, values, createdAt));
    }
    content[collection.id] = next;
  }
  requireValidContent(content, restored);
  return plan;
}

/** An address that somebody used again since can't belong to two items. */
function requireValidContent(content: Content, restored: RestoredCollection[]) {
  try {
    for (const { collection } of restored) validateUniqueFieldValues(collection, content[collection.id] ?? [], []);
    validateRouteChanges("redirect-rules", content["redirect-rules"] ?? [], content.articles ?? [], [], currentSite()?.siteUrl);
  } catch (error) {
    if (!(error instanceof CmsError)) throw error;
    throw new ApiError(409, "restore_blocked", `This version can’t be restored yet. ${error.message}`);
  }
}

async function readRestore(revision: string, expectedRevision: string | null) {
  const store = sharedStore();
  const { current, latest, ...version } = await store.readVersion(revision);
  if (latest !== expectedRevision) throw new ApiError(409, "conflict", "The website was published since you opened this version. Reload and try again.");
  return { store, current, publishedAt: version.publishedAt, restored: () => restoredCollections(version) };
}

/** What restoring this version would change, before anyone decides. */
export async function planRestore(revision: string, expectedRevision: string | null): Promise<RestorePlan> {
  const { current, publishedAt, restored } = await readRestore(revision, expectedRevision);
  return restoreContent(structuredClone(current), restored(), publishedAt);
}

/**
 * Puts the content back to one version and leaves it waiting for the next
 * publish, which makes it a version of its own. Everything is checked first,
 * and the database refuses the save when anything changed in the meantime.
 */
export async function restoreSite(revision: string, expectedRevision: string | null, bringBack: Pick<RestoreEntry, "collectionId" | "id">[]): Promise<RestorePlan> {
  const { store, current, publishedAt, restored } = await readRestore(revision, expectedRevision);
  const keys = new Set(bringBack.map(keyOf));
  const after = structuredClone(current);
  const plan = restoreContent(after, restored(), publishedAt, keys);
  const missing = await countMissingFiles(
    plan.changing.flatMap(({ collectionId, id }) => after[collectionId].filter((row) => row.id === id).map(({ values }) => values)),
    Object.values(current).flat().flatMap(({ values, liveValues }) => liveValues ? [values, liveValues] : [values])
  );
  if (missing) {
    throw new ApiError(409, "files_missing", missing === 1
      ? "A file in this version was deleted, so it can’t be restored."
      : `${missing} files in this version were deleted, so it can’t be restored.`);
  }
  return store.changeContent((content) => restoreContent(content, restored(), publishedAt, keys));
}
