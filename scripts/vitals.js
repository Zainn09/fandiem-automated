// Real-browser speed check: opens fandiem.co pages in a fresh Chrome as phones and desktops on
// different networks and languages, and measures what people actually feel (Google's Core Web Vitals).
// Reads pages only. No sign-in, no forms. Uses the Chromium that `npm run setup` installed.
//
//   node scripts/vitals.js            (all devices, networks and languages)
//   node scripts/vitals.js --quick    (one page, fewer combinations)
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('@playwright/test');
const { settings, ROOT, RUN_FILE } = require('../tests/settings');

const v = (settings.loadTest || {}).vitals || {};
const QUICK = process.argv.includes('--quick');
const site = new URL(String(settings.siteUrl || 'https://fandiem.co').replace('fandiem.com', 'fandiem.co'));
const state = (() => { try { return JSON.parse(fs.readFileSync(RUN_FILE, 'utf8')); } catch { return {}; } })();
const OUT = path.join(ROOT, 'results', 'vitals.json');

// Network speeds as Chrome DevTools defines them (bytes per second).
const NETWORKS = {
  'Wi-Fi': null,
  '4G': { latency: 60, download: 9e6 / 8, upload: 1.5e6 / 8 },
  'Fast 3G': { latency: 150, download: 1.6e6 / 8, upload: 0.75e6 / 8 },
  'Slow 3G': { latency: 400, download: 0.4e6 / 8, upload: 0.4e6 / 8 },
};
const DEVICES = {
  Desktop: { viewport: { width: 1366, height: 768 }, userAgent: undefined, cpu: 1 },
  'iPhone 13': { ...devices['iPhone 13'], cpu: 1 },
  'Pixel 7': { ...devices['Pixel 7'], cpu: 2 },
  'Low-end Android': { ...devices['Moto G4'], cpu: 4 },
};
const COMBOS = v.combos || (QUICK
  ? [['Desktop', 'Wi-Fi'], ['iPhone 13', '4G'], ['Low-end Android', 'Fast 3G']]
  : [['Desktop', 'Wi-Fi'], ['Desktop', '4G'], ['iPhone 13', '4G'], ['Pixel 7', '4G'], ['Pixel 7', 'Fast 3G'], ['Low-end Android', 'Fast 3G'], ['Low-end Android', 'Slow 3G']]);
// Languages and time zones of visitors around the world, checked on a phone on 4G.
const WORLD = v.locales || [
  ['en-US', 'America/New_York'], ['en-GB', 'Europe/London'], ['de-DE', 'Europe/Berlin'], ['pt-BR', 'America/Sao_Paulo'],
  ['ar-SA', 'Asia/Riyadh'], ['hi-IN', 'Asia/Kolkata'], ['ja-JP', 'Asia/Tokyo'], ['en-AU', 'Australia/Sydney'],
];

const pages = ['/'];
const pub = (state.records || []).filter(r => r.public !== false && r.url && /^(sweep|auction)$/.test(r.kind));
for (const kind of ['sweep', 'auction']) { const r = pub.find(x => x.kind === kind); if (r) { try { pages.push(new URL(r.url.replace('fandiem.com', 'fandiem.co')).pathname); } catch {} } }
if (pages.length < 2 && settings.freeEntry?.contestId) pages.push(`/sweeps/${settings.freeEntry.contestId}`);
pages.push(...(v.extraPaths || []));
const PAGES = QUICK ? pages.slice(0, 1) : [...new Set(pages)];

const T = { lcp: [2500, 4000], fcp: [1800, 3000], cls: [0.1, 0.25], ttfb: [800, 1800] };
const rate = (k, x) => x == null ? 'n/a' : x <= T[k][0] ? 'good' : x <= T[k][1] ? 'needs work' : 'poor';

const observer = () => {
  window.__qa = { lcp: 0, cls: 0 };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__qa.lcp = e.renderTime || e.loadTime || e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__qa.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
};

async function measure(browser, { device, network, locale = 'en-US', timezoneId = 'America/New_York', pagePath }) {
  const d = DEVICES[device]; const { cpu, ...ctxOpts } = d;
  const ctx = await browser.newContext({ ...ctxOpts, locale, timezoneId, ignoreHTTPSErrors: false });
  const page = await ctx.newPage();
  const errors = [], failed = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  page.on('requestfailed', r => { const u = r.url(); if (!/google|gtag|analytics|doubleclick|facebook/.test(u)) failed.push(new URL(u).host + ' ' + (r.failure()?.errorText || '')); });
  await page.addInitScript(observer);
  const cdp = await ctx.newCDPSession(page);
  const n = NETWORKS[network];
  if (n) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: n.latency, downloadThroughput: n.download, uploadThroughput: n.upload }); }
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const url = new URL(pagePath, site).toString();
  const row = { page: pagePath, device, network, locale, ok: false };
  const t = Date.now();
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 120000 });
    row.status = res ? res.status() : 0;
    await page.waitForTimeout(n ? 4000 : 2500); // let late images and layout shifts settle
    Object.assign(row, await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const res = performance.getEntriesByType('resource');
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      const imgs = [...document.images].filter(i => i.complete && i.naturalWidth === 0 && i.src && !i.src.startsWith('data:')).length;
      return {
        ttfb: Math.round(nav.responseStart || 0), fcp: fcp ? Math.round(fcp.startTime) : null, lcp: Math.round(window.__qa?.lcp || 0) || null,
        cls: +(window.__qa?.cls || 0).toFixed(3), domReady: Math.round(nav.domContentLoadedEventEnd || 0), loaded: Math.round(nav.loadEventEnd || 0),
        requests: res.length + 1, kb: Math.round((res.reduce((s, r) => s + (r.transferSize || 0), 0) + (nav.transferSize || 0)) / 1024),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 2, brokenImages: imgs,
        dir: document.documentElement.dir || getComputedStyle(document.documentElement).direction, title: document.title.slice(0, 60),
      };
    }));
    row.ok = row.status >= 200 && row.status < 400;
  } catch (e) { row.error = String(e.message).split('\n')[0].slice(0, 160); }
  row.seconds = +((Date.now() - t) / 1000).toFixed(1);
  row.jsErrors = errors.slice(0, 3); row.failedRequests = failed.slice(0, 3);
  row.rating = { lcp: rate('lcp', row.lcp), fcp: rate('fcp', row.fcp), cls: rate('cls', row.cls), ttfb: rate('ttfb', row.ttfb) };
  await ctx.close();
  return row;
}

