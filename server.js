#!/usr/bin/env node
/* e-KSCG Project Tracker – samostalni server (bez dodatnih paketa).
   Potreban je Node.js 18 ili noviji.
   Pokretanje:   node server.js
   Korisnici:    node server.js user add <ime> <admin|edit|view>
                 node server.js user passwd <ime>
                 node server.js user role <ime> <admin|edit|view>
                 node server.js user del <ime>
                 node server.js user list
   Uvoz:         node server.js import <fajl.json>   (izvoz iz claude.ai verzije)
*/
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
// Podaci: DATA_DIR ako je zadat; na Hostinger Web App hostingu (hbuilds/) van foldera koji se briše pri svakom deploy-u;
// inače folder data/ pored server.js.
const DATA = process.env.DATA_DIR || (ROOT.includes(path.sep + 'hbuilds' + path.sep) ? path.join(ROOT.split(path.sep + 'hbuilds' + path.sep)[0], 'ekscg-tracker-data') : path.join(ROOT, 'data'));
const PUB = path.join(ROOT, 'public');
const PORT_RAW = process.env.PORT || '3080';
const PORT = /^\d+$/.test(PORT_RAW) ? +PORT_RAW : PORT_RAW;            // broj ili putanja do socket-a (npr. LiteSpeed/Passenger)
const HOST = process.env.HOST || (process.env.PORT ? undefined : '127.0.0.1');
const F_DB = path.join(DATA, 'db.json');
const F_USERS = path.join(DATA, 'users.json');
const F_SESS = path.join(DATA, 'sessions.json');
const F_LOG = path.join(DATA, 'log.jsonl');
const D_BAK = path.join(DATA, 'backups');
const COLS = ['akt', 'pitanja', 'odluke', 'postavke', 'rate'];
const ROLES = ['admin', 'edit', 'view'];
const SESSION_DAYS = 30;

fs.mkdirSync(D_BAK, { recursive: true });

const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
/* ---------- storage ---------- */
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } };
const writeJson = (f, obj) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(obj)); fs.renameSync(t, f); };
let db = readJson(F_DB, null) || {};
COLS.forEach(c => { if (!db[c]) db[c] = {}; });
let users = readJson(F_USERS, {});
let sessions = readJson(F_SESS, {});
const USER_RE = /^[a-zA-Z0-9._@-]{2,40}$/;
function setUser(name, pw, role) { const salt = crypto.randomBytes(16).toString('hex'); users[name] = { salt, hash: hashPw(pw, salt), role }; writeJson(F_USERS, users); }
if (!Object.keys(users).length && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) {
  if (USER_RE.test(process.env.ADMIN_USER) && process.env.ADMIN_PASSWORD.length >= 10) { setUser(process.env.ADMIN_USER, process.env.ADMIN_PASSWORD, 'admin'); console.log('Napravljen administrator iz ADMIN_USER:', process.env.ADMIN_USER); }
  else console.log('ADMIN_USER/ADMIN_PASSWORD nijesu ispravni (ime 2–40 znakova, lozinka najmanje 10).');
}

