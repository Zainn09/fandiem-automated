// Bid increments on fandiem.co: normal bids, max bids, changing the table while live, old auctions,
// late bids and auction end. The numbers in the titles are the numbers of the QA checklist.
// A is the suite's fan. Tests that take bidderB need a second fan: node scripts/login.js --as bidder-b
const h = require('./helpers');
const { test, expect, qaName, settings, saveState, readState, gotoStep, toast, minutesFromNow, daysFromNow, adminRow } = h;
const { createAuction, saveAuction, setAuctionEnd } = require('./flows');
const I = require('./increments');
const { DEFAULT } = I;
const ev = require('./evidence');

const A = settings.fanAccount.match;
const inc = () => readState().inc || {};
const keep = patch => saveState({ inc: { ...inc(), ...patch } });
const firstStep = step => DEFAULT.map((r, i) => (i ? r : [0, 99, step]));

test.beforeEach(() => ev.reset());
test.afterEach(async ({ page }, info) => { await ev.record(info, page); });

async function auction(page, name, startingBid = 25, table) {
  const a = await createAuction(page, { title: qaName(`Inc-${name}`), isPublic: false, startingBid, onBidding: table ? p => I.setRows(p, table) : undefined });
  ev.note({ auction: a, bidder: A });
  return a;
}
// Reloads until the page shows what is expected (the site can lag a few seconds behind a bid).
async function sees(p, a, want, what) {
  await expect.poll(async () => {
    await I.openAuction(p, a);
    const now = await I.readBids(p);
    ev.note({ seen: JSON.stringify(now) });
    return Object.fromEntries(Object.keys(want).map(k => [k, now[k]]));
  }, { message: what, timeout: 90000, intervals: [3000] }).toEqual(want);
}
async function bid(p, a, amount) { await I.openAuction(p, a); await I.placeNormal(p, amount); }
async function max(p, a, amount) { await I.openAuction(p, a); await I.placeMax(p, amount); }
// Admin work happens in its own tab, so a bidder's page stays open and is not reloaded.
async function changeTable(page, a, rows) {
  const admin = await page.context().newPage();
  await I.openTable(admin, a.id);
  await I.setRows(admin, rows);
  await saveAuction(admin);
  await admin.close();
}

