// StateSync core state engine
//  - Document = map of field-level LWW registers  key -> {v, t, d}
//      t = Hybrid Logical Clock timestamp (lexicographically sortable), d = author device
//  - Outbox  = local ops not yet acknowledged by the server (survives offline + reloads)
//  - Session = the device's *operational* state: route, workflow stage, selection,
//      dialogs, half-finished actions, temp calculations, viewport, caret position…
import { clone, same, setPath, debounce, uid } from './util.js';
import { idbGet, idbSet } from './persist.js';

/* ---------------- Hybrid Logical Clock ---------------- */
export class HLC {
  constructor(node, l = 0, c = 0) { this.node = node; this.l = l; this.c = c; }
  static parse(ts) {
    const [l, c] = String(ts).split(':');
    return { l: parseInt(l, 36) || 0, c: parseInt(c, 36) || 0 };
  }
  fmt() { return this.l.toString(36).padStart(9, '0') + ':' + this.c.toString(36).padStart(4, '0') + ':' + this.node; }
  now() {
    const p = Date.now();
    if (p > this.l) { this.l = p; this.c = 0; } else this.c += 1;
    return this.fmt();
  }
  recv(ts) {
    const r = HLC.parse(ts); const p = Date.now();
    const nl = Math.max(this.l, r.l, p);
    if (nl === this.l && nl === r.l) this.c = Math.max(this.c, r.c) + 1;
    else if (nl === this.l) this.c += 1;
    else if (nl === r.l) this.c = r.c + 1;
    else this.c = 0;
    this.l = nl;
  }
}
export const tsTime = (ts) => HLC.parse(ts).l;

/* ---------------- Workflow definition ---------------- */
export const STAGES = [
  { id: 'setup', label: 'Setup', icon: 'pen', hint: 'Name, purpose & audience' },
  { id: 'build', label: 'Build', icon: 'grid', hint: 'Lay out widgets on the canvas' },
  { id: 'data', label: 'Data', icon: 'database', hint: 'Bind numbers & calculations' },
  { id: 'publish', label: 'Publish', icon: 'rocket', hint: 'Review changes & go live' },
];

export function defaultSession() {
  return {
    v: 1,
    updatedAt: 0,
    route: { name: 'home', did: null },
    stage: {},            // did -> stage being worked on
    selected: null,       // selected widget id
    zoom: null,           // canvas zoom (null = fit)
    scroll: {},           // scroll-id -> {x,y}
    modal: null,          // open dialog incl. its partially filled form / wizard step
    pending: null,        // half-finished direct manipulation (drag / resize)
    scratch: { expr: '', history: [] }, // temporary calculations
    focus: null,          // {id, start, end} caret position
    inspectorTab: 'props',
    publish: {},          // did -> {checks:{}, note:''}
    xray: false,
    xrayTab: 'state',
  };
}

/* ---------------- Document derivation ---------------- */
function buildDoc(regs) {
  const doc = { space: {}, roles: {}, dashboards: {} };
  for (const k in regs) {
    const r = regs[k];
    if (k.startsWith('role:')) { doc.roles[k.slice(5)] = r.v; continue; }
    const parts = k.split('.');
    let node = doc;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const last = i === parts.length - 1;
      let container = node, name = p;
      if (p.startsWith('d:')) { container = node.dashboards || (node.dashboards = {}); name = p.slice(2); }
      else if (p.startsWith('w:')) { container = node.widgets || (node.widgets = {}); name = p.slice(2); }
      if (last) container[name] = r.v;
      else {
        if (typeof container[name] !== 'object' || container[name] === null) container[name] = {};
        node = container[name];
        if (p.startsWith('d:') || p.startsWith('w:')) node.id = name;
        if (i === 0 && p.startsWith('d:') && (!node._t || r.t > node._t)) { node._t = r.t; node._by = r.d; }
      }
    }
  }
  for (const d of Object.values(doc.dashboards)) { d.widgets = d.widgets || {}; }
  return doc;
}

