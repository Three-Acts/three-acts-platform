import assert from "node:assert/strict";
import test from "node:test";
import { createWebsiteClient } from "../site.js";
import { createApiClient } from "../transport/api-client.js";
import { readTrainingResource } from "./training.js";

test("training reads are scoped, uncached, cancellable and resource-specific", async () => {
  const controller = new AbortController();
  let calls = 0;
  let signal: AbortSignal | null | undefined;
  const { apiFetch } = createApiClient({
    workspace: "cedar", site: "portal", getAuthToken: () => "session",
    fetch: async (url, init) => {
      calls++;
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("X-Workspace"), "cedar");
      assert.equal(headers.get("X-Site"), "portal");
      assert.equal(headers.get("Authorization"), "Bearer session");
      assert.equal(init?.cache, "no-store");
      assert.equal(url, calls === 3 ? "/api/auth/training/guide" : "/api/auth/training/lesson");
      signal = init?.signal;
      if (calls === 1) {
        // Cancelling while the request is in flight reaches the fetch.
        controller.abort();
        assert.equal(signal?.aborted, true);
      }
      return Response.json({ ok: true, data: { resource: "lesson", text: "Lesson " + calls } });
    }
  });
  await assert.rejects(readTrainingResource(apiFetch, "lesson", { signal: controller.signal }), { kind: "aborted" });
  assert.equal(await readTrainingResource(apiFetch, "lesson"), "Lesson 2");
  await assert.rejects(readTrainingResource(apiFetch, "guide"), /could not be read/);
});

test("the website client checks the active bearer on each download and propagates a downgrade", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture");
    return calls === 1
      ? Response.json({ ok: true, data: { resource: "guide", text: "Exercise" } })
      : Response.json({ ok: false, error: { code: "training_mentor_required", message: "Mentor access required." } }, { status: 403 });
  };
  const website = createWebsiteClient({ workspace: "cedar", site: "portal", storage: null });
  website.session.set({
    token: "fixture", expiresAt: new Date(Date.now() + 60_000).toISOString(),
    user: { id: "student", email: "student@example.test", name: "Student", scope: "shop" }
  });
  assert.equal(await website.training.read("guide"), "Exercise");
  await assert.rejects(website.training.read("guide"), { status: 403, code: "training_mentor_required" });
  assert.equal(website.session.getToken(), "fixture");
});
