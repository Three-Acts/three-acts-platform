// What one person saves shows on another person's open screen without a reload, and never replaces what they're typing.
// Two browser contexts stand for two devices. Fixtures are deleted or put back afterwards.
async page => {
  const env = Object.assign({
    cms: 'http://localhost:5194', api: 'http://localhost:5195', password: 'audit-local'
  }, globalThis.CMS_AUDIT_ENV || page.cmsAuditEnv || {});
  const browser = page.context().browser();
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const contexts = [];
  const open = async email => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    contexts.push(context);
    const screen = await context.newPage();
    screen.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss());
    return { screen, ...await env.signIn(screen, { email, password: env.password }) };
  };
  const field = (screen, name) => screen.getByRole('textbox', { name, exact: true });
  const becomes = (screen, name, value) => screen.waitForFunction(
    text => [...document.querySelectorAll('input, textarea')].some(el => el.value === text), value, { timeout: 15000 }
  ).then(async () => check(await field(screen, name).inputValue() === value, `${name} became “${value}” by itself`));
  const records = collection => `${env.api}/api/cms/collections/${collection}/records`;
  let headers, article, startPage;
  try {
    const [ann, ben] = [await open('ann@example.test'), await open('ben@example.test')];
    ({ headers } = ann);
    const api = ann.screen.request;
    const read = async path => (await (await api.get(path, { headers })).json()).data;
    const put = async (collection, record, values) => {
      const answer = await (await api.put(`${records(collection)}/${record.id}`, { headers, data: { expectedModifiedAt: record.modifiedAt, record: { ...record, values } } })).json();
      if (!answer.ok) throw new Error(JSON.stringify(answer));
    };

    // Page settings, saved with a button.
    startPage = (await read(records('page-settings'))).records.find(({ values }) => values.pageName === 'About');
    for (const { screen } of [ann, ben]) {
      await env.openSection(screen, 'Pages');
      await screen.getByRole('navigation', { name: 'Pages', exact: true }).getByRole('button', { name: 'About', exact: true }).click();
      await screen.getByRole('region', { name: 'About settings', exact: true }).waitFor();
    }
    const save = async screen => {
      const saved = screen.waitForResponse(response => response.request().method() === 'PUT' && response.ok());
      await screen.getByRole('button', { name: 'Save', exact: true }).click();
      await saved;
    };
    await field(ann.screen, 'Meta title').fill('Ann’s title');
    await save(ann.screen);
    await becomes(ben.screen, 'Meta title', 'Ann’s title');
    await field(ben.screen, 'Meta description').fill('Ben is still writing');
    await field(ann.screen, 'Meta title').fill('Ann’s second title');
    await save(ann.screen);
    await becomes(ben.screen, 'Meta title', 'Ann’s second title');
    check(await field(ben.screen, 'Meta description').inputValue() === 'Ben is still writing', 'text that isn’t saved yet stays');
    await save(ben.screen);
    await becomes(ann.screen, 'Meta description', 'Ben is still writing');
    const both = await read(`${records('page-settings')}/${startPage.id}`);
    check(both.values.metaTitle === 'Ann’s second title' && both.values.metaDescription === 'Ben is still writing', 'both people’s changes are stored');

    // An item, which saves by itself, and its table.
    for (const { screen } of [ann, ben]) await env.openCollection(screen, 'Articles');
    const made = await (await api.post(records('articles'), { headers, data: { values: { title: 'Live sync', slug: `live-sync-${Date.now()}`, excerpt: 'First', body: 'Fixture.' } } })).json();
    if (!made.ok) throw new Error(JSON.stringify(made));
    article = made.data;
    for (const { screen } of [ann, ben]) {
      const row = screen.getByRole('gridcell', { name: 'Live sync', exact: true });
      await row.waitFor({ timeout: 15000 });
      await row.click();
      await field(screen, 'Excerpt').waitFor();
    }
    check(true, 'a new item appears in an open table');
    await field(ann.screen, 'Excerpt').fill('Ann’s excerpt');
    await becomes(ben.screen, 'Excerpt', 'Ann’s excerpt');
    check(await env.toast(ben.screen, /./).count() === 0, 'nothing pops up');
    await ben.screen.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));

    // Both save different fields before either screen has heard of the other.
    await ben.screen.route('**/api/cms/changes*', route => route.abort());
    const current = await read(`${records('articles')}/${article.id}`);
    await put('articles', current, { ...current.values, excerpt: 'Changed by an agent' });
    await field(ben.screen, 'Title').fill('Ben’s title');
    await becomes(ben.screen, 'Excerpt', 'Changed by an agent');
    await becomes(ann.screen, 'Title', 'Ben’s title');
    const stored = await read(`${records('articles')}/${article.id}`);
    check(stored.values.title === 'Ben’s title' && stored.values.excerpt === 'Changed by an agent', 'saves that cross keep both changes');
    await ben.screen.unroute('**/api/cms/changes*');

    // Someone deletes it.
    await api.delete(`${records('articles')}/${article.id}`, { headers });
    article = undefined;
    await field(ben.screen, 'Excerpt').waitFor({ state: 'detached', timeout: 15000 });
    check(true, 'an item deleted elsewhere closes');
    if (env.out) await ben.screen.screenshot({ path: `${env.out}/live-sync-deleted.png` });
    return { results };
  } finally {
    const request = contexts[0]?.pages()[0]?.request;
    if (article) await request.delete(`${records('articles')}/${article.id}`, { headers }).catch(() => undefined);
    if (startPage) {
      const { data: latest } = await (await request.get(`${records('page-settings')}/${startPage.id}`, { headers })).json();
      await request.put(`${records('page-settings')}/${startPage.id}`, { headers, data: { expectedModifiedAt: latest.modifiedAt, record: startPage } });
    }
    for (const context of contexts) await context.close();
  }
}
