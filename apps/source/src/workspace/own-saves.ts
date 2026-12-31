import { editorGeneration, isEditorLocked } from "../auth/editor-lock";
import { comparableFieldValue, isCmsError, isReadOnlyField, shownStatus, validateFieldValue, validateTranslations, type CmsCollection, type CmsDataAdapter, type CmsField, type CmsRecord } from "../cms/types";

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
  (sent.publishStatus === stored.publishStatus || (sent.publishStatus === "not_published" && shownStatus(collection.id, stored) === "queued_to_unpublish") || [sent, stored].every(({ publishStatus }) => publishStatus === "draft" || publishStatus === "published")) &&
  collection.fields.every((field) => isReadOnlyField(field) ||
    comparableFieldValue(field, storedValue(collection, field, sent.values, stored.values)) === comparableFieldValue(field, stored.values[field.key]));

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
      save: (expectedModifiedAt?: string) => Promise<CmsRecord>;
      /** Whether the item is still open, as it was when this began. */
      isOpen: () => boolean;
      /** A product's count when its edits began. */
      stockFrom?: number;
    }): Promise<CmsRecord> {
      const signedIn = editorGeneration();
      const attempt = async (modifiedAt?: string) => {
        try {
          const stored = await options.save(modifiedAt);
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
        if (!sent.some((earlier) => isStoredCopy(collection, earlier, current))) throw error;
        // Units sell all the time, so the count can't show whether a restock without an answer was stored. A person has to look.
        if (options.stockFrom !== undefined && sent.some(({ values }) => Number(values.inventory) !== options.stockFrom)) throw error;
        // Whoever queued it, a save that takes it out again isn't sent without asking.
        if (shownStatus(collection.id, current) === "queued_to_publish" && record.publishStatus !== "queued_to_publish") throw error;
        // Someone else may have signed in by now.
        if (isEditorLocked() || signedIn !== editorGeneration()) throw error;
        return attempt(current.modifiedAt);
      }
    }
  };
}
