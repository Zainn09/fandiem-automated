# Fandiem QA automation

A Playwright suite for the Fandiem staging site (partners.fandiem.co admin and fandiem.co), with a local dashboard that runs it in one click.

## Set it up once (Windows)

1. Install Node.js 20 or newer from nodejs.org.
2. Put this folder at `C:\Bigfolio\Fandiem-QA-Automation`.
3. Double-click `start-dashboard.bat`. The first time, it installs Playwright and Chromium, copies `config\settings.example.json` to `config\settings.json`, and opens http://localhost:4545.
4. Open `config\settings.json` and fill in:
   - `checkout.testCard`: the staging test card. Without it, the checkout test is skipped.
   - `passwords.headlinerPage` and `passwords.trackingLink`: the test passwords to set on QA records. Without them, those steps are skipped.
   - anything else you want to change, like the test emails or the free-entry contest.
5. On the dashboard, click **Sign in once**. Your installed Chrome opens with the suite's own profile (kept in `.auth\chrome-profile`), with admin in one tab and fandiem.co/profile in the other. Sign in to both yourself. It saves by itself once both show you signed in; if it keeps waiting, click **Save sign-in now**. That profile stays signed in for every run, like a normal Chrome window. Do it again only if Fandiem signs you out.

The suite can't use your everyday Chrome profile: Chrome blocks test tools from driving it. The separate profile also keeps the test accounts away from your own browsing. If a run says the profile is already open, close any leftover test Chrome window and run again.

`config\settings.json` and `.auth\` stay on your PC. Don't commit or share them.

## Run it

- **Run full happy flow** runs every module's main path in order: partners, sweeps, auctions, headliners, tracking links, social widget, users and the 20,000 cap, free entry, checkout.
- **Run all edge cases** runs every edge-case test.
- Each module card has **Happy**, **Edge cases** and **All**.
- **Start fresh records** makes the next run create new QA records instead of reusing the last ones.
- **Full report with screenshots** opens Playwright's HTML report of the last run. **Flow map** opens the QA report and flow map.

From a terminal, the same runs are `npm run test:happy`, `npm run test:edge`, `npx playwright test --grep "@sweeps.*@edge"` and so on.

## What to know

- Every record the suite makes is named `QA-…` and left in place.
- fandiem.co shows admin changes after 30 seconds to a few minutes (cache). Tests that check the site reload until the change shows, for up to `siteRefreshWaitSeconds` (300 by default), so a run takes a while.
- Free entry has a reCAPTCHA. The test fills the form and waits up to 3 minutes for you to tick the box and press Submit. To run it unattended, ask the developers to put Google's reCAPTCHA test keys on staging.
- Checkout uses guest checkout on `fandiem-selfserve.myshopify.com` and types the card from your settings into Shopify's card fields. It spends against the staging store only.
- The sweep cap is checked per user: valid entries for one user on one sweep never pass 20,000.
- The suite was written against staging as it was on 16 Dec 2026 and hasn't run end to end yet. On the first run some selectors may need a small fix. The error under each failed test, and the screenshot in the full report, show which step.
- Auction pages are assumed to live at `/auctions/<slug>`. If the first auction test fails there, change the path in `tests/03-auctions.spec.js`.
- The headliner test "linked talent shows on the page" is expected to fail until you decide whether a headliner page should show its talent.

## Files

- `tests/` one spec per module, plus `helpers.js` and `settings.js`
- `dashboard/` the local dashboard (`server.js`, `index.html`, `flow-map.html`)
- `scripts/login.js` the one-time sign-in
- `assets/` test images used for covers and avatars
- `results/` last run, history and the HTML report (made on first run)
