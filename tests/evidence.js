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

async function record(testInfo, page) {
  fs.mkdirSync(DIR, { recursive: true });
  const nums = (testInfo.title.match(/^#([\d, ]+)/) || [])[1]?.split(',').map(s => Number(s.trim())).filter(Boolean) || [];
  const failed = testInfo.status !== testInfo.expectedStatus && testInfo.status !== 'skipped';
  const shots = [];
  if (failed) {
    const pages = [['', page], ['-b', ctx.pageB]].filter(([, p]) => p && !p.isClosed());
    for (const [suffix, p] of pages) {
      const file = path.join(DIR, `fail-${nums.join('-')}${suffix}.png`);
      if (await p.screenshot({ path: file, fullPage: true, timeout: 15000 }).then(() => true).catch(() => false)) shots.push(path.basename(file));
    }
  }
  let all = [];
  try { all = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  for (const n of nums) {
    all = all.filter(r => r.n !== n);
    all.push({
      n, title: testInfo.title.replace(/^#[\d, ]+/, '').replace(/@\w+/g, '').trim(),
      status: testInfo.status === 'skipped' ? 'not run' : failed ? 'fail' : 'pass',
      reason: testInfo.annotations.find(a => a.type === 'skip')?.description || null,
      auction: ctx.auction?.slug ? `${settings.siteUrl}/auctions/${ctx.auction.slug}` : null,
      admin: ctx.auction?.id ? `${settings.adminUrl}/auctions/${ctx.auction.id}` : null,
      bidder: ctx.bidder || null, seen: ctx.seen || null, at: ptTime(),
      error: failed ? clean(testInfo.error?.message).slice(0, 1500) : null, screenshots: shots
    });
  }
  all.sort((a, b) => a.n - b.n);
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
}

module.exports = { note, reset, record, FILE, DIR };
