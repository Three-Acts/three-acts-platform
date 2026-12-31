import { editorGeneration, isEditorLocked } from "../auth/editor-lock";
import { comparableFieldValue, isCmsError, isReadOnlyField, validateFieldValue, validateTranslations, type CmsCollection, type CmsDataAdapter, type CmsField, type CmsRecord } from "../cms/types";

/** A field as the API stores it: a discount code in capitals, a link with https://, a cleared translation left out. */
function storedValue(collection: CmsCollection, field: CmsField, values: CmsRecord["values"], previous: CmsRecord["values"]) {
  try {
    return field.type === "translations" ? validateTranslations(collection, values, { previous }) : validateFieldValue(field, values[field.key], false);
  } catch {
    return values[field.key]; // It would have been refused.
  }
}

/** Whether `stored` is what a save of `sent` leaves behind. The API works out itself whether the item is a draft or matches its published copy. */
const isStoredCopy = (collection: CmsCollection, sent: CmsRecord, stored: CmsRecord) =>
  (sent.publishStatus === stored.publishStatus || [sent, stored].every(({ publishStatus }) => publishStatus === "draft" || publishStatus === "published")) &&
  collection.fields.every((field) => isReadOnlyField(field) ||
    comparableFieldValue(field, storedValue(collection, field, sent.values, stored.values)) === comparableFieldValue(field, stored.values[field.key]));

/**
 * The save the API stored without an answer reaching us, if `current` is that one. Stock is left out of the
 * comparison above, because units sell all the time. So when one of these saves changed the count, only the
 * same count shows that it was stored. Anything else could be a sale or a colleague's restock.
 */
function storedSave(collection: CmsCollection, sent: readonly CmsRecord[], current: CmsRecord, stockFrom: number | undefined) {
  const copies = sent.filter((one) => isStoredCopy(collection, one, current)).reverse();
  if (collection.id !== "products") return copies[0];
  return copies.find(({ values }) => Number(values.inventory) === Number(current.values.inventory))
    ?? (sent.every(({ values }) => Number(values.inventory) === stockFrom) ? copies[0] : undefined);
}

/**
 * Sends the saves of one open item, and remembers those that got no answer. The API may have stored one,
 * and the next save then looks as if someone else got there first. This checks for that before it reports a conflict.
 */
export function createOwnSaves(data: Pick<CmsDataAdapter, "getRecord">) {
  let unanswered: CmsRecord[] = [];

  return {
    /** The item was read again, or another one opened. */
    forget() {
      unanswered = [];
    },
    async send(collection: CmsCollection, record: CmsRecord, expectedModifiedAt: string | undefined, options: {
      /** `earlier` is the save without an answer that this one follows, when the API turns out to have stored it. */
      save: (expectedModifiedAt?: string, earlier?: CmsRecord) => Promise<CmsRecord>;
      /** Whether the item is still open, as it was when this began. */
      isOpen: () => boolean;
      /** The count this item had when its edits began. */
      stockFrom?: number;
    }): Promise<CmsRecord> {
      const signedIn = editorGeneration();
      const attempt = async (modifiedAt?: string, earlier?: CmsRecord) => {
        try {
          const stored = await options.save(modifiedAt, earlier);
          if (options.isOpen()) unanswered = [];
          return stored;
        } catch (error) {
          const answered = isCmsError(error) && (error.code === "conflict" || error.code === "validation");
          if (!answered && options.isOpen()) unanswered.push(record);
          throw error;
        }
      };
      try {
        return await attempt(expectedModifiedAt);
      } catch (error) {
        const sent = unanswered.filter(({ id }) => id === record.id);
        if (!isCmsError(error) || error.code !== "conflict" || !sent.length) throw error;
        const current = await data.getRecord(collection.id, record.id);
        const earlier = storedSave(collection, sent, current, options.stockFrom);
        if (!earlier) throw error;
        // Whoever queued it, a save that takes it out again isn't sent without asking.
        if (current.publishStatus === "queued_to_publish" && record.publishStatus !== "queued_to_publish") throw error;
        // Someone else may have signed in by now.
        if (isEditorLocked() || signedIn !== editorGeneration()) throw error;
        return attempt(current.modifiedAt, earlier);
      }
    }
  };
}
