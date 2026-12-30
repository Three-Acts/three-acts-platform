// One address for the three API processes, like a hosted deployment whose
// requests land on whichever instance is free. Requests go round in turn, so
// one person's next click usually reaches an instance that hasn't seen the last one.
import { createServer, request } from "node:http";

const ports = [5301, 5302, 5303];
let turn = 0;
createServer((incoming, outgoing) => {
  const pinned = Number(incoming.headers["x-lab-instance"]);
  const port = ports[pinned ? pinned - 1 : turn++ % ports.length];
  const upstream = request({ host: "127.0.0.1", port, path: incoming.url, method: incoming.method, headers: {
    // The hosting sets this one. A browser test has a single address unless it says otherwise.
    "x-vercel-forwarded-for": incoming.headers["x-lab-address"] ?? "203.0.113.1", ...incoming.headers
  } }, (answer) => {
    outgoing.writeHead(answer.statusCode, { ...answer.headers, "x-lab-served-by": String(port) });
    answer.pipe(outgoing);
  });
  upstream.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
}).listen(5300, "127.0.0.1");
