// Live status: reads the QA auctions and sweeps from the admin lists (status, availability, leading
// bid, start and end in PT) and saves them for the dashboard's live panel. Changes nothing.
const { test, ADMIN, settings, saveState, open, settle } = require('./helpers');

async function readList(page, kind) {
  await open(page, `${ADMIN}/${kind}`);
  const search = page.getByPlaceholder(/search/i).first();
  if (await search.isVisible().catch(() => false)) { await search.fill(settings.namePrefix); await settle(page, 2000); }
  const headers = (await page.locator('main thead th').allInnerTexts()).map(t => t.trim());
  const rows = [];
  for (const tr of await page.locator('main tbody tr').all()) {
    const cells = (await tr.locator('td').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
    const rec = {}; headers.forEach((hd, i) => { if (hd) rec[hd] = cells[i] || ''; });
    const title = rec[headers.find(x => /title/i.test(x))] || cells[0];
    if (title && title.startsWith(settings.namePrefix)) rows.push({ title, ...rec });
  }
  return rows;
}

test.describe('Live status @live', () => {
  test('read QA auctions and sweeps from admin @live', async ({ page }) => {
    const auctions = await readList(page, 'auctions');
    const sweeps = await readList(page, 'sweeps');
    saveState({ live: { checkedAt: new Date().toISOString(), auctions, sweeps } });
    console.log(`Live status saved: ${auctions.length} QA auctions, ${sweeps.length} QA sweeps`);
  });
});
