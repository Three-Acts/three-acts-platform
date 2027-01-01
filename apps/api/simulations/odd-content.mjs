// Fills a site from browser-site.mjs with the content people really paste: `node odd-content.mjs <workspace key>`.
// Build the template on it afterwards and look at the pages.
const key = process.argv[2], base = "http://127.0.0.1:5300/api";
let token;
async function call(method, path, body) {
  const answer = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-workspace": key, "x-site": "web", ...(token && { authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
  const { data, error } = await answer.json();
  if (error) console.log(method, path, answer.status, error.message); return data;
}
({ token } = await call("POST", "/auth/sign-in", { email: `admin@${key}.example`, password: "lab-password-1", scope: "cms" }));
const settings = (await call("GET", "/cms/collections/site-settings/records")).records[0], queued = [];
const queue = async (collection, rows) => { const done = await call("POST", `/cms/collections/${collection}/status`, { recordIds: rows.map(({ id }) => id), publishStatus: "queued_to_publish" }); queued.push(...(done ?? []).map((row) => ({ collectionId: collection, id: row.id, modifiedAt: row.modifiedAt }))); };
const add = async (collection, values) => { const row = await call("POST", `/cms/collections/${collection}/records`, { values }); if (row) await queue(collection, [row]); };
const site = await call("PUT", `/cms/collections/site-settings/records/${settings.id}`, { expectedModifiedAt: settings.modifiedAt, record: { ...settings, publishStatus: "draft", values: { ...settings.values, siteName: "Müller & Söhne <Bakers>", languages: "fr, ar", languagePicker: true, locale: "en_ZA" } } });
if (site) await queue("site-settings", [site]);
const products = (await call("GET", "/cms/collections/products/records")).records, first = products[0], category = first.values.category;
let n = 0;
const product = (title, slug, description, more = {}) => add("products", { title, slug, description, shortDescription: "A short summary.", sku: `ODD-${++n}`, category, price: 10, currency: first.values.currency, availability: first.values.availability, inventory: 5, ...more });
await product("Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnungsentwurf", "long-word", "<p>" + "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz".repeat(3) + "</p>");
await product("<script>alert('title')</script>", "script", "<p>Before</p><script>alert(1)</script><img src=x onerror=alert(2)><a href=\"javascript:alert(3)\">click</a><p>After</p>");
await product("خبز المخبز", "arabic", "<p>نص عربي مع English inside و 123</p>", { translations: JSON.stringify({ fr: { title: "Pain", description: "<p>Du pain</p>", shortDescription: "Pain" }, ar: { title: "خبز", description: "<p>خبز</p>", shortDescription: "خبز" } }) });
await product("Pasted from Word", "word", "<p class=MsoNormal style='margin:0cm;color:red'><span lang=EN-US style='font-size:40pt'>Big red <o:p></o:p></span></p><table border=1><tr><td>One</td><td>" + "wide cell ".repeat(30) + "</td></tr></table><ul><li>“Smart quotes” – and dashes…</li></ul>" + "<p>&nbsp;</p>".repeat(12));
await product("{braces} ${dollar} %7B 100% & more; the end's \"near\" 🌿👩‍👩‍👧", "symbols", "<p>{nothing} {{mustache}} ${x} &amp; &lt;b&gt;</p>");
await product("Very long", "very-long", "<h2>Part</h2>" + "<p>Sentence after sentence. </p>".repeat(2500), { shortDescription: "Goes on and on. ".repeat(60) });
await product("Free", "free", "", { price: 0 }); await product("Dear", "dear", "", { price: 1234567.89 }); await product("Third of a cent", "third", "", { price: 9.999 });
await product("Cheaper than before?", "before", "", { compareAtPrice: 5 }); await product("Nothing left", "none", "", { inventory: 0 });
await product("Capital address", "Old_Address.html", "<p>x</p>");
const rows = (await call("GET", "/cms/collections/page-settings/records")).records; console.log("page settings", rows.length);
await add("page-settings", { pageName: "Shop", pagePath: "/shop", metaTitle: "Shop \"now\" <b>&</b> later", metaDescription: "Line one\nline two" });
const { environments } = await call("GET", "/cms/publishing");
const done = await call("POST", "/cms/publish", { target: "production", scope: "selected", version: environments.production.version, reviewed: queued });
console.log("published", queued.length, JSON.stringify(done).slice(0, 200));
