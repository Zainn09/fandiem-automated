// Reusable admin and site flows: create and edit sweeps and auctions, place a bid.
// Times are typed in Pacific time (the admin's time zone): start now, end in the future.
const h = require('./helpers');
const { expect, ADMIN, SITE, slugify, asset, open, settle, waitForValue, gotoStep, fixWizard, choose,
  fillDate, setSwitch, toast, talent, charity, uuidIn, adminIdByTitle, trackRecord, daysFromNow, minutesFromNow } = h;

async function fillIfEmpty(page, selector, value) {
  const el = page.locator(selector).first();
  if (!(await el.isVisible().catch(() => false))) return false;
  if (await el.inputValue().catch(() => '')) return false;
  await el.fill(value); return true;
}
async function typeIfEmpty(page, value) {
  const rich = page.locator('main [contenteditable=true]:visible').first();
  if (await rich.count() && !(await rich.innerText()).trim()) { await rich.click(); await rich.type(value); }
}
async function uploads(page, cover, gallery) {
  const files = page.locator('main input[type=file]');
  await files.first().waitFor({ state: 'attached', timeout: 30000 });
  // Wait for each upload to finish: pressing Create while one is running does nothing.
  await h.uploadFiles(page, files.nth(0), asset(cover));
  if (await files.count() > 1) {
    const multiple = await files.nth(1).evaluate(e => e.multiple).catch(() => false);
    await h.uploadFiles(page, files.nth(1), multiple ? gallery.map(asset) : asset(gallery[0]));
  }
  await settle(page, 500);
}
async function submitAndLeave(page, buttonName, kind, title) {
  await page.getByRole('button', { name: buttonName }).last().click();
  try {
    await expect(page).not.toHaveURL(/\/create/, { timeout: 90000 });
  } catch (e) {
    const msg = await page.locator('[data-sonner-toast], [role=status], [role=alert]').allInnerTexts().catch(() => []);
    throw new Error(`Still on the create page after pressing ${buttonName}. Messages on screen: ${msg.join(' / ') || 'none'}`);
  }
  await settle(page);
  return uuidIn(page.url()) || adminIdByTitle(page, kind, title);
}

// ---------------- sweeps ----------------
async function createSweep(page, { title, isPublic = true, start = minutesFromNow(0), end = daysFromNow(30) }) {
  const slug = slugify(title);
  await open(page, `${ADMIN}/sweeps/create`);
  const titleBox = page.locator('input[name="campaignInfo.title"]');
  await titleBox.waitFor({ state: 'visible', timeout: 30000 });
  // 1 Campaign Info: title, description, cover, media gallery
  await titleBox.fill(title);
  await typeIfEmpty(page, `${title} is a test sweep made by the QA suite.`);
  await uploads(page, 'qa-cover.png', ['qa-media-1.png', 'qa-media-2.png']);
  // 2 Partners: talent + charity pickers, artist quote
  await gotoStep(page, 2, 'main [role=combobox]');
  await choose(page, /select talents?/i, talent().name);
  await choose(page, /select one or more charit/i, charity().name);
  await fillIfEmpty(page, 'input[name="promoContent.artistQuoteTitle"]', 'A note from the talent');
  await fillIfEmpty(page, '[name="promoContent.artistQuote"]', 'Thanks for supporting this QA test sweep.');
  // 8 Sweeps Info: prize, winners, dates (Pacific), draw date
  await gotoStep(page, 8, 'input[name="prizeDetails.prizeTitle"]');
  await page.locator('input[name="prizeDetails.prizeTitle"]').fill(`${title} prize`);
  await page.locator('input[name="prizeDetails.numberOfWinners"]').fill('1');
  const startTxt = await fillDate(page.locator('input[name="rulesDates.startDate"]'), start);
  const endTxt = await fillDate(page.locator('input[name="rulesDates.endDate"]'), end);
  const draw = page.locator('input[name="rulesDates.drawDate"]');
  if (await draw.isEnabled().catch(() => false)) await fillDate(draw, new Date(end.getTime() + 86400000)).catch(() => {});
  // 9 Tracking & Visibility
  await gotoStep(page, 9, 'input[name="tracking.urlPath"]');
  await page.locator('input[name="tracking.urlPath"]').fill(slug);
  await setSwitch(page, 'Show in Public Collection', isPublic);
  // 10 Review & Submit: fill anything still marked "needs attention", then create
  await gotoStep(page, 10);
  await fixWizard(page);
  await gotoStep(page, 10);
  const id = await submitAndLeave(page, /create sweeps?/i, 'sweeps', title);
  const rec = { title, slug, id, startsAt: start.toISOString(), endsAt: end.toISOString(), startPT: startTxt, endPT: endTxt, public: isPublic };
  trackRecord({ kind: 'sweep', ...rec, url: `${SITE}/sweeps/${slug}`, admin: `${ADMIN}/sweeps/${id}` });
  return rec;
}

