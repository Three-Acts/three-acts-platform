// An AI agent that uses Source's tools carelessly: `node agent.mjs <workspace key from browser-site.mjs> <seed> <calls>`.
// It fills in each tool's own schema with values that are nearly right, and every answer must be understandable.
import { appendFileSync, mkdirSync } from "node:fs";
import { random as seeded } from "./client.mjs";
const [key, seed = "1", calls = "150", who = "admin"] = process.argv.slice(2);
const pick = seeded(`agent${seed}`), folder = `${process.env.LAB_DIR}/runs/agent`;
mkdirSync(folder, { recursive: true });
const send = (path, body, token) => fetch(`http://127.0.0.1:5300/api${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-lab-address": `10.77.${Number(seed) & 255}.${pick.between(1, 250)}`, "x-workspace": key, "x-site": "web", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
const { data: { token } } = await (await send("/auth/sign-in", { email: `${who}@${key}.example`, password: "lab-password-1", scope: "cms" })).json();
const rpc = async (method, params) => { const answer = await send("/mcp", { jsonrpc: "2.0", id: 1, method, params }, token); return { status: answer.status, ...(await answer.json()) }; };
const { result: { tools } } = await rpc("tools/list", {});
if (calls === "list") { for (const { name, description, inputSchema } of tools) console.log(name, Object.keys(inputSchema.properties ?? {}).join(","), "|", description.slice(0, 110)); process.exit(); }
const seen = ["custom-cases", "products", "orders", "web", "main", "nope"], words = ["", " ", "web", "Web", "home", "2027-02-30", "2027-01-05T09:00", "null", "🌿", "x".repeat(6000), "../..", "'; drop table", "<b>hi</b>", "published", "draft"];
function value(schema = {}, name = "") {
  if (name === "workspace") return key;
  if (name === "site") return pick.chance(0.98) ? "web" : "nope";
  if (pick.chance(0.03)) return pick.pick([null, [], {}, "", -1, true, "all"]);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return pick.pick(schema.enum);
  if (schema.anyOf || schema.oneOf) return value(pick.pick(schema.anyOf ?? schema.oneOf), name);
  const type = Array.isArray(schema.type) ? pick.pick(schema.type) : schema.type;
  if (type === "object" || schema.properties) { const out = {}; for (const [field, inner] of Object.entries(schema.properties ?? {})) if (schema.required?.includes(field) ? (/^(workspace|site)$/.test(field) || pick.chance(0.98)) : pick.chance(0.35)) out[field] = value(inner, field); if (!schema.properties) out[pick.pick(["title", "slug", "x"])] = pick.pick(words); return out; }
  if (type === "array") return Array.from({ length: pick.between(0, 3) }, () => value(schema.items, name));
  if (type === "integer" || type === "number") return pick.pick([0, 1, 2, -1, 25, 1e9, 1.5]);
  if (type === "boolean") return pick.chance(0.5);
  return pick.pick(pick.chance(0.6) ? seen : words);
}
const totals = {}, odd = [];
const learn = (data, depth = 0) => { if (depth > 5 || !data || typeof data !== "object") return; for (const [name, entry] of Object.entries(data)) { if (typeof entry === "string" && /^(id|key|slug|version|modifiedAt|collectionId|recordId)$/.test(name) && entry.length < 80 && seen.length < 400) seen.push(entry); else learn(entry, depth + 1); } };
const ending = /^(delete_(site|workspace)|remove_member|update_workspace|set_member_role)$/; // They work, and would end the visit.
const usable = tools.filter(({ name }) => !ending.test(name));
const reads = tools.filter(({ annotations, name }) => annotations?.readOnlyHint || /^(list|read|get)/.test(name));
for (let i = 0; i < Number(calls); i++) {
  const tool = pick.pick(i < 25 ? reads : usable), args = value({ ...tool.inputSchema, type: "object" });
  const before = Date.now(), answer = await rpc("tools/call", { name: tool.name, arguments: args }).catch((error) => ({ status: 0, error: { message: String(error) } }));
  const text = answer.result?.content?.map(({ text: line }) => line).join(" ") ?? JSON.stringify(answer.error ?? answer);
  if (!answer.result?.isError) try { learn(JSON.parse(text)); } catch { /* prose */ }
  const kind = answer.result ? answer.result.isError ? "refused" : "done" : `http ${answer.status}`;
  totals[kind] = (totals[kind] ?? 0) + 1;
  const strange = answer.status >= 500 || (kind !== "done" && !/-32602/.test(text) && /50\d|internal|undefined|TypeError|reading '|unavailable|ECONN|PGRST|violates|syntax/i.test(text.slice(0, 700))) || Date.now() - before > 8000;
  if (strange) odd.push([tool.name, JSON.stringify(args).slice(0, 300), text.slice(0, 300)]);
  appendFileSync(`${folder}/calls.jsonl`, JSON.stringify({ at: new Date().toISOString(), key, seed, tool: tool.name, kind, ms: Date.now() - before, args: JSON.stringify(args).slice(0, 400), text: text.slice(0, 400), strange }) + "\n");
}
console.log(seed, who, JSON.stringify(totals), "odd", odd.length); for (const line of odd.slice(0, 12)) console.log("  ", line.join("  |  "));
