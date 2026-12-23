// Bid increments in admin: the default table, the table on create and edit, and wrong values.
// The numbers in the titles are the numbers of the QA checklist.
const h = require('./helpers');
const { test, expect, ADMIN, qaName, slugify, saveState, readState, open, settle, gotoStep, fixWizard, fillDate, setSwitch, toast, waitForValue, minutesFromNow, daysFromNow } = h;
const { createAuction, openAuctionEdit, saveAuction, setAuctionEnd } = require('./flows');
const I = require('./increments');
const { DEFAULT } = I;
const ev = require('./evidence');

// A table that differs from the default in every way: other steps, other ranges, fewer rows.
const CUSTOM = [[0, 199, 10], [200, 999, 40], [1000, 4999, 300]];
const OLD_AUCTION = { id: 'af231dbd-81db-4132-b76a-499bf93210d5', slug: 'qa-auction-1217-1953', title: 'QA-Auction-1217-1953 Updated' };   // made before the release
const PARTNER = new URL(ADMIN).origin;   // partners work at /auctions, admins at /admin/auctions
const inc = () => readState().inc || {};
const keep = patch => saveState({ inc: { ...inc(), ...patch } });

test.beforeEach(() => ev.reset());
test.afterEach(async ({ page }, info) => { await ev.record(info, page); });

// An auction with the custom table, shared by the tests below. Made once per run.
async function customAuction(page) {
  if (inc().custom?.id) return inc().custom;
  const a = await createAuction(page, { title: qaName('Inc-Custom'), isPublic: false, startingBid: 25, onBidding: p => I.setRows(p, CUSTOM) });
  keep({ custom: a });
  return a;
}

// Presses Duplicate on an auction in the list and waits for the copied form.
async function duplicate(page, src) {
  await open(page, `${ADMIN}/auctions`);
  await page.getByPlaceholder(/search/i).first().fill(src.title);
  await settle(page, 1500);
  const row = page.locator('main tr', { hasText: src.title }).first();
  await row.locator('button[aria-label^="Duplicate"]').first().click();
  await page.locator('button').filter({ hasText: /^\s*yes\s*$/i }).first().click();
  await page.waitForURL(u => /\/(create|edit)/.test(String(u)), { timeout: 30000 });
  await waitForValue(page.locator('input[name="auctionInfo.title"]'));
}
// Names, dates and saves the duplicated form, then returns the new auction.
async function finishDuplicate(page, title) {
  const slug = slugify(title);
  await gotoStep(page, 1, 'input[name="auctionInfo.title"]');
  await page.locator('input[name="auctionInfo.title"]').fill(title);
  await gotoStep(page, 4, 'input[name="rulesDates.startDate"]');
  await fillDate(page.locator('input[name="rulesDates.startDate"]'), minutesFromNow(0));
  await fillDate(page.locator('input[name="rulesDates.endDate"]'), daysFromNow(30));
  await gotoStep(page, 5, 'input[name="tracking.urlPath"]');
  await page.locator('input[name="tracking.urlPath"]').fill(slug);
  await setSwitch(page, 'Show in Public Collection', false);
  await gotoStep(page, 6);
  await fixWizard(page);
  await gotoStep(page, 6);
  await page.getByRole('button', { name: /^(create auction|save auction|save changes)$/i }).last().click();
  await expect(page).not.toHaveURL(/\/create/, { timeout: 90000 });
  await settle(page);
  const id = h.uuidIn(page.url()) || await h.adminIdByTitle(page, 'auctions', title);
  h.trackRecord({ kind: 'auction', title, id, slug });
  return { id, slug, title };
}

