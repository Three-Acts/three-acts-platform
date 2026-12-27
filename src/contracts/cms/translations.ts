import type { CmsRecord } from "./contracts.js";

/**
 * The reserved value that holds a record in the site's other languages, as
 * `{"fr":{"title":"…"}}`. It travels with the record through saving,
 * publishing, history and restore, so every language goes live together.
 */
export const TRANSLATIONS = "translations";

type Values = CmsRecord["values"];
export type Translations = Record<string, Values>;

/** The parts of a field definition that decide whether it is translated. */
type FieldRules = {
  type: string;
  localized?: boolean;
  unique?: boolean;
  readOnly?: boolean;
  computed?: unknown;
  reference?: unknown;
  format?: string;
};

const localizableTypes = new Set(["text", "textarea", "image", "image-gallery", "video", "file", "link", "object"]);
/** One value for every language, unless the field asks for more. */
const optionalTypes = new Set(["number", "select", "datetime"]);
const sharedFormats = new Set(["json", "locale", "locale-list", "language-rules"]);

/** Words and media differ by language. A number, choice or date can. Addresses and links between records never do. */
export function isLocalizable(field: FieldRules): boolean {
  if (field.unique || field.readOnly || field.computed || field.reference || sharedFormats.has(field.format ?? "")) return false;
  return localizableTypes.has(field.type) ? field.localized !== false : field.localized === true && optionalTypes.has(field.type);
}

/** Reads stored translations. Anything unreadable counts as not translated. */
export function readTranslations(values: Values): Translations {
  const raw = values[TRANSLATIONS];
  if (typeof raw !== "string" || !raw.startsWith("{")) return {};
  try {
    const languages = Object.entries(JSON.parse(raw) as Record<string, unknown>);
    return Object.fromEntries(languages.filter((entry): entry is [string, Values] =>
      Boolean(entry[1]) && typeof entry[1] === "object" && !Array.isArray(entry[1])));
  } catch {
    return {};
  }
}

/** The languages this item can be read in, besides the site's own. Absent when there are none. */
export type Translated = { languages?: string[] };

/**
 * An item is readable in a language once all of its `main` text is translated.
 * A translated caption alone would offer visitors a page they can't read.
 */
export function translated({ values }: Pick<CmsRecord, "values">, ...main: string[]): Translated {
  const written = main.filter((key) => values[key]);
  if (!written.length) return {};
  const languages = Object.entries(readTranslations(values)).filter(([, words]) => written.every((key) => words[key])).map(([language]) => language);
  return languages.length ? { languages } : {};
}

/** The values a visitor reads in `language`. Whatever isn't translated keeps the original. */
export function localizeValues(values: Values, language: string | undefined): Values {
  const translations = readTranslations(values);
  return language && Object.hasOwn(translations, language) ? { ...values, ...translations[language] } : values;
}
