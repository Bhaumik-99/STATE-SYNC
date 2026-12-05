/**
 * StateSync Web — zero-dependency sync server.
 *
 *  - Serves the static web app from /public
 *  - Stores every "space" (a user's workspace shared across their devices) as a JSON file
 *  - Field-level Last-Writer-Wins registers ordered by Hybrid Logical Clocks
 *  - Detects concurrent edits (incl. edit-vs-delete) and records conflicts for review
 *  - Pushes realtime updates over Server-Sent Events (works on any free host)
 *  - Enforces permissions (owner / editor / viewer) on every write
 *
 * Run:  node server.js     (PORT env var optional, default 3000)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAX_LOG = 4000;           // ops kept for incremental catch-up
const MAX_BODY = 2 * 1024 * 1024;
const SPACE_RE = /^[A-Z0-9]{6}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/* ------------------------------------------------------------------ */
/* Space storage                                                       */
/* ------------------------------------------------------------------ */
const spaces = new Map();      // id -> space
const streams = new Map();     // id -> Set<{res, deviceId}>
const saveTimers = new Map();
const appliedIds = new Map();  // id -> Set(op ids) (dedupe for retried / beacon pushes)

function newSpace(id) {
  return { id, createdAt: Date.now(), seq: 0, logStart: 1, regs: {}, log: [], conflicts: [], sessions: {}, devices: {} };
}

