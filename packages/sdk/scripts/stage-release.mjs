import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [outputPath] = process.argv.slice(2);
if (!outputPath) throw new Error("Usage: npm run stage:release -- <output directory>");

const sdk = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(outputPath);
const { version } = JSON.parse(await readFile(join(sdk, "package.json"), "utf8"));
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

// The SDK is built from the API contracts in the same commit.
if (git(sdk, ["status", "--porcelain", "--", ":/"])) {
  throw new Error("Commit or discard your changes before staging a release.");
}
const revision = git(sdk, ["rev-parse", "HEAD"]);
const staging = await mkdtemp(join(tmpdir(), "three-acts-stage-release-"));
const sdkAsset = `three-acts-sdk-${version}.tgz`;

try {
  command(process.execPath, ["scripts/sync-contracts.mjs"], sdk);
  command(process.execPath, ["scripts/build.mjs"], sdk);
  command("npm", ["pack", "--ignore-scripts", "--pack-destination", staging, "--quiet"], sdk);

  await mkdir(output, { recursive: true });
  const digest = createHash("sha256").update(await readFile(join(staging, sdkAsset))).digest("hex");
  await copyFile(join(staging, sdkAsset), join(output, sdkAsset));
  // Web pins this file. Source builds against the workspace, so it needs no pin.
  const manifest = { release, artifacts: { [sdkAsset]: digest } };
  await writeFile(join(output, "platform-release.web.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(JSON.stringify({ ...manifest, revision }));
} finally {
  await rm(staging, { recursive: true, force: true });
}
