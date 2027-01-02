import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { giveAccess, googleProperties } from "../src/lib/google-access";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Call = { method: string; path: string; body?: unknown };

/** Answers in order, and returns what was asked. */
function google(...answers: Array<{ status?: number; json: unknown }>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer token");
    calls.push({ method: init?.method ?? "GET", path: String(input).split("/v1alpha/")[1], ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const { json, status = 200 } = answers.shift()!;
    return Response.json(json, { status });
  };
  return calls;
}

const SOURCE = "reports@agency.example";
const people = (...roles: string[]) => ({ json: { accessBindings: [{ name: "properties/2/accessBindings/9", user: "Reports@agency.example", roles }] } });

test("properties are listed from every page, under their account", async () => {
  const calls = google(
    { json: { accountSummaries: [{ displayName: "Cedar House", propertySummaries: [{ property: "properties/1", displayName: "Shop" }] }, { displayName: "Empty" }], nextPageToken: "more" } },
    { json: { accountSummaries: [{ displayName: "Fieldwork", propertySummaries: [{ property: "properties/2" }] }] } }
  );
  assert.deepEqual(await googleProperties("token"), [{ id: "1", name: "Shop", account: "Cedar House" }, { id: "2", name: "2", account: "Fieldwork" }]);
  assert.match(calls[1].path, /pageToken=more/);
});

test("Source becomes an Editor of the one property", async () => {
  const calls = google({ json: {} }, { json: {} });
  await giveAccess("token", "2", SOURCE);
  assert.deepEqual(calls[1], { method: "POST", path: "properties/2/accessBindings", body: { user: SOURCE, roles: ["predefinedRoles/editor"] } });
});

test("access it already has is kept, and a lower role is raised", async () => {
  for (const role of ["editor", "admin"]) {
    const calls = google(people(`predefinedRoles/${role}`));
    await giveAccess("token", "2", SOURCE);
    assert.equal(calls.length, 1);
  }
  const calls = google(people("predefinedRoles/viewer", "predefinedRoles/no-cost-data"), { json: {} });
  await giveAccess("token", "2", SOURCE);
  assert.deepEqual(calls[1], {
    method: "PATCH", path: "properties/2/accessBindings/9", body: { user: SOURCE, roles: ["predefinedRoles/editor", "predefinedRoles/no-cost-data"] }
  });
});

test("someone who isn’t an Administrator is told so", async () => {
  google({ status: 403, json: {} });
  await assert.rejects(giveAccess("token", "2", SOURCE), { status: 403, message: "This Google account isn’t an Administrator there." });
});