test.describe('Normal bids @increments @bidding', () => {
  test('the expected amounts match the checklist @happy', async () => {
    expect(I.ladder(DEFAULT, 25, 6)).toEqual([25, 50, 75, 100, 150, 200]);
    expect(I.ladder(DEFAULT, 450, 3)).toEqual([450, 500, 600]);
    expect(I.ladder(DEFAULT, 550, 2)).toEqual([550, 650]);
    expect(I.ladder(DEFAULT, 900, 3)).toEqual([900, 1000, 1250]);
    expect(I.ladder(DEFAULT, 55, 4)).toEqual([55, 80, 105, 155]);
    expect(I.ladder([[0, 99, 25]], 90, 3)).toEqual([90, 115, 140]);
  });

  test('#22 with no bids, the button shows the starting bid, $25 @happy', async ({ page }) => {
    const a = await auction(page, 'Start-25');
    keep({ start25: a });
    await sees(page, a, { next: 25, count: 0 }, 'the first bid');
  });

  test('#31 logged out, the button says "Log in to bid" @edge', async ({ page, guestPage }) => {
    const a = inc().start25 || await auction(page, 'Start-25');
    ev.note({ auction: a, bidder: 'logged out', pageB: guestPage });
    await I.openAuction(guestPage, a, { guest: true });
    await expect(I.loginToBid(guestPage)).toBeVisible();
    await expect(I.bidButton(guestPage)).toHaveCount(0);
  });

  test('#29 the highest bidder cannot place another normal bid @edge', async ({ page }) => {
    const a = inc().start25 || await auction(page, 'Start-25');
    ev.note({ auction: a, bidder: A });
    await bid(page, a, 25);
    await sees(page, a, { current: 25, leading: true, next: null }, 'A leads and has no bid button');
    if (await I.leadingButton(page).isEnabled()) {
      await I.leadingButton(page).click();
      await page.waitForTimeout(3000);
      await sees(page, a, { current: 25, count: 1 }, 'pressing it places no bid');
    }
  });

  const LADDERS = [
    [23, 'A and B in turn: $25, $50, $75, $100, $150, $200', 25, 6],
    [24, 'starting bid $450: then $500, $600', 450, 3],
    [25, 'starting bid $550: then $650', 550, 2],
    [26, 'starting bid $900: then $1,000, $1,250', 900, 3],
    [27, 'starting bid $55: then $80, $105, $155', 55, 4],
    [28, 'only 0-99: $25 and starting bid $90: then $115, $140', 90, 3, [[0, 99, 25]]]
  ];
  for (const [n, name, start, steps, table] of LADDERS) {
    test(`#${n} ${name} @edge`, async ({ page, bidderB }) => {
      const a = await auction(page, `Ladder-${n}`, start, table);
      ev.note({ pageB: bidderB });
      for (const [i, amount] of I.ladder(table || DEFAULT, start, steps).entries()) {
        const p = i % 2 ? bidderB : page;
        await sees(p, a, { next: amount }, `${i % 2 ? 'B' : 'A'} is offered $${amount}`);
        await I.placeNormal(p, amount);
      }
    });
  }

  // With one bidder: the max bid list starts at the starting bid and steps by the same table.
  test('the amounts offered from $450, $550, $900 and $55 follow the table (part of #24, 25, 26, 27) @edge', async ({ page }) => {
    const seen = {};
    for (const start of [450, 550, 900, 55]) {
      const a = await auction(page, `Offer-${start}`, start);
      await I.openAuction(page, a);
      expect((await I.readBids(page)).next, `first bid from $${start}`).toBe(start);
      seen[start] = (await I.maxOptions(page)).slice(0, 5);
      ev.note({ seen: JSON.stringify(seen) });
      expect(seen[start], `amounts offered from $${start}`).toEqual(I.ladder(DEFAULT, start, 5));
    }
  });
  test('above the last range its step keeps applying: $90, $115, $140 (part of #28) @edge', async ({ page }) => {
    const table = [[0, 99, 25]];
    const a = await auction(page, 'Offer-90', 90, table);
    await I.openAuction(page, a);
    const seen = (await I.maxOptions(page)).slice(0, 5);
    ev.note({ seen: String(seen) });
    expect(seen).toEqual(I.ladder(table, 90, 5));
  });

  test('#30 A and B click the same amount together: only one gets it @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Same-Time');
    ev.note({ pageB: bidderB });
    await Promise.all([I.openAuction(page, a), I.openAuction(bidderB, a)]);
    await Promise.all([I.bidButton(page).click(), I.bidButton(bidderB).click()]);
    await page.waitForTimeout(8000);
    await I.openAuction(page, a);
    const now = await I.readBids(page);
    ev.note({ seen: JSON.stringify(now) });
    expect(now.history.filter(x => x === 25), 'bids of $25 in the history').toHaveLength(1);
    await I.openAuction(bidderB, a);
    expect([now.leading, (await I.readBids(bidderB)).leading].filter(Boolean), 'one leader').toHaveLength(1);
  });
});

test.describe('Max bids @increments @bidding', () => {
  test('#32 A sets max $300 with no bids: A leads at $25 @happy', async ({ page }) => {
    const a = await auction(page, 'Max-Alone');
    await max(page, a, 300);
    keep({ maxAlone: a });
    await sees(page, a, { current: 25, leading: true }, 'A leads at the starting bid');
  });

  test('#40 the max bid list follows the table and only shows amounts above the current max @edge', async ({ page }) => {
    const a = await auction(page, 'Max-List');
    await I.openAuction(page, a);
    const before = await I.maxOptions(page);
    ev.note({ seen: `no bids: ${before.slice(0, 12)}` });
    expect(before.slice(0, 12), 'with no bids').toEqual(I.ladder(DEFAULT, 25, 12));
    await I.placeMax(page, 300);
    await I.openAuction(page, a);
    const after = await I.maxOptions(page);
    ev.note({ seen: `with max $300: ${after.slice(0, 12)}` });
    expect(Math.min(...after), 'lowest amount offered is above the current max').toBeGreaterThan(300);
    expect(after.slice(0, 6), 'amounts after a $300 max').toEqual(I.ladder(DEFAULT, 350, 6));
  });

  test('#39 A raises their own max while leading: the current bid does not change @edge', async ({ page }) => {
    const a = await auction(page, 'Max-Raise');
    await max(page, a, 200);
    await sees(page, a, { current: 25, leading: true }, 'before raising');
    await max(page, a, 500);
    await page.waitForTimeout(5000);
    await sees(page, a, { current: 25, leading: true, count: 1 }, 'after raising');
  });

  test('#33 then B bids $50: A automatically goes to $75 @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Max-33');
    ev.note({ pageB: bidderB });
    await max(page, a, 300);
    await bid(bidderB, a, 50);
    await sees(page, a, { current: 75, leading: true }, 'A leads at $75');
  });
  test('#34 A max $300, B max $200: A leads at $250 @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Max-34');
    ev.note({ pageB: bidderB });
    await max(page, a, 300); await max(bidderB, a, 200);
    await sees(page, a, { current: 250, leading: true }, 'A leads at $250');
  });
  test('#35 A max $300, B max $500: B leads at $350 @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Max-35');
    ev.note({ pageB: bidderB });
    await max(page, a, 300); await max(bidderB, a, 500);
    await sees(bidderB, a, { current: 350, leading: true }, 'B leads at $350');
  });
  test('#36 A max $300, B max $300: A leads at $300 @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Max-36');
    ev.note({ pageB: bidderB });
    await max(page, a, 300); await max(bidderB, a, 300);
    await sees(page, a, { current: 300, leading: true }, 'A leads at $300');
  });
  // $120 is not an amount the default table offers, so A picks it from a $5 table and the default table
  // is put in place before B starts.
  test('#37, 38 A max $120: B $100 is refused and told $150, then B $150 leads @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Max-37', 25, [[0, 199, 5]]);
    ev.note({ pageB: bidderB });
    await max(page, a, 120);
    await changeTable(page, a, DEFAULT);
    await bid(bidderB, a, 50);
    await sees(page, a, { current: 75, leading: true }, 'A leads at $75');
    await I.openAuction(bidderB, a);
    await I.bidButton(bidderB).click();
    const told = await I.errorText(bidderB, /(at least|minimum|must be|higher|next|outbid).*\$150|\$150.*(or more|or higher|minimum)/i, 30000);
    console.log('B is told:', told);
    await ev.shoot(bidderB, 'fail-37-message');
    await sees(page, a, { current: 100, leading: true }, 'A goes to $100');
    await bid(bidderB, a, 150);
    await page.waitForTimeout(5000);
    await sees(bidderB, a, { current: 150, leading: true }, 'B leads at $150, no auto-bid from A');
    ev.note({ seen: `B was told: ${told}` });
  });
});

