// Opens your installed Chrome with one of the suite's own profiles (in .auth) so you can sign in yourself,
// once. The profile keeps you signed in like a normal Chrome window, and every test run reuses it. The
// suite never sees or stores your passwords or codes.
//   node scripts/login.js                  the main sign-in: admin plus the first fan
//   node scripts/login.js --as bidder-b    one extra account (see EXTRA_ACCOUNTS in tests/settings.js)
//   node scripts/login.js --as all         every extra account not signed in yet, one window after another
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { settings, STATE_FILE, PROFILE_DIR, EXTRA_ACCOUNTS } = require('../tests/settings');

const SITE = settings.siteUrl.replace(/\/$/, '');
const MAIN = { label: 'Main sign-in', admin: true, site: true, dir: PROFILE_DIR, state: STATE_FILE, todo: 'Sign in to admin in one tab and to fandiem.co in the other.' };
const arg = process.argv.includes('--as') ? process.argv[process.argv.indexOf('--as') + 1] : null;
if (arg && arg !== 'all' && !EXTRA_ACCOUNTS[arg]) {
  console.log(`Unknown sign-in "${arg}". Use: ${Object.keys(EXTRA_ACCOUNTS).join(', ')} or all`);
  process.exit(1);
}
const queue = !arg ? [MAIN] : arg === 'all' ? Object.values(EXTRA_ACCOUNTS).filter(a => !fs.existsSync(a.state)) : [EXTRA_ACCOUNTS[arg]];

async function openChrome(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const opts = { headless: false, viewport: null, args: ['--start-maximized'] };
  try {
    return await chromium.launchPersistentContext(dir, { ...opts, channel: settings.browserChannel || 'chrome' });
  } catch (e) {
    if (/already in use|ProcessSingleton|lock/i.test(String(e))) return null;
    console.log('Could not open installed Chrome, using Playwright Chromium instead.');
    return chromium.launchPersistentContext(dir, opts);
  }
}

async function signIn(who) {
  const context = await openChrome(who.dir);
  if (!context) { console.log(`The ${who.label} Chrome window is already open. Close it and try again.`); return false; }
  const saveNow = path.join(path.dirname(who.state), 'save-now.flag');
  try { fs.unlinkSync(saveNow); } catch {}

  // The first tab says whose window this is, so five similar windows are not mixed up.
  const info = context.pages()[0] || await context.newPage();
  await info.setContent(`<title>${who.label}</title><body style="font:20px/1.5 system-ui;margin:80px auto;max-width:640px">
    <h1>${who.label}</h1><p>${who.todo}</p><p>Sign in in the next tab. This window closes by itself once you are signed in.</p></body>`).catch(() => {});
  const admin = who.admin ? await context.newPage() : null;
  if (admin) await admin.goto(settings.adminUrl).catch(() => {});
  const site = who.site ? await context.newPage() : null;
  if (site) await site.goto(`${SITE}/profile`).catch(() => {});
  console.log(`\n>>> ACTION NEEDED: ${who.label}. ${who.todo} The window closes by itself once you are signed in.\n`);

  const siteHost = new URL(SITE).host;
  const deadline = Date.now() + 20 * 60 * 1000;
  let saved = false, manual = false, warned = false, tick = 0, last = '';
  while (Date.now() < deadline && !saved) {
    await new Promise(r => setTimeout(r, 2000));
    tick++;
    if (context.pages().length === 0) break;            // you closed the window
    if (fs.existsSync(saveNow)) { try { fs.unlinkSync(saveNow); } catch {} manual = saved = true; break; }
    let adminOk = !admin || (!admin.isClosed() && await admin.getByText(/log ?out/i).first().isVisible().catch(() => false));
    if (admin && adminOk && who.partner && await admin.getByText(/^Platform\s*·/).first().isVisible().catch(() => false)) {
      adminOk = false;
      if (!warned) console.log('This is a platform admin account, not a partner. Log out in that window and sign in as a partner.');
      warned = true;
    }
    const inSite = () => site.getByText(/total entries/i).first().isVisible().catch(() => false);
    let siteOk = !site || (!site.isClosed() && await inSite());
    // After a Shopify sign-in you often land on the home page, not /profile: go to /profile now and then.
    if (!siteOk && !site.isClosed() && tick % 6 === 0) {
      let u = null; try { u = new URL(site.url()); } catch {}
      if (u && u.host === siteHost && !/\/profile/.test(u.pathname)) {
        await site.goto(`${SITE}/profile`).catch(() => {});
        await site.getByText(/total entries/i).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
        siteOk = await inSite();
      }
    }
    const line = [admin && `Admin signed in: ${adminOk ? 'yes' : 'no'}`, site && `fandiem.co signed in: ${siteOk ? 'yes' : 'no'}`].filter(Boolean).join('   ');
    if (line !== last) { console.log(line); last = line; }
    if (adminOk && siteOk) saved = true;
  }
  if (saved) {
    await new Promise(r => setTimeout(r, 2000));         // let Chrome write the cookies
    fs.writeFileSync(who.state, JSON.stringify({ signedInAt: new Date().toISOString(), savedBy: manual ? 'button' : 'auto' }));
  }
  await context.close().catch(() => {});
  console.log(saved ? `${who.label}: signed in and saved for every run.` : `${who.label}: not finished. Try again when you are ready.`);
  return saved;
}

(async () => {
  if (!queue.length) console.log('Every extra account is already signed in.');
  let ok = true;
  for (const who of queue) ok = await signIn(who) && ok;
  process.exit(ok ? 0 : 1);
})();
