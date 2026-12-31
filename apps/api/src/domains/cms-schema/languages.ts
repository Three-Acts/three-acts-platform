import { displayLocale, LANGUAGE_RULES, usesCountry, type LanguageRule } from "../../contracts/content/index.js";
import { isLocalizable, readTranslations, TRANSLATIONS } from "../../contracts/cms/index.js";
import { hasPublishWorkflow } from "./columns.js";
import { CmsError } from "./errors.js";
import type { CmsCollection, CmsRecord, CmsRecordValue, PrimitiveField } from "./types.js";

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

const countryNames = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const languageNames = new Intl.DisplayNames("en", { type: "language" });

/** The code a visitor's country arrives as: UK is GB. */
function countryCode(input: unknown): string | undefined {
  const code = typeof input === "string" && /^[a-z]{2}$/i.test(input.trim()) && new Intl.Locale(`und-${input.trim()}`).region;
  return code && countryNames.of(code) ? code : undefined;
}

/** Stores each language's rule in one form, so an unchanged choice never reads as a change. */
export function validateLanguageRules(field: PrimitiveField, text: string): string {
  if (!text.trim()) return "";
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    input = undefined;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid(field.key, `${field.label} must be an object with a rule for each language.`);
  const rules = new Map<string, LanguageRule | { by: LanguageRule["by"] }>();
  for (const [key, value] of Object.entries(input)) {
    const language = displayLocale(key);
    const rule = value as { by?: unknown; countries?: unknown } | null;
    const by = LANGUAGE_RULES.find((name) => name === rule?.by);
    if (!language || !by) invalid(field.key, `Choose ${LANGUAGE_RULES.join(", ")} for ${key}.`);
    if (by === "browser") continue;
    if (!usesCountry(by)) {
      rules.set(language, { by });
      continue;
    }
    const listed: unknown[] = Array.isArray(rule?.countries) ? rule.countries : [];
    if (!listed.length) invalid(field.key, `Choose at least one country for ${languageNames.of(language)}.`);
    const countries = listed.map((code) => countryCode(code) ?? invalid(field.key, `“${code}” isn’t a two-letter country code, such as FR.`));
    rules.set(language, { by, countries: [...new Set(countries)] });
  }
  return rules.size ? JSON.stringify(Object.fromEntries(rules)) : "";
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

/**
 * What an imported update leaves an item's translations as. A row holds only the
 * languages its file has, so a language or field it leaves out stays as it is. An
 * empty text removes that one translation. Unreadable text is left for validation to refuse.
 */
export function addTranslations(collection: CmsCollection, stored: CmsRecord["values"], imported: CmsRecordValue): CmsRecordValue {
  if (!collection.fields.some(({ key, type }) => key === TRANSLATIONS && type === "translations")) return imported;
  if (!String(imported ?? "").trim()) return stored[TRANSLATIONS];
  const added = readTranslations({ [TRANSLATIONS]: imported });
  let given: unknown;
  try { given = JSON.parse(String(imported)); } catch { return imported; }
  if (!given || Object.keys(given).length !== Object.keys(added).length) return imported;
  const names = Object.keys(added).map((name) => displayLocale(name));
  if (names.includes(undefined) || new Set(names).size < names.length) return imported;
  const result = readTranslations(stored);
  for (const [name, words] of Object.entries(added)) {
    const language = displayLocale(name)!;
    result[language] = { ...result[language], ...words };
  }
  return JSON.stringify(result);
}
