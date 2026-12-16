// Playwright config for the Fandiem staging QA suite.
const { defineConfig } = require('@playwright/test');
const { settings, STATE_FILE } = require('./tests/settings');
const fs = require('fs');

module.exports = defineConfig({
  testDir: './tests',
  timeout: 10 * 60 * 1000,          // wizards plus waiting for the site cache can be slow
  expect: { timeout: 20 * 1000 },
  fullyParallel: false,
  workers: 1,                        // modules share records, so run one at a time
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'results/last-run.json' }],
    ['html', { outputFolder: 'results/html', open: 'never' }]
  ],
  use: {
    headless: settings.headless,
    launchOptions: { slowMo: settings.slowMoMs },
    viewport: { width: 1440, height: 900 },
    storageState: fs.existsSync(STATE_FILE) ? STATE_FILE : undefined,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 20 * 1000,
    navigationTimeout: 60 * 1000
  }
});
