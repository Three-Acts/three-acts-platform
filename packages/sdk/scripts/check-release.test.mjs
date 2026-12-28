import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { releaseChannel } from "./check-release.mjs";

const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

test("a tag publishes only its own version, and a prerelease never becomes latest", () => {
  assert.equal(releaseChannel("v1.2.0", { ...manifest, version: "1.2.0" }), "latest");
  assert.equal(releaseChannel("v1.2.0-rc.1", { ...manifest, version: "1.2.0-rc.1" }), "next");
  assert.throws(() => releaseChannel("v1.2.1", { ...manifest, version: "1.2.0" }), /does not match/);
  assert.throws(() => releaseChannel(undefined, manifest), /does not match/);
});

test("the committed package can only go to the private GitHub registry", () => {
  assert.doesNotThrow(() => releaseChannel(`v${manifest.version}`, manifest));
  assert.throws(() => releaseChannel(`v${manifest.version}`, { ...manifest, publishConfig: undefined }), /GitHub Packages/);
  assert.throws(() => releaseChannel(`v${manifest.version}`, { ...manifest, private: true }), /GitHub Packages/);
});
