import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { localizeValues, readTranslations, translated, type CmsRecord } from "../../contracts/cms/index.js";
import { displayLocale, LANGUAGES, languageTag, toFaq, toSiteSettings } from "../../contracts/content/index.js";
import { CmsError, collectionRegistry, findAssetUses, hasPublishWorkflow, isLocalizable, resolveSavedStatus, validateTranslations } from "../../domains/cms-schema/index.js";
import { MemoryDataStore } from "./memory-store.js";
import { setDataStoreForTests } from "./resolve-store.js";
import { createRecord, importUpdates, listPublishedRecords, publishQueued, saveRecord, setPublishStatus } from "./service.js";
import { parseEditorialCollections } from "./site-registry.js";

const refused = (field: string, message?: RegExp) => (error: unknown) => {
  assert.ok(error instanceof CmsError && error.code === "validation", String(error));
  assert.equal((error.details as { field?: string }).field, field);
  if (message) assert.match(error.message, message);
  return true;
};

function store(t: TestContext) {
  setDataStoreForTests(new MemoryDataStore());
  t.after(() => setDataStoreForTests(undefined));
}

const collection = (id: string) => collectionRegistry.find((item) => item.id === id)!;
const translatable = (id: string) => collection(id).fields.filter(isLocalizable).map(({ key }) => key);
const image = (src: string) => JSON.stringify({ src });

test("site language settings validate full tags, preserve the locale spelling and order unique languages", async (t) => {
  store(t);
  for (const [value, tag] of [["zh_Hant_TW", "zh-Hant-TW"], ["zh-Hant-TW", "zh-Hant-TW"], ["en_US", "en-US"], ["en_ZA", "en-ZA"]]) {
    assert.equal(displayLocale(value), tag);
  }
  assert.equal(displayLocale("en__ZA"), undefined);
  assert.equal(displayLocale("zz-ZZ"), undefined);
  await assert.rejects(createRecord("site-settings", { locale: "en__ZA" }), refused("locale"));
  await assert.rejects(createRecord("site-settings", { languages: "zh_Hant_TW, zh-Hant-TW" }), refused("languages"));
  const settings = toSiteSettings(await createRecord("site-settings", { locale: "en_ZA", languages: "fr,zh_Hant_TW" }));
  assert.equal(settings.locale, "en_ZA");
  assert.deepEqual(settings.languages, ["fr", "zh-Hant-TW"]);
});

// Written, official and used on websites here. No browser knows them all.
const SOUTH_AFRICAN = ["af", "en", "nr", "nso", "ss", "st", "tn", "ts", "ve", "xh", "zu"];

test("a website can have any language on our own list, whatever the runtime knows", async (t) => {
  store(t);
  // As in Chrome, which has no dates, prices or names in most of them.
  for (const format of [Intl.DateTimeFormat, Intl.NumberFormat]) {
    t.mock.method(format, "supportedLocalesOf", (tags: string | string[]) => [tags].flat().filter((tag) => /^(af|en)\b/.test(tag)));
  }
  for (const tag of [...Object.keys(LANGUAGES), "xh-ZA", "mi"]) {
    assert.equal(languageTag(tag), tag, "our list uses standard spelling");
    assert.equal(displayLocale(tag), tag);
  }
  for (const tag of SOUTH_AFRICAN) assert.ok(LANGUAGES[tag], tag);

  const languages = SOUTH_AFRICAN.filter((tag) => tag !== "en");
  const saved = await createRecord("site-settings", {
    locale: "en_ZA", languages: languages.join(","), languageRules: '{"ts":{"by":"country","countries":["ZA"]}}'
  });
  assert.equal(saved.values.languages, languages.join(", "));
  assert.deepEqual(toSiteSettings(saved).languages, languages);
  assert.deepEqual(toSiteSettings(saved).languageRules.ts.countries, ["ZA"]);
  const saveSettings = (values: CmsRecord["values"]) => saveRecord("site-settings", saved.id, { ...saved, values: { ...saved.values, ...values } });
  for (const locale of SOUTH_AFRICAN) assert.equal((await saveSettings({ locale, languages: "" })).values.locale, locale);
  const faq = await createRecord("faqs", { question: "When?", translations: '{"ve":{"question":"Lini?"},"zu":{"question":"Nini?"}}' });
  assert.deepEqual(readTranslations(faq.values), { ve: { question: "Lini?" }, zu: { question: "Nini?" } });

  await assert.rejects(saveSettings({ languages: "zu, klingon" }), refused("languages", /“klingon” is not a supported/));
  await assert.rejects(saveSettings({ languageRules: '{"ts":{"by":"country"}}' }), refused("languageRules", /country for Tsonga/));
});

