// Shared helpers: browser profile, fandiem.com -> fandiem.co rewrite, record names, run state,
// Pacific times, waiting for pages to finish loading, wizard steps and pickers.
const fs = require('fs');
const path = require('path');
const { test: base, expect, chromium } = require('@playwright/test');
const { settings, RUN_FILE, ASSETS, STATE_FILE, PROFILE_DIR, EXTRA_ACCOUNTS } = require('./settings');

const ADMIN = settings.adminUrl.replace(/\/$/, '');
const SITE = settings.siteUrl.replace(/\/$/, '');
const TZ = settings.timeZone || 'America/Los_Angeles';   // admin shows and stores times in Pacific time

// Admin links point to fandiem.com on staging. Swap the host for fandiem.co and keep the rest.
function toStaging(url) {
  return url.replace(/^https?:\/\/(www\.)?fandiem\.com/i, SITE);
}

// Opens your installed Chrome with the suite's own saved profile (.auth/chrome-profile).
async function openProfile(dir = PROFILE_DIR) {
  const opts = {
    headless: settings.headless,
    slowMo: settings.slowMoMs,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true
  };
  try {
    return await chromium.launchPersistentContext(dir, { ...opts, channel: settings.browserChannel || 'chrome' });
  } catch (e) {
    if (/user data directory is already in use|ProcessSingleton|lock/i.test(String(e))) {
      throw new Error('The suite\'s Chrome profile is already open. Close the other test window and run again.');
    }
    return chromium.launchPersistentContext(dir, opts);
  }
}

// When the site session has lapsed, /profile shows "Log In". The Shopify sign-in behind it usually lives
// longer, so pressing Log In brings the fan back without a password. Returns true once signed in.
async function restoreFan(page) {
  const login = page.getByRole('button', { name: /^log in$/i }).or(page.getByRole('link', { name: /^log in$/i })).first();
  const out = page.getByText(/^log ?out$/i).first();
  await login.or(out).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  if (await out.isVisible().catch(() => false)) return true;
  await login.click({ timeout: 5000 }).catch(() => {});
  return out.waitFor({ state: 'visible', timeout: 45000 }).then(() => true).catch(() => false);
}

async function extraPage(who, use, testInfo) {
  const account = EXTRA_ACCOUNTS[who];
  testInfo.skip(!fs.existsSync(account.state), `needs the ${account.label} sign-in: node scripts/login.js --as ${who}`);
  const ctx = await openProfile(account.dir);
  try {
    const page = await ctx.newPage();
    if (account.site) {
      // Not open(): its signed-out message is about the main fan, and this is another account.
      await page.goto(`${SITE}/profile`, { waitUntil: 'domcontentloaded' }).catch(() => {});
      if (!(await restoreFan(page))) throw new Error(`${account.label} is signed out, or Shopify wants a person to verify the connection. Run: node scripts/login.js --as ${who}`);
    }
    await use(page);
  } finally { await ctx.close().catch(() => {}); }
}

