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

- **Run full happy flow** runs every module's main path in order: partners, sweeps, auctions, clone, headliners, tracking links, social widget, users and the 20,000 cap, free entry, checkout.
- **Run all edge cases** runs every edge-case test, including the endings (an auction and a sweep are ended and the winner is checked in admin).
- Each module card has **Happy**, **Edge cases** and **All**.
- **Open live flow diagram** (or `http://localhost:4545/live-flow`) shows every module as a card joined by lines, n8n style. The card that is running glows, the line into it animates, and each test gets a green, red or grey dot as it finishes. Drag to move, scroll to zoom, and each card has its own run buttons.
- **Live auctions and sweeps** shows each QA auction and sweep with a countdown, its Pacific start and end, the leading bid and the winner. **Check live data now** re-reads the admin lists; the auto-check repeats it while nothing else runs.
- **Load test** (bottom of the dashboard, and the last card on the live flow diagram) runs smoke, load, stress, spike, soak, auction rush, edge-case, browser-speed and worldwide tests with a live chart. See below.
- **Start fresh records** makes the next run create new QA records instead of reusing the last ones.
- **Full report with screenshots** opens Playwright's HTML report of the last run. **Flow map** opens the QA report and flow map.

From a terminal: `npm run test:happy`, `npm run test:edge`, `npx playwright test --grep "@sweeps.*@edge"`, `node scripts/loadtest.js --scenario load --users 20 --seconds 180`.

## When the suite needs you

A yellow **Your turn** banner (and a browser notification) appears, and the test waits in its own tab:
- **Free entry**: the form is filled; tick the reCAPTCHA and press Submit. Waits `personWaitMinutes` (5), then skips.
- **Checkout**: the checkout form is filled; type your staging test card and press Pay now. Waits twice `personWaitMinutes`, then skips. If you put the test card in `config\settings.json`, it fills it and pays by itself.

## Load test

fandiem.co is a Shopify Hydrogen store served through Cloudflare. Every load test only reads public pages (GET and HEAD): it never signs in, bids, orders or fills a form, so it creates no records and spends nothing. It also never loads the live fandiem.com site.

Pick a test on the dashboard (bottom panel) or on the last card of the live flow diagram:

| Test | What it does | Passes when |
|---|---|---|
| Smoke | 2 people for 30 s | pages load within targets |
| Load | ramps up to N people and holds | 95% of pages under 3 s, under 1% errors |
| Stress | 5, 10, 20, 40 ... people, 45 s each, stops at the first step that breaks | pages hold up for `expectedPeople` (50) |
| Spike | calm, sudden jump to N, calm again | under 5% errors in the jump, back to normal within 60 s |
| Soak | N people for 30 min (or the seconds you set) | within targets and no more than 1.5x slower at the end |
| Auction rush | 85% of visits refresh one live QA auction about every 3 s | within targets |
| Edge cases | 13 checks: 18 languages, 5 devices, compression, cold vs warm cache, missing sweep/auction/headliner links, bad free-entry ids, links with accents and other scripts, links to fandiem.com, HEAD requests (link previews), 30 people opening a new page in the same second, the public API, first-visit page weight | every check passes |
| Browser speed | real Chrome as desktop, iPhone, Pixel and a low-end Android on Wi-Fi, 4G, fast 3G and slow 3G, plus 8 languages and time zones; measures Google's LCP, FCP, CLS, first byte, page size, script errors, broken images and pages wider than the screen | nothing poor on Wi-Fi or 4G, no errors |
| Worldwide (k6) | the same visitors sent from 9 regions (US East and West, London, Frankfurt, Mumbai, Singapore, Tokyo, Sydney, Sao Paulo) | 95% under 3 s, under 1% errors |

Every simulated visitor keeps one language (18, from en-US to ur-PK, ar-SA and ja-JP) and one device. "Skip cache %" sends that share of visits past the cache, like a first visitor in a new region. "Full page %" loads that share of pages with all their images, styles and scripts.

