// Evidence for the bid increments checklist. Every numbered test adds a line to results/increments/results.json:
// test number, result, auction link, bidder, Pacific time, and on a failure the message and screenshots.
// `node scripts/increments-report.js` turns that file into a readable report.
const fs = require('fs');
const path = require('path');
const { ROOT, settings } = require('./settings');

const DIR = path.join(ROOT, 'results/increments');
const FILE = path.join(DIR, 'results.json');
const ptTime = () => new Date().toLocaleString('en-US', { timeZone: settings.timeZone || 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'medium' }) + ' PT';
const clean = s => String(s || '').replace(/\u001b\[[0-9;]*m/g, '');

let ctx = {};
// Call inside a test as soon as they are known: note({ auction, bidder, seen, page }).
function note(patch) { ctx = { ...ctx, ...patch }; }
function reset() { ctx = {}; }

// A screenshot taken in the middle of a test, for a problem that is gone from the screen by the end.
async function shoot(page, name) {
  fs.mkdirSync(DIR, { recursive: true });
  const ok = await page.screenshot({ path: path.join(DIR, `${name}.png`), timeout: 15000 }).then(() => true).catch(() => false);
  if (ok) ctx.shots = [...(ctx.shots || []), `${name}.png`];
}

async function record(testInfo, page) {
  fs.mkdirSync(DIR, { recursive: true });
  const nums = (testInfo.title.match(/^#([\d, ]+)/) || [])[1]?.split(',').map(s => Number(s.trim())).filter(Boolean) || [];
  const failed = testInfo.status !== testInfo.expectedStatus && testInfo.status !== 'skipped';
  const shots = failed ? [...(ctx.shots || [])] : [];
  if (failed) {
    const pages = [['', page], ['-b', ctx.pageB]].filter(([, p]) => p && !p.isClosed());
    for (const [suffix, p] of pages) {
      const file = path.join(DIR, `fail-${nums.join('-') || testInfo.title.replace(/\W+/g, '-').slice(0, 40)}${suffix}.png`);
      if (await p.screenshot({ path: file, fullPage: true, timeout: 15000 }).then(() => true).catch(() => false)) shots.push(path.basename(file));
    }
  }
  let all = [];
  try { all = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  for (const n of nums) {
    const partial = all.find(r => r.n === n)?.partial;
    all = all.filter(r => r.n !== n);
    all.push({
      ...(partial && { partial }),
      n, title: testInfo.title.replace(/^#[\d, ]+/, '').replace(/@\w+/g, '').trim(),
      status: testInfo.status === 'skipped' ? 'not run' : failed ? 'fail' : 'pass',
      reason: testInfo.annotations.find(a => a.type === 'skip')?.description || null,
      auction: ctx.auction?.slug ? `${settings.siteUrl}/auctions/${ctx.auction.slug}` : null,
      admin: ctx.auction?.id ? `${settings.adminUrl}/auctions/${ctx.auction.id}` : null,
      bidder: ctx.bidder || null, seen: ctx.seen || null, at: ptTime(),
      error: failed ? clean(testInfo.errors.map(e => e.message).join('\n\n')).slice(0, 1500) : null, screenshots: shots
    });
  }
  // "(part of #24, 25)" in a title: one bidder can only check part of that item. Kept beside its main result.
  const parts = (testInfo.title.match(/\(part of #([\d, ]+)\)/) || [])[1]?.split(',').map(s => Number(s.trim())).filter(Boolean) || [];
  for (const n of parts) {
    let r = all.find(x => x.n === n);
    if (!r) all.push(r = { n, title: '', status: 'not run', screenshots: [] });
    r.partial = {
      title: testInfo.title.replace(/\(part of.*/, '').trim(), status: testInfo.status === 'skipped' ? 'not run' : failed ? 'fail' : 'pass',
      auction: ctx.auction?.slug ? `${settings.siteUrl}/auctions/${ctx.auction.slug}` : null, bidder: ctx.bidder || null,
      seen: ctx.seen || null, at: ptTime(), error: failed ? clean(testInfo.errors.map(e => e.message).join('\n\n')).slice(0, 1500) : null, screenshots: shots
    };
  }
  all.sort((a, b) => a.n - b.n);
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
}

module.exports = { note, reset, shoot, record, FILE, DIR };
