// Load test for the public fandiem.co pages (Shopify Hydrogen behind Cloudflare).
// GET and HEAD requests only, to pages anyone can open: no sign-in, no bids, no orders, no forms.
//
//   node scripts/loadtest.js --scenario load --users 20 --seconds 120
//
// Scenarios
//   smoke  2 people for 30 s, a quick health check
//   load   ramp up to N people and hold, the normal busy day
//   stress step up (5, 10, 20, 40 ...) until pages get slow or fail; reports the breaking point
//   spike  calm, then a sudden jump to N people, then calm again; reports errors and recovery time
//   soak   N people for a long time (default 30 min); reports whether pages get slower over time
//   rush   many people refreshing one live auction page, like the final minutes of an auction
//   edge   worldwide edge cases: languages, devices, cold cache, bad links, redirects, bursts
//
// Every visitor gets a device and a language from around the world, and a share of visits skip the cache
// (cold) or load the whole page with its images and scripts (first visit). Needs nothing extra: Node 18+.
const fs = require('fs');
const path = require('path');
const { settings, ROOT, RUN_FILE } = require('../tests/settings');

const lt = settings.loadTest || {};
const argv = process.argv.slice(2);
const argS = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const argN = (n, d) => { const v = Number(argS(n, NaN)); return Number.isFinite(v) ? v : d; };

const SCENARIO = String(argS('scenario', 'load')).toLowerCase();
const MAX = Math.max(1, Number(lt.maxUsers || 100));
const USERS = Math.min(MAX, Math.max(1, Math.round(argN('users', lt.users || 10))));
const SECONDS = Math.min(4 * 3600, Math.max(10, Math.round(argN('seconds', lt.durationSeconds || 60))));
const THINK = Math.max(200, Number(lt.thinkTimeMs ?? 1500));
const P95 = Number(lt.targets?.p95Ms ?? 3000);
const ERRPCT = Number(lt.targets?.errorPercent ?? 1);
const COLD = Math.min(1, Math.max(0, Number(argN('cold', lt.coldCachePercent ?? 20)) / 100));
const FULL = Math.min(1, Math.max(0, Number(argN('full', lt.fullPagePercent ?? 15)) / 100));
const OUT = path.join(ROOT, 'results', 'loadtest.json');
const HIST = path.join(ROOT, 'results', 'loadtest-history.json');
const UA_TAG = 'QA-LoadTest';
const EXPECTED = Number(lt.targets?.expectedPeople ?? 50); // stress passes if pages hold up for this many people at once

const site = new URL(String(settings.siteUrl || 'https://fandiem.co').replace('fandiem.com', 'fandiem.co'));
const apiBase = new URL(String(settings.adminUrl || 'https://partners.fandiem.co/admin')).origin;
const state = (() => { try { return JSON.parse(fs.readFileSync(RUN_FILE, 'utf8')); } catch { return {}; } })();
const ASSET_HOSTS = new Set([site.host, 'cdn.shopify.com']);

