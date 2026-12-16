// Worldwide load test for fandiem.co with k6 (https://k6.io).
// A PC in one country only measures from that country. Run this on Grafana Cloud k6 to send visitors
// from data centres on several continents at once:
//
//   k6 cloud login --token <your Grafana Cloud k6 token>
//   k6 cloud run k6/worldwide.js -e PROFILE=load -e USERS=50
//
// Or locally (from your own PC only):  k6 run k6/worldwide.js -e PROFILE=smoke
//
// GET requests to public pages only. No sign-in, bids, orders or forms.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const SITE = (__ENV.SITE || 'https://fandiem.co').replace(/\/$/, '');
const PATHS = (__ENV.PATHS || '/,/headliners,/headliners?sortBy=new,/sweeps/qa-sweep-public-1216').split(',');
const USERS = Number(__ENV.USERS || 30);
const PROFILE = (__ENV.PROFILE || 'load').toLowerCase();
const P95 = Number(__ENV.P95_MS || 3000);

const LOCALES = ['en-US', 'en-GB', 'es-ES', 'pt-BR', 'fr-FR', 'de-DE', 'ar-SA', 'tr-TR', 'hi-IN', 'ur-PK', 'id-ID', 'ja-JP', 'ko-KR', 'zh-CN', 'en-AU'];
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 QA-LoadTest',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 QA-LoadTest',
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 QA-LoadTest',
];

const stagesFor = {
  smoke: [{ duration: '30s', target: 2 }],
  load: [{ duration: '1m', target: USERS }, { duration: '3m', target: USERS }, { duration: '30s', target: 0 }],
  stress: [{ duration: '1m', target: Math.round(USERS / 4) }, { duration: '2m', target: Math.round(USERS / 2) }, { duration: '2m', target: USERS }, { duration: '2m', target: USERS * 2 }, { duration: '1m', target: 0 }],
  spike: [{ duration: '1m', target: Math.max(1, Math.round(USERS / 10)) }, { duration: '10s', target: USERS }, { duration: '2m', target: USERS }, { duration: '10s', target: Math.max(1, Math.round(USERS / 10)) }, { duration: '1m', target: Math.max(1, Math.round(USERS / 10)) }],
  soak: [{ duration: '2m', target: USERS }, { duration: '30m', target: USERS }, { duration: '1m', target: 0 }],
};

const coldTime = new Trend('cold_cache_ms', true);
const pageErrors = new Rate('page_errors');

export const options = {
  stages: stagesFor[PROFILE] || stagesFor.load,
  thresholds: {
    http_req_duration: [`p(95)<${P95}`],
    page_errors: ['rate<0.01'],
  },
  // Used only by `k6 cloud run`: visitors split across continents.
  cloud: {
    name: `Fandiem worldwide ${PROFILE}`,
    distribution: {
      usEast: { loadZone: 'amazon:us:ashburn', percent: 20 },
      usWest: { loadZone: 'amazon:us:palo alto', percent: 10 },
      london: { loadZone: 'amazon:gb:london', percent: 15 },
      frankfurt: { loadZone: 'amazon:de:frankfurt', percent: 10 },
      mumbai: { loadZone: 'amazon:in:mumbai', percent: 15 },
      singapore: { loadZone: 'amazon:sg:singapore', percent: 10 },
      tokyo: { loadZone: 'amazon:jp:tokyo', percent: 5 },
      sydney: { loadZone: 'amazon:au:sydney', percent: 5 },
      saoPaulo: { loadZone: 'amazon:br:sao paulo', percent: 10 },
    },
  },
};

export default function () {
  const locale = LOCALES[__VU % LOCALES.length];
  const headers = { 'User-Agent': AGENTS[__VU % AGENTS.length], 'Accept-Language': `${locale},en;q=0.5`, Accept: 'text/html' };
  const path = PATHS[Math.floor(Math.random() * PATHS.length)];
  const cold = Math.random() < 0.2;
  const url = SITE + path + (cold ? (path.includes('?') ? '&' : '?') + '_qa=' + Math.random().toString(36).slice(2) : '');
  const res = http.get(url, { headers, tags: { page: path, locale, cold: String(cold) } });
  const ok = check(res, { 'page loads': r => r.status >= 200 && r.status < 400, 'page has content': r => (r.body || '').length > 5000 });
  pageErrors.add(!ok);
  if (cold) coldTime.add(res.timings.duration);
  sleep(1 + Math.random() * 2);
}
