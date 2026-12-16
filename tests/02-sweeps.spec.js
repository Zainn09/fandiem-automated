// Sweeps: create through the 10-step wizard, check Show in Public Collections on /sweeps,
// then edit (rename + switch Public off) and check the page still opens by link.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, slugify, saveState, readState, asset, eventually, listingHas, gotoStep, pick, fillDate, daysFromNow, setSwitch, talent, charity } = h;

async function createSweep(page, { title, isPublic }) {
  const slug = slugify(title);
  await page.goto(`${ADMIN}/sweeps/create`);
  // 1 Campaign Info
  await page.locator('input[name="campaignInfo.title"]').fill(title);
  const files = page.locator('main input[type=file]');
  await files.nth(0).setInputFiles(asset('qa-cover.png'));
  if (await files.count() > 1) await files.nth(1).setInputFiles([asset('qa-media-1.png'), asset('qa-media-2.png')]).catch(() => files.nth(1).setInputFiles(asset('qa-media-1.png')));
  // 2 Partners
  await gotoStep(page, 2);
  await pick(page, page.getByRole('button', { name: /select talent/i }).first(), talent().name);
  await pick(page, page.getByRole('button', { name: /select one or more charities/i }).first(), charity().name);
  // 8 Sweeps Info
  await gotoStep(page, 8);
  await page.locator('input[name="prizeDetails.prizeTitle"]').fill(`${title} prize`);
  await page.locator('input[name="prizeDetails.numberOfWinners"]').fill('1');
  await fillDate(page.locator('input[name="rulesDates.startDate"]'), daysFromNow(0));
  await fillDate(page.locator('input[name="rulesDates.endDate"]'), daysFromNow(45));
  // 9 Tracking & Visibility
  await gotoStep(page, 9);
  await page.locator('input[name="tracking.urlPath"]').fill(slug);
  await setSwitch(page, 'Show in Public Collection', isPublic);
  // 10 Review & Submit
  await gotoStep(page, 10);
  const stillInvalid = await page.locator('button[aria-label*="needs attention"]').count();
  expect(stillInvalid, 'every wizard step is filled').toBe(0);
  await page.getByRole('button', { name: /create sweeps/i }).click();
  await expect(page).not.toHaveURL(/\/create/, { timeout: 90000 });
  const id = (page.url().match(/[0-9a-f]{8}-[0-9a-f-]{27}/) || [])[0] || null;
  return { title, slug, id };
}

test.describe.serial('Sweeps @sweeps', () => {
  test('create a public sweep, it shows on /sweeps @happy', async ({ page }) => {
    const s = await createSweep(page, { title: qaName('Sweep-Public'), isPublic: true });
    saveState({ sweep: s });
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () => page.getByText(s.title).first().isVisible(), 'Sweep page opens');
    const deadline = Date.now() + h.settings.siteRefreshWaitSeconds * 1000;
    let listed = false;
    while (!listed && Date.now() < deadline) { listed = await listingHas(page, '/sweeps', s.title); if (!listed) await page.waitForTimeout(15000); }
    expect(listed, 'public sweep is listed on /sweeps').toBe(true);
  });

  test('turn Public off and rename: hidden from /sweeps, link still works @happy', async ({ page }) => {
    const s = readState().sweep; test.skip(!s?.id, 'needs the sweep from the previous test');
    const newTitle = `${s.title} Updated`;
    await page.goto(`${ADMIN}/sweeps/${s.id}/edit`);
    await page.locator('input[name="campaignInfo.title"]').fill(newTitle);
    await gotoStep(page, 9);
    await setSwitch(page, 'Show in Public Collection', false);
    await gotoStep(page, 10);
    await page.getByRole('button', { name: /save changes/i }).click();
    await h.toast(page, /saved|updated|success/i);
    saveState({ sweep: { ...s, title: newTitle } });
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () => page.getByText(newTitle).first().isVisible(), 'New title on sweep page');
    expect(await listingHas(page, '/sweeps', newTitle), 'hidden sweep is not listed').toBe(false);
  });

  test('a private sweep is never listed but opens by link @edge', async ({ page }) => {
    const s = await createSweep(page, { title: qaName('Sweep-Hidden'), isPublic: false });
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () => page.getByText(s.title).first().isVisible(), 'Hidden sweep opens by link');
    expect(await listingHas(page, '/sweeps', s.title)).toBe(false);
  });

  test('the wizard will not submit without a title @edge', async ({ page }) => {
    await page.goto(`${ADMIN}/sweeps/create`);
    await gotoStep(page, 10);
    await expect(page.locator('button[aria-label*="Campaign Info"][aria-label*="needs attention"]')).toBeVisible();
  });

  test('end date before start date is refused @edge', async ({ page }) => {
    await page.goto(`${ADMIN}/sweeps/create`);
    await page.locator('input[name="campaignInfo.title"]').fill(qaName('Sweep-BadDates'));
    await gotoStep(page, 8);
    await fillDate(page.locator('input[name="rulesDates.startDate"]'), daysFromNow(10));
    await fillDate(page.locator('input[name="rulesDates.endDate"]'), daysFromNow(2));
    await gotoStep(page, 10);
    await expect(page.locator('button[aria-label*="Sweeps Info"][aria-label*="needs attention"]')).toBeVisible();
  });
});
