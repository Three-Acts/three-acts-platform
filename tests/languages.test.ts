import assert from "node:assert/strict";
import { test } from "node:test";
import { mockCmsBackend } from "../src/cms/mock-adapter.ts";
import { readTranslations, type CmsRecord, type CmsStorageAdapter } from "../src/cms/types.ts";
import { countryOptions } from "../src/lib/countries.ts";
import { editValues, inLanguage, keepCleared, languageLabel, languageName, languagePath, ownWords, pagePath, siteLanguages } from "../src/lib/languages.ts";
import { createWorkspaceController } from "../src/workspace/controller.ts";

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

test("everything follows the chosen language, and every language of an item is published together", async () => {
  const controller = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  const { collections, languages, session } = controller.actions;
  const view = () => controller.views.session(controller.store.get());
  const settled = () => new Promise((resolve) => setTimeout(resolve, 400));
  collections.load();
  await settled();
  await languages.load();
  assert.deepEqual(controller.store.get().languages.others, ["fr"]);

  const { records } = await data.listRecords("faqs", { publishStatus: "published" });
  const faq = records.find(({ values }) => !readTranslations(values).fr)!;
  collections.select("faqs");
  session.select(faq.id);
  session.load("faqs", faq.id);
  await settled();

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
