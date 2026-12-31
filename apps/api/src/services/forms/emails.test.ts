import assert from "node:assert/strict";
import test from "node:test";
import { config } from "../../../api/index.js";
import { answersEmail, personOf, replyAddress, summaryEmails } from "./emails.js";
import { GATHER_SECONDS } from "./waiting-emails.js";

const address = "https://source.example.test/workspaces/cedar/main#forms/";
const person = (index: number, message = "Hello there") =>
  personOf(`id-${index}`, { submittedBy: `Person ${index}`, email: `p${index}@example.test`, phone: `+27 82 000 ${index}`, message });

test("only one plain address can become the reply address", () => {
  for (const good of ["lee@buyer.test", " lee@buyer.test ", "o'brien+shop@mail.buyer.co.za"]) assert.equal(replyAddress(good), good.trim());
  for (const bad of [
    "", undefined, null, 4, ["lee@buyer.test"], "lee", "lee@buyer", "a@b.test,c@d.test", "a@b.test;c@d.test", "a@b.test c@d.test",
    "Lee <lee@buyer.test>", "<lee@buyer.test>", "\"a b\"@buyer.test", "lee@buyer.test\r\nBcc: all@list.test", "lee@buyer.test\nBcc: x@y.test",
    "lee@buyer.test\0", "lee@[127.0.0.1]", "a..b@buyer.test", "x".repeat(250) + "@buyer.test"
  ]) assert.equal(replyAddress(bad), undefined, JSON.stringify(bad)?.slice(0, 60));
});

