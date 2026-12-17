// Checkout: buy the smallest entry package with the staging card from settings.json,
// check the social widget on the thank-you page pays out, then check /profile and admin.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, settings, readState, saveState, trackRecord, open, settle, askPerson, esc } = h;

test.describe.serial('Checkout and bonus entries @checkout', () => {
  test('buy entries with the staging card, widget pays bonus entries @happy', async ({ page, context }) => {
    const card = settings.checkout.testCard || {};
    const haveCard = Boolean(card.number && card.expiry && card.cvc);
    test.skip(settings.headless && !haveCard, 'no test card in settings.json and the browser is hidden, so nobody can type one');
    const sweep = readState().sweep || { slug: 'qa-sweep-public-1216', title: 'QA-Sweep-Public-1216 Updated' };
    await open(page, `${SITE}/sweeps/${sweep.slug}`);
    const donate = page.getByRole('button', { name: /^donate \$10/i }).first();
    await donate.waitFor({ state: 'visible', timeout: 60000 });
    await donate.click();
    // The cart drawer slides in; its checkout control is a link ("Proceed to Checkout now"), not a button.
    const goCheckout = page.locator('a, button, [role=button]').filter({ hasText: /proceed to checkout/i }).first();
    await goCheckout.waitFor({ state: 'visible', timeout: 30000 });
    // The link goes through a chain of Shopify redirects that can take longer than a click's 20 s wait
    // for the page to change, so open its address directly and give the checkout time to load.
    const href = await goCheckout.getAttribute('href').catch(() => null);
    if (href && /^https?:/.test(href)) await page.goto(href, { waitUntil: 'commit', timeout: 90000 });
    else await goCheckout.click({ noWaitAfter: true });
    await page.waitForURL(u => /\/cn\//.test(String(u)) || /customer_authentication/.test(String(u)), { timeout: 90000, waitUntil: 'commit' });
    if (/customer_authentication/.test(page.url())) {
      await page.waitForURL(/\/cn\//, { timeout: 20000, waitUntil: 'commit' }).catch(() => {});
      if (!/\/cn\//.test(page.url())) {
        throw new Error(`Signed-in checkout is broken: "Proceed to Checkout" went through Shopify's customer sign-in and stopped at ` +
          `"${await page.title()}" (${page.url().split('?')[0]}). This is a site bug, not a test problem.`);
      }
    }
    const token = page.url().match(/\/cn\/([^/?]+)/)[1];
    if (!page.url().includes(settings.checkout.checkoutHost) || !page.url().includes('skip_shop_pay')) {
      await page.goto(`https://${settings.checkout.checkoutHost}/checkouts/cn/${token}/en-us?skip_shop_pay=true`);
    }
    await settle(page, 1500);
    // A signed-in fan with a saved address can land on the payment step, where the contact boxes are not shown.
    await page.locator('input[name=email], #email, input[name=firstName], iframe[name^="card-fields-number"], button:has-text("Pay now")').first().waitFor({ state: 'visible', timeout: 60000 });
    const b = settings.checkout.billing;
    const email = page.locator('input[name=email], #email').first();
    if (await email.isVisible().catch(() => false)) await email.fill(settings.checkout.contactEmail);
    const fill = async (sel, v) => { const el = page.locator(sel).first(); if (await el.isVisible().catch(() => false)) await el.fill(v); };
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
    if (haveCard) {
      const cardField = (n, f) => page.frameLocator(`iframe[name^="card-fields-${n}"]`).locator(`input[name="${f}"]`);
      await cardField('number', 'number').fill(card.number);
      await cardField('expiry', 'expiry').fill(card.expiry);
      await cardField('verification_value', 'verification_value').fill(card.cvc);
      if (card.nameOnCard) await cardField('name', 'name').fill(card.nameOnCard).catch(() => {});
      await page.getByRole('button', { name: /pay now|complete order/i }).click();
      await page.waitForURL(/thank[-_]you|orders/, { timeout: 120000, waitUntil: 'commit' });
    } else {
      // No card saved in settings.json: you type the staging card yourself and press Pay now.
      await page.bringToFront();
      const minutes = (settings.personWaitMinutes || 5) * 2;
      askPerson(`Checkout is filled up to the card. In the Chrome window, type your staging test card and press Pay now. Waiting ${minutes} minutes.`);
      const paid = await page.waitForURL(/thank[-_]you|orders/, { timeout: minutes * 60000, waitUntil: 'commit' }).then(() => true).catch(() => false);
      test.skip(!paid, `Nobody finished the payment within ${minutes} minutes`);
    }
    await expect(page.getByText(/thank you/i).first()).toBeVisible();
    const order = (await page.getByText(/confirmation #/i).first().innerText().catch(() => '')).replace(/.*#/, '').trim();
    saveState({ lastOrder: order });
    trackRecord({ kind: 'order', title: `Order ${order || '(number not read)'} for ${sweep.title}`, url: page.url() });

    // Social widget on the thank-you page
    await expect(page.getByText(/earn bonus sweep entries/i)).toBeVisible({ timeout: 30000 });
    let expected = 0;
    for (const a of settings.socialWidget.actions) {
      const btn = page.getByRole('button', { name: new RegExp(`${a.action} \\+${a.entries}`) }).first();
      if (!(await btn.count())) continue;
      const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }).catch(() => null), btn.click()]);
      if (popup) { expect(popup.url()).toContain('test.com'); await popup.close(); }
      expected += a.entries;
      await expect(page.getByText(new RegExp(`you earned ${expected} bonus sweep entries`, 'i'))).toBeVisible();
    }
    saveState({ bonusClicked: expected });
  });

  test('profile shows the donation and bonus entries @happy', async ({ page }) => {
    test.skip(!readState().lastOrder && readState().lastOrder !== '', 'needs a finished checkout from the previous test');
    const sweep = readState().sweep || { title: 'QA-Sweep-Public-1216 Updated' };
    // The profile may still show the sweep's first title for a while (site cache), so accept either.
    const base = sweep.title.replace(/ Updated$/, '');
    const titleRe = new RegExp(esc(base), 'i');
    await h.eventually(page, `${SITE}/profile`, async () => page.getByText(titleRe).first().isVisible(), 'Sweep card on /profile');
    const card = page.locator('div').filter({ hasText: titleRe }).filter({ hasText: /entries/i }).last();
    await expect(card).toBeVisible();
    // The sweep can hold earlier donations from other runs, so the total must be at least this $10.
    const donated = Number(((await card.innerText()).match(/DONATED\s*\$([\d,]+)/i) || [, '0'])[1].replace(/,/g, ''));
    expect(donated, 'the sweep card shows at least the $10 donation').toBeGreaterThanOrEqual(10);
    if (readState().bonusClicked) await expect(card.getByText(/social bonus/i).first()).toBeVisible();
  });

  test('admin entrants: valid entries never pass the cap @edge', async ({ page }) => {
    const sweep = readState().sweep; test.skip(!sweep?.id, 'needs a sweep made in this run');
    await open(page, `${ADMIN}/sweeps/${sweep.id}`);
    const headers = (await page.getByRole('columnheader').allInnerTexts()).map(t => t.trim().toLowerCase());
    const col = name => headers.findIndex(t => t.startsWith(name));
    const row = page.getByRole('row', { name: new RegExp(esc(settings.fanAccount.match)) }).first();
    await expect(row).toBeVisible();
    const cells = await row.getByRole('cell').allInnerTexts();
    const num = name => Number((cells[col(name)] || '0').replace(/[^\d]/g, ''));
    expect(num('valid entries'), 'valid entries stay at or under the cap').toBeLessThanOrEqual(settings.entryCap);
    expect(num('gross entries')).toBe(num('valid entries') + num('invalid entries'));
  });
});
