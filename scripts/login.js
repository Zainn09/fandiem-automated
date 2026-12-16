// Opens a real browser so you can sign in to admin and to fandiem.co yourself.
// The suite never sees or stores your passwords: it saves only the browser's signed-in session
// (cookies) to .auth/state.json on this PC, which the tests reuse.
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { settings, STATE_FILE } = require('../tests/settings');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const admin = await context.newPage();
  await admin.goto(settings.adminUrl);
  const site = await context.newPage();
  await site.goto(settings.siteUrl.replace(/\/$/, '') + '/profile');
  console.log('A browser window is open with two tabs.');
  console.log('1. Sign in to the admin tab.  2. Sign in to fandiem.co in the second tab.');
  console.log('The window closes by itself once both show you as signed in (up to 15 minutes).');

  const deadline = Date.now() + 15 * 60 * 1000;
  let saved = false;
  while (Date.now() < deadline && !saved) {
    await new Promise(r => setTimeout(r, 4000));
    if (admin.isClosed() || site.isClosed()) break;
    const adminOk = await admin.getByText(/log ?out/i).first().isVisible().catch(() => false);
    const siteOk = /\/profile/.test(site.url()) && await site.getByText(/total entries/i).first().isVisible().catch(() => false);
    process.stdout.write(`\rAdmin signed in: ${adminOk ? 'yes' : 'no '}   fandiem.co signed in: ${siteOk ? 'yes' : 'no '}`);
    if (adminOk && siteOk) {
      fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
      await context.storageState({ path: STATE_FILE });
      saved = true;
    }
  }
  console.log(saved ? '\nSaved your signed-in session. You can run the tests now.' : '\nDid not finish signing in, nothing saved.');
  await browser.close().catch(() => {});
  process.exit(saved ? 0 : 1);
})();
