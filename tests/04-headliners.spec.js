// Headliners: create with talent + charity, check page and listing, then rename and turn on
// the page password and check the gate (and unlock it, if you set a test password in settings).
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, slugify, saveState, readState, trackRecord, eventually, choose, setSwitch, talent, charity, toast, settings, open, waitForValue } = h;

const NAME = 'main input[placeholder="Taylor Swift"]';
const HANDLE = 'main input[placeholder="taylor-swift"]';

test.describe.serial('Headliners @headliners', () => {
  test('create a headliner, it shows on its page and the listing @happy', async ({ page }) => {
    const name = qaName('Headliner'); const handle = slugify(name);
    await open(page, `${ADMIN}/headliners/new`);
    await page.locator(NAME).waitFor({ state: 'visible', timeout: 30000 });
    const files = page.locator('main input[type=file]');
    await h.uploadFiles(page, files.nth(0), h.asset('qa-banner.png'));
    await h.uploadFiles(page, files.nth(1), h.asset('qa-avatar.png'));
    await page.locator(NAME).fill(name);
    await page.locator(HANDLE).fill(handle);
    const short = page.locator('main input[placeholder^="Two-time"], main textarea[placeholder^="Two-time"]').first();
    if (await short.isVisible().catch(() => false)) await short.fill('Made by the QA suite.');
    const desc = page.locator('main [contenteditable=true]').first();
    await desc.click(); await desc.type('QA headliner description.');
    await choose(page, /select one or more charit/i, charity().name);
    await choose(page, /select one or more talent/i, talent().name);
    await page.getByRole('button', { name: /create headliner/i }).click();
    await expect(page).not.toHaveURL(/\/new/, { timeout: 60000 });
    const id = (page.url().match(/hdl_[a-z0-9]+/) || [])[0] || null;
    saveState({ headliner: { name, handle, id } });
    trackRecord({ kind: 'headliner', title: name, id, url: `${SITE}/headliners/${handle}` });
    await eventually(page, `${SITE}/headliners/${handle}`, async () => page.getByText(name).first().isVisible(), 'Headliner page');
    await eventually(page, `${SITE}/headliners?sortBy=new`, async () => page.getByText(name).first().isVisible(), 'Headliner in listing');
  });

  test('rename and password-protect: gate shows, listing updates @happy', async ({ page }) => {
    const hd = readState().headliner; test.skip(!hd?.id, 'needs the headliner');
    test.skip(!settings.passwords.headlinerPage, 'set passwords.headlinerPage in settings.json to run this');
    const newName = `${hd.name} Updated`;
    await open(page, `${ADMIN}/headliners/${hd.id}`);
    await waitForValue(page.locator(NAME));
    await page.locator(NAME).fill(newName);
    await setSwitch(page, 'Password protected', true);
    await page.locator('main input[type=password]').first().fill(settings.passwords.headlinerPage);
    await page.getByRole('button', { name: /save changes/i }).click();
    await toast(page, /saved|updated|success/i);
    saveState({ headliner: { ...hd, name: newName } });
    trackRecord({ kind: 'headliner', id: hd.id, title: newName, prevTitle: hd.name });
    await eventually(page, `${SITE}/headliners/${hd.handle}`, async () => page.locator('input[type=password]').first().isVisible(), 'Password gate');
    await page.locator('input[type=password]').first().fill(settings.passwords.headlinerPage);
    await page.keyboard.press('Enter');
    await expect(page.getByText(newName).first()).toBeVisible({ timeout: 30000 });
    await eventually(page, `${SITE}/headliners?sortBy=new`, async () => page.getByText(newName).first().isVisible(), 'New name in listing');
  });

  test('a wrong page password is refused @edge', async ({ guestPage: page }) => {
    const hd = readState().headliner; test.skip(!hd?.handle || !settings.passwords.headlinerPage, 'needs the protected headliner');
    await open(page, `${SITE}/headliners/${hd.handle}`);
    await page.locator('input[type=password]').first().fill('definitely-wrong');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/incorrect|invalid|wrong/i).first()).toBeVisible();
  });

  test('the linked talent appears on the headliner page @edge', async ({ page }) => {
    // Open question from the 16 Dec pass: the talent did not show. This fails until that is decided.
    const hd = readState().headliner; test.skip(!hd?.handle, 'needs the headliner');
    await open(page, `${SITE}/headliners/${hd.handle}`);
    await expect(page.getByText(talent().name).first()).toBeVisible();
  });
});
