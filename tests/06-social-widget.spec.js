// Social widget: set follow actions with test.com URLs for the talent and save.
// The thank-you page part runs in 09-checkout.spec.js, right after a real staging order.
const { test, expect, ADMIN, talent, settings, setSwitch, toast } = require('./helpers');

test.describe.serial('Social widget @widget', () => {
  test('configure test.com follows for the talent and save @happy', async ({ page }) => {
    test.skip(!talent().id, 'needs the talent id');
    await page.goto(`${ADMIN}/social-widget?brandId=${talent().id}`);
    await setSwitch(page, 'Enable widget', true);
    const heading = page.locator('main div', { hasText: /^Heading/ }).locator('input').first();
    await heading.fill('QA Follow for bonus entries').catch(() => {});
    for (const a of settings.socialWidget.actions) {
      const card = page.locator('main div', { hasText: new RegExp(`^${a.platform}`) }).filter({ has: page.getByRole('button', { name: /\+ ?Follow/ }) }).last();
      if (!(await card.count())) await page.getByRole('button', { name: new RegExp(`\\+ ?${a.platform.replace(/[/ ]/g, '.')}`) }).first().click();
      const platform = page.locator('main div', { hasText: new RegExp(`^${a.platform}`) }).filter({ has: page.getByRole('button', { name: new RegExp(`\\+ ?${a.action}`) }) }).last();
      await platform.getByRole('button', { name: new RegExp(`\\+ ?${a.action}`) }).first().click();
      const url = platform.locator('input[type=text], input[type=url]').filter({ hasNot: page.locator('[placeholder*="label" i]') }).last();
      await url.fill(settings.socialWidget.url);
      await platform.locator('input[type=number]').last().fill(String(a.entries));
    }
    await page.getByRole('button', { name: /save configuration/i }).click();
    await toast(page, /saved successfully/i);
    await page.reload();
    for (const a of settings.socialWidget.actions) await expect(page.getByText(a.platform).first()).toBeVisible();
  });

  test('analytics dialog opens and shows totals @happy', async ({ page }) => {
    await page.goto(`${ADMIN}/social-widget?brandId=${talent().id}`);
    await page.getByRole('button', { name: /^analytics$/i }).click();
    await expect(page.getByText(/total clicks/i)).toBeVisible();
    await expect(page.getByText(/total entries awarded/i)).toBeVisible();
  });

  test('saving with a blank URL is refused @edge', async ({ page }) => {
    await page.goto(`${ADMIN}/social-widget?brandId=${talent().id}`);
    const add = page.getByRole('button', { name: /\+ ?LinkedIn/ }).first();
    test.skip(!(await add.count()), 'LinkedIn already added');
    await add.click();
    const li = page.locator('main div', { hasText: /^LinkedIn/ }).last();
    await li.getByRole('button', { name: /\+ ?Follow/ }).first().click();
    await page.getByRole('button', { name: /save configuration/i }).click();
    await expect(page.getByText(/required|valid url|enter a url/i).first()).toBeVisible();
  });
});
