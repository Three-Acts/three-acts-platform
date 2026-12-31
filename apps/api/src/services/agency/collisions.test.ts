import assert from "node:assert/strict";
import test from "node:test";
import { AgencyError, createWorkspace } from "../../domains/agency/index.js";
import { sampleAgency, SAMPLE_PEOPLE as people } from "../../domains/agency/sample.js";
import { loadAgency, mutateAgency, setAgencyStoreForTests } from "./service.js";
import { MemoryAgencyStore } from "./store.js";

/** Another server that gets its write in before some of ours. */
class SharedStore extends MemoryAgencyStore {
  writes = 0;
  constructor(private readonly lost: (attempt: number) => boolean) { super(sampleAgency()); }
  override async write(...[doc, expected]: Parameters<MemoryAgencyStore["write"]>) {
    if (this.lost(++this.writes)) {
      const now = (await this.read())!;
      await super.write({ ...now.doc, settings: { ...now.doc.settings } }, now.version);
    }
    return super.write(doc, expected);
  }
}

test("people who change different things at the same time all succeed, in a few writes", async (t) => {
  const store = new SharedStore((attempt) => attempt % 3 === 0);
  setAgencyStoreForTests(store);
  t.after(() => setAgencyStoreForTests(undefined));
  const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) =>
    mutateAgency(createWorkspace, people.cameron.id, { name: `Client ${i}`, slug: `collision-${i % 29}` })));
  const refused = results.filter((result) => result.status === "rejected");
  assert.equal(refused.length, 1, "only the address that was used twice is refused");
  assert.match(String(refused[0].reason), /address/i);
  const { doc } = await loadAgency({ fresh: true });
  assert.equal(doc.workspaces.filter(({ slug }) => slug.startsWith("collision-")).length, 29);
  assert.ok(store.writes < 40, `${store.writes} writes`);
});

test("a write that never gets its turn says so", async (t) => {
  setAgencyStoreForTests(new SharedStore(() => true));
  t.after(() => setAgencyStoreForTests(undefined));
  await assert.rejects(mutateAgency(createWorkspace, people.cameron.id, { name: "Late", slug: "late" }, 200), /at the same time/);
});

test("a change that the database refuses doesn't take the others with it", async (t) => {
  let first = true;
  class Refusing extends MemoryAgencyStore {
    override async write(...[doc, expected]: Parameters<MemoryAgencyStore["write"]>) {
      // The first write loses, so the rest wait together.
      if (first) { first = false; return null; }
      if (doc.workspaces.some(({ slug }) => slug === "refused")) throw new AgencyError(409, "conflict", "In use.");
      return super.write(doc, expected);
    }
  }
  setAgencyStoreForTests(new Refusing(sampleAgency()));
  t.after(() => setAgencyStoreForTests(undefined));
  const results = await Promise.allSettled(["one", "refused", "two", "three"].map((slug) =>
    mutateAgency(createWorkspace, people.cameron.id, { name: slug, slug })));
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected", "fulfilled", "fulfilled"]);
});
