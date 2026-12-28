import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebsiteClient } from "../site.js";
import {
  reconcileConfiguredFields, validateConfiguredSubmission,
  type CustomFormSubmission, type FormDefinition
} from "./index.js";

const definition: FormDefinition = {
  id: "custom-enquiry", label: "Enquiry", revision: "v1",
  fields: [
    { key: "department", label: "Department", type: "select", required: true, options: [{ value: "studio", label: "Studio" }] },
    { key: "message", label: "Message", type: "textarea", required: true },
    { key: "contact", label: "Additional contact", type: "email" },
    { key: "terms", label: "Terms", type: "boolean", required: true },
    { key: "subject", label: "Subject", type: "text" }
  ]
};
const enquiry: CustomFormSubmission = {
  form: definition.id, revision: definition.revision, email: "visitor@example.test",
  fields: { department: "studio", message: "  A question\nabout timing.  ", terms: true }
};

test("configured validation collects all corrections with server field paths", () => {
  const incorrect = validateConfiguredSubmission(definition, {
    ...enquiry, email: "", name: "A\nB",
    fields: { department: "unknown", message: "  ", contact: "a@", terms: false, subject: "a".repeat(201) }
  });
  assert.ok(!incorrect.ok);
  assert.deepEqual(Object.keys(incorrect.errors).sort(), [
    "email", "fields.contact", "fields.department", "fields.message", "fields.subject", "fields.terms", "name"
  ]);
  const valid = validateConfiguredSubmission(definition, enquiry);
  assert.ok(valid.ok);
  assert.equal(valid.value.answers[0].optionLabel, "Studio");
  assert.equal(valid.value.answers[1].value, "A question\nabout timing.");
  for (const fields of [null, [], { ...enquiry.fields, extra: "" }, { ...enquiry.fields, message: "x\0y" }]) {
    assert.equal(validateConfiguredSubmission(definition, { ...enquiry, fields }).ok, false);
  }
  const empty = { ...definition, fields: [] };
  assert.ok(validateConfiguredSubmission(empty, { ...enquiry, fields: {} }).ok);
  assert.ok(!validateConfiguredSubmission(empty, { ...enquiry, email: "", fields: {} }).ok);
  assert.ok(!validateConfiguredSubmission(empty, { ...enquiry, email: "name\0@example.test", fields: {} }).ok);
});

test("textarea and combined limits include the exact boundary", () => {
  const fields = Array.from({ length: 5 }, (_, index) => ({ type: "textarea" as const, key: "q" + index, label: "Question" }));
  const answers = Object.fromEntries(fields.map(({ key }) => [key, "x".repeat(2000)]));
  function check(length: number) {
    return validateConfiguredSubmission({ ...definition, fields }, { ...enquiry, fields: { ...answers, q4: "y".repeat(length) } });
  }
  assert.ok(check(192).ok);
  const total = check(193);
  assert.ok(!total.ok && total.errors.fields);
  const single = check(2001);
  assert.ok(!single.ok && single.errors["fields.q4"]);
});

test("refresh preserves raw draft values and exposes incompatible answers for review", () => {
  const next: FormDefinition = {
    ...definition, revision: "v2", fields: [
      { ...definition.fields[0], type: "select", options: [{ value: "events", label: "Events" }] },
      definition.fields[1], { ...definition.fields[3], type: "text" }
    ]
  };
  const fields = { ...enquiry.fields, subject: "Draft" };
  assert.deepEqual(reconcileConfiguredFields(definition, next, fields), {
    fields: { message: enquiry.fields.message }, removed: { department: "studio", terms: true, subject: "Draft" }
  });
  assert.deepEqual(reconcileConfiguredFields(definition, { ...definition, id: "custom-other" }, fields), {
    fields: {}, removed: fields
  });
});

test("a changed permission or renamed option requires explicit review, even with a matching key", () => {
  const next: FormDefinition = {
    ...definition, revision: "v3", fields: [
      { key: "department", label: "Department", type: "select", options: [{ value: "studio", label: "Public forum" }] },
      { key: "terms", label: "Subscribe to updates", type: "boolean" }
    ]
  };
  const answers = { department: "studio", terms: true };
  assert.deepEqual(reconcileConfiguredFields(definition, next, answers), { fields: {}, removed: answers });
  assert.deepEqual(reconcileConfiguredFields(definition, next, { department: "", terms: false }), {
    fields: {}, removed: {}
  });
});

test("a public attempt retains one scope, key and private snapshot after a lost response", async (t) => {
  const calls: { site: string; key: string | null; body?: unknown }[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let drop = true;
  globalThis.fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    const site = headers.get("X-Site")!;
    assert.equal(headers.get("X-Workspace"), "studio");
    assert.equal(headers.has("Authorization"), false);
    assert.equal(init?.credentials, "omit");
    const path = init?.body ? "submit" : "definitions?form=custom-enquiry";
    assert.equal(url, `https://${site}.example.test/api/forms/${path}`);
    const key = headers.get("Idempotency-Key");
    calls.push({ site, key, body: init?.body });
    if (init?.body && drop) {
      drop = false;
      throw new Error("Response lost");
    }
    return Response.json({ ok: true, data: init?.body ? { received: true, submissionId: key } : definition });
  };
  function client(site: string) {
    const scoped = createWebsiteClient({ workspace: "studio", site, baseUrl: `https://${site}.example.test/api`, storage: null });
    scoped.session.set({
      token: "private", user: { id: "1", name: "Visitor", email: enquiry.email, scope: "shop" },
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });
    return scoped;
  }
  const first = client("north");
  const other = client("south");
  const form = await first.forms.definition(definition.id);
  const draft = structuredClone(enquiry);
  const attempt = first.forms.createAttempt(draft);
  const pending = attempt.submit();
  assert.equal(attempt.submit(), pending);
  await assert.rejects(pending, (error: Error) => /Response lost/.test(String(error.cause)));
  draft.fields.message = "Changed";
  assert.ok(!attempt.matches(draft));
  assert.ok(attempt.matches(enquiry));
  await other.forms.definition(form.id);
  await attempt.submit();
  await first.forms.createAttempt(enquiry).submit();
  await other.forms.submit(enquiry);
  await other.forms.submit(enquiry);
  assert.deepEqual(calls.map(({ site }) => site), ["north", "north", "south", "north", "north", "south", "south"]);
  assert.ok(calls[1].key);
  assert.deepEqual(calls[1], calls[3]);
  assert.equal(calls[3].body, JSON.stringify(enquiry));
  assert.notEqual(calls[1].key, calls[4].key);
  assert.notEqual(calls[5].key, calls[6].key);
});
