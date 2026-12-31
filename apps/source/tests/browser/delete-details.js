// Someone signs up, sends two messages and asks for their details to be deleted.
// Everything runs through the local API. It creates and deletes its own people.
async page => {
  const env = globalThis.CMS_AUDIT_ENV || page.cmsAuditEnv;
  const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 860 } });
  const editor = await context.newPage();
  const results = [];
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
    results.push(`PASS ${message}`);
  };
  const stamp = Date.now();
  const asker = `asks-${stamp}@example.test`;
  const other = `stays-${stamp}@example.test`;
  const api = async (path, body, headers = {}) => {
    const response = await context.request.post(`${env.api}/api${path}`, { data: body, headers });
    if (!response.ok()) throw new Error(`POST ${path} ${response.status()} ${await response.text()}`);
    return (await response.json()).data;
  };
  const send = (email, message) => api('/forms/submit', { form: 'contact', name: 'Asa Kern', email, message }, { 'Idempotency-Key': crypto.randomUUID() });

  try {
    const { headers } = await env.signIn(editor);
    const holds = async (email) => {
      const { profile, submissions, accountId, mentions } = await api('/cms/people/details', { email }, headers);
      return { account: Boolean(accountId), profile: Boolean(profile), submissions: submissions.length, mentions: mentions.length };
    };
    await api('/auth/sign-up', { name: 'Asa Kern', email: asker, password: 'long-enough-password' });
    await send(asker, 'Please delete my details');
    await send(asker, 'Thank you');
    await send(other, `I know ${asker}`);

    await env.openSection(editor, 'People');
    const open = editor.getByRole('button', { name: 'Delete someone’s details…', exact: true });
    await open.click();
    const dialog = editor.getByRole('dialog');
    const address = dialog.getByRole('textbox', { name: 'Their email address' });
    check(await address.evaluate((input) => input === document.activeElement), 'the address is ready to type');
    await address.fill(` ${asker.toUpperCase()} `);
    await editor.keyboard.press('Enter');
    await dialog.getByRole('heading', { name: 'Delete Asa Kern’s details' }).waitFor();
    check(await dialog.getByRole('radio', { name: 'Delete everything' }).isChecked(), 'everything comes first');
    check(await dialog.getByText('2 form submissions').isVisible() && await dialog.getByText('1 message mentioning them').isVisible(), 'the list says what goes and what stays');

    // A message that arrives meanwhile stops the delete, and shows up in the list.
    await send(asker, 'One more thing');
    await dialog.getByRole('button', { name: 'Delete details' }).click();
    await dialog.getByRole('alert').waitFor();
    check(await dialog.getByText('3 form submissions').isVisible(), 'a change since then is shown before anything goes');
    check((await holds(asker)).submissions === 3, 'and nothing has gone');

    await dialog.getByRole('button', { name: 'Delete details' }).click();
    await dialog.getByRole('heading', { name: 'Asa Kern’s details deleted' }).waitFor();
    const after = await holds(asker);
    check(!after.account && !after.profile && after.submissions === 0, 'the account, profile and messages are gone');
    check(after.mentions === 1 && (await holds(other)).submissions === 1, 'somebody else’s message stays');

    const [message] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('link', { name: 'Open message' }).click()]);
    await message.getByText(`I know ${asker}`).first().waitFor();
    check(true, 'the message left to check opens beside the dialog');
    await message.close();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await dialog.waitFor({ state: 'detached' });
    check(await open.evaluate((button) => button === document.activeElement), 'focus returns to where it started');

    // From Forms, for somebody who never had an account.
    await env.openSection(editor, 'Forms');
    await editor.getByRole('button', { name: 'Form options' }).click();
    await editor.getByRole('menuitem', { name: 'Delete someone’s details…' }).click();
    await address.fill(other);
    await editor.keyboard.press('Enter');
    await dialog.getByText('They have no account or orders.').waitFor();
    check(await dialog.getByRole('radio').count() === 0, 'without an account there is only one delete');
    await dialog.getByRole('button', { name: 'Delete details' }).click();
    await dialog.getByRole('heading', { name: 'Asa Kern’s details deleted' }).waitFor();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    check((await holds(other)).submissions === 0, 'a message can go without an account');
    check(await editor.getByText(other).count() === 0, 'and leaves the list');
    return results.join('\n');
  } finally {
    await context.close();
  }
}
