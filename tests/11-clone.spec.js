// Clone: press "Duplicate" on a QA sweep and a QA auction in admin, give the copy its own name, link
// and Pacific-time dates (start now, end in 30 days), save, and check the copy opens on the site.
// Works whether Duplicate opens a pre-filled form or adds a copy straight to the list.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, qaName, slugify, readState, trackRecord, open, settle, gotoStep, fillDate, setSwitch, fixWizard, toast, uuidIn, eventually, minutesFromNow, daysFromNow, waitForValue } = h;

const KINDS = {
  sweeps: { titleBox: 'input[name="campaignInfo.title"]', dateStep: 8, trackStep: 9, lastStep: 10, create: /create sweeps?/i, save: /save changes/i, source: () => readState().sweep || { title: 'QA-Sweep-Public-1216 Updated' } },
  auctions: { titleBox: 'input[name="auctionInfo.title"]', dateStep: 4, trackStep: 5, lastStep: 6, create: /^create auction$/i, save: /save auction|save changes/i, source: () => readState().auction || { title: 'QA-Auction-Hidden-1216 Updated' } }
};

async function cloneOne(page, kind) {
  const k = KINDS[kind];
  const src = k.source();
  const title = qaName(kind === 'sweeps' ? 'Sweep-Clone' : 'Auction-Clone');
  const slug = slugify(title);

  await open(page, `${ADMIN}/${kind}`);
  const search = page.getByPlaceholder(/search/i).first();
  if (await search.isVisible().catch(() => false)) { await search.fill(src.title); await settle(page, 1500); }
  const row = page.locator('main tr', { hasText: src.title }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  const before = page.url();
  await row.locator('button[aria-label^="Duplicate"], button[title^="Duplicate"]').first().click();
  // Duplicate asks in a small popover with No / Yes ("A copy will be created with all settings and dates
  // pre-filled"). The popover has no dialog role, so find its Yes button by text anywhere on the page.
  const confirm = page.getByRole('alertdialog').or(page.locator('[role=dialog]:not([id^="cc-modal"])')).getByRole('button', { name: /duplicate|confirm|yes|continue|create/i })
    .or(page.locator('button').filter({ hasText: /^\s*yes\s*$/i })).first();
  await confirm.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await page.waitForURL(u => /\/(create|edit)/.test(String(u)), { timeout: 20000 }).catch(() => {});
  await settle(page, 2500);

  let mode;
  if (/\/(create|edit)/.test(page.url()) && page.url() !== before) {
    mode = /\/create/.test(page.url()) ? 'create' : 'edit';
  } else {
    // A copy was added to the list: open the newest row that carries the source title and edit it.
    if (await search.isVisible().catch(() => false)) { await search.fill(src.title.replace(/ Updated$/, '')); await settle(page, 1500); }
    const copies = page.locator('main tr').filter({ hasText: new RegExp(h.esc(src.title.replace(/ Updated$/, '')), 'i') });
    expect(await copies.count(), 'Duplicate added a copy to the list').toBeGreaterThan(1);
    await copies.first().locator('a[aria-label^="Edit"], a[title^="Edit"]').first().click();
    await page.waitForURL(/\/edit/, { timeout: 30000 });
    mode = 'edit';
  }
  await waitForValue(page.locator(k.titleBox));     // the copied values have loaded
  const copiedTitle = await page.locator(k.titleBox).inputValue();
  console.log(`Duplicate opened a ${mode} form with title "${copiedTitle}"`);
  await page.locator(k.titleBox).fill(title);

  await gotoStep(page, k.dateStep, 'input[name="rulesDates.startDate"]');
  const start = minutesFromNow(0), end = daysFromNow(30);
  await fillDate(page.locator('input[name="rulesDates.startDate"]'), start);
  await fillDate(page.locator('input[name="rulesDates.endDate"]'), end);
  const draw = page.locator('input[name="rulesDates.drawDate"]');
  if (await draw.isVisible().catch(() => false) && await draw.isEnabled().catch(() => false)) await fillDate(draw, new Date(end.getTime() + 86400000)).catch(() => {});

  await gotoStep(page, k.trackStep, 'input[name="tracking.urlPath"]');
  await page.locator('input[name="tracking.urlPath"]').fill(slug);
  await setSwitch(page, 'Show in Public Collection', false);   // keep clones off the public lists

  await gotoStep(page, k.lastStep);
  await fixWizard(page);
  await gotoStep(page, k.lastStep);
  if (mode === 'create') {
    await page.getByRole('button', { name: k.create }).last().click();
    await expect(page).not.toHaveURL(/\/create/, { timeout: 90000 });
  } else {
    await page.getByRole('button', { name: k.save }).first().click();
    await toast(page, /saved|updated|success/i);
  }
  await settle(page);
  const id = uuidIn(page.url()) || await h.adminIdByTitle(page, kind, title);
  trackRecord({ kind: kind === 'sweeps' ? 'sweep' : 'auction', title, id, slug, clonedFrom: src.title, startsAt: start.toISOString(), endsAt: end.toISOString(), public: false, url: `${SITE}/${kind}/${slug}`, admin: `${ADMIN}/${kind}/${id}` });

  // The copy is in the admin list with the new name, and its page opens on the site.
  const listRow = await h.adminRow(page, kind, title);
  expect(listRow.text).toContain(title);
  await eventually(page, `${SITE}/${kind}/${slug}`, async () => page.getByText(title).first().isVisible(), 'Clone opens on the site');
  return { title, slug, id };
}

test.describe.serial('Clone sweeps and auctions @clone', () => {
  test('duplicate a sweep, give it new dates, it saves and opens @sweeps @happy', async ({ page }) => {
    await cloneOne(page, 'sweeps');
  });
  test('duplicate an auction, give it new dates, it saves and opens @auctions @happy', async ({ page }) => {
    await cloneOne(page, 'auctions');
  });
  test('a cloned auction keeps the source talent @auctions @edge', async ({ page }) => {
    const rec = (readState().records || []).find(r => r.kind === 'auction' && r.clonedFrom);
    test.skip(!rec?.id, 'needs the cloned auction');
    await open(page, `${ADMIN}/auctions/${rec.id}/edit`);
    await waitForValue(page.locator('input[name="auctionInfo.title"]'));
    await gotoStep(page, 2, 'main [role=combobox]');
    await expect(page.locator('main').getByText(h.talent().name).first()).toBeVisible();
  });
});
