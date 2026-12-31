import assert from "node:assert/strict";
import test from "node:test";
import type { CmsRecord, PersonDetails } from "../src/cms/types.ts";
import { createMockPeople } from "../src/cms/mock-people.ts";
import { createRestCmsBackend } from "../src/cms/rest-backend.ts";
import { alreadyGone, cancels, doneTitle, goes, gone, hasDetails, left, stays, todo } from "../src/components/people/delete-details.ts";

const person: PersonDetails = {
  email: "nia@example.com", revision: "v1", name: "Nia Roast", accountId: "login", profile: ["Name", "Email", "Postal code"],
  submissions: [
    { form: "Contact", submittedAt: "2026-10-01T10:00:00.000Z" },
    { form: "Tasting", submittedAt: "2026-10-02T10:00:00.000Z", booking: { type: "sessions", start: "2099-01-09T10:00", end: "2099-01-09T11:30", ahead: true } }
  ],
  reviews: 1, orders: 2, checkouts: 1, payments: 0, mentions: [{ id: "message", form: "Contact", submittedAt: "2026-10-03T10:00:00.000Z", from: "Sam" }], signInOnly: true
};
const labels = (rows: { label: string }[]) => rows.map(({ label }) => label);

test("the two deletes say what goes and what stays", () => {
  const records = ["Customer profile", "1 form submission", "1 booking", "1 review", "1 unpaid checkout"];
  assert.deepEqual(labels(goes(person, "details")), ["Sign-in", ...records]);
  assert.deepEqual(labels(stays(person, "details")), ["2 orders", "1 other message", "Outside this website"]);
  assert.deepEqual(labels(goes(person, "sign-in")), ["Sign-in"]);
  assert.deepEqual(labels(stays(person, "sign-in")), [...records, "2 orders", "1 other message", "Outside this website"]);
  assert.match(cancels(person), /^This cancels an upcoming booking\. /);
  assert.equal(cancels({ ...person, submissions: [] }), "");
});

test("the result names what is left, and what somebody still has to do", () => {
  assert.equal(doneTitle(person, "details"), "Nia Roast’s details deleted, except on 2 orders");
  assert.equal(doneTitle({ ...person, name: "" }, "sign-in"), "Sign-in deleted");
  assert.deepEqual(labels(left(person, "details")), ["2 orders"]);
  assert.equal(gone(person, "details", "Main"), "Sign-in, customer profile, 1 form submission, 1 booking, 1 review and 1 unpaid checkout deleted from Main, for nia@example.com.");
  const [booking, message, payment, account, copies] = todo({ ...person, payments: 1, accountsAt: "Shop" }, (id) => `#forms/${id}`);
  assert.match(booking.text, /^Tell them their booking is cancelled:\nTasting, /);
  assert.match(booking.action!.href, /^mailto:nia%40example\.com\?subject=Your%20booking%20is%20cancelled&body=Tasting/);
  assert.match(message.text, /Contact, .*2026, from Sam$/);
  assert.deepEqual(message.action, { label: "Open message", href: "#forms/message" });
  assert.match(payment.text, /once their open payment is settled/);
  assert.match(copies.text, /exported files/);
  assert.equal(account.text, "Delete their account on Shop as well.");
  assert.equal(alreadyGone(person, { ...person, submissions: [] }), " Already deleted: 1 form submission and 1 booking.");
  assert.equal(alreadyGone(person, person), "");
  assert.match(gone(person, "sign-in", "Main"), /can’t sign in to Main any more, or sign up again/);
  assert.equal(hasDetails({ ...person, accountId: null, profile: null, submissions: [], reviews: 0, checkouts: 0 }), false);
});

test("the address travels in the body, never in a URL", async () => {
  const sent: unknown[] = [];
  const backend = createRestCmsBackend({
    async apiFetch<T>(path: string, init?: RequestInit) {
      sent.push([path, init?.method, JSON.parse(String(init?.body))]);
      return person as T;
    }
  });
  assert.equal(await backend.people?.personDetails?.({ email: person.email }), person);
  await backend.people?.deletePersonDetails?.({ email: person.email, revision: "v1" });
  assert.deepEqual(sent, [
    ["/cms/people/details", "POST", { email: person.email }],
    ["/cms/people/details/delete", "POST", { email: person.email, revision: "v1" }]
  ]);
});

test("the sample site deletes one person and keeps orders and everyone else", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout: (done: () => void) => done() } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const record = (id: string, values: CmsRecord["values"]): CmsRecord => ({ id, values, publishStatus: "published", createdAt: "2026-10-01T10:00:00.000Z", modifiedAt: "2026-10-01T10:00:00.000Z" });
  const records = {
    customers: [record("nia", { name: "Nia", email: "nia@example.com" }), record("tania", { name: "Tania", email: "tania@example.com" })],
    "form-submissions": [record("mine", { email: "Nia@example.com", form: "contact" }), record("hers", { email: "tania@example.com", form: "contact" })],
    "product-reviews": [record("review", { customerEmail: "nia@example.com" })],
    orders: [record("order", { customerEmail: "nia@example.com" })]
  };
  const mock = createMockPeople(records);
  const seen = await mock.personDetails!({ email: "nia@example.com" });
  assert.deepEqual([seen.submissions.length, seen.reviews, seen.orders, seen.mentions], [1, 1, 1, []]);
  await assert.rejects(mock.deletePersonDetails!({ email: seen.email, revision: "old" }), { code: "conflict" });
  await mock.deletePersonDetails!({ email: seen.email, revision: seen.revision });
  assert.deepEqual((await mock.listPeople()).map(({ email }) => email), ["tania@example.com"]);
  assert.deepEqual(Object.values(records).map((list) => list.map(({ id }) => id)), [["tania"], ["hers"], [], ["order"]]);
});
