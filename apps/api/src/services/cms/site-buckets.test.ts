import assert from "node:assert/strict";
import test from "node:test";
import { S3Client, HeadObjectCommand, ListObjectsV2Command, PutBucketCorsCommand, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { bucketAvailable, ensureSiteBucket, folders, siteFileKey, libraryKey, siteBucket, siteObject } from "./site-buckets.js";
import { R2BlobStore } from "./r2-blob-store.js";
import { siteKey } from "../workspaces.js";
import { mediaKey } from "./media-replacements.js";

const id = "42b16320-8808-480b-8231-83302a784bae";
const path = "media_library/file/" + id + "/hero.home.webp";

test("one folder per file type with the upload id, preserving the useful part of the name", () => {
  assert.equal(siteFileKey(path, "image/webp"), "media/hero.home_" + id + ".webp");
  assert.equal(libraryKey.exec(siteFileKey(path, "image/webp"))?.[1], id);
  assert.equal(siteFileKey("products/video/" + id + "-tour.mp4", "video/mp4"), "videos/tour-" + id + ".mp4");
  assert.equal(siteFileKey("posts/image/" + id + "-image.jpg", "image/jpeg"), "cms-images/image-" + id + ".jpg");
  assert.equal(siteFileKey("media_library/file/" + id + "/guide.pdf", "application/pdf"), "pdf/guide_" + id + ".pdf");
  assert.ok(!siteObject("media/extra/hero_" + id + ".svg"));
  assert.ok(siteObject("tour-" + id + ".mp4"));
  assert.ok(!libraryKey.test("tour-" + id + ".mp4"));
  assert.ok(!siteObject("../" + siteFileKey(path, "image/webp")));
  assert.throws(() => siteFileKey("bad/path", "image/png"));
});

test("bucket and origin isolation, concurrent setup, direct uploads and failed provisioning", async t => {
  const old = process.env;
  process.env = { ...old, R2_SITE_DOMAIN: "example.org", R2_SITE_TOKEN: "mock", R2_SITE_TOKEN_ID: "a".repeat(32),
    R2_SITE_ZONE_ID: "b".repeat(32), R2_ACCOUNT_ID: "c".repeat(32), R2_ACCESS_KEY_ID: "old", R2_SECRET_ACCESS_KEY: "old",
    R2_PUBLIC_ORIGIN: "https://assets.example.org", R2_BUCKET: "legacy", R2_UPLOAD_ORIGIN: "https://source.example.org" };
  t.after(() => { process.env = old; });
  const storage = siteBucket(siteKey())!;
  assert.notEqual(siteBucket("client/a")?.bucket, siteBucket("other/a")?.bucket);
  assert.notEqual(siteBucket("client/main")?.bucket, siteBucket("client/a")?.bucket);
  assert.ok(siteBucket("client/" + "a".repeat(100))!.bucket.length <= 63);
  assert.equal(siteBucket("agency/lumacast", true)?.bucket, "lumacast");
  assert.equal(siteBucket("agency/lumacast", true)?.domain, "lumacast-assets.example.org");
  let connect = 0;
  let denied = true;
  let occupied = false;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.ok(input.startsWith("https://api.cloudflare.com/"));
    assert.equal(init.redirect, "error");
    if (denied) return new Response(null, { status: 403 });
    if (input.endsWith("/domains/custom")) {
      if (init.method === "POST") connect++;
      return Response.json({ result: { domains: [] } });
    }
    return new Response(null, { status: init.method === "GET" ? 404 : 200 });
  });
  const markers: string[] = [];
  let cors = 0;
  t.mock.method(S3Client.prototype, "send", async function(this: S3Client, command: unknown) {
    if (command instanceof HeadObjectCommand) {
      const access = await this.config.credentials();
      assert.equal(access.accessKeyId, command.input.Bucket === storage.bucket ? process.env.R2_SITE_TOKEN_ID : "old");
      return {};
    }
    if (command instanceof ListObjectsV2Command) return { Contents: occupied ? [{ Key: "private" }] : [] };
    if (command instanceof PutObjectCommand) {
      assert.equal(command.input.IfNoneMatch, "*");
      markers.push(command.input.Key!);
      return {};
    }
    assert.ok(command instanceof PutBucketCorsCommand);
    assert.deepEqual(command.input.CORSConfiguration?.CORSRules?.[0].AllowedOrigins, [process.env.R2_UPLOAD_ORIGIN]);
    cors++;
    return {};
  });
  const store = new R2BlobStore();
  const upload = () => store.prepareUpload({ bucket: "cms-assets", path, contentType: "image/webp", size: 36 });
  await assert.rejects(upload, /unavailable/);
  denied = false;
  assert.equal(await bucketAvailable("new-site"), true);
  occupied = true;
  await assert.rejects(upload, /unavailable/);
  assert.equal(connect, 0);
  occupied = false;
  const [asset] = await Promise.all([upload(), ensureSiteBucket(siteKey())]);
  assert.equal(connect, 1);
  assert.equal(cors, 1);
  assert.deepEqual(markers, folders.map(folder => folder + "/"));
  assert.equal(new URL(asset.uploadUrl).pathname, "/" + storage.bucket + "/" + siteFileKey(path, "image/webp"));
  assert.equal(asset.url, storage.origin + "/" + siteFileKey(path, "image/webp"));
  assert.equal(mediaKey(asset.url), "/" + siteFileKey(path, "image/webp"));
  assert.deepEqual(store.locate(asset.url), { bucket: storage.bucket, path: siteFileKey(path, "image/webp") });
  assert.equal(await store.exists(store.locate(asset.url)!), true);
  const legacy = store.locate("https://assets.example.org/default/cms-assets/" + path)!;
  assert.equal(await store.exists(legacy), true);
  await assert.rejects(store.exists({ bucket: "sibling", path: asset.path }), /Unknown website file/);
  await assert.rejects(store.exists({ bucket: "legacy", path: "another/cms-assets/" + path }), /Unknown website file/);
  const other = siteBucket("another/website")!.origin + "/" + siteFileKey(path, "image/webp");
  assert.equal(store.locate(other), null);
  assert.equal(mediaKey(other), undefined);
  assert.equal(store.locate(storage.origin + "/../" + siteFileKey(path, "image/webp")), null);
  assert.equal(mediaKey("https://assets.example.org/client/sites/a/cms-assets/" + path, "client/a"), "/client/sites/a/cms-assets/" + path);
});

