// The address names the open item, so a reload or a shared link reopens it.
// - A new item nothing was typed in is removed by a reload, which lands on the table.
// - A link pasted into the same tab opens what it names, in another area too, and Back returns.
// - The open page and person are in it too.
// - Back after "Keep editing", or with typing that still has to be saved, loses no step.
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

    await paste(`#cms/articles/${article.id}`);
    await opens(article.values.title);
    await paste('#nothing-of-ours');
    await page.waitForFunction(to => window.location.hash === to, `#cms/articles/${article.id}`);
    check(await heading.count() === 1, 'an address that isn’t ours leaves the item open');
    await paste('#cms');
    await table.waitFor();
    await paste('#cms/authors');
    await page.waitForFunction(() => window.location.hash === '');
    check(await table.count() === 1, 'a link to a collection without an item isn’t left in the address');
    await page.goto(`${page.url().split('#')[0]}#cms/hidden/x`);
    await page.reload();
    await page.getByText('This item is no longer available').first().waitFor();
    check(await hash() === '', 'nor one to a collection that isn’t there');

    // The list of collections can't be read: the link waits in the address.
    const collections = url => url.pathname === '/api/cms/collections';
    const fail = route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'internal', message: 'Down' } }) });
    await page.route(collections, fail);
    await page.reload();
    await page.getByRole('button', { name: 'Retry', exact: true }).first().waitFor();
    await paste(`#cms/articles/${article.id}`);
    await page.waitForTimeout(300);
    check(await hash() === `#cms/articles/${article.id}`, 'a link followed while the collections can’t load stays in the address');
    await page.unroute(collections, fail);
    await page.reload();
    await opens(article.values.title);
    check(true, 'and a reload opens it');

    // Typing still has to be saved when Back is pressed.
    await paste(`#ecommerce/products/${product.id}`);
    await opens(product.values.title ?? product.values.name);
    await paste(`#cms/articles/${madeId}`);
    await opens(name);
    await title.fill(`${name}, longer`);
    await page.goBack();
    await opens(product.values.title ?? product.values.name);
    const typed = (await (await page.request.get(`${records('articles')}/${madeId}`, { headers })).json()).data.values.title;
    check(typed === `${name}, longer`, 'Back saves what was typed first');
    await page.goBack();
    await opens(article.values.title);
    check(true, 'and the next Back goes one step further');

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
    const dialog = page.getByRole('alertdialog');
    const keepEditing = async () => {
      await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      return await hash() === itsHash && await pageName.inputValue() === `${other.values.pageName} edited`;
    };
    await pageName.fill(`${other.values.pageName} edited`);
    await page.goBack();
    check(await keepEditing(), '"Keep editing" after Back keeps the page and its address');
    await page.goBack();
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await page.waitForFunction(to => window.location.hash === to, landing);
    check(await pageName.inputValue() !== `${other.values.pageName} edited`, 'and the next Back still goes to the page before it');
    await page.goForward();
    await shows();
    await pageName.fill(`${other.values.pageName} edited`);
    await paste(`#cms/articles/${article.id}`);
    check(await keepEditing(), 'and after a link too');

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

    // Signed out in another tab while a link waits for a save.
    const signOutBeside = async () => {
      const beside = await ctx.newPage();
      await beside.goto(new URL('/robots.txt', page.url()).toString());
      await beside.evaluate(() => localStorage.removeItem('three-acts:cms-session:v1'));
      await beside.close();
      await page.getByRole('textbox', { name: 'Password', exact: true }).waitFor();
    };
    await paste(itsHash);
    await shows();
    let answer;
    const answered = new Promise(resolve => { answer = resolve; });
    const slow = async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      await answered;
      return route.fulfill({ response });
    };
    await page.route(writes, slow);
    await pageName.fill(`${other.values.pageName} once more`);
    const saving = page.waitForRequest(request => request.method() === 'PUT');
    await page.keyboard.press('Control+s');
    await saving;
    await paste(`#cms/articles/${article.id}`);
    await signOutBeside();
    answer();
    await page.waitForTimeout(600);
    check(await hash() === itsHash && await heading.filter({ hasText: article.values.title }).count() === 0, 'a link that waited opens nothing behind the sign-in dialog');
    await page.unroute(writes, slow);
    await env.signIn(page, env);

    // Signed out with typing that isn't saved.
    await paste(`#ecommerce/products/${product.id}`);
    await opens(product.values.title ?? product.values.name);
    await paste(`#cms/articles/${madeId}`);
    await opens(name);
    const refuse = route => route.request().method() === 'PUT' ? route.abort('failed') : route.continue();
    const articleWrites = url => url.pathname.startsWith('/api/cms/collections/articles/records/');
    await page.route(articleWrites, refuse);
    await title.fill(`${name} typed`);
    await signOutBeside();
    const password = page.getByRole('textbox', { name: 'Password', exact: true });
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
