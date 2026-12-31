import assert from "node:assert/strict";
import { test } from "node:test";
import { mockCmsBackend } from "../src/cms/mock-adapter.ts";
import { readTranslations, type CmsRecord, type CmsStorageAdapter } from "../src/cms/types.ts";
import { languageCode } from "../src/components/analytics/codes.ts";
import { countryOptions } from "../src/lib/countries.ts";
import { editValues, englishName, inLanguage, keepCleared, languageLabel, languageName, languagePath, languagesIn, ownWords, pagePath, rulesFor, siteLanguages } from "../src/lib/languages.ts";
import { createWorkspaceController } from "../src/workspace/controller.ts";
import { namedFieldErrors } from "../src/workspace/record-session.ts";

Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout: globalThis.setTimeout.bind(globalThis) } });
const { data } = mockCmsBackend;
const record = (values: CmsRecord["values"]): CmsRecord => ({ id: "r1", publishStatus: "draft", createdAt: "c", modifiedAt: "m", values, liveValues: null });

test("the site's languages come from its settings, each once and never the original again", () => {
  assert.deepEqual(siteLanguages({ locale: "en_ZA", languages: "fr, pt-br, FR, en-ZA, ???" }), { original: "en-ZA", others: ["fr", "pt-BR"] });
  assert.deepEqual(siteLanguages(), { original: "en", others: [] });
});

test("languages go by their own name, with a region only to tell two apart", () => {
  assert.equal(languageName("fr-CA"), "Français");
  assert.equal(languageName("fr-CA", ["fr", "fr-CA"]), "Français (Canada)");
  assert.equal(languageLabel("pt-BR"), "Português (Brasil) · Portuguese (Brazil)");
  assert.equal(languageLabel("en"), "English");
});

test("a language the browser doesn't know stays on the site, with a name", (t) => {
  // As in Chrome, which has no dates or prices in most of South Africa's languages, and falls back to its own for their names.
  for (const format of [Intl.DateTimeFormat, Intl.NumberFormat]) {
    t.mock.method(format, "supportedLocalesOf", (tags: string | string[]) => [tags].flat().filter((tag) => /^(af|en|fr)\b/.test(tag)));
  }
  t.mock.method(Intl.DisplayNames.prototype, "of", (code: string) => code);

  const languages = "af, nr, nso, ss, st, tn, ts, ve, xh, zu";
  assert.deepEqual(siteLanguages({ locale: "en", languages }), { original: "en", others: languages.split(", ") });
  assert.equal(siteLanguages({ locale: "zu" }).original, "zu");
  assert.equal(languagesIn(`${languages}, fr`).join(", "), `${languages}, fr`, "adding one keeps the rest");
  assert.deepEqual(languagesIn("zu, en__ZA, qaa, FR, fr,"), ["zu", "en__ZA", "qaa", "fr"], "nor does one that nobody knows disappear");
  assert.equal(languageLabel("en__ZA"), "en__ZA");
  assert.deepEqual(["nr", "nso", "ss", "st", "tn", "ts", "ve", "xh", "zu"].map(languageLabel), [
    "isiNdebele · South Ndebele", "Sepedi · Northern Sotho", "siSwati · Swati", "Sesotho · Southern Sotho", "Setswana · Tswana",
    "Xitsonga · Tsonga", "Tshivenḓa · Venda", "isiXhosa · Xhosa", "isiZulu · Zulu"
  ]);
  assert.equal(languageName("zu", ["en", "zu"]), "isiZulu");
  assert.equal(englishName("ts"), "Tsonga");
  assert.equal(languagePath("/about", "xh"), "/xh/about");
  assert.equal(languageCode("Xhosa"), "XH");
});

test("a page has one address per language, and leads back to the same page", () => {
  for (const [path, french] of [["/", "/fr"], ["/about", "/fr/about"], ["/blog/fr", "/fr/blog/fr"]]) {
    assert.equal(languagePath(path, "fr"), french);
    assert.equal(pagePath(french, "fr"), path);
    assert.equal(languagePath(path, ""), path);
  }
  assert.equal(languagePath("/about", "pt-BR"), "/pt-br/about");
  assert.equal(pagePath("/france", "fr"), "/france");
});