const test = base.extend({
  profile: [async ({}, use) => {
    const ctx = await openProfile();
    await ctx.route(/^https?:\/\/(www\.)?fandiem\.com\//i, route =>
      route.fulfill({ status: 302, headers: { location: toStaging(route.request().url()) } }));
    // After Chrome starts, fandiem.co pages such as an auction show "Log In" / "Log in to bid" until
    // /profile has been opened once in that browser session (the profile page restores the sign-in).
    // Open it once here so every test starts as the signed-in fan.
    const warm = await ctx.newPage();
    await warm.goto(`${SITE}/profile`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await warm.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await restoreFan(warm);
    await warm.close().catch(() => {});
    await use(ctx);
    await ctx.close().catch(() => {});
  }, { scope: 'worker' }],
  context: async ({ profile }, use) => { await use(profile); },
  // Every test gets its own new tab. Earlier tabs stay open so you can look back at them.
  page: async ({ profile }, use, testInfo) => {
    const page = await profile.newPage();
    await page.bringToFront().catch(() => {});
    console.log(`\n--- ${testInfo.title} (new tab)`);
    await use(page);
    if (testInfo.status !== testInfo.expectedStatus) {
      const shot = await page.screenshot({ fullPage: true }).catch(() => null);
      if (shot) await testInfo.attach('screenshot', { body: shot, contentType: 'image/png' });
    }
    if (settings.keepTabsOpen === false) await page.close().catch(() => {});
  },
  // The extra accounts, each in its own signed-in profile. A test is skipped until you sign that account in
  // once, from the dashboard or with: node scripts/login.js --as bidder-b
  bidderB: async ({}, use, testInfo) => { await extraPage('bidder-b', use, testInfo); },
  bidderC: async ({}, use, testInfo) => { await extraPage('bidder-c', use, testInfo); },
  noCardFan: async ({}, use, testInfo) => { await extraPage('no-card', use, testInfo); },
  declinedFan: async ({}, use, testInfo) => { await extraPage('declined-card', use, testInfo); },
  partnerPage: async ({}, use, testInfo) => { await extraPage('partner', use, testInfo); },
  // A signed-out browser for checks that must not touch your saved sign-in (e.g. a password gate).
  guestPage: async ({}, use) => {
    const b = await chromium.launch({ headless: settings.headless, slowMo: settings.slowMoMs });
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await use(page);
    await b.close().catch(() => {});
  }
});

test.beforeAll(() => {
  if (!fs.existsSync(STATE_FILE)) {
    throw new Error('Not signed in yet. Click "Sign in once" on the dashboard, sign in to admin and fandiem.co in the Chrome window, then run again.');
  }
});

// ---------- names and run state ----------
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
const qaName = kind => `${settings.namePrefix}${kind}-${stamp()}`;
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function readState() {
  try { return JSON.parse(fs.readFileSync(RUN_FILE, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  fs.mkdirSync(path.dirname(RUN_FILE), { recursive: true });
  const next = { ...readState(), ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(RUN_FILE, JSON.stringify(next, null, 2));
  return next;
}
// Keeps a list of every QA record this run touched, for the dashboard's live panel.
function trackRecord(rec) {
  const all = readState().records || [];
  const i = all.findIndex(r => r.kind === rec.kind && ((r.id && r.id === rec.id) || r.title === rec.title || (rec.prevTitle && r.title === rec.prevTitle)));
  const merged = { ...(i >= 0 ? all[i] : {}), ...rec, seenAt: new Date().toISOString() };
  delete merged.prevTitle;
  if (i >= 0) all[i] = merged; else all.unshift(merged);
  saveState({ records: all.slice(0, 40) });
}
// Falls back to the records made during the manual QA pass on 16 Dec 2026.
function talent() { return readState().talent || { name: 'QA-Talent-1216', username: 'qa-talent-1216', id: 'brn_u7fgghlnk0tk' }; }
function charity() { return readState().charity || { name: 'QA-Charity-1216', username: 'qa-charity-1216', id: 'chr_h1zqgnff6syx' }; }

const asset = f => path.join(ASSETS, f);

// ---------- Pacific time ----------
// Returns "YYYY-MM-DDTHH:mm" for `date` as a clock in Pacific time, which is what the admin
// date-time boxes expect. 1 AM in Pakistan is 12 PM the day before in Pacific.
function pacific(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(date);
  const g = t => parts.find(p => p.type === t).value;
  const hh = g('hour') === '24' ? '00' : g('hour');
  return `${g('year')}-${g('month')}-${g('day')}T${hh}:${g('minute')}`;
}
const minutesFromNow = m => new Date(Date.now() + m * 60000);
const daysFromNow = d => new Date(Date.now() + d * 86400000);

// Fills a date or date-time box with a Pacific-time value and checks the box kept it.
async function fillDate(input, date) {
  await input.waitFor({ state: 'visible' });
  const type = await input.getAttribute('type');
  const v = pacific(date);
  if (type === 'datetime-local') { await input.fill(v); await expect(input).toHaveValue(v); return v; }
  if (type === 'date') { await input.fill(v.slice(0, 10)); return v.slice(0, 10); }
  const [ymd, hm] = v.split('T'); const [y, m, d] = ymd.split('-');
  await input.click();
  await input.fill(`${m}/${d}/${y} ${hm}`);
  await input.press('Enter').catch(() => {});
  return v;
}

// ---------- waiting for pages ----------
// Waits until the page has stopped loading data (network quiet), then a short settle.
async function settle(page, ms = 600) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}
// Admin pages sometimes start a second navigation to the same URL while the first is still loading
// (a client-side redirect). Playwright then reports net::ERR_ABORTED although the page opens fine, so
// wait for that second load, and only go again if the page did not end up where it should.
async function open(page, url) {
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      break;
    } catch (e) {
      if (!/ERR_ABORTED|interrupted by another navigation|frame was detached/i.test(String(e)) || attempt >= 3) throw e;
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.waitForTimeout(1000);
      const want = new URL(url), now = new URL(page.url());
      if (now.host === want.host && now.pathname === want.pathname) break;
    }
  }
  await settle(page);
  // A fandiem.co page that needs the fan (profile, subscriptions) sends you to the Shopify login when the
  // saved sign-in has expired. Say so now, instead of waiting minutes for text that will never show.
  if (url.startsWith(SITE) && /shopify\.com\/authentication|\/account\/login/i.test(page.url())) {
    throw new Error('fandiem.co is signed out in the suite\'s Chrome profile (it opened the Shopify login). ' +
      'Click "Sign in once" on the dashboard, sign in to fandiem.co again, then rerun.');
  }
}
// Edit forms load their saved values a moment after the page opens. Wait for them before typing,
// otherwise the late data overwrites what the test typed.
async function waitForValue(input, timeout = 30000) {
  await input.waitFor({ state: 'visible', timeout });
  await expect(input).not.toHaveValue('', { timeout });
  await input.page().waitForTimeout(800);
}

// Sets files on an upload box and waits until the admin has finished uploading them (POST /api/upload).
// The Create/Save buttons stay enabled while an upload is running, but pressing one then does nothing,
// so a test that clicks too early just sits on the form.
async function uploadFiles(page, input, files) {
  const isUpload = r => r.method() === 'POST' && /\/api\/upload/i.test(r.url());
  let started = 0, pending = 0; const failed = [];
  const onReq = r => { if (isUpload(r)) { started++; pending++; } };
  const onDone = r => { if (isUpload(r)) pending--; };
  const onFail = r => { if (isUpload(r)) { pending--; failed.push(r.failure()?.errorText || 'failed'); } };
  const onResp = r => { if (isUpload(r.request()) && r.status() >= 400) failed.push(`HTTP ${r.status()}`); };
  page.on('request', onReq); page.on('requestfinished', onDone); page.on('requestfailed', onFail); page.on('response', onResp);
  try {
    await input.setInputFiles(files);
    // Wait for the uploads to start (a few seconds at most), then for all of them to finish.
    await expect.poll(() => started, { timeout: 10000, message: 'image upload started' }).toBeGreaterThan(0).catch(() => {});
    await expect.poll(() => pending, { timeout: 90000, message: 'image uploads finished' }).toBeLessThanOrEqual(0);
  } finally {
    page.off('request', onReq); page.off('requestfinished', onDone); page.off('requestfailed', onFail); page.off('response', onResp);
  }
  if (failed.length) throw new Error(`Image upload failed: ${failed.join(', ')}`);
  await page.waitForTimeout(500);   // let the form store the uploaded image URLs
}

// The site caches pages. Reload until check() passes or the wait runs out.
async function eventually(page, url, check, label, seconds = settings.siteRefreshWaitSeconds) {
  const deadline = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < deadline) {
    await open(page, url);
    try { if (await check()) return; } catch (e) { last = e; }
    await page.waitForTimeout(10000);
  }
  throw new Error(`${label}: not true after ${seconds}s on ${url}${last ? ` (${last.message})` : ''}`);
}

// Scan every page of a listing (/sweeps, /auctions) for a title.
async function listingHas(page, listPath, title, maxPages = 25) {
  for (let n = 1; n <= maxPages; n++) {
    await open(page, `${SITE}${listPath}?page=${n}`);
    const body = await page.locator('main, body').first().innerText();
    if (body.includes(title)) return true;
    const next = page.getByRole('link', { name: new RegExp(`^${n + 1}$`) });
    if (!(await next.count())) return false;
  }
  return false;
}

// ---------- admin wizards ----------
// Wizard step buttons are labelled "<Step name>, step N" (plus ", needs attention" when a required box is empty).
async function gotoStep(page, n, readyField) {
  await page.locator(`button[aria-label*="step ${n}"]`).first().click();
  await settle(page, 500);
  if (readyField) await page.locator(readyField).first().waitFor({ state: 'visible', timeout: 30000 });
}
async function stepsNeedingAttention(page) {
  return page.locator('button[aria-label*="needs attention"]').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
}
// Fills any visible box the form marked as invalid or required and still empty, so a step the test
// does not know about does not block the save. Uses obvious test values, never passwords.
async function fillGaps(page) {
  const boxes = page.locator('main input:visible, main textarea:visible');
  const n = await boxes.count();
  let filled = 0;
  for (let i = 0; i < n; i++) {
    const b = boxes.nth(i);
    const info = await b.evaluate(e => ({ type: e.type, req: e.required || e.getAttribute('aria-required') === 'true', bad: e.getAttribute('aria-invalid') === 'true', val: e.value, dis: e.disabled || e.readOnly, ph: e.placeholder || '' })).catch(() => null);
    if (!info || info.dis || info.val || !(info.req || info.bad)) continue;
    if (/password|file|checkbox|radio|hidden|search/.test(info.type)) continue;
    const v = info.type === 'number' ? '1' : info.type === 'url' || /https?:/.test(info.ph) ? 'https://test.com'
      : info.type === 'email' ? 'tester@gmail.com' : info.type === 'datetime-local' ? pacific(daysFromNow(30))
      : info.type === 'date' ? pacific(daysFromNow(31)).slice(0, 10) : 'QA test value';
    await b.fill(v).catch(() => {}); filled++;
  }
  const rich = page.locator('main [contenteditable=true]:visible');
  for (let i = 0; i < await rich.count(); i++) {
    const r = rich.nth(i);
    if (!(await r.innerText()).trim()) { await r.click(); await r.type('QA test text made by the suite.'); filled++; }
  }
  return filled;
}
// Before submitting: visit every step still marked "needs attention", fill its gaps, and fail with a
// readable list if something is still missing.
async function fixWizard(page) {
  for (let round = 0; round < 2; round++) {
    const bad = await stepsNeedingAttention(page);
    if (!bad.length) return;
    console.log(`Steps needing attention: ${bad.join('; ')}`);
    for (const label of bad) {
      const n = (label.match(/step (\d+)/) || [])[1];
      if (n) { await gotoStep(page, n); await fillGaps(page); }
    }
  }
  const still = await stepsNeedingAttention(page);
  expect(still, `wizard steps still need attention: ${still.join('; ')}`).toEqual([]);
}

// Opens a picker (combobox with text like "Select talents"), searches, and picks the option whose
// text starts with `name`. Waits for the search results to load before clicking.
async function choose(page, openerText, name) {
  const opener = page.locator('main [role=combobox], main button[aria-haspopup]').filter({ hasText: openerText }).first();
  await opener.waitFor({ state: 'visible', timeout: 30000 });
  await opener.click();
  // The picker is a Radix popover: an outer wrapper holds the search box ("Search brands...") and an inner
  // listbox holds the options. Search in the wrapper, because a new talent or charity is not in the
  // first page of options until you type its name.
  const pop = page.locator('[data-radix-popper-content-wrapper]').last()
    .or(page.locator('[role=dialog]').last()).first();
  await pop.waitFor({ state: 'visible', timeout: 15000 });
  const search = pop.locator('input:not([type=hidden])').first();
  if (await search.count()) {
    await search.fill(name);
  } else {
    await page.keyboard.type(name, { delay: 20 });
  }
  await settle(page, 1000);
  // An option reads "QA-Talent-1217-0139" then its username "qa-talent-1217-0139" with no space between,
  // so match the name at the start, case and all.
  const option = page.getByRole('option').filter({ hasText: new RegExp(`^\\s*${esc(name)}`) }).first();
  await option.waitFor({ state: 'visible', timeout: 30000 });
  await option.click();
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(400);
  await expect(page.locator('main').getByText(name).first(), `${name} is picked`).toBeVisible();
}
// Old name kept for older specs.
async function pick(page, opener, text) {
  await opener.click();
  const search = page.locator('[data-radix-popper-content-wrapper] input, [role=dialog] input, input[placeholder^="Search"]').last();
  if (await search.isVisible().catch(() => false)) { await search.fill(text); await settle(page, 800); }
  await page.getByRole('option', { name: new RegExp(esc(text), 'i') }).first().click();
  await page.keyboard.press('Escape').catch(() => {});
}

// Sets an aria switch on or off. `label` is text near the switch, e.g. "Show in Public Collections".
async function setSwitch(page, label, on) {
  const row = page.locator('main div', { hasText: label }).filter({ has: page.getByRole('switch') }).last();
  const sw = row.getByRole('switch').first();
  await sw.waitFor({ state: 'visible', timeout: 30000 });
  const now = (await sw.getAttribute('aria-checked')) === 'true';
  if (now !== on) await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', String(on));
}

async function toast(page, text) {
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 30000 });
}

