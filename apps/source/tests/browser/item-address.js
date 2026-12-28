// The address names the open item, so a reload or a shared link reopens it.
// - A new item nothing was typed in is removed by a reload, which lands on the table.
// - A link pasted into the same tab opens what it names, in another area too, and Back returns.
// - The open page and person are in it too.
// - It always names what is open: after "Keep editing", while a save is under way, and behind the sign-in dialog.
// Fixtures: one article made with New, deleted through the API after, and one page whose name is put back.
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
  const paste = (next, tab = page) => tab.evaluate(to => { window.location.hash = to; }, next);
  let headers;
  let madeId;
  let restorePage;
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

    await paste(`#cms/articles/${article.id}`);
    await opens(article.values.title);
    check(true, 'a link pasted into this tab opens its item');
    await paste(`#ecommerce/products/${product.id}`);
    await opens(product.values.title ?? product.values.name);
    check(/shop|commerce/i.test(await page.locator('nav[aria-label="Site"] [aria-current="page"]').getAttribute('aria-label') ?? ''), 'in its own area');
    await page.goBack();
    await opens(article.values.title);
    check(await hash() === `#cms/articles/${article.id}`, 'Back returns to the item before it');

    const table = page.getByRole('grid', { name: 'Articles table', exact: true });
    await paste('#cms');
    await table.waitFor();
    check(await heading.count() === 0, 'a link to an area alone closes the item');
    await page.getByRole('searchbox').first().fill('nothing matches this');
    await page.getByText(/No articles match/).waitFor();
    await paste(`#cms/articles/${article.id}`);
    await opens(article.values.title);
    check(await page.getByRole('list', { name: 'Articles list', exact: true }).locator('[aria-current]').count() === 1, 'a link clears a search, so the list beside the item shows it');
    await paste('#cms/articles/deleted-long-ago');
    const gone = page.getByText('This item is no longer available.', { exact: false });
    await gone.first().waitFor();
    await page.goBack();
    await opens(article.values.title);
    await page.goForward();
    await gone.first().waitFor();
    check(await page.getByText('Loading item…').count() === 0, 'Back and Forward to a deleted item say so again');

    // Pages and People keep a list of their own.
    await env.openSection(page, 'Pages');
    await page.waitForFunction(() => window.location.hash.startsWith('#pages/'));
    const landing = await hash();
    const pages = await (await page.request.get(records('page-settings'), { headers })).json();
    const other = pages.data.records.find(({ id }) => !landing.endsWith(encodeURIComponent(id)));
    await paste(`#pages/${encodeURIComponent(other.id)}`);
    const pageName = page.getByRole('textbox', { name: /^Page name/ });
    const shows = () => page.waitForFunction(([title]) => document.title.startsWith(title), [other.values.pageName]);
    await shows();
    await page.reload();
    await shows();
    check(await pageName.inputValue() === other.values.pageName, 'a reload stays on the page that was open, named in the tab');

    const itsHash = await hash();
    const storedPage = async () => (await (await page.request.get(records('page-settings'), { headers })).json()).data.records.find(({ id }) => id === other.id);
    restorePage = async () => {
      const current = await storedPage();
      const answer = await page.request.put(`${records('page-settings')}/${encodeURIComponent(other.id)}`, { headers, data: { expectedModifiedAt: current.modifiedAt, record: { ...current, values: other.values } } });
      if (!answer.ok()) throw new Error(`The page's name wasn't put back: ${answer.status()}`);
    };
    const writes = url => url.pathname.startsWith('/api/cms/collections/page-settings/records/');
    await pageName.fill(`${other.values.pageName} edited`);
    await paste(`#cms/articles/${article.id}`);
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    check(await hash() === itsHash && await pageName.inputValue() === `${other.values.pageName} edited`, '"Keep editing" keeps the page and its address');

    // The API keeps this save, but its answer is lost.
    let lose = true;
    const loseAnswer = async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      if (lose) { lose = false; return route.abort('connectionreset'); }
      await new Promise(resolve => setTimeout(resolve, 600));
      return route.fulfill({ response });
    };
    await page.route(writes, loseAnswer);
    const lost = page.waitForEvent('requestfailed', request => request.method() === 'PUT');
    await page.keyboard.press('Control+s');
    await lost;
    await page.getByRole('alert').filter({ hasText: /./ }).first().waitFor();
    // Typing goes on, and a link is followed while the next save is under way.
    await pageName.fill(`${other.values.pageName} edited again`);
    const sent = page.waitForRequest(request => request.method() === 'PUT');
    await page.keyboard.press('Control+s');
    await sent;
    await paste(`#cms/articles/${article.id}`);
    check(await hash() === itsHash, 'during a save the address stays with the page');
    await opens(article.values.title);
    check(await hash() === `#cms/articles/${article.id}`, 'and the link opens once it is saved');
    await page.unroute(writes, loseAnswer);
    const saved = await storedPage();
    check(saved.values.pageName === `${other.values.pageName} edited again`, 'our own lost save does not count as someone else’s');

    // Signed out in another tab, with typing that isn't saved.
    await paste(`#ecommerce/products/${product.id}`);
    await opens(product.values.title ?? product.values.name);
    await paste(`#cms/articles/${madeId}`);
    await opens(name);
    const refuse = route => route.request().method() === 'PUT' ? route.abort('failed') : route.continue();
    const articleWrites = url => url.pathname.startsWith('/api/cms/collections/articles/records/');
    await page.route(articleWrites, refuse);
    await title.fill(`${name} typed`);
    const beside = await ctx.newPage();
    await beside.goto(new URL('/robots.txt', page.url()).toString());
    await beside.evaluate(() => localStorage.removeItem('three-acts:cms-session:v1'));
    await beside.close();
    const password = page.getByRole('textbox', { name: 'Password', exact: true });
    await password.waitFor();
    await page.goBack();
    await page.waitForTimeout(400);
    check(await password.count() === 1 && await page.getByRole('alertdialog').count() === 0, 'Back opens nothing over the sign-in dialog');
    check(await hash() === `#cms/articles/${madeId}`, 'and the address still names the item behind it');
    await page.unroute(articleWrites, refuse);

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
    await paste('#people/nobody', mock);
    await mock.getByText('This person is no longer available').first().waitFor();
    check(await mock.evaluate(() => window.location.hash) === '#people', 'a link to someone who is gone says so');
    return { results };
  } finally {
    await restorePage?.().catch(error => results.push(`FAIL ${error.message}`));
    if (madeId) await page.request.delete(`${records('articles')}/${madeId}`, { headers }).catch(() => {});
    await ctx.close();
  }
}
