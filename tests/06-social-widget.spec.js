// Social widget: set follow actions with test.com URLs for the talent and save.
// The thank-you page part runs in 09-checkout.spec.js, right after a staging order.
const { test, expect, ADMIN, talent, settings, setSwitch, toast, open, settle, esc } = require('./helpers');

// The URL box placeholder for each platform, e.g. "https://instagram.com/username".
const DOMAIN = { 'Instagram': 'instagram', 'Twitter / X': '(twitter|x)\\.com', 'Facebook': 'facebook', 'YouTube': 'youtube', 'TikTok': 'tiktok', 'Spotify': 'spotify', 'Apple Music': 'apple', 'LinkedIn': 'linkedin' };

// The platform's row button. Before a platform is added it reads just "Facebook"; after, "Facebook 1 action".
const header = (page, platform) => page.locator('main button').filter({ hasText: new RegExp(`^\\s*${esc(platform)}`) }).first();
async function urlBoxIndex(page, platform) {
  return page.locator('main input').evaluateAll((els, src) => {
    const re = new RegExp(src, 'i');
    return els.findIndex(e => e.type !== 'hidden' && re.test(e.placeholder || '') && e.offsetParent !== null);
  }, DOMAIN[platform] || esc(platform));
}

// Adds the platform if needed, opens it, and sets its first action's URL and entries.
async function setAction(page, a) {
  const head = header(page, a.platform);
  await head.waitFor({ state: 'visible', timeout: 30000 });
  const added = /action/i.test(await head.innerText());
  // A new platform: one click opens its action picker (Follow, Visit Profile...).
  // An added one: the URL box may already show; if not, one click opens it.
  // Never click the row twice, because the second click closes it again.
  let idx = await urlBoxIndex(page, a.platform);
  if (idx < 0) { await head.click(); await settle(page, 600); idx = await urlBoxIndex(page, a.platform); }
  if (idx < 0) {
    const pickAction = head.locator(`xpath=following::*[self::button or self::a or @role="button"][normalize-space()="${a.action}"][1]`);
    if (!(await pickAction.isVisible().catch(() => false))) { await head.click(); await settle(page, 600); }
    await pickAction.waitFor({ state: 'visible', timeout: 15000 });
    await pickAction.click();
    await settle(page, 600);
    idx = await urlBoxIndex(page, a.platform);
  }
  expect(idx, `${a.platform} has a URL box${added ? '' : ' after adding the ' + a.action + ' action'}`).toBeGreaterThanOrEqual(0);
  const url = page.locator('main input').nth(idx);
  await url.fill(settings.socialWidget.url);
  const entries = url.locator('xpath=following::input[@type="number"][1]');
  await entries.fill(String(a.entries));
}

test.describe.serial('Social widget @widget', () => {
  test('configure test.com follows for the talent and save @happy', async ({ page }) => {
    test.skip(!talent().id, 'needs the talent id');
    await open(page, `${ADMIN}/social-widget?brandId=${talent().id}`);
    await expect(page.locator('main').getByText(talent().name).first()).toBeVisible({ timeout: 30000 });
    await setSwitch(page, 'Enable widget', true);
    await page.locator('main input[placeholder^="Follow us"]').first().fill('QA Follow for bonus entries');
    for (const a of settings.socialWidget.actions) await setAction(page, a);
    await page.getByRole('button', { name: /save configuration/i }).click();
    await toast(page, /saved successfully/i);
    await page.reload(); await settle(page);
    for (const a of settings.socialWidget.actions) await expect(header(page, a.platform)).toContainText(/action/i);
  });

  test('analytics dialog opens and shows totals @happy', async ({ page }) => {
    await open(page, `${ADMIN}/social-widget?brandId=${talent().id}`);
    await page.getByRole('button', { name: /^analytics$/i }).click();
    await expect(page.getByText(/total clicks/i)).toBeVisible();
    await expect(page.getByText(/total entries awarded/i)).toBeVisible();
  });

  test('saving with a blank URL is refused @edge', async ({ page }) => {
    await open(page, `${ADMIN}/social-widget?brandId=${talent().id}`);
    const li = header(page, 'LinkedIn');
    await li.waitFor({ state: 'visible', timeout: 30000 });
    test.skip(/action/i.test(await li.innerText()), 'LinkedIn already added');
    await li.click(); await settle(page, 600);
    if ((await urlBoxIndex(page, 'LinkedIn')) < 0) {
      const follow = li.locator('xpath=following::*[self::button or self::a or @role="button"][normalize-space()="Follow"][1]');
      if (!(await follow.isVisible().catch(() => false))) { await li.click(); await settle(page, 600); }
      await follow.click();
    }
    const idx = await urlBoxIndex(page, 'LinkedIn');
    if (idx >= 0) await page.locator('main input').nth(idx).fill('');
    await page.getByRole('button', { name: /save configuration/i }).click();
    await expect(page.getByText(/required|valid url|enter a url|invalid/i).first()).toBeVisible();
  });
});
