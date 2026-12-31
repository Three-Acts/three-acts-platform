import assert from "node:assert/strict";
import test from "node:test";
import { readVisitSource, visitSourceDetails, visitSourceText } from "./visit-source.js";

const read = (value: unknown) => readVisitSource(JSON.stringify(value));

test("what a website sends is reduced to short plain text", () => {
  assert.deepEqual(read({
    ads: [{ source: " face\u0000book\n", medium: "paid", campaign: "s".repeat(300), content: "ada@example.com", term: 4, day: "2026-13-45", after: -1, gclid: "click" }, { medium: "cpc" }, 7,
      { source: "google\u202Egpj", day: "2026-12-31", after: 1 }], referrer: "https://evil.example/path", pages: ["/a", "//evil.example", "https://evil.example", "/b?email=x", "/c#d", "/u/ada%40example.com", 3, "/zu/ukuxhumana"],
    skipped: -2, note: "extra"
  }), {
    ads: [{ source: "face book", medium: "paid", campaign: "s".repeat(100) }, { source: "googlegpj", day: "2026-12-31", after: 1 }], pages: ["/a", "/zu/ukuxhumana"]
  });
});

test("half a character never reaches the database, and whole ones survive the cut", () => {
  const { ads: [first] } = read({ ads: [{ source: "\ud83d", campaign: "x" }, { source: "😀".repeat(120), medium: "a\ud83db" }], pages: [] })!;
  assert.equal([...first!.source].length, 100);
  assert.equal(first!.medium, "ab");
  assert.doesNotMatch(JSON.stringify(first), /\\ud/);
});

test("anything unusable is null and never an error", () => {
  for (const input of [undefined, null, 7, "", "{", "null", "[]", "{}", '{"pages":{}}', '{"ads":[{"medium":"cpc"}]}', ["{}"], `{"pages":["/${"a".repeat(8_000)}"]}`]) {
    assert.equal(readVisitSource(input), null, String(input).slice(0, 40));
  }
});

test("a link inside a tag or a path never brings its query along", () => {
  const link = "https://x.example/?gclid=click";
  assert.equal(read({ ads: [{ source: link }], pages: ["/a%3Fgclid=click", "/b%23c", "/c%2540example.com", "/a%3fgclid=click"] }), null);
  assert.deepEqual(read({ ads: [{ source: "google", campaign: link, content: "x?gclid=click", term: "ready for summer? 50% off & more" }] }),
    { ads: [{ source: "google", term: "ready for summer? 50% off & more" }], pages: [] });
});

test("pages that are left out don't move the others to another ad", () => {
  assert.deepEqual(read({ ads: [{ source: "google", after: 2 }], pages: ["/@ada", "/menu", "/shop"] }), { ads: [{ source: "google", after: 1 }], pages: ["/menu", "/shop"] });
});

test("a referrer only counts without an ad", () => {
  const facebook = { source: "facebook" };
  assert.deepEqual(read({ ads: [facebook], referrer: "news.example", day: "2026-12-31", pages: [] }), { ads: [facebook], pages: [] });
  assert.deepEqual(read({ referrer: "news.example", day: "2026-12-31", pages: ["/"], skipped: 12 }), { ads: [], referrer: "news.example", day: "2026-12-31", pages: ["/"], skipped: 12 });
});

test("a table names up to three in order, and a spreadsheet every ad with its campaign", () => {
  const both = (value: unknown) => [visitSourceText(JSON.stringify(value)), visitSourceDetails(JSON.stringify(value))];
  const google = { source: "google", medium: "cpc" };
  assert.deepEqual(both({ ads: [{ source: "ig", medium: "paid_social", campaign: "summer-sale" }, { source: "constructor", medium: "email" }, google] }),
    ["Instagram ad → Constructor → Google ad", "Instagram ad (summer-sale), then Constructor, then Google ad"]);
  assert.deepEqual(both({ ads: [{ ...google, campaign: "spring" }, { ...google, campaign: "autumn" }] }), ["Google ad", "Google ad (spring), then Google ad (autumn)"]);
  assert.equal(visitSourceText(JSON.stringify({ ads: ["a", "a", "b", "c", "a"].map((source) => ({ source })) })), "A → 2 more → A");
  assert.equal(visitSourceText(JSON.stringify({ ads: [{ source: "ig", medium: "social" }] })), "Instagram link");
  assert.deepEqual(both({ referrer: "news.example" }), ["news.example", "news.example"]);
  assert.deepEqual(both({ pages: ["/"] }), ["Not known", "Not known"]);
  assert.deepEqual([visitSourceText(""), visitSourceDetails("")], ["", ""]);
});