function backup() {
  const day = new Date().toISOString().slice(0, 10);
  const f = path.join(D_BAK, 'db-' + day + '.json');
  if (!fs.existsSync(f) && fs.existsSync(F_DB)) fs.copyFileSync(F_DB, f);
  const all = fs.readdirSync(D_BAK).filter(n => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  while (all.length > 60) fs.unlinkSync(path.join(D_BAK, all.shift()));
}
function saveDb() { backup(); writeJson(F_DB, db); }

/* ---------- passwords ---------- */
function checkPw(u, pw) {
  const rec = users[u]; if (!rec) { hashPw(pw, 'x'); return false; }
  const h = Buffer.from(hashPw(pw, rec.salt), 'hex'), k = Buffer.from(rec.hash, 'hex');
  return h.length === k.length && crypto.timingSafeEqual(h, k);
}

/* ---------- CLI ---------- */
function askHidden(q) {
  return new Promise(res => {
    const out = process.stdout, inp = process.stdin; let s = '';
    out.write(q); if (inp.isTTY) inp.setRawMode(true); inp.resume(); inp.setEncoding('utf8');
    const on = ch => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') { if (inp.isTTY) inp.setRawMode(false); inp.pause(); inp.removeListener('data', on); out.write('\n'); res(s); }
      else if (ch === '\u0003') { process.exit(1); }
      else if (ch === '\u007f' || ch === '\b') { s = s.slice(0, -1); }
      else s += ch;
    };
    inp.on('data', on);
  });
}
async function cli(args) {
  const [cmd, sub, name, role] = args;
  if (cmd === 'user') {
    if (sub === 'list') { Object.entries(users).forEach(([n, u]) => console.log(n.padEnd(20), u.role)); return; }
    if (!name || !USER_RE.test(name)) { console.log('Ime: 2–40 znakova (slova, brojevi, . _ @ -).'); process.exit(1); }
    if (sub === 'del') { delete users[name]; writeJson(F_USERS, users); for (const t in sessions) if (sessions[t].user === name) delete sessions[t]; writeJson(F_SESS, sessions); console.log('Obrisan:', name); return; }
    if (sub === 'role') { if (!users[name] || !ROLES.includes(role)) { console.log('Nepoznat korisnik ili uloga (admin|edit|view).'); process.exit(1); } users[name].role = role; writeJson(F_USERS, users); console.log('Uloga promijenjena.'); return; }
    if (sub === 'add' || sub === 'passwd') {
      if (sub === 'add' && !ROLES.includes(role)) { console.log('Uloga mora biti: admin, edit ili view.'); process.exit(1); }
      if (sub === 'passwd' && !users[name]) { console.log('Nepoznat korisnik.'); process.exit(1); }
      const p1 = process.env.TRACKER_PASSWORD || await askHidden('Lozinka (najmanje 10 znakova): ');
      if (p1.length < 10) { console.log('Lozinka je prekratka.'); process.exit(1); }
      if (!process.env.TRACKER_PASSWORD) { const p2 = await askHidden('Ponovite lozinku: '); if (p1 !== p2) { console.log('Lozinke se ne poklapaju.'); process.exit(1); } }
      setUser(name, p1, sub === 'add' ? role : users[name].role);
      console.log(sub === 'add' ? 'Korisnik dodat: ' + name + ' (' + role + ')' : 'Lozinka promijenjena.'); return;
    }
  }
  if (cmd === 'import') {
    const raw = readJson(path.resolve(sub || ''), null);
    if (!raw || !raw.collections) { console.log('Fajl nije ispravan izvoz Trackera.'); process.exit(1); }
    const n = importData(raw, 'uvoz (komandna linija)');
    console.log('Uvezeno dokumenata:', n); return;
  }
  console.log('Nepoznata komanda. Pogledajte uputstvo na vrhu server.js.'); process.exit(1);
}
function importData(raw, who) {
  if (Object.keys(db.akt).length) backupNow('prije-uvoza');
  let n = 0; const now = new Date().toISOString();
  COLS.forEach(c => {
    const src = raw.collections[c] || {}; db[c] = {};
    for (const id in src) { if (!validId(id)) continue; db[c][id] = { data: src[id], version: 1, updatedAt: now }; n++; }
  });
  saveDb(); appendLog({ ts: now, user: who, col: '*', id: '*', op: 'import', ch: { dokumenata: [null, n] } });
  return n;
}
function backupNow(tag) { if (fs.existsSync(F_DB)) fs.copyFileSync(F_DB, path.join(D_BAK, 'db-' + tag + '-' + Date.now() + '.json')); }