// Visitors from around the world. Each simulated person keeps one device and one language.
const LOCALES = lt.locales || ['en-US', 'en-GB', 'es-ES', 'pt-BR', 'fr-FR', 'de-DE', 'it-IT', 'ar-SA', 'tr-TR', 'ru-RU', 'hi-IN', 'ur-PK', 'id-ID', 'ja-JP', 'ko-KR', 'zh-CN', 'en-AU', 'en-CA'];
const DEVICES = {
  'Desktop Chrome': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ${UA_TAG}`,
  'Mac Safari': `Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15 ${UA_TAG}`,
  'iPhone Safari': `Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 ${UA_TAG}`,
  'Android Chrome': `Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 ${UA_TAG}`,
  'Samsung Internet': `Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36 ${UA_TAG}`,
};
const DEVICE_NAMES = Object.keys(DEVICES);
const DEVICE_WEIGHTS = [30, 10, 30, 25, 5];

// Pages: home, listings, and the public QA pages the tests made.
const pagePaths = new Set(['/', '/headliners', '/headliners?sortBy=new', ...(lt.extraPaths || [])]);
const auctions = [];
for (const r of state.records || []) {
  if (!r.url || r.public === false || !/^(sweep|auction|headliner|talent|charity)$/.test(r.kind)) continue;
  try { const u = new URL(r.url.replace('fandiem.com', 'fandiem.co')); if (u.host !== site.host) continue; if (pagePaths.size < 12) pagePaths.add(u.pathname + u.search); if (r.kind === 'auction') auctions.push(u.pathname); } catch {}
}
if (settings.freeEntry?.contestId) pagePaths.add(`/sweeps/${settings.freeEntry.contestId}`);
const PAGES = [...pagePaths];
const API = (lt.apiPaths || ['/api/public/geo-names/get-countries']).map(p => apiBase + p);
const RUSH = argS('url', lt.rushPath || auctions[0] || PAGES.find(p => p.startsWith('/auctions/')) || PAGES[0]);

// ---------- measuring ----------
const t0 = Date.now();
const samples = [];
let stopReason = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pick = (a, w) => { if (!w) return a[Math.floor(Math.random() * a.length)]; let x = Math.random() * w.reduce((s, v) => s + v, 0); for (let i = 0; i < a.length; i++) { x -= w[i]; if (x <= 0) return a[i]; } return a[a.length - 1]; };
const pct = (arr, p) => { if (!arr.length) return 0; const s = Float64Array.from(arr).sort(); return Math.round(s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]); };
const okStatus = s => s >= 200 && s < 400;
const shortKey = k => { k = String(k).replace(/\d{6,}(-\d+)?/g, '*'); try { k = decodeURIComponent(k); } catch {} return k.length > 70 ? k.slice(0, 67) + '...' : k; };

async function request(url, { kind = 'page', person = {}, method = 'GET', cold = false, key, expect, redirect = 'follow' } = {}) {
  const u = new URL(url, site);
  if (cold) u.searchParams.set('_qa', Math.random().toString(36).slice(2));
  const start = performance.now();
  let status = 0, bytes = 0, ttfb = 0, err = '', cache = '', html = '', location = '', enc = '';
  try {
    const res = await fetch(u, {
      method, redirect,
      headers: { 'User-Agent': person.ua || DEVICES['Desktop Chrome'], 'Accept-Language': person.locale ? `${person.locale},${person.locale.split('-')[0]};q=0.9,en;q=0.5` : 'en-US', Accept: kind === 'api' ? 'application/json' : kind === 'asset' ? '*/*' : 'text/html,application/xhtml+xml', 'Accept-Encoding': 'br, gzip' },
      signal: AbortSignal.timeout(30000),
    });
    ttfb = performance.now() - start;
    status = res.status;
    location = res.headers.get('location') || '';
    enc = res.headers.get('content-encoding') || '';
    for (const [k, v] of res.headers) if (/cache/i.test(k) && !/control/i.test(k)) { cache = `${k}: ${v}`; break; }
    if (method === 'HEAD') { bytes = 0; } else if (kind === 'page' && okStatus(status)) { html = await res.text(); bytes = Buffer.byteLength(html); } else { bytes = (await res.arrayBuffer()).byteLength; }
  } catch (e) { err = e.name === 'TimeoutError' ? 'timeout (30s)' : (e.cause?.code || e.message || 'network error'); }
  const ms = performance.now() - start;
  const ok = expect ? expect(status) : okStatus(status);
  const s = { t: Date.now() - t0, kind, key: shortKey(key || (u.host === site.host ? u.pathname + (u.search && !cold ? u.search : '') : u.host + u.pathname)), status, ms: Math.round(ms), ttfb: Math.round(ttfb), bytes, err, ok: ok && !err, cold, locale: person.locale || '', device: person.device || '', cache, enc };
  samples.push(s);
  return { ...s, html, location };
}

// A first visit loads the page plus its images, styles and scripts from fandiem.co and Shopify's CDN, six at a time.
async function fullVisit(path, person, cold) {
  const first = await request(path, { person, cold });
  if (!first.html) return;
  const assets = [...new Set([...first.html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png|jpe?g|webp|avif|svg|woff2?)(?:\?[^"]*)?)"/gi)].map(m => { try { return new URL(m[1].replace(/&amp;/g, '&'), site).toString(); } catch { return ''; } }).filter(u => u && ASSET_HOSTS.has(new URL(u).host)))].slice(0, 40);
  for (let i = 0; i < assets.length; i += 6) await Promise.all(assets.slice(i, i + 6).map(a => request(a, { kind: 'asset', person, key: 'assets' })));
}

// ---------- the crowd ----------
let targetAt = () => USERS;
let thinkMs = THINK;
let pathPicker = () => pick(PAGES);
let apiShare = 0.1;

async function person(i) {
  const device = pick(DEVICE_NAMES, DEVICE_WEIGHTS);
  const p = { device, ua: DEVICES[device], locale: LOCALES[i % LOCALES.length] };
  await sleep(Math.random() * 1000);
  while (!stopReason && Date.now() < deadline) {
    if (i >= targetAt(Date.now() - t0)) { await sleep(400); continue; }
    if (API.length && Math.random() < apiShare) await request(pick(API), { kind: 'api', person: p });
    else if (Math.random() < FULL) await fullVisit(pathPicker(), p, Math.random() < COLD);
    else await request(pathPicker(), { person: p, cold: Math.random() < COLD });
    await sleep(thinkMs * (0.5 + Math.random()));
  }
}

// Stages: the number of people rises or falls in a straight line to `to` over `s` seconds.
function plan(stages) {
  let acc = 0, from = 0; const marks = [];
  for (const st of stages) { marks.push({ start: acc, end: acc + st.s, from, to: st.to, name: st.name }); acc += st.s; from = st.to; }
  return { total: acc, marks, at: ms => { const s = ms / 1000; const m = marks.find(x => s < x.end) || marks[marks.length - 1]; if (!m) return 0; const f = m.end > m.start ? Math.min(1, (s - m.start) / (m.end - m.start)) : 1; return Math.round(m.from + (m.to - m.from) * f); }, stageAt: ms => (marks.find(x => ms / 1000 < x.end) || marks[marks.length - 1])?.name || '' };
}

let deadline = t0 + SECONDS * 1000;
let schedule = null;

function win(fromMs, toMs, kind = 'page') { const a = samples.filter(s => s.t >= fromMs && s.t < toMs && (!kind || s.kind === kind)); return { n: a.length, p95: pct(a.map(s => s.ms), 95), p50: pct(a.map(s => s.ms), 50), err: a.length ? a.filter(s => !s.ok).length / a.length * 100 : 0 }; }

// Timeline in 5 s buckets for the dashboard chart.
function timeline() {
  const out = []; const end = Date.now() - t0;
  for (let b = 0; b < end; b += 5000) { const a = samples.filter(s => s.t >= b && s.t < b + 5000); const pages = a.filter(s => s.kind === 'page'); out.push({ t: b / 1000, users: schedule ? schedule.at(b + 2500) : USERS, rps: +(a.length / 5).toFixed(2), p95: pct(pages.map(s => s.ms), 95), p50: pct(pages.map(s => s.ms), 50), errors: a.filter(s => !s.ok).length, stage: schedule ? schedule.stageAt(b + 2500) : '' }); }
  return out;
}

let lastLine = 0;
function progress() {
  const el = Date.now() - t0; const w = win(el - 10000, el, null); const errs = samples.filter(s => !s.ok).length;
  const users = schedule ? schedule.at(el) : USERS;
  console.log(`[load] ${Math.round(el / 1000)}s of ${Math.round((deadline - t0) / 1000)}s | ${users} users | ${samples.length} requests | ${(w.n / 10).toFixed(1)} req/s | p95 ${w.p95} ms | errors ${errs}${schedule ? ' | ' + schedule.stageAt(el) : ''}`);
  // Safety stops. 429 = the site is limiting us. 403 = Cloudflare is challenging us as a bot.
  const recent = samples.filter(s => s.t > el - 30000);
  const limited = recent.filter(s => s.status === 429 || s.status === 403).length;
  if (lt.stopOnRateLimit !== false && limited >= 5) stopReason = `The site started refusing requests (${limited} answers of 429 or 403 in 30 s, which usually means Cloudflare or Shopify took the traffic for a bot), so the test stopped early to keep your address from being blocked.`;
  if (recent.length >= 30 && recent.filter(s => !s.ok).length / recent.length > 0.3 && SCENARIO !== 'stress') stopReason = 'More than 30% of requests failed in the last 30 s, so the test stopped early.';
}

// ---------- edge cases ----------
async function edgeCases() {
  const checks = [];
  const check = async (name, why, fn) => {
    const t = Date.now(); let ok = false, detail = '';
    try { const r = await fn(); ok = r.ok; detail = r.detail; } catch (e) { detail = 'error: ' + e.message; }
    checks.push({ name, why, ok, detail, seconds: +((Date.now() - t) / 1000).toFixed(1) });
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}: ${detail}`);
  };
  const people = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const home = '/';
  const stats = a => `${a.length} requests, ${a.filter(s => s.ok).length} ok, p95 ${pct(a.map(s => s.ms), 95)} ms`;

  await check('Every language gets the page', 'Visitors worldwide send their own language; none should get an error or an empty page.', async () => {
    const r = await Promise.all(LOCALES.map(locale => request(home, { person: { locale, ua: DEVICES['Desktop Chrome'], device: 'Desktop Chrome' } })));
    const bad = r.filter(x => !x.ok || x.bytes < 5000).map(x => `${x.locale} ${x.status || x.err}`);
    return { ok: !bad.length, detail: bad.length ? 'failed: ' + bad.join(', ') : `${r.length} languages, all 200, p95 ${pct(r.map(x => x.ms), 95)} ms` };
  });
  await check('Every device gets the page', 'Phones, tablets and desktops send different browser names.', async () => {
    const r = await Promise.all(DEVICE_NAMES.map(device => request(home, { person: { device, ua: DEVICES[device], locale: 'en-US' } })));
    const bad = r.filter(x => !x.ok).map(x => `${x.device} ${x.status || x.err}`);
    return { ok: !bad.length, detail: bad.length ? 'failed: ' + bad.join(', ') : `${r.length} devices, all 200` };
  });
  await check('Pages are compressed', 'Compressed pages load much faster on slow mobile networks.', async () => {
    const r = await Promise.all(PAGES.slice(0, 5).map(p => request(p)));
    const bad = r.filter(x => x.ok && !/br|gzip/.test(x.enc)).map(x => x.key);
    return { ok: !bad.length, detail: bad.length ? 'not compressed: ' + bad.join(', ') : `all compressed (${[...new Set(r.map(x => x.enc))].join(', ')})` };
  });
  await check('Cold cache versus warm cache', 'A visitor in a new region often misses the cache; the page still has to come back in time.', async () => {
    const warm = [], cold = [];
    for (let i = 0; i < 8; i++) { warm.push(await request(home)); cold.push(await request(home, { cold: true })); }
    const w = pct(warm.map(s => s.ms), 95), c = pct(cold.map(s => s.ms), 95);
    return { ok: cold.every(s => s.ok) && c <= P95 * 1.5, detail: `warm p95 ${w} ms, cold p95 ${c} ms (limit ${Math.round(P95 * 1.5)} ms)` };
  });
  await check('Missing sweep shows a not-found page', 'A wrong or old link should give a quick 404, never a server error.', async () => {
    const r = await people(10, i => request(`/sweeps/qa-does-not-exist-${Date.now()}-${i}`, { expect: s => s === 404 || s === 200 || (s >= 300 && s < 400) }));
    const codes = [...new Set(r.map(x => x.status || x.err))];
    return { ok: r.every(x => x.status && x.status < 500), detail: `answers: ${codes.join(', ')}, p95 ${pct(r.map(x => x.ms), 95)} ms` };
  });
  await check('Missing auction and headliner links', 'Same check for auctions, headliners and partners.', async () => {
    const r = await Promise.all(['/auctions/', '/headliners/', '/partners/', '/nonprofits/'].map(p => request(p + 'qa-missing-' + Date.now(), { expect: s => s > 0 && s < 500 })));
    return { ok: r.every(x => x.ok), detail: r.map(x => `${x.key.split('/')[1]} ${x.status || x.err}`).join(', ') };
  });
  await check('Free entry page with a bad contest id', 'People paste broken links; the form page should not crash.', async () => {
    const r = await Promise.all(['', 'qa-missing', '%27%22%3C%3E', 'x'.repeat(300)].map(id => request(`/pages/enterwithoutdonating?contestId=${id}`, { expect: s => s > 0 && s < 500 })));
    return { ok: r.every(x => x.ok), detail: r.map(x => x.status || x.err).join(', ') };
  });
  await check('Links with accents, other scripts and long queries', 'Shared links from other countries can carry non-English text.', async () => {
    const r = await Promise.all(['/sweeps/caf%C3%A9-%E6%B8%AC%E8%A9%A6', '/headliners?sortBy=' + encodeURIComponent('новый'), '/?utm_source=' + 'a'.repeat(1500), '/?q=%F0%9F%8E%89'].map(p => request(p, { expect: s => s > 0 && s < 500 })));
    return { ok: r.every(x => x.ok), detail: r.map(x => x.status || x.err).join(', ') };
  });
  await check('No links point to the live fandiem.com site', 'Staging pages that link to fandiem.com send testers to the live site by mistake. Only reads the pages; fandiem.com itself is never loaded.', async () => {
    const r = await Promise.all(PAGES.slice(0, 6).map(p => request(p)));
    const hits = r.filter(x => /https?:\/\/(www\.)?fandiem\.com/i.test(x.html)).map(x => `${x.key} (${(x.html.match(/https?:\/\/(www\.)?fandiem\.com[^"' <]*/gi) || []).length} links)`);
    return { ok: !hits.length, detail: hits.length ? 'found on ' + hits.join(', ') : `${r.length} pages checked, none link to fandiem.com` };
  });
  await check('HEAD requests', 'Link previews (WhatsApp, Slack, social apps) often check pages with HEAD.', async () => {
    const r = await Promise.all(PAGES.slice(0, 4).map(p => request(p, { method: 'HEAD', expect: s => s > 0 && s < 500 })));
    return { ok: r.every(x => x.ok), detail: r.map(x => x.status || x.err).join(', ') };
  });
  await check('Burst: 30 people open the same new page at once', 'When a sweep is shared, many people arrive in the same second before the cache is warm.', async () => {
    const tag = Math.random().toString(36).slice(2);
    const r = await people(30, () => request(`/?_qa=${tag}`, { key: '/ (burst)' }));
    return { ok: r.every(x => x.ok) && pct(r.map(x => x.ms), 95) <= P95 * 2, detail: stats(r) };
  });
  await check('Public API holds up', 'The site calls partners.fandiem.co for live data such as countries.', async () => {
    if (!API.length) return { ok: true, detail: 'no API paths set' };
    const r = await people(20, i => request(API[i % API.length], { kind: 'api' }));
    return { ok: r.every(x => x.ok) && pct(r.map(x => x.ms), 95) <= P95, detail: stats(r) };
  });
  await check('First visit page weight', 'Big pages are slow on mobile data in many countries.', async () => {
    const before = samples.length; await fullVisit('/', { device: 'Android Chrome', ua: DEVICES['Android Chrome'], locale: 'hi-IN' }, false);
    const a = samples.slice(before); const mb = a.reduce((s, x) => s + x.bytes, 0) / 1e6; const limit = Number(lt.targets?.pageWeightMb ?? 5);
    return { ok: mb <= limit && a.every(x => x.ok), detail: `${a.length} files, ${mb.toFixed(2)} MB (limit ${limit} MB)${a.some(x => !x.ok) ? ', some files failed' : ''}` };
  });
  return checks;
}

