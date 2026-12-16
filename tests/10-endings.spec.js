// Endings: what happens when an auction or a sweep runs out of time.
// Auction: make a fresh public auction, bid on it as the fan, then move its end time to a couple of
// minutes from now (Pacific). After it ends, open it from Admin > Auctions and check "Auction Ended"
// and that the fan is the winner. Sweep: make a fresh sweep, give the fan entries, end it the same
// way, then press Draw Winners in admin and check a winner appears.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, readState, saveState, trackRecord, settings, open, settle, eventually, adminRow, openAssign, minutesFromNow, daysFromNow, pacific } = h;
const { createSweep, setSweepEnd, createAuction, setAuctionEnd, placeBid } = require('./flows');

const END_IN = settings.endingInMinutes || 2;          // how far ahead the new end time is set
const WAIT = settings.endingWaitMinutes || 10;         // how long to wait for the site to close it

async function waitPast(page, iso) {
  const until = new Date(iso).getTime() + 30000;
  while (Date.now() < until) {
    console.log(`Waiting for the end time (${pacific(new Date(iso))} PT): ${Math.ceil((until - Date.now()) / 1000)}s left`);
    await page.waitForTimeout(Math.min(15000, Math.max(1000, until - Date.now())));
  }
}

test.describe.serial('Auction and sweep endings @endings', () => {
  test('auction: bid, end it now, winner shows in admin @auctions @edge', async ({ page }) => {
    const a = await createAuction(page, { title: qaName('Auction-Ending'), isPublic: true, start: minutesFromNow(0), end: daysFromNow(1) });
    saveState({ endingAuction: a });
    await eventually(page, `${SITE}/auctions/${a.slug}`, async () => page.getByRole('button', { name: /place bid|bid now/i }).first().isVisible(), 'Auction open for bids');
    await placeBid(page, a);
    const end = minutesFromNow(END_IN);
    const endPT = await setAuctionEnd(page, a, end);
    console.log(`Auction end moved to ${endPT} PT`);
    saveState({ endingAuction: { ...a, endsAt: end.toISOString() } });
    await waitPast(page, end.toISOString());

    // Admin > Auctions list: the row says Ended. Then open it like a person would.
    const deadline = Date.now() + WAIT * 60000;
    let row;
    while (Date.now() < deadline) {
      row = await adminRow(page, 'auctions', a.title);
      if (/Ended/.test(row.text)) break;
      await page.waitForTimeout(20000);
    }
    trackRecord({ kind: 'auction', id: a.id, title: a.title, adminRow: row?.text });
    expect(row.text, 'admin list shows the auction as Ended').toMatch(/Ended/);
    await page.locator('main tr', { hasText: a.title }).first().getByText(a.title).first().click();
    await settle(page);
    await expect(page.getByText(/auction ended/i).first()).toBeVisible({ timeout: 30000 });
    let won = false;
    while (!won && Date.now() < deadline) {
      won = await page.locator('main').getByText(/winners?/i).first().isVisible().catch(() => false)
        && await page.locator('main').getByText(settings.fanAccount.displayName).first().isVisible().catch(() => false);
      if (!won) { await page.getByRole('button', { name: /refresh/i }).first().click().catch(() => page.reload()); await settle(page, 3000); }
    }
    expect(won, `the winner (${settings.fanAccount.displayName}) is shown on the auction's admin page`).toBe(true);
    trackRecord({ kind: 'auction', id: a.id, title: a.title, status: 'Ended', winner: settings.fanAccount.displayName });
  });

  test('auction: no more bids after it ends @auctions @edge', async ({ page }) => {
    const a = readState().endingAuction; test.skip(!a?.slug, 'needs the ended auction');
    test.skip(Date.now() < new Date(a.endsAt).getTime(), 'the auction has not ended yet');
    await eventually(page, `${SITE}/auctions/${a.slug}`, async () =>
      !(await page.getByRole('button', { name: /place bid|bid now/i }).first().isEnabled().catch(() => false)), 'Bid button gone or disabled');
    await expect(page.getByText(/ended|closed|sold|winner/i).first()).toBeVisible();
  });

  test('sweep: give entries, end it now, Draw Winners picks a winner @sweeps @edge', async ({ page }) => {
    const s = await createSweep(page, { title: qaName('Sweep-Ending'), isPublic: true, start: minutesFromNow(0), end: daysFromNow(1) });
    saveState({ endingSweep: s });
    // An entrant to draw from: the fan gets 100 entries from Admin > Users > Sweeps.
    const dlg = await openAssign(page, s.title);
    await dlg.locator('input[type=number], input[placeholder^="e.g"]').last().fill('100');
    await dlg.getByRole('button', { name: /assign entries/i }).click();
    await expect(dlg.getByText(/assigned [\d,]+ entries/i)).toBeVisible();
    const end = minutesFromNow(END_IN);
    const endPT = await setSweepEnd(page, s, end);
    console.log(`Sweep end moved to ${endPT} PT`);
    saveState({ endingSweep: { ...s, endsAt: end.toISOString() } });
    await waitPast(page, end.toISOString());

    const deadline = Date.now() + WAIT * 60000;
    let row;
    while (Date.now() < deadline) {
      row = await adminRow(page, 'sweeps', s.title);
      if (/Ended/.test(row.text)) break;
      await page.waitForTimeout(20000);
    }
    expect(row.text, 'admin list shows the sweep as Ended').toMatch(/Ended/);
    await page.locator('main tr', { hasText: s.title }).first().getByText(s.title).first().click();
    await settle(page);
    await expect(page.locator('main').getByText(/entrants/i).first()).toBeVisible({ timeout: 30000 });
    await page.locator('main input[type=number]').first().fill('1');          // Winners to draw
    await page.getByRole('button', { name: /^draw winners$/i }).first().click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /draw|confirm|yes|continue/i }).first();
    if (await confirm.isVisible({ timeout: 3000 }).catch(() => false)) await confirm.click();
    await settle(page, 2000);
    await expect(page.locator('main').getByText(/Winners\s*\(?\s*[1-9]/).first()).toBeVisible({ timeout: 60000 });
    const winnersText = await page.locator('main').innerText();
    const winner = (winnersText.match(/Winners[^\n]*\n(?:Export\n)?([^\n]+)/) || [])[1] || 'someone';
    console.log(`Sweep winner drawn: ${winner}`);
    trackRecord({ kind: 'sweep', id: s.id, title: s.title, status: 'Ended', winner });
  });

  test('sweep: the ended sweep no longer takes donations @sweeps @edge', async ({ page }) => {
    const s = readState().endingSweep; test.skip(!s?.slug, 'needs the ended sweep');
    test.skip(Date.now() < new Date(s.endsAt).getTime(), 'the sweep has not ended yet');
    await eventually(page, `${SITE}/sweeps/${s.slug}`, async () =>
      !(await page.getByRole('button', { name: /^donate \$/i }).first().isEnabled().catch(() => false)), 'Donate buttons gone or disabled');
    await expect(page.getByText(/ended|closed|winner/i).first()).toBeVisible();
  });
});
