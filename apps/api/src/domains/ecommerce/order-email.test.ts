import assert from "node:assert/strict";
import { test } from "node:test";
import { alertEmail, CONFIRMATION_MESSAGE, confirmationEmail, sampleOrder, type EmailedOrder } from "./order-email.js";

const shop = { name: "Cedar & Clay", url: "https://cedar.example" };
const order = sampleOrder("ZAR", { delivers: true, vat: true });
const confirm = (change: Partial<EmailedOrder> = {}, message?: string) => confirmationEmail(shop, { ...order, ...change }, { message, replies: true });
/** The lines under the items, as text. */
const totals = (change: Partial<EmailedOrder>) => confirm(change).text.split("\n\n")[4].split("\n");

test("the lines add up to what was paid, on the same footing as the items above them", () => {
  const plain = { subtotal: 805, vat: 0 };
  // R805 with 15% VAT in it, 10% off: R724.50, of which R94.50 is VAT.
  const cut = { discount: 70, discountCode: "SPRING", vat: 94.5 };
  for (const [name, change, lines] of [
    ["VAT in the prices", {}, ["Subtotal: R805.00", "Delivery: R95.00", "Total paid (ZAR): R900.00", "Includes VAT of R105.00"]],
    ["and in a fee saved without it", { delivery: 82.61, vat: 117.39 }, ["Subtotal: R805.00", "Delivery: R95.00", "Total paid (ZAR): R900.00", "Includes VAT of R117.39"]],
    ["a discount", { ...cut, total: 819.5 },
      ["Subtotal: R805.00", "Discount (SPRING): \u2212R80.50", "Delivery: R95.00", "Total paid (ZAR): R819.50", "Includes VAT of R94.50"]],
    ["a discount, and VAT in the fee", { ...cut, delivery: 82.61, vat: 106.89, total: 819.5 },
      ["Subtotal: R805.00", "Discount (SPRING): \u2212R80.50", "Delivery: R95.00", "Total paid (ZAR): R819.50", "Includes VAT of R106.89"]],
    ["a small order, to the cent", { ...cut, items: [{ title: "Card", sku: "", quantity: 1, price: 20, total: 20 }], subtotal: 17.39, discount: 1.74, delivery: 86.09, vat: 15.26, total: 117 },
      ["Subtotal: R20.00", "Discount (SPRING): \u2212R2.00", "Delivery: R99.00", "Total paid (ZAR): R117.00", "Includes VAT of R15.26"]],
    ["nothing to add up", { delivers: false, delivery: 0, total: 805 }, ["Total paid (ZAR): R805.00", "Includes VAT of R105.00"]],
    ["free delivery", { delivery: 0, total: 805 }, ["Subtotal: R805.00", "Delivery: Free", "Total paid (ZAR): R805.00", "Includes VAT of R105.00"]],
    ["VAT on top", { subtotal: 805, vat: 120.75, total: 1020.75 }, ["Subtotal: R805.00", "Delivery: R95.00", "VAT: R120.75", "Total paid (ZAR): R1,020.75"]],
    ["no VAT", { ...plain }, ["Subtotal: R805.00", "Delivery: R95.00", "Total paid (ZAR): R900.00"]],
    ["no VAT, one line", { ...plain, delivers: false, delivery: 0, total: 805 }, ["Total paid (ZAR): R805.00"]],
    ["sold abroad, without the VAT in the prices", { vat: 0, total: 795 }, ["Subtotal without VAT: R700.00", "Delivery: R95.00", "Total paid (ZAR): R795.00"]],
    ["a sum that doesn't add up", { subtotal: 805 }, ["Total paid (ZAR): R900.00", "Includes VAT of R105.00"]]
  ] as [string, Partial<EmailedOrder>, string[]][]) assert.deepEqual(totals(change), lines, name);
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
  const unanswered = confirmationEmail(shop, order, { replies: false }).text;
  assert.ok(!/[Rr]eply/.test(unanswered) && unanswered.includes("Visit https://cedar.example"));
  assert.match(confirm({ delivers: false }).text, /Billing address:\nThandi/);
  assert.match(confirm({ delivers: true }).text, /Delivery address:\nThandi/);
});

test("an order the buyer collects never reads as a delivery", () => {
  const collected: EmailedOrder = { ...order, delivers: false, collected: true, address: [], delivery: 0, total: 805 };
  const buyer = confirmationEmail(shop, collected, { replies: true }).text;
  const staff = alertEmail(shop, collected).text;
  for (const text of [buyer, staff]) assert.doesNotMatch(text, /Delivery|address:/);
  assert.match(buyer, /Collection:\nWe’ll contact you when your order is ready/);
  assert.match(staff, /Collection:\nDon’t ship this order\./);
});

test("nothing a buyer or the shop typed becomes markup or a second header line", () => {
  const nasty = `<img src=x onerror="a">'&`;
  const typed: Partial<EmailedOrder> = {
    buyer: { name: `${nasty}\r\nBcc: x@example.test`, email: "x@example.test", phone: nasty }, notes: nasty, address: [nasty], discountCode: nasty,
    number: nasty, items: [{ title: nasty, sku: nasty, quantity: 1, price: 700, total: 700 }], discount: 0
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
    assert.match(text, /Stoneware mug \(MUG-01\)\n2 x R180\.00: R360\.00/);
    assert.equal(text.includes("Open the order: https://source.example/#order"), Boolean(url));
  }
});