test("an edit in one language leaves the others alone, and a cleared one stays empty to write in", () => {
  const original = { title: "Hello", excerpt: "Short" };
  const french = editValues(original, { title: "Bonjour" }, "fr");
  const both = editValues(french, { title: "Hallo" }, "de");
  assert.deepEqual(readTranslations(both), { fr: { title: "Bonjour" }, de: { title: "Hallo" } });
  assert.equal(both.title, "Hello");
  assert.deepEqual(inLanguage(record(both), "fr").values, { ...both, title: "Bonjour" });
  assert.deepEqual(ownWords(record(both), "fr").values, { title: "Bonjour" });
  const item = record(both);
  assert.equal(inLanguage(item, ""), item);
  assert.equal(inLanguage(item, "fr"), inLanguage(item, "fr"), "lists only render what changed");
  assert.deepEqual(readTranslations(editValues(both, { title: null }, "fr")), { de: { title: "Hallo" } });
  assert.equal(editValues(french, { title: null }, "fr").translations, "");

  // The API drops an empty translation. The field stays empty while someone is about to write in it.
  const cleared = editValues(french, { title: "" }, "fr");
  const saved = record({ ...original, translations: "" });
  assert.deepEqual(readTranslations(keepCleared(cleared, saved).values), { fr: { title: "" } });
  assert.deepEqual(readTranslations(keepCleared(editValues(french, { title: " " }, "fr"), saved).values), { fr: { title: " " } });
  assert.equal(keepCleared(french, record(french)).values, french);
});

test("one list of countries, by name, without areas or old codes", () => {
  const options = countryOptions();
  const codes = options.map(({ value }) => value);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.length > 240 && codes.length < 255, String(codes.length));
  for (const code of ["FR", "GB", "ZA", "XK"]) assert.ok(codes.includes(code), code);
  for (const code of ["UK", "EU", "ZZ", "AC"]) assert.ok(!codes.includes(code), code);
  assert.deepEqual(options.map(({ label }) => label), options.map(({ label }) => label).sort((a, b) => a.localeCompare(b)));
});