test("our own list leaves out no language that Node.js can write dates and prices in", () => {
  const letters = Array.from("abcdefghijklmnopqrstuvwxyz");
  const pairs = letters.flatMap((first) => letters.map((second) => first + second));
  const known = [...pairs, ...pairs.flatMap((pair) => letters.map((third) => pair + third))].map((code) => Intl.getCanonicalLocales(code)[0])
    .filter((tag) => Intl.DateTimeFormat.supportedLocalesOf(tag).length && Intl.NumberFormat.supportedLocalesOf(tag).length);
  assert.ok(known.length > 200, String(known.length));
  assert.deepEqual(known.filter((tag) => !displayLocale(tag)), []);
});

test("each language keeps a rule for who sees it, in one stored form", async (t) => {
  store(t);
  const save = async (languageRules: unknown) => createRecord("site-settings", {
    locale: "en_ZA", languages: "fr, de, ja", languageRules: typeof languageRules === "string" ? languageRules : JSON.stringify(languageRules)
  });
  for (const [rules, problem] of [
    ["{", /object with a rule/], ["[]", /object with a rule/], [{ fr: "browser" }, /Choose browser/], [{ klingon: { by: "never" } }, /Choose browser/],
    [{ fr: { by: "country" } }, /at least one country for French/], [{ fr: { by: "both", countries: [] } }, /at least one country/],
    [{ fr: { by: "either", countries: ["FR", "France"] } }, /“France” isn’t/], [{ fr: { by: "country", countries: ["F;"] } }, /two-letter/]
  ] as const) {
    await assert.rejects(save(rules), refused("languageRules", problem), JSON.stringify(rules));
  }
  const saved = await save({ fr: { by: "either", countries: ["fr", "UK", "FR"] }, de: { by: "browser", countries: ["DE"] }, ja: { by: "never", countries: ["JP"] }, it: { by: "never" } });
  assert.equal(saved.values.languageRules, '{"fr":{"by":"either","countries":["FR","GB"]},"ja":{"by":"never"},"it":{"by":"never"}}');
  assert.deepEqual(toSiteSettings(saved).languageRules, { fr: { by: "either", countries: ["FR", "GB"] }, ja: { by: "never", countries: [] } },
    "a rule for a language the site no longer has is ignored");
  const cleared = await saveRecord("site-settings", saved.id, { ...saved, values: { ...saved.values, languageRules: '{"de":{"by":"browser"}}' } });
  assert.equal(cleared.values.languageRules, "", "following the browser is the default");
  // Values that reached the database another way never reach a website's routes or scripts.
  const read = (raw: string) => toSiteSettings({ ...saved, values: { ...saved.values, languageRules: raw } }).languageRules;
  for (const raw of ["{", "[1]", '{"fr":null}', '{"fr":{"by":"always"}}']) assert.deepEqual(read(raw), {}, raw);
  assert.deepEqual(read('{"fr":{"by":"country","countries":["f$","FRA",7,"BE"]}}'), { fr: { by: "country", countries: ["BE"] } });
});

test("every published collection with words in it can be translated, and nothing else", () => {
  for (const item of collectionRegistry) {
    const has = item.fields.some(({ key }) => key === "translations");
    assert.equal(has, hasPublishWorkflow(item) && item.fields.some(isLocalizable), item.id);
  }
  assert.deepEqual(translatable("authors"), ["name", "role", "bio", "avatar"]);
  assert.deepEqual(translatable("page-settings"), [
    "metaTitle", "metaDescription", "ogTitle", "ogDescription", "ogImage", "searchTitle", "searchDescription", "searchImage", "schemaMarkup"
  ]);
  assert.deepEqual(translatable("site-settings"), ["siteName", "titleTemplate", "defaultMetaDescription", "defaultOgImage", "schemaMarkup"]);
  assert.ok(!["sku", "category", "price", "availability", "slug"].some((key) => translatable("products").includes(key)));

  const parse = (fields: unknown[]) => parseEditorialCollections(JSON.stringify([{ id: "custom-events", label: "Events", fields }]))[0];
  const own = parse([{ key: "startsAt", label: "Starts", type: "datetime" }, { key: "seats", label: "Seats", type: "number", localized: true }, { key: "code", label: "Code", type: "text", localized: false }]);
  assert.deepEqual(own.fields.map(({ key }) => key), ["title", "slug", "startsAt", "seats", "code", "translations"]);
  assert.deepEqual(own.fields.filter(isLocalizable).map(({ key }) => key), ["title", "seats"]);
  assert.deepEqual(parse([{ key: "translations", label: "Mine", type: "text" }]).fields.map(({ type }) => type), ["text", "slug", "text"], "a site's own field of that name keeps working");
  assert.equal(validateTranslations(own, { translations: '{"fr":{"seats":""},"de":{"seats":0}}' }), '{"de":{"seats":0}}', "an empty number falls back, and zero is a number");
  assert.throws(() => parse([{ key: "open", label: "Open", type: "boolean", localized: true }]), /localized/);
});