/* ---------- log ---------- */
let logCache = [];
try { logCache = fs.readFileSync(F_LOG, 'utf8').split('\n').filter(Boolean).slice(-5000).map(l => JSON.parse(l)); } catch (e) { }
function appendLog(e) { fs.appendFileSync(F_LOG, JSON.stringify(e) + '\n'); logCache.push(e); if (logCache.length > 5000) logCache.shift(); }
function logUser(e) { appendLog(e); broadcast({ logOnly: true, log: e }); }
const SKIP = new Set(['changedAt']);
function diff(a, b) {
  const ch = {}; a = a || {}; b = b || {};
  new Set([...Object.keys(a), ...Object.keys(b)]).forEach(k => {
    if (SKIP.has(k)) return;
    const x = a[k] === undefined ? null : a[k], y = b[k] === undefined ? null : b[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) ch[k] = [x, y];
  });
  return ch;
}

/* ---------- http helpers ---------- */
const validId = id => /^[A-Za-z0-9_-]{1,40}$/.test(id);
function send(res, code, obj, headers) { const b = JSON.stringify(obj); res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {})); res.end(b); }
function body(req, max) {
  return new Promise((ok, bad) => { let n = 0, chunks = []; req.on('data', c => { n += c.length; if (n > max) { bad(new Error('too_large')); req.destroy(); } else chunks.push(c); }); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { bad(new Error('bad_json')); } }); req.on('error', bad); });
}
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const isHttps = req => req.headers['x-forwarded-proto'] === 'https';
function session(req) {
  const t = cookies(req).ekt; const s = t && sessions[t];
  if (!s) return null; if (s.exp < Date.now() || !users[s.user]) { delete sessions[t]; writeJson(F_SESS, sessions); return null; }
  return { token: t, user: s.user, role: users[s.user].role };
}
const ipOf = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
const attempts = new Map();
function limited(ip) { const now = Date.now(); const a = (attempts.get(ip) || []).filter(t => now - t < 15 * 60e3); attempts.set(ip, a); return a.length >= 10; }
function sameOrigin(req) { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch (e) { return false; } }

/* ---------- live updates (SSE) ---------- */
const clients = new Set();
function broadcast(msg) { const s = 'data: ' + JSON.stringify(msg) + '\n\n'; clients.forEach(c => { try { c.write(s); } catch (e) { } }); }
setInterval(() => clients.forEach(c => { try { c.write(': ping\n\n'); } catch (e) { } }), 25e3).unref();

