import { displayLocale } from "../../contracts/content/index.js";
import { isLocalizable, TRANSLATIONS } from "../../contracts/cms/index.js";
import { hasPublishWorkflow } from "./columns.js";
import { CmsError } from "./errors.js";
import type { CmsCollection, PrimitiveField } from "./types.js";

/** Every language is a build of the whole website. */
const MAX_SITE_LANGUAGES = 10;

function invalid(field: string, message: string): never {
  throw new CmsError("validation", message, { details: { field } });
}

export function validateLanguages(field: PrimitiveField, text: string): string {
  if (!text.trim()) return "";
  const tags = field.format === "locale-list" ? text.split(",") : [text];
  const languages = new Set<string>();
  if (tags.length > MAX_SITE_LANGUAGES) invalid(field.key, `Choose up to ${MAX_SITE_LANGUAGES} other languages.`);
  for (const value of tags) {
    const tag = displayLocale(value);
    if (!tag || tag.length > 255) invalid(field.key, `Enter a supported language code for ${field.label}, such as en_ZA or zh-Hant-TW.`);
    if (languages.has(tag)) invalid(field.key, `Remove the repeated language ${tag}.`);
    languages.add(tag);
  }
  // Preserve existing site settings on unrelated saves. Translation keys are canonical.
  return field.key === "locale" ? text.trim() : [...languages].join(", ");
}

/**
 * Every published collection with words or media in it can be translated, so no
 * collection declares its own translations. The field holds them all, which
 * keeps the languages of an item together when it is published or restored.
 */
export function withTranslations(collection: CmsCollection): CmsCollection {
  if (!hasPublishWorkflow(collection) || !collection.fields.some(isLocalizable)) return collection;
  // A website's own collection may already use this name. It keeps its field.
  if (collection.fields.some(({ key }) => key === TRANSLATIONS)) return collection;
  return { ...collection, fields: [...collection.fields, { key: TRANSLATIONS, label: "Translations", type: "translations" }] };
}
