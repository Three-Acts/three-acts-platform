import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The API owns these definitions. Its packer turns them into a package that Source
// can import without reaching into the API's code.
const root = fileURLToPath(new URL("../", import.meta.url));
const packer = fileURLToPath(new URL("../../../apps/api/scripts/pack-authoring.mjs", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const work = mkdtempSync(join(root, ".build-"));
try {
  execFileSync(process.execPath, [packer, work, version], { stdio: "inherit" });
  execFileSync("tar", ["-xzf", join(work, `three-acts-authoring-${version}.tgz`), "-C", work]);
  rmSync(join(root, "dist"), { recursive: true, force: true });
  renameSync(join(work, "package/dist"), join(root, "dist"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
