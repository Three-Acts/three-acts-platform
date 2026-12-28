import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [apiPath, outputPath] = process.argv.slice(2);
if (!apiPath || !outputPath) throw new Error("Usage: npm run stage:release -- <API checkout> <output directory>");

const sdk = fileURLToPath(new URL("../", import.meta.url));
const api = resolve(apiPath);
const output = resolve(outputPath);
const { version } = JSON.parse(await readFile(join(sdk, "package.json"), "utf8"));
const { revision } = JSON.parse(await readFile(join(sdk, "contracts.lock.json"), "utf8"));
const release = `v${version}`;

function command(file, args, cwd, options = {}) {
  const result = spawnSync(file, args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${file} ${args[0]} failed`);
  return result.stdout.trim();
}

function git(cwd, args, options) {
  return command("git", args, cwd, options);
}

if (git(api, ["rev-parse", "HEAD"]) !== revision) {
  throw new Error("The Authoring build needs the exact API checkout pinned in contracts.lock.json.");
}
if ([api, sdk].some((checkout) => git(checkout, ["status", "--porcelain"]))) {
  throw new Error("Use clean API and SDK checkouts to stage approved release archives.");
}
const sdkRevision = git(sdk, ["rev-parse", "HEAD"]);
const staging = await mkdtemp(join(tmpdir(), "three-acts-stage-release-"));
const sdkAsset = `three-acts-sdk-${version}.tgz`;
const authoringAsset = `three-acts-authoring-${version}.tgz`;

try {
  const env = { ...process.env };
  delete env.THREE_ACTS_API_CHECKOUT;
  command(process.execPath, ["scripts/sync-contracts.mjs"], sdk, { env });
  command(process.execPath, ["scripts/build.mjs"], sdk, { env });
  command("npm", ["pack", "--ignore-scripts", "--pack-destination", staging, "--quiet"], sdk, { env });
  command(process.execPath, ["scripts/pack-authoring.mjs", staging, version], api, { env });

  const files = [sdkAsset, authoringAsset];
  await mkdir(output, { recursive: true });
  const artifacts = {};
  for (const name of files) {
    const path = join(staging, name);
    artifacts[name] = createHash("sha256").update(await readFile(path)).digest("hex");
    await copyFile(path, join(output, name));
  }
  for (const [name, names] of [["source", files], ["web", [sdkAsset]]]) {
    const locked = Object.fromEntries(names.map((file) => [file, artifacts[file]]));
    // Source's browser suite exercises the same API that generated Authoring.
    const manifest = name === "source"
      ? { release, apiRevision: revision, artifacts: locked }
      : { release, artifacts: locked };
    await writeFile(join(output, `platform-release.${name}.json`),
      JSON.stringify(manifest, null, 2) + "\n");
  }
  console.log(JSON.stringify({ release, sdkRevision, apiRevision: revision, artifacts }));
} finally {
  await rm(staging, { recursive: true, force: true });
}
