import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("./install-platform.mjs", import.meta.url));
const filename = "three-acts-sdk-0.2.0.tgz";
const contents = Buffer.from("fixture bytes");
const digest = createHash("sha256").update(contents).digest("hex");

async function fixture(run) {
  const cwd = await mkdtemp(join(tmpdir(), "three-acts-install-test-"));
  const releases = join(cwd, "releases");
  const destination = join(cwd, ".platform", "releases");
  const manifest = { release: "v0.2.0", artifacts: { [filename]: digest } };
  try {
    await mkdir(releases);
    await writeFile(join(releases, filename), contents);
    await writeFile(join(cwd, "platform-release.json"), JSON.stringify(manifest));
    const install = (extra = {}) => spawnSync(process.execPath, [installer], {
      cwd,
      env: { ...process.env, THREE_ACTS_RELEASE_DIR: "", THREE_ACTS_RELEASE_OFFLINE: "1", ...extra },
      encoding: "utf8"
    });
    await run({ cwd, releases, destination, install, manifest });
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}

test("platform install verifies a local artifact and reuses the cache offline", async () => {
  await fixture(async ({ releases, destination, install }) => {
    const local = install({ THREE_ACTS_RELEASE_DIR: releases });
    assert.equal(local.status, 0, local.stderr);
    assert.deepEqual(await readFile(join(destination, filename)), contents);

    await rm(releases, { recursive: true });
    const offline = install();
    assert.equal(offline.status, 0, offline.stderr);
    assert.deepEqual(await readdir(destination), [filename]);
  });
});

test("platform install refuses corrupted bytes and does not promote temporary files", async () => {
  await fixture(async ({ releases, destination, install }) => {
    await writeFile(join(releases, filename), "wrong bytes");
    const local = install({ THREE_ACTS_RELEASE_DIR: releases });
    assert.equal(local.status, 1);
    assert.match(local.stderr, /SHA-256 mismatch/);
    assert.deepEqual(await readdir(destination), []);

    const offline = install();
    assert.equal(offline.status, 1);
    assert.match(offline.stderr, /missing in offline mode/);
  });
});

test("platform install rejects unexpected names and floating release tags", async () => {
  await fixture(async ({ cwd, install, manifest }) => {
    await writeFile(join(cwd, "platform-release.json"), JSON.stringify({ ...manifest, release: "latest" }));
    assert.match(install().stderr, /exact SDK release tag/);
    await writeFile(join(cwd, "platform-release.json"), JSON.stringify({
      ...manifest, artifacts: { ...manifest.artifacts, "../outside.tgz": digest }
    }));
    assert.match(install().stderr, /names and SHA-256 digests/);
  });
});
