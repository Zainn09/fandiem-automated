// Auctions: create hidden (start now in Pacific time, end in 30 days), check it is not listed but
// opens by link, then switch Public on and check it appears on /auctions. Then bid and set a max bid.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, saveState, readState, trackRecord, eventually, listingHas, gotoStep, setSwitch, toast, open, adminRow, settings } = h;
const { createAuction, openAuctionEdit, saveAuction, placeBid } = require('./flows');

test.describe.serial('Auctions @auctions', () => {
  test('create a hidden auction: not listed, opens by link @happy', async ({ page }) => {
    const a = await createAuction(page, { title: qaName('Auction'), isPublic: false });
    saveState({ auction: a });
    await eventually(page, `${SITE}/auctions/${a.slug}`, async () => page.getByText(a.title).first().isVisible(), 'Auction page opens by link');
    expect(await listingHas(page, '/auctions', a.title), 'hidden auction is not listed').toBe(false);
  });

  test('switch Public on and rename: it appears on /auctions @happy', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.id, 'needs the auction from the previous test');
    const newTitle = `${a.title} Updated`;
    await openAuctionEdit(page, a.id);
    await page.locator('input[name="auctionInfo.title"]').fill(newTitle);
    await gotoStep(page, 5, 'input[name="tracking.urlPath"]');
    await setSwitch(page, 'Show in Public Collection', true);
    await saveAuction(page);
    saveState({ auction: { ...a, title: newTitle, public: true } });
    trackRecord({ kind: 'auction', id: a.id, title: newTitle, prevTitle: a.title, public: true });
    const deadline = Date.now() + settings.siteRefreshWaitSeconds * 1000;
    let listed = false;
    while (!listed && Date.now() < deadline) { listed = await listingHas(page, '/auctions', newTitle); if (!listed) await page.waitForTimeout(15000); }
    expect(listed, 'public auction is listed on /auctions').toBe(true);
  });

  test('place a bid and a max bid, admin Bidders shows it @happy', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.slug, 'needs the auction');
    await placeBid(page, a);
    // The bid box has a "Normal Bid | Max Bid" switch. Max Bid shows a list of amounts (select#maxBid)
    // and a "Place Max Bid ($11.00)" button.
    await page.getByRole('button', { name: /^max bid$/i }).first().click();
    const maxSelect = page.locator('select#maxBid').or(page.locator('select').filter({ hasText: /\$/ })).first();
    await maxSelect.waitFor({ state: 'visible', timeout: 30000 });
    const options = await maxSelect.locator('option').allTextContents();
    await maxSelect.selectOption({ label: options.find(o => /^\s*\$\s?20(\.00)?\s*$/.test(o)) || options[Math.min(2, options.length - 1)] });
    await page.getByRole('button', { name: /^place max bid/i }).first().click();
    await page.getByRole('button', { name: /^confirm/i }).last().click({ timeout: 5000 }).catch(() => {});
    await toast(page, /max(imum)? bid (of \$|set|placed|updated)|max bid.*\$\d/i);
    // Admin Bidders names the fan by their Shopify name ("Abdul Rehman"), not the admin Users display
    // name ("Test Abdul Rehman"), so find the fan by email.
    const email = await h.fanEmail(page);
    await open(page, `${ADMIN}/auctions/${a.id}`);
    await expect(page.locator('main tr', { hasText: email || settings.fanAccount.match }).first(),
      'the fan is listed in admin Bidders').toBeVisible({ timeout: 30000 });
    const row = await adminRow(page, 'auctions', a.title);
    trackRecord({ kind: 'auction', id: a.id, title: a.title, adminRow: row.text });
  });

  test('a bid below the starting bid is refused @edge', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.slug, 'needs the auction');
    await open(page, `${SITE}/auctions/${a.slug}`);
    const custom = page.locator('input[type=number], input[inputmode=decimal]').first();
    test.skip(!(await custom.count()), 'this auction page has no custom bid box');
    await custom.fill('1');
    await page.getByRole('button', { name: /place bid|bid/i }).first().click();
    await expect(page.getByText(/minimum|at least|higher/i).first()).toBeVisible();
  });

  test('admin list shows the auction as Active and Live @edge', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.title, 'needs the auction');
    const row = await adminRow(page, 'auctions', a.title);
    expect(row.text).toMatch(/Active/);
    expect(row.text).toMatch(/Live/);
    expect(row.text, 'times are shown in Pacific').toMatch(/PT/);
  });
});
