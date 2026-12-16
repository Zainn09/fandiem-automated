// Users and the entry cap: 20,000 valid entries per user per sweep (confirmed as intended).
const { test, expect, ADMIN, settings, readState, saveState } = require('./helpers');
const sweepTitle = () => readState().sweep?.title || 'QA-Sweep-Public-1216 Updated';

async function openAssign(page) {
  await page.goto(`${ADMIN}/users?q=${encodeURIComponent(settings.fanAccount.displayName)}`);
  await page.getByRole('button', { name: /^sweeps$/i }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByText(/select a sweeps/i).click();
  await page.keyboard.type(sweepTitle().slice(0, 18));
  await page.waitForTimeout(1500);
  await page.getByText(sweepTitle()).last().click();
  return dlg;
}
const current = async dlg => Number(((await dlg.getByText(/current entries/i).innerText()).match(/([\d,]+)\s*\//) || [, '0'])[1].replace(/,/g, ''));

test.describe.serial('Users and entry cap @users', () => {
  test('find the fan in admin users @happy', async ({ page }) => {
    await page.goto(`${ADMIN}/users?q=${encodeURIComponent(settings.fanAccount.displayName)}`);
    await expect(page.getByText(settings.fanAccount.displayName).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^bonus$/i }).first()).toBeVisible();
  });

  test('more than the cap in one go is refused @edge', async ({ page }) => {
    const dlg = await openAssign(page);
    await dlg.locator('input[type=number], input[placeholder^="e.g"]').last().fill(String(settings.entryCap + 1));
    await dlg.getByRole('button', { name: /assign entries/i }).click();
    await expect(dlg.getByText(/can only receive/i)).toBeVisible();
  });

  test('fill up to 100 under the cap, then one over the rest is refused @edge', async ({ page }) => {
    const dlg = await openAssign(page);
    const have = await current(dlg);
    const toAdd = settings.entryCap - 100 - have;
    if (toAdd > 0) {
      await dlg.locator('input[type=number], input[placeholder^="e.g"]').last().fill(String(toAdd));
      await dlg.getByRole('button', { name: /assign entries/i }).click();
      await expect(dlg.getByText(/assigned [\d,]+ entries/i)).toBeVisible();
    }
    const left = settings.entryCap - (await current(dlg));
    saveState({ capRoom: left });
    await dlg.locator('input[type=number], input[placeholder^="e.g"]').last().fill(String(left + 1));
    await dlg.getByRole('button', { name: /assign entries/i }).click();
    await expect(dlg.getByText(new RegExp(`can only receive ${left.toLocaleString('en-US')} more`, 'i'))).toBeVisible();
  });
});