test("translations are checked by the rules of their own fields", async (t) => {
  store(t);
  const create = (translations: unknown, id = "products") =>
    createRecord(id, { translations: typeof translations === "string" ? translations : JSON.stringify(translations) });
  for (const broken of ["[1]", "{", '"fr"', '{"fr":"Bonjour"}', '{"fr":["Bonjour"],"de":{"title":"Hallo"}}']) {
    await assert.rejects(create(broken), refused("translations"), broken);
  }
  await assert.rejects(create({ klingon: { title: "x" } }), refused("translations", /supported language/));
  await assert.rejects(create({ "fr-CA": { title: "x" }, fr_CA: { title: "y" } }), refused("translations", /repeated language/));
  await assert.rejects(create({ fr: { price: 10 } }), refused("translations.fr.price", /same in every language/));
  await assert.rejects(create({ fr: { sku: "TA-1" } }), refused("translations.fr.sku"));
  await assert.rejects(create({ fr: { title: "a\0b" } }), refused("translations.fr.title", /^fr: Title/));
  assert.equal((await create({ fr: { retired: "x" } })).values.translations, "", "a field that no longer exists is dropped");
  await assert.rejects(create({ de: { productVideo: "javascript:alert(1)" } }), refused("translations.de.productVideo"));
  await assert.rejects(create({ fr: { schemaMarkup: "{not json" } }, "site-settings"), refused("translations.fr.schemaMarkup"));
  await assert.rejects(create(Object.fromEntries(
    ["fr", "de", "es", "it", "pt", "nl", "sv", "da", "nb", "fi", "pl", "cs", "sk", "hu", "ro", "bg", "el", "tr", "ru", "uk", "ar", "he", "hi", "bn", "ta",
      "te", "th", "vi", "id", "ms", "ja", "ko", "zh", "af", "sw", "ca", "eu", "gl", "hr", "sr", "sl"].map((tag) => [tag, { title: "x" }]))),
    refused("translations", /up to 40/));

  const saved = await create({ fr_CA: { description: " \n", title: "Tasse", images: "[]" }, de: { title: "" } });
  assert.equal(saved.values.translations, '{"fr-CA":{"title":"Tasse"}}', "an empty translation falls back to the original, so it isn't stored");
  const other = await saveRecord("products", saved.id, { ...saved, values: { title: "Mug" } });
  assert.equal(other.values.translations, saved.values.translations, "saving another field keeps them");
  const cleared = await saveRecord("products", saved.id, { ...other, values: { ...other.values, translations: "{}" } });
  assert.equal(cleared.values.translations, "");
});

test("a visitor's language uses its translation and falls back field by field", () => {
  const values = { title: "Mug", price: 12, translations: '{"fr":{"title":"Tasse"}}' };
  assert.deepEqual(localizeValues(values, "fr"), { ...values, title: "Tasse" });
  assert.equal(localizeValues(values, "de"), values);
  assert.equal(localizeValues(values, undefined), values);
  for (const translations of ["", "nonsense", "[]", "null", '{"fr":null}', undefined, 3]) assert.deepEqual(readTranslations({ translations }), {});
  assert.equal(({} as { polluted?: string }).polluted, undefined);
  localizeValues({ translations: '{"__proto__":{"polluted":"yes"}}' }, "__proto__");
  assert.equal(({} as { polluted?: string }).polluted, undefined);
});

test("an item can be read in a language once its main text is translated", () => {
  const read = (values: CmsRecord["values"]) => translated({ values }, "title", "body");
  const translations = '{"fr":{"title":"Tasse","body":"Bleue"},"de":{"title":"Tasse"},"es":{"image":"x"}}';
  assert.deepEqual(read({ title: "Mug", body: "Blue", translations }), { languages: ["fr"] });
  assert.deepEqual(read({ title: "Mug", body: "", translations }), { languages: ["fr", "de"] });
  assert.deepEqual(read({ title: "", body: "", translations }), {});
  assert.deepEqual(read({ title: "Mug" }), {});
});

test("languages are published together, and a new translation stays private until then", async (t) => {
  store(t);
  const live = async () => (await listPublishedRecords("faqs", {})).records;
  const french = (question: string) => JSON.stringify({ fr: { question, answer: "Aujourd’hui" } });
  const original = await createRecord("faqs", { question: "When?", answer: "Today", topic: "general", translations: french("Quand ?") });
  await setPublishStatus("faqs", [original.id], "queued_to_publish");
  await publishQueued("faqs");
  const [published] = await live();
  assert.deepEqual(toFaq({ ...published, values: localizeValues(published.values, "fr") }), {
    id: original.id, languages: ["fr"], question: "Quand ?", answer: "Aujourd’hui", topic: "general", sortOrder: 0
  });

  const draft = await saveRecord("faqs", original.id, { ...published, publishStatus: "draft", values: { ...published.values, translations: french("Secret ?") } });
  assert.equal(draft.publishStatus, "draft");
  assert.equal((await live())[0].values.translations, french("Quand ?"));
  const reverted = await saveRecord("faqs", original.id, { ...draft, values: published.values });
  assert.equal(reverted.publishStatus, "published");
});

