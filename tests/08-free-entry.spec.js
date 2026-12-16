// Free entry (no donation): the suite fills the form, then YOU tick the reCAPTCHA and press Submit
// in the Chrome window. The suite never solves the CAPTCHA. If nobody ticks it in time, the test is
// marked skipped, not failed.
const { test, expect, SITE, settings, readState, trackRecord, open, askPerson } = require('./helpers');

test.describe('Free entry @freeentry', () => {
  test('submit the free-entry form and get a confirmation code @happy', async ({ page }) => {
    test.skip(settings.headless, 'needs a visible browser so you can tick the CAPTCHA');
    const f = settings.freeEntry;
    const sweep = readState().sweep;
    const contest = sweep?.slug || f.contestId;
    await open(page, `${SITE}/pages/enterwithoutdonating?contestId=${contest}`);
    await page.locator('#firstName').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#firstName').fill(f.firstName);
    await page.locator('#lastName').fill(f.lastName);
    await page.locator('#email').fill(f.email);
    await page.locator('input[name=phone]').fill(f.phone);
    await page.locator('#address1').fill(f.address1);
    await page.getByRole('button', { name: /select country/i }).click();
    await page.getByPlaceholder('Search...').first().fill(f.country);
    await page.getByText(f.country, { exact: true }).last().click();
    await page.getByRole('button', { name: /select state/i }).click();
    await page.getByPlaceholder('Search...').last().fill(f.state);
    await page.getByText(f.state, { exact: true }).last().click();
    await page.locator('#city').fill(f.city);
    await page.locator('#zip').fill(f.zip);
    await page.bringToFront();
    const minutes = settings.personWaitMinutes || 5;
    askPerson(`Free entry form is filled. In the Chrome window, tick "I'm not a robot" and press Submit. Waiting ${minutes} minutes.`);
    const done = await page.waitForURL(/confirmation-free-entry/, { timeout: minutes * 60000 }).then(() => true).catch(() => false);
    test.skip(!done, `Nobody ticked the CAPTCHA within ${minutes} minutes`);
    await expect(page.getByText(/unique code/i).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(/PO Box/i).first()).toBeVisible();
    trackRecord({ kind: 'free entry', title: `Free entry for ${sweep?.title || contest}`, url: page.url() });
  });

  test('the form will not submit with an empty email @edge', async ({ page }) => {
    await open(page, `${SITE}/pages/enterwithoutdonating?contestId=${readState().sweep?.slug || settings.freeEntry.contestId}`);
    await page.locator('#firstName').fill('QA');
    await page.getByRole('button', { name: /^submit$/i }).click();
    await page.waitForTimeout(2000);
    await expect(page).toHaveURL(/enterwithoutdonating/);
  });
});
