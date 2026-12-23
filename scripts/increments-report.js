// Turns results/increments/results.json into results/increments/REPORT.md: one line per checklist number,
// then every failure with its auction link, bidder, time, message and screenshots.
// The report names test accounts, so it stays in results/ (git-ignored).
const fs = require('fs');
const path = require('path');
const { FILE, DIR } = require('../tests/evidence');

const TOTAL = 56;
// Items the suite cannot check by itself, and what they need.
const BY_HAND = {
  49: 'needs a fan account with no saved card',
  50: 'needs a look in the Stripe test dashboard',
  51: 'needs bidder B, the Stripe test dashboard and the outbid inbox',
  52: 'needs a fan account whose saved card is the Stripe test card ending 0341',
  55: 'needs the Stripe test dashboard and the winner inbox',
  56: 'needs a look in the Stripe test dashboard'
};
let results = [];
try { results = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { console.log('No results yet. Run: npx playwright test --grep @increments'); process.exit(1); }

const by = new Map(results.map(r => [r.n, r]));
const rows = [];
for (let n = 1; n <= TOTAL; n++) {
  const r = by.get(n) || { n, status: 'not run', screenshots: [] };
  let status = r.status, why = r.reason || '';
  if (status === 'not run' && r.partial?.status === 'pass') status = 'partly';
  if (status === 'not run' && r.partial?.status === 'fail') status = 'fail';
  if (status === 'not run' || status === 'partly') why = BY_HAND[n] || why || 'not run yet';
  rows.push({ ...r, status, why });
}
const count = s => rows.filter(r => r.status === s).length;
const cell = s => String(s || '').replace(/\|/g, '/').replace(/\s+/g, ' ');
const out = [
  '# Bid increments QA report', '',
  `Pass ${count('pass')}, fail ${count('fail')}, partly checked ${count('partly')}, not run ${count('not run')}, of ${TOTAL}.`, '',
  '| # | Result | Check | Auction | Time | Still needed |', '|---|---|---|---|---|---|',
  ...rows.map(r => {
    const src = r.status === 'partly' ? r.partial : r;
    return `| ${r.n} | ${r.status} | ${cell(src.title || r.title)} | ${src.auction || ''} | ${src.at || ''} | ${cell(r.why)} |`;
  }), ''
];
const failures = rows.filter(r => r.status === 'fail');
if (failures.length) out.push('## Failures', '');
for (const r of failures) {
  const f = r.status === 'fail' && r.error ? r : r.partial || r;
  out.push(`### Test ${r.n}: ${f.title}`, '',
    `- Auction: ${f.auction || 'none'}`, ...(r.admin ? [`- Admin: ${r.admin}`] : []), `- Bidder: ${f.bidder || 'none'}`, `- Time: ${f.at}`,
    `- Screenshots: ${f.screenshots.join(', ') || 'none'}`, ...(f.seen ? [`- Seen: ${f.seen}`] : []), '', '```', f.error || '', '```', '');
}
const file = path.join(DIR, 'REPORT.md');
fs.writeFileSync(file, out.join('\n'));
console.log(out.slice(2, 3).join('\n'));
console.log(file);
