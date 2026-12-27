import { readTranslations, type CmsCollectionSummary, type CmsRecord } from "../../cms/types";
import { isTranslatable } from "../../lib/languages";
import { useLanguages } from "../../workspace";

/** "EN" before a title that isn't translated yet, so a list in another language shows what is left to do. */
export function OriginalMark({ collection, record }: { collection: CmsCollectionSummary; record: CmsRecord }) {
  const { current, nameOf, original } = useLanguages();
  if (!current || !collection.titleField || !isTranslatable(collection) || readTranslations(record.values)[current]?.[collection.titleField]) return null;
  return (
    <span className="mr-2 inline-block rounded-cms-sm bg-cms-raised px-1 text-micro font-medium uppercase text-cms-muted" title={`Not translated yet. This is the ${nameOf("")} title.`}>
      {new Intl.Locale(original).language}
    </span>
  );
}
