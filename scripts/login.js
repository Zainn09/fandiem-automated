// Opens your installed Chrome with the suite's own profile (.auth/chrome-profile) so you can sign in
// to admin and to fandiem.co yourself, once. The profile keeps you signed in like a normal Chrome
// window, and every test run reuses it. The suite never sees or stores your passwords.
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const S = require('../tests/settings');
const { settings } = S;
// --as bidder-b : a second fan on fandiem.co.   --as partner : a partner account on admin.
// Each gets its own Chrome profile. Without --as it is the normal sign-in (admin plus the first fan).
const as = process.argv.includes('--as') ? process.argv[process.argv.indexOf('--as') + 1] : null;
if (as && !S.EXTRA_PROFILES[as]) { console.log(`Unknown sign-in "${as}". Use: ${Object.keys(S.EXTRA_PROFILES).join(', ')}`); process.exit(1); }
const PROFILE_DIR = as ? S.EXTRA_PROFILES[as] : S.PROFILE_DIR;
const STATE_FILE = as ? path.join(PROFILE_DIR, 'signed-in.json') : S.STATE_FILE;
const needAdmin = as !== 'bidder-b', needSite = as !== 'partner';

(async () => {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const opts = { headless: false, viewport: null, args: ['--start-maximized'] };
  let context;
  try {
    context = await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel: settings.browserChannel || 'chrome' });
  } catch (e) {
    if (/already in use|ProcessSingleton|lock/i.test(String(e))) {
      console.log('The test Chrome window is already open. Close it and click Sign in once again.');
      process.exit(1);
    }
    console.log('Could not open installed Chrome, using Playwright Chromium instead.');
    context = await chromium.launchPersistentContext(PROFILE_DIR, opts);
  }
  const admin = context.pages()[0] || await context.newPage();
  if (needAdmin) await admin.goto(settings.adminUrl);
  const site = await context.newPage();
  if (needSite) await site.goto(settings.siteUrl.replace(/\/$/, '') + '/profile');

  console.log('A Chrome window is open with two tabs.');
  console.log(as === 'bidder-b' ? 'Sign in to fandiem.co in the second tab with a DIFFERENT fan account (bidder B).'
    : as === 'partner' ? 'Sign in to admin in the first tab with a PARTNER account.'
    : '1. Sign in to admin in the first tab.  2. Sign in to fandiem.co in the second tab.');
  console.log('It saves by itself once both show you signed in. If it keeps waiting, click "Save sign-in now".');

  const SAVE_NOW = path.join(path.dirname(STATE_FILE), 'save-now.flag');
  try { fs.unlinkSync(SAVE_NOW); } catch {}
  const siteHost = new URL(settings.siteUrl).host;
  const deadline = Date.now() + 20 * 60 * 1000;
  let saved = false, tick = 0, manual = false;

  while (Date.now() < deadline && !saved) {
    await new Promise(r => setTimeout(r, 4000));
    tick++;
    if (context.pages().length === 0) break;            // you closed the window
    if (fs.existsSync(SAVE_NOW)) { try { fs.unlinkSync(SAVE_NOW); } catch {} manual = true; saved = true; break; }
    const adminOk = !needAdmin || !admin.isClosed() && await admin.getByText(/log ?out/i).first().isVisible().catch(() => false);
    let siteOk = !needSite || !site.isClosed() && await site.getByText(/total entries/i).first().isVisible().catch(() => false);
    // After a Shopify sign-in you often land on the home page, not /profile: re-check /profile now and then.
    if (!siteOk && !site.isClosed() && tick % 5 === 0) {
      let host = ''; try { host = new URL(site.url()).host; } catch {}
      if (host === siteHost && !/\/profile/.test(site.url())) {
        await site.goto(settings.siteUrl.replace(/\/$/, '') + '/profile').catch(() => {});
        siteOk = await site.getByText(/total entries/i).first().isVisible({ timeout: 8000 }).catch(() => false);
      }
    }
    process.stdout.write(`\rAdmin signed in: ${adminOk ? 'yes' : 'no '}   fandiem.co signed in: ${siteOk ? 'yes' : 'no '}`);
    if (adminOk && siteOk) saved = true;
  }

  if (saved) {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ signedInAt: new Date().toISOString(), savedBy: manual ? 'button' : 'auto' }));
    console.log('\nSigned in. The suite\'s Chrome profile keeps this sign-in for every run.');
  } else {
    console.log('\nNot finished. Click Sign in once to try again.');
  }
  await context.close().catch(() => {});
  process.exit(saved ? 0 : 1);
})();