test.describe('Change the table while the auction is live @increments @bidding', () => {
  test('#42 old bids stay the same in the history after a table change @edge', async ({ page }) => {
    const a = await auction(page, 'Live-History');
    await bid(page, a, 25);
    await sees(page, a, { current: 25, history: [25] }, 'before the change');
    await changeTable(page, a, firstStep(10));
    await sees(page, a, { current: 25, history: [25] }, 'after the change');
  });

  test('#43 A has max $500: the change places no bid and A keeps the max @edge', async ({ page }) => {
    const a = await auction(page, 'Live-Max');
    await max(page, a, 500);
    await sees(page, a, { current: 25, count: 1 }, 'before the change');
    await changeTable(page, a, firstStep(10));
    await page.waitForTimeout(10000);
    await sees(page, a, { current: 25, count: 1, leading: true }, 'after the change');
    expect(Math.min(...await I.maxOptions(page)), 'the list still starts above A\'s $500 max').toBeGreaterThan(500);
  });

  test('#41 B has the page open and sees $35 without a reload @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Live-41');
    ev.note({ pageB: bidderB });
    await bid(page, a, 25);
    await sees(bidderB, a, { next: 50 }, 'B is offered $50');
    await changeTable(page, a, firstStep(10));
    await expect.poll(async () => (await I.readBids(bidderB)).next, { message: 'B without a reload', timeout: 60000 }).toBe(35);
  });
  test('#44 after the change B bids $35 and A automatically goes to $45 @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Live-44');
    ev.note({ pageB: bidderB });
    await max(page, a, 500);
    await changeTable(page, a, firstStep(10));
    await bid(bidderB, a, 35);
    await sees(page, a, { current: 45, leading: true }, 'A goes to $45');
  });
  test('#45 A max $200, step becomes $300: B bids $325, no auto-bid @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Live-45');
    ev.note({ pageB: bidderB });
    await max(page, a, 200);
    await changeTable(page, a, firstStep(300));
    await bid(bidderB, a, 325);
    await page.waitForTimeout(5000);
    await sees(bidderB, a, { current: 325, leading: true }, 'B leads at $325');
  });
});