test.describe('Default increments table @increments', () => {
  test('#1 shows 10 ranges, $0-99: $25 up to $100,000-199,999: $25,000 @happy', async ({ page }) => {
    const rows = await I.openDefaults(page);
    ev.note({ seen: JSON.stringify(rows) });
    expect(rows).toEqual(DEFAULT);
  });

  test('#2 change a value and Cancel: nothing is saved @edge', async ({ page }) => {
    const before = await I.openDefaults(page);
    await I.setCell(page, 1, 'increment', 35);
    await page.getByRole('button', { name: /^cancel$/i }).last().click();
    await expect(I.cell(page, 1, 'from')).toBeHidden();
    expect(await I.openDefaults(page)).toEqual(before);
  });

  test('#3, 4 saved change reaches new auctions only, then the original values go back @edge', async ({ page }) => {
    const old = await customAuction(page);
    const plain = inc().plain || await createAuction(page, { title: qaName('Inc-Default'), isPublic: false, startingBid: 25 });
    keep({ plain });
    ev.note({ auction: plain });
    const plainBefore = await I.savedRows(page, plain.id);
    const changed = DEFAULT.map((r, i) => (i ? r : [0, 99, 30]));
    try {
      await I.openDefaults(page);
      await I.setCell(page, 1, 'increment', 30);
      const saved = await I.saveDefaults(page);
      // Soft: a wrong answer from the server fails the test, but the checks below still run.
      expect.soft(saved, 'Save Default answers OK and closes the dialog').toEqual({ status: 200, message: '', closed: true });
      await ev.shoot(page, 'fail-3-4-save-default');
      expect(await I.openDefaults(page), 'the change is saved').toEqual(changed);
      const fresh = await createAuction(page, { title: qaName('Inc-After-Default'), isPublic: false, startingBid: 25 });
      ev.note({ auction: fresh });
      expect(await I.savedRows(page, fresh.id), 'a new auction starts with the new default').toEqual(changed);
      expect(await I.savedRows(page, plain.id), 'an existing auction keeps its table').toEqual(plainBefore);
      expect(await I.savedRows(page, old.id), 'an existing custom auction keeps its table').toEqual(CUSTOM);
    } finally {
      await I.restoreDefaults(page);
    }
    expect(await I.openDefaults(page), 'the original values are back').toEqual(DEFAULT);
  });
});