// Opens the sweep edit page and waits until its saved values have loaded.
async function openSweepEdit(page, id) {
  await open(page, `${ADMIN}/sweeps/${id}/edit`);
  await waitForValue(page.locator('input[name="campaignInfo.title"]'));
}
async function saveSweep(page) {
  await gotoStep(page, 10);
  await fixWizard(page);
  await gotoStep(page, 10);
  await page.getByRole('button', { name: /save changes/i }).click();
  await toast(page, /saved|updated|success/i);
}
async function setSweepEnd(page, sweep, end) {
  await openSweepEdit(page, sweep.id);
  await gotoStep(page, 8, 'input[name="rulesDates.endDate"]');
  const endTxt = await fillDate(page.locator('input[name="rulesDates.endDate"]'), end);
  const draw = page.locator('input[name="rulesDates.drawDate"]');
  if (await draw.isEnabled().catch(() => false)) await fillDate(draw, end).catch(() => {});
  await saveSweep(page);
  trackRecord({ kind: 'sweep', id: sweep.id, title: sweep.title, endsAt: end.toISOString(), endPT: endTxt });
  return endTxt;
}

// ---------------- auctions ----------------
// onBidding(page) runs on step 4, e.g. to edit the Bid Increments table. draft: press Save as Draft instead.
async function createAuction(page, { title, isPublic = true, startingBid = 10, onBidding, draft = false, base = ADMIN, start = minutesFromNow(0), end = daysFromNow(30) }) {
  const slug = slugify(title);
  await open(page, `${base}/auctions/create`);
  const titleBox = page.locator('input[name="auctionInfo.title"]');
  await titleBox.waitFor({ state: 'visible', timeout: 30000 });
  // 1 Auction Info
  // The form can reset itself shortly after opening and wipe what was typed. Fill it again if that happens.
  await page.waitForTimeout(2000);
  for (let i = 0; i < 3; i++) {
    await titleBox.fill(title);
    await typeIfEmpty(page, `${title} is a test auction made by the QA suite.`);
    await uploads(page, 'qa-cover.png', ['qa-media-1.png', 'qa-media-2.png']);
    await page.waitForTimeout(1000);
    if (await titleBox.inputValue().catch(() => '') === title) break;
    console.log('The create form reset itself, filling step 1 again.');
  }
  // 2 Partners
  await gotoStep(page, 2, 'main [role=combobox]');
  // A partner's own talent is set automatically, and a partner submits for approval instead of publishing.
  const isPartner = base !== ADMIN;
  if (!isPartner) await choose(page, /select talents?/i, talent().name);
  await choose(page, /select one or more charit/i, charity().name);
  await fillIfEmpty(page, 'input[name="lotDetails.artistQuoteTitle"]', 'A note from the talent');
  await fillIfEmpty(page, '[name="lotDetails.artistQuote"]', 'Thanks for bidding in this QA test auction.');
  await fillIfEmpty(page, '[name="lotDetails.donationTransparency"]', 'All proceeds go to the QA test charity.');
  // 4 Lot and bidding: dates in Pacific, start now, end later
  await gotoStep(page, 4, 'input[name="lotDetails.lotTitle"]');
  await page.locator('input[name="lotDetails.lotTitle"]').fill(`${title} lot`);
  const startTxt = await fillDate(page.locator('input[name="rulesDates.startDate"]'), start);
  const endTxt = await fillDate(page.locator('input[name="rulesDates.endDate"]'), end);
  await fillIfEmpty(page, 'input[name="auctionInfo.lot"]', 'Lot 1');
  await page.locator('input[name="biddingSettings.startingBid"]').fill(String(startingBid));
  await fillIfEmpty(page, 'input[name="lotDetails.lowEstimate"]', String(startingBid));
  await fillIfEmpty(page, 'input[name="lotDetails.highEstimate"]', String(startingBid * 10));
  await fillIfEmpty(page, '[name="lotDetails.condition"]', 'New, QA test item.');
  await fillIfEmpty(page, '[name="lotDetails.returns"]', 'No returns on QA test items.');
  await fillIfEmpty(page, '[name="lotDetails.shipping"]', 'Ships within 2 weeks.');
  if (onBidding) await onBidding(page);
  // 5 Tracking & Visibility
  // (partners do not get the URL path and public switch: an admin sets those)
  if (!isPartner) {
    await gotoStep(page, 5, 'input[name="tracking.urlPath"]');
    await page.locator('input[name="tracking.urlPath"]').fill(slug);
    await setSwitch(page, 'Show in Public Collection', isPublic);
  }
  // 6 Review
  await gotoStep(page, 6);
  await fixWizard(page);
  await gotoStep(page, 6);
  let id = null;
  if (isPartner) {
    await page.getByRole('button', { name: /^submit for approval$/i }).last().click();
    await expect(page, 'the partner form closes after submitting').not.toHaveURL(/\/create/, { timeout: 90000 });
  } else {
    id = await submitAndLeave(page, draft ? /^save as draft$/i : /^create auction$/i, 'auctions', title);
  }
  const rec = { title, slug, id, startsAt: start.toISOString(), endsAt: end.toISOString(), startPT: startTxt, endPT: endTxt, public: isPublic, startingBid };
  trackRecord({ kind: 'auction', ...rec, url: `${SITE}/auctions/${slug}`, admin: `${ADMIN}/auctions/${id}`, leadingBid: null, status: isPartner ? 'Pending' : draft ? 'Draft' : 'Live' });
  return rec;
}
async function openAuctionEdit(page, id) {
  await open(page, `${ADMIN}/auctions/${id}/edit`);
  await waitForValue(page.locator('input[name="auctionInfo.title"]'));
}
// "Save Auction" is only on the last step (6 Review & Submit), like the sweep wizard's save.
async function saveAuction(page) {
  await gotoStep(page, 6);
  await fixWizard(page);
  await gotoStep(page, 6);
  // Saving shows no message: it sends auction.update and goes back to the list. (Looking for the word
  // "updated" used to pass only because older QA auctions in that list have "Updated" in their title.)
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && /auction\.update/.test(r.url()), { timeout: 60000 });
  await page.getByRole('button', { name: /save auction|save changes/i }).first().click();
  const res = await saved;
  if (res.status() !== 200) throw new Error(`Saving the auction failed: HTTP ${res.status()} ${(await res.text().catch(() => '')).slice(0, 300)}`);
  await expect(page, 'the edit page closes after saving').not.toHaveURL(/\/edit/, { timeout: 60000 });
}
async function setAuctionEnd(page, auction, end) {
  await openAuctionEdit(page, auction.id);
  await gotoStep(page, 4, 'input[name="rulesDates.endDate"]');
  const endTxt = await fillDate(page.locator('input[name="rulesDates.endDate"]'), end);
  await saveAuction(page);
  trackRecord({ kind: 'auction', id: auction.id, title: auction.title, endsAt: end.toISOString(), endPT: endTxt });
  return endTxt;
}