const uuidIn = url => (url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/) || [])[0] || null;
// Finds a record's admin id by searching the admin list and opening the row.
async function adminIdByTitle(page, kind, title) {
  await open(page, `${ADMIN}/${kind}`);
  const search = page.getByPlaceholder(/search/i).first();
  if (await search.isVisible().catch(() => false)) { await search.fill(title); await settle(page, 1500); }
  const name = page.locator('main').getByText(title, { exact: true }).first();
  await name.waitFor({ state: 'visible', timeout: 30000 });
  // Each list row has a see-through "Open" link stretched over the title cell (it takes the click), so
  // read the record link from the row instead of clicking the text.
  const row = page.locator('main tr, main li, main [role=row]').filter({ has: name }).last();
  const href = await row.locator(`a[href*="/admin/${kind}/"]`).first().getAttribute('href', { timeout: 5000 }).catch(() => null);
  if (href && uuidIn(href)) {
    await open(page, new URL(href, page.url()).toString());
  } else {
    await name.click({ force: true });
    await page.waitForURL(u => Boolean(uuidIn(String(u))), { timeout: 30000 });
    await settle(page);
  }
  return uuidIn(page.url());
}
// The fan's email, read from admin Users (kept in memory only, never written to results).
async function fanEmail(page) {
  await open(page, `${ADMIN}/users?q=${encodeURIComponent(settings.fanAccount.match)}`);
  const row = page.locator('main tbody tr', { hasText: settings.fanAccount.match }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  return (await row.innerText()).match(/[^\s@]+@[^\s@]+\.[a-z]{2,}/i)?.[0] || '';
}
// Reads one row of an admin list (/admin/auctions or /admin/sweeps) by title: { cells, text }.
async function adminRow(page, kind, title) {
  await open(page, `${ADMIN}/${kind}`);
  const search = page.getByPlaceholder(/search/i).first();
  if (await search.isVisible().catch(() => false)) { await search.fill(title); await settle(page, 1500); }
  const row = page.locator('main tr', { hasText: title }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  const cells = (await row.locator('td').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
  return { cells, text: cells.join(' | ') };
}

// Admin > Users > Sweeps dialog with the fan picked and a sweep chosen. Used by the cap and draw tests.
async function openAssign(page, sweepTitle) {
  await open(page, `${ADMIN}/users?q=${encodeURIComponent(settings.fanAccount.match)}`);
  const dlg = page.locator('[role=dialog]:not([id^="cc-modal"])');
  const picker = dlg.getByText(/select a sweeps/i);
  const sweepsBtn = page.getByRole('button', { name: /^sweeps$/i }).first();
  await sweepsBtn.waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(1000);   // the users table finishes loading; a click before that is lost
  // Press Sweeps until the Assign Entries dialog is open (the first press can land before the row is ready).
  for (let i = 0; i < 3 && !(await picker.isVisible().catch(() => false)); i++) {
    await sweepsBtn.click();
    await picker.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  }
  await picker.click();
  await page.keyboard.type(sweepTitle.slice(0, 18));
  await settle(page, 1200);
  await page.getByText(sweepTitle).last().click();
  await settle(page, 800);
  return dlg;
}

// Fills Shopify checkout (contact, billing) and pays with the staging card from settings.json, or waits
// for you to type the card yourself. Returns true once the thank-you page shows, false if nobody paid.
async function payAtCheckout(page, what = 'this order') {
  await page.waitForURL(/\/cn\/|\/checkouts\//, { timeout: 60000, waitUntil: 'commit' });
  const m = page.url().match(/\/cn\/([^/?]+)/);
  if (m && (!page.url().includes(settings.checkout.checkoutHost) || !page.url().includes('skip_shop_pay'))) {
    await page.goto(`https://${settings.checkout.checkoutHost}/checkouts/cn/${m[1]}/en-us?skip_shop_pay=true`);
  }
  await settle(page, 1500);
  await page.locator('input[name=email], #email, input[name=firstName], iframe[name^="card-fields-number"], button:has-text("Pay now")').first().waitFor({ state: 'visible', timeout: 60000 });
  const b = settings.checkout.billing;
  const fill = async (sel, v) => { const el = page.locator(sel).first(); if (v && await el.isVisible().catch(() => false)) await el.fill(v); };
  await fill('input[name=email], #email', settings.checkout.contactEmail);
  const country = page.locator('select[name=countryCode]').first();
  if (await country.isVisible().catch(() => false)) await country.selectOption({ label: b.country });
  await fill('input[name=firstName]', b.firstName);
  await fill('input[name=lastName]', b.lastName);
  await fill('input[name=address1]', b.address1);
  await fill('input[name=city]', b.city);
  const zone = page.locator('select[name=zone]').first();
  if (await zone.isVisible().catch(() => false)) await zone.selectOption({ label: b.state });
  await fill('input[name=postalCode]', b.zip);
  await fill('input[name=phone]', b.phone);
  const cont = page.getByRole('button', { name: /continue to (shipping|payment)/i });
  while (await cont.first().isVisible().catch(() => false)) { await cont.first().click(); await page.waitForTimeout(3000); }
  const card = settings.checkout.testCard || {};
  if (card.number && card.expiry && card.cvc) {
    const cardField = (n, f) => page.frameLocator(`iframe[name^="card-fields-${n}"]`).locator(`input[name="${f}"]`);
    await cardField('number', 'number').fill(card.number);
    await cardField('expiry', 'expiry').fill(card.expiry);
    await cardField('verification_value', 'verification_value').fill(card.cvc);
    if (card.nameOnCard) await cardField('name', 'name').fill(card.nameOnCard).catch(() => {});
    await page.getByRole('button', { name: /pay now|complete order|subscribe/i }).last().click();
    return page.waitForURL(/thank[-_]you|orders/, { timeout: 120000, waitUntil: 'commit' }).then(() => true).catch(() => false);
  }
  await page.bringToFront();
  const minutes = (settings.personWaitMinutes || 5) * 2;
  askPerson(`Checkout for ${what} is filled up to the card. In the Chrome window, type your staging test card and press Pay now. Waiting ${minutes} minutes.`);
  return page.waitForURL(/thank[-_]you|orders/, { timeout: minutes * 60000, waitUntil: 'commit' }).then(() => true).catch(() => false);
}

// Reads a table on the current page into rows of { header: cell text }.
async function readTable(page, rowFilter) {
  const table = page.locator('main table').first();
  await table.waitFor({ state: 'visible', timeout: 30000 });
  return table.evaluate((t, f) => {
    const heads = [...t.querySelectorAll('thead th, tr:first-child th')].map(h => h.innerText.trim());
    const re = f ? new RegExp(f, 'i') : null;
    return [...t.querySelectorAll('tbody tr')].filter(r => !re || re.test(r.innerText)).map(r => {
      const cells = [...r.querySelectorAll('td')].map(td => td.innerText.replace(/\s+/g, ' ').trim());
      const o = {}; heads.forEach((h, i) => { if (h) o[h] = cells[i] ?? ''; }); o._cells = cells; return o;
    });
  }, rowFilter ? esc(rowFilter) : null);
}
const toNum = s => Number(String(s ?? '').replace(/[^\d.-]/g, '')) || 0;

// Shout in the dashboard log when a person has to do something in the browser.
function askPerson(msg) { console.log(`\n>>> ACTION NEEDED: ${msg}\n`); }

module.exports = {
  openProfile, restoreFan, test, expect, settings, ADMIN, SITE, TZ, toStaging, qaName, slugify, stamp, esc,
  readState, saveState, trackRecord, talent, charity, asset,
  pacific, minutesFromNow, daysFromNow, fillDate,
  settle, open, waitForValue, uploadFiles, eventually, listingHas,
  gotoStep, stepsNeedingAttention, fillGaps, fixWizard, choose, pick, setSwitch, toast,
  uuidIn, adminIdByTitle, adminRow, fanEmail, openAssign, askPerson, payAtCheckout, readTable, toNum
};