test("a separate email replies to the person, and says so when it can't", () => {
  const mail = answersEmail("Cedar", person(1), address + "id-1");
  assert.equal(mail.replyTo, "p1@example.test");
  assert.doesNotMatch(mail.text, /won't reach/);
  const nameless = answersEmail("Cedar", personOf("x", { message: "Call me", email: "" }), address + "x");
  assert.equal(nameless.replyTo, undefined);
  assert.match(nameless.text, /Pressing Reply won't reach this person/);
  assert.notDeepEqual(mail.headers, answersEmail("Cedar", person(1), address).headers, "Gmail never stacks two people");
});

test("the email names the form, whether it is built in, set up in Source or only on the website", () => {
  const text = (values: Parameters<typeof personOf>[1]) => answersEmail("Cedar", personOf("x", { message: "Hi", ...values })).text;
  assert.match(text({ form: "contact" }), /^Form: Contact\n/);
  assert.match(text({ form: "custom-invoices", customFields: JSON.stringify({ formLabel: "Invoices & refunds", fields: [] }) }), /^Form: Invoices & refunds\n/);
});

test("one person alone gets the normal email", () => {
  const [{ ids, mail }, ...rest] = summaryEmails("Cedar", [person(7)], address);
  assert.deepEqual([ids, rest.length, mail.replyTo, mail.subject], [["id-7"], 0, "p7@example.test", "New form submission from Cedar"]);
});

test("a summary holds everyone's full details, escaped, with an address to write to", () => {
  const people = Array.from({ length: 30 }, (_, index) => person(index + 1, `Message ${index + 1}\n<b>x</b>`));
  people.push(personOf("odd", { submittedBy: "<script>", email: "a@b.test\"><img src=x>", message: "Hi" }));
  const [{ ids, mail }, ...rest] = summaryEmails("Cedar", people, address);
  assert.equal(rest.length, 0, "one email");
  assert.equal(ids.length, 31);
  assert.equal(mail.subject, "31 more form submissions from Cedar");
  assert.equal(mail.replyTo, undefined);
  for (let index = 1; index <= 30; index++) {
    for (const part of [`Person ${index}`, `p${index}@example.test`, `+27 82 000 ${index}`, `Message ${index}`, address + "id-" + index]) {
      assert.ok(mail.text.includes(part) && mail.html.includes(part), part);
    }
    assert.ok(mail.html.includes(`<a href="mailto:p${index}@example.test">`));
  }
  assert.doesNotMatch(mail.html, /<script>|<img|<b>/);
  assert.equal(mail.html.match(/mailto:/g)?.length, 30);
});

test("someone who doesn't use Source gets the same answers without a link", () => {
  const people = [person(1), person(2)];
  const mails = [answersEmail("Cedar", person(1)), summaryEmails("Cedar", people)[0].mail, summaryEmails("Cedar", [person(1)])[0].mail];
  for (const mail of mails) {
    for (const part of ["Person 1", "p1@example.test", "+27 82 000 1", "Hello there"]) assert.ok(mail.text.includes(part) && mail.html.includes(part), part);
    assert.doesNotMatch(mail.text + mail.html, /undefined|Source|#forms/);
  }
  const flood = summaryEmails("Cedar", Array.from({ length: 1000 }, (_, index) => person(index, "é".repeat(5000)))).at(-1)!.mail;
  assert.match(flood.text, /Someone who uses Source can read the answers/);
  assert.doesNotMatch(flood.text + flood.html, /undefined|have a link/);
});

test("a flood's short line has the phone number, not another answer with cell in its name", () => {
  const customFields = JSON.stringify({ formLabel: "x", fields: [
    { key: "why", label: "Cancellation reason", value: "Moved away" }, { key: "cell", label: "Cell number", value: "082 555" }, { key: "m", label: "Message", value: "é".repeat(5000) }
  ] });
  const people = Array.from({ length: 400 }, (_, index) => personOf(`id-${index}`, { submittedBy: `P${index}`, email: `p${index}@example.test`, customFields }));
  assert.match(summaryEmails("Cedar", people, address).at(-1)!.mail.text, /P399, p399@example\.test, 082 555\n/);
});

test("a summary never changes another answer that is called Email", () => {
  const customFields = JSON.stringify({ formLabel: "Trade", fields: [
    { key: "wantsEmail", label: "Email", value: false }, { key: "partner", label: "Email", value: "partner@b.test" }
  ] });
  const lee = personOf("lee", { submittedBy: "Lee", email: "lee@b.test", customFields });
  const [{ mail }] = summaryEmails("Cedar", [lee, person(1)], address);
  for (const kept of ["<br>No<", "<br>partner@b.test<", 'href="mailto:lee@b.test"']) assert.ok(mail.html.includes(kept), kept);
  assert.ok(!mail.html.includes("mailto:partner"));
});

test("a summary Gmail would cut off is split, and a flood of long messages stays bounded without losing anyone", () => {
  const check = (people: ReturnType<typeof person>[], most: number) => {
    const mails = summaryEmails("Cedar", people, address);
    assert.ok(mails.length <= most, `${mails.length} emails`);
    assert.deepEqual(mails.flatMap(({ ids }) => ids), people.map(({ id }) => id));
    for (const { ids, mail } of mails) {
      assert.ok(Buffer.byteLength(mail.html) < 100_000 || ids.length === 1);
      for (const id of ids) assert.ok(mail.html.includes(address + id + '"') && mail.text.includes(address + id));
    }
    return mails;
  };
  const rush = check(Array.from({ length: 200 }, (_, index) => person(index, "m".repeat(400))), 3);
  assert.match(rush[0].mail.subject, /^200 more form submissions from Cedar \(1 of [23]\)$/);
  const flood = check(Array.from({ length: 1000 }, (_, index) => person(index, "é".repeat(5000))), 16);
  assert.match(flood.at(-1)!.mail.text, /too many to write out in full/);
  assert.match(flood.at(-1)!.mail.text, /Person 999, p999@example\.test, \+27 82 000 999/);
  // Fields chosen to fill up the short lines, and text that grows when it is escaped.
  const crafted = JSON.stringify({ formLabel: "x", fields: Array.from({ length: 38 }, (_, index) => ({ key: "_".repeat(index) + "name", label: "Name", value: "'".repeat(254) })) });
  check(Array.from({ length: 1000 }, (_, index) => personOf(`id-${index}`, { submittedBy: "'".repeat(200), email: `p${index}@example.test`, customFields: crafted })), 25);
  // Custom answers can be larger than a whole email.
  check(Array.from({ length: 4 }, (_, index) => person(index, "&".repeat(60_000))), 4);
});

test("the server stays up long enough to wait and then send", () => {
  assert.ok(config.maxDuration - GATHER_SECONDS >= 120);
});
