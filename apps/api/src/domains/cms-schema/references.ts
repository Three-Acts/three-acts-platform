import { CmsError } from "./errors.js";
import { collectionRegistry } from "./registry.js";
import type { CmsCollection, CmsRecord, CmsRecordValue, PrimitiveField } from "./types.js";
import type { CmsField } from "./types.js";
import { parseMultipleValue, parseObjectValue, readable } from "./structured.js";

/** A field in some collection that stores another collection's `valueField` (see `PrimitiveField.reference`). */
export type ReferencingField = { collection: CmsCollection; field: PrimitiveField; valueField: string; follows: boolean };

/** Every registry field that references `targetCollectionId`. */
export function referencingFields(targetCollectionId: string, registry: CmsCollection[] = collectionRegistry): ReferencingField[] {
  const result: ReferencingField[] = [];
  for (const collection of registry) {
    for (const field of collection.fields) {
      const reference = "reference" in field ? field.reference : undefined;
      if (reference?.collectionId === targetCollectionId) result.push({ collection, field: field as PrimitiveField, valueField: reference.valueField, follows: reference.follows === true });
    }
  }
  return result;
}

/** A record that points at a value, in its working values or its live snapshot. */
export type ReferenceUse = { collectionId: string; collectionLabel: string; id: string; title: string };

export type TypedReferenceUse = ReferenceUse & {
  targetId: string;
  field: string;
  fieldLabel: string;
  live: boolean;
  working: boolean;
};

function referencesTarget(field: CmsField, target: string): boolean {
  if (field.type === "reference") return field.collectionId === target;
  return field.type === "object" && field.fields.some((child) => referencesTarget(child, target));
}

export function typedReferenceSources(registry: readonly CmsCollection[], target: string): CmsCollection[] {
  return registry.filter(({ fields }) => fields.some((field) => referencesTarget(field, target)));
}

export function hasTypedReference(field: CmsField): boolean {
  return field.type === "reference" || (field.type === "object" && field.fields.some(hasTypedReference));
}

const pendingChanges = new WeakMap<object, Promise<void>>();

/** Local stores share a queue across *both* ends of a link. Check and commit in one turn of it. */
export async function withTypedReferenceLock<T>(
  store: object, registry: readonly CmsCollection[], collection: CmsCollection, change: () => Promise<T>
): Promise<T> {
  if (!collection.fields.some(hasTypedReference) && !typedReferenceSources(registry, collection.id).length) return change();
  const previous = pendingChanges.get(store) ?? Promise.resolve();
  const result = previous.then(change);
  // Keep the failure on the caller's promise. A refusal never blocks the next edit.
  pendingChanges.set(store, result.then(() => undefined, () => undefined));
  return result;
}

