// Tracking links: the partner's link is created automatically and its Order Analytics page loads.
const { test, expect, ADMIN, SITE, talent, toStaging } = require('./helpers');

test.describe('Tracking links @tracking', () => {
  test('the talent has a tracking link and its analytics page loads @happy', async ({ page }) => {
    await page.goto(`${ADMIN}/tracking-passwords/partners`);
    await page.getByPlaceholder(/search/i).first().fill(talent().name);
    await page.waitForTimeout(2500);
    await expect(page.getByText(talent().name).first()).toBeVisible();
    const url = `${SITE}/pages/42d873dc-3f31-11eb-b378-0242ac130002?vendor=${encodeURIComponent(talent().name)}`;
    await page.goto(toStaging(url));
    const frame = page.frameLocator('iframe').first();
    await expect(frame.getByText(/total raised/i).first()).toBeVisible({ timeout: 60000 });
    await expect(frame.getByText(/total entrants/i).first()).toBeVisible();
  });

  test('an unknown vendor shows no campaigns @edge', async ({ page }) => {
    await page.goto(`${SITE}/pages/42d873dc-3f31-11eb-b378-0242ac130002?vendor=QA-Nobody-0000`);
    const frame = page.frameLocator('iframe').first();
    await expect(frame.getByText(/QA-Sweep/i)).toHaveCount(0, { timeout: 30000 });
  });
});
