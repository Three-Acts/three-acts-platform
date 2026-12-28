// The address names the open item, so a reload or a shared link reopens it.
// - A new item nothing was typed in is removed by a reload, which lands on the table.
// - A link pasted into the same tab opens what it names, in another area too, and Back returns.
// - The open page and person are in it too.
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
    check(await page.getByText('no longer available').count() === 0, 'a reload right after New lands on the table');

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

    // Pages and People keep a list of their own.
    await env.openSection(page, 'Pages');
    await page.waitForFunction(() => window.location.hash.startsWith('#pages/'));
    const landing = await hash();
    const pages = await (await page.request.get(records('page-settings'), { headers })).json();
    const other = pages.data.records.find(({ id }) => !landing.endsWith(encodeURIComponent(id)));
    await page.evaluate(next => { window.location.hash = next; }, `#pages/${encodeURIComponent(other.id)}`);
    const pageName = page.getByRole('textbox', { name: /^Page name/ });
    const shows = () => page.waitForFunction(([title]) => document.title.startsWith(title), [other.values.pageName]);
    await shows();
    await page.reload();
    await shows();
    check(await pageName.inputValue() === other.values.pageName, 'a reload stays on the page that was open, named in the tab');

    const mock = await ctx.newPage();
    await env.signInMock(mock, '/workspaces/cedar-house/main#people');
    await mock.getByRole('grid').getByRole('row').nth(1).click();
    await mock.waitForFunction(() => window.location.hash.startsWith('#people/'));
    const person = await mock.locator('[data-record-heading]').innerText();
    check((await mock.title()).startsWith(person), 'the tab names the open person');
    await mock.reload();
    check(await mock.locator('[data-record-heading]').innerText() === person, 'and a reload reopens them');
    await mock.getByRole('button', { name: 'Back to people', exact: true }).click();
    await mock.waitForFunction(() => window.location.hash === '#people');
    check(true, 'closing them takes them out of the address');
    return { results };
  } finally {
    if (madeId) await page.request.delete(`${records('articles')}/${madeId}`, { headers }).catch(() => {});
    await ctx.close();
  }
}
