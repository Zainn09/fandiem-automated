// Loads config/settings.json (falls back to the example so the dashboard still opens).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const file = fs.existsSync(path.join(ROOT, 'config/settings.json'))
  ? path.join(ROOT, 'config/settings.json')
  : path.join(ROOT, 'config/settings.example.json');
const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
module.exports = {
  settings,
  ROOT,
  SETTINGS_FILE: file,
  // The suite runs in its own Chrome profile; this file only marks that you finished signing in there.
  STATE_FILE: path.join(ROOT, '.auth/signed-in.json'),
  PROFILE_DIR: path.join(ROOT, '.auth/chrome-profile'),
  RUN_FILE: path.join(ROOT, 'results/run-state.json'),
  ASSETS: path.join(ROOT, 'assets')
};
