// Membership (The Fandiem Club quarterly prize), subscriptions, entry credits and the 20,000 cap.
//
// Checked on the site (fandiem.co):
//   /prizes/tfc-quarterlyprize   tiers, prices, credits, jacket rule, FAQ, free entry, Subscribe blocked while a
//                                membership is active, joining adds the membership to the cart and checkout
//   /profile?tab=subscriptions   the membership, its tier and price, the manage window (quantity, next charge
//                                date, cancel, reactivate)
//   /profile?tab=entry-history   available entries, the quarterly prize card, sweep cards, the Add Entries box,
//                                the 20,000 cap, and that the numbers change on screen without a reload
// Checked again in admin (partners.fandiem.co) by opening each record:
//   Membership > Edit            the tier table (price, sweep entries, bonus credits, grand prize entries)
//   Membership                   the fan's row (tier, price, next charge)
//   Users                        Bonus pool = available entries; Sweeps dialog = entries / 20,000 per sweep
//   Grand Prizes > entrants      the fan's valid entries = quarterly prize entries on the profile
//   Sweeps > entrants            the fan's valid entries = the sweep card; invalid = pending over the cap
//   Auctions > bidders           the fan's bid shows with its amount and hold
//
// Tests that change the account are controlled by settings.membership:
//   allowEntrySpend (default true)          moves a few available entries into the quarterly prize
//   allowSubscriptionChanges (default false) cancels and reactivates the membership
//   buyTier (default "Front Row")            joins this tier when no membership is active (you type the card)
const h = require('./helpers');
const { test, expect, ADMIN, SITE, settings, readState, saveState, trackRecord, open, settle, esc, toNum, readTable, payAtCheckout, askPerson } = h;

const M = settings.membership || {};
const CAP = settings.entryCap || 20000;
const PRIZE = `${SITE}${M.pagePath || '/prizes/tfc-quarterlyprize'}`;
const SUBS = `${SITE}/profile?tab=subscriptions`;
const HISTORY = `${SITE}/profile?tab=entry-history`;
const PRIZE_TITLE = M.prizeTitle || 'Win The Fandiem Club Quarterly Prize';
const fmt = n => Number(n).toLocaleString('en-US');

// ---------- site helpers ----------
// Header numbers and every card on the entry history tab.
async function readProfile(page) {
  await page.getByText(/available entries/i).first().waitFor({ state: 'visible', timeout: 60000 });
  await settle(page, 1200);
  return page.locator('main').first().evaluate(main => {
    const lines = main.innerText.split('\n').map(s => s.trim()).filter(Boolean);
    const num = s => Number(String(s).replace(/[^\d]/g, ''));
    const before = (label, nth = 0) => {
      const idx = lines.map((l, i) => (l.toUpperCase() === label ? i : -1)).filter(i => i > 0);
      return idx[nth] !== undefined ? num(lines[idx[nth] - 1]) : NaN;
    };
    // A card is the largest block around its link that holds no other card. (The link's parent alone can be
    // the whole grid of cards, which made every card read the first card's numbers.)
    const cardLinks = [...main.querySelectorAll('a')].filter(a => /\bENTRIES\b/i.test(a.innerText));
    const cardOf = a => {
      let root = a;
      while (root.parentElement && root.parentElement !== main && cardLinks.filter(x => root.parentElement.contains(x)).length === 1) root = root.parentElement;
      return root;
    };
    const cards = cardLinks.map(a => {
      const root = cardOf(a);
      const l = a.innerText.split('\n').map(s => s.trim()).filter(Boolean);
      const all = root.innerText.split('\n').map(s => s.trim()).filter(Boolean);
      const ei = all.findIndex(x => /^entries$/i.test(x));
      const pend = root.innerText.match(/\+\s*(\d[\d,]*)\s*PENDING/i);
      const social = root.innerText.match(/\+\s*(\d[\d,]*)\s*SOCIAL BONUS/i);
      const add = [...root.querySelectorAll('button')].find(b => /^add entries$/i.test(b.innerText.trim()));
      return {
        status: l[0], title: l[1], entries: ei >= 0 ? num(all[ei + 1]) : NaN,
        pending: pend ? num(pend[1]) : 0, social: social ? num(social[1]) : 0,
        capped: /maximum of [\d,]+ entries/i.test(root.innerText),
        hasAdd: Boolean(add), addEnabled: Boolean(add && !add.disabled)
      };
    });
    return {
      available: before('AVAILABLE ENTRIES'),
      fandiemDonated: num(lines[lines.findIndex(l => l.toUpperCase() === 'TOTAL DONATED') - 1] || ''),
      totalEntries: before('TOTAL ENTRIES'),
      clubDonated: before('TOTAL DONATED', 1),
      quarterly: before('QUARTERLY PRIZE ENTRIES'),
      cards
    };
  });
}

