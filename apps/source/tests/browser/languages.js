// The site's languages never depend on what the browser knows. Chrome has no dates,
// prices or names in isiXhosa, isiZulu and most other South African languages, so
// Settings › Languages used to hide them and remove them from the site at the next save.
// Real API: choose, save, reload and publish. The site's settings are put back.
async page => {
  const env = page.cmsAuditEnv;
  const results = [];
  const check = (condition, message) => results.push(`${condition ? 'PASS' : 'FAIL'} ${message}`);
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  const base = `${env.api}/api/cms/collections/site-settings/records`;
  let headers;
  let original;
  const settings = async () => (await (await p.request.get(base, { headers })).json()).data.records[0];
  const put = async (values, publishStatus = 'draft') => {
    const current = await settings();
    const response = await p.request.put(`${base}/${current.id}`, { headers, data: { expectedModifiedAt: current.modifiedAt, record: { ...current, publishStatus, values: { ...current.values, ...values } } } });
    if (!response.ok()) throw new Error(`Settings weren't saved: ${await response.text()}`);
  };
  const publish = async () => {
    const response = await p.request.post(`${env.api}/api/cms/publish`, { headers, data: { collectionId: 'site-settings' } });
    if (!response.ok()) throw new Error(`Settings weren't published: ${await response.text()}`);
  };
  const live = async () => (await (await p.request.get(`${env.api}/api/content/collections/site-settings/records`)).json()).data.records[0].values.languages;

  const others = p.getByRole('combobox', { name: 'Other languages', exact: true });
  const chosen = async () => (await p.getByRole('button', { name: /^Remove / }).evaluateAll(all => all.map(el => el.getAttribute('aria-label').slice(7)))).join(', ');
  const openLanguages = async () => {
    await env.openSection(p, 'Settings');
    await p.getByRole('navigation', { name: 'Settings sections', exact: true }).getByRole('button', { name: 'Languages', exact: true }).click();
    await others.waitFor();
  };
  const find = async text => {
    await others.fill(text);
    await p.getByRole('option').or(p.getByText('No language by that name.')).first().waitFor();
    await p.waitForTimeout(300); // The list follows what is typed.
    return p.getByRole('option').allInnerTexts();
  };
  const add = async text => {
    if (!(await find(text)).length) return others.fill('');
    await others.press('Enter');
    await p.keyboard.press('Escape');
  };
  const save = async () => {
    await Promise.all([
      p.waitForResponse(response => response.url().includes('/collections/site-settings/records/') && response.request().method() === 'PUT'),
      p.getByRole('button', { name: 'Save', exact: true }).click()
    ]);
    await p.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(el => el.textContent === 'Saved'));
    return (await settings()).values.languages;
  };

  try {
    ({ headers } = await env.signIn(p, { email: 'languages@example.test' }));
    original = await settings();
    await put({ languages: 'fr, zu, xh' });
    await p.reload();
    await openLanguages();
    const unknown = await p.evaluate(() => 'af nr nso ss st tn ts ve xh zu'.split(' ').filter(tag => !Intl.DateTimeFormat.supportedLocalesOf(tag).length).join(', '));
    results.push(`This browser doesn't know: ${unknown || 'none of them, so this run proves less'}`);

    check(await chosen() === 'Français · French, isiZulu · Zulu, isiXhosa · Xhosa', `the site's languages are all shown (${await chosen()})`);
    await add('German');
    const withGerman = await save();
    check(withGerman === 'fr, zu, xh, de', `adding German keeps isiZulu and isiXhosa (stored: ${withGerman})`);

    for (const [name, label] of [['Afrikaans', 'Afrikaans'], ['isiNdebele', 'isiNdebele · South Ndebele'], ['Sepedi', 'Sepedi · Northern Sotho'], ['siSwati', 'siSwati · Swati'],
      ['Sesotho', 'Sesotho · Southern Sotho'], ['Setswana', 'Setswana · Tswana'], ['Xitsonga', 'Xitsonga · Tsonga'], ['Tshivenda', 'Tshivenḓa · Venda'], ['isiXhosa', 'isiXhosa · Xhosa'], ['Zulu', 'isiZulu · Zulu']]) {
      const found = await find(name);
      check(found.some(text => text.trim() === label), `“${name}” finds ${label} (${found.join(' | ') || 'nothing'})`);
    }
    await others.fill('');
    await p.keyboard.press('Escape');
    await add('Tshivenda');
    const withVenda = await save();
    check(withVenda === 'fr, zu, xh, de, ve', `Tshivenḓa can be added (stored: ${withVenda})`);
    await p.screenshot({ path: `${env.out}/languages.png` });

    await p.reload();
    await openLanguages();
    check(await chosen() === 'Français · French, isiZulu · Zulu, isiXhosa · Xhosa, Deutsch · German, Tshivenḓa · Venda', `they are still there after a reload (${await chosen()})`);

    const pick = async name => {
      await p.getByRole('button', { name: /^Language: / }).click();
      await p.getByRole('menuitemradio', { name }).click();
      await p.getByRole('menu').waitFor({ state: 'detached' });
      return p.getByRole('button', { name: /^Language: / }).getAttribute('aria-label');
    };
    for (const name of ['isiXhosa', 'Tshivenḓa', 'isiZulu']) check(await pick(name) === `Language: ${name}`, `content can be written in ${name}`);
    await pick(/Original$/);

    await p.getByRole('button', { name: 'Queue to publish', exact: true }).click();
    await p.getByRole('main').getByText(/Queued — /).waitFor();
    await publish();
    check(await live() === 'fr, zu, xh, de, ve', `and published (live: ${await live()})`);
    return results.join('\n');
  } catch (error) {
    throw new Error(`${error.message}\nafter:\n${results.join('\n')}`);
  } finally {
    if (original) {
      await put(original.values, 'queued_to_publish');
      await publish();
    }
    await ctx.close();
  }
}
