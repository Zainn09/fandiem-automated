// Bid increments: read and edit the table in admin, and work out the expected next bid.
const h = require('./helpers');
const { expect, ADMIN, SITE, open, gotoStep } = h;
const { openAuctionEdit } = require('./flows');

// The default table: [from, to, increment].
const DEFAULT = [
  [0, 99, 25], [100, 499, 50], [500, 999, 100], [1000, 2999, 250], [3000, 4999, 500],
  [5000, 9999, 1000], [10000, 29999, 2500], [30000, 49999, 5000], [50000, 99999, 10000], [100000, 199999, 25000]
];

// The rule the site should follow: the range holding the current bid gives the step, and bids above
// the last range use its step. No bids yet: the starting bid.
function nextBid(table, current, startingBid) {
  if (current == null) return startingBid;
  const row = table.find(([from, to]) => current >= from && current <= to) || table[table.length - 1];
  return current + row[2];
}
function ladder(table, start, n) {
  const out = [start];
  while (out.length < n) out.push(nextBid(table, out[out.length - 1]));
  return out;
}

// ---------- the table in admin (same boxes in the default dialog and on step 4 of the wizard) ----------
const cell = (page, row, col) => page.getByLabel(`Row ${row} ${col}`, { exact: true });
async function readRows(page) {
  await cell(page, 1, 'from').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(800);   // saved values load a moment after the boxes
  const all = await page.locator('input[aria-label^="Row "]').evaluateAll(els => els.map(e => e.value));
  const rows = [];
  for (let i = 0; i < all.length; i += 3) rows.push(all.slice(i, i + 3).map(v => (v === '' ? null : Number(v))));
  return rows;
}
async function setCell(page, row, col, value) {
  await cell(page, row, col).fill(String(value));
  await expect(cell(page, row, col)).toHaveValue(String(value));
}
// Makes the table on screen match `rows`, adding or taking away rows as needed.
async function setRows(page, rows) {
  let n = (await readRows(page)).length;
  for (; n > rows.length; n--) await page.getByRole('button', { name: `Remove row ${n}`, exact: true }).click();
  for (; n < rows.length; n++) await page.getByRole('button', { name: /^add range$/i }).click();
  const now = await readRows(page);
  for (let i = 0; i < rows.length; i++) {
    for (const [j, col] of ['from', 'to', 'increment'].entries()) {
      if (now[i][j] !== rows[i][j]) await setCell(page, i + 1, col, rows[i][j]);
    }
  }
  expect(await readRows(page), 'the table on screen').toEqual(rows);
}

// ---------- the default table dialog ----------
const defaultsButton = page => page.getByRole('button', { name: /default increments/i }).first();
async function openDefaults(page) {
  await open(page, `${ADMIN}/auctions`);
  // A press before the page is ready is lost, so press again until the dialog shows.
  for (let i = 0; i < 4 && !(await cell(page, 1, 'from').isVisible()); i++) {
    await defaultsButton(page).click();
    await cell(page, 1, 'from').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  }
  return readRows(page);
}
async function saveDefaults(page) {
  const saved = page.waitForResponse(r => /setDefaultIncrements/.test(r.url()), { timeout: 30000 });
  await page.getByRole('button', { name: /^save default$/i }).click();
  const res = await saved;
  await page.waitForTimeout(1500);
  return { status: res.status(), message: (await res.text().catch(() => '')).match(/"message":"([^"]+)/)?.[1] || '', closed: !(await cell(page, 1, 'from').isVisible()) };
}
// Puts the default table back if it differs, and proves it by reopening the dialog. The save's own answer
// is not trusted: on 23 Dec 2026 it said "500" although the table was saved.
async function restoreDefaults(page) {
  const now = await openDefaults(page);
  if (JSON.stringify(now) === JSON.stringify(DEFAULT)) return false;
  await setRows(page, DEFAULT);
  await saveDefaults(page);
  expect(await openDefaults(page), 'the default table is back to its original values').toEqual(DEFAULT);
  return true;
}

