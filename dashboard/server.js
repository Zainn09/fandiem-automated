// Local dashboard for the Fandiem QA suite. Start with: npm run dashboard  ->  http://localhost:4545
// Uses only Node's built-in modules.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, STATE_FILE, RUN_FILE, SETTINGS_FILE, settings } = require('../tests/settings');

const PORT = Number(process.env.PORT || 4545);
const CLI = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
const RESULTS = path.join(ROOT, 'results', 'last-run.json');
const HISTORY = path.join(ROOT, 'results', 'history.json');
let child = null, current = null;
const clients = new Set();
const log = [];

function send(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
function out(text) { log.push(text); if (log.length > 4000) log.shift(); send('log', text); }

function start(label, args) {
  if (child) return false;
  current = { label, startedAt: new Date().toISOString() };
  log.length = 0;
  out(`> ${label}\n`);
  child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '0' } });
  child.stdout.on('data', d => out(d.toString()));
  child.stderr.on('data', d => out(d.toString()));
  child.on('close', code => {
    const done = { ...current, endedAt: new Date().toISOString(), code };
    if (args.includes('test')) {
      const h = readJson(HISTORY, []); h.unshift({ ...done, summary: summary() });
      fs.mkdirSync(path.dirname(HISTORY), { recursive: true });
      fs.writeFileSync(HISTORY, JSON.stringify(h.slice(0, 30), null, 2));
    }
    child = null; current = null;
    out(`\n> finished (exit code ${code})\n`);
    send('done', done);
  });
  return true;
}
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }

function flatten() {
  const r = readJson(RESULTS, null); if (!r) return [];
  const rows = [];
  const walk = (suite, trail) => {
    for (const s of suite.suites || []) walk(s, [...trail, s.title]);
    for (const spec of suite.specs || []) for (const t of spec.tests || []) {
      const last = (t.results || []).slice(-1)[0] || {};
      rows.push({
        file: spec.file, title: spec.title, group: trail.filter(Boolean).slice(-1)[0] || '',
        status: t.status === 'skipped' ? 'skipped' : (last.status || t.status),
        ms: last.duration || 0,
        error: last.error ? String(last.error.message || '').split('\n').slice(0, 4).join('\n') : ''
      });
    }
  };
  walk(r, []);
  return rows;
}
function summary() {
  const rows = flatten();
  const c = s => rows.filter(r => r.status === s).length;
  return { passed: c('passed') + c('expected'), failed: c('failed') + c('timedOut') + c('unexpected'), skipped: c('skipped') };
}

function status() {
  const card = settings.checkout && settings.checkout.testCard || {};
  return {
    signedIn: fs.existsSync(STATE_FILE),
    signedInAt: fs.existsSync(STATE_FILE) ? fs.statSync(STATE_FILE).mtime : null,
    settingsFile: path.basename(SETTINGS_FILE),
    cardReady: Boolean(card.number && card.expiry && card.cvc),
    installed: fs.existsSync(CLI),
    running: current,
    state: readJson(RUN_FILE, {}),
    history: readJson(HISTORY, [])
  };
}

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webm': 'video/webm', '.zip': 'application/zip', '.svg': 'image/svg+xml' };
function serveFile(res, file) {
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}
function body(req) { return new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); }); }
const json = (res, data, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (p === '/') return serveFile(res, path.join(__dirname, 'index.html'));
  if (p === '/flow-map') return serveFile(res, path.join(__dirname, 'flow-map.html'));
  if (p === '/api/status') return json(res, status());
  if (p === '/api/results') return json(res, { rows: flatten(), summary: summary() });
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ log: log.join(''), running: current })}\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  if (p === '/api/run' && req.method === 'POST') {
    const { grep, label } = await body(req);
    if (!fs.existsSync(CLI)) return json(res, { ok: false, error: 'Run "npm run setup" first.' }, 400);
    if (!/^[@\w.*|() -]{0,120}$/.test(grep || '')) return json(res, { ok: false, error: 'bad filter' }, 400);
    if (!fs.existsSync(STATE_FILE)) return json(res, { ok: false, error: 'Not signed in yet. Click "Sign in once", sign in to admin and to fandiem.co in the window that opens, then run again.' }, 400);
    const args = [CLI, 'test']; if (grep) args.push('--grep', grep);
    return json(res, { ok: start(label || 'Run tests', args) });
  }
  if (p === '/api/reset' && req.method === 'POST') { try { fs.unlinkSync(RUN_FILE); } catch {} return json(res, { ok: true }); }
  if (p === '/api/login' && req.method === 'POST') return json(res, { ok: start('Sign in once', [path.join(ROOT, 'scripts', 'login.js')]) });
  if (p === '/api/save-login' && req.method === 'POST') { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(path.join(path.dirname(STATE_FILE), 'save-now.flag'), '1'); return json(res, { ok: true }); }
  if (p === '/api/stop' && req.method === 'POST') { if (child) child.kill(); return json(res, { ok: true }); }
  if (p.startsWith('/report')) {
    const rel = decodeURIComponent(p.replace(/^\/report\/?/, '')) || 'index.html';
    const file = path.join(ROOT, 'results', 'html', rel);
    if (!file.startsWith(path.join(ROOT, 'results', 'html'))) { res.writeHead(403); return res.end(); }
    return serveFile(res, file);
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, '127.0.0.1', () => console.log(`Fandiem QA dashboard: http://localhost:${PORT}`));