export class Store {
  constructor() {
    this.listeners = new Set();
    this.docVersion = 0;
    this._doc = null; this._docV = -1;
    this.persistSoon = debounce(() => this.persistNow(), 120);
    this.sessionDirty = false;
    this.onLocalOp = null;      // hook set by sync
    this.onSessionChange = null;
  }

  async init({ spaceId, deviceId }) {
    this.spaceId = spaceId;
    this.deviceId = deviceId;
    this.key = `snap:${spaceId}:${deviceId}`;
    const snap = await idbGet(this.key);
    this.restoredFromDisk = !!snap;
    this.regs = snap?.regs || {};
    this.outbox = snap?.outbox || [];
    this.lastSeq = snap?.lastSeq || 0;
    this.conflicts = snap?.conflicts || [];
    this.devices = snap?.devices || {};
    this.sessions = snap?.sessions || {};
    this.session = Object.assign(defaultSession(), snap?.session || {});
    this.activity = snap?.activity || [];
    this.checkpoints = snap?.checkpoints || [];
    this.opCounter = snap?.opCounter || 0;
    this.lastSyncAt = snap?.lastSyncAt || 0;
    this.hlc = new HLC(deviceId, snap?.hlc?.l || 0, snap?.hlc?.c || 0);
    this.online = [];
    this.undoStack = [];
    this.redoStack = [];
    this.docVersion++;
  }

  snapshot() {
    return {
      regs: this.regs, outbox: this.outbox, lastSeq: this.lastSeq, conflicts: this.conflicts,
      devices: this.devices, sessions: this.sessions, session: this.session, activity: this.activity,
      checkpoints: this.checkpoints, opCounter: this.opCounter, hlc: { l: this.hlc.l, c: this.hlc.c },
      lastSyncAt: this.lastSyncAt, savedAt: Date.now(),
    };
  }
  persistNow() { return idbSet(this.key, this.snapshot()); }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(reason) { this.persistSoon(); for (const fn of this.listeners) fn(reason); }

  /* ---------- document ---------- */
  get doc() {
    if (this._docV !== this.docVersion) { this._doc = buildDoc(this.regs); this._docV = this.docVersion; }
    return this._doc;
  }
  dashboards() {
    return Object.values(this.doc.dashboards).filter((d) => !d.deleted && d.title !== undefined)
      .sort((a, b) => (b._t || '').localeCompare(a._t || ''));
  }
  dashboard(did) { const d = this.doc.dashboards[did]; return d && !d.deleted ? d : null; }
  widgets(did) {
    const d = this.doc.dashboards[did];
    if (!d) return [];
    return Object.values(d.widgets).filter((w) => !w.deleted && w.type).sort((a, b) => (a.order || 0) - (b.order || 0));
  }
  roleOf(deviceId = this.deviceId) {
    if (this.doc.space.owner === deviceId) return 'owner';
    return this.doc.roles[deviceId] || 'editor';
  }
  canEdit() { return this.roleOf() !== 'viewer'; }

