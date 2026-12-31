import assert from "node:assert/strict";
import test from "node:test";
import type { CmsRecord, PersonDetails } from "../src/cms/types.ts";
import { createMockPeople } from "../src/cms/mock-people.ts";
import { createRestCmsBackend } from "../src/cms/rest-backend.ts";
import { alreadyGone, cancels, doneTitle, goes, gone, hasDetails, left, removed, stays, todo, together } from "../src/components/people/delete-details.ts";

const person: PersonDetails = {
  email: "nia@example.com", revision: "v1", name: "Nia Roast", accountId: "login", profile: ["Name", "Email", "Postal code"],
  submissions: [
    { form: "Contact", submittedAt: "2026-10-01T10:00:00.000Z" },
    { form: "Tasting", submittedAt: "2026-10-02T10:00:00.000Z", booking: { type: "sessions", start: "2099-01-09T10:00", end: "2099-01-09T11:30", ahead: true } }
  ],
  reviews: 1, orders: 2, checkouts: 1, payments: 0, broughtBy: true, mentions: [{ id: "message", form: "Contact", submittedAt: "2026-10-03T10:00:00.000Z", from: "Sam" }], signInOnly: true
};
const labels = (rows: { label: string }[]) => rows.map(({ label }) => label);

test("the two deletes say what goes and what stays", () => {
  const records = ["Customer profile", "1 form submission", "1 booking", "1 review", "1 unpaid checkout", "Ads and pages that brought them"];
  assert.deepEqual(labels(goes(person, "details")), ["Sign-in", ...records]);
  assert.deepEqual(labels(stays(person, "details")), ["2 orders", "1 message mentioning them", "Outside this website"]);
  assert.deepEqual(labels(goes(person, "sign-in")), ["Sign-in"]);
  assert.deepEqual(labels(stays(person, "sign-in")), [...records, "2 orders", "1 message mentioning them", "Outside this website"]);
  assert.match(cancels(person), /^This cancels an upcoming booking\. /);
  assert.equal(cancels({ ...person, submissions: [] }), "");
});

test("messages carry the date they have in the inbox, on the site's clock", () => {
  const late = { ...person, submissions: [{ form: "Contact", submittedAt: "2026-12-31T23:10:00.000Z" }], mentions: [{ id: "message", form: "Refer", submittedAt: "2026-12-31T23:20:00.000Z", from: "Sam" }] };
  const value = (rows: { label: string; value: string }[], label: string) => rows.find((row) => row.label.includes(label))!.value;
  assert.equal(value(goes(late, "details", "Africa/Johannesburg"), "form submission"), "Contact, 1 Jan 2027");
  assert.equal(value(goes(late, "details", "UTC"), "form submission"), "Contact, 31 Dec 2026");
  assert.match(value(stays(late, "details", "Africa/Johannesburg"), "mentioning"), /^Refer, 1 Jan 2027, from Sam/);
  assert.match(todo(late, "details", String, "Africa/Johannesburg")[1].text, /Refer, 1 Jan 2027, from Sam$/);
});