// The Add Entries box, its - and + buttons and the Add Entries button on one card.
function cardControls(page, title) {
  const link = page.locator('main a').filter({ hasText: title }).first();
  // The nearest block around the link with an amount box is this card (the link's parent can be the whole grid).
  const root = link.locator('xpath=ancestor-or-self::*[.//input[@type="number"]][1]');
  return {
    root,
    box: root.locator('input[type=number]').first(),
    add: root.getByRole('button', { name: /^add entries$/i }).first(),
    minus: root.locator('input[type=number]').first().locator('xpath=preceding-sibling::button[1]'),
    plus: root.locator('input[type=number]').first().locator('xpath=following-sibling::button[1]')
  };
}

// Selects a tier card on the prize page ("Front Row", "VIP"...) and returns the tier panel's text.
async function selectTier(page, name) {
  const ok = await page.evaluate(n => {
    const want = n.toUpperCase();
    const el = [...document.querySelectorAll('main div, main button, main label')]
      .filter(e => (e.innerText || '').trim().toUpperCase().startsWith(want) && e.innerText.length < 80).pop();
    if (el) el.click();
    return Boolean(el);
  }, name);
  expect(ok, `tier card "${name}" is on the page`).toBeTruthy();
  await page.waitForTimeout(600);
  return page.evaluate(n => {
    const head = [...document.querySelectorAll('main *')].find(e => new RegExp(`^your ${n} membership$`, 'i').test((e.innerText || '').trim()));
    let box = head; for (let i = 0; i < 3 && box; i++) box = box.parentElement;
    return box ? box.innerText.replace(/\s+/g, ' ') : '';
  }, name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

// The membership on the subscriptions tab: { name, tier, status, price } or null.
async function readSubscription(page) {
  await open(page, SUBS);
  await page.getByText(/your subscriptions/i).first().waitFor({ state: 'visible', timeout: 60000 });
  await settle(page, 1000);
  const text = await page.locator('main').first().innerText();
  const part = text.split(/your subscriptions/i)[1] || '';
  const lines = part.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.length || /no subscriptions|don.?t have|do not have|no active|join the fans/i.test(lines[0])) return null;
  const status = lines.find(l => /^(active|cancell?ed|paused|expired|inactive)$/i.test(l)) || '';
  const price = lines.find(l => /^\$\d/.test(l)) || '';
  return { name: lines[0], tier: lines[1], status: status.toUpperCase(), price: toNum(price) };
}

async function openSubscriptionWindow(page, sub) {
  await page.locator('main').getByText(sub.name, { exact: true }).first().click();
  const dlg = page.locator('[role=dialog]:not([id^="cc-modal"])');
  await dlg.waitFor({ state: 'visible', timeout: 15000 });
  return dlg;
}

async function dialogFields(dlg) {
  const lines = (await dlg.innerText()).split('\n').map(s => s.trim()).filter(Boolean);
  const after = label => { const i = lines.findIndex(l => l.toLowerCase() === label); return i >= 0 ? lines[i + 1] : ''; };
  return { variant: after('variant'), frequency: after('frequency'), started: after('started'), lines };
}

// ---------- admin helpers ----------
async function adminTiers(page) {
  await open(page, `${ADMIN}/membership/edit`);
  const rows = await readTable(page);
  return rows.map(r => ({
    variant: r['Variant'], name: r['Storefront name'], price: toNum(r['Price / month']),
    sweepEntries: toNum(r['Sweep entries']), bonus: toNum(r['Bonus credits']), grandPrize: toNum(r['Grand prize entries']),
    tenOnly: /yes/i.test(r['$10 sweeps only'] || '')
  }));
}


async function adminBonusPool(page) {
  await open(page, `${ADMIN}/users?q=${encodeURIComponent(settings.fanAccount.match)}`);
  const row = page.locator('main tbody tr', { hasText: settings.fanAccount.match }).first();
  await row.getByRole('button', { name: /^bonus$/i }).click();
  const dlg = page.locator('[role=dialog]:not([id^="cc-modal"])');
  await expect(dlg.getByText(/current bonus pool/i)).toBeVisible();
  const n = toNum((await dlg.getByText(/current bonus pool/i).innerText()).match(/([\d,]+)/)?.[1]);
  await dlg.getByRole('button', { name: /^cancel$/i }).click();
  return n;
}

async function adminSweepEntriesFor(page, sweepTitle) {
  const dlg = await h.openAssign(page, sweepTitle);
  const t = await dlg.getByText(/current entries/i).innerText();
  const [, now, max] = t.match(/([\d,]+)\s*\/\s*([\d,]+)/) || [];
  const box = dlg.locator('input').last();
  const boxEnabled = await box.isEnabled().catch(() => false);
  await dlg.getByRole('button', { name: /^cancel$/i }).click();
  return { now: toNum(now), max: toNum(max), boxEnabled };
}

// Opens an admin list (grandprizes, sweeps, auctions), clicks the record by title and reads the fan's row.
async function adminFanRow(page, kind, title) {
  await open(page, `${ADMIN}/${kind}${kind === 'grandprizes' ? '' : `?q=${encodeURIComponent(title)}`}`);
  const row = page.locator('main tbody tr', { hasText: title }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  const link = row.locator(`a[href*="/admin/${kind}/"]:not([href*="/edit"])`).first();
  await link.click();
  await page.waitForURL(new RegExp(`/admin/${kind}/[0-9a-f-]{36}$`), { timeout: 30000 });
  await settle(page, 1500);
  const rows = await readTable(page, settings.fanAccount.match);
  return rows[0] || null;
}

// ======================================================================================
test.describe.serial('Membership, subscriptions and entry credits @membership', () => {

  test('prize page tiers match the tiers set in admin @happy', async ({ page }) => {
    const tiers = await adminTiers(page);
    expect(tiers.length, 'admin lists membership tiers').toBeGreaterThan(0);
    saveState({ membershipTiers: tiers });
    await open(page, PRIZE);
    const body = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
    for (const t of tiers.filter(t => !t.tenOnly)) {
      expect.soft(body, `${t.name} shows $${t.price}/mo`).toMatch(new RegExp(`${esc(t.name)}\\s*\\$${t.price}/mo`, 'i'));
      const panel = await selectTier(page, t.name);
      expect.soft(panel, `${t.name}: monthly credits`).toContain(`${fmt(t.sweepEntries)} monthly entry credits`);
      expect.soft(panel, `${t.name}: bonus credits at signup`).toContain(`${fmt(t.bonus)} bonus entry credits at signup`);
      expect.soft(panel, `${t.name}: quarterly drawing entries`).toContain(`${fmt(t.grandPrize)} entries into the quarterly drawing each month`);
      if (t.price >= 50) expect.soft(panel, `${t.name}: jacket after 3 paid months`).toMatch(/jacket/i);
      else expect.soft(panel, `${t.name}: no jacket under $50`).not.toMatch(/jacket/i);
    }
  });

  test('the $10 sweeps-only tier is not offered on the prize page @edge', async ({ page }) => {
    const tiers = readState().membershipTiers || await adminTiers(page);
    const ten = tiers.filter(t => t.tenOnly);
    test.skip(!ten.length, 'admin has no $10 sweeps-only tier');
    await open(page, PRIZE);
    const body = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
    for (const t of ten) expect(body, `"${t.variant}" stays off the prize page`).not.toMatch(new RegExp(`\\$${t.price}/mo`));
  });

  test('prize page has the rules: cancel, credits, free entry @edge', async ({ page }) => {
    await open(page, PRIZE);
    for (const q of [/what happens if i cancel/i, /how do entry credits work/i]) {
      await page.getByRole('button', { name: q }).first().click();
      await page.waitForTimeout(400);
    }
    await expect(page.getByText(/credits and quarterly entries stop when the membership ends/i).first()).toBeVisible();
    await expect(page.getByText(/credits are added when you join and again at each monthly renewal/i).first()).toBeVisible();
    await expect(page.getByText(/no purchase necessary/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /enter without a donation/i }).first()).toBeVisible();
  });

  test('prize status on the site matches admin Grand Prizes @edge', async ({ page }) => {
    await open(page, `${ADMIN}/grandprizes`);
    const row = (await readTable(page, PRIZE_TITLE))[0];
    expect(row, 'quarterly prize is in admin Grand Prizes').toBeTruthy();
    const adminText = row._cells.join(' | ');
    const ended = /ended/i.test(adminText);
    console.log(`Admin Grand Prizes: ${adminText}`);
    await open(page, HISTORY);
    const p = await readProfile(page);
    const card = p.cards.find(c => c.title === PRIZE_TITLE);
    test.skip(!card, 'the quarterly prize is not on the entry history tab');
    if (ended) {
      expect.soft(card.status, 'admin says Ended, so the profile should not say In progress').not.toMatch(/in progress/i);
      expect.soft(card.addEnabled, 'admin says Ended, so Add Entries should be off').toBeFalsy();
    } else {
      expect(card.status).toMatch(/in progress|live/i);
    }
  });

  test('with a membership active, Subscribe is blocked for every tier @edge', async ({ page }) => {
    const sub = await readSubscription(page);
    test.skip(!sub || sub.status !== 'ACTIVE', 'no active membership on this account');
    saveState({ membership: sub });
    const tiers = (readState().membershipTiers || []).filter(t => !t.tenOnly);
    await open(page, PRIZE);
    for (const t of (tiers.length ? tiers : [{ name: 'Front Row' }, { name: 'VIP' }, { name: 'Suite' }, { name: 'All-Access' }])) {
      await selectTier(page, t.name);
      await expect.soft(page.getByRole('button', { name: /^subscribe$/i }).last(), `${t.name}: Subscribe is off`).toBeDisabled();
      await expect.soft(page.getByText(new RegExp(`already have an active ${esc(sub.tier)} subscription`, 'i')).first()).toBeVisible();
    }
    const manage = page.getByRole('link', { name: /manage it from your account/i }).first();
    await manage.click();
    await expect(page).toHaveURL(/\/profile/);
  });

  test('subscriptions tab: membership tier, price and next charge are right @happy', async ({ page }) => {
    const sub = await readSubscription(page);
    test.skip(!sub, 'no membership on this account');
    const tiers = readState().membershipTiers || [];
    const tier = tiers.find(t => !t.tenOnly && t.name.toLowerCase() === sub.tier.toLowerCase());
    if (tier) expect(sub.price, `${sub.tier} costs $${tier.price}`).toBe(tier.price);
    const dlg = await openSubscriptionWindow(page, sub);
    const f = await dialogFields(dlg);
    expect(f.variant.toLowerCase()).toBe(sub.tier.toLowerCase());
    expect(f.frequency).toMatch(/every 1 month/i);
    const next = await dlg.locator('input[type=date]').inputValue();
    const started = new Date(f.started);
    const nextDate = new Date(`${next}T12:00:00`);
    console.log(`Started ${f.started}, next charge ${next}`);
    expect(nextDate.getTime(), 'next charge is in the future').toBeGreaterThan(Date.now() - 86400000);
    if (!isNaN(started)) {
      const days = (nextDate - started) / 86400000;
      expect.soft(days % 30.5 < 4 || days % 30.5 > 26.5, `next charge falls about a month after the start (${Math.round(days)} days)`).toBeTruthy();
    }
    await expect(dlg.getByRole('button', { name: /^update$/i })).toBeDisabled();
    await expect(dlg.getByRole('button', { name: /^reschedule$/i })).toBeDisabled();
    await page.keyboard.press('Escape');
    saveState({ membership: { ...sub, nextCharge: next } });
  });

  test('subscription window refuses bad quantity and past dates (nothing is saved) @edge', async ({ page }) => {
    const sub = await readSubscription(page);
    test.skip(!sub || sub.status !== 'ACTIVE', 'no active membership');
    const dlg = await openSubscriptionWindow(page, sub);
    const qty = dlg.locator('input[type=number]').first();
    const update = dlg.getByRole('button', { name: /^update$/i });
    expect(await qty.getAttribute('min'), 'quantity box has a minimum').toBe('1');
    for (const bad of ['0', '-1', '1.5', '999']) {
      await qty.fill(bad);
      await page.waitForTimeout(300);
      const enabled = await update.isEnabled();
      const err = await dlg.getByText(/invalid|must be|at least|maximum|not allowed/i).first().isVisible().catch(() => false);
      // 999 memberships for one person is an edge too: the button may allow it, but say so in the log.
      if (bad === '999') { console.log(`Quantity 999: Update ${enabled ? 'allowed' : 'blocked'}`); continue; }
      expect.soft(!enabled || err, `quantity ${bad} is refused`).toBeTruthy();
    }
    await qty.fill('1');
    const date = dlg.locator('input[type=date]').first();
    const keep = await date.inputValue();
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await date.fill(y);
    await page.waitForTimeout(300);
    const resched = dlg.getByRole('button', { name: /^reschedule$/i });
    const err = await dlg.getByText(/past|future|invalid|must be/i).first().isVisible().catch(() => false);
    expect.soft(!(await resched.isEnabled()) || err, 'a next charge date in the past is refused').toBeTruthy();
    await date.fill(keep);
    await page.keyboard.press('Escape');   // close without pressing Update or Reschedule
  });

  test('admin Membership shows the fan with the same tier, price and next charge @happy', async ({ page }) => {
    const sub = readState().membership || await readSubscription(page);
    test.skip(!sub || sub.status !== 'ACTIVE', 'no active membership');
    const email = await h.fanEmail(page);
    test.skip(!email, 'could not read the fan email in admin Users');
    await open(page, `${ADMIN}/membership`);
    // The members table fills in after the page loads; wait for the fan's row before reading it.
    await page.locator('main tbody tr', { hasText: email }).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    const row = (await readTable(page, email))[0];
    expect(row, 'the fan is in the admin members list').toBeTruthy();
    expect(String(row['Tier']).toLowerCase()).toBe(sub.tier.toLowerCase());
    expect(toNum(row['Price'])).toBe(sub.price);
    if (sub.nextCharge) {
      const adminNext = new Date(row['Next Charge']);
      const siteNext = new Date(`${sub.nextCharge}T12:00:00`);
      expect.soft(Math.abs(adminNext - siteNext) / 86400000, 'next charge date matches the profile').toBeLessThan(1.5);
    }
  });

  test('entry history: no sweep or prize passes the 20,000 cap @edge', async ({ page }) => {
    await open(page, HISTORY);
    const p = await readProfile(page);
    console.log(`Profile: available ${p.available}, total ${p.totalEntries}, quarterly ${p.quarterly}`);
    console.table(p.cards.map(c => ({ title: c.title, status: c.status, entries: c.entries, pending: c.pending, social: c.social, capped: c.capped })));
    saveState({ profile: { available: p.available, totalEntries: p.totalEntries, quarterly: p.quarterly } });
    for (const c of p.cards) {
      expect.soft(c.entries, `${c.title}: at or under ${fmt(CAP)}`).toBeLessThanOrEqual(CAP);
      if (c.entries >= CAP) expect.soft(c.capped, `${c.title}: shows the maximum reached message`).toBeTruthy();
    }
    const prize = p.cards.find(c => c.title === PRIZE_TITLE);
    if (prize) expect.soft(p.quarterly, 'header quarterly entries = quarterly prize card').toBe(prize.entries);
  });

  test('profile numbers match admin: user bonus pool, sweep and grand prize entrants @happy', async ({ page }) => {
    await open(page, HISTORY);
    const p = await readProfile(page);
    const pool = await adminBonusPool(page);
    expect.soft(pool, 'admin Users > Bonus pool = available entries on the profile').toBe(p.available);
    const gp = await adminFanRow(page, 'grandprizes', PRIZE_TITLE);
    if (gp) {
      expect.soft(toNum(gp['Valid Entries']), 'admin grand prize valid entries = profile quarterly entries').toBe(p.quarterly);
      expect.soft(toNum(gp['Valid Entries']), 'grand prize valid entries stay under the cap').toBeLessThanOrEqual(CAP);
      console.log(`Grand prize: gross ${gp['Gross Entries']}, valid ${gp['Valid Entries']}, amount ${gp['Gross Amt']}; profile club donated $${p.clubDonated}`);
      expect.soft(p.clubDonated, 'The Fandiem Club "total donated" on the profile = admin gross amount').toBe(toNum(gp['Gross Amt']));
    }
    for (const c of p.cards.filter(c => c.title !== PRIZE_TITLE).slice(0, 3)) {
      const row = await adminFanRow(page, 'sweeps', c.title).catch(() => null);
      if (!row) { console.log(`${c.title}: not found in admin sweeps (may be an auction or ended)`); continue; }
      expect.soft(toNum(row['Valid Entries']), `${c.title}: admin valid entries = profile`).toBe(c.entries);
      expect.soft(toNum(row['Invalid Entries']), `${c.title}: admin invalid entries = profile pending`).toBe(c.pending);
      expect.soft(toNum(row['Social Entries']), `${c.title}: admin social entries = profile social bonus`).toBe(c.social);
      expect.soft(toNum(row['Valid Entries']), `${c.title}: valid entries at or under the cap`).toBeLessThanOrEqual(CAP);
      // Admin Users > Sweeps only offers running sweeps, so an ended sweep cannot be checked there.
      if (/ended/i.test(c.status || '')) { console.log(`${c.title}: ended, skipping the Users > Sweeps dialog check`); continue; }
      const assign = await adminSweepEntriesFor(page, c.title);
      expect.soft(assign.now, `${c.title}: Users > Sweeps dialog shows the same entries`).toBe(c.entries);
      expect.soft(assign.max, 'the dialog cap is 20,000').toBe(CAP);
      if (assign.now >= CAP) expect.soft(assign.boxEnabled, `${c.title}: admin cannot assign more at the cap`).toBeFalsy();
    }
  });

  test('auction: the fan bid shows in admin with its amount and hold @happy', async ({ page }) => {
    const auction = readState().auction || { title: 'QA-Auction-Hidden-1216 Updated' };
    const row = await adminFanRow(page, 'auctions', auction.title).catch(() => null);
    test.skip(!row, `no bid by ${settings.fanAccount.match} on ${auction.title}`);
    console.log(`Admin bid: ${row._cells.filter(c => !/@/.test(c)).join(' | ')}`);
    expect(toNum(row['Bid Amount'])).toBeGreaterThan(0);
    expect(row['Hold Status']).toMatch(/held|captured|charged|released/i);
    if (auction.slug) {
      await open(page, `${SITE}/auctions/${auction.slug}`);
      const body = await page.locator('main').first().innerText();
      expect.soft(body, 'site auction page shows the same top bid').toContain(`$${toNum(row['Bid Amount']).toFixed(2)}`);
    }
  });

  test('clicking a card on the profile opens its sweep or prize page @happy', async ({ page }) => {
    await open(page, HISTORY);
    const p = await readProfile(page);
    test.skip(!p.cards.length, 'no cards on the entry history tab');
    for (const card of p.cards.slice(0, 4)) {
      await open(page, HISTORY);
      await page.getByText(/available entries/i).first().waitFor({ state: 'visible', timeout: 60000 });
      const link = page.locator('main a').filter({ hasText: card.title }).first();
      const href = await link.getAttribute('href');
      await link.getByText(card.title, { exact: true }).first().click();
      await page.waitForURL(/\/(sweeps|prizes|auctions|pages)\//, { timeout: 30000 });
      await settle(page, 1000);
      // The page heading need not repeat the card text (the quarterly prize page is titled "Win Your $10k
      // Dream Entertainment Experience"), so check the card opened its own link and the page is not a 404.
      if (href) expect.soft(new URL(page.url()).pathname, `${card.title} opens its own page`).toBe(new URL(href, page.url()).pathname);
      await expect.soft(page.getByText(/page not found|404/i).first(), `${card.title} page is not a 404`).toBeHidden();
      console.log(`${card.title} -> ${new URL(page.url()).pathname} (heading: ${(await page.locator('h1').first().innerText().catch(() => '')) || 'none'})`);
    }
  });

  test('Add Entries box refuses bad amounts (nothing is spent) @edge', async ({ page }) => {
    await open(page, HISTORY);
    const p = await readProfile(page);
    const target = p.cards.find(c => c.hasAdd && !c.capped);
    test.skip(!target, 'no card with an Add Entries box');
    const c = cardControls(page, target.title);
    const tries = ['0', '-5', '2.5', String(p.available + 1)];
    for (const bad of tries) {
      await c.box.fill(bad);
      await page.waitForTimeout(300);
      const v = await c.box.inputValue();
      const enabled = await c.add.isEnabled();
      const n = Number(v);
      const fine = !enabled || (Number.isInteger(n) && n >= 1 && n <= p.available);
      expect.soft(fine, `"${bad}" is refused or corrected (box shows "${v}", Add ${enabled ? 'on' : 'off'})`).toBeTruthy();
    }
    await c.box.fill('1');
    if (await c.minus.isVisible().catch(() => false)) {
      await c.minus.click(); await page.waitForTimeout(200);
      expect.soft(Number(await c.box.inputValue()), 'minus cannot go below 1').toBeGreaterThanOrEqual(1);
    }
    const after = await readProfile(page);
    expect(after.available, 'nothing was spent').toBe(p.available);
  });

  test('move available entries into the quarterly prize: profile updates live and in admin @happy', async ({ page }) => {
    test.skip(M.allowEntrySpend === false, 'membership.allowEntrySpend is off in settings.json');
    const qty = Math.max(1, Number(M.spendEntries) || 1);
    await open(page, HISTORY);
    const before = await readProfile(page);
    const card = before.cards.find(c => c.title === PRIZE_TITLE && c.addEnabled) || before.cards.find(c => c.addEnabled && !c.capped);
    test.skip(!card, 'no card that takes entries right now');
    test.skip(before.available < qty, `only ${before.available} available entries`);
    const c = cardControls(page, card.title);
    await c.box.fill(String(qty));
    await c.add.click();
    const confirm = page.locator('[role=dialog]:not([id^="cc-modal"])').getByRole('button', { name: /confirm|yes|add/i }).first();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();

    // Live: the header and the card change without a reload.
    await expect.poll(async () => (await readProfile(page)).available, { timeout: 20000, message: 'available entries drop on screen without a reload' }).toBe(before.available - qty);
    const live = await readProfile(page);
    const liveCard = live.cards.find(x => x.title === card.title);
    expect.soft(liveCard.entries, `${card.title} rises by ${qty} on screen`).toBe(card.entries + qty);
    if (card.title === PRIZE_TITLE) expect.soft(live.quarterly, 'header quarterly entries rise on screen').toBe(before.quarterly + qty);

    // After a reload the numbers stay.
    await open(page, HISTORY);
    const after = await readProfile(page);
    expect(after.available).toBe(before.available - qty);
    expect(after.cards.find(x => x.title === card.title).entries).toBe(card.entries + qty);
    trackRecord({ kind: 'entries', title: `Moved ${qty} entries into ${card.title}`, url: HISTORY });

    // Admin agrees.
    expect.soft(await adminBonusPool(page), 'admin bonus pool dropped too').toBe(after.available);
    if (card.title === PRIZE_TITLE) {
      const gp = await adminFanRow(page, 'grandprizes', PRIZE_TITLE);
      expect.soft(toNum(gp?.['Valid Entries']), 'admin grand prize entries rose too').toBe(after.quarterly);
    }
  });

  test('a sweep at the 20,000 cap takes no more entries @edge', async ({ page }) => {
    await open(page, HISTORY);
    const before = await readProfile(page);
    const card = before.cards.find(c => c.entries >= CAP && c.hasAdd);
    test.skip(!card, 'no sweep at the cap with an Add Entries box');
    const c = cardControls(page, card.title);
    if (!(await c.add.isEnabled())) return;            // blocked up front: good
    test.skip(M.allowEntrySpend === false, 'Add Entries is on at the cap, but allowEntrySpend is off so it was not pressed');
    await c.box.fill('1');
    await c.add.click();
    await page.waitForTimeout(4000);
    await open(page, HISTORY);
    const after = await readProfile(page);
    const a = after.cards.find(x => x.title === card.title);
    expect(a.entries, `${card.title} stays at ${fmt(CAP)}`).toBeLessThanOrEqual(CAP);
    expect(after.available, 'no available entries were taken for a capped sweep').toBe(before.available);
  });

  test('ended sweeps and prizes take no entries @edge', async ({ page }) => {
    await open(page, HISTORY);
    const p = await readProfile(page);
    const ended = p.cards.filter(c => /ended|closed|completed|drawn/i.test(c.status));
    test.skip(!ended.length, 'no ended cards on the entry history tab');
    for (const c of ended) expect.soft(c.addEnabled, `${c.title} (${c.status}) has no working Add Entries`).toBeFalsy();
  });

  test('cancel the membership, then reactivate it @edge', async ({ page }) => {
    test.skip(!M.allowSubscriptionChanges, 'membership.allowSubscriptionChanges is off in settings.json');
    const sub = await readSubscription(page);
    test.skip(!sub || sub.status !== 'ACTIVE', 'no active membership');
    await open(page, HISTORY);
    const before = await readProfile(page);
    await open(page, SUBS);
    let dlg = await openSubscriptionWindow(page, sub);
    await dlg.getByRole('button', { name: /cancel subscription/i }).click();
    const sure = page.locator('[role=dialog]:not([id^="cc-modal"])').or(page.getByRole('alertdialog')).getByRole('button', { name: /yes|confirm|cancel subscription/i }).last();
    if (await sure.isVisible({ timeout: 3000 }).catch(() => false)) await sure.click();
    await settle(page, 2000);
    const cancelled = await readSubscription(page);
    expect(cancelled.status, 'membership shows as cancelled').toMatch(/CANCEL/);
    trackRecord({ kind: 'membership', title: `Cancelled ${sub.tier} membership`, url: SUBS });
    await open(page, PRIZE);
    await selectTier(page, sub.tier);
    await expect.soft(page.getByRole('button', { name: /^subscribe$/i }).last(), 'Subscribe opens up after cancelling').toBeEnabled();

    await open(page, SUBS);
    dlg = await openSubscriptionWindow(page, cancelled);
    const again = dlg.getByRole('button', { name: /reactivate|resume|restart|renew/i }).first();
    expect(await again.isVisible().catch(() => false), 'the window offers a way to reactivate').toBeTruthy();
    await again.click();
    const sure2 = page.locator('[role=dialog]:not([id^="cc-modal"])').getByRole('button', { name: /yes|confirm|reactivate/i }).last();
    if (await sure2.isVisible({ timeout: 3000 }).catch(() => false)) await sure2.click();
    await settle(page, 2000);
    const back = await readSubscription(page);
    expect(back.status, 'membership is active again').toBe('ACTIVE');
    expect(back.tier).toBe(sub.tier);
    trackRecord({ kind: 'membership', title: `Reactivated ${sub.tier} membership`, url: SUBS });
    await open(page, HISTORY);
    const after = await readProfile(page);
    expect.soft(after.available, 'reactivating does not give the signup bonus again').toBe(before.available);
  });

  test('join a membership: cart, checkout, then entries credited as the tier says @happy', async ({ page }) => {
    const sub = await readSubscription(page);
    test.skip(sub && sub.status === 'ACTIVE', 'a membership is already active, so the join flow is blocked (tested above)');
    test.skip(!M.buyTier, 'membership.buyTier is empty in settings.json');
    const tiers = readState().membershipTiers || [];
    const tier = tiers.find(t => !t.tenOnly && t.name.toLowerCase() === M.buyTier.toLowerCase()) || { name: M.buyTier };
    await open(page, HISTORY);
    const before = await readProfile(page);

    await open(page, PRIZE);
    await selectTier(page, tier.name);
    const subscribe = page.getByRole('button', { name: /^subscribe$/i }).last();
    await expect(subscribe).toBeEnabled();
    await subscribe.click();
    // Either straight to checkout, or the cart drawer with the membership in it.
    const goCheckout = page.locator('a, button').filter({ hasText: /proceed to checkout/i }).first();
    await Promise.race([page.waitForURL(/\/cn\/|\/checkouts\//, { timeout: 30000 }), goCheckout.waitFor({ state: 'visible', timeout: 30000 })]).catch(() => {});
    if (!/\/cn\/|\/checkouts\//.test(page.url())) {
      const drawer = await page.locator('body').innerText();
      expect(drawer, 'cart shows the membership').toMatch(new RegExp(esc(tier.name), 'i'));
      if (tier.price) expect(drawer).toContain(`$${tier.price}.00`);
      await goCheckout.click();
    }
    const paid = await payAtCheckout(page, `the ${tier.name} membership`);
    test.skip(!paid, 'Nobody finished the payment in time');
    trackRecord({ kind: 'membership', title: `Joined ${tier.name} membership`, url: SUBS });

    const now = await h.eventually(page, SUBS, async () => (await readSubscription(page))?.status === 'ACTIVE', 'Membership shows as active', 300)
      .then(() => readSubscription(page));
    expect(now.tier.toLowerCase()).toBe(tier.name.toLowerCase());
    await open(page, HISTORY);
    const after = await readProfile(page);
    const gotAvail = after.available - before.available;
    const gotQuarterly = after.quarterly - before.quarterly;
    console.log(`After joining ${tier.name}: available +${gotAvail}, quarterly prize +${gotQuarterly}`);
    if (tier.bonus) {
      expect([tier.bonus, tier.bonus + tier.sweepEntries], `available entries rise by the ${fmt(tier.bonus)} signup bonus`).toContain(gotAvail);
      expect(gotQuarterly, `quarterly prize rises by ${fmt(tier.grandPrize)}`).toBe(tier.grandPrize);
    }
    expect(after.quarterly, 'quarterly entries stay under the cap').toBeLessThanOrEqual(CAP);
  });

  test('the cart takes only one membership @edge', async ({ page }) => {
    const sub = await readSubscription(page);
    test.skip(sub && sub.status === 'ACTIVE', 'Subscribe is blocked while a membership is active');
    await open(page, PRIZE);
    await selectTier(page, M.buyTier || 'Front Row');
    await page.getByRole('button', { name: /^subscribe$/i }).last().click();
    const goCheckout = page.locator('a, button').filter({ hasText: /proceed to checkout/i }).first();
    await goCheckout.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    test.skip(!(await goCheckout.isVisible().catch(() => false)), 'Subscribe went straight to checkout, so there is no cart to test');
    const line = page.locator('div').filter({ hasText: /emergency relief fund|membership/i }).filter({ has: page.locator('button') }).last();
    const plus = line.getByRole('button', { name: /^\+$|increase/i }).first();
    if (await plus.isVisible().catch(() => false)) {
      await plus.click(); await page.waitForTimeout(1500);
      const qtyText = await line.innerText();
      expect.soft(qtyText, 'membership quantity stays at 1').not.toMatch(/\b2\b/);
    }
    // Empty the cart again.
    const remove = line.getByRole('button', { name: /remove|×|delete/i }).first();
    if (await remove.isVisible().catch(() => false)) await remove.click();
  });
});
