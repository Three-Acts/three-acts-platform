import assert from "node:assert/strict";
import { test } from "node:test";
import { createContentClient, createPublishedContent, projectMediaSource } from "./client.js";
import { ApiRequestError } from "../transport/response.js";

function record(id: string) {
  return {
    id,
    createdAt: "2026-11-01T00:00:00Z",
    modifiedAt: "2026-11-03T00:00:00Z",
    publishStatus: "published",
    values: { title: `Title ${id}` }
  };
}

test("published site and project content paginate and cache independently without credentials", async () => {
  const httpCalls: string[] = [];
  const client = createPublishedContent({
    origin: "https://api.example.com", workspace: "acme", site: "portal",
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("X-Workspace"), "acme");
      assert.equal(headers.get("X-Site"), "portal");
      assert.equal(headers.get("Authorization"), null);
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.redirect, "error");
      httpCalls.push(url.pathname + url.search);
      const offset = url.searchParams.get("offset");
      const scope = url.pathname.startsWith("/api/content/project/") ? "project" : "site";
      const row = { ...record(`${scope}-${offset}`), liveValues: { internal: "excluded" } };
      return Response.json({ ok: true, data: { total: 2, records: [row] } });
    }
  });
  const [site, project, alsoSite] = await Promise.all([
    client.listRecords("articles"), client.listProjectRecords("articles"), client.listRecords("articles")
  ]);
  assert.deepEqual(site.map(({ id }) => id), ["site-0", "site-1"]);
  assert.deepEqual(project.map(({ id }) => id), ["project-0", "project-1"]);
  assert.deepEqual(alsoSite, site);
  assert.equal(httpCalls.length, 4);
  assert.equal("liveValues" in project[0], false);
});

test("the build fails closed on unpublished records and can retry after a failed fetch", async () => {
  let attempts = 0;
  const client = createPublishedContent({
    origin: "https://api.example.com", workspace: "acme",
    fetch: async () => {
      const row = record("post");
      if (++attempts === 1) row.publishStatus = "draft";
      return Response.json({ ok: true, data: { records: [row], total: 1 } });
    }
  });
  await assert.rejects(client.listRecords("articles"), /unpublished record/);
  assert.deepEqual(await client.listRecords("articles"), [record("post")]);
  assert.throws(() => createPublishedContent({ origin: "http://api.example.com", workspace: "acme" }), /HTTPS API URL/);
});

test("a legacy injected preview accepts live values on a record under editorial revision", async () => {
  const oldFixture = { ...record("preview"), publishStatus: "draft" };
  const client = createContentClient({
    origin: "http://seed.local",
    fetch: async () => Response.json({ ok: true, data: { records: [oldFixture], total: 1 } })
  });
  assert.deepEqual(await client.listRecords("articles"), [oldFixture]);

  const failed = createContentClient({
    origin: "http://seed.local",
    fetch: async () => Response.json({ ok: false, error: { code: "unavailable", message: "Data store offline" } })
  });
  await assert.rejects(failed.listRecords("articles"), (error: unknown) =>
    error instanceof ApiRequestError && /unavailable: Data store offline/.test(error.message));
});

test("only server-designated project media carries the approved reader and source", async () => {
  const image = "https://media.example.com/acme/sites/shop/cover.webp";
  const second = "https://media.example.com/acme/sites/shop/other.webp";
  const client = createPublishedContent({
    origin: "https://api.example.com", workspace: "acme", site: "portal",
    fetch: async () => Response.json({ ok: true, data: {
      sourceSite: "shop", mediaFields: ["gallery", "attachment"], total: 1,
      records: [{ ...record("id"), values: { title: second, gallery: JSON.stringify([{ src: image }]), attachment: image } }]
    } })
  });
  const [shared] = await client.listProjectRecords("articles");
  const [local] = await client.listRecords("articles");
  assert.deepEqual(projectMediaSource(shared, image), { workspace: "acme", readerSite: "portal", sourceSite: "shop" });
  assert.equal(projectMediaSource(local, image), undefined);
  assert.equal(projectMediaSource({ ...shared }, image), undefined);
  shared.values.attachment = second;
  assert.equal(projectMediaSource(shared, second), undefined);
});

test("a project build cannot merge pages from different sources", async () => {
  let calls = 0;
  const client = createPublishedContent({
    origin: "https://api.example.com", workspace: "acme", site: "portal",
    fetch: async () => Response.json({ ok: true, data: {
      sourceSite: calls++ ? "retail" : "shop", total: 2, records: [record("id")]
    } })
  });
  await assert.rejects(client.listProjectRecords("articles"), /source changed/);
});

test("published pagination fails on shifted or incomplete pages and retries from offset zero", async () => {
  const first = Array.from({ length: 200 }, (_, i) => record(String(i)));
  for (const [page, expected] of [
    [{ total: 201, records: [record("199")] }, /duplicate content ID/],
    [{ total: 202, records: [record("200")] }, /inconsistent content pagination/],
    [{ total: 200, records: [] }, /inconsistent content pagination/],
    [{ total: 201, records: [] }, /inconsistent content pagination/],
    [{ total: 201, records: [record("200"), record("201")] }, /inconsistent content pagination/]
  ] as const) {
    const offsets: number[] = [];
    const client = createPublishedContent({
      origin: "https://api.example.com", workspace: "acme",
      fetch: async (input) => {
        const offset = Number(new URL(String(input)).searchParams.get("offset"));
        offsets.push(offset);
        const data = offset === 0 ? { total: 201, records: first }
          : offsets.length === 2 ? page : { total: 201, records: [record("200")] };
        return Response.json({ ok: true, data });
      }
    });
    await assert.rejects(client.listRecords("articles"), expected);
    assert.equal((await client.listRecords("articles")).length, 201);
    assert.deepEqual(offsets, [0, 200, 0, 200]);
  }
});

test("a published project can legitimately have no records", async () => {
  const client = createPublishedContent({
    origin: "https://api.example.com", workspace: "acme",
    fetch: async () => Response.json({ ok: true, data: { records: [], total: 0 } })
  });
  assert.deepEqual(await client.listProjectRecords("articles"), []);
});