function loadSpace(id, create) {
  if (spaces.has(id)) return spaces.get(id);
  const file = path.join(DATA_DIR, id + '.json');
  let s = null;
  try { if (fs.existsSync(file)) s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Corrupt space file', id, e.message); }
  if (!s) {
    if (!create) return null;
    s = newSpace(id);
  }
  spaces.set(id, s);
  return s;
}

function scheduleSave(space) {
  if (saveTimers.has(space.id)) return;
  saveTimers.set(space.id, setTimeout(() => {
    saveTimers.delete(space.id);
    const file = path.join(DATA_DIR, space.id + '.json');
    const tmp = file + '.tmp';
    fs.writeFile(tmp, JSON.stringify(space), (err) => {
      if (err) return console.error('save failed', err.message);
      fs.rename(tmp, file, (e) => e && console.error('rename failed', e.message));
    });
  }, 400));
}

function roleOf(space, deviceId) {
  const owner = space.regs['space.owner'];
  if (owner && owner.v === deviceId) return 'owner';
  const r = space.regs['role:' + deviceId];
  return (r && r.v) || 'editor';
}

/* ------------------------------------------------------------------ */
/* Conflict-aware op application                                       */
/* ------------------------------------------------------------------ */
function sameValue(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function upsertConflict(space, c) {
  const existing = space.conflicts.find((x) => !x.resolved && x.key === c.key);
  if (existing) {
    Object.assign(existing, { a: c.a, b: c.b, winner: c.winner, at: c.at, kind: c.kind });
    return existing;
  }
  c.id = 'c_' + crypto.randomBytes(5).toString('hex');
  space.conflicts.push(c);
  // keep the list bounded: drop oldest resolved first
  while (space.conflicts.length > 80) {
    const i = space.conflicts.findIndex((x) => x.resolved);
    space.conflicts.splice(i >= 0 ? i : 0, 1);
  }
  return c;
}

function entityPrefix(key) {
  let m = key.match(/^(d:[^.]+\.w:[^.]+)\.(.+)$/);
  if (m) return { prefix: m[1], field: m[2] };
  m = key.match(/^(d:[^.]+)\.(.+)$/);
  if (m && !m[2].startsWith('w:')) return { prefix: m[1], field: m[2] };
  return null;
}

/** Apply one op. Returns {entry, conflicts:[...]} */
function applyOp(space, op) {
  const touched = [];
  const cur = space.regs[op.key];

  // 1) Concurrent write to the same field by a different device that the author had not seen
  if (cur && cur.d !== op.d && cur.s > op.seen && !sameValue(cur.v, op.v)) {
    const winner = op.t > cur.t ? 'b' : 'a';
    touched.push(upsertConflict(space, {
      kind: 'concurrent', key: op.key, at: Date.now(), resolved: false, winner,
      a: { v: cur.v, t: cur.t, d: cur.d }, b: { v: op.v, t: op.t, d: op.d },
    }));
  }

  // 2) Edit of an entity that another device deleted meanwhile
  const ent = entityPrefix(op.key);
  if (ent && ent.field !== 'deleted') {
    const del = space.regs[ent.prefix + '.deleted'];
    if (del && del.v === true && del.d !== op.d && del.s > op.seen) {
      touched.push(upsertConflict(space, {
        kind: 'edit-deleted', key: ent.prefix + '.deleted', at: Date.now(), resolved: false, winner: 'a',
        a: { v: true, t: del.t, d: del.d }, b: { v: false, t: op.t, d: op.d, field: ent.field, fieldValue: op.v },
      }));
    }
  }

  space.seq += 1;
  const entry = { id: op.id, key: op.key, v: op.v, t: op.t, d: op.d, s: space.seq };
  if (!cur || op.t > cur.t) space.regs[op.key] = { v: op.v, t: op.t, d: op.d, s: space.seq };
  space.log.push(entry);
  if (space.log.length > MAX_LOG) {
    space.log.splice(0, space.log.length - MAX_LOG);
    space.logStart = space.log[0].s;
  }
  return { entry, conflicts: touched };
}

function validOp(op, deviceId) {
  return op && typeof op.key === 'string' && op.key.length > 0 && op.key.length < 200 &&
    typeof op.t === 'string' && op.t.length < 80 && op.d === deviceId &&
    typeof op.id === 'string' && op.id.length < 80 && typeof op.seen === 'number' && 'v' in op;
}

function canWrite(space, deviceId, key) {
  const role = roleOf(space, deviceId);
  if (role === 'viewer') return 'Viewers cannot edit this space';
  if ((key.startsWith('role:') || key === 'space.owner') && role !== 'owner') return 'Only the owner can change permissions';
  return null;
}

/* ------------------------------------------------------------------ */
/* Realtime (SSE)                                                      */
/* ------------------------------------------------------------------ */
function broadcast(spaceId, msg, exceptRes) {
  const set = streams.get(spaceId);
  if (!set) return;
  const data = `data: ${JSON.stringify(msg)}\n\n`;
  for (const c of [...set]) {
    if (c.res === exceptRes) continue;
    try { c.res.write(data); } catch { set.delete(c); }
  }
}

function onlineDevices(spaceId) {
  const set = streams.get(spaceId);
  return set ? [...new Set([...set].map((c) => c.deviceId))] : [];
}

function publicConflicts(space) {
  // unresolved + the 20 most recently resolved
  const unresolved = space.conflicts.filter((c) => !c.resolved);
  const resolved = space.conflicts.filter((c) => c.resolved).slice(-20);
  return unresolved.concat(resolved);
}

function snapshotRegs(space) {
  const out = {};
  for (const k in space.regs) { const r = space.regs[k]; out[k] = { v: r.v, t: r.t, d: r.d }; }
  return out;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname, url) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') {
    const isApp = url && (url.searchParams.has('space') || url.searchParams.has('as') || url.searchParams.has('tab'));
    rel = isApp ? '/index.html' : '/landing.html';
  }
  if (rel === '/app' || rel === '/app/') rel = '/index.html';
  if (rel === '/landing' || rel === '/landing/') rel = '/landing.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA fallback
      if (!path.extname(rel)) return serveStatic(req, res, '/index.html');
      res.writeHead(404); return res.end('Not found');
    }
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (rel === '/sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
async function handleSync(req, res, space) {
  const body = await readBody(req);
  const dev = body.device || {};
  const deviceId = String(dev.id || '').slice(0, 64);
  if (!deviceId) return sendJson(res, 400, { error: 'device.id required' });
  const now = Date.now();

  // register / refresh device
  const known = space.devices[deviceId];
  space.devices[deviceId] = {
    id: deviceId,
    name: String(dev.name || (known && known.name) || 'Unknown device').slice(0, 60),
    kind: ['laptop', 'tablet', 'phone', 'desktop'].includes(dev.kind) ? dev.kind : 'laptop',
    browser: String(dev.browser || '').slice(0, 30),
    os: String(dev.os || '').slice(0, 30),
    firstSeen: known ? known.firstSeen : now,
    lastSeen: now,
  };
  const newDevice = !known;

  // Server amnesia recovery: free hosts often have ephemeral disks. If this space is
  // brand new on the server but a device still holds the full state, let it re-seed.
  const pristine = Object.keys(space.regs).every((k) => k === 'space.owner' && space.regs[k].d === '~server');
  if (body.seed && typeof body.seed === 'object' && pristine) {
    const devices = space.devices;
    Object.assign(space, newSpace(space.id), { devices });
    for (const [k, r] of Object.entries(body.seed)) {
      if (k.length < 200 && r && typeof r.t === 'string' && 'v' in r) {
        applyOp(space, { id: 'seed', key: k, v: r.v, t: r.t, d: String(r.d || deviceId).slice(0, 64), seen: Number.MAX_SAFE_INTEGER });
      }
    }
    console.log(`space ${space.id} re-seeded by ${deviceId} (${space.seq} fields)`);
  }

  // first device ever becomes the owner
  const serverEntries = [];
  if (!space.regs['space.owner']) {
    const op = { id: 'srv_' + now, key: 'space.owner', v: deviceId, t: now.toString(36).padStart(9, '0') + ':0000:~server', d: '~server', seen: space.seq };
    serverEntries.push(applyOp(space, op).entry);
  }

  const applied = []; const rejected = []; const touched = new Map();
  const seenIds = appliedIds.get(space.id) || new Set();
  appliedIds.set(space.id, seenIds);

  for (const op of Array.isArray(body.ops) ? body.ops.slice(0, 2000) : []) {
    if (!validOp(op, deviceId)) { rejected.push({ id: op && op.id, reason: 'invalid op' }); continue; }
    if (seenIds.has(op.id)) { applied.push(op.id); continue; }
    const denied = canWrite(space, deviceId, op.key);
    if (denied) { rejected.push({ id: op.id, key: op.key, reason: denied }); continue; }
    const { entry, conflicts } = applyOp(space, op);
    serverEntries.push(entry);
    conflicts.forEach((c) => touched.set(c.id, c));
    applied.push(op.id);
    seenIds.add(op.id);
    if (op.resolves) {
      const c = space.conflicts.find((x) => x.id === op.resolves);
      if (c && !c.resolved) { Object.assign(c, { resolved: true, resolvedBy: deviceId, resolvedAt: now, choice: op.v }); touched.set(c.id, c); }
    }
  }
  if (seenIds.size > 20000) appliedIds.set(space.id, new Set([...seenIds].slice(-10000)));

  // acknowledge conflicts without changing the value ("keep current")
  for (const id of Array.isArray(body.acks) ? body.acks : []) {
    const c = space.conflicts.find((x) => x.id === id);
    if (c && !c.resolved) { Object.assign(c, { resolved: true, resolvedBy: deviceId, resolvedAt: now, choice: 'kept' }); touched.set(c.id, c); }
  }

  // session (the device's live operational state)
  let sessionChanged = false;
  if (body.session && typeof body.session === 'object') {
    const json = JSON.stringify(body.session);
    if (json.length < 400000) {
      space.sessions[deviceId] = { session: body.session, at: Number(body.session.updatedAt) || now };
      sessionChanged = true;
    }
  }

  if (serverEntries.length || touched.size || sessionChanged || newDevice) scheduleSave(space);

  // realtime fan-out to other connected devices
  if (serverEntries.length) broadcast(space.id, { type: 'ops', from: serverEntries[0].s, to: space.seq, ops: serverEntries });
  if (touched.size) broadcast(space.id, { type: 'conflicts', conflicts: publicConflicts(space) });
  if (sessionChanged) broadcast(space.id, { type: 'session', deviceId, session: space.sessions[deviceId] });
  if (newDevice || sessionChanged) broadcast(space.id, { type: 'devices', devices: space.devices });

  // response: everything the client has not seen yet
  const since = Math.min(Number(body.since) || 0, space.seq);
  const resp = {
    seq: space.seq, applied, rejected,
    conflicts: publicConflicts(space),
    devices: space.devices,
    sessions: space.sessions,
    online: onlineDevices(space.id),
    serverTime: now,
  };
  if (since === 0 || since < space.logStart - 1) { resp.snapshot = true; resp.regs = snapshotRegs(space); }
  else resp.ops = space.log.filter((e) => e.s > since);
  sendJson(res, 200, resp);
}

function handleEvents(req, res, space, deviceId) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const client = { res, deviceId };
  if (!streams.has(space.id)) streams.set(space.id, new Set());
  streams.get(space.id).add(client);
  res.write(`data: ${JSON.stringify({ type: 'hello', seq: space.seq, online: onlineDevices(space.id) })}\n\n`);
  broadcast(space.id, { type: 'presence', online: onlineDevices(space.id) }, res);
  const ping = setInterval(() => {
    try { res.write(`data: ${JSON.stringify({ type: 'ping' })}\n\n`); } catch { clearInterval(ping); }
  }, 20000);
  req.on('close', () => {
    clearInterval(ping);
    const set = streams.get(space.id);
    if (set) { set.delete(client); if (!set.size) streams.delete(space.id); }
    broadcast(space.id, { type: 'presence', online: onlineDevices(space.id) });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/api/health') return sendJson(res, 200, { ok: true, spaces: spaces.size, time: Date.now() });

    const m = p.match(/^\/api\/spaces\/([^/]+)(\/[a-z]+)?$/);
    if (m) {
      const id = m[1].toUpperCase();
      if (!SPACE_RE.test(id)) return sendJson(res, 400, { error: 'Invalid space code' });
      const action = m[2] || '';

      if (action === '' && req.method === 'GET') {
        const space = loadSpace(id, false);
        if (!space) return sendJson(res, 404, { error: 'Space not found' });
        const name = space.regs['space.name'];
        return sendJson(res, 200, { id, name: name ? name.v : 'Untitled space', devices: Object.keys(space.devices).length, createdAt: space.createdAt });
      }
      if (action === '/sync' && req.method === 'POST') {
        const create = url.searchParams.get('create') === '1';
        const space = loadSpace(id, create);
        if (!space) return sendJson(res, 404, { error: 'Space not found' });
        return await handleSync(req, res, space);
      }
      if (action === '/events' && req.method === 'GET') {
        const space = loadSpace(id, false);
        if (!space) return sendJson(res, 404, { error: 'Space not found' });
        return handleEvents(req, res, space, String(url.searchParams.get('device') || 'anon').slice(0, 64));
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }
    if (p.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, p, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: e.message || 'Server error' });
  }
});

server.listen(PORT, () => {
  console.log(`\n  StateSync Web running →  http://localhost:${PORT}\n`);
});

function flushAll() {
  for (const s of spaces.values()) {
    try { fs.writeFileSync(path.join(DATA_DIR, s.id + '.json'), JSON.stringify(s)); } catch (e) { /* ignore */ }
  }
}
process.on('SIGINT', () => { flushAll(); process.exit(0); });
process.on('SIGTERM', () => { flushAll(); process.exit(0); });