  /** Local write of one or more fields. Captured instantly, queued for sync. */
  setFields(fields, extra = {}) {
    let changed = false;
    const before = {};
    const after = {};
    for (const [key, v] of Object.entries(fields)) {
      const cur = this.regs[key];
      if (cur && same(cur.v, v) && !extra.resolves) continue;
      before[key] = cur ? clone(cur.v) : null;
      after[key] = clone(v);
      const t = this.hlc.now();
      this.regs[key] = { v: clone(v), t, d: this.deviceId };
      // Cryptographically random op id prevents collisions across tabs or restored snapshots
      const op = { id: `${this.deviceId}.${uid(10)}`, key, v: clone(v), t, d: this.deviceId, seen: this.lastSeq };
      if (extra.resolves) op.resolves = extra.resolves;
      const i = this.outbox.findIndex((o) => o.key === key);
      if (i >= 0) {
        if (this.outbox[i].resolves && !op.resolves) op.resolves = this.outbox[i].resolves;
        // Preserve earliest seen sequence so offline conflict detection stays accurate
        op.seen = Math.min(this.outbox[i].seen, op.seen);
        this.outbox[i] = op;
      } else this.outbox.push(op);
      changed = true;
    }
    if (!changed) return;
    if (!extra.noUndo) {
      const now = Date.now();
      const top = this.undoStack[this.undoStack.length - 1];
      const keys = Object.keys(after);
      // Coalesce rapid typing in the same single field into one undo step
      if (top && keys.length === 1 && Object.keys(top.after).length === 1 && keys[0] === Object.keys(top.after)[0] && now - top.at < 900) {
        top.after[keys[0]] = after[keys[0]];
        top.at = now;
      } else {
        this.undoStack.push({ before, after, at: now });
        if (this.undoStack.length > 50) this.undoStack.shift();
      }
      this.redoStack.length = 0;
    }
    this.docVersion++;
    this.emit('doc');
    this.onLocalOp && this.onLocalOp();
  }
  setField(key, v, extra) { this.setFields({ [key]: v }, extra); }

  canUndo() { return this.undoStack.length > 0 && this.canEdit(); }
  canRedo() { return this.redoStack.length > 0 && this.canEdit(); }
  undo() {
    if (!this.canUndo()) return false;
    const step = this.undoStack.pop();
    this.redoStack.push(step);
    this.setFields(step.before, { noUndo: true });
    return true;
  }
  redo() {
    if (!this.canRedo()) return false;
    const step = this.redoStack.pop();
    this.undoStack.push(step);
    this.setFields(step.after, { noUndo: true });
    return true;
  }

  /** Merge ops coming from the server (idempotent, commutative LWW). Returns number of effective changes. */
  applyRemote(ops) {
    let n = 0;
    for (const op of ops) {
      this.hlc.recv(op.t);
      const cur = this.regs[op.key];
      if (!cur || op.t > cur.t) { this.regs[op.key] = { v: op.v, t: op.t, d: op.d }; n++; }
    }
    if (n) this.docVersion++;
    return n;
  }
  applySnapshot(regs) {
    let n = 0;
    for (const k in regs) {
      const r = regs[k]; const cur = this.regs[k];
      if (r && r.t) this.hlc.recv(r.t);
      if (!cur || r.t > cur.t) { this.regs[k] = r; n++; }
    }
    if (n) this.docVersion++;
    return n;
  }

  /* ---------- session (operational state) ---------- */
  setSession(patch, { silent = false, meaningful = true } = {}) {
    const s = this.session;
    if (typeof patch === 'function') patch(s);
    else for (const [k, v] of Object.entries(patch)) {
      if (k.includes('.')) setPath(s, k, v); else s[k] = v;
    }
    if (meaningful) s.updatedAt = Date.now();
    this.sessionDirty = true;
    this.onSessionChange && this.onSessionChange();
    if (silent) this.persistSoon(); else this.emit('session');
  }

  adoptSession(other) {
    const keep = { xray: this.session.xray, xrayTab: this.session.xrayTab };
    this.session = Object.assign(defaultSession(), clone(other), keep, { updatedAt: Date.now() });
    this.sessionDirty = true;
    this.onSessionChange && this.onSessionChange();
    this.emit('session');
  }

  /* ---------- activity log & checkpoints ---------- */
  log(type, text) {
    this.activity.unshift({ at: Date.now(), type, text });
    if (this.activity.length > 80) this.activity.length = 80;
  }
  checkpoint(label) {
    const last = this.checkpoints[0];
    if (last && last.label === label && Date.now() - last.at < 4000) { last.session = clone(this.session); last.at = Date.now(); return; }
    this.checkpoints.unshift({ at: Date.now(), label, session: clone(this.session) });
    if (this.checkpoints.length > 30) this.checkpoints.length = 30;
  }
}
