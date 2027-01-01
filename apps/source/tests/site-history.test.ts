import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiRequestError } from "@three-acts/sdk";
import { mockCmsBackend, mockSiteHistory, mockVersionHistory } from "../src/cms/mock-adapter.ts";
import { liveRevision, restSiteHistory, type PublishedVersion, type PublishEvent } from "../src/cms/site-history.ts";
import { contentFailure, historyFailure, notOnThisSite } from "../src/components/site-content/content-errors.ts";

// No website to build, so a publish is live at once.
Object.assign(globalThis, { window: globalThis, sessionStorage: { getItem: (key: string) => key === "three-acts:mock-deploy" ? "unconfigured" : null } });
const { data } = mockCmsBackend;
const newest = async () => (await mockSiteHistory.versions(0, 1))[0];

test("the sample history has every kind of version, newest first, a page at a time", async () => {
  const versions = await mockSiteHistory.versions(0, 25);
  assert.deepEqual(new Set(versions.map(({ event }) => event)), new Set(["production", "staging", "scheduled", "automatic"]));
  assert.deepEqual(versions.map(({ publishedAt }) => publishedAt), versions.map(({ publishedAt }) => publishedAt).sort().reverse());
  assert.deepEqual(versions.filter(({ event }) => event === "automatic").map(({ actor }) => actor), [null, null]);
  assert.deepEqual((await mockSiteHistory.versions(4, 3)).map(({ revision }) => revision), versions.slice(4, 7).map(({ revision }) => revision));
});

test("restoring queues the version, and the next publish makes it live", async () => {
  const before = await mockSiteHistory.versions(0, 25);
  const oldest = before.at(-1)!;
  const [article] = (await data.listRecords("articles", {})).records.filter(({ liveValues }) => liveValues);
  const products = await data.listRecords("products", {});
  const rules = await data.listRecords("redirect-rules", {});
  const { id } = await data.createRecord("testimonials", { customerName: "Added since", quote: "New" });
  const { publishStatus } = await data.getRecord("testimonials", id);

  await assert.rejects(mockSiteHistory.restore(oldest.revision, "stale", []), { code: "conflict" });
  await assert.rejects(mockSiteHistory.planRestore("nope", before[0].revision), { code: "not_found" });
  const plan = await mockSiteHistory.planRestore(oldest.revision, before[0].revision);
  assert.ok(plan.changing.some((item) => item.id === article.id));
  assert.deepEqual(plan.missing.map(({ id, was }) => [id, was]), [["testimonial-since-deleted", "deleted"]]);
  assert.deepEqual(await data.getRecord("articles", article.id), article, "asking changes nothing");

  await mockSiteHistory.restore(oldest.revision, before[0].revision, plan.missing);
  assert.deepEqual(await mockSiteHistory.versions(0, 25), before, "nothing went live");
  const waiting = await data.getRecord("articles", article.id);
  assert.deepEqual([waiting.publishStatus, waiting.liveValues], ["queued_to_publish", article.liveValues]);
  assert.match(String(waiting.values.title), /\(first version\)$/);
  assert.equal((await data.getRecord("testimonials", "testimonial-since-deleted")).publishStatus, "queued_to_publish");
  assert.equal((await data.getRecord("testimonials", id)).publishStatus, publishStatus, "a draft nobody published stays one");
  assert.deepEqual(await data.listRecords("products", {}), products, "the shop isn’t part of it");
  assert.deepEqual(await data.listRecords("redirect-rules", {}), rules, "nor are redirects");
  await data.publishQueued();
  assert.match(String((await data.getRecord("articles", article.id)).liveValues?.title), /\(first version\)$/);
});

test("an item published since then comes off at the publish, and one unpublished since stays off unless it is asked back", async () => {
  const target = await newest();
  const { id } = await data.createRecord("testimonials", { customerName: "Published since", quote: "New" });
  const [other] = (await data.listRecords("testimonials", {})).records.filter(({ publishStatus }) => publishStatus === "published");
  await data.setPublishStatus("testimonials", [id], "queued_to_publish");
  await data.setPublishStatus("testimonials", [other.id], "not_published");
  await data.publishQueued();
  const plan = await mockSiteHistory.restore(target.revision, (await newest()).revision, []);
  assert.deepEqual([plan.leaving.map((item) => item.id), plan.missing.map((item) => item.id)], [[id], [other.id]]);
  assert.equal((await data.getRecord("testimonials", id)).publishStatus, "queued_to_unpublish");
  assert.equal((await data.getRecord("testimonials", other.id)).publishStatus, "not_published");
  await data.publishQueued();
  const record = await data.getRecord("testimonials", id);
  assert.deepEqual([record.publishStatus, record.liveValues], ["not_published", null]);
});