// Auctions made on 17 Dec 2026, before the release.
const OLD = {
  view: { id: 'af231dbd-81db-4132-b76a-499bf93210d5', slug: 'qa-auction-1217-1953', title: 'QA-Auction-1217-1953 Updated' },
  bids: { id: '734095fb-50a7-4524-ac1c-3189eaecaa39', slug: 'qa-auction-1217-1915', title: 'QA-Auction-1217-1915 Updated' }
};
test.describe('Old auction @increments @bidding', () => {
  test('#46 the edit page shows no increment table @happy', async ({ page }) => {
    ev.note({ auction: OLD.view });
    await I.openTable(page, OLD.view.id);
    await page.waitForTimeout(2000);
    await expect(page.locator('input[aria-label^="Row "]')).toHaveCount(0);
    await expect(page.locator('main').getByText(/^bid increments$/i)).toHaveCount(0);
  });

  test('#47, 48 bid options go up by $1 as before, and normal and max bids work @edge', async ({ page }) => {
    const a = OLD.bids;
    ev.note({ auction: a, bidder: A });
    await I.openAuction(page, a);
    const now = await I.readBids(page);
    ev.note({ seen: JSON.stringify(now) });
    if (!now.leading) {
      expect(now.next, 'next bid').toBe(now.count ? now.current + 1 : 10);
      await I.placeNormal(page, now.next);
      await sees(page, a, { current: now.next, leading: true }, 'the normal bid is placed');
    }
    const opts = await I.maxOptions(page);
    ev.note({ seen: `max list: ${opts.slice(0, 10)}` });
    expect(opts.slice(0, 10), 'the max list goes up by $1').toEqual(Array.from({ length: 10 }, (_, i) => opts[0] + i));
    await I.placeMax(page, opts[4]);
  });
});

test.describe('Card hold @increments @bidding', () => {
  test('a $100 bid shows a $115 hold in admin (part of #50) @edge', async ({ page }) => {
    const a = await auction(page, 'Hold-100', 100);
    await bid(page, a, 100);
    await h.open(page, `${h.ADMIN}/auctions/${a.id}`);
    const row = page.locator('main tr', { hasText: A }).first();
    await expect(row).toContainText('$100.00', { timeout: 30000 });
    ev.note({ seen: (await row.innerText()).replace(/\s+/g, ' ') });
    await expect(row).toContainText(/Held\s*\$115\.00/);
  });
});

test.describe('Outbid @increments @bidding', () => {
  test('the outbid fan\'s hold is released and only the leader is held (part of #51) @edge', async ({ page }) => {
    const rec = (readState().records || []).find(r => /Inc-Ladder-28/.test(r.title));
    test.skip(!rec, 'needs the auction from #28');
    ev.note({ auction: rec });
    await h.open(page, `${h.ADMIN}/auctions/${rec.id}`);
    const row = amount => page.locator('main tr', { hasText: amount }).first();
    await expect(row('$140.00')).toContainText(/Held\s*\$161\.00/, { timeout: 30000 });
    await expect(row('$115.00')).toContainText('Released');
    ev.note({ seen: (await page.locator('main tr').allInnerTexts()).slice(1).map(t => t.replace(/\s+/g, ' ')).join(' / ') });
  });
});

test.describe('Cards @increments @bidding', () => {
  test('#49 with no saved card, the card form opens before the bid @edge', async ({ page, noCardFan }) => {
    const a = await auction(page, 'No-Card');
    ev.note({ bidder: 'Fan with no card', pageB: noCardFan });
    await I.openAuction(noCardFan, a);
    await I.bidButton(noCardFan).click();
    await expect(I.cardForm(noCardFan), 'the card form').toBeVisible({ timeout: 30000 });
    // Left without submitting, so this fan never gets a saved card.
    await sees(noCardFan, a, { count: 0 }, 'no bid is placed');
  });

  test('#52 a declined card: the bid is not placed and an error shows @edge', async ({ page, declinedFan }) => {
    const a = await auction(page, 'Bad-Card');
    ev.note({ bidder: 'Fan with the declined card', pageB: declinedFan });
    await I.openAuction(declinedFan, a);
    await I.bidButton(declinedFan).click();
    if (await I.cardForm(declinedFan).waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false)) {
      await I.fillCardForm(declinedFan, I.CARDS.declined);
      await I.submitCardForm(declinedFan);
    }
    const error = await I.errorText(declinedFan, /declin|failed|could not|couldn.t|unable|try (again|another)|insufficient/i);
    console.log('The declined fan is told:', error);
    await ev.shoot(declinedFan, 'fail-52-error');
    await declinedFan.waitForTimeout(8000);   // a late bid would show by now
    await sees(declinedFan, a, { count: 0 }, 'no bid is placed');
    ev.note({ seen: `Error shown: ${error}` });
  });
});

