// Shared helpers: fandiem.com -> fandiem.co rewrite, record names, run state, waiting for the site cache.
const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('@playwright/test');
const { settings, RUN_FILE, ASSETS, STATE_FILE } = require('./settings');

const ADMIN = settings.adminUrl.replace(/\/$/, '');
const SITE = settings.siteUrl.replace(/\/$/, '');

// Admin links point to fandiem.com on staging. Swap the host for fandiem.co and keep the rest.
function toStaging(url) {
  return url.replace(/^https?:\/\/(www\.)?fandiem\.com/i, SITE);
}

const test = base.extend({
  context: async ({ context }, use) => {
    await context.route(/^https?:\/\/(www\.)?fandiem\.com\//i, route =>
      route.fulfill({ status: 302, headers: { location: toStaging(route.request().url()) } }));
    await use(context);
  }
});

test.beforeAll(() => {
  if (!fs.existsSync(STATE_FILE)) {
    throw new Error('No saved sign-in yet. Click "Sign in once" on the dashboard (or run npm run login) first.');
  }
});

// A short stamp so each run makes new QA- records, e.g. QA-Sweep-1216-1835
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
const qaName = kind => `${settings.namePrefix}${kind}-${stamp()}`;
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

// Records created by one module and reused by the next (e.g. the talent used by the sweep).
function readState() {
  try { return JSON.parse(fs.readFileSync(RUN_FILE, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  fs.mkdirSync(path.dirname(RUN_FILE), { recursive: true });
  const next = { ...readState(), ...patch };
  fs.writeFileSync(RUN_FILE, JSON.stringify(next, null, 2));
  return next;
}
// Falls back to the records made during the manual QA pass on 16 Dec 2026.
function talent() { return readState().talent || { name: 'QA-Talent-1216', username: 'qa-talent-1216', id: 'brn_u7fgghlnk0tk' }; }
function charity() { return readState().charity || { name: 'QA-Charity-1216', username: 'qa-charity-1216', id: 'chr_h1zqgnff6syx' }; }

const asset = f => path.join(ASSETS, f);

// The site caches pages. Reload until check() passes or the wait runs out.
async function eventually(page, url, check, label) {
  const deadline = Date.now() + settings.siteRefreshWaitSeconds * 1000;
  let last;
  while (Date.now() < deadline) {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    try { if (await check()) return; } catch (e) { last = e; }
    await page.waitForTimeout(10000);
  }
  throw new Error(`${label}: not true after ${settings.siteRefreshWaitSeconds}s on ${url}${last ? ` (${last.message})` : ''}`);
}

// Scan every page of a listing (/sweeps, /auctions) for a title.
async function listingHas(page, listPath, title, maxPages = 25) {
  for (let n = 1; n <= maxPages; n++) {
    await page.goto(`${SITE}${listPath}?page=${n}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const body = await page.locator('main, body').first().innerText();
    if (body.includes(title)) return true;
    const next = page.getByRole('link', { name: new RegExp(`^${n + 1}$`) });
    if (!(await next.count())) return false;
  }
  return false;
}

// Admin wizard step buttons are labelled "<Step name>, step N".
async function gotoStep(page, n) {
  await page.locator(`button[aria-label*="step ${n}"]`).first().click();
  await page.waitForTimeout(800);
}

async function toast(page, text) {
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 30000 });
}

module.exports = {
  test, expect, settings, ADMIN, SITE, toStaging, qaName, slugify, stamp,
  readState, saveState, talent, charity, asset, eventually, listingHas, gotoStep, toast
};

// Opens a picker (button or combobox) and chooses the option that has `text`.
async function pick(page, opener, text) {
  await opener.click();
  const search = page.locator('[role=dialog] input, [cmdk-input], [role=listbox] input, input[placeholder^="Search"]').last();
  if (await search.isVisible().catch(() => false)) await search.fill(text);
  await page.waitForTimeout(1500);
  await page.getByRole('option', { name: new RegExp(text) }).first().click()
    .catch(() => page.getByText(text, { exact: false }).last().click());
  await page.keyboard.press('Escape').catch(() => {});
}

// Fills a date or date-time input whatever its type.
async function fillDate(input, date) {
  const type = await input.getAttribute('type');
  const p = n => String(n).padStart(2, '0');
  const ymd = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  if (type === 'datetime-local') return input.fill(`${ymd}T12:00`);
  if (type === 'date') return input.fill(ymd);
  await input.click();
  await input.fill(`${p(date.getMonth() + 1)}/${p(date.getDate())}/${date.getFullYear()}`);
  await input.press('Enter').catch(() => {});
}
const daysFromNow = d => new Date(Date.now() + d * 86400000);

// Sets an aria switch on or off. `label` is text near the switch, e.g. "Show in Public Collections".
async function setSwitch(page, label, on) {
  const row = page.locator('main div', { hasText: label }).filter({ has: page.getByRole('switch') }).last();
  const sw = row.getByRole('switch').first();
  const now = (await sw.getAttribute('aria-checked')) === 'true';
  if (now !== on) await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', String(on));
}

module.exports.pick = pick;
module.exports.fillDate = fillDate;
module.exports.daysFromNow = daysFromNow;
module.exports.setSwitch = setSwitch;
