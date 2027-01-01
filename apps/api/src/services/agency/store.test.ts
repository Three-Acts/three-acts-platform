import assert from "node:assert/strict";
import test from "node:test";
import { sampleAgency } from "../../domains/agency/sample.js";
import { AgencyError } from "../../domains/agency/index.js";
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

test("a value the database can't hold is that change's own fault, and an outage is not", async (t) => {
  let answer = { code: "22P02", message: "invalid input syntax for type json" };
  t.mock.method(globalThis, "fetch", async () => Response.json(answer, { status: 400 }));
  const store = new SupabaseAgencyStore("https://shared.invalid", "fixture");
  await assert.rejects(store.write(sampleAgency(), 7), AgencyError);
  answer = { code: "57014", message: "canceling statement due to statement timeout" };
  await assert.rejects(store.write(sampleAgency(), 7), (error) => !(error instanceof AgencyError));
});
