// The collection and form builders, on Source's sample data (env.mock), then the
// question asked before a whole site is restored to an earlier publish.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const section = name => page.getByRole('navigation', { name: 'Site', exact: true }).getByRole('button', { name, exact: true });
  try {
    await env.signInMock(page, '/workspaces/cedar-house/main');

    // --- Collection builder
    await page.getByRole('button', { name: 'New collection', exact: true }).click();
    const collection = page.getByRole('region', { name: 'New collection', exact: true });
    await collection.getByRole('button', { name: 'Create collection', exact: true }).click();
    check(await collection.locator('[aria-invalid="true"]').count() > 0, 'a collection without a name is not created');
    await collection.getByRole('textbox', { name: 'Name', exact: true }).fill('Team members');
    await collection.getByRole('button', { name: 'Add field', exact: true }).click();
    await collection.getByRole('textbox', { name: 'Name of field 1', exact: true }).fill('Job title');
    await section('Pages').click();
    const leave = page.getByRole('alertdialog');
    await leave.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await leave.waitFor({ state: 'detached' });
    check(true, 'leaving an unsaved collection asks first');
    await collection.getByRole('button', { name: 'Create collection', exact: true }).click();
    const collections = page.getByRole('navigation', { name: 'Collections: collections', exact: true });
    await collections.getByRole('button', { name: /^Team members\s+0$/ }).waitFor();
    check(true, 'the new collection is listed');

    // --- Form builder
    await section('Forms').click();
    await page.getByRole('button', { name: 'New form', exact: true }).click();
    const form = page.getByRole('region', { name: 'New form', exact: true });
    await form.getByRole('textbox', { name: 'Name', exact: true }).first().fill('Request a quote');
    await form.getByRole('button', { name: 'Create form', exact: true }).click();
    const forms = page.getByRole('navigation', { name: 'Form submissions', exact: true });
    await forms.getByRole('button', { name: /^Request a quote/ }).waitFor();
    check(true, 'the new form is listed with its submissions');

    // --- Publish to production twice, so there is an earlier version to restore
    for (const time of [1, 2]) {
      await page.getByRole('button', { name: 'Publish site', exact: true }).click();
      const panel = page.getByRole('dialog', { name: 'Publish site', exact: true });
      await panel.getByRole('checkbox', { name: /Production/ }).check();
      await panel.getByRole('button', { name: /^Publish/ }).click();
      const done = env.toast(page, /Site (updated|rebuilt)/);
      await done.waitFor({ timeout: 90000 });
      check(true, `publish ${time} reaches the site`);
      await done.getByRole('button', { name: 'Dismiss notification', exact: true, includeHidden: true }).click();
      await done.waitFor({ state: 'detached' });
    }
    await section('Settings').click();
    await page.getByRole('navigation', { name: 'Settings sections', exact: true }).getByRole('button', { name: 'Published versions', exact: true }).click();
    // The oldest, so that something has changed since.
    await page.getByRole('table', { name: 'Published versions', exact: true }).getByRole('button', { name: /^Actions for / }).last().click();
    await page.getByRole('menuitem', { name: 'Restore this version…', exact: true }).click();
    const restore = page.getByRole('dialog', { name: /^Restore .*\?$/ });
    await restore.getByText(/goe?s? back to this version$/).waitFor({ timeout: 10000 });
    check(/The website changes when you publish\. Redirects stay as they are\./.test(await restore.innerText()), 'restoring waits for a publish and says so');
    const back = restore.getByRole('checkbox', { name: 'Bring back Imani Clarke', exact: true });
    check(!(await back.isChecked()), 'an item deleted since only comes back when it is ticked');
    await back.check();
    await page.screenshot({ path: `${env.out}/builders-restore.png` });
    await restore.getByRole('button', { name: 'Queue to restore', exact: true }).click();
    await env.toast(page, /^Restored / ).getByText('Publish to put it on the website.').waitFor();
    await page.getByRole('button', { name: 'Publish site', exact: true }).click();
    const queue = page.getByRole('dialog', { name: 'Publish site', exact: true });
    await queue.getByRole('button', { name: /^Queued changes/ }).click();
    await queue.getByText('Imani Clarke', { exact: true }).waitFor();
    check(true, 'a restored site waits in the publish queue');
    return { results };
  } finally {
    await ctx.close();
  }
}
