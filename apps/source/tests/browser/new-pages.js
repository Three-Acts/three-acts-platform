// A page that is new on the live website has its settings when Pages opens, with nothing to click.
// The API adds them while it reads the website's routes, so this answers with the list from before
// and after that read. Nothing is written.
async page => {
  const env = Object.assign({
    cms: 'http://localhost:5194', api: 'http://localhost:5195', email: 'new-pages@example.test', password: 'audit-local'
  }, globalThis.CMS_AUDIT_ENV || page.cmsAuditEnv || {});
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  try {
    const { headers } = await env.signIn(page, { email: env.email, password: env.password });
    const { records } = (await (await page.request.get(`${env.api}/api/cms/collections/page-settings/records`, { headers })).json()).data;
    const [sample] = records;
    const empty = Object.fromEntries(Object.entries(sample.values).map(([key, value]) => [key, typeof value === 'boolean' ? false : '']));
    const added = (id, pageName, pagePath) => ({ ...sample, id, publishStatus: 'draft', liveValues: null, values: { ...empty, pageName, pagePath } });
    const services = added('new-services', 'Services', '/services');
    const gone = added('gone', 'Gone', '/gone-from-code');
    const routes = [...records.map(({ values }) => ({ path: values.pagePath, title: values.pageName, description: '' })),
      { path: '/services', title: 'Services', description: 'What the website says about services.' },
      { path: '/refused', title: 'Refused', description: '' }];
    let read = false;
    await page.route('**/api/cms/collections/page-settings/records*', route => {
      const query = new URL(route.request().url()).searchParams;
      const all = read ? [...records, gone, services] : [...records, gone];
      if (query.get('pageRoutes') !== '1') return route.fulfill({ json: { ok: true, data: { records: all, total: all.length } } });
      read = true;
      return route.fulfill({ json: { ok: true, data: { records: all.slice(0, 1), total: all.length,
        pageRoutes: { routes, titleTemplate: '%s · Studio', builtAt: '2026-12-01T00:00:00.000Z', canonicalOrigin: 'https://studio.example.test' } } } });
    });
    await env.openSection(page, 'Pages');
    const list = page.getByRole('navigation', { name: 'Pages', exact: true });
    await list.getByRole('button', { name: 'Services', exact: true }).click();
    const form = page.getByRole('region', { name: 'Services settings', exact: true });
    await form.waitFor();
    for (const name of ['SEO', 'Open Graph', 'Schema markup']) await form.getByText(name, { exact: true }).first().waitFor();
    check(await form.getByPlaceholder('What the website says about services.').count() > 0, 'a new page opens with its settings, showing the website’s own description');
    await form.getByText('Live site is up to date').waitFor({ state: 'attached' });
    check(true, 'it counts as live, not as a draft');
    if (env.out) await page.screenshot({ path: `${env.out}/new-pages.png` });
    check(await list.getByText('Gone', { exact: true }).count() === 0, 'an untouched page that left the website’s code isn’t listed');
    await form.getByRole('textbox', { name: 'Meta title', exact: true }).fill('Our services');
    await form.getByText('Draft changes — live site unchanged').waitFor({ state: 'attached' });
    check(await form.getByRole('button', { name: 'Queue to publish', exact: true }).isEnabled(), 'a change can be queued to publish');
    await form.getByRole('textbox', { name: 'Meta title', exact: true }).fill('');
    await list.getByRole('button', { name: '/refused', exact: true }).click();
    await page.getByRole('button', { name: 'Add search settings for /refused', exact: true }).waitFor();
    check(true, 'a page the API couldn’t add settings for can still get them by hand');
  } finally {
    await ctx.close();
  }
  return results.join('\n');
}
