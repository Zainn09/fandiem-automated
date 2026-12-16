// Partners: create a talent and a charity in admin, check their public pages.
const { test, expect, ADMIN, SITE, qaName, slugify, saveState, asset, eventually } = require('./helpers');

async function createPartner(page, type, name) {
  const username = slugify(name);
  await page.goto(`${ADMIN}/partners/new?type=${type}`);
  const files = page.locator('main input[type=file]');
  await files.nth(0).setInputFiles(asset('qa-cover.png'));   // cover image
  await files.nth(1).setInputFiles(asset('qa-avatar.png'));  // profile image
  await page.getByPlaceholder('Taylor Swift').fill(name);
  const user = page.getByPlaceholder('taylor-swift');
  await user.fill(username);
  const about = page.locator('main [contenteditable=true]').first();
  await about.click();
  await about.type(`${name} is a test ${type.toLowerCase()} partner made by the QA suite.`);
  await page.getByPlaceholder(/taylorswift\.com/).fill('https://test.com');
  await page.getByRole('button', { name: 'Create partner' }).click();
  await expect(page).not.toHaveURL(/\/new/, { timeout: 60000 });
  const id = (page.url().match(/(brn|chr)_[a-z0-9]+/) || [])[0] || null;
  return { name, username, id };
}

test.describe.serial('Partners @partners', () => {
  test('create a talent and see its page @happy', async ({ page }) => {
    const t = await createPartner(page, 'TALENT', qaName('Talent'));
    saveState({ talent: t });
    await eventually(page, `${SITE}/partners/${t.username}`,
      async () => (await page.getByText(t.name).first().isVisible()), 'Talent page shows name');
  });

  test('create a charity and see its page @happy', async ({ page }) => {
    const c = await createPartner(page, 'CHARITY', qaName('Charity'));
    saveState({ charity: c });
    await eventually(page, `${SITE}/nonprofits/${c.username}`,
      async () => (await page.getByText(c.name).first().isVisible()), 'Charity page shows name');
  });

  test('cannot create a talent with no name @edge', async ({ page }) => {
    await page.goto(`${ADMIN}/partners/new?type=TALENT`);
    await page.getByRole('button', { name: 'Create partner' }).click();
    await page.waitForTimeout(2000);
    await expect(page).toHaveURL(/\/new/);   // stays on the form
  });

  test('a duplicate username is refused @edge', async ({ page }) => {
    await page.goto(`${ADMIN}/partners/new?type=TALENT`);
    await page.getByPlaceholder('Taylor Swift').fill(qaName('Talent-Dup'));
    await page.getByPlaceholder('taylor-swift').fill('qa-talent-1216'); // exists since 16 Dec
    await page.getByRole('button', { name: 'Create partner' }).click();
    await page.waitForTimeout(4000);
    await expect(page).toHaveURL(/\/new/);
  });
});