test.describe('Late bids and auction end @increments @bidding', () => {
  test('#54 a bid in the last 10 minutes moves the end to 10 minutes after the bid @edge', async ({ page }) => {
    // Two ways to get a near end: made with it, or moved there by editing. Both should extend.
    const seen = [];
    const endBox = page.locator('input[name="rulesDates.endDate"]');
    for (const how of ['created', 'edited']) {
      const title = qaName(`Inc-Late-${how}`);
      const a = await createAuction(page, { title, isPublic: false, startingBid: 25, end: how === 'created' ? minutesFromNow(8) : daysFromNow(1) });
      ev.note({ auction: a, bidder: A });
      if (how === 'edited') await setAuctionEnd(page, a, minutesFromNow(5));
      await I.openTable(page, a.id);
      const before = await endBox.inputValue();
      const window = await page.locator('input[name="biddingSettings.antiSnipeMinutes"]').inputValue();
      await bid(page, a, 25);
      const placed = Date.now();
      keep({ late: a });
      // Give the site up to a minute to move the end.
      let end = before;
      while (end === before && Date.now() < placed + 60000) {
        await page.waitForTimeout(8000);
        await I.openTable(page, a.id);
        end = await endBox.inputValue();
      }
      seen.push(`${how} (${a.slug}): window ${window} min, bid at ${h.pacific(new Date(placed))} PT, end was ${before}, now ${end}`);
      ev.note({ seen: seen.join('; ') });
      const want = [9, 10, 11].map(m => h.pacific(new Date(placed + m * 60000)));
      if (!want.includes(end.slice(0, 16))) { await I.openAuction(page, a); await ev.shoot(page, `fail-54-${how}`); }
      expect.soft(want, `${how}: end time after a late bid`).toContain(end.slice(0, 16));
    }
  });

  // The Stripe amounts and the emails are not visible to the suite: see the report's "check by hand" list.
  test('an auction that ended with no bids has no winner and no charge in admin (part of #56) @edge', async ({ page }) => {
    const rec = (readState().records || []).find(r => /Inc-Ended/.test(r.title));
    test.skip(!rec, 'needs the ended auction from #14');
    ev.note({ auction: rec });
    await h.open(page, `${h.ADMIN}/auctions/${rec.id}`);
    const main = page.locator('main').last();
    await expect(main.getByText(/no bids were placed/i)).toBeVisible();
    ev.note({ seen: (await main.innerText()).replace(/\s+/g, ' ').slice(-160) });
    await expect(main.locator('tr', { hasText: '$' })).toHaveCount(0);
  });

  test('the auction ends and A is shown as the winner (part of #55) @edge', async ({ page }) => {
    test.setTimeout(30 * 60000);
    const a = inc().late;
    test.skip(!a, 'needs the auction from #54');
    ev.note({ auction: a, bidder: A });
    await expect.poll(async () => (await adminRow(page, 'auctions', a.title)).text, { timeout: 20 * 60000, intervals: [30000] }).toMatch(/Ended/);
    await h.adminIdByTitle(page, 'auctions', a.title);
    await expect(page.locator('main').last().getByText(A).first()).toBeVisible({ timeout: 60000 });
    await page.waitForTimeout(3000);
    ev.note({ seen: (await page.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(0, 700) });
    // "Declare winners" is part of the page's own subtitle, so it does not count.
    await expect(page.locator('main tr', { hasText: A }).filter({ hasText: 'Hold' }).or(page.locator('main tr', { hasText: 'Captured' })).first(), 'the payment').toContainText(/Captured\s*Paid/, { timeout: 120000 });
    await expect(page.locator('main').last().getByText(/winner/i).filter({ hasNotText: /declare winners/i }).first()).toBeVisible({ timeout: 60000 });
  });

  test('#53 admin removes the top bidder: the next bid is recalculated from the table @edge', async ({ page, bidderB }) => {
    const a = await auction(page, 'Remove-Top');
    ev.note({ pageB: bidderB });
    await bid(page, a, 25); await bid(bidderB, a, 50); await bid(page, a, 75);
    const admin = await page.context().newPage();
    await h.open(admin, `${h.ADMIN}/auctions/${a.id}`);
    // Admin removes a bid from the row's three-dot menu: Cancel Bid.
    await admin.locator('main tr', { hasText: A }).filter({ hasText: '$75.00' }).getByRole('button').last().click();
    await admin.getByRole('menuitem', { name: /^cancel bid$/i }).click();
    // It asks "Removes this bidder's bids on top and turns off their max bid ..." with No / Yes.
    await admin.getByRole('button', { name: /^yes$/i }).click();
    await admin.waitForTimeout(5000);
    console.log('Bids after:', (await admin.locator('main tr').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')).join(' / '));
    await ev.shoot(admin, 'fail-53-admin');
    await admin.close();
    // B's $50 leads again, so A is offered $75.
    await sees(page, a, { current: 50, next: 75 }, 'recalculated from $50');
  });
});
