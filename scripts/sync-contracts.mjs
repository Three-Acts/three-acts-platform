import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sdkRoot = fileURLToPath(new URL("../", import.meta.url));
const apiRepository = "https://github.com/Three-Acts/three-acts-api.git";
const localApi = process.env.THREE_ACTS_API_CHECKOUT;
const files = [
  "analytics/index.ts",
  "auth/api-contract.ts", "auth/models.ts",
  "cms/analytics.ts", "cms/contracts.ts", "cms/files.ts", "cms/images.ts",
  "cms/private-media.ts", "cms/rich-text.ts", "cms/schema-markup.ts", "cms/title-template.ts", "cms/translations.ts",
  "commerce/api-contract.ts", "commerce/models.ts", "commerce/presentation.ts", "commerce/read-models.ts",
  "commerce/website-payments.ts",
  "content/languages.ts", "content/mappers.ts", "content/models.ts", "content/redirects.ts",
  "forms/api-contract.ts", "forms/models.ts", "forms/validate.ts",
  "site-contract.ts"
];

const stampPath = join(sdkRoot, "src/.contract-provenance.json");
function stamp() {
  try {
    return JSON.parse(readFileSync(stampPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return {};
    throw error;
  }
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`API contract git command failed: git ${args[0]}`);
  return result.stdout;
}

function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

function snapshotIsCurrent(revision) {
  const previous = stamp();
  if (revision !== previous.revision || !previous.files) return false;
  return files.every((file) => {
    try {
      return previous.files[file] === sha256(readFileSync(join(sdkRoot, "src", file)));
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  });
}

function copy(filesContents, revision) {
  const hashes = {};
  for (const [file, contents] of filesContents) {
    hashes[file] = sha256(contents);
    const target = join(sdkRoot, "src", file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  writeFileSync(stampPath, JSON.stringify({ revision, files: hashes }, null, 2) + "\n");
}

if (localApi) {
  const checkout = resolve(process.cwd(), localApi);
  const contracts = files.map((file) => [file, readFileSync(join(checkout, "src/contracts", file))]);
  copy(contracts, "development-checkout");
} else {
  const { revision } = JSON.parse(readFileSync(join(sdkRoot, "contracts.lock.json"), "utf8"));
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Pin the API contract source to its exact Git commit in contracts.lock.json.");
  if (!snapshotIsCurrent(revision)) {
    const checkout = mkdtempSync(join(tmpdir(), "three-acts-contracts-"));
    try {
      git(checkout, ["init", "--quiet"]);
      // An unpublished release may already be present in the sibling clone.
      // Always read the pinned commit, never its working tree.
      const sibling = resolve(sdkRoot, "../three-acts-api");
      const present = spawnSync("git", ["cat-file", "-e", revision + "^{commit}"], { cwd: sibling, stdio: "ignore" });
      git(checkout, ["fetch", "--quiet", "--depth=1", "--no-tags", present.status === 0 ? sibling : apiRepository, revision]);
      const contracts = files.map((file) => [file, git(checkout, ["show", `${revision}:src/contracts/${file}`])]);
      copy(contracts, revision);
    } finally {
      rmSync(checkout, { force: true, recursive: true });
    }
  }
}