// The table saved on one auction, read by reopening its edit page.
async function openTable(page, id) {
  await openAuctionEdit(page, id);
  await gotoStep(page, 4, 'input[name="biddingSettings.startingBid"]');
}
async function savedRows(page, id) {
  await openTable(page, id);
  return readRows(page);
}

// ---------- the bid box on fandiem.co ----------
const money = t => Number(String(t).replace(/[^\d.]/g, ''));
const box = page => page.locator('main').last();
const bidButton = page => box(page).getByRole('button', { name: /^place bid/i }).first();
const leadingButton = page => box(page).getByRole('button', { name: /you'?re the highest bidder/i }).first();
const loginToBid = page => box(page).getByText(/log ?in to bid/i).first();
// The page sometimes comes up signed out although the fan's session is fine: restore it once and reopen.
async function openAuction(page, a, { guest = false } = {}) {
  const go = async () => {
    await open(page, `${SITE}/auctions/${a.slug}`);
    await bidButton(page).or(leadingButton(page)).or(loginToBid(page)).first().waitFor({ state: 'visible', timeout: 60000 });
  };
  await go();
  if (guest || !(await loginToBid(page).isVisible().catch(() => false))) return;
  await page.goto(`${SITE}/profile`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  if (!(await h.restoreFan(page))) throw new Error('This fan is signed out of fandiem.co. Sign that account in again from the dashboard.');
  await go();
}
async function readBids(page) {
  const text = await box(page).innerText();
  const cur = text.match(/Current Bid\s*\$([\d,.]+)/i);
  const shown = await bidButton(page).isVisible().catch(() => false);
  const btn = shown ? (await bidButton(page).innerText()).match(/\$[\d,.]+/) : null;
  const history = (text.split(/Live bids \(\d+\)/i)[1] || '').split(/\n\s*Description\s*\n/)[0];
  return {
    current: cur ? money(cur[1]) : null,
    next: btn ? money(btn[0]) : null,
    leading: await leadingButton(page).isVisible().catch(() => false),
    count: Number((text.match(/Live bids \((\d+)\)/i) || [])[1] || 0),
    history: (history.match(/\$[\d,.]+/g) || []).map(money)
  };
}
// A fan with no saved card gets "Save Payment Method" when bidding: card, address and the terms box. Email
// and phone are already filled. These are Stripe's public test cards and a made-up address.
const CARDS = { good: '4242424242424242', declined: '4000000000000341' };
const cardForm = page => page.getByText(/^save payment method$/i).first();
// Country and state are the site's own dropdowns: the choices are plain text, hidden until it is opened.
async function pickFrom(page, label, value) {
  const choice = page.getByText(value, { exact: true }).locator('visible=true').first();
  for (let i = 0; i < 4 && !(await choice.isVisible().catch(() => false)); i++) {
    await page.getByText(label).locator('visible=true').first().click();
    await choice.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
  }
  await choice.click();
  await expect(page.getByText(label).locator('visible=true'), `${value} is picked`).toHaveCount(0);
}
async function fillCardForm(page, card = CARDS.good) {
  await cardForm(page).waitFor({ state: 'visible', timeout: 15000 });
  // The cookie notice covers the terms box and Place Bid.
  await page.getByRole('button', { name: /^reject$/i }).first().click({ timeout: 3000 }).catch(() => {});
  const stripeBox = async (names, v) => {
    await expect.poll(async () => {
      for (const f of page.frames()) {
        const el = f.locator(names).first();
        if (/stripe\.com/.test(f.url()) && await el.isVisible().catch(() => false)) { await el.click(); await el.pressSequentially(v, { delay: 40 }); return true; }
      }
      return false;
    }, { message: `Stripe box ${names}`, timeout: 20000 }).toBe(true);
  };
  await stripeBox('input[name="cardnumber"], input[name="number"]', card);
  await stripeBox('input[name="exp-date"], input[name="expiry"]', '1234');
  await stripeBox('input[name="cvc"]', '123');
  const fill = async (ph, v) => { const el = page.getByPlaceholder(ph).first(); if (!(await el.inputValue())) await el.fill(v); };
  await fill(/^name\*?$/i, 'QA');
  await fill(/^last name\*?$/i, 'Tester');
  const phone = page.locator('input[type=tel]:visible').first();
  if ((await phone.inputValue()).replace(/\D/g, '').length < 11) { await phone.click(); await phone.press('End'); await phone.pressSequentially('2232232323', { delay: 40 }); }
  await fill(/^address\*?$/i, '1 Mystic Falls Street');
  await pickFrom(page, /select country/i, 'United States');
  await pickFrom(page, /province\/state/i, 'Louisiana');
  await fill(/^city\*?$/i, 'New Orleans');
  await fill(/^postal\/zip code\*?$/i, '70112');
  await page.getByRole('checkbox', { name: /i agree/i }).or(page.locator('input[type=checkbox]:visible')).last().check();
}
const submitCardForm = page => page.getByRole('button', { name: /^place (max )?bid$/i }).last().click();
// After pressing a bid button: fills the card form if it opens, otherwise carries on.
async function cardIfAsked(page, success) {
  await cardForm(page).or(page.getByText(success).first()).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await cardForm(page).isVisible().catch(() => false)) { await fillCardForm(page); await submitCardForm(page); }
}

// The words a refused bid shows: a toast, an alert or red text. Buttons and the auction's own title do not count.
async function errorText(page, pattern, timeout = 45000) {
  let found = '';
  await expect.poll(async () => {
    const texts = await page.locator('[data-sonner-toast], [role=alert], [role=status], [class*="toast" i], [class*="error" i], [class*="red-"], [class*="destructive" i], p, span')
      .locator('visible=true').allInnerTexts().catch(() => []);
    found = texts.map(t => t.replace(/\s+/g, ' ').trim()).filter(t => t && t.length < 300 && !/^QA-|^place (max )?bid/i.test(t) && pattern.test(t)).sort((a, b) => a.length - b.length)[0] || '';
    return found !== '';
  }, { message: `a message matching ${pattern}`, timeout, intervals: [300] }).toBe(true);
  return found;
}

async function confirmIfAsked(page) {
  await page.getByRole('button', { name: /^confirm/i }).last().click({ timeout: 4000 }).catch(() => {});
}
async function placeNormal(page, amount) {
  await expect.poll(async () => (await readBids(page)).next, { message: 'amount on the bid button' }).toBe(amount);
  await bidButton(page).click();
  await confirmIfAsked(page);
  await cardIfAsked(page, /bid placed successfully/i);
  await h.toast(page, /bid placed successfully/i);
}
async function maxOptions(page) {
  await box(page).getByRole('button', { name: /^max bid$/i }).first().click();
  const sel = page.locator('select#maxBid');
  await sel.waitFor({ state: 'visible', timeout: 30000 });
  return (await sel.locator('option').allTextContents()).filter(t => /\$/.test(t)).map(money);
}
async function placeMax(page, amount) {
  expect(await maxOptions(page), `the max bid list offers $${amount}`).toContain(amount);
  const labels = await page.locator('select#maxBid option').allTextContents();
  await page.locator('select#maxBid').selectOption({ index: labels.findIndex(t => /\$/.test(t) && money(t) === amount) });
  await box(page).getByRole('button', { name: /^(place|update|raise|increase).*max bid/i }).first().click();
  await confirmIfAsked(page);
  await cardIfAsked(page, /max(imum)? bid (of \$|set|placed|updated)/i);
  await h.toast(page, /max(imum)? bid (of \$|set|placed|updated)|max bid.*\$\d/i);
}

module.exports = {
  DEFAULT, nextBid, ladder, cell, readRows, setCell, setRows, defaultsButton, openDefaults, saveDefaults,
  restoreDefaults, openTable, savedRows, box, bidButton, leadingButton, loginToBid, openAuction, readBids,
  errorText, placeNormal, maxOptions, placeMax, CARDS, cardForm, fillCardForm, submitCardForm
};
