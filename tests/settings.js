// Loads config/settings.json on top of config/settings.example.json, so settings added in a newer
// version of the suite get their default values even if your settings.json is older.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
// FANDIEM_HOME lets a git worktree use the main checkout's settings.json and signed-in Chrome profile
// (both are git-ignored, so a worktree does not have them). Results still go to this folder.
const HOME = process.env.FANDIEM_HOME || ROOT;
const EXAMPLE = path.join(ROOT, 'config/settings.example.json');
const USER = path.join(HOME, 'config/settings.json');
const file = fs.existsSync(USER) ? USER : EXAMPLE;

function merge(base, over) {
  if (Array.isArray(over) || typeof over !== 'object' || over === null) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = (base && typeof base[k] === 'object' && !Array.isArray(base[k])) ? merge(base[k], over[k]) : over[k];
  return out;
}
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const settings = file === USER ? merge(read(EXAMPLE), read(USER)) : read(EXAMPLE);
// How admin pages find the fan: the email when set (names can match other users), else the display name.
settings.fanAccount.match = (settings.fanAccount.email || '').trim() || settings.fanAccount.displayName;

// FANDIEM_HEADLESS=1 hides the browser. Use it when the PC is locked: Chrome does not draw a hidden window,
// so screenshots there time out.
if (process.env.FANDIEM_HEADLESS) settings.headless = process.env.FANDIEM_HEADLESS === '1';

// Extra accounts, each signed in once in its own Chrome profile (scripts/login.js --as <name>).
const EXTRA_ACCOUNTS = {
  'bidder-b': { label: 'Bidder B', site: true, todo: 'Sign in to fandiem.co with a second fan account, not the main fan. It needs a saved test card.' },
  'bidder-c': { label: 'Bidder C', site: true, todo: 'Sign in to fandiem.co with a third fan account. It needs a saved test card.' },
  partner: { label: 'Partner', admin: true, partner: true, todo: 'Sign in to partners.fandiem.co with a partner account, not a platform admin.' },
  'no-card': { label: 'Fan with no card', site: true, todo: 'Sign in to fandiem.co with a fan that has never saved a card. Do not add one.' },
  'declined-card': { label: 'Fan with the declined card', site: true, todo: 'Sign in to fandiem.co with the fan for the declined card. If it has no card yet, the test adds the Stripe test card ending 0341.' }
};
for (const [name, a] of Object.entries(EXTRA_ACCOUNTS)) {
  a.name = name;
  a.dir = path.join(HOME, `.auth/chrome-profile-${name}`);
  a.state = path.join(a.dir, 'signed-in.json');
}

module.exports = {
  settings,
  ROOT,
  SETTINGS_FILE: file,
  // The suite runs in its own Chrome profile; this file only marks that you finished signing in there.
  STATE_FILE: path.join(HOME, '.auth/signed-in.json'),
  PROFILE_DIR: path.join(HOME, '.auth/chrome-profile'),
  EXTRA_ACCOUNTS,
  RUN_FILE: path.join(ROOT, 'results/run-state.json'),
  ASSETS: path.join(ROOT, 'assets')
};