test.describe('Increments table on create and edit @increments', () => {
  test('#6 the create form is already filled in with the default @happy', async ({ page }) => {
    const def = await I.openDefaults(page);
    await open(page, `${ADMIN}/auctions/create`);
    await gotoStep(page, 4, 'input[name="biddingSettings.startingBid"]');
    expect(await I.readRows(page)).toEqual(def);
  });

  test('#7 edit the table, publish, reopen: the values are saved @happy', async ({ page }) => {
    const a = await customAuction(page);
    ev.note({ auction: a });
    expect(await I.savedRows(page, a.id)).toEqual(CUSTOM);
  });

  test('#8 save as draft, reopen, publish: the table stays the same @edge', async ({ page }) => {
    const a = await createAuction(page, { title: qaName('Inc-Draft'), isPublic: false, startingBid: 25, draft: true, onBidding: p => I.setRows(p, CUSTOM) });
    ev.note({ auction: a });
    expect((await h.adminRow(page, 'auctions', a.title)).cells[3], 'status before publishing').toBe('Draft');
    expect(await I.savedRows(page, a.id), 'draft reopened').toEqual(CUSTOM);
    await gotoStep(page, 6);
    await fixWizard(page);
    await gotoStep(page, 6);
    const names = await page.locator('main button:visible').allInnerTexts();
    console.log('Buttons on a reopened draft:', names.map(s => s.trim()).filter(Boolean).slice(-6).join(' | '));
    await page.getByRole('button', { name: /^(create auction|publish( auction)?|submit.*|save auction|save changes)$/i }).last().click();
    await settle(page, 3000);
    const row = await h.adminRow(page, 'auctions', a.title);
    ev.note({ seen: row.text });
    expect(await I.savedRows(page, a.id), 'published and reopened').toEqual(CUSTOM);
    expect(row.cells[3], 'the auction is published').toBe('Active');
  });

  test('#10 edit only the title, image or end date: the table does not change @edge', async ({ page }) => {
    const a = await customAuction(page);
    ev.note({ auction: a });
    await openAuctionEdit(page, a.id);
    await page.locator('input[name="auctionInfo.title"]').fill(`${a.title} Renamed`);
    await saveAuction(page);
    keep({ custom: { ...a, title: `${a.title} Renamed` } });
    expect(await I.savedRows(page, a.id), 'after a title change').toEqual(CUSTOM);
    await openAuctionEdit(page, a.id);
    const files = page.locator('main input[type=file]');
    await files.first().waitFor({ state: 'attached' });
    await h.uploadFiles(page, files.last(), h.asset('qa-media-2.png'));
    await saveAuction(page);
    expect(await I.savedRows(page, a.id), 'after an image change').toEqual(CUSTOM);
    await setAuctionEnd(page, inc().custom, daysFromNow(20));
    expect(await I.savedRows(page, a.id), 'after an end date change').toEqual(CUSTOM);
  });

  test('#11 duplicate a new auction: the copy has the same table @edge', async ({ page }) => {
    const src = await customAuction(page);
    ev.note({ auction: src });
    await duplicate(page, src);
    await gotoStep(page, 4, 'input[name="biddingSettings.startingBid"]');
    expect(await I.readRows(page), 'the copied form').toEqual(CUSTOM);
    const copy = await finishDuplicate(page, qaName('Inc-Copy-New'));
    ev.note({ auction: copy });
    expect(await I.savedRows(page, copy.id), 'the saved copy').toEqual(CUSTOM);
  });

  test('#12 duplicate an old auction: the copy has the default table @edge', async ({ page }) => {
    ev.note({ auction: OLD_AUCTION });
    await duplicate(page, OLD_AUCTION);
    await gotoStep(page, 4, 'input[name="biddingSettings.startingBid"]');
    expect(await I.readRows(page), 'the copied form').toEqual(DEFAULT);
    const copy = await finishDuplicate(page, qaName('Inc-Copy-Old'));
    ev.note({ auction: copy });
    expect(await I.savedRows(page, copy.id), 'the saved copy').toEqual(DEFAULT);
  });

  test('#13 Add range, delete a row and Reset to default all work @edge', async ({ page }) => {
    await open(page, `${ADMIN}/auctions/create`);
    await gotoStep(page, 4, 'input[name="biddingSettings.startingBid"]');
    await I.readRows(page);
    await page.getByRole('button', { name: /^add range$/i }).click();
    const added = await I.readRows(page);
    ev.note({ seen: `after Add range: ${JSON.stringify(added.at(-1))}` });
    expect(added.length, 'Add range adds a row').toBe(11);
    expect(added.slice(0, 10), 'the other rows stay').toEqual(DEFAULT);
    await page.getByRole('button', { name: 'Remove row 11', exact: true }).click();
    expect(await I.readRows(page), 'deleting the added row').toEqual(DEFAULT);
    await page.getByRole('button', { name: 'Remove row 10', exact: true }).click();
    expect(await I.readRows(page), 'deleting the last range').toEqual(DEFAULT.slice(0, 9));
    await I.setCell(page, 1, 'increment', 77);
    await page.getByRole('button', { name: /^reset to default$/i }).click();
    await page.getByRole('button', { name: /^(yes|confirm|reset)$/i }).last().click({ timeout: 2000 }).catch(() => {});
    expect(await I.readRows(page), 'after Reset to default').toEqual(DEFAULT);
  });

  test('#14 the table is locked on an ended auction @edge', async ({ page }) => {
    const a = await createAuction(page, { title: qaName('Inc-Ended'), isPublic: false, startingBid: 25, start: minutesFromNow(0), end: daysFromNow(1), onBidding: p => I.setRows(p, CUSTOM) });
    ev.note({ auction: a });
    const end = minutesFromNow(2);
    await setAuctionEnd(page, a, end);
    await page.waitForTimeout(Math.max(0, end.getTime() - Date.now()) + 60000);
    await expect.poll(async () => (await h.adminRow(page, 'auctions', a.title)).text, { timeout: 300000, intervals: [20000] }).toMatch(/Ended/);
    await I.openTable(page, a.id);
    expect(await I.readRows(page), 'the table still shows its values').toEqual(CUSTOM);
    const open_ = await page.locator('input[aria-label^="Row "]').evaluateAll(els => els.filter(e => !e.disabled && !e.readOnly).map(e => e.getAttribute('aria-label')));
    expect(open_, 'boxes that can still be edited').toEqual([]);
    for (const name of [/^add range$/i, /^reset to default$/i, /^remove row/i]) {
      const b = page.getByRole('button', { name });
      for (let i = 0; i < await b.count(); i++) await expect(b.nth(i)).toBeDisabled();
    }
  });
});

