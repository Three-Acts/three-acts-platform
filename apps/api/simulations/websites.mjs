// Stands in for the client websites. A build reads the published content through
// the public API, exactly like the Astro template, and is served from then on
// whatever happens in Source afterwards.
import { createServer } from "node:http";
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const lab = process.env.LAB_DIR ?? "/tmp/three-acts-lab";
const api = "http://127.0.0.1:5300/api";
mkdirSync(`${lab}/builds`, { recursive: true });

function scope(project) {
  const staging = project.endsWith("_staging");
  const [workspace, site = "main"] = project.replace(/^prj_/, "").replace(/_staging$/, "").replaceAll("_", "-").split("--");
  return { staging, headers: { "x-workspace": workspace, "x-site": site, "x-lab-address": "198.51.100.7", ...(staging ? { "x-staging-secret": "lab-staging-content-secret-of-32-chars" } : {}) } };
}
async function build({ id, projectId }) {
  const { staging, headers } = scope(projectId);
  const read = async (path) => {
    // The website template asks again too when the API doesn't answer.
    const ask = (left) => fetch(api + path, { headers }).catch((error) => { if (!left) throw error; return new Promise((done) => setTimeout(done, 300)).then(() => ask(left - 1)); });
    const response = await ask(4);
    const body = await response.json();
    if (!response.ok) throw new Error(`${path} ${response.status} ${body.error?.code}`);
    return body.data;
  };
  try {
    const result = staging ? { marker: await read("/site/staging").then(({ site, revision, collections }) => ({ site, revision, collections })) }
      : { marker: await read("/site/revision"), features: await read("/site/features") };
    writeFileSync(`${lab}/builds/${id}.json`, JSON.stringify(result));
  } catch (error) {
    appendFileSync(`${lab}/log/builds.jsonl`, JSON.stringify({ at: new Date().toISOString(), id, projectId, error: String(error) }) + "\n");
  }
}
createServer(async (request, response) => {
  if (request.url === "/build") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    void build(JSON.parse(Buffer.concat(chunks).toString()));
    return response.end("ok");
  }
  const project = "prj_" + String(request.headers["x-lab-host"]).replace(".sites.example.org", "").replaceAll("-", "_");
  const file = `${lab}/deployments/${project}.json`;
  const ready = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).filter((entry) => Date.now() >= entry.readyAt && !entry.failed).at(-1) : undefined;
  const built = ready && existsSync(`${lab}/builds/${ready.id}.json`) ? JSON.parse(readFileSync(`${lab}/builds/${ready.id}.json`, "utf8")) : undefined;
  if (built && request.url.startsWith("/three-acts-pages.json")) {
    response.writeHead(200, { "content-type": "application/json" });
    const routes = ["/", "/about", "/contact", "/shop", "/blog"].map((path) => ({ path, title: path === "/" ? "Home" : path.slice(1), description: "" }));
    return response.end(JSON.stringify({ version: 1, site: built.marker.site, source: "api", builtAt: new Date(ready.readyAt).toISOString(), canonicalOrigin: `https://${request.headers["x-lab-host"]}`, titleTemplate: "", routes }));
  }
  const wanted = /^\/three-acts-(publication|staging)\.json/.exec(request.url)?.[1];
  if (!built || !wanted) { response.writeHead(404); return response.end(); }
  const { site, revision } = built.marker;
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(wanted === "staging" ? { site, revision } : built.marker));
}).listen(5320, "127.0.0.1");
