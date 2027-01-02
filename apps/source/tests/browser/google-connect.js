// Connect with Google in Settings: sign in, choose the property, and Source gets access and saves it.
// Sample data. Google's window and API are answered here.
async page => {
  const env = page.cmsAuditEnv;
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(`${message}\nafter:\n${results.join('\n')}`); results.push(`PASS ${message}`); };
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  const calls = [];
  let access = { status: 403, json: {} };
  await p.addInitScript(() => sessionStorage.setItem('three-acts:mock-google', 'suite.apps.googleusercontent.com'));
  await p.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'text/javascript',
    body: `window.google = { accounts: { oauth2: { initTokenClient: options => ({ requestAccessToken: () => window.googleCloses
      ? options.error_callback({ type: 'popup_closed' }) : options.callback({ access_token: 'token', scope: options.scope }) }) } } };`
  }));
  await p.route('https://analyticsadmin.googleapis.com/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    calls.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postDataJSON() });
    const answer = request.url().includes('accountSummaries') ? { status: 200, json: { accountSummaries: [
      { displayName: 'Fieldwork Studio', propertySummaries: [{ property: 'properties/412345678', displayName: 'Journal' }, { property: 'properties/498765432', displayName: 'Shop' }] },
      { displayName: 'Cedar House', propertySummaries: [{ property: 'properties/455512345', displayName: 'Cedar House website' }] }
    ] } } : access;
    return route.fulfill({ ...answer, headers: { 'access-control-allow-origin': '*' } });
  });
  try {
    await env.signInMock(p, '/workspaces/fieldwork-studio/journal');
    await env.openSection(p, 'Settings');
    await p.getByRole('button', { name: /^Analytics &/ }).click();
    const start = p.getByRole('button', { name: 'Connect with Google', exact: true });
    const connect = p.getByRole('button', { name: 'Connect', exact: true }).first();
    const choose = async name => {
      await start.click();
      await p.getByRole('combobox', { name: 'Property', exact: true }).click();
      await p.getByRole('option', { name: new RegExp(`^${name}`) }).click();
      await p.screenshot({ path: `${env.out}/${env.tag}-google-property.png` });
      await connect.click();
    };
    await start.scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${env.out}/${env.tag}-google-connect.png` });

    await p.evaluate(() => { window.googleCloses = true; });
    await start.click();
    check(await start.isEnabled() && calls.length === 0, 'closing Google’s window changes nothing');
    await p.evaluate(() => { window.googleCloses = false; });

    await choose('Shop');
    await env.toast(p, 'Administrator').first().waitFor();
    check(await start.isVisible(), 'someone who can’t give access is told so, and can sign in as someone else');

    access = { status: 200, json: {} };
    await choose('Journal');
    await env.toast(p, 'Reports connected').first().waitFor();
    const given = calls.at(-1);
    check(given.method === 'POST' && given.path.endsWith('/properties/412345678/accessBindings') && given.body.user === 'reports@three-acts.example' &&
      given.body.roles.join() === 'predefinedRoles/editor', 'Source becomes an Editor of the chosen property only');
    const connected = p.getByRole('textbox', { name: 'Connected property', exact: true });
    check(await connected.inputValue() === 'Journal (412345678)' && await start.count() === 0, 'the connected property shows in place of the button');
    await env.openSection(p, 'CMS');
    await env.openSection(p, 'Settings');
    await p.getByRole('button', { name: /^Analytics &/ }).click();
    await p.waitForFunction(() => [...document.querySelectorAll('input')].some(input => input.value === 'Journal (412345678)'));
    check(true, 'and still does on the next visit, with its name');
    await p.screenshot({ path: `${env.out}/${env.tag}-google-connected.png` });

    await p.getByRole('button', { name: 'Change', exact: true }).click();
    await start.waitFor();
    await p.getByRole('button', { name: 'Cancel', exact: true }).click();
    check(await connected.isVisible(), 'changing it can be cancelled');
    await p.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await start.waitFor();
    check(await connected.count() === 0, 'disconnecting brings the button back');
  } finally {
    await ctx.close();
  }
  return results.join('\n');
}