/* ---------- static ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
function serveStatic(req, res, p) {
  if (p === '/') p = '/index.html';
  const f = path.normalize(path.join(PUB, p));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, SEC); return res.end('Nije pronađeno'); }
  res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': p === '/index.html' ? 'no-cache' : 'public, max-age=3600' }, SEC));
  fs.createReadStream(f).pipe(res);
}

/* ---------- api ---------- */
async function api(req, res, p, q) {
  if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'Zahtjev nije dozvoljen.', code: 'forbidden' });

  if (p === '/api/login' && req.method === 'POST') {
    const ip = ipOf(req); if (limited(ip)) return send(res, 429, { error: 'Previše pokušaja. Pokušajte ponovo za 15 minuta.', code: 'rate' });
    let b; try { b = await body(req, 4096); } catch (e) { return send(res, 400, { error: 'Neispravan zahtjev.' }); }
    const u = String(b.user || '').trim(), pw = String(b.pass || '');
    if (!checkPw(u, pw)) { attempts.get(ip).push(Date.now()); return send(res, 401, { error: 'Pogrešno korisničko ime ili lozinka.', code: 'bad_login' }); }
    const t = crypto.randomBytes(32).toString('hex');
    sessions[t] = { user: u, exp: Date.now() + SESSION_DAYS * 864e5 }; writeJson(F_SESS, sessions);
    return send(res, 200, { user: u, role: users[u].role }, { 'Set-Cookie': `ekt=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${isHttps(req) ? '; Secure' : ''}` });
  }
  const s = session(req);
  if (p === '/api/logout' && req.method === 'POST') { if (s) { delete sessions[s.token]; writeJson(F_SESS, sessions); } return send(res, 200, { ok: true }, { 'Set-Cookie': 'ekt=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }); }
  if (!s) return send(res, 401, { error: 'Potrebna je prijava.', code: 'unauthenticated', noUsers: !Object.keys(users).length });

  if (p === '/api/password' && req.method === 'POST') {
    let b; try { b = await body(req, 4096); } catch (e) { return send(res, 400, { error: 'Neispravan zahtjev.' }); }
    if (!checkPw(s.user, String(b.old || ''))) return send(res, 400, { error: 'Trenutna lozinka nije tačna.' });
    if (String(b.pass || '').length < 10) return send(res, 400, { error: 'Nova lozinka mora imati najmanje 10 znakova.' });
    setUser(s.user, String(b.pass), users[s.user].role);
    for (const t in sessions) if (sessions[t].user === s.user && t !== s.token) delete sessions[t]; writeJson(F_SESS, sessions);
    logUser({ ts: new Date().toISOString(), user: s.user, col: 'korisnici', id: s.user, op: 'update', ch: { lozinka: [null, 'promijenjena'] } });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/users') {
    if (s.role !== 'admin') return send(res, 403, { error: 'Samo administrator upravlja korisnicima.', code: 'forbidden' });
    if (req.method === 'GET') return send(res, 200, { users: Object.entries(users).map(([n, u]) => ({ name: n, role: u.role })).sort((a, b) => a.name.localeCompare(b.name)) });
    if (req.method === 'POST') {
      let b; try { b = await body(req, 4096); } catch (e) { return send(res, 400, { error: 'Neispravan zahtjev.' }); }
      const n = String(b.name || '').trim(), role = String(b.role || ''), pw = b.pass == null ? '' : String(b.pass);
      if (!USER_RE.test(n)) return send(res, 400, { error: 'Ime: 2–40 znakova (slova, brojevi, . _ @ -).' });
      if (!ROLES.includes(role)) return send(res, 400, { error: 'Nepoznata uloga.' });
      const exists = !!users[n];
      if (!exists && pw.length < 10) return send(res, 400, { error: 'Lozinka mora imati najmanje 10 znakova.' });
      if (pw && pw.length < 10) return send(res, 400, { error: 'Lozinka mora imati najmanje 10 znakova.' });
      if (exists && n === s.user && role !== 'admin') return send(res, 400, { error: 'Ne možete sebi ukloniti administratorsku ulogu.' });
      const before = exists ? users[n].role : null;
      if (pw) setUser(n, pw, role); else { users[n].role = role; writeJson(F_USERS, users); }
      if (pw && exists) { for (const t in sessions) if (sessions[t].user === n && t !== s.token) delete sessions[t]; writeJson(F_SESS, sessions); }
      const ch = {}; if (before !== role) ch.uloga = [before, role]; if (pw && exists) ch.lozinka = [null, 'promijenjena'];
      logUser({ ts: new Date().toISOString(), user: s.user, col: 'korisnici', id: n, op: exists ? 'update' : 'create', ch });
      return send(res, 200, { ok: true });
    }
  }
  const um = /^\/api\/users\/([a-zA-Z0-9._@-]{2,40})$/.exec(p);
  if (um && req.method === 'DELETE') {
    if (s.role !== 'admin') return send(res, 403, { error: 'Samo administrator upravlja korisnicima.', code: 'forbidden' });
    const n = um[1]; if (n === s.user) return send(res, 400, { error: 'Ne možete obrisati sopstveni nalog.' });
    if (!users[n]) return send(res, 404, { error: 'Korisnik ne postoji.' });
    delete users[n]; writeJson(F_USERS, users); for (const t in sessions) if (sessions[t].user === n) delete sessions[t]; writeJson(F_SESS, sessions);
    logUser({ ts: new Date().toISOString(), user: s.user, col: 'korisnici', id: n, op: 'delete', ch: {} });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/me') return send(res, 200, { user: s.user, role: s.role, empty: !Object.keys(db.akt).length });
  if (p === '/api/data' && req.method === 'GET') return send(res, 200, { data: db });
  if (p === '/api/log' && req.method === 'GET') {
    const lim = Math.min(+q.get('limit') || 1500, 5000), id = q.get('id');
    let l = logCache; if (id) l = l.filter(e => e.id === id);
    return send(res, 200, { log: l.slice(-lim) });
  }
  if (p === '/api/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  if (p === '/api/import' && req.method === 'POST') {
    if (s.role !== 'admin') return send(res, 403, { error: 'Uvoz može samo administrator.', code: 'forbidden' });
    let b; try { b = await body(req, 20e6); } catch (e) { return send(res, 400, { error: 'Fajl nije ispravan.' }); }
    if (!b.collections) return send(res, 400, { error: 'Fajl nije izvoz Trackera.' });
    const n = importData(b, s.user); broadcast({ reload: true }); return send(res, 200, { ok: true, n });
  }
  const m = /^\/api\/doc\/([a-z]+)\/([A-Za-z0-9_-]{1,40})$/.exec(p);
  if (m && req.method === 'PUT') {
    if (s.role === 'view') return send(res, 403, { error: 'Imate pravo samo na pregled.', code: 'forbidden' });
    const [, col, id] = m; if (!COLS.includes(col)) return send(res, 400, { error: 'Nepoznata kolekcija.' });
    let b; try { b = await body(req, 512e3); } catch (e) { return send(res, 400, { error: 'Neispravan zahtjev.', code: 'invalid_argument' }); }
    const op = b.op, cur = db[col][id], before = cur ? cur.data : null;
    let after;
    if (op === 'delete') { if (!cur) return send(res, 200, { col, id, deleted: true }); delete db[col][id]; after = null; }
    else {
      if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) return send(res, 400, { error: 'Neispravni podaci.', code: 'invalid_argument' });
      if (op === 'update') { if (!cur) return send(res, 404, { error: 'Dokument ne postoji.', code: 'not_found' }); after = Object.assign({}, cur.data, b.data); }
      else if (op === 'set') after = b.data;
      else return send(res, 400, { error: 'Nepoznata operacija.' });
      db[col][id] = { data: after, version: (cur ? cur.version : 0) + 1, updatedAt: new Date().toISOString() };
    }
    saveDb();
    const ch = diff(before, after); const entry = { ts: new Date().toISOString(), user: s.user, col, id, op: !cur ? 'create' : op, ch };
    if (Object.keys(ch).length || op !== 'update') appendLog(entry);
    const msg = after ? { col, id, data: after, version: db[col][id].version, log: entry } : { col, id, deleted: true, log: entry };
    broadcast(msg); return send(res, 200, msg);
  }
  return send(res, 404, { error: 'Nepoznata adresa.' });
}

if (process.argv.length > 2) { cli(process.argv.slice(2)); }
else {
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/api/')) api(req, res, u.pathname, u.searchParams).catch(e => { console.error(e); send(res, 500, { error: 'Greška na serveru.' }); });
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, decodeURIComponent(u.pathname));
    else { res.writeHead(405); res.end(); }
  }).listen(...(typeof PORT === 'number' && HOST ? [PORT, HOST] : [PORT]), () => {
    console.log(`e-KSCG Tracker radi na ${typeof PORT === 'number' ? 'http://' + (HOST || '0.0.0.0') + ':' + PORT : PORT} · podaci: ${DATA}`);
    if (!Object.keys(users).length) console.log('UPOZORENJE: nema korisnika. Dodajte administratora: node server.js user add <ime> admin');
  });
}
