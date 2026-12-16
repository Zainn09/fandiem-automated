// Free entry (no donation): fill the form, then a person ticks the reCAPTCHA in the open browser.
// The suite never solves the CAPTCHA. Ask your developers for reCAPTCHA test keys on staging if you
// want this to run with nobody watching.
const { test, expect, SITE, settings, readState } = require('./helpers');

test.describe('Free entry @freeentry', () => {
  test('submit the free-entry form and get a confirmation code @happy', async ({ page }) => {
    test.skip(settings.headless, 'needs a visible browser so you can tick the CAPTCHA');
    const f = settings.freeEntry;
    const contest = readState().sweep?.slug || f.contestId;
    await page.goto(`${SITE}/pages/enterwithoutdonating?contestId=${contest}`);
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
    console.log('>>> Tick the "I am not a robot" box and press Submit in the browser window. Waiting up to 3 minutes.');
    await page.waitForURL(/confirmation-free-entry/, { timeout: 180000 });
    await expect(page.getByText(/uc_[a-z0-9]+/i).first()).toBeVisible();
    await expect(page.getByText(/PO Box/i).first()).toBeVisible();
  });

  test('the form will not submit with an empty email @edge', async ({ page }) => {
    await page.goto(`${SITE}/pages/enterwithoutdonating?contestId=${settings.freeEntry.contestId}`);
    await page.locator('#firstName').fill('QA');
    await page.getByRole('button', { name: /^submit$/i }).click();
    await page.waitForTimeout(2000);
    await expect(page).toHaveURL(/enterwithoutdonating/);
  });
});