test("the result names what is left, and what somebody still has to do", () => {
  assert.equal(doneTitle(person, "details"), "Nia Roast’s details deleted, except on 2 orders");
  assert.equal(doneTitle({ ...person, name: "" }, "sign-in"), "Sign-in deleted");
  assert.deepEqual(labels(left(person, "details")), ["2 orders"]);
  assert.equal(gone(person, "details", "Main"), "Sign-in, customer profile, 1 form submission, 1 booking, 1 review, 1 unpaid checkout and ads and pages that brought them deleted from Main, for nia@example.com.");
  const [booking, message, payment, account, copies] = todo({ ...person, payments: 1, accountsAt: "Shop" }, "details", (id) => `#forms/${id}`);
  assert.match(booking.text, /^Tell them their details are deleted, their orders stay, any open payment stays until it’s settled, any account on Shop is separate and their booking is cancelled:\nTasting, /);
  assert.match(booking.action!.href, /^mailto:nia%40example\.com\?subject=Your%20details%20are%20deleted%20and%20your%20booking%20is%20cancelled&body=We%20deleted%20your%20details%20from%20our%20website\.%0AWe%20kept%20your%20orders\.%0AAny%20open%20payment.*%0AAny%20account%20or%20orders%20you%20have%20on%20Shop.*%0ACancelled%3A%20Tasting/);
  assert.match(message.text, /Contact, .*2026, from Sam$/);
  assert.deepEqual(message.action, { label: "Open message", href: "#forms/message" });
  assert.match(payment.text, /once their open payment is settled/);
  assert.match(copies.text, /exported files/);
  assert.equal(account.text, "Delete any account they have on Shop as well.");
  assert.equal(todo({ ...person, orders: 0, submissions: [] }, "details", String)[0].text, "Tell them their details are deleted.");
  assert.deepEqual(todo(person, "sign-in", String).map(({ text }) => text), ["Tell them you deleted their sign-in and kept their other details."]);
  assert.match(gone(person, "sign-in", "Main"), /can’t sign in to Main any more, or sign up again/);
  assert.equal(hasDetails({ ...person, accountId: null, profile: null, submissions: [], reviews: 0, checkouts: 0, broughtBy: false }), false);
  // Somebody who only ordered as a guest.
  const guest = { ...person, accountId: null, profile: null, submissions: [], reviews: 0, checkouts: 0 };
  assert.equal(hasDetails(guest), true);
  assert.equal(gone(guest, "details", "Main"), "Ads and pages that brought them deleted from Main, for nia@example.com.");
});

test("a delete that stopped halfway counts only what went", () => {
  const [message, booking] = person.submissions;
  const later = { form: "Contact", submittedAt: "2026-10-05T10:00:00.000Z" };
  // Three messages: two went, and one arrived meanwhile.
  const three = { ...person, submissions: [message, message, { ...message, submittedAt: "2026-10-04T10:00:00.000Z" }, booking] };
  const now = { ...person, submissions: [message, later], orders: 3 };
  const went = removed(three, now);
  assert.equal(alreadyGone(went), " Already deleted: 2 form submissions and 1 booking.");
  // The result has both goes, and what stays as it is by then.
  const all = together(went, now);
  assert.deepEqual([all.submissions.length, all.reviews, all.accountId, all.orders], [5, 1, "login", 3]);
  assert.match(todo(all, "details", String)[0].text, /booking is cancelled/);
  // Nothing went, and something arrived.
  assert.equal(hasDetails(removed(person, { ...person, submissions: [...person.submissions, later], reviews: 2 })), false);
  // A booking that somebody moved is still there.
  const moved = { ...booking, booking: { ...booking.booking!, start: "2099-01-10T10:00", end: "2099-01-10T11:30" } };
  assert.equal(hasDetails(removed(person, { ...person, submissions: [message, moved] })), false);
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
    orders: [record("order", { customerEmail: "nia@example.com", visitSource: "{\"pages\":[\"/\"]}" })]
  };
  const mock = createMockPeople(records);
  const seen = await mock.personDetails!({ email: "nia@example.com" });
  assert.deepEqual([seen.submissions.length, seen.reviews, seen.orders, seen.broughtBy, seen.mentions], [1, 1, 1, true, []]);
  await assert.rejects(mock.deletePersonDetails!({ email: seen.email, revision: "old" }), { code: "conflict" });
  await mock.deletePersonDetails!({ email: seen.email, revision: seen.revision });
  assert.deepEqual((await mock.listPeople()).map(({ email }) => email), ["tania@example.com"]);
  assert.deepEqual(Object.values(records).map((list) => list.map(({ id }) => id)), [["tania"], ["hers"], [], ["order"]]);
  const after = await mock.personDetails!({ email: "nia@example.com" });
  assert.deepEqual([after.orders, after.broughtBy], [1, false]);
});
