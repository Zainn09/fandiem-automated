// Partners: create a talent and a charity in admin, check their public pages.
const { test, expect, ADMIN, SITE, qaName, slugify, saveState, trackRecord, asset, eventually, open, uploadFiles } = require('./helpers');

// Talent and charity forms use different example text, so match either.
const NAME = 'main input[placeholder="Taylor Swift"], main input[placeholder="Save the Whales"]';
const USER = 'main input[placeholder="taylor-swift"], main input[placeholder="save-the-whales"]';

async function createPartner(page, type, name) {
  const username = slugify(name);
  await open(page, `${ADMIN}/partners/new?type=${type}`);
  await page.locator(NAME).first().waitFor({ state: 'visible', timeout: 30000 });
  const files = page.locator('main input[type=file]');
  await uploadFiles(page, files.nth(0), asset('qa-cover.png'));   // cover image
  await uploadFiles(page, files.nth(1), asset('qa-avatar.png'));  // profile image
  await page.locator(NAME).first().fill(name);
  await page.locator(USER).first().fill(username);
  const about = page.locator('main [contenteditable=true]').first();
  await about.click();
  await about.type(`${name} is a test ${type.toLowerCase()} partner made by the QA suite.`);
  const site = page.locator('main input[placeholder*="https://"]').first();
  if (await site.isVisible().catch(() => false)) await site.fill('https://test.com');
  await page.getByRole('button', { name: 'Create partner' }).click();
  await expect(page).not.toHaveURL(/\/new/, { timeout: 60000 });
  const id = (page.url().match(/(brn|chr)_[a-z0-9]+/) || [])[0] || null;
  return { name, username, id };
}

test.describe.serial('Partners @partners', () => {
  test('create a talent and see its page @happy', async ({ page }) => {
    const t = await createPartner(page, 'TALENT', qaName('Talent'));
    saveState({ talent: t });
    trackRecord({ kind: 'talent', title: t.name, id: t.id, url: `${SITE}/partners/${t.username}` });
    await eventually(page, `${SITE}/partners/${t.username}`,
      async () => (await page.getByText(t.name).first().isVisible()), 'Talent page shows name');
  });

  test('create a charity and see its page @happy', async ({ page }) => {
    const c = await createPartner(page, 'CHARITY', qaName('Charity'));
    saveState({ charity: c });
    trackRecord({ kind: 'charity', title: c.name, id: c.id, url: `${SITE}/nonprofits/${c.username}` });
    await eventually(page, `${SITE}/nonprofits/${c.username}`,
      async () => (await page.getByText(c.name).first().isVisible()), 'Charity page shows name');
  });

  test('cannot create a talent with no name @edge', async ({ page }) => {
    await open(page, `${ADMIN}/partners/new?type=TALENT`);
    await page.getByRole('button', { name: 'Create partner' }).click();
    await page.waitForTimeout(2000);
    await expect(page).toHaveURL(/\/new/);   // stays on the form
  });

  test('a duplicate username is refused @edge', async ({ page }) => {
    await open(page, `${ADMIN}/partners/new?type=TALENT`);
    await page.locator(NAME).first().fill(qaName('Talent-Dup'));
    await page.locator(USER).first().fill('qa-talent-1216'); // exists since 16 Dec
    await page.getByRole('button', { name: 'Create partner' }).click();
    await page.waitForTimeout(4000);
    await expect(page).toHaveURL(/\/new/);
  });
});