test("a site's files are listed from its own bucket and the shared one, every page, and never another site's", async t => {
  const old = process.env;
  process.env = { ...old, R2_SITE_DOMAIN: "example.org", R2_SITE_TOKEN: "mock", R2_SITE_TOKEN_ID: "a".repeat(32),
    R2_ACCOUNT_ID: "c".repeat(32), R2_ACCESS_KEY_ID: "old", R2_SECRET_ACCESS_KEY: "old",
    R2_PUBLIC_ORIGIN: "https://assets.example.org", R2_BUCKET: "legacy" };
  t.after(() => { process.env = old; });
  const storage = siteBucket(siteKey())!;
  const LastModified = new Date("2026-12-01T00:00:00Z");
  let provisioned = true;
  t.mock.method(S3Client.prototype, "send", async (command: unknown) => {
    assert.ok(command instanceof ListObjectsV2Command, "listing only reads");
    const { Bucket, ContinuationToken, Prefix } = command.input;
    if (Bucket === "legacy") {
      assert.match(Prefix!, /^default\/cms-[a-z]+\/$/);
      return { Contents: Prefix === "default/cms-assets/" ? [{ Key: "default/cms-assets/" + path, Size: 5, LastModified }] : [] };
    }
    assert.equal(Bucket, storage.bucket);
    if (!provisioned) throw new S3ServiceException({ name: "NoSuchBucket", $fault: "client", $metadata: { httpStatusCode: 404 } });
    return ContinuationToken
      ? { Contents: [{ Key: "media/hero_" + id + ".webp", Size: 7, LastModified }] }
      : { Contents: [{ Key: "media/", Size: 0 }, { Key: "cms-images/pupil-" + id + ".jpg", Size: 6, LastModified }, { Key: "stray.txt", Size: 1 }], IsTruncated: true, NextContinuationToken: "next" };
  });
  const store = new R2BlobStore();
  const files = await store.list();
  assert.deepEqual(files.map(({ url }) => url).sort(), [
    "https://assets.example.org/default/cms-assets/" + path,
    storage.origin + "/cms-images/pupil-" + id + ".jpg",
    storage.origin + "/media/hero_" + id + ".webp"
  ].sort());
  assert.ok(files.every(({ modifiedAt }) => modifiedAt === LastModified.toISOString()));
  provisioned = false;
  assert.equal((await store.list()).length, 1);
});
