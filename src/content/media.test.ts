import assert from "node:assert/strict";
import test from "node:test";
import { createPublishedContent } from "./client.js";
import { resolveMediaUrl } from "./media.js";

const origin = "https://cdn.example";
const config = { origin, workspace: "acme", site: "portal" };
const local = origin + "/acme/sites/portal/cover.jpg";
const portrait = origin + "/acme/sites/studio/author%20portrait.jpg";

test("local media rejects unexpected origins, site boundaries and encoded separators", () => {
  assert.deepEqual(resolveMediaUrl({ src: local }, config), { url: local });
  assert.equal(resolveMediaUrl(undefined, config).reason, "missing");
  assert.equal(resolveMediaUrl(local, { ...config, origin: "" }).reason, "configuration");
  assert.equal(resolveMediaUrl(local.replace("https:", "http:"), config).reason, "untrusted-origin");
  assert.equal(resolveMediaUrl(local.replace("//", "//me@"), config).reason, "untrusted-origin");
  assert.equal(resolveMediaUrl(portrait, config).reason, "wrong-site");
  assert.equal(resolveMediaUrl(portrait.replace("sites/", "%73ites/"), { origin, workspace: "acme" }).reason, "wrong-site");
  for (const suffix of ["%2F", "%252F", "%5c", "%"]) assert.equal(resolveMediaUrl(local + suffix, config).reason, "invalid-url");
});

test("only an original approved project record resolves its captured media", async () => {
  const content = createPublishedContent({
    ...config, origin: "https://api.example",
    fetch: async () => Response.json({ ok: true, data: {
      sourceSite: "studio", mediaFields: ["portrait"], total: 1,
      records: [{ id: "1", createdAt: "today", modifiedAt: "today", publishStatus: "published", values: { portrait: JSON.stringify({ src: portrait }) } }]
    } })
  });
  const [record] = await content.listProjectRecords("authors");
  assert.deepEqual(resolveMediaUrl({ src: portrait }, config, record), { url: portrait });
  assert.deepEqual(resolveMediaUrl(record.values.portrait, config, record), { url: portrait });
  assert.equal(resolveMediaUrl(0, config).reason, "missing");
  assert.equal(resolveMediaUrl(portrait, { ...config, site: "shop" }, record).reason, "unapproved-record");
  assert.equal(resolveMediaUrl(portrait, config, { ...record }).reason, "unapproved-record");
  assert.equal(resolveMediaUrl(portrait, { ...config, origin: "https://other.example" }, record).reason, "untrusted-origin");
  record.values.portrait = local;
  assert.equal(resolveMediaUrl(local, config, record).reason, "unapproved-record");
});
