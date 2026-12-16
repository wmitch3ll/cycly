// Cycly edge proxy — zero dependencies (Node 20+).
//
//  GET /overpass?data=...      → Overpass mirrors, cached 24 h (memory + disk)
//  GET|POST /brouter/...       → your BRouter (or brouter.de while prototyping)
//  GET /photon/...             → Photon geocoder, cached 1 h
//  GET /healthz
//
// Privacy: requests are re-issued from this server, so upstream services never see
// riders' IP addresses. No request logging. Client IPs are only held in memory for
// rate limiting and forgotten after a minute. Cookies, Referer and X-Forwarded-For are
// never forwarded.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const PORT = +(process.env.PORT || 8787);
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const OVERPASS = (process.env.OVERPASS_URLS || 'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter').split(',');
const BROUTER = process.env.BROUTER_URL || 'http://brouter:17777';
const PHOTON = process.env.PHOTON_URL || 'https://photon.komoot.io';
const CACHE_DIR = process.env.CACHE_DIR || '/var/cache/cycly';
const UA = process.env.USER_AGENT || 'Cycly/0.1 (+https://github.com/your-org/cycly)';
const RATE = +(process.env.RATE_PER_MIN || 120);

await mkdir(CACHE_DIR, { recursive: true }).catch(() => {});

// ---- tiny LRU ----
class LRU {
  constructor(max) { this.max = max; this.m = new Map(); }
  get(k) { const v = this.m.get(k); if (!v) return; if (v.exp < Date.now()) { this.m.delete(k); return; } this.m.delete(k); this.m.set(k, v); return v; }
  set(k, v) { this.m.delete(k); this.m.set(k, v); while (this.m.size > this.max) this.m.delete(this.m.keys().next().value); }
}
const mem = new LRU(2000);
const inflight = new Map(); // coalesce identical concurrent requests

// ---- rate limit (token bucket per IP, memory only) ----
const buckets = new Map();
setInterval(() => { const t = Date.now(); for (const [ip, b] of buckets) if (t - b.t > 60_000) buckets.delete(ip); }, 30_000).unref();
function allowed(ip) {
  const t = Date.now();
  const b = buckets.get(ip) || { tokens: RATE, t };
  b.tokens = Math.min(RATE, b.tokens + ((t - b.t) / 60_000) * RATE);
  b.t = t;
  buckets.set(ip, b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

async function cached(key, ttlMs, disk, fetcher) {
  const hit = mem.get(key);
  if (hit) return hit;
  const file = join(CACHE_DIR, createHash('sha1').update(key).digest('hex'));
  if (disk) {
    try {
      const s = await stat(file);
      if (Date.now() - s.mtimeMs < ttlMs) {
        const v = { body: await readFile(file), type: 'application/json', exp: s.mtimeMs + ttlMs };
        mem.set(key, v);
        return v;
      }
    } catch { /* miss */ }
  }
  if (inflight.has(key)) return inflight.get(key);
  const p = fetcher().then(async (v) => {
    if (v.ok) {
      const entry = { body: v.body, type: v.type, exp: Date.now() + ttlMs };
      mem.set(key, entry);
      if (disk) writeFile(file, v.body).catch(() => {});
      return entry;
    }
    return { body: v.body, type: v.type, exp: 0, status: v.status };
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function upstream(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'user-agent': UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(45_000) });
  return { ok: res.ok, status: res.status, type: res.headers.get('content-type') || 'application/json', body: Buffer.from(await res.arrayBuffer()) };
}

async function overpass(q) {
  let last;
  for (const base of OVERPASS) {
    try {
      const r = await upstream(`${base}?data=${encodeURIComponent(q)}`);
      if (r.ok) return r;
      last = r;
    } catch (e) { last = { ok: false, status: 502, type: 'text/plain', body: Buffer.from(String(e)) }; }
  }
  return last;
}

function send(res, status, body, type = 'application/json', extra = {}) {
  res.writeHead(status, {
    'content-type': type,
    'access-control-allow-origin': ORIGIN,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'referrer-policy': 'no-referrer',
    ...extra,
  });
  res.end(body);
}

const readBody = (req) => new Promise((ok, bad) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > 200_000) { bad(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', bad);
});

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const url = new URL(req.url, 'http://x');
  const ip = req.socket.remoteAddress || '';
  if (url.pathname === '/healthz') return send(res, 200, '{"ok":true}');
  if (!allowed(ip)) return send(res, 429, '{"error":"slow down"}');
  try {
    if (url.pathname === '/overpass' || url.pathname === '/api/interpreter') {
      const q = url.searchParams.get('data') || '';
      if (!q || q.length > 20_000) return send(res, 400, '{"error":"bad query"}');
      const r = await cached(`op:${q}`, 24 * 3600_000, true, () => overpass(q));
      return send(res, r.status || 200, r.body, r.type, { 'cache-control': 'public, max-age=3600' });
    }
    if (url.pathname.startsWith('/brouter')) {
      if (req.method === 'POST') {
        const body = await readBody(req);
        const r = await upstream(`${BROUTER}${url.pathname}${url.search}`, { method: 'POST', body });
        return send(res, r.status, r.body, r.type);
      }
      const r = await upstream(`${BROUTER}${url.pathname}${url.search}`); // routes are never cached or stored
      return send(res, r.status, r.body, r.type, { 'cache-control': 'no-store' });
    }
    if (url.pathname.startsWith('/photon/')) {
      const path = url.pathname.slice('/photon'.length) + url.search;
      const r = await cached(`ph:${path}`, 3600_000, false, () => upstream(`${PHOTON}${path}`));
      return send(res, r.status || 200, r.body, r.type, { 'cache-control': 'no-store' });
    }
    send(res, 404, '{"error":"not found"}');
  } catch (e) {
    send(res, 502, JSON.stringify({ error: 'upstream failed' }));
  }
}).listen(PORT, () => console.log(`cycly proxy on :${PORT}`));
