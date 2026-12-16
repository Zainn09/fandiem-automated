// Sweeps: create through the 10-step wizard (start now in Pacific time, end in 30 days), check
// Show in Public Collections on /sweeps, then edit (rename + switch Public off) and check the
// page still opens by link.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, saveState, readState, trackRecord, eventually, listingHas, gotoStep, fillDate, daysFromNow, setSwitch, open, stepsNeedingAttention } = h;
const { createSweep, openSweepEdit, saveSweep } = require('./flows');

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
    await openSweepEdit(page, s.id);
    await page.locator('input[name="campaignInfo.title"]').fill(newTitle);
    await gotoStep(page, 9, 'input[name="tracking.urlPath"]');
    await setSwitch(page, 'Show in Public Collection', false);
    await saveSweep(page);
    saveState({ sweep: { ...s, title: newTitle, public: false } });
    trackRecord({ kind: 'sweep', id: s.id, title: newTitle, prevTitle: s.title, public: false });
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () => page.getByText(newTitle).first().isVisible(), 'New title on sweep page');
    expect(await listingHas(page, '/sweeps', newTitle), 'hidden sweep is not listed').toBe(false);
  });

  test('a private sweep is never listed but opens by link @edge', async ({ page }) => {
    const s = await createSweep(page, { title: qaName('Sweep-Hidden'), isPublic: false });
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () => page.getByText(s.title).first().isVisible(), 'Hidden sweep opens by link');
    expect(await listingHas(page, '/sweeps', s.title)).toBe(false);
  });

  test('the wizard will not submit without a title @edge', async ({ page }) => {
    await open(page, `${ADMIN}/sweeps/create`);
    await page.locator('input[name="campaignInfo.title"]').waitFor();
    await gotoStep(page, 10);
    const bad = await stepsNeedingAttention(page);
    expect(bad.some(l => /campaign info/i.test(l)), `Campaign Info flagged (flagged: ${bad.join('; ')})`).toBe(true);
  });

  test('end date before start date is refused @edge', async ({ page }) => {
    await open(page, `${ADMIN}/sweeps/create`);
    await page.locator('input[name="campaignInfo.title"]').fill(qaName('Sweep-BadDates'));
    await gotoStep(page, 8, 'input[name="rulesDates.startDate"]');
    await fillDate(page.locator('input[name="rulesDates.startDate"]'), daysFromNow(10));
    await fillDate(page.locator('input[name="rulesDates.endDate"]'), daysFromNow(2));
    await gotoStep(page, 10);
    const bad = await stepsNeedingAttention(page);
    expect(bad.some(l => /sweeps info/i.test(l)), `Sweeps Info flagged (flagged: ${bad.join('; ')})`).toBe(true);
  });
});