async function pool(jobs, size, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < jobs.length) { const j = jobs[i++]; out.push(await fn(j)); } })); return out; }

(async () => {
  let browser;
  try { browser = await chromium.launch({ headless: true, channel: settings.browserChannel || 'chrome' }); }
  catch { try { browser = await chromium.launch({ headless: true }); } catch (e) { console.log('Could not start Chrome or Chromium for the speed check. Run "npm run setup" once, then try again.\n' + String(e.message).split('\n')[0]); process.exit(2); } }
  const jobs = [];
  for (const pagePath of PAGES) for (const [device, network] of COMBOS) jobs.push({ group: 'speed', pagePath, device, network });
  for (const [locale, timezoneId] of (QUICK ? WORLD.slice(0, 3) : WORLD)) jobs.push({ group: 'world', pagePath: '/', device: 'iPhone 13', network: '4G', locale, timezoneId });
  console.log(`Browser speed check on ${site.host}: ${jobs.length} page loads (${PAGES.length} pages x ${COMBOS.length} device and network setups, plus ${jobs.filter(j => j.group === 'world').length} languages). Each load starts with an empty cache.\n`);
  const rows = await pool(jobs, Number(v.parallel || 2), async j => {
    const r = await measure(browser, j); r.group = j.group;
    const flag = r.error ? 'ERROR ' + r.error : `LCP ${r.lcp ?? '-'} ms (${r.rating.lcp}) | FCP ${r.fcp ?? '-'} ms | CLS ${r.cls} | first byte ${r.ttfb} ms | ${r.kb} KB, ${r.requests} files${r.overflow ? ' | WIDER THAN SCREEN' : ''}${r.brokenImages ? ` | ${r.brokenImages} broken images` : ''}${r.jsErrors.length ? ` | ${r.jsErrors.length} script errors` : ''}`;
    console.log(`[vitals] ${r.page} | ${r.device} | ${r.network} | ${r.locale} | ${flag}`);
    return r;
  });
  await browser.close();

  // Pass when pages on Wi-Fi and 4G are not "poor", nothing errors, and no page is wider than the phone screen.
  const main = rows.filter(r => r.network === 'Wi-Fi' || r.network === '4G');
  const problems = [];
  for (const r of rows) {
    const where = `${r.page} on ${r.device}, ${r.network}${r.group === 'world' ? ', ' + r.locale : ''}`;
    if (r.error || !r.ok) problems.push(`${where}: did not load (${r.error || r.status})`);
    if (main.includes(r) && Object.values(r.rating).includes('poor')) problems.push(`${where}: ${Object.entries(r.rating).filter(([, x]) => x === 'poor').map(([k]) => k.toUpperCase()).join(', ')} is poor`);
    if (r.overflow) problems.push(`${where}: page is wider than the screen`);
    if (r.brokenImages) problems.push(`${where}: ${r.brokenImages} images did not load`);
    if (r.jsErrors.length) problems.push(`${where}: script error "${r.jsErrors[0]}"`);
  }
  const result = { scenario: 'vitals', finishedAt: new Date().toISOString(), host: site.host, rows, problems: [...new Set(problems)].slice(0, 40), thresholds: T, passed: !problems.length };
  result.verdict = result.passed ? 'PASSED' : 'FAILED';
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  const hist = path.join(ROOT, 'results', 'loadtest-history.json'); let h = []; try { h = JSON.parse(fs.readFileSync(hist, 'utf8')); } catch {}
  const lcps = rows.filter(r => r.lcp).map(r => r.lcp).sort((a, b) => a - b);
  h.unshift({ finishedAt: result.finishedAt, scenario: 'vitals', users: 1, seconds: 0, requests: rows.length, p95: lcps[Math.ceil(lcps.length * 0.95) - 1] || 0, errorPercent: +(rows.filter(r => !r.ok).length / Math.max(1, rows.length) * 100).toFixed(1), verdict: result.verdict, finding: `${problems.length} problems over ${rows.length} page loads` });
  fs.writeFileSync(hist, JSON.stringify(h.slice(0, 30), null, 2));
  console.log(`\nResult: ${result.verdict}`);
  for (const p of result.problems) console.log('  - ' + p);
  console.log('Google rates LCP under 2.5 s good and over 4 s poor; CLS under 0.1 good; first byte under 0.8 s good.');
  process.exit(result.passed ? 0 : 1);
})();