test("changes nobody published are replaced too, and stay in the item’s history", async () => {
  const target = await newest();
  const [article] = (await data.listRecords("articles", {})).records.filter(({ publishStatus }) => publishStatus === "published");
  await data.saveRecord("articles", { ...article, publishStatus: "draft", values: { ...article.values, title: "Half finished" } });
  await mockSiteHistory.restore(target.revision, target.revision, []);
  const restored = await data.getRecord("articles", article.id);
  assert.deepEqual([restored.publishStatus, restored.values.title, restored.liveValues?.title], ["published", article.values.title, article.values.title]);
  assert.equal((await mockVersionHistory.list("articles", article.id, 0)).versions[0].values.title, "Half finished");
});

test("a staging publish is a version of its own, and doesn’t count as a newer live site", async () => {
  const live = await newest();
  await data.publishQueued(undefined, undefined, "staging");
  const staging = await newest();
  assert.equal(staging.event, "staging");
  await mockSiteHistory.restore(live.revision, live.revision, []);
  await data.publishQueued();
  assert.equal((await newest()).event, "production");
});

test("the live revision is found past a run of staging publishes", async () => {
  const version = (revision: string, event: PublishEvent): PublishedVersion => ({ revision, event, publishedAt: "", actor: null, itemCount: 0 });
  const all = [version("s1", "staging"), version("s2", "staging"), version("s3", "staging"), version("p1", "scheduled")];
  const asked: number[] = [];
  const history = { versions: async (offset: number, limit: number) => { asked.push(offset); return all.slice(offset, offset + limit); } };
  assert.equal(await liveRevision(history, all, 2), "p1");
  assert.deepEqual(asked, [], "nothing is loaded when it’s already on screen");
  assert.equal(await liveRevision(history, all.slice(0, 1), 1), "p1");
  assert.deepEqual(asked, [1, 2, 3]);
  assert.equal(await liveRevision({ versions: async () => [] }, all.slice(0, 2), 2), null);
});

test("the API is asked for versions and one confirmed restore of the whole site", async () => {
  const calls: [string, unknown][] = [];
  const history = restSiteHistory((async (path: string, init: RequestInit) => {
    calls.push([path, init.body && JSON.parse(String(init.body))]);
    return { versions: [] };
  }) as never);
  await history.versions(25, 25);
  await history.planRestore("rev", "live");
  await history.restore("rev", "live", [{ collectionId: "faqs", id: "one" }]);
  assert.deepEqual(calls, [
    ["/cms/history?offset=25&limit=25", undefined],
    ["/cms/history", { revision: "rev", expectedRevision: "live", preview: true }],
    ["/cms/history", { revision: "rev", confirm: true, expectedRevision: "live", bringBack: [{ collectionId: "faqs", id: "one" }] }]
  ]);
});

test("a website without history isn’t a bad connection", () => {
  assert.equal(notOnThisSite({ code: "feature_disabled" }), true);
  assert.equal(notOnThisSite(new Error("offline")), false);
});

test("an API without these routes hides them, and never reads as lost access or a bad connection", () => {
  const missing = new ApiRequestError("api", "not_found", "Route not found.", 404);
  assert.equal(notOnThisSite(missing), true);
  assert.equal(notOnThisSite(new ApiRequestError("api", "internal", "Oops.", 500)), false);
  for (const failure of [historyFailure(missing, "Not on this website.", "fallback"), contentFailure(missing, "fallback")]) {
    assert.equal(failure.final, true);
    assert.doesNotMatch(failure.message, /access|connection|fallback/i);
  }
  assert.match(historyFailure({ code: "forbidden", status: 403 }, "missing", "fallback").message, /access/);
  assert.deepEqual(historyFailure(new Error("offline"), "missing", "fallback"), { message: "fallback" });
});
