// Checkout: buy the smallest entry package with the staging card from settings.json,
// check the social widget on the thank-you page pays out, then check /profile and admin.
const h = require('./helpers');
const { test, expect, ADMIN, SITE, settings, readState, saveState } = h;

test.describe.serial('Checkout and bonus entries @checkout', () => {
  test('buy entries with the staging card, widget pays bonus entries @happy', async ({ page, context }) => {
    const card = settings.checkout.testCard;
    test.skip(!card.number || !card.expiry || !card.cvc, 'fill checkout.testCard in config/settings.json to run checkout');
    const sweep = readState().sweep || { slug: 'qa-sweep-public-1216', title: 'QA-Sweep-Public-1216 Updated' };
    await page.goto(`${SITE}/sweeps/${sweep.slug}`);
    await page.getByRole('button', { name: /^donate \$10/i }).first().click();
    await page.getByRole('button', { name: /proceed to checkout/i }).click();
    await page.waitForURL(/\/cn\//, { timeout: 60000 });
    const token = page.url().match(/\/cn\/([^/?]+)/)[1];
    if (!page.url().includes(settings.checkout.checkoutHost) || !page.url().includes('skip_shop_pay')) {
      await page.goto(`https://${settings.checkout.checkoutHost}/checkouts/cn/${token}/en-us?skip_shop_pay=true`);
    }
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
    const cardField = (n, f) => page.frameLocator(`iframe[name^="card-fields-${n}"]`).locator(`input[name="${f}"]`);
    await cardField('number', 'number').fill(card.number);
    await cardField('expiry', 'expiry').fill(card.expiry);
    await cardField('verification_value', 'verification_value').fill(card.cvc);
    if (card.nameOnCard) await cardField('name', 'name').fill(card.nameOnCard).catch(() => {});
    await page.getByRole('button', { name: /pay now|complete order/i }).click();
    await page.waitForURL(/thank[-_]you|orders/, { timeout: 120000 });
    await expect(page.getByText(/thank you/i).first()).toBeVisible();
    const order = (await page.getByText(/confirmation #/i).first().innerText().catch(() => '')).replace(/.*#/, '').trim();
    saveState({ lastOrder: order });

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
    const sweep = readState().sweep || { title: 'QA-Sweep-Public-1216 Updated' };
    await page.goto(`${SITE}/profile`);
    const card = page.locator('div', { hasText: sweep.title }).filter({ hasText: /entries/i }).last();
    await expect(card).toBeVisible();
    if (readState().bonusClicked) await expect(card.getByText(/social bonus/i)).toBeVisible();
  });

  test('admin entrants: valid entries never pass the cap @edge', async ({ page }) => {
    const sweep = readState().sweep; test.skip(!sweep?.id, 'needs a sweep made in this run');
    await page.goto(`${ADMIN}/sweeps/${sweep.id}`);
    const headers = (await page.getByRole('columnheader').allInnerTexts()).map(t => t.trim().toLowerCase());
    const col = name => headers.findIndex(t => t.startsWith(name));
    const row = page.getByRole('row', { name: new RegExp(settings.fanAccount.displayName) }).first();
    await expect(row).toBeVisible();
    const cells = await row.getByRole('cell').allInnerTexts();
    const num = name => Number((cells[col(name)] || '0').replace(/[^\d]/g, ''));
    expect(num('valid entries'), 'valid entries stay at or under the cap').toBeLessThanOrEqual(settings.entryCap);
    expect(num('gross entries')).toBe(num('valid entries') + num('invalid entries'));
  });
});
