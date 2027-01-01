// People using Source in a real browser against the lab: `node browser.mjs <site id> [journey...]`.
// Source must run on SOURCE_URL with VITE_CMS_BACKEND=rest and API_ORIGIN=http://127.0.0.1:5300.
import { createRequire } from "node:module";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { random } from "./client.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const lab = process.env.LAB_DIR, source = process.env.SOURCE_URL ?? "http://localhost:5194";
const [id, ...wanted] = process.argv.slice(2);
const site = JSON.parse(readFileSync(`${lab}/runs/browser/${id}.json`, "utf8"));
const shots = `${lab}/runs/browser/shots`;
mkdirSync(shots, { recursive: true });
const [first, second] = site.collections;
const api = async (path, { token, ...init } = {}) => (await (await fetch(`http://127.0.0.1:5300/api${path}`, { ...init, headers: { "content-type": "application/json", "x-workspace": site.key, "x-site": site.slug, ...(token && { authorization: `Bearer ${token}` }) } })).json());
const browser = await chromium.launch();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function open(journey, who = "admin", options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, ...options });
  const page = await context.newPage();
  page.trouble = [];
  page.on("pageerror", (error) => page.trouble.push(`page error: ${error.message}`));
  page.on("console", (line) => { if (line.type() === "error" && !/Failed to load resource|ERR_/.test(line.text())) page.trouble.push(`console: ${line.text().slice(0, 300)}`); });
  page.on("response", (answer) => { if (answer.status() >= 500 && !answer.url().endsWith("/schedules")) page.trouble.push(`${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname}`); });
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(`${source}/workspaces/${site.key}/${site.slug}`);
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(`${who}@${site.key}.example`);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill("lab-password-1");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await nav(page).waitFor({ timeout: 40000 });
  page.token = await page.evaluate(() => JSON.parse(localStorage.getItem("three-acts:cms-session:v1")).session.token);
  page.shot = (name) => page.screenshot({ path: `${shots}/${id}-${journey}-${name}.png` });
  return page;
}
const nav = (page) => page.getByRole("navigation", { name: "Site", exact: true });
const section = (page, name) => nav(page).getByRole("button", { name, exact: true }).click();
const collection = async (page, { label }) => { await section(page, "CMS"); await page.getByRole("button", { name: new RegExp(`^${label}\\s+\\d+$`) }).click(); await page.getByRole("grid").waitFor(); };
const items = async (token, { id: key }) => (await api(`/cms/collections/${key}/records?limit=200`, { token })).data.records;
const notices = (page) => page.locator("[data-cms-toast]").allInnerTexts();
const state = (page) => page.locator('[role="status"]').allInnerTexts();
/** Lets the request reach the API and loses the answer, `times` times. */
async function loseAnswers(page, method, pattern, times = 1) {
  let left = times;
  await page.route(pattern, async (route) => {
    if (route.request().method() !== method || left <= 0) return route.fallback();
    left--;
    await route.fetch().catch(() => undefined);
    await route.abort("connectionreset");
  });
}

