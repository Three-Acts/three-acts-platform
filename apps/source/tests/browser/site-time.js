// A date field is on the website's clock, not the device's: what someone in
// Johannesburg types for a site in New York is the time the website shows.
// Runs on Source's sample data (env.mock), where the time zone can be changed.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Africa/Johannesburg' });
  page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const shoot = (name) => page.screenshot({ path: `${env.out}/site-time-${name}.png` });
  const field = page.getByRole('button', { name: /^Published at/ });
  const zone = async (name, option) => {
    await env.openSection(page, 'Settings');
    await page.getByRole('button', { name: 'Change the time zone', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Time zone', exact: true });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: option }).click();
    await shoot(name);
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  const openArticle = async () => {
    const grid = await env.openCollection(page, 'Articles');
    await grid.getByRole('row').nth(1).click();
    await field.waitFor();
  };
  try {
    await env.signInMock(page, '/workspaces/cedar-house/main');
    await openArticle();
    await page.getByText('This is in the website’s time zone, UTC.').waitFor();
    check(true, 'a site without a time zone is on UTC, and the field says so');

    await zone('dialog', /^America \/ New York/);
    await page.getByText('New York', { exact: true }).waitFor();
    check(true, 'the time zone changes in Settings, and shows there at once');
    await shoot('settings');

    await openArticle();
    await page.getByText('This is in the website’s time zone, New York.').waitFor();
    await field.click();
    const input = page.getByRole('textbox', { name: 'Date and time', exact: true });
    await input.fill('1 Feb 2027 19:30');
    await shoot('field');
    await input.press('Enter');
    check(/1 Feb 2027, 19:30/.test(await field.innerText()), 'the time typed is the time shown');
    await page.waitForTimeout(2500);

    await zone('dialog-back', /^Africa \/ Johannesburg/);
    await openArticle();
    check(/2 Feb 2027, 02:30/.test(await field.innerText()), `the same moment on a clock in Johannesburg (${await field.innerText()})`);
    check(await page.getByText('This is in the website’s time zone').count() === 0, 'a device on the site’s clock gets no note');
    return { results };
  } finally {
    await ctx.close();
  }
}