// ---------- run ----------
(async () => {
  console.log(`Load test "${SCENARIO}" on ${site.host}. GET and HEAD only, public pages only, nothing is created.`);
  console.log(`Pages: ${PAGES.join('  ')}`);
  if (API.length) console.log(`Public API: ${API.map(a => a.replace(/^https:\/\//, '')).join('  ')}`);
  console.log(`Visitors: ${LOCALES.length} languages, ${DEVICE_NAMES.length} devices. ${Math.round(COLD * 100)}% of visits skip the cache, ${Math.round(FULL * 100)}% load every image and script.`);
  console.log(`Targets: 95% of pages under ${P95} ms, under ${ERRPCT}% errors.\n`);
  const stop = () => { stopReason = stopReason || 'Stopped from the dashboard.'; };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);

  const result = { scenario: SCENARIO, host: site.host, startedAt: new Date(t0).toISOString(), users: USERS, seconds: SECONDS, targets: { p95Ms: P95, errorPercent: ERRPCT } };
  let peak = USERS;

  if (SCENARIO === 'edge') {
    result.checks = await edgeCases();
    result.passed = result.checks.every(c => c.ok);
  } else {
    const ramp = Math.min(30, Math.round(SECONDS / 4));
    let stages;
    if (SCENARIO === 'smoke') stages = [{ to: Math.min(2, USERS), s: 5, name: 'ramp' }, { to: Math.min(2, USERS), s: 25, name: 'hold' }];
    else if (SCENARIO === 'stress') {
      stages = []; const step = Math.max(20, Number(lt.stressStepSeconds || 45));
      for (let u = Math.min(5, USERS); ; u = Math.min(USERS, u * 2)) { stages.push({ to: u, s: 10, name: `${u} people` }, { to: u, s: step, name: `${u} people` }); if (u >= USERS) break; }
    } else if (SCENARIO === 'spike') {
      const base = Math.max(1, Math.round(USERS / 10)); const hold = Math.max(30, Math.round(SECONDS / 3));
      stages = [{ to: base, s: 10, name: 'calm' }, { to: base, s: 30, name: 'calm' }, { to: USERS, s: 5, name: 'spike' }, { to: USERS, s: hold, name: 'spike' }, { to: base, s: 5, name: 'after' }, { to: base, s: 60, name: 'after' }];
    } else if (SCENARIO === 'soak') {
      const secs = argN('seconds', Number(lt.soakMinutes || 30) * 60);
      stages = [{ to: USERS, s: 60, name: 'ramp' }, { to: USERS, s: Math.max(120, secs), name: 'soak' }];
    } else if (SCENARIO === 'rush') {
      pathPicker = () => (Math.random() < 0.85 ? RUSH : pick(PAGES)); thinkMs = Math.max(500, Number(lt.rushRefreshMs || 3000)); apiShare = 0.05;
      console.log(`Rush page: ${RUSH} (85% of visits, refreshed about every ${thinkMs / 1000} s)`);
      stages = [{ to: USERS, s: ramp, name: 'arriving' }, { to: USERS, s: Math.max(20, SECONDS - ramp), name: 'final minutes' }];
    } else stages = [{ to: USERS, s: ramp, name: 'ramp' }, { to: USERS, s: Math.max(10, SECONDS - ramp), name: 'hold' }];
    schedule = plan(stages); targetAt = schedule.at; deadline = t0 + schedule.total * 1000;
    peak = Math.max(...stages.map(s => s.to));
    result.seconds = schedule.total; result.users = peak;
    const timer = setInterval(progress, 5000);
    // Stress stops itself once a step breaks the targets.
    let breakAt = null;
    const stressTimer = SCENARIO === 'stress' && setInterval(() => {
      const el = Date.now() - t0; const m = schedule.marks.find(x => el / 1000 >= x.start && el / 1000 < x.end);
      if (!m || m.from !== m.to || el / 1000 - m.start < 15) return;
      const w = win(m.start * 1000 + 5000, el);
      if (w.n >= 20 && (w.p95 > P95 || w.err > ERRPCT)) { breakAt = { users: m.to, p95: w.p95, errorPercent: +w.err.toFixed(2) }; stopReason = stopReason || `Pages broke the targets at ${m.to} people (p95 ${w.p95} ms, ${w.err.toFixed(1)}% errors), so the stress test stopped there.`; }
    }, 2500);
    await Promise.all(Array.from({ length: peak }, (_, i) => person(i)));
    clearInterval(timer); if (stressTimer) clearInterval(stressTimer); progress();

    // Scenario-specific findings.
    if (SCENARIO === 'stress') {
      const steps = schedule.marks.filter(m => m.from === m.to).map(m => { const w = win(m.start * 1000 + 5000, m.end * 1000); return { users: m.to, requests: w.n, p50: w.p50, p95: w.p95, errorPercent: +w.err.toFixed(2), ok: w.n > 0 && w.p95 <= P95 && w.err <= ERRPCT }; }).filter(s => s.requests);
      const good = steps.filter(s => s.ok).map(s => s.users);
      result.steps = steps; result.breakingPoint = breakAt; result.holdsUpTo = good.length ? Math.max(...good) : 0;
      result.finding = breakAt ? `Pages stay within targets up to ${result.holdsUpTo} people at once and break at ${breakAt.users}.` : `Pages stayed within targets all the way to ${result.holdsUpTo} people, the most this run allowed.`;
      if (stopReason && breakAt) stopReason = '';
    }
    if (SCENARIO === 'spike') {
      const m = schedule.marks; const calm = win(m[1].start * 1000, m[1].end * 1000); const sp = win(m[3].start * 1000, m[3].end * 1000);
      let recovery = null;
      for (let s = m[5].start; s < m[5].end - 5; s += 5) { const w = win(s * 1000, (s + 10) * 1000); if (w.n && w.p95 <= Math.max(calm.p95 * 1.3, calm.p95 + 300) && w.err <= ERRPCT) { recovery = s - m[4].start; break; } }
      result.spike = { calmP95: calm.p95, spikeP95: sp.p95, spikeErrorPercent: +sp.err.toFixed(2), recoverySeconds: recovery };
      result.finding = `During the jump to ${peak} people pages took ${sp.p95} ms (p95) against ${calm.p95} ms when calm, with ${sp.err.toFixed(1)}% errors. ${recovery == null ? 'Pages had not recovered by the end.' : `Back to normal ${recovery} s after the crowd left.`}`;
    }
    if (SCENARIO === 'soak') {
      const end = Date.now() - t0; const span = Math.min(300000, (end - 60000) / 3);
      const first = win(60000, 60000 + span), last = win(end - span, end);
      result.soak = { firstP95: first.p95, lastP95: last.p95, drift: first.p95 ? +(last.p95 / first.p95).toFixed(2) : null };
      result.finding = `Pages took ${first.p95} ms (p95) at the start and ${last.p95} ms at the end of the soak.`;
    }
  }

  // Totals and breakdowns.
  const pages = samples.filter(s => s.kind === 'page'); const ms = pages.map(s => s.ms); const errs = samples.filter(s => !s.ok);
  const secs = Math.max(1, (Date.now() - t0) / 1000);
  const statuses = {}; for (const s of samples) { const k = s.err || String(s.status); statuses[k] = (statuses[k] || 0) + 1; }
  const group = (field, list = pages) => { const m = new Map(); for (const s of list) { const k = s[field] || '-'; if (!m.has(k)) m.set(k, []); m.get(k).push(s); } return [...m].map(([k, a]) => ({ name: k, requests: a.length, errors: a.filter(s => !s.ok).length, p50: pct(a.map(s => s.ms), 50), p95: pct(a.map(s => s.ms), 95), ttfb95: pct(a.map(s => s.ttfb), 95), max: Math.max(0, ...a.map(s => s.ms)) })).sort((a, b) => b.p95 - a.p95); };
  const coldA = pages.filter(s => s.cold), warmA = pages.filter(s => !s.cold);
  Object.assign(result, {
    finishedAt: new Date().toISOString(), ranSeconds: +secs.toFixed(1),
    requests: samples.length, pageViews: pages.length, rps: +(samples.length / secs).toFixed(2), errors: errs.length,
    errorPercent: samples.length ? +(errs.length / samples.length * 100).toFixed(2) : 0,
    p50: pct(ms, 50), p90: pct(ms, 90), p95: pct(ms, 95), p99: pct(ms, 99), max: Math.max(0, ...ms), ttfb95: pct(pages.map(s => s.ttfb), 95),
    mb: +(samples.reduce((a, s) => a + s.bytes, 0) / 1e6).toFixed(1), statuses, stopReason,
    cache: { coldP95: pct(coldA.map(s => s.ms), 95), warmP95: pct(warmA.map(s => s.ms), 95), coldRequests: coldA.length, header: [...new Set(samples.map(s => s.cache).filter(Boolean))].slice(0, 4) },
    pages: group('key'), byLocale: group('locale'), byDevice: group('device'),
    api: group('key', samples.filter(s => s.kind === 'api')), assets: group('kind', samples.filter(s => s.kind === 'asset')),
    timeline: timeline(),
  });
  if (SCENARIO !== 'edge' && result.passed === undefined) {
    if (SCENARIO === 'stress') { result.expectedPeople = EXPECTED; result.passed = !stopReason && result.holdsUpTo >= EXPECTED; }
    else if (SCENARIO === 'spike') result.passed = !stopReason && result.spike.spikeErrorPercent <= 5 && result.spike.recoverySeconds != null && result.spike.recoverySeconds <= 60;
    else if (SCENARIO === 'soak') result.passed = !stopReason && result.p95 <= P95 && result.errorPercent <= ERRPCT && (result.soak.drift == null || result.soak.drift <= 1.5);
    else result.passed = !stopReason && pages.length > 0 && result.p95 <= P95 && result.errorPercent <= ERRPCT;
  }
  result.verdict = result.passed ? 'PASSED' : 'FAILED';

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, 'results', `loadtest-${SCENARIO}.json`), JSON.stringify(result, null, 2));
  let h = []; try { h = JSON.parse(fs.readFileSync(HIST, 'utf8')); } catch {}
  h.unshift({ finishedAt: result.finishedAt, scenario: SCENARIO, users: result.users, seconds: result.seconds, requests: result.requests, rps: result.rps, p95: result.p95, errorPercent: result.errorPercent, verdict: result.verdict, finding: result.finding || '' });
  fs.writeFileSync(HIST, JSON.stringify(h.slice(0, 30), null, 2));

  console.log(`\nResult: ${result.verdict}`);
  if (result.finding) console.log(result.finding);
  if (stopReason) console.log(stopReason);
  if (SCENARIO === 'edge') console.log(`${result.checks.filter(c => c.ok).length} of ${result.checks.length} edge checks passed.`);
  console.log(`${result.requests} requests, ${result.rps} per second, ${result.errorPercent}% errors`);
  console.log(`Page time: median ${result.p50} ms, 95% under ${result.p95} ms, first byte 95% under ${result.ttfb95} ms`);
  if (result.cache.coldRequests) console.log(`Cache: warm p95 ${result.cache.warmP95} ms, cold p95 ${result.cache.coldP95} ms`);
  for (const p of result.pages.slice(0, 8)) console.log(`  ${String(p.p95).padStart(6)} ms p95 | ${String(p.errors).padStart(3)} errors | ${p.name}`);
  process.exit(result.passed ? 0 : 1);
})();
