// Unpublishing waits for the next publish. For an item, a selection and a page
// from the website's code: the window names what links there and offers a
// redirect, the public API keeps serving the item until the publish, and the
// status says that it is on its way off.
// Isolation: its own article categories and article, published with
// collection-scoped publishes and deleted afterwards. The page is put back.
// Configure with globalThis.CMS_AUDIT_ENV (see async-races.js).
async page => {
  const env = Object.assign({ cms: 'http://localhost:5194', api: 'http://localhost:5195', tag: 'after' }, globalThis.CMS_AUDIT_ENV || page.cmsAuditEnv || {});
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const url = (collection, rest = 'records') => `${env.api}/api/cms/collections/${collection}/${rest}`;
  let headers;
  const call = async (method, address, data) => {
    const body = await (await page.request[method](address, { headers, ...(data && { data }) })).json();
    if (!body.ok) throw new Error(JSON.stringify(body));
    return body.data;
  };
  const isPublic = async (collection, id) => (await (await page.request.get(`${env.api}/api/content/collections/${collection}/records?limit=500`)).json()).data.records.some((record) => record.id === id);
  const publish = (collectionId) => call('post', `${env.api}/api/cms/publish`, { collectionId });
  const redirects = async () => (await call('get', url('redirect-rules'))).records.filter(({ values }) => String(values.ruleId).startsWith('away:'));
  const dialog = page.getByRole('dialog', { name: /^Unpublish / });
  const menu = async (item) => {
    await page.getByRole('button', { name: 'More publish options', exact: true }).click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  const header = (status) => page.locator('[data-publish-actions]').locator('xpath=..').getByText(status, { exact: true });
  const shot = (name) => page.screenshot({ path: `${env.out}/${env.tag}-unpublish-${name}.png` });
  const made = [];
  const create = async (collection, values) => {
    const record = await call('post', url(collection), { values });
    made.push([collection, record.id]);
    await call('post', url(collection, 'status'), { recordIds: [record.id], publishStatus: 'queued_to_publish' });
    return record;
  };
  let pageId;
  try {
    ({ headers } = await env.signIn(page, env));
    const stamp = Date.now();
    const names = ['one', 'two', 'three'].map((name) => `Fixture ${name} ${stamp}`);
    const categories = [];
    for (const [index, name] of names.entries()) categories.push(await create('article-categories', { name, slug: `fixture-${index + 1}-${stamp}`, description: 'Unpublish fixture.' }));
    await publish('article-categories');
    const [one, two, three] = categories;
    const live = (await call('get', url('articles'))).records.find((record) => record.publishStatus === 'published' && record.liveValues);
    await create('articles', { ...live.values, title: `Links here ${stamp}`, slug: `links-here-${stamp}`, previousSlugs: '', category: one.values.slug });
    await page.reload();

    // --- One item: what links to it, then a redirect
    await env.openCollection(page, 'Article categories');
    await page.getByRole('gridcell', { name: names[0], exact: true }).click();
    await menu('Unpublish');
    await dialog.getByRole('button', { name: `Links here ${stamp}`, exact: true }).waitFor();
    check(/Articles · Category/.test(await dialog.innerText()), 'the item that links here is named with its field');
    check(await dialog.getByRole('button', { name: 'Another page for now', exact: true }).getAttribute('aria-pressed') === 'true', 'a temporary redirect is the choice to start from');
    await shot('dialog');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    check((await call('get', url('article-categories', `records/${one.id}`))).publishStatus === 'published', 'cancelling changes nothing');
    await menu('Unpublish');
    const target = dialog.getByRole('combobox', { name: 'Send them to', exact: true });
    await target.fill(`/blog/category/${one.values.slug}`);
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await dialog.getByText(/comes off the website too/).waitFor();
    check(true, 'a page can’t send its visitors to itself');
    await target.fill('/no-such-page');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await dialog.getByRole('button', { name: 'Queue anyway', exact: true }).waitFor();
    check(true, 'an unknown address is questioned once');
    await target.fill('/');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await header('To unpublish').waitFor();
    await page.getByRole('button', { name: 'Cancel unpublish', exact: true }).click();
    await header('Published').waitFor();
    // The status shows before the server has answered.
    for (let tries = 0; tries < 20 && (await redirects()).length; tries++) await page.waitForTimeout(250);
    check(!(await redirects()).length, 'calling it off takes its redirect away');
    let answer;
    await page.route('**/unpublish', async (route) => {
      if (route.request().postDataJSON().redirect) await new Promise((resolve) => { answer = resolve; });
      await route.continue();
    });
    await menu('Unpublish');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    answer();
    await page.unrouteAll({ behavior: 'wait' });
    await page.waitForTimeout(800);
    check((await call('get', url('article-categories', `records/${one.id}`))).publishStatus === 'published', 'closing the window while it checks the redirect calls it off');
    await menu('Unpublish');
    await dialog.getByRole('combobox', { name: 'Send them to', exact: true }).fill('/');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await header('To unpublish').waitFor();
    check(await isPublic('article-categories', one.id), 'the item stays public until the next publish');
    check((await redirects()).some(({ values }) => values.sourcePath === `blog/category/${one.values.slug}` && values.targetUrl === '/' && values.statusCode === '302'), 'its redirect is ready');
    await shot('waiting');
    await page.getByText(/^Live until the next publish to Production\. Then visitors go to (Home|\/) for now\./).getByRole('button', { name: 'Change', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Send them to', exact: true }).fill('https://elsewhere.example/new');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await page.getByText(/visitors go to https:\/\/elsewhere\.example\/new/).waitFor();
    await page.waitForTimeout(300);
    check(await page.evaluate(() => document.activeElement.textContent === 'Change'), 'focus goes back to Change');
    check((await redirects()).map(({ values }) => values.targetUrl).join() === 'https://elsewhere.example/new', 'the page chosen for visitors can be changed while the item waits');
    await page.getByRole('button', { name: 'Cancel unpublish', exact: true }).click();
    await header('Published').waitFor();
    await menu('Unpublish');
    await dialog.getByRole('button', { name: 'Another page for good', exact: true }).click();
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await header('To unpublish').waitFor();
    await page.waitForTimeout(200);
    check(await page.evaluate(() => document.activeElement !== document.body), 'focus stays in the editor');

    // --- The publish window lists it, with its status
    await page.getByRole('button', { name: 'Publish site', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Publish site', exact: true });
    const row = review.getByRole('listitem').filter({ hasText: names[0] });
    await review.getByRole('button', { name: /^Queued changes/ }).waitFor();
    if (!(await row.count())) await review.getByRole('button', { name: /^Queued changes/ }).click();
    await row.getByText('To unpublish', { exact: true }).waitFor();
    check(true, 'the publish window says that it comes off');
    await shot('review');
    await page.keyboard.press('Escape');

    // --- A selection
    await env.openCollection(page, 'Article categories');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    for (const { id } of categories) await page.locator(`[role="row"][data-record-id="${id}"]`).click();
    await page.getByRole('button', { name: 'Update items', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('dialog', { name: 'Unpublish 2 article categories', exact: true }).waitFor();
    check(true, 'only the items that are not on their way off yet are counted');
    await dialog.getByRole('button', { name: 'Page not found', exact: true }).click();
    await page.waitForTimeout(300);
    await shot('bulk');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('row').filter({ hasText: names[2] }).getByText('To unpublish', { exact: true }).waitFor();
    await shot('list');
    check(await isPublic('article-categories', two.id) && await isPublic('article-categories', three.id), 'a selection stays public too');
    const { published } = await publish('article-categories');
    check(published === 3, `one publish takes them all off (${published})`);
    for (const { id } of categories) check(!(await isPublic('article-categories', id)), 'off the public API after the publish');
    await page.reload();
    await env.openCollection(page, 'Article categories');
    await page.getByRole('row').filter({ hasText: names[0] }).getByText('Unpublished', { exact: true }).waitFor();
    check(true, 'the list says Unpublished once it is off');

    // --- A page from the website's code
    const settings = (await call('get', url('page-settings'))).records;
    const faq = settings.find(({ values, publishStatus }) => values.pagePath !== '/' && publishStatus === 'published');
    pageId = faq.id;
    await env.openSection(page, 'Pages');
    const pages = page.getByRole('navigation', { name: 'Pages', exact: true }).or(page.getByRole('complementary', { name: 'Pages', exact: true })).first();
    await pages.getByRole('button', { name: new RegExp(`^${faq.values.pageName}`) }).click();
    const name = page.getByRole('textbox', { name: /^Page name/ });
    await name.fill('');
    await menu('Unpublish');
    await dialog.getByText('Send them to', { exact: true }).waitFor();
    await shot('page');
    await dialog.getByRole('button', { name: 'Queue to unpublish', exact: true }).click();
    await header('To unpublish').waitFor();
    await shot('page-waiting');
    check(!(await env.toast(page, /./).count()), 'an unfinished page can come off');
    await publish('page-settings');
    await call('put', url('page-settings', `records/${faq.id}`), { record: { ...await call('get', url('page-settings', `records/${faq.id}`)), publishStatus: 'draft', values: faq.values } });
    await page.reload();
    await env.openSection(page, 'Pages');
    await pages.getByRole('button', { name: new RegExp(`^${faq.values.pageName}`) }).click();
    await header('Unpublished').waitFor();
    check(true, 'a page from the website’s code has the same statuses');
    await page.getByRole('button', { name: 'Queue to publish', exact: true }).click();
    await header('Queued to publish').waitFor();
    await publish('page-settings');
    check((await call('get', url('page-settings', `records/${faq.id}`))).liveValues.offline !== true, 'queueing it brings it back');
    check(!(await redirects()).some(({ values }) => values.sourcePath === faq.values.pagePath.slice(1)), 'and ends its redirect');
    pageId = undefined;
    return { results };
  } finally {
    if (headers) {
      if (pageId) {
        await call('post', url('page-settings', 'status'), { recordIds: [pageId], publishStatus: 'draft' }).catch(() => {});
        await call('post', url('page-settings', 'status'), { recordIds: [pageId], publishStatus: 'queued_to_publish' }).catch(() => {});
        await publish('page-settings').catch(() => {});
      }
      for (const [collection, id] of made.reverse()) await page.request.delete(url(collection, `records/${id}`), { headers }).catch(() => {});
      for (const { id } of await redirects().catch(() => [])) await page.request.delete(url('redirect-rules', `records/${id}`), { headers }).catch(() => {});
    }
    await ctx.close();
  }
}
