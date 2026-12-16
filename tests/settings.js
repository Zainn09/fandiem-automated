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
  STATE_FILE: path.join(ROOT, '.auth/state.json'),
  RUN_FILE: path.join(ROOT, 'results/run-state.json'),
  ASSETS: path.join(ROOT, 'assets')
};
