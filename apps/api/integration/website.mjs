import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, delimiter, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const defaultWebCheckout = fileURLToPath(new URL("../../../../three-acts-web/", import.meta.url));
const ignoredEntries = new Set([".git", "node_modules", "dist", ".astro", ".platform", ".vercel", "coverage", ".playwright-cli"]);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".xml": "application/xml"
};

export async function serveWebsite(output) {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://127.0.0.1").pathname;
    const file = resolve(output, `.${pathname}`, extname(pathname) ? "" : "index.html");
    if (!file.startsWith(output + sep)) {
      response.writeHead(404).end();
      return;
    }

    try {
      const data = await readFile(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(data);
    } catch (error) {
      const missing = error.code === "ENOENT" || error.code === "ENOTDIR";
      response.writeHead(missing ? 404 : 500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()))
  };
}

export async function runCommand(command, args, cwd, env = process.env) {
  try {
    await run(command, args, {
      cwd,
      env: { ...env, PATH: [dirname(process.execPath), env.PATH].filter(Boolean).join(delimiter) },
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024
    });
  } catch (error) {
    throw new Error(`${error.message}\n${error.stdout ?? ""}\n${error.stderr ?? ""}`, { cause: error });
  }
}

/** Copies the website template next to this repository and installs it, so a build never touches the checkout. */
export async function copyWebsite(temp) {
  const web = resolve(temp, "web");
  await cp(process.env.THREE_ACTS_WEB_CHECKOUT ?? defaultWebCheckout, web, {
    recursive: true,
    filter: (source) => {
      const name = basename(source);
      return !ignoredEntries.has(name) && !name.startsWith(".env");
    }
  });
  const releaseInstaller = "scripts/install-platform.mjs";
  if (existsSync(resolve(web, releaseInstaller))) {
    await runCommand(process.execPath, [releaseInstaller], web);
  }
  await runCommand("npm", ["ci", "--no-audit", "--no-fund"], web);
  return web;
}

export async function buildWebsite(web, output, identity, apiOrigin, siteOrigin, vars = {}) {
  const env = {
    ...process.env,
    CONTENT_SOURCE: "api",
    API_ORIGIN: apiOrigin,
    CONTENT_API_ORIGIN: apiOrigin,
    PUBLIC_API_URL: apiOrigin + "/api",
    PUBLIC_WORKSPACE: identity.workspace,
    PUBLIC_SITE: identity.site,
    PUBLIC_MEDIA_ORIGIN: "https://media.example.test",
    VITE_SITE_URL: siteOrigin
  };
  delete env.SITE_PRESET;
  delete env.SITE_FEATURES;
  await runCommand("npm", ["run", "build", "--", "--outDir", output], web, { ...env, ...vars });
}