// Places the next allowed bid as the signed-in fan. Returns the amount text the toast or page showed.
async function placeBid(page, auction) {
  await open(page, `${SITE}/auctions/${auction.slug}`);
  const bidBtn = page.getByRole('button', { name: /place bid|bid now|^bid \$/i }).first();
  const loginToBid = page.getByRole('button', { name: /log ?in to bid/i }).or(page.getByRole('link', { name: /log ?in to bid/i })).first();
  // On a rerun the fan may already lead this auction: then there is no bid button, only "You're the highest bidder".
  const leading = page.getByRole('button', { name: /you'?re the highest bidder/i }).first();
  await bidBtn.or(loginToBid).or(leading).first().waitFor({ state: 'visible', timeout: 60000 });
  if (await loginToBid.isVisible().catch(() => false)) {
    throw new Error('fandiem.co is signed out in the suite\'s Chrome profile (the auction page shows "Log in to bid"). ' +
      'Click "Sign in once" on the dashboard, sign in to fandiem.co again, then rerun.');
  }
  if (await bidBtn.isVisible().catch(() => false)) {
    await bidBtn.click();
    await page.getByRole('button', { name: /confirm|place bid/i }).last().click().catch(() => {});
    await toast(page, /bid placed successfully/i);
  } else {
    console.log('The fan already leads this auction, so no new normal bid is placed.');
  }
  await expect(page.getByText(/highest bidder/i).first()).toBeVisible({ timeout: 60000 });
  const current = await page.getByText(/current bid/i).first().locator('xpath=..').innerText().catch(() => '');
  const amount = (current.match(/\$[\d,.]+/) || [null])[0];
  trackRecord({ kind: 'auction', id: auction.id, title: auction.title, leadingBid: amount, bids: true });
  return amount;
}

module.exports = { createSweep, openSweepEdit, saveSweep, setSweepEnd, createAuction, openAuctionEdit, saveAuction, setAuctionEnd, placeBid };