test("settings refuse a language or a rule that can't work, and say which", async () => {
  const [settings] = (await data.listRecords("site-settings", { limit: 1 })).records;
  const save = (values: CmsRecord["values"]) => data.saveRecord("site-settings", { ...settings, values: { ...settings.values, ...values } });
  await assert.rejects(save({ locale: "zh__TW" }), /supported language code/);
  await assert.rejects(save({ languageRules: '{"fr":{"by":"country","countries":[]}}' }), /at least one country for French/);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

/** A site in English and French, with an FAQ open that isn't translated yet. */
async function openFaq(backend = data) {
  const controller = createWorkspaceController({ data: backend, storage: {} as CmsStorageAdapter });
  const { collections, languages, list, session } = controller.actions;
  collections.load();
  await settled();
  await languages.load();
  const { records } = await data.listRecords("faqs", { publishStatus: "published" });
  const faq = records.find(({ values }) => !readTranslations(values).fr)!;
  collections.select("faqs");
  list.load("faqs");
  session.select(faq.id);
  session.load("faqs", faq.id);
  await settled();
  return { controller, faq, languages, session, view: () => controller.views.session(controller.store.get()) };
}

test("everything follows the chosen language, and every language of an item is published together", async () => {
  const { controller, faq, languages, session, view } = await openFaq();
  assert.deepEqual(controller.store.get().languages.others, ["fr"]);

  languages.select("xx");
  assert.equal(view().language, "", "a language the site doesn't have is ignored");
  languages.select("fr");
  assert.equal(view().language, "fr");
  assert.equal(view().record!.values.question, faq.values.question, "the original shows until it's translated");
  assert.equal(view().own!.values.question, undefined);

  session.updateValue("question", "Quand ?");
  assert.equal(view().stored!.values.question, faq.values.question);
  assert.equal(view().record!.values.question, "Quand ?");
  languages.select("");
  assert.equal(view().record!.values.question, faq.values.question);
  await session.save();
  await settled();

  const stored = await data.getRecord("faqs", faq.id);
  assert.deepEqual(readTranslations(stored.values).fr, { question: "Quand ?" });
  assert.equal(readTranslations(stored.liveValues!).fr, undefined, "the live site waits for a publish");
  await data.setPublishStatus("faqs", [faq.id], "queued_to_publish");
  await data.publishQueued("faqs");
  assert.deepEqual(readTranslations((await data.getRecord("faqs", faq.id)).liveValues!).fr, { question: "Quand ?" });
});

test("switching language loses neither an upload nor what was typed while saving", async () => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const { controller, faq, languages, session, view } = await openFaq({
    ...data,
    saveRecord: async (...args) => {
      await released;
      return data.saveRecord(...args);
    }
  });
  const upload = async (meanwhile: () => void) => {
    let finish!: (value: string) => void;
    const uploading = session.trackUpload("answer", '"plan.pdf"', () => new Promise<string>((resolve) => { finish = resolve; }));
    meanwhile();
    finish("Avec le plan");
    await uploading;
  };
  languages.select("fr");
  await upload(() => languages.select(""));
  assert.equal(view().record!.values.answer, faq.values.answer, "the original is as it was");
  languages.select("fr");
  assert.equal(view().own!.values.answer, "Avec le plan", "the file is in the language it was added in");

  await upload(() => session.updateValue("answer", "Autre chose"));
  assert.equal(view().own!.values.answer, "Autre chose", "newer words stay");
  assert.match(controller.store.get().error ?? "", /plan\.pdf.*wasn’t added/);

  const saving = session.save();
  languages.select("");
  session.updateValue("question", "Typed in English");
  release();
  await saving;
  await session.save();
  assert.equal(view().stored!.values.question, "Typed in English");
  languages.select("fr");
  assert.equal(view().own!.values.answer, "Autre chose");
});

test("an item whose French title was emptied goes by its original one, and a copy of it opens in the original", async () => {
  const { controller, faq, languages, session, view } = await openFaq();
  const listed = () => controller.store.get().list.records.find(({ id }) => id === faq.id)!;
  languages.select("fr");
  session.updateValue("question", "Quand ?");
  await session.save();
  assert.equal(readTranslations(listed().values).fr.question, "Quand ?");
  session.updateValue("question", "");
  await session.save();
  assert.equal(view().record!.values.question, "", "the field stays empty to write in");
  assert.equal(inLanguage(listed(), "fr").values.question, listed().values.question);

  await session.duplicate();
  assert.equal(view().language, "");
  assert.match(String(view().record!.values.question), / \(copy\)$/);
  assert.deepEqual(controller.store.get().notice, { title: "Now in English", description: "Name the copy here first. Its translations were copied too." });
});

test("a refused item names the field, and the language it's in", () => {
  const collection = { fields: [{ key: "title", label: "Title", type: "text" as const }] };
  assert.deepEqual(namedFieldErrors(collection, [
    { field: "translations.fr.title", message: "fr: Title is too long" }, { field: "title", message: "Title is required." }, { field: "gone", message: "No." }, null
  ]), [{ field: "title", message: "Title is too long.", language: "fr" }, { field: "title", message: "Title is required." }]);
  assert.deepEqual(namedFieldErrors(collection, "nothing"), []);
});

test("a removed language keeps its rule, unless nobody could finish it any more", () => {
  const rules = JSON.stringify({ fr: { by: "country", countries: ["FR"] }, de: { by: "country", countries: [] }, ja: { by: "never" } });
  assert.equal(rulesFor(rules, ["fr", "de", "ja"]), rules, "nothing was removed");
  assert.deepEqual(Object.keys(JSON.parse(String(rulesFor(rules, [])))), ["fr", "ja"]);
  assert.equal(rulesFor('{"de":{"by":"both"}}', ["fr"]), "");
  assert.equal(rulesFor(undefined, ["fr"]), "");
});
