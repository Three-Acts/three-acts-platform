import { isLocalizable, isReadOnlyField, type CmsCollectionSummary, type CmsRecord } from "../../cms/types";
import { cn } from "../../lib/class-names";
import { isTranslatable, ownWords } from "../../lib/languages";
import { useLanguages } from "../../workspace";

const isEmpty = (value: unknown) => ["", "[]"].includes(String(value ?? "").trim());

/**
 * "EN" before an item that still shows some of the original, so a list in another language shows what is
 * left to do: filled when that's the title, an outline when it's only other fields.
 */
export function OriginalMark({ collection, record }: { collection: CmsCollectionSummary; record: CmsRecord }) {
  const { current, nameOf, original } = useLanguages();
  if (!current || !collection.titleField || !isTranslatable(collection)) return null;
  const own = ownWords(record, current).values;
  const missing = collection.fields.filter((field) =>
    isLocalizable(field) && !isReadOnlyField(field) && isEmpty(own[field.key]) && !isEmpty(record.values[field.key]));
  if (!missing.length) return null;
  const started = !isEmpty(own[collection.titleField]);
  const meaning = started ? `${missing.length} ${missing.length === 1 ? "field is" : "fields are"} still in ${nameOf("")}.` : `Not translated yet. This is the ${nameOf("")} title.`;
  return (
    <>
      <span aria-hidden="true" className={cn("mr-2 inline-block rounded-cms-sm px-1 text-micro font-medium uppercase text-cms-muted inset-ring", started ? "inset-ring-cms-line-strong" : "bg-cms-raised inset-ring-transparent")} title={meaning}>
        {new Intl.Locale(original).language}
      </span>
      <span className="sr-only">{started ? `${missing.length} ${missing.length === 1 ? "field" : "fields"} to translate: ` : "Not translated: "}</span>
    </>
  );
}