/** One entry per referring record, field path and target, even if both versions point there. */
export function typedReferenceDetails(collection: CmsCollection, records: readonly CmsRecord[], target: string, ids: ReadonlySet<string>): TypedReferenceUse[] {
  const uses = new Map<string, TypedReferenceUse>();
  for (const record of records) {
    function visit(fields: CmsField[], values: CmsRecord["values"], live: boolean, path = "", label = "") {
      for (const field of fields) {
        if (!referencesTarget(field, target)) continue;
        const key = path + field.key;
        const name = label + field.label;
        const raw = values[field.key];
        const found = (id: string) => {
          const index = JSON.stringify([record.id, key, id]);
          const use = uses.get(index) ?? {
            collectionId: collection.id, collectionLabel: collection.label, id: record.id,
            title: String((collection.titleField ? record.values[collection.titleField] : "") || "Untitled"),
            field: key, fieldLabel: name, targetId: id, live: false, working: false
          };
          if (live) use.live = true;
          else use.working = true;
          uses.set(index, use);
        };
        try {
          for (const item of field.cardinality === "multiple" ? parseMultipleValue(raw) : [raw]) {
            if (field.type === "object") {
              const object = parseObjectValue(item);
              if (object) visit(field.fields, object.values, live, key + ".", name + " › ");
            } else if (typeof item === "string" && ids.has(item)) {
              found(item);
            } else if (typeof item === "string" && /^[[{]/.test(item)) {
              throw new CmsError("validation", "Not a single reference.");
            }
          }
        } catch (error) {
          if (!(error instanceof CmsError)) throw error;
          // Stored before the field changed shape. An ID it mentions is still in use.
          for (const id of ids) if (String(raw).includes(id)) found(id);
        }
      }
    }
    visit(collection.fields, record.values, false);
    if (record.liveValues) visit(collection.fields, record.liveValues, true);
  }
  return [...uses.values()];
}

/** Recheck the actual stored records on every delete, including each member of a bulk request. */
export async function assertTypedDeleteAllowed(
  registry: readonly CmsCollection[], target: string, id: string,
  load: (collection: CmsCollection) => Promise<CmsRecord[]> | CmsRecord[]
): Promise<void> {
  const groups = await Promise.all(typedReferenceSources(registry, target).map(async (collection) =>
    typedReferenceDetails(collection, await load(collection), target, new Set([id]))));
  const references = groups.flat().filter((use) => use.live || use.collectionId !== target || use.id !== id);
  if (!references.length) return;
  const first = references[0];
  const next = references.some((use) => use.live)
    ? "Replace the references and publish the changes, or unpublish the referring records first."
    : "Replace the references before deleting.";
  throw new CmsError("validation", `Used by “${first.title}” in ${first.fieldLabel}. ${next}`, { details: { references } });
}

/** Records of `collection` whose `fieldKey` (working or live) equals `value`. */
export function referenceUses(collection: CmsCollection, records: CmsRecord[], fieldKey: string, value: string): ReferenceUse[] {
  return records
    .filter((record) => String(record.values[fieldKey] ?? "") === value || String(record.liveValues?.[fieldKey] ?? "") === value)
    .map((record) => ({
      collectionId: collection.id,
      collectionLabel: collection.label,
      id: record.id,
      title: String((collection.titleField ? record.values[collection.titleField] : "") || "Untitled")
    }));
}

const usesOf = async (
  { collection, field }: ReturnType<typeof referencingFields>[number], value: string,
  loadRecords: (collection: CmsCollection) => Promise<CmsRecord[]> | CmsRecord[]
) => {
  const uses = referenceUses(collection, await loadRecords(collection), field.key, value);
  const noun = uses.length === 1 ? collection.label.toLowerCase().replace(/s$/, "") : collection.label.toLowerCase();
  const named = uses.slice(0, 3).map((use) => `“${use.title}”`).join(", ") + (uses.length > 3 ? ` and ${uses.length - 3} more` : "");
  return { uses, text: `${uses.length} ${noun} (${named})` };
};
const labelOf = (collection: CmsCollection, key: string) => collection.fields.find((field) => field.key === key)?.label ?? key;

/**
 * Refuses a save that would change a value other records point at (usually a
 * slug), because references are stored by value: renaming it would silently
 * orphan them. Values that follow the change are left out. `registry` holds the
 * website's own collections, and `loadRecords` returns one's records.
 */
export async function assertReferencesKept(
  collection: CmsCollection,
  before: Record<string, CmsRecordValue>,
  after: Record<string, CmsRecordValue>,
  loadRecords: (collection: CmsCollection) => Promise<CmsRecord[]> | CmsRecord[],
  registry: CmsCollection[] = collectionRegistry
): Promise<void> {
  for (const reference of referencingFields(collection.id, registry)) {
    if (reference.follows) continue;
    const previous = String(before[reference.valueField] ?? "");
    if (!previous || previous === String(after[reference.valueField] ?? "")) continue;
    const { uses, text } = await usesOf(reference, previous, loadRecords);
    if (uses.length === 0) continue;
    const label = labelOf(collection, reference.valueField);
    throw new CmsError(
      "validation",
      `${label} “${previous}” is used by ${text}. Choose a different ${reference.field.label.toLowerCase()} on ${uses.length === 1 ? "it" : "them"} first, or keep this ${label.toLowerCase()}.`,
      { details: { field: reference.valueField, references: uses } }
    );
  }
}

/** What names a record on the website: its live value or, before its first publish and after it was taken down, the saved one. */
export const namedBy = ({ values, liveValues }: CmsRecord, key: string) => String((liveValues ?? values)[key] ?? "");

/**
 * What follows a record moves only when a live record is published under another name. So one that is off the
 * website, or is being taken off it with `values`, keeps the name that its followers use.
 */
export async function assertFollowersKept(
  collection: CmsCollection, record: CmsRecord, values: Record<string, CmsRecordValue>,
  loadRecords: (collection: CmsCollection) => Promise<CmsRecord[]> | CmsRecord[],
  registry: CmsCollection[] = collectionRegistry
): Promise<void> {
  for (const reference of referencingFields(collection.id, registry)) {
    const key = reference.valueField;
    const previous = namedBy(record, key);
    if (!reference.follows || !previous || previous === String(values[key] ?? "")) continue;
    const { uses, text } = await usesOf(reference, previous, loadRecords);
    // A draft may already have the name of a live record that is about to change it. They follow that one.
    if (!uses.length || (await loadRecords(collection)).some((other) => other.id !== record.id && other.liveValues && namedBy(other, key) === previous)) continue;
    const label = labelOf(collection, key).toLowerCase();
    throw new CmsError(
      "validation",
      `The ${label} “${previous}” is used by ${text}. Keep it, or publish this item first: a new ${label} takes ${uses.length === 1 ? "it" : "them"} along only when the item is live.`,
      { details: { field: key, references: uses } }
    );
  }
}

/**
 * Where values that follow a record have to move after a publish changed its collection from `before` to
 * `after`: old value to new. All moves apply at once, so two records can swap. `cms_move_product_reviews` does the same in Postgres.
 */
export function followedMoves(before: CmsRecord[], after: CmsRecord[], key: string): Map<string, string> {
  const now = new Map(after.map((record) => [record.id, record]));
  return new Map(before.flatMap((old): Array<[string, string]> => {
    const from = String(old.liveValues?.[key] ?? "");
    const to = String(now.get(old.id)?.liveValues?.[key] ?? "");
    return from && to && from !== to ? [[from, to]] : [];
  }));
}

/** One value that points at another record: a typed reference's ID, or a slug field's slug. */
export type ReferenceChoice = {
  field: CmsField; collectionId: string; value: unknown;
  /** The target's field the value names. Typed references name the record's ID. */
  valueField?: string;
  /** Where the value sits, the same for every item of a list. */
  path: string;
};

function referenceChoices(fields: CmsField[], values: Record<string, CmsRecordValue>, parent = ""): ReferenceChoice[] {
  return fields.flatMap((field) => {
    const path = parent + field.key;
    const slug = !parent && "reference" in field ? field.reference : undefined;
    if (slug) return values[field.key] ? [{ field, path, ...slug, value: values[field.key] }] : [];
    const items = field.cardinality === "multiple" ? parseMultipleValue(values[field.key]) : [values[field.key]];
    return items.flatMap((raw): ReferenceChoice[] => {
      if (field.type === "object") {
        const item = parseObjectValue(raw);
        return item ? referenceChoices(field.fields, item.values, path + ".") : [];
      }
      return field.type === "reference" && raw ? [{ field, path, collectionId: field.collectionId, value: raw }] : [];
    });
  });
}

/**
 * The references a publish or a save has to check. What the live copy already
 * has in the same field keeps publishing, even if its target is gone or has been
 * withdrawn: websites leave it out, and nothing else should wait for it. A live
 * value stored before its field changed shape can't be read, and excuses nothing.
 */
export function newReferences(
  fields: CmsField[], values: Record<string, CmsRecordValue>, liveValues?: Record<string, CmsRecordValue> | null
): ReferenceChoice[] {
  const key = ({ path, value }: ReferenceChoice) => JSON.stringify([path, value]);
  const live = new Set(liveValues ? fields.flatMap((field) => readable(() => referenceChoices([field], liveValues))).map(key) : []);
  return referenceChoices(fields, values).filter((choice) => !live.has(key(choice)));
}

/** Check nested typed reference IDs on writes; legacy slug metadata remains value based. */
export async function validateReferences(
  fields: CmsField[], values: Record<string, CmsRecordValue>, exists: (collectionId: string, id: string) => Promise<boolean>,
  liveValues?: Record<string, CmsRecordValue> | null
): Promise<void> {
  for (const { field, collectionId, valueField, value } of newReferences(fields, values, liveValues)) {
    if (valueField) continue;
    if (typeof value !== "string" || !(await exists(collectionId, value))) {
      throw new CmsError("validation", `${field.label}: referenced record is missing. Choose another item.`, { details: { field: field.key } });
    }
  }
}

export async function resolveReferences(ids: string[], get: (id: string) => Promise<CmsRecord | null>): Promise<Array<CmsRecord | null>> { return Promise.all(ids.map(get)); }
