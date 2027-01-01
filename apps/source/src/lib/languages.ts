import { LANGUAGES, languageTag, readLanguageRules, usesCountry } from "@three-acts/sdk/content";
import { isLocalizable, localizeValues, readTranslations, TRANSLATIONS, type CmsCollection, type CmsField, type CmsRecord, type CmsRecordValue } from "../cms/types";

type Values = CmsRecord["values"];

/** The languages of a site. `original` is the one its items are written in, the others are translated from it. */
export type SiteLanguages = { original: string; others: readonly string[] };

/**
 * The languages chosen in Settings → Languages, as canonical tags. The API checked
 * them, so one that this browser doesn't know still belongs to the site.
 */
export function siteLanguages(settings: Values = {}): SiteLanguages {
  const original = languageTag(String(settings.locale ?? "")) ?? "en";
  const others = String(settings.languages ?? "").split(",").flatMap((tag) => languageTag(tag) ?? []);
  return { original, others: [...new Set(others)].filter((tag) => tag !== original) };
}

/**
 * The rules for who sees each language, once `languages` are the ones left. A
 * removed language keeps its rule for when it's added again, unless the rule
 * still needs a country: nobody could finish it any more, and it can't be saved.
 */
export function rulesFor(rules: CmsRecordValue | undefined, languages: readonly string[]): CmsRecordValue {
  const all = Object.entries(readLanguageRules(rules));
  const kept = all.filter(([language, { by, countries }]) => languages.includes(language) || !usesCountry(by) || countries.length);
  if (kept.length === all.length) return rules ?? "";
  return kept.length ? JSON.stringify(Object.fromEntries(kept)) : "";
}

const nameIn = (shown: string, tag: string) => new Intl.DisplayNames(shown, { type: "language", languageDisplay: "standard" }).of(tag) ?? tag;

/** Our own list names a language when the browser may not. The browser names one with a region, such as "Français (Canada)". */
function ownName(tag: string): string {
  if (LANGUAGES[tag]) return LANGUAGES[tag][0];
  const name = nameIn(tag, tag);
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}

/** A language's name in English, as the rest of Source is. */
export const englishName = (tag: string): string => LANGUAGES[tag]?.[1] ?? nameIn("en", tag);

/** A language's name in itself, such as "Français", as the website's own menu writes it. The region only tells two of the `offered` ones apart. */
export function languageName(tag: string, offered: readonly string[] = []): string {
  const { language } = new Intl.Locale(tag);
  const alone = offered.filter((other) => new Intl.Locale(other).language === language).length < 2;
  return ownName(alone ? language : tag);
}

/** A language to choose from a long list: in itself, then in English to find it by, such as "Français (Canada) · French (Canada)". */
export function languageLabel(tag: string): string {
  // A stored code that isn't one is shown as it is, so that someone can remove it.
  if (!languageTag(tag)) return tag;
  const [own, english] = [ownName(tag), englishName(tag)];
  return own === english ? own : `${own} · ${english}`;
}

/** The languages in a settings field. One that nobody recognises stays, because leaving it out here would remove it from the site at the next save. */
export function languagesIn(value: CmsRecordValue | undefined): string[] {
  return [...new Set(String(value ?? "").split(",").map((tag) => languageTag(tag) ?? tag.trim()).filter(Boolean))];
}

/** The address a language's pages start with: `/fr`. The original has none. */
export const languageFolder = (language: string) => language && `/${language.toLowerCase()}`;

/** Where one of the site's pages lives in a language: `/fr/about`. */
export const languagePath = (path: string, language: string) => (language && path === "/" ? languageFolder(language) : languageFolder(language) + path);

/** The page an address leads to, without its language. The inverse of `languagePath`. */
export function pagePath(path: string, language: string): string {
  const folder = languageFolder(language);
  return folder && (path === folder || path.startsWith(`${folder}/`)) ? path.slice(folder.length) || "/" : path;
}

/** Whether a collection's items can be translated. Orders, submissions and other data are the same in every language. */
export const isTranslatable = (collection: Pick<CmsCollection, "fields"> | undefined) => Boolean(collection?.fields.some(({ type }) => type === "translations"));

/** Where a change to a field belongs while `language` is shown: there, or in the original for a field that all languages share. */
export function fieldLanguage(collection: Pick<CmsCollection, "fields"> | undefined, key: string, language: string): string {
  return language && collection?.fields.some((field) => field.key === key && isLocalizable(field)) ? language : "";
}

/** A field as it is edited in `language`. An empty translation shows the original, so none is required. */
export const fieldIn = <T extends CmsField>(field: T, language: string): T => (language && isLocalizable(field) ? { ...field, required: false } : field);

type Localized = { language: string; shown: CmsRecord; own: CmsRecord };
const localized = new WeakMap<CmsRecord, Localized>();

function inOneLanguage(record: CmsRecord, language: string): Localized {
  const known = localized.get(record);
  if (known?.language === language) return known;
  const words = (values: Values): Values => readTranslations(values)[language] ?? {};
  const next = {
    language,
    shown: { ...record, values: localizeValues(record.values, language), liveValues: record.liveValues && localizeValues(record.liveValues, language) },
    own: { ...record, values: words(record.values), liveValues: record.liveValues && words(record.liveValues) }
  };
  localized.set(record, next);
  return next;
}

/** An item as a visitor reads it in `language`. The same object until the item or the language changes, so lists only render what did. */
export function inLanguage<T extends CmsRecord | null>(record: T, language: string): T {
  return record && language ? inOneLanguage(record, language).shown as T : record;
}

/** Only what an item says in `language` itself, without the original it falls back to. */
export function ownWords<T extends CmsRecord | null>(record: T, language: string): T {
  return record && language ? inOneLanguage(record, language).own as T : record;
}

/** An item's stored values after an edit made in `language`. A null puts a translated value back to the original. */
export function editValues(values: Values, edit: Values, language = ""): Values {
  if (!language) return { ...values, ...edit };
  const translations = readTranslations(values);
  const words = { ...translations[language], ...edit };
  const kept = Object.keys(words).filter((key) => words[key] !== null);
  if (kept.length) translations[language] = Object.fromEntries(kept.map((key) => [key, words[key]]));
  else delete translations[language];
  return { ...values, [TRANSLATIONS]: Object.keys(translations).length ? JSON.stringify(translations) : "" };
}

/** The API stores no blank translations. A field someone just cleared stays as it is, instead of filling with the original while they type. */
export function keepCleared(sent: Values, saved: CmsRecord): CmsRecord {
  let { values } = saved;
  for (const [language, words] of Object.entries(readTranslations(sent))) {
    const stored = readTranslations(values)[language] ?? {};
    const cleared = Object.entries(words).filter(([key, value]) => !String(value).trim() && !Object.hasOwn(stored, key));
    if (cleared.length) values = editValues(values, Object.fromEntries(cleared), language);
  }
  return values === saved.values ? saved : { ...saved, values };
}
