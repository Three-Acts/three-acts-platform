import assert from "node:assert/strict";
import { test } from "node:test";
import { alertEmail, CONFIRMATION_MESSAGE, confirmationEmail, sampleOrder, type EmailedOrder } from "./order-email.js";

const shop = { name: "Cedar & Clay", url: "https://cedar.example" };
const order = sampleOrder("ZAR", true);
const confirm = (change: Partial<EmailedOrder> = {}, message?: string) => confirmationEmail(shop, { ...order, ...change }, { message, replies: true });
/** The lines under the items, as text. */
const totals = (change: Partial<EmailedOrder>) => confirm(change).text.split("\n\n")[4].split("\n");

test("every total comes from the saved order, and the parts only show when they add up to what was paid", () => {
  for (const [change, lines] of [
    [{}, ["Subtotal before VAT: R700.00", "Delivery: R95.00", "VAT: R105.00", "Total paid (ZAR): R900.00"]],
    [{ vat: 0, total: 795 }, ["Subtotal: R700.00", "Delivery: R95.00", "Total paid (ZAR): R795.00"]],
    [{ delivery: 0, total: 805 }, ["Subtotal before VAT: R700.00", "Delivery: Free", "VAT: R105.00", "Total paid (ZAR): R805.00"]],
    [{ delivers: false, delivery: 0, total: 805 }, ["Subtotal before VAT: R700.00", "VAT: R105.00", "Total paid (ZAR): R805.00"]],
    [{ discount: 70, discountCode: "SPRING", total: 830 },
      ["Subtotal before VAT: R700.00", "Discount (SPRING): −R70.00", "Delivery: R95.00", "VAT: R105.00", "Total paid (ZAR): R830.00"]],
    [{ delivers: false, delivery: 30, total: 835 }, ["Subtotal before VAT: R700.00", "Collection: R30.00", "VAT: R105.00", "Total paid (ZAR): R835.00"]],
    // An older order can hold a subtotal that already has the VAT in it.
    [{ subtotal: 805 }, ["Total paid (ZAR): R900.00", "VAT in this total: R105.00"]],
    [{ subtotal: 0.1, delivery: 0.2, vat: 0, total: 0.3 }, ["Subtotal: R0.10", "Delivery: R0.20", "Total paid (ZAR): R0.30"]]
  ] as const) assert.deepEqual(totals(change), lines);
  assert.match(confirm({ currency: "KES" }).text, /Total paid \(KES\): KES\s900\.00/);
  assert.match(confirm({ currency: "USD" }).text, /Total paid \(USD\): \$900\.00/);
});

test("the buyer reads the shop's own words, or the standard ones", () => {
  assert.equal(confirm().subject, "Your order from Cedar & Clay");
  assert.ok(confirm().text.includes(CONFIRMATION_MESSAGE));
  const own = confirm({}, "  Packed by hand.\nThank you!  ");
  assert.ok(own.text.includes("Packed by hand.\nThank you!") && own.html.includes("Packed by hand.<br>Thank you!"));
  assert.ok(!own.text.includes(CONFIRMATION_MESSAGE));
  assert.match(confirm().text, /Reply to this email/);
  assert.doesNotMatch(confirmationEmail(shop, order, { replies: false }).text, /[Rr]eply/);
  assert.match(confirm({ delivers: false }).text, /Billing address:\nThandi/);
  assert.match(confirm({ delivers: true }).text, /Delivery address:\nThandi/);
});

test("nothing a buyer or the shop typed becomes markup or a second header line", () => {
  const nasty = `<img src=x onerror="a">'&`;
  const typed: Partial<EmailedOrder> = {
    buyer: { name: `${nasty}\r\nBcc: x@example.test`, email: "x@example.test", phone: nasty }, notes: nasty, address: [nasty], discountCode: nasty,
    number: nasty, items: [{ title: nasty, sku: nasty, quantity: 1, total: 700 }], discount: 0
  };
  const named = { name: `${nasty}\nBcc: y@example.test`, url: `https://cedar.example/"><script>` };
  const mails = [
    confirmationEmail(named, { ...order, ...typed }, { message: nasty, replies: true }),
    alertEmail(named, { ...order, ...typed }, `https://source.example/"><script>`), alertEmail(named, { ...order, ...typed })
  ];
  for (const { html, subject } of mails) {
    assert.doesNotMatch(html, /<img|<script|onerror="/);
    assert.doesNotMatch(subject, /[\r\n]/);
    assert.ok(subject.length <= 200);
  }
});

test("the shop gets everything it needs to send the order, and a link when the reader can open it", () => {
  const notes = "Leave at the gate";
  for (const url of ["https://source.example/#order", undefined]) {
    const { html, subject, text } = alertEmail(shop, { ...order, notes }, url);
    assert.equal(subject, "New order: R900.00 from Thandi Mokoena");
    for (const part of ["thandi@example.com", "+27 82 555 0143", "12 Loop Street", notes, "TA-4b1f0c52"]) assert.ok(text.includes(part) && html.includes(part), part);
    assert.match(text, /2 x Stoneware mug \(MUG-01\): R360\.00/);
    assert.equal(text.includes("Open the order in Source: https://source.example/#order"), Boolean(url));
  }
});
