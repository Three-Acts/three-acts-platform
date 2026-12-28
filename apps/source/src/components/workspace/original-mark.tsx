import { isLocalizable, isReadOnlyField, type CmsCollectionSummary, type CmsRecord } from "../../cms/types";
import { isTranslatable, ownWords } from "../../lib/languages";
import { useLanguages } from "../../workspace";

const isEmpty = (value: unknown) => ["", "[]"].includes(String(value ?? "").trim());

/** "EN" before an item that still shows some of the original, so a list in another language shows what is left to do. */
export function OriginalMark({ collection, record }: { collection: CmsCollectionSummary; record: CmsRecord }) {
  const { current, nameOf, original } = useLanguages();
  if (!current || !collection.titleField || !isTranslatable(collection)) return null;
  const own = ownWords(record, current).values;
  const missing = collection.fields.filter((field) =>
    isLocalizable(field) && !isReadOnlyField(field) && isEmpty(own[field.key]) && !isEmpty(record.values[field.key]));
  if (!missing.length) return null;
  return (
    <span className="mr-2 inline-block rounded-cms-sm bg-cms-raised px-1 text-micro font-medium uppercase text-cms-muted" title={isEmpty(own[collection.titleField]) ? `Not translated yet. This is the ${nameOf("")} title.` : `${missing.length} ${missing.length === 1 ? "field is" : "fields are"} still in ${nameOf("")}.`}>
      {new Intl.Locale(original).language}
    </span>
  );
}
