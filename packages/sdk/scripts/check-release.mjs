import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

/**
 * Match a pushed tag to the package before anything is published. Returns the
 * npm dist-tag: a prerelease goes to `next`, so `latest` and ordinary
 * installs only ever move to a finished version.
 */
export function releaseChannel(tag, { name, version, private: closed, publishConfig }) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`${version} is not a release version.`);
  if (tag !== `v${version}`) throw new Error(`Tag ${tag} does not match package.json version ${version}. Tag v${version} instead.`);
  if (name !== "@three-acts/sdk" || closed || publishConfig?.registry !== "https://npm.pkg.github.com") {
    throw new Error("The SDK may only be published as @three-acts/sdk to GitHub Packages.");
  }
  return version.includes("-") ? "next" : "latest";
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const channel = releaseChannel(process.argv[2] ?? process.env.GITHUB_REF_NAME, manifest);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `channel=${channel}\n`);
  console.log(`${manifest.name}@${manifest.version} will be published as "${channel}".`);
}
