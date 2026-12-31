// Importing dates like 01/02/2027: nothing imports until somebody says which
// part is the day, the preview spells each date out, and the day that was
// chosen is the day that's saved. A date that can only be read one way answers
// the question itself, and one that isn't real is pointed out.
async page => {
  const env = page.cmsAuditEnv;
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Africa/Johannesburg' });
  page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const results = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); results.push(`PASS ${message}`); };
  const stamp = Date.now().toString(36);
  const records = `${env.api}/api/cms/collections/articles/records`;
  let headers;
  const made = async () => (await (await page.request.get(records, { headers })).json()).data.records.filter((record) => String(record.values.slug).endsWith(stamp));
  const choose = async (rows) => {
    await page.locator('input[type=file]').setInputFiles({ name: 'events.csv', mimeType: 'text/csv', buffer: Buffer.from(['Title,Slug,Published at', ...rows].join('\n')) });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  };
  try {
    ({ headers } = await env.signIn(page));
    await env.openCollection(page, 'Articles');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const question = page.getByRole('group', { name: 'How are the dates in “Published at” written?', exact: true });
    const dayFirst = question.getByRole('radio', { name: /^Day first/ });
    const monthFirst = question.getByRole('radio', { name: /^Month first/ });
    const preview = page.getByRole('region', { name: 'Row preview', exact: true });

    await choose([`Derby,derby-${stamp},01/02/2027`, `Final,final-${stamp},05/03/2027 19:30`]);
    check(!await dayFirst.isChecked() && !await monthFirst.isChecked(), 'the screen doesn’t answer for the person when the file can’t tell');
    check((await question.innerText()).includes('Mon, 1 February 2027') && (await question.innerText()).includes('Sat, 2 January 2027'), 'each answer shows what a date from the file becomes');
    await page.getByRole('button', { name: /^Import 2 / }).click();
    const refusal = page.getByRole('region', { name: 'Notifications' }).getByText('Choose how the dates are written', { exact: true });
    await refusal.waitFor();
    check(await page.getByRole('button', { name: '1 question to answer', exact: true }).isVisible(), 'the header counts one question, not a problem per row');
    check(await dayFirst.evaluate((radio) => radio === document.activeElement) && (await made()).length === 0, 'importing without an answer imports nothing and goes to the question');
    await page.keyboard.press('Space');
    await preview.getByText('Mon, 1 February 2027', { exact: true }).waitFor();
    await refusal.waitFor({ state: 'detached' });
    check(true, 'answering clears the message');
    await monthFirst.check({ force: true });
    await preview.getByText('Sat, 2 January 2027', { exact: true }).waitFor();
    await dayFirst.check({ force: true });
    await page.getByRole('button', { name: /^Import 2 / }).click();
    let saved = [];
    for (let attempt = 0; attempt < 50 && saved.length < 2; attempt++) { await page.waitForTimeout(200); saved = await made(); }
    const at = (slug) => saved.find((record) => record.values.slug === `${slug}-${stamp}`)?.values.publishedAt;
    check(at('derby') === '2027-02-01T00:00:00.000Z', `1 February is saved as 1 February (${at('derby')})`);
    check(at('final') === '2027-03-05T19:30:00.000Z', `a time is on the site’s clock, which is UTC here and not the reader’s (${at('final')})`);

    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await choose([`A,a-${stamp},01/02/2027`, `B,b-${stamp},13/02/2027`, `C,c-${stamp},31/02/2027`]);
    check(await dayFirst.isChecked() && (await question.innerText()).includes('13/02/2027 in row 3'), 'a date that can only be day first answers, and is named');
    await page.getByRole('button', { name: /^Import 3 / }).click();
    await preview.getByText('“31/02/2027” doesn’t exist: February 2027 has 28 days. Correct it in your spreadsheet and replace the file, or turn on “Skip this row”.', { exact: true }).waitFor();
    check((await made()).length === 2, 'a date that isn’t real stops the import and is shown');

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await choose([`D,d-${stamp},2027-02-01`, `E,e-${stamp},1 Feb 2027`]);
    await preview.getByText('Mon, 1 February 2027', { exact: true }).waitFor();
    check(await question.count() === 0, 'dates that read one way ask nothing');

    // A role's last day needs a day. Its row can still be skipped, as the message says.
    await env.signInMock(page, '/workspaces/cedar-house/main');
    await env.openSection(page, 'People');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(`Name,Email,Membership level,Expiry date\nAda,ada-${stamp}@new.example,Member,December 2027\n`) });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByText('“December 2027” has no day.').first().waitFor();
    await page.getByRole('switch', { name: 'Skip this row', exact: true }).click();
    await page.getByText('“December 2027” has no day.').first().waitFor({ state: 'detached' });
    check(await page.getByText('December 2027', { exact: true }).first().isVisible(), 'an end date without a day is explained, and its row can be skipped');
    return { results };
  } finally {
    for (const { id } of await made().catch(() => [])) await page.request.delete(`${records}/${id}`, { headers }).catch(() => {});
    await ctx.close();
  }
}