// Each wrong table, with the words the error must contain.
const WRONG = [
  [15, 'row 1 starts at $10', [[1, 'from', 10]], /first range must start at \$0/i],
  [16, 'gap: row 1 ends at 99, row 2 starts at 150', [[2, 'from', 150]], /gap between row 1 and row 2/i],
  [17, 'overlap: row 1 ends at 99, row 2 starts at 90', [[2, 'from', 90]], /row 2 overlaps row 1/i],
  [18, 'increment is 0 or negative', [[1, 'increment', 0]], /increment must be more than \$0/i, [[1, 'increment', -5]]],
  [19, 'a box is empty', [[1, 'increment', '']], /must be whole dollar/i, [[2, 'from', '']], [[2, 'to', '']]],
  [20, 'decimal value 25.5', [[1, 'increment', 25.5]], /must be whole dollar/i],
  [21, 'To is lower than From', [[2, 'to', 50]], /to must be the same as or higher than from/i]
];
test.describe('Wrong increment values show an error and are not saved @increments', () => {
  for (const [n, name, first, message, ...more] of WRONG) {
    test(`#${n} ${name} @edge`, async ({ page }) => {
      const a = await customAuction(page);
      ev.note({ auction: a });
      // Any save request is stopped here, so a wrong table can never reach the shared default. The test
      // fails if the form tries to send one.
      const sent = [];
      await page.route(/\/api\/trpc\//, route => {
        const r = route.request();
        if (r.method() === 'POST' && /auction\.\w*(set|update|save|create|publish|edit|upsert)/i.test(r.url())) { sent.push(r.url()); return route.abort(); }
        return route.continue();
      });
      for (const change of [first, ...more]) {
        const what = change.map(([r, c, v]) => `row ${r} ${c} = "${v}"`).join(', ');
        await I.openDefaults(page);
        for (const [r, c, v] of change) await I.setCell(page, r, c, v);
        await page.getByRole('button', { name: /^save default$/i }).click();
        await expect(page.getByText(message).first(), `default table, ${what}: error shown`).toBeVisible();

        await I.openTable(page, a.id);
        await I.readRows(page);
        await I.setRows(page, DEFAULT);
        for (const [r, c, v] of change) await I.setCell(page, r, c, v);
        await gotoStep(page, 6);
        const save = page.getByRole('button', { name: /save auction|save changes/i }).first();
        if (await save.isEnabled()) await save.click();
        await page.waitForTimeout(1500);
        if (!(await page.getByText(message).first().isVisible().catch(() => false))) await gotoStep(page, 4);
        await expect(page.getByText(message).first(), `auction form, ${what}: error shown`).toBeVisible();
      }
      expect(sent, 'save requests sent with a wrong table').toEqual([]);
      await page.unroute(/\/api\/trpc\//);
      expect(await I.savedRows(page, a.id), 'the auction kept its table').toEqual(CUSTOM);
      expect(await I.openDefaults(page), 'the default table is unchanged').toEqual(DEFAULT);
    });
  }
});

// Partner checks need a partner sign-in: node scripts/login.js --as partner
test.describe('Increments as a partner @increments', () => {
  test('#5 a partner has no Default Increments button @edge', async ({ page, partnerPage }) => {
    ev.note({ pageB: partnerPage });
    // Partners have their own list at /auctions. The admin list must not open for them either.
    for (const url of [`${PARTNER}/auctions`, `${ADMIN}/auctions`]) {
      await open(partnerPage, url);
      await expect(partnerPage.getByText(/log ?out/i).first(), 'the partner is signed in').toBeVisible({ timeout: 30000 });
      if (url.startsWith(`${PARTNER}/auctions`)) await expect(partnerPage.getByText(/my auctions/i).first()).toBeVisible();
      ev.note({ seen: `${url} opens ${partnerPage.url()}` });
      await expect(I.defaultsButton(partnerPage)).toHaveCount(0);
    }
  });

  test('#9 a partner auction with a custom table keeps it after approval @edge', async ({ page, partnerPage }) => {
    const a = await createAuction(partnerPage, { title: qaName('Inc-Partner'), base: PARTNER, isPublic: false, startingBid: 25, onBidding: p => I.setRows(p, CUSTOM) });
    ev.note({ auction: a, pageB: partnerPage });
    a.id = await h.adminIdByTitle(page, 'auctions', a.title);
    ev.note({ auction: a });
    expect(await I.savedRows(page, a.id), 'before approval').toEqual(CUSTOM);
    console.log('Before approval:', (await h.adminRow(page, 'auctions', a.title)).text);
    // Partner auctions are approved under Requests > Auction, not in the auctions list.
    await open(page, `${ADMIN}/requests/auction`);
    const request = page.locator('main tr', { hasText: a.title }).first();
    await request.waitFor({ state: 'visible', timeout: 30000 });
    console.log('Request buttons:', await request.locator('button, a').evaluateAll(e => e.map(x => x.getAttribute('aria-label') || x.title || x.innerText.trim())));
    await request.getByRole('button', { name: /approve/i }).first().click();
    await page.getByRole('button', { name: /^(approve|yes|confirm)/i }).last().click({ timeout: 5000 }).catch(() => {});
    await expect.poll(async () => (await h.adminRow(page, 'auctions', a.title)).cells[3], { message: 'status after approval', timeout: 60000 }).toBe('Active');
    expect(await I.savedRows(page, a.id), 'after approval').toEqual(CUSTOM);
  });
});
