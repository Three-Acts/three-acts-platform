import assert from "node:assert/strict";
import test from "node:test";
import { sampleAgency } from "../../domains/agency/sample.js";
import { SupabaseAgencyStore } from "./store.js";

test("the agency is sent again only after it changed", async (t) => {
  let version = 7;
  const asked: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const known = new URL(input).searchParams.get("version");
    asked.push(known);
    return Response.json(known === `neq.${version}` ? [] : [{ version, document: sampleAgency() }]);
  });
  const store = new SupabaseAgencyStore("https://shared.invalid", "fixture");
  const first = await store.read();
  assert.equal(first?.version, 7);
  assert.equal(await store.read(first!), first, "nothing changed");
  version = 8;
  assert.equal((await store.read(first!))?.version, 8);
  assert.deepEqual(asked, [null, "neq.7", "neq.7"]);
});