test("the way translations were written down isn't a change to them", () => {
  const values = { question: "When?", translations: '{"fr":{"question":"Quand ?","answer":"Demain"}}' };
  const liveValues = { question: "When?", translations: '{"fr": {"answer": "Demain", "question": "Quand ?"}}' };
  const status = (translations: string) => resolveSavedStatus(collection("faqs"), { publishStatus: "published", liveValues }, "draft", { ...values, translations }).publishStatus;
  assert.equal(status(values.translations), "published");
  assert.equal(status('{"fr":{"question":"Quand ?"}}'), "draft");
});

test("a translated image is checked before it is published, and its file stays in use", async (t) => {
  store(t);
  const translations = (src: string) => JSON.stringify({ fr: { image: image(src) } });
  const category = await createRecord("product-categories", { name: "Mugs", slug: "mugs", translations: translations("photo.webp") });
  await assert.rejects(setPublishStatus("product-categories", [category.id], "queued_to_publish"), (error: unknown) => {
    const [record] = ((error as CmsError).details as { records: Array<{ fields: Array<{ field: string }> }> }).records;
    assert.equal(record.fields[0].field, "translations.fr.image");
    return true;
  });
  const url = "https://media.example.test/fr.webp";
  const record = { ...category, values: { ...category.values, translations: translations(url) }, liveValues: null } as CmsRecord;
  const [use, ...others] = findAssetUses(collection("product-categories"), [record], [url]);
  assert.deepEqual([use.fieldPath, use.fieldLabel, use.working, use.live, others.length], ["translations.fr.image", "fr › Image", true, false, 0]);
});

test("an imported update changes only the languages and texts its file has", async (t) => {
  store(t);
  const words = (record: CmsRecord) => ({ title: record.values.title, ...readTranslations(record.values) });
  const update = async (row: CmsRecord["values"]) => words((await importUpdates("products", "slug", [{ slug: "mug", ...row }])).records[0]);
  const json = JSON.stringify;
  // The site's own language is Afrikaans. English and Turkish are translations.
  await createRecord("products", { title: "Beker", slug: "mug", translations: json({ en: { title: "Mug", description: "Blue" }, tr: { title: "Kupa" } }) });
  assert.deepEqual(await update({ translations: json({ en: { description: "Red" } }) }), { title: "Beker", en: { title: "Mug", description: "Red" }, tr: { title: "Kupa" } });
  assert.deepEqual(await update({ title: "Koppie" }), { title: "Koppie", en: { title: "Mug", description: "Red" }, tr: { title: "Kupa" } });
  assert.deepEqual(await update({ translations: "" }), { title: "Koppie", en: { title: "Mug", description: "Red" }, tr: { title: "Kupa" } }, "an empty cell");
  assert.deepEqual(await update({ translations: "{}" }), { title: "Koppie", en: { title: "Mug", description: "Red" }, tr: { title: "Kupa" } }, "no languages");
  assert.deepEqual(await update({ translations: json({ fr_CA: { title: "Tasse" } }) }), { title: "Koppie", en: { title: "Mug", description: "Red" }, "fr-CA": { title: "Tasse" }, tr: { title: "Kupa" } });
  assert.deepEqual(await update({ translations: json({ fr_CA: { description: "Bleue" }, en: { description: "" }, tr: { title: "" } }) }),
    { title: "Koppie", en: { title: "Mug" }, "fr-CA": { title: "Tasse", description: "Bleue" } }, "a text the file empties");
  for (const broken of ["{", "[1]", '{"fr":"Tasse"}', '{"fr":"Tasse","en":{"title":"Cup"}}', "null", "0", "false", '""', '{"__proto__":{"title":"x"}}', json({ klingon: { title: "x" } }), json({ fr_CA: { title: "A" }, "fr-CA": { title: "B" } })]) {
    await assert.rejects(update({ translations: broken }), /^CmsError: Import row 1:/, broken);
  }
  // Two rows for one item each add their language.
  const { records: [both] } = await importUpdates("products", "slug", [
    { slug: "mug", translations: json({ de: { title: "Tasse" } }) }, { slug: "mug", translations: json({ es: { title: "Taza" } }) }
  ]);
  assert.deepEqual(Object.keys(readTranslations(both.values)), ["de", "en", "es", "fr-CA"]);
});
