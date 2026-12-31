// Serves a built website and forwards /api to the lab, like the hosting does: `serve-website.mjs <folder> <port>`.
import { createServer, request } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
const [folder, port] = process.argv.slice(2);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain" };
createServer((incoming, outgoing) => {
  if (incoming.url.startsWith("/api/")) {
    const upstream = request({ host: "127.0.0.1", port: 5300, path: incoming.url, method: incoming.method, headers: incoming.headers }, (answer) => { outgoing.writeHead(answer.statusCode, answer.headers); answer.pipe(outgoing); });
    upstream.on("error", () => outgoing.writeHead(502).end());
    return incoming.pipe(upstream);
  }
  const path = join(folder, normalize(decodeURIComponent(incoming.url.split("?")[0])));
  const file = [path, join(path, "index.html"), `${path}.html`].find((entry) => existsSync(entry) && statSync(entry).isFile());
  outgoing.writeHead(file ? 200 : 404, { "content-type": types[extname(file ?? ".html")] ?? "application/octet-stream" });
  outgoing.end(file ? readFileSync(file) : existsSync(join(folder, "404.html")) ? readFileSync(join(folder, "404.html")) : "");
}).listen(Number(port), "127.0.0.1");