- **Why worldwide needs the cloud:** a test from your PC measures from Pakistan only. Cloudflare serves each visitor from the nearest city, so speed in New York or Sydney can only be measured from there. The Worldwide test uses Grafana Cloud k6, which has a free tier. One-time setup: make a Grafana Cloud account, install k6 (`winget install k6 --source winget`), then run `k6 cloud login --token <token from Grafana Cloud k6>`. Tick "From this PC, not the cloud" to run the same script locally.
- **Stopping safely:** a test stops early if the site answers 429 or 403 five times in 30 s (Cloudflare or Shopify treating it as a bot) or more than 30% of requests fail. Heavy runs from one home address can get that address blocked for a while, so start with Smoke and Edge cases, and check with whoever owns the Shopify store before Stress, Spike or Soak at high numbers.
- **Targets and limits** live under `loadTest` in `config\settings.json`: `maxUsers` (100), `targets.p95Ms` (3000), `targets.errorPercent` (1), `targets.expectedPeople` (50), `targets.pageWeightMb` (5), `stressStepSeconds`, `soakMinutes`, `rushPath`, `extraPaths`, `apiPaths`.
- Results: `results\loadtest-<test>.json`, `results\vitals.json`, and the last 30 runs in `results\loadtest-history.json`. From a terminal: `node scripts/loadtest.js --scenario stress --users 100`, `node scripts/vitals.js`.

## Membership and entries (tests/13-membership.spec.js)
Click **Membership and entries** on the dashboard. It reads the tier table in admin (Membership > Edit) and checks the site against it, so new prices or credits need no change here.

- **Prize page:** every tier's price, monthly credits, signup bonus, quarterly entries and the jacket rule ($50 and up); the $10 sweeps-only tier stays off; the cancel and credits rules and the free entry link are there.
- **Active membership:** Subscribe is off for every tier and "Manage it from your account" opens the profile.
- **Subscriptions tab:** tier, price, monthly frequency and next charge date; quantity 0, -1 and 1.5 and a past charge date are refused. Nothing is saved: the window is closed without pressing Update or Reschedule.
- **Entry history:** no card passes 20,000; a capped card shows the maximum message; the Add Entries box refuses 0, negative, decimal and more than you have; each card opens its own sweep or prize page.
- **Moving entries:** moves `membership.spendEntries` (1) available entries into the quarterly prize, then checks the numbers change on screen without a reload, after a reload, and in admin.
- **Checked in admin by opening each record:** Users > Bonus pool = available entries; Users > Sweeps = entries / 20,000 per sweep; Grand Prizes entrants = quarterly prize entries; Sweeps entrants valid / invalid / social = the sweep card's entries / pending / social bonus; Auctions bidders shows the bid and its hold; Membership lists you with the same tier, price and next charge.
- **Cancel and reactivate:** only when `membership.allowSubscriptionChanges` is true in settings.json.
- **Joining:** only runs when no membership is active. It adds `membership.buyTier` to the cart, fills checkout and waits for you to type the card, then checks the signup bonus and quarterly entries landed.

## What to know

- Every record the suite makes is named `QA-…` and left in place.
- Admin times are Pacific. Tests set start times to now in Pacific time and end times later (30 days for sweeps and auctions). The ending tests move the end to `endingInMinutes` (2) from now, wait up to `endingWaitMinutes` (10) for the site to close it, then check the winner in the admin list.
- Each test opens a new tab in the test Chrome window and leaves it open (`keepTabsOpen`), and waits for pages and form values to finish loading before typing.
- Wizard steps that show red (needs attention) are visited and their empty required boxes filled before saving.
- fandiem.co shows admin changes after 30 seconds to a few minutes (cache). Tests that check the site reload until the change shows, for up to `siteRefreshWaitSeconds` (300).
- The sweep cap is checked per user: valid entries for one user on one sweep never pass 20,000.
- New settings get their default values from `config\settings.example.json`, so an older `settings.json` keeps working.
- The headliner test "linked talent shows on the page" is expected to fail until you decide whether a headliner page should show its talent.

## Files

- `tests/` one spec per module, plus `helpers.js` and `settings.js`
- `dashboard/` the local dashboard (`server.js`, `index.html`, `live-flow.html`, `flow-map.html`)
- `scripts/login.js` the one-time sign-in; `scripts/loadtest.js` the load tests; `scripts/vitals.js` the browser speed check
- `k6/worldwide.js` the worldwide test for Grafana Cloud k6
- `assets/` test images used for covers and avatars
- `results/` last run, history and the HTML report (made on first run)

## Bid increments (tests/14 and 15)
Test numbers match the QA checklist (1-56). Run all: `npm run test:increments`, then `npm run report:increments` writes `results\increments\REPORT.md` with the auction link, bidder, time, message and screenshots for every failure.

- Five extra accounts (bidder B, bidder C, partner, fan with no card, fan with the declined card) each need one sign-in: use their buttons on the dashboard, or `node scripts/login.js --as all`. Tests that need an account are skipped until then.
- Test 3 changes the shared default table for about two minutes, then puts it back and checks it.
- `FANDIEM_HEADLESS=1` hides the browser (needed when the PC is locked). `FANDIEM_HOME=<main folder>` lets a git worktree use the main folder's settings and sign-in.
- Checked by hand: Stripe amounts and emails.