const journeys = {
  async "new-lost"(check) {
    const page = await open("new-lost");
    await collection(page, first);
    const before = (await items(page.token, first)).length;
    await loseAnswers(page, "POST", "**/records*");
    await page.getByRole("button", { name: /^New / }).first().click();
    await wait(2500); await page.shot("clicked"); check("after New it shows", [await notices(page), (await items(page.token, first)).length - before]);
    await page.getByRole("textbox", { name: /^Title/ }).fill("Made on a bad line", { timeout: 4000 });
    await wait(4000); await page.shot("after");
    check("says", [await notices(page), await state(page)]);
    for (let i = 0; i < 2; i++) { const retry = page.getByRole("button", { name: /Retry|Try again|Save/, includeHidden: true }).first(); if (await retry.count()) { await retry.click({ force: true }).catch(() => undefined); await wait(2500); } }
    await page.shot("retried");
    const made = (await items(page.token, first)).filter(({ values }) => values.title === "Made on a bad line");
    check("One item is made although the first answer was lost", made.length === 1, { made: made.map(({ values }) => values.slug), before, after: (await items(page.token, first)).length, notices: await notices(page) });
    return page;
  },
  async "save-lost"(check) {
    const page = await open("save-lost");
    await collection(page, first);
    await page.getByRole("row").nth(1).getByRole("gridcell").first().click();
    const title = page.getByRole("textbox", { name: /^Title/ });
    await title.waitFor();
    await loseAnswers(page, "PUT", "**/records/**");
    await title.fill("Saved, but nobody heard");
    await wait(4500); await page.shot("after");
    const seen = [await notices(page), await state(page)];
    await title.pressSequentially(" of it"); await wait(4500); await page.shot("typed-on");
    const kept = (await items(page.token, first)).some(({ values }) => values.title === "Saved, but nobody heard of it");
    check("Typing on after a lost answer ends saved, without a false conflict", kept && !/elsewhere|someone/i.test(JSON.stringify([seen, await notices(page)])), { kept, seen, now: await notices(page) });
    return page;
  },
  async "two-editors"(check) {
    const [a, b] = await Promise.all([open("two-a", "admin"), open("two-b", "editor")]);
    for (const page of [a, b]) { await collection(page, second); await page.getByRole("row").nth(1).getByRole("gridcell").first().click(); await page.getByRole("textbox", { name: /^Title/ }).waitFor(); }
    await a.getByRole("textbox", { name: /^Title/ }).fill("First person's words"); await wait(3000);
    await b.getByRole("textbox", { name: /^Title/ }).fill("Second person's words"); await wait(4000);
    await b.shot("conflict");
    const said = await notices(b);
    check("The second person is told, and the first one's words stay", said.length > 0 && (await items(a.token, second)).some(({ values }) => values.title === "First person's words"), said);
    check("The second person's words are still on screen", (await b.getByRole("textbox", { name: /^Title/ }).inputValue()) === "Second person's words", "gone");
    a.trouble.push(...b.trouble); await b.context().close();
    return a;
  },
  async "offline"(check) {
    const page = await open("offline");
    await collection(page, second);
    await page.getByRole("row").nth(2).getByRole("gridcell").first().click();
    const title = page.getByRole("textbox", { name: /^Title/ }); await title.waitFor();
    await page.context().setOffline(true);
    await title.fill("Written on the train"); await wait(5000); await page.shot("offline");
    const said = [await notices(page), await state(page)];
    await page.context().setOffline(false); await wait(9000); await page.shot("online");
    let kept = (await items(page.token, second)).some(({ values }) => values.title === "Written on the train");
    check("saved by itself when the network is back", kept, said);
    if (!kept) { await page.getByRole("button", { name: /Retry/, includeHidden: true }).first().click({ force: true }); await wait(3000); kept = (await items(page.token, second)).some(({ values }) => values.title === "Written on the train"); }
    check("The words written offline are saved after a retry", kept, said);
    return page;
  },
  async "publish-lost"(check) {
    const page = await open("publish-lost");
    await collection(page, second);
    await page.getByRole("row").nth(2).getByRole("gridcell").first().click();
    const title = page.getByRole("textbox", { name: /^Title/ }); await title.waitFor();
    await title.fill(`Publish me ${Date.now()}`); await wait(2500);
    await page.getByRole("button", { name: "Queue to publish", exact: true }).click(); await wait(2000);
    await loseAnswers(page, "POST", "**/api/cms/publish");
    await page.getByRole("button", { name: "Publish site", exact: true }).click(); await wait(2000); await page.shot("dialog");
    const buttons = await page.getByRole("button").allInnerTexts();
    const go = page.getByRole("dialog").getByRole("button", { name: /^Publish/ }).last();
    if (await go.count()) await go.click(); else check("found the publish button", false, buttons);
    await wait(9000); await page.shot("after");
    check("publish after a lost answer says", [await notices(page), await state(page), (await page.getByRole("dialog").allInnerTexts()).join(" ").slice(0, 600)]);
    await page.getByRole("button", { name: "Try again", includeHidden: true }).first().click({ force: true }).catch(() => undefined); await wait(12000); await page.shot("again");
    check("after Try again it says", [await notices(page), await state(page), (await page.locator("body").innerText()).slice(0, 700)]);
    return page;
  },
  async "impatient"(check) {
    const page = await open("impatient");
    await collection(page, first);
    const before = (await items(page.token, first)).length;
    await page.getByRole("button", { name: /^New / }).first().dblclick(); await wait(1500);
    const title = page.getByRole("textbox", { name: /^Title/ });
    await title.fill("Clicked twice"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(3500);
    const made = (await items(page.token, first)).length - before;
    check("A double click on New makes at most one item", made <= 1, made);
    for (let i = 0; i < 6; i++) { await page.goBack().catch(() => undefined); await page.goForward().catch(() => undefined); }
    await wait(1500); await page.shot("back-forward");
    check("The screen still works after Back and Forward", await nav(page).isVisible(), await page.locator("body").innerText().then((text) => text.slice(0, 200)));
    return page;
  },
  async "leave"(check) {
    const page = await open("leave");
    await collection(page, second);
    await page.getByRole("row").nth(1).getByRole("gridcell").first().click();
    const title = page.getByRole("textbox", { name: /^Title/ }); await title.waitFor();
    await title.fill("Closed the tab at once");
    await page.reload(); await nav(page).waitFor(); await wait(2500);
    const kept = (await items(page.token, second)).some(({ values }) => values.title === "Closed the tab at once");
    check("Words typed just before a reload are kept", kept, "lost");
    return page;
  },
  async "signed-out"(check) {
    const page = await open("signed-out");
    await collection(page, second);
    await page.getByRole("row").nth(1).getByRole("gridcell").first().click();
    const title = page.getByRole("textbox", { name: /^Title/ }); await title.waitFor();
    await page.route("**/api/cms/**", (route) => route.fulfill({ status: 401, json: { ok: false, error: { code: "unauthorized", message: "Your session has expired. Sign in again." } } }));
    await title.fill("Typed after the session ended"); await wait(4000); await page.shot("expired");
    check("says when the session ends", [await notices(page), (await page.locator("body").innerText()).slice(0, 400)]);
    check("The words are still there to copy", (await page.getByRole("textbox", { name: /^Title/ }).inputValue().catch(() => "")) === "Typed after the session ended", "gone");
    return page;
  },
  /** Spreadsheets as people really save them: Excel's semicolons and old letters, the wrong file, and an answer lost on the way back. */
  async "spreadsheet"(check) {
    const page = await open("spreadsheet");
    const start = async (name, buffer) => {
      await page.goto(`${source}/workspaces/${site.key}/${site.slug}`);
      await collection(page, first);
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer) });
      await wait(1500);
    };
    const count = async (word) => (await items(page.token, first)).filter((item) => JSON.stringify(item).includes(word)).length;
    for (const [name, bytes] of [["photo.jpg.csv", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])], ["empty.csv", ""], ["book.csv", Buffer.from("PK\u0003\u0004xl/worksheets/sheet1.xml", "latin1")]]) {
      await start(name, bytes);
      await page.shot(`wrong-${name}`);
      check(`What ${name} shows`, [...await notices(page), await page.getByRole("heading").first().innerText()]);
    }
    const tag = `Sheet${Date.now().toString(36)}`;
    const rows = Array.from({ length: 12 }, (_, i) => `${tag} caf\u00e9 ${i}`);
    await start("excel.csv", Buffer.from(`Name;Summary\r\n${rows.map((name) => `${name};"Half; price"`).join("\r\n")}\r\n;;\r\n`, "latin1"));
    await page.shot("header");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await wait(800);
    await page.shot("map");
    await loseAnswers(page, "POST", "**/api/cms/**");
    const send = page.getByRole("button", { name: /^Import \d+/ });
    check("Import button", await send.innerText());
    await send.click();
    await wait(3000);
    await page.shot("lost");
    check("After the lost answer", await notices(page));
    const again = page.locator("[data-cms-toast] button", { hasText: "Try again" }).last();
    if (await again.isVisible()) { await again.click(); await wait(4000); }
    await page.shot("again");
    const stored = await count(tag);
    check("Trying again doesn't import the rows twice", stored === 12, { stored, notices: await notices(page) });
    return page;
  },
  /** Reception adds a booking by phone, the answer gets lost, and they press the button again. */
  async "desk"(check) {
    const page = await open("desk");
    const name = `Phone ${Date.now().toString(36)}`;
    await section(page, "Forms");
    await page.getByRole("button", { name: /^Booking/ }).first().click();
    await wait(1000);
    await page.getByRole("button", { name: /Calendar/ }).or(page.getByRole("radio", { name: /Calendar/ })).last().click();
    await page.locator("[data-toolbar-action=add-booking]").click();
    await wait(800);
    await page.shot("panel");
    await page.getByLabel("Name", { exact: false }).last().fill(name);
    await page.getByText("Choose a time").click();
    await page.getByRole("option").nth(3).click();
    await wait(600);
    await page.shot("filled");
    await loseAnswers(page, "POST", "**/api/cms/bookings");
    const add = page.locator("button[type=submit]", { hasText: "Add booking" });
    await add.click();
    await wait(2500);
    await page.shot("lost");
    check("After the lost answer", await page.getByRole("alert").allInnerTexts());
    if (await add.isVisible()) await add.click();
    await wait(2500);
    await page.shot("again");
    const { records } = (await api("/cms/collections/form-submissions/records?limit=100", { token: page.token })).data;
    const made = records.filter(({ values }) => values.submittedBy === name).length;
    check("One booking, not two", made === 1, { made });
    return page;
  },
  /** Looks at a page before publishing it. `preview-site` in the lab folder names the website that has a renderer. */
  async "preview"(check) {
    const page = await open("preview");
    await page.getByRole("button", { name: "Preview", exact: true }).first().click();
    const frame = page.frameLocator("iframe").first();
    const started = Date.now();
    await frame.locator("h1, h2").first().waitFor({ timeout: 40000 });
    check("Seconds until the page shows", Math.round((Date.now() - started) / 100) / 10);
    await page.shot("home");
    const before = page.url();
    await frame.locator("a[href]").nth(3).click({ timeout: 5000 }).catch(() => undefined);
    await wait(9000);
    await page.shot("after-link");
    check("A link in the preview doesn't leave Source", new URL(page.url()).origin === new URL(before).origin, page.url());
    await Promise.all(["Refresh preview", "Refresh preview"].map((name) => page.getByRole("button", { name }).click({ timeout: 3000 }).catch(() => undefined)));
    await wait(9000);
    await page.shot("refreshed");
    check("Notices", await notices(page));
    return page;
  },
  async "monkey"(check, seed = "a", options = {}) {
    const page = await open(`monkey-${seed}`, Number(seed) % 2 ? "admin" : "editor", options);
    const pick = random(`monkey${seed}`);
    const trail = [];
    let blank;
    const until = Date.now() + 45_000;
    while (Date.now() < until) {
      if (page.url() === "about:blank") await page.goto(`${source}/workspaces/${site.key}/${site.slug}`);
      const targets = await page.locator('button:visible, a:visible, [role="gridcell"]:visible, [role="menuitem"]:visible, [role="option"]:visible, input:visible, textarea:visible, [contenteditable="true"]:visible').all().catch(() => []);
      if (!targets.length && (blank = (blank ?? 0) + 1) < 12) { await wait(1000); continue; }
      if (targets.length) blank = 0;
      else { check("Something is left to click", false, trail.slice(-8)); await page.shot("empty"); break; }
      const target = targets[Math.floor(pick.next() * targets.length)];
      const name = await target.evaluate((node) => `${node.tagName.toLowerCase()}:${(node.getAttribute("aria-label") || node.innerText || node.getAttribute("name") || "").slice(0, 40)}`, undefined, { timeout: 500 }).catch(() => "");
      if (/Log out|Sign out|Back to .* sites|Switch site|three acts/i.test(name)) continue;
      trail.push(name);
      const before = page.trouble.length;
      if (/^(input|textarea)/.test(name) && pick.chance(0.8)) await target.fill(pick.pick(["", "abc", "-1", "9999999999999", "<b>x</b>", "é🌿", "https://", "x".repeat(300)]), { timeout: 600 }).catch(() => undefined);
      else if (pick.chance(0.15)) await target.dblclick({ timeout: 600 }).catch(() => undefined);
      else await target.click({ timeout: 600 }).catch(() => undefined);
      if (pick.chance(0.12)) await page.keyboard.press(pick.pick(["Escape", "Enter", "Tab", "Backspace", "Control+z"])).catch(() => undefined);
      if (pick.chance(0.05)) await page.goBack({ timeout: 2000 }).catch(() => undefined);
      if (!page.url().startsWith(`${source}/workspaces/${site.key}/${site.slug}`)) await page.goto(`${source}/workspaces/${site.key}/${site.slug}`);
      const text = await page.locator("body").innerText({ timeout: 2000 }).catch(() => "");
      const odd = /undefined|\[object Object\]|NaN\b|Something went wrong|Invalid Date/.exec(text);
      if (odd) { page.trouble.push(`shows “${text.slice(Math.max(0, odd.index - 80), odd.index + 80).replace(/\n/g, " / ")}”`); await page.shot(`odd-${page.trouble.length}`); }
      if (page.trouble.length > before) { page.trouble[page.trouble.length - 1] += `  [after: ${trail.slice(-5).join(" > ")}]`; if (page.trouble.length > 12) break; }
    }
    for (let i = 0; i < 25 && !(await page.locator("body").innerText().then((text) => text.length > 40).catch(() => false)); i++) await wait(1000);
    check(`${trail.length} random clicks leave a working screen`, await page.locator("body").innerText().then((text) => text.length > 40), trail.slice(-6));
    await page.shot("end");
    return page;
  }
};
for (const entry of wanted.length ? wanted : Object.keys(journeys)) {
  const [name, seed] = entry.split(":");
  const checks = [];
  const check = (what, passed, detail) => checks.push(typeof passed === "boolean" ? { name: what, passed, ...(passed ? {} : { detail }) } : { note: what, detail: passed });
  let page;
  try { page = await journeys[name](check, seed, seed?.startsWith("9") ? { viewport: { width: 390, height: 844 }, hasTouch: true } : {}); }
  catch (error) { checks.push({ name: "The journey could be finished", passed: false, detail: error.message.slice(0, 500) }); }
  const row = { at: new Date().toISOString(), site: id, journey: entry, checks, trouble: [...new Set(page?.trouble ?? [])] };
  appendFileSync(`${lab}/runs/browser/journeys.jsonl`, JSON.stringify(row) + "\n");
  console.log(entry, JSON.stringify(checks.filter(({ passed }) => passed !== true)).slice(0, 1800), row.trouble.length ? `\n   TROUBLE ${row.trouble.join("\n   ").slice(0, 2500)}` : "");
  await page?.context().close();
}
await browser.close();
