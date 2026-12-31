// Visitors on a real website built from the template: `node visit.mjs <workspace key> <port> <network> <journey...>`.
import { createRequire } from "node:module";
import { appendFileSync } from "node:fs";
import { networks, random } from "./client.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [key, port, network, ...wanted] = process.argv.slice(2);
const lab = process.env.LAB_DIR;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const call = async (path, { token, ...init } = {}) => (await (await fetch(`http://127.0.0.1:5300/api${path}`, { ...init, headers: { "content-type": "application/json", "x-workspace": key, "x-site": "web", ...(token && { authorization: `Bearer ${token}` }) } })).json());
const admin = (await call("/auth/sign-in", { method: "POST", body: JSON.stringify({ email: `admin@${key}.example`, password: "lab-password-1", scope: "cms" }) })).data.token;
const inbox = async () => (await call("/cms/collections/form-submissions/records?limit=100", { token: admin })).data.records;
const stamp = Date.now().toString(36);
const browser = await chromium.launch();
async function open() {
  const phone = network !== "fibre";
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  page.trouble = [];
  page.on("pageerror", (error) => page.trouble.push(`page error: ${error.message}`));
  page.on("response", (answer) => { if (answer.status() >= 500) page.trouble.push(`${answer.status()} ${answer.url()}`); });
  const pick = random(`${key}${network}${stamp}`), profile = networks[network];
  await page.route("**/api/**", async (route) => {
    const headers = { ...route.request().headers(), "x-lab-address": `100.90.${pick.between(0, 250)}.${pick.between(1, 250)}` };
    await wait(pick.between(...profile.delay));
    if (pick.chance((profile.lostBefore ?? 0) * 1.5)) return route.abort("connectionreset");
    if (pick.chance((profile.lostAfter ?? 0) * 1.5)) { await route.fetch({ headers }).catch(() => undefined); page.lost = (page.lost ?? 0) + 1; return route.abort("connectionreset"); }
    return route.continue({ headers }).catch(() => undefined);
  });
  page.go = (path) => page.goto(`http://localhost:${port}/${path}`);
  page.words = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");
  page.shot = (name) => page.screenshot({ path: `${lab}/runs/browser/shots/web-${key}-${network}-${name}.png`, fullPage: true });
  return page;
}
/** Presses the button until the page says it worked, like a person with little patience. */
async function insist(page, button, done, tries = 7) {
  for (let i = 0; i < tries; i++) {
    const target = page.getByRole("button", { name: button }).first();
    if (await target.isEnabled({ timeout: 1000 }).catch(() => false)) await (i % 2 ? target.click({ timeout: 2000 }) : target.dblclick({ timeout: 2000 })).catch(() => undefined);
    for (let j = 0; j < 12; j++) { if (await done()) return true; await wait(400); }
  }
  return false;
}
/** A page that couldn't load its form says so and offers another try. */
async function loaded(page, what) {
  for (let i = 0; i < 12; i++) {
    if (await page.locator(what).first().isVisible().catch(() => false)) return;
    const again = page.getByRole("main").getByRole("button", { name: /Try again|Retry/ }).first();
    if (await again.isVisible().catch(() => false)) await again.click().catch(() => undefined);
    await wait(900);
  }
}
const journeys = {
  async contact(check, page) {
    const email = `contact-${stamp}@visitor.example`;
    await page.go("contact"); await wait(800);
    await page.getByRole("button", { name: "Send message" }).click(); await wait(500);
    check("An empty form isn't sent", !(await inbox()).some(({ values }) => values.email === email), "sent");
    await page.locator('main [name="name"]').fill("Ann"); await page.locator('main [name="email"]').fill("ann@"); await page.locator('main [name="message"]').fill("Hello 🌿\nIs it open?");
    await page.getByRole("button", { name: "Send message" }).click(); await wait(600);
    await page.locator('main [name="email"]').fill(email);
    const done = await insist(page, /Send message|Try again|Sending/, async () => /thank|received|got your message|message sent|be in touch/i.test(await page.words()));
    await page.shot("contact");
    const kept = (await inbox()).filter(({ values }) => values.email === email).length;
    check("The visitor hears that it arrived", done, (await page.words()).slice(0, 700));
    check("The message arrives exactly once", kept === 1, { kept, lost: page.lost });
  },
  async book(check, page) {
    const path = { appointments: "appointments", reservations: "reservations", sessions: "sessions", "multi-day": "multi-day" }[(await call("/forms/availability?form=custom-booking")).data.availability.type];
    const email = `book-${stamp}@visitor.example`;
    await page.go(`book/${path}`); await wait(1000); await loaded(page, 'main [name="email"]'); await wait(800);
    const say = async () => (await page.words()).slice(0, 700);
    if (path === "appointments") { await page.locator('main [name="service"]').selectOption({ index: 1 }); await wait(600); }
    for (const people of await page.locator('input[name="people"]').all()) await people.fill("2").catch(() => undefined);
    const dates = page.locator('input[type="date"]');
    const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const first = 6 + (Date.now() % 40);
    for (let n = first; n < first + 6; n++) {
      if (await dates.count()) { await dates.first().fill(day(n)); if (await dates.count() > 1) await dates.nth(1).fill(day(n + 3)); await wait(1200); }
      const times = page.locator('main input[type="radio"]:not([disabled]), main [role="radio"]:not([aria-disabled="true"])');
      if (await times.count()) { await times.nth(Math.min(1, await times.count() - 1)).check({ force: true }).catch(() => times.first().click({ force: true })); break; }
      if (path === "multi-day" ) break;
    }
    for (const list of await page.locator("main select").all()) if (!(await list.inputValue())) await list.selectOption({ index: 1 }).catch(() => undefined);
    await wait(500);
    await page.locator('main [name="name"]').fill("Bo"); await page.locator('main [name="email"]').fill(email);
    const done = await insist(page, /^(Book|Reserve|Try again|Booking|Request)/, async () => /thank|booked|confirmed|see you/i.test((await say()).replace(/^.{0,200}/, "") + (await page.locator('[role="status"],[role="alert"]').allInnerTexts()).join(" ")));
    await page.shot("book");
    const kept = (await inbox()).filter(({ values }) => values.email === email);
    check("The visitor hears that it's booked", done, await say());
    check("There is exactly one booking", kept.length === 1, { kept: kept.map(({ values }) => values.booking), lost: page.lost });
  },
  async buy(check, page) {
    const email = `buy-${stamp}@visitor.example`;
    const { products } = (await call("/shop/products")).data;
    const product = [...products].sort((a, b) => b.inventory - a.inventory)[0];
    await page.go("sign-up"); await wait(800);
    await page.locator('main [name="name"]').fill("Cy"); await page.locator('main [name="email"]').fill(email);
    await page.locator('main [name="password"]').fill("a long enough password"); await page.locator('main [name="confirm-password"]').fill("a long enough passwrod");
    await page.getByRole("button", { name: "Create account" }).click(); await wait(500);
    await page.locator('main [name="confirm-password"]').fill("a long enough password");
    const joined = await insist(page, /Create account|Try again/, async () => !/\/sign-up/.test(page.url()));
    await page.shot("signed-up");
    check("An account can be made", joined, (await page.words()).slice(0, 500));
    await page.go(`shop/${product.slug}`); await wait(1000);
    const inCart = await insist(page, /Add to cart|Check availability/, async () => /Added|in your cart|view cart/i.test(await page.words()), 12);
    check("The product reaches the cart", inCart, (await page.words()).slice(0, 500));
    await page.go("cart"); await wait(1500); await page.shot("cart");
    const cart = (await page.words()).slice(0, 500);
    await page.go("checkout"); await wait(2500); await page.shot("checkout");
    await loaded(page, 'main [id="customer.name"], main [name="customer.name"]');
    await page.locator('main [id="customer.name"], main [name="customer.name"]').fill("Cy");
    for (const [field, value] of [["name", "Cy"], ["address", "1 Road"], ["city", "Town"], ["postalCode", "8001"]]) await page.locator(`main [id="shipping.${field}"]`).fill(value);
    await page.locator('main [id="shipping.country"]').selectOption({ label: "South Africa" }); await wait(3000);
    await page.shot("checkout");
    const buttons = await page.locator("main button").allInnerTexts();
    const orders = async () => (await call("/cms/collections/orders/records?limit=100", { token: admin })).data.records.filter(({ values }) => values.customerEmail === email);
    const done = await insist(page, /Place|Pay|Continue|Try again|Confirm/, async () => /complete|order\//.test(page.url()));
    await wait(2500); await page.shot("paid");
    check("The buyer sees that it worked", done, [buttons, cart, (await page.words()).slice(0, 1200)]);
    check("There is exactly one order", (await orders()).length === 1, { orders: (await orders()).length, lost: page.lost });
  }
};
for (const name of wanted) {
  const checks = [], page = await open();
  const check = (what, passed, detail) => checks.push(typeof passed === "boolean" ? { name: what, passed, ...(passed ? {} : { detail }) } : { note: what, detail: passed });
  try { await journeys[name](check, page); } catch (error) { checks.push({ name: "The journey could be finished", passed: false, detail: error.message.slice(0, 400) }); await page.shot(`${name}-stuck`); }
  appendFileSync(`${lab}/runs/browser/visits.jsonl`, JSON.stringify({ at: new Date().toISOString(), site: key, network, journey: name, lost: page.lost ?? 0, checks, trouble: page.trouble }) + "\n");
  console.log(key, network, name, `lost ${page.lost ?? 0}`, JSON.stringify(checks.filter(({ passed }) => passed !== true)).slice(0, 2600), page.trouble.join(" | ").slice(0, 600));
  await page.context().close();
}
await browser.close();
