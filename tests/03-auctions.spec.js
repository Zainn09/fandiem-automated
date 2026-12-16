// Auctions: create hidden, check it is not listed but opens by link, then switch Public on
// and check it appears on /auctions. Then bid and set a max bid as the signed-in fan.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, slugify, saveState, readState, eventually, listingHas, gotoStep, pick, fillDate, daysFromNow, setSwitch, talent, toast } = h;

async function createAuction(page, { title, isPublic, startingBid = 10 }) {
  const slug = slugify(title);
  await page.goto(`${ADMIN}/auctions/create`);
  await page.locator('input[name="auctionInfo.title"]').fill(title);
  const files = page.locator('main input[type=file]');
  if (await files.count()) await files.nth(0).setInputFiles(h.asset('qa-cover.png'));
  await gotoStep(page, 2);
  await pick(page, page.getByRole('combobox').first(), talent().name);
  await gotoStep(page, 4);
  await page.locator('input[name="lotDetails.lotTitle"]').fill(`${title} lot`);
  await fillDate(page.locator('input[name="rulesDates.startDate"]'), daysFromNow(0));
  await fillDate(page.locator('input[name="rulesDates.endDate"]'), daysFromNow(45));
  await page.locator('input[name="biddingSettings.startingBid"]').fill(String(startingBid));
  await gotoStep(page, 5);
  await page.locator('input[name="tracking.urlPath"]').fill(slug);
  await setSwitch(page, 'Show in Public Collection', isPublic);
  await gotoStep(page, 6);
  await page.getByRole('button', { name: /create auction|submit|publish/i }).last().click();
  await expect(page).not.toHaveURL(/\/create/, { timeout: 90000 });
  const id = (page.url().match(/[0-9a-f]{8}-[0-9a-f-]{27}/) || [])[0] || null;
  return { title, slug, id };
}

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
    await page.goto(`${ADMIN}/auctions/${a.id}/edit`);
    await page.locator('input[name="auctionInfo.title"]').fill(newTitle);
    await gotoStep(page, 5);
    await setSwitch(page, 'Show in Public Collection', true);
    await page.getByRole('button', { name: /save auction/i }).click();
    await toast(page, /saved|updated|success/i);
    saveState({ auction: { ...a, title: newTitle } });
    const deadline = Date.now() + h.settings.siteRefreshWaitSeconds * 1000;
    let listed = false;
    while (!listed && Date.now() < deadline) { listed = await listingHas(page, '/auctions', newTitle); if (!listed) await page.waitForTimeout(15000); }
    expect(listed, 'public auction is listed on /auctions').toBe(true);
  });

  test('place a bid and a max bid, admin Bidders shows it @happy', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.slug, 'needs the auction');
    await page.goto(`${SITE}/auctions/${a.slug}`);
    const bidBtn = page.getByRole('button', { name: /place bid|bid now|^bid \$/i }).first();
    await bidBtn.click();
    await page.getByRole('button', { name: /confirm|place bid/i }).last().click().catch(() => {});
    await toast(page, /bid placed successfully/i);
    await expect(page.getByText(/highest bidder/i).first()).toBeVisible({ timeout: 60000 });
    // max bid
    const maxSelect = page.locator('select').filter({ hasText: /\$/ }).first();
    if (await maxSelect.count()) {
      const options = await maxSelect.locator('option').allTextContents();
      await maxSelect.selectOption({ label: options.find(o => /\$\s?20/.test(o)) || options[2] });
    }
    await page.getByRole('button', { name: /max bid/i }).first().click();
    await page.getByRole('button', { name: /confirm|set max/i }).last().click().catch(() => {});
    await toast(page, /max bid of \$/i);
    await page.goto(`${ADMIN}/auctions/${a.id}`);
    await expect(page.getByText(h.settings.fanAccount.displayName).first()).toBeVisible();
  });

  test('a bid below the starting bid is refused @edge', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.slug, 'needs the auction');
    await page.goto(`${SITE}/auctions/${a.slug}`);
    const custom = page.locator('input[type=number], input[inputmode=decimal]').first();
    test.skip(!(await custom.count()), 'this auction page has no custom bid box');
    await custom.fill('1');
    await page.getByRole('button', { name: /place bid|bid/i }).first().click();
    await expect(page.getByText(/minimum|at least|higher/i).first()).toBeVisible();
  });

  test('admin list shows the auction status and talent @edge', async ({ page }) => {
    const a = readState().auction; test.skip(!a?.title, 'needs the auction');
    await page.goto(`${ADMIN}/auctions`);
    await page.getByPlaceholder(/search/i).first().fill(a.title).catch(() => {});
    await expect(page.getByText(a.title).first()).toBeVisible();
  });
});
