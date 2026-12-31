import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRestCmsBackend, type RestCmsBackendOptions } from "../src/cms/rest-backend";
import { CmsError, type PreparedAssetUpload } from "../src/cms/types";

test("the CMS returns the public media reference only after Cloudflare accepts the file", async (t) => {
  const file = new File(["test bytes"], "poster.png", { type: "image/png" });
  const target: PreparedAssetUpload = {
    mode: "direct",
    uploadUrl: "https://example.r2.cloudflarestorage.com/media/object?signature=fixture",
    headers: { "Content-Type": "image/png", "If-None-Match": "*" },
    asset: { path: "client/media/object", url: "https://media.example.test/client/media/object", fileName: file.name, size: file.size }
  };
  const apiFetch: RestCmsBackendOptions["apiFetch"] = async <T>(path: `/${string}`, init?: RequestInit) => {
    assert.equal(path, "/cms/collections/articles/assets/coverImage");
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), { mode: "prepare", fileName: file.name, contentType: file.type, size: file.size });
    return target as T;
  };
  let status = 403;
  const put = t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(url, target.uploadUrl);
    assert.equal(init?.method, "PUT");
    assert.deepEqual(init?.headers, target.headers);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.body, file);
    return new Response(null, { status });
  });
  const backend = createRestCmsBackend({ apiFetch });
  await assert.rejects(
    backend.storage.uploadAsset("articles", "coverImage", file),
    (error) => error instanceof CmsError && error.code === "unavailable"
  );
  assert.equal(put.mock.callCount(), 1);

  status = 200;
  assert.deepEqual(await backend.storage.uploadAsset("articles", "coverImage", file), target.asset);
  assert.equal(put.mock.callCount(), 2);
});

test("an empty file is refused in plain words before anything is requested", async () => {
  const backend = createRestCmsBackend({ apiFetch: async () => assert.fail("nothing should be requested") });
  await assert.rejects(backend.storage.uploadAsset("articles", "coverImage", new File([], "blank.png")), /“blank\.png” is empty\. Choose another file\./);
});

test("a phone photo leaves this device without its place, phone or owner", async (t) => {
  const bytes = readFileSync(new URL("../../api/test/fixtures/photo-details/phone.jpg", import.meta.url));
  const file = new File([bytes], "Sports day.jpg", { type: "image/jpeg" });
  assert.match(bytes.toString("latin1"), /iPhone[\s\S]*Jane Owner/);
  let sent = 0;
  const apiFetch: RestCmsBackendOptions["apiFetch"] = async <T>(_: `/${string}`, init?: RequestInit) => {
    const { size, fileName, contentType } = JSON.parse(String(init?.body));
    sent = size;
    return { mode: "direct", uploadUrl: "https://example.r2.cloudflarestorage.com/x", headers: {}, asset: { path: "x", url: "https://media.example.test/x", fileName, size, contentType } } as T;
  };
  t.mock.method(globalThis, "fetch", async (_: unknown, init?: RequestInit) => {
    const body = init?.body as File;
    assert.equal(body.size, sent);
    assert.deepEqual([body.name, body.type], [file.name, file.type]);
    assert.doesNotMatch(Buffer.from(await body.arrayBuffer()).toString("latin1"), /iPhone|Jane Owner|SERIAL123/);
    return new Response(null, { status: 200 });
  });
  const stored = await createRestCmsBackend({ apiFetch }).storage.uploadAsset("articles", "coverImage", file);
  assert.ok(stored.size < file.size);
});
