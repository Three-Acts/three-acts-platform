// Folders in Assets: made, put inside each other, filled by menu, by dragging
// and by dropping a folder from the computer, and removed without losing a
// file. A video shows its length on its card and plays in its details.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpA2QAAAABJRU5ErkJggg==', 'base64');
  const webm = Buffer.from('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', 'base64');
  const run = Date.now().toString(36);
  const [brand, logos, dropped] = ['Brand', 'Logos', 'Dropped'].map(name => `${name} ${run}`);
  const [image, video, second] = [`folder-a-${run}.png`, `folder-b-${run}.webm`, `folder-c-${run}.png`];
  let headers;
  const api = (path, init) => fetch(`${env.api}/api/cms/${path}`, { headers, ...init }).then(response => response.json()).then(({ data }) => data);
  const records = async collection => (await api(`collections/${collection}/records`)).records;
  const panel = page.getByRole('navigation', { name: 'Assets', exact: true });
  const row = name => panel.getByRole('button', { name: new RegExp(`^${name} \\d+$`) });
  const grid = name => page.getByRole('list', { name, exact: true });
  const card = (list, name) => grid(list).getByRole('button', { name: new RegExp(`^(\\d+:\\d+ ?)?${name}`) });
  // The way a hand does it: press, move over, let go. Returns what the pointer said it carried.
  const carry = async (from, to) => {
    const middle = async place => { const box = await place.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
    const [start, end] = [await middle(from), await middle(to)];
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(start[0] + 10, start[1] + 10);
    await page.mouse.move(...end, { steps: 5 });
    await page.locator('[data-drop-over]').waitFor();
    const said = await page.locator('[data-carried]').innerText();
    await page.mouse.up();
    return said;
  };
  const folderCard = name => grid('Folders').getByRole('button', { name: new RegExp(`^${name}`) });
  const create = async (name, color) => {
    const dialog = page.getByRole('dialog', { name: 'New folder', exact: true });
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    if (color) await dialog.getByRole('radio', { name: color, exact: true }).check();
    await dialog.getByRole('button', { name: 'Create folder', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  try {
    ({ headers } = await env.signIn(page));
    await env.openSection(page, 'Assets');
    await grid('All assets').waitFor();
    await panel.getByRole('button', { name: 'New folder', exact: true }).click();
    await create(brand, 'Purple');
    await row(brand).click();
    await page.getByText('This folder is empty', { exact: true }).waitFor();
    check(true, 'a new folder opens empty');

    await page.locator('input[type="file"][multiple]').setInputFiles([
      { name: image, mimeType: 'image/png', buffer: png }, { name: video, mimeType: 'video/webm', buffer: webm }
    ]);
    await card(brand, image).waitFor();
    await grid(brand).getByText('0:02', { exact: true }).waitFor();
    check(true, 'files uploaded in a folder are in it, and a video shows its length');

    await grid(brand).locator('li', { hasText: video }).getByRole('button').click();
    const player = page.getByRole('complementary', { name: `${video} details`, exact: true }).locator('video');
    await player.evaluate(async element => { element.muted = true; await element.play(); });
    await page.waitForFunction(element => element.currentTime > 0.3, await player.elementHandle());
    check(await player.evaluate(element => element.controls), 'a video plays in its details');
    await page.getByRole('button', { name: 'Close details', exact: true }).click();

    await panel.getByRole('button', { name: 'New folder', exact: true }).click();
    await create(logos);
    await folderCard(logos).waitFor();
    check(true, 'a folder made inside another one shows there');

    await carry(card(brand, image), folderCard(logos));
    await env.toast(page, `${image} moved to ${brand} / ${logos}`).first().waitFor();
    await folderCard(logos).getByText('1 file', { exact: true }).waitFor();
    check(!(await card(brand, image).count()), 'dragging a file onto a folder moves it');
    await carry(row(logos), panel.getByRole('button', { name: /^All assets/ }));
    await folderCard(logos).waitFor({ state: 'detached' });
    check((await records('asset-folders')).find(({ values }) => values.name === logos).values.parent === '', 'and a folder moves the same way');

    await row(logos).click();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await card(logos, image).click();
    await page.getByRole('button', { name: 'Move to', exact: true }).click();
    await page.getByRole('menuitem', { name: brand, exact: true }).click();
    await page.getByText('This folder is empty', { exact: true }).waitFor();
    check((await records('media-library')).find(({ values }) => values.assetName === image).values.folder, 'selected files move with Move to');

    await panel.getByRole('button', { name: /^All assets/ }).click();
    await folderCard(brand).waitFor();

    // Out of a folder and back: both places in All assets take a file, and selecting hides neither.
    const loose = [`folder-d-${run}.png`, `folder-e-${run}.png`, `folder-f-${run}.png`];
    await page.locator('input[type="file"][multiple]').setInputFiles(loose.map(name => ({ name, mimeType: 'image/png', buffer: png })));
    for (const name of loose) await card('All assets', name).waitFor();
    await carry(card('All assets', loose[0]), row(logos));
    await card('All assets', loose[0]).waitFor({ state: 'detached' });
    check(true, 'a file in All assets can be dragged into the side panel');
    const before = await card('All assets', loose[1]).boundingBox();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const after = await card('All assets', loose[1]).boundingBox();
    check(before.x === after.x && before.y === after.y, 'selecting moves nothing on the page');
    await card('All assets', loose[1]).click();
    await card('All assets', loose[2]).click();
    check(await carry(card('All assets', loose[1]), folderCard(logos)) === '2 files', 'selected files are carried together');
    await env.toast(page, `2 files moved to ${logos}`).first().waitFor();
    await folderCard(logos).getByText('3 files', { exact: true }).waitFor();
    check(!(await page.getByRole('complementary', { name: /details$/ }).count()), 'letting go opens nothing');
    const edges = await Promise.all([row(brand), panel.getByRole('button', { name: /^All assets/ })].map(place => place.boundingBox()));
    check(edges[0].x === edges[1].x && edges[0].width === edges[1].width, 'folder rows are as wide as the rows above them');
    check(!(await card('All assets', image).count()), 'All assets shows the folder instead of its files');
    await page.getByRole('searchbox', { name: 'Search assets', exact: true }).fill(image);
    await card('All assets', image).waitFor();
    check(true, 'and its search finds them');
    await page.getByRole('searchbox', { name: 'Search assets', exact: true }).fill('');

    // A browser only hands out a folder for a real drop, so this stands in for the two calls that read one.
    await page.evaluate(({ dropped, second, bytes }) => {
      const file = new File([new Uint8Array(bytes)], second, { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const entry = { isFile: true, isDirectory: false, name: second, file: done => done(file) };
      const hidden = { ...entry, name: '.DS_Store' };
      const folder = { isFile: false, isDirectory: true, name: dropped, createReader: () => { const parts = [[entry, hidden], []]; return { readEntries: done => done(parts.shift()) }; } };
      const original = DataTransferItem.prototype.webkitGetAsEntry;
      DataTransferItem.prototype.webkitGetAsEntry = () => folder;
      document.querySelector('ul[aria-label="All assets"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      DataTransferItem.prototype.webkitGetAsEntry = original;
    }, { dropped, second, bytes: [...png] });
    await folderCard(dropped).getByText('1 file', { exact: true }).waitFor();
    check(true, 'a folder dropped from the computer arrives as a folder with its files');

    await row(brand).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove folder', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove folder', exact: true }).click();
    await row(brand).waitFor({ state: 'detached' });
    await card('All assets', image).waitFor();
    check((await records('media-library')).find(({ values }) => values.assetName === image).values.folder === '', 'removing a folder keeps its files');
    return results.join('\n');
  } finally {
    if (headers) {
      const names = [image, video, second, ...['d', 'e', 'f'].map(letter => `folder-${letter}-${run}.png`)];
      for (const { id, values } of await records('media-library')) if (names.includes(values.assetName)) await fetch(`${env.api}/api/cms/collections/media-library/records/${id}`, { method: 'DELETE', headers });
      for (const { id, values } of await records('asset-folders')) if (String(values.name).endsWith(run)) await fetch(`${env.api}/api/cms/collections/asset-folders/records/${id}`, { method: 'DELETE', headers });
    }
    await ctx.close();
  }
}
