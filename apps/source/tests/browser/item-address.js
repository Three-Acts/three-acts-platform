// The address names the open item, so a reload or a shared link reopens it.
// - A new item nothing was typed in is removed by a reload, which lands on the table.
// - A link pasted into the same tab opens what it names, in another area too, and Back returns.
// Fixture: one article made with New, deleted through the API after.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss());
  const records = collection => `${env.api}/api/cms/collections/${collection}/records`;
  const heading = page.locator('[data-record-heading]');
  const opens = async title => { await heading.filter({ hasText: title }).waitFor(); };
  const hash = () => page.evaluate(() => window.location.hash);
  let headers;
  let madeId;
  try {
    ({ headers } = await env.signIn(page, env));
    const first = async collection => (await (await page.request.get(records(collection), { headers })).json()).data.records[0];
    const [article, product] = [await first('articles'), await first('products')];

    await env.openCollection(page, 'Articles');
    await page.getByRole('button', { name: 'New Article', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    await title.waitFor();
    check(!(await hash()).includes('/'), 'an untouched new item is not in the address');
    await page.reload();
    await page.getByRole('grid', { name: 'Articles table', exact: true }).waitFor();
    check(await page.getByText('could not be loaded').count() === 0, 'a reload right after New lands on the table');

    await page.getByRole('button', { name: 'New Article', exact: true }).click();
    await title.waitFor();
    const name = `Address fixture ${Date.now()}`;
    await title.fill(name);
    await page.waitForFunction(() => window.location.hash.startsWith('#cms/articles/'));
    madeId = (await hash()).split('/').pop();
    await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(el => el.textContent === 'Saved'));
    await page.reload();
    await opens(name);
    check(true, 'once something is typed, a reload reopens it');

    await page.evaluate(next => { window.location.hash = next; }, `#cms/articles/${article.id}`);
    await opens(article.values.title);
    check(true, 'a link pasted into this tab opens its item');
    await page.evaluate(next => { window.location.hash = next; }, `#ecommerce/products/${product.id}`);
    await opens(product.values.title ?? product.values.name);
    check(/shop|commerce/i.test(await page.locator('nav[aria-label="Site"] [aria-current="page"]').getAttribute('aria-label') ?? ''), 'in its own area');
    await page.goBack();
    await opens(article.values.title);
    check(await hash() === `#cms/articles/${article.id}`, 'Back returns to the item before it');
    return { results };
  } finally {
    if (madeId) await page.request.delete(`${records('articles')}/${madeId}`, { headers }).catch(() => {});
    await ctx.close();
  }
}
