// Every upload goes through Assets: a photo added inside an item shows there
// once the item is saved, says where it's used, and can be deleted after the
// item has gone. Assets takes any file type, finds what nothing uses, and offers
// to add files uploaded before. Fixtures are deleted through the API after.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const run = Date.now().toString(36);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpA2QAAAABJRU5ErkJggg==', 'base64');
  const photo = { name: `Sports Day ${run}.png`, mimeType: 'image/png', buffer: png };
  const sheet = { name: `Price list ${run}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('sheet') };
  const records = collection => `${env.api}/api/cms/collections/${collection}/records`;
  const card = name => page.getByRole('list', { name: 'All assets', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
  const details = name => page.getByRole('complementary', { name: `${name} details`, exact: true });
  const saved = () => page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(el => el.textContent === 'Saved'));
  let headers;
  let itemId;
  try {
    ({ headers } = await env.signIn(page));
    photo.name = `Sports Day ${run}.png`;
    photo.buffer = Buffer.from((await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
      const x = c.getContext('2d');
      const sky = x.createLinearGradient(0, 0, 0, 800); sky.addColorStop(0, '#7db7e8'); sky.addColorStop(.6, '#dcecf7');
      x.fillStyle = sky; x.fillRect(0, 0, 1200, 800);
      x.fillStyle = '#5f9e57'; x.fillRect(0, 470, 1200, 330);
      x.fillStyle = '#c8694a'; x.beginPath(); x.moveTo(420, 470); x.lineTo(780, 470); x.lineTo(1150, 800); x.lineTo(50, 800); x.fill();
      x.strokeStyle = '#fff'; x.lineWidth = 6;
      for (let i = 1; i < 5; i++) { x.beginPath(); x.moveTo(420 + i * 72, 470); x.lineTo(50 + i * 220, 800); x.stroke(); }
      return c.toDataURL('image/png').split(',')[1];
    })), 'base64');
    const title = `Upload fixture ${run}`;
    const created = await page.request.post(records('articles'), { headers, data: { values: { title, slug: `upload-fixture-${run}` } } });
    itemId = (await created.json()).data.id;

    await env.openCollection(page, 'Articles');
    await page.evaluate(to => { window.location.hash = to; }, `#cms/articles/${itemId}`);
    await page.locator('[data-record-heading]').filter({ hasText: title }).waitFor();
    const sent = page.waitForResponse(response => response.url().includes('/articles/assets/coverImage') && response.request().method() === 'POST');
    await page.locator(`input[type="file"][id^="${itemId}-coverImage"]`).first().setInputFiles(photo);
    check((await sent).ok(), 'a photo uploads inside an item');
    await saved();

    await env.openSection(page, 'Assets');
    await card(photo.name).waitFor();
    check(await card(photo.name).count() === 1, 'and shows in Assets once the item is saved, under its own name');
    await card(photo.name).click();
    await details(photo.name).getByRole('button', { name: new RegExp(title) }).first().waitFor();
    check(true, 'its details name the item that uses it');
    await page.screenshot({ fullPage: false, path: `${env.out}/item-uploads-photo.png` });

    await page.locator('input[type="file"][multiple]').setInputFiles(sheet);
    await card(sheet.name).waitFor();
    check(true, 'Assets takes an Excel file');

    const view = page.getByRole('button', { name: /^Filter & sort/ });
    const show = async option => {
      await view.click();
      await page.getByText(option, { exact: true }).click();
      await page.keyboard.press('Escape');
    };
    await show('Not used');
    await card(sheet.name).waitFor();
    check(await card(photo.name).count() === 0, 'Not used leaves out a photo an item uses');
    await page.screenshot({ fullPage: false, path: `${env.out}/item-uploads-not-used.png` });

    await page.request.delete(`${records('articles')}/${itemId}`, { headers });
    itemId = undefined;
    let added = false;
    await page.route('**/api/cms/media/unlisted', route => {
      const post = route.request().method() === 'POST';
      const data = post ? { added: 38, remaining: 0 } : added ? { total: 0, unused: 0 } : { total: 38, unused: 5 };
      added ||= post;
      return route.fulfill({ json: { ok: true, data } });
    });
    await page.reload();
    await env.openSection(page, 'Assets');
    const older = page.getByText('38 files uploaded inside items aren’t in Assets yet. Nothing uses 5 of them any more.', { exact: true });
    await older.waitFor();
    await page.screenshot({ fullPage: false, path: `${env.out}/item-uploads-older.png` });
    await page.getByRole('button', { name: 'Add to Assets', exact: true }).click();
    await env.toast(page, '38 files added to Assets').first().waitFor();
    await older.waitFor({ state: 'detached' });
    check(true, 'files from before are offered, added and not offered again');
    await page.unroute('**/api/cms/media/unlisted');

    await card(photo.name).click();
    await details(photo.name).getByText('Current file · 0 places', { exact: true }).waitFor();
    await details(photo.name).getByRole('button', { name: /^Delete/ }).click();
    await page.getByRole('button', { name: 'Delete asset', exact: true }).click();
    await env.toast(page, `Deleted ${photo.name}`).first().waitFor();
    check(await card(photo.name).count() === 0, 'with the item gone, its photo can be deleted from Assets');
    return { results };
  } finally {
    if (headers) {
      if (itemId) await page.request.delete(`${records('articles')}/${itemId}`, { headers });
      const assets = (await (await page.request.get(records('media-library'), { headers })).json()).data.records;
      for (const asset of assets.filter(asset => String(asset.values.assetName).includes(run))) {
        await page.request.delete(`${records('media-library')}/${asset.id}`, { headers });
      }
    }
    await ctx.close();
  }
}
