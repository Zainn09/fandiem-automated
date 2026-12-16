// Playwright config for the Fandiem staging QA suite.
const { defineConfig } = require('@playwright/test');
const { settings } = require('./tests/settings');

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
    viewport: { width: 1440, height: 900 },
    // Screenshots on failure are taken by the page fixture in tests/helpers.js.
    actionTimeout: 20 * 1000,
    navigationTimeout: 60 * 1000
  }
});
