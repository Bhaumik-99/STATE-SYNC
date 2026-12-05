// StateSync Web — main controller & interaction layer.
// Captures every user interaction (clicks, typing, caret position, scrolling,
// mid-drag / mid-resize positions, open dialogs, temp calculations) into the Store.
import { $, $$, uid, shortCode, clone, detectDevice, debounce, throttle, relTime } from './util.js';
import { Store, STAGES } from './store.js';
import { Sync } from './sync.js';
import { idbDel } from './persist.js';
import { morph } from './morph.js';
import {
  COLS, ROW, CANVAS_W, TYPES, TEMPLATES, HAS_SERIES,
  findSpot, snapshotOf, changesFor, describeSession, makeResolver, W_FIELDS, D_FIELDS,
} from './model.js';
import { renderApp, stageOf, sampleFor, parseBulk } from './views.js';
import { evaluate } from './expr.js';

const root = $('#app');

/* ---------------- Device identity & theme ---------------- */
const params = new URLSearchParams(location.search);
const simSlot = params.get('as'); // e.g. ?as=tablet-1 for multi-device testing on one machine
const LEASE_KEY = 'ss.lease.main';
const TAB_ID = sessionStorage.getItem('ss.tab.id') || ('tab_' + uid(6));
sessionStorage.setItem('ss.tab.id', TAB_ID);

function mainLeaseActive() {
  try {
    const raw = JSON.parse(localStorage.getItem(LEASE_KEY));
    return raw && raw.tab !== TAB_ID && Date.now() - raw.at < 6000;
  } catch { return false; }
}

let ownsMainLease = false;
function loadDevice() {
  // 1) Explicit simulated device slot (?as=tablet-1)
  if (simSlot) {
    const k = `ss.dev.${simSlot}`;
    try {
      const saved = JSON.parse(localStorage.getItem(k));
      if (saved && saved.id) return { dev: saved, key: k, storage: localStorage };
    } catch { /* ignore */ }
    const d = detectDevice();
    const kind = simSlot.startsWith('phone') ? 'phone' : simSlot.startsWith('tablet') ? 'tablet' : 'laptop';
    const label = { tablet: 'Tablet B', phone: 'Phone C', laptop: 'Laptop B' }[kind];
    const dev = { id: 'dev_' + uid(7), ...d, kind, name: `${label} · Simulated` };
    localStorage.setItem(k, JSON.stringify(dev));
    return { dev, key: k, storage: localStorage };
  }

  // 2) Reload/crash of an existing tab: reuse its exact sessionStorage device identity
  try {
    const tabSaved = JSON.parse(sessionStorage.getItem('ss.tab.dev'));
    if (tabSaved && tabSaved.id) {
      if (tabSaved._isMain) ownsMainLease = true;
      return { dev: tabSaved, key: tabSaved._isMain ? 'ss.dev.main' : 'ss.tab.dev', storage: tabSaved._isMain ? localStorage : sessionStorage };
    }
  } catch { /* ignore */ }

  // 3) New tab: if another tab in this browser already holds ss.dev.main, mint a distinct window device
  //    so pasting a copied link into a second tab/window works as a real second device!
  if (mainLeaseActive()) {
    const d = detectDevice();
    const count = (Number(localStorage.getItem('ss.win.seq')) || 1) + 1;
    localStorage.setItem('ss.win.seq', String(count));
    const dev = { id: 'dev_' + uid(7), ...d, name: `${d.name.split(' · ')[0]} (Window ${count}) · ${d.browser}` };
    sessionStorage.setItem('ss.tab.dev', JSON.stringify(dev));
    return { dev, key: 'ss.tab.dev', storage: sessionStorage };
  }

  // 4) Primary tab (or returning later after closing previous tabs): claim ss.dev.main
  ownsMainLease = true;
  localStorage.setItem(LEASE_KEY, JSON.stringify({ tab: TAB_ID, at: Date.now() }));
  try {
    const saved = JSON.parse(localStorage.getItem('ss.dev.main'));
    if (saved && saved.id) {
      sessionStorage.setItem('ss.tab.dev', JSON.stringify({ ...saved, _isMain: true }));
      return { dev: saved, key: 'ss.dev.main', storage: localStorage };
    }
  } catch { /* ignore */ }
  const d = detectDevice();
  const dev = { id: 'dev_' + uid(7), ...d };
  localStorage.setItem('ss.dev.main', JSON.stringify(dev));
  sessionStorage.setItem('ss.tab.dev', JSON.stringify({ ...dev, _isMain: true }));
  return { dev, key: 'ss.dev.main', storage: localStorage };
}

const devSlot = loadDevice();
const device = devSlot.dev;
const devKey = devSlot.key;

if (ownsMainLease) {
  setInterval(() => localStorage.setItem(LEASE_KEY, JSON.stringify({ tab: TAB_ID, at: Date.now() })), 2000);
  window.addEventListener('pagehide', () => {
    try {
      const cur = JSON.parse(localStorage.getItem(LEASE_KEY));
      if (cur && cur.tab === TAB_ID) localStorage.removeItem(LEASE_KEY);
    } catch { /* ignore */ }
  });
}

function saveDevice() {
  devSlot.storage.setItem(devKey, JSON.stringify(device));
  if (!simSlot) sessionStorage.setItem('ss.tab.dev', JSON.stringify(ownsMainLease ? { ...device, _isMain: true } : device));
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return ok;
}

const savedTheme = localStorage.getItem('ss.theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;

/* ---------------- App context ---------------- */
const ctx = {
  device,
  store: null,
  sync: null,
  ui: {
    onboardTab: params.get('tab') === 'join' ? 'join' : 'create',
    obName: '',
    obCode: '',
    joinError: '',
    joining: false,
    menu: null,
    resumeOffer: null,
    reconstruct: null,
    awayChanges: 0,
    flash: false,
    remoteFlash: new Set(),
    dragging: false,
    fitZoom: 1,
    toasts: [],
  },
};

let toastSeq = 0;
let suppressUnload = false;
let pendingScrollRestore = false;
let pendingFocusRestore = false;
let offeredResume = false;
let rafRender = 0;

function scheduleRender() {
  if (rafRender) return;
  rafRender = requestAnimationFrame(() => {
    rafRender = 0;
    renderNow();
  });
}

function renderNow() {
  updateFitZoom();
  morph(root, renderApp(ctx));
  if (pendingScrollRestore) { pendingScrollRestore = false; restoreScrolls(); }
  if (pendingFocusRestore) { pendingFocusRestore = false; restoreFocus(); }
}

function updateFitZoom() {
  const vp = $('.canvas-viewport');
  if (!vp) return;
  const avail = Math.max(320, vp.clientWidth - 48);
  ctx.ui.fitZoom = Math.min(1, Math.max(0.35, avail / CANVAS_W));
}

function toast(title, body = '', { kind = 'info', action = null, actionLabel = '', ms = 4800 } = {}) {
  const id = ++toastSeq;
  ctx.ui.toasts.push({ id, title, body, kind, action, actionLabel });
  if (ctx.ui.toasts.length > 4) ctx.ui.toasts.shift();
  scheduleRender();
  if (ms > 0) setTimeout(() => dismissToast(id), ms);
  return id;
}

function dismissToast(id) {
  const before = ctx.ui.toasts.length;
  ctx.ui.toasts = ctx.ui.toasts.filter((t) => t.id !== Number(id));
  if (ctx.ui.toasts.length !== before) scheduleRender();
}

/* ---------------- Space lifecycle ---------------- */
const spaceKey = simSlot ? `ss.space.${simSlot}` : (ownsMainLease ? 'ss.space.main' : `ss.space.${TAB_ID}`);

async function openSpace(spaceId, { initialName = '', seedDemo = false } = {}) {
  spaceId = spaceId.toUpperCase();
  localStorage.setItem(spaceKey, spaceId);
  const url = new URL(location.href);
  url.searchParams.set('space', spaceId);
  history.replaceState(null, '', url);

  const store = new Store();
  await store.init({ spaceId, deviceId: device.id });
  ctx.store = store;
  offeredResume = false;

  if (initialName && !store.doc.space.name) {
    store.setField('space.name', initialName);
  }
  if (seedDemo && !store.dashboards().length) {
    seedInitialDashboard(store);
  }

  // Subscribe to store changes
  store.subscribe((reason) => {
    if (reason === 'session' || reason === 'doc') syncHashFromRoute();
    scheduleRender();
  });

  // Start network sync
  let lastRole = store.roleOf();
  const sync = new Sync(store, device, {
    onStatus: () => scheduleRender(),
    onRemote: (ops) => {
      // 1) Pulse remotely edited widgets so live updates are unmistakable
      const touched = new Set();
      for (const op of ops) {
        const m = op.key.match(/^d:[^.]+\.w:([^.]+)\./);
        if (m) touched.add(m[1]);
      }
      if (touched.size) {
        for (const id of touched) ctx.ui.remoteFlash.add(id);
        setTimeout(() => { for (const id of touched) ctx.ui.remoteFlash.delete(id); scheduleRender(); }, 1000);
      }
      // 2) Clean up selection / pending drag if the widget was deleted remotely
      const did = store.session.route?.did;
      const d = did && store.dashboard(did);
      if (did && !d) {
        store.setSession((s) => { s.route = { name: 'home', did: null }; s.selected = null; s.pending = null; s.modal = null; }, { meaningful: false });
        toast('Dashboard removed', 'Deleted from another device.', { kind: 'info', ms: 4000 });
      } else if (d) {
        const sel = store.session.selected;
        if (sel && d.widgets[sel]?.deleted) {
          store.setSession((s) => { s.selected = null; if (s.pending?.wid === sel) s.pending = null; }, { meaningful: false });
          toast('Component removed', 'The selected component was deleted on another device.', { kind: 'info', ms: 3500 });
        }
      }
      // 3) If role just changed to viewer, close any open edit modal immediately
      const roleNow = store.roleOf();
      if (roleNow !== lastRole) {
        lastRole = roleNow;
        if (roleNow === 'viewer') {
          const m = store.session.modal;
          if (m && ['addWidget', 'newDash', 'confirmDelete', 'confirmDeleteDash', 'publish', 'bulk'].includes(m.type)) {
            store.setSession({ modal: null }, { meaningful: false });
          }
          toast('Permissions updated', 'This device is now view-only.', { kind: 'info', ms: 4500 });
        } else {
          toast('Permissions updated', `This device now has ${roleNow} access.`, { kind: 'ok', ms: 3500 });
        }
      }
    },
    onSynced: (remoteOps) => {
      const roleNow = store.roleOf();
      if (roleNow !== lastRole) lastRole = roleNow;
      if (!offeredResume) {
        offeredResume = true;
        checkCrossDeviceResume(remoteOps.length);
      }
    },
    onConflicts: (fresh) => {
      toast(
        `${fresh.length} conflict${fresh.length > 1 ? 's' : ''} detected`,
        'Auto-merged by latest edit. Click to review both versions.',
        { kind: 'warn', action: 'openConflictsFromToast', actionLabel: 'Review', ms: 9000 }
      );
    },
    onReconnected: ({ pushed, merged, conflicts, offlineFor }) => {
      const parts = [];
      if (pushed) parts.push(`pushed ${pushed} local edit${pushed > 1 ? 's' : ''}`);
      if (merged) parts.push(`merged ${merged} remote edit${merged > 1 ? 's' : ''}`);
      if (conflicts) parts.push(`${conflicts} conflict${conflicts > 1 ? 's' : ''} to review`);
      toast(
        `Back online after ${Math.max(1, Math.round(offlineFor / 1000))}s`,
        parts.join(' · ') || 'Everything is up to date.',
        { kind: conflicts ? 'warn' : 'ok', ms: 6000 }
      );
    },
    onRejected: (rej) => {
      toast('Edit blocked by permissions', rej[0]?.reason || 'This device is read-only.', { kind: 'err', ms: 6000 });
    },
  });
  ctx.sync = sync;
  sync.start();

  // If this device already had persisted local state (reload / crash / return), restore its viewport + focus!
  if (store.restoredFromDisk) {
    const s = store.session;
    pendingScrollRestore = true;
    pendingFocusRestore = true;
    if (s.route?.name === 'editor' && store.dashboard(s.route.did)) {
      const { items } = describeSession(s, store);
      const crashed = sessionStorage.getItem('ss.crashed') === '1';
      sessionStorage.removeItem('ss.crashed');
      if (crashed) {
        runReconstruction(items, 'local crash journal');
      } else {
        const d = store.dashboard(s.route.did);
        const stg = STAGES.find((x) => x.id === stageOf(store, d.id))?.label || 'Setup';
        toast('Session restored', `Back in “${d.title || 'Untitled'}” · ${stg} stage${s.modal ? ' · open dialog' : ''}${s.pending ? ' · unfinished move' : ''}`, { kind: 'restore', ms: 5000 });
      }
    }
  }
  renderNow();
}

function seedInitialDashboard(store) {
  const tpl = TEMPLATES.sales;
  const did = 'dash_' + uid(6);
  const fields = {
    [`d:${did}.title`]: tpl.title,
    [`d:${did}.desc`]: 'Track quarterly pipeline, win rates and revenue targets across teams.',
    [`d:${did}.audience`]: 'Executives',
    [`d:${did}.cadence`]: 'Daily',
    [`d:${did}.accent`]: 'indigo',
    [`d:${did}.stage`]: 'build',
    [`d:${did}.created`]: Date.now(),
  };
  tpl.widgets.forEach((w, idx) => {
    const wid = 'w_' + uid(6);
    for (const [k, v] of Object.entries(w)) fields[`d:${did}.w:${wid}.${k}`] = v;
    fields[`d:${did}.w:${wid}.order`] = idx;
  });
  store.setFields(fields, { noUndo: true });
  // Publish initial v1 baseline so any subsequent user edit immediately shows as an unsaved change!
  const d = store.dashboard(did);
  const snap = snapshotOf(d, store.widgets(did));
  store.setFields({
    [`d:${did}.published`]: { version: 1, at: Date.now(), by: device.id, snapshot: snap },
    [`d:${did}.ver.1`]: { version: 1, at: Date.now(), by: device.id, note: 'Initial template', changes: tpl.widgets.length },
  }, { noUndo: true });
  store.log('doc', `Created starter dashboard “${tpl.title}”`);
}

function checkCrossDeviceResume(awayChanges = 0) {
  const store = ctx.store;
  if (!store) return;
  // Find the most recent active session from ANOTHER device
  const others = Object.entries(store.sessions)
    .filter(([id, rec]) => id !== device.id && rec && rec.session && rec.at)
    .sort((a, b) => b[1].at - a[1].at);
  if (!others.length) return;

  const [otherId, rec] = others[0];
  const os = rec.session;
  const myAt = store.session.updatedAt || 0;
  // Offer handoff if this device is fresh or another device was active more recently
  const hasMeaningfulOther = os.route?.name === 'editor' && store.dashboard(os.route.did);
  if (!hasMeaningfulOther) return;
  if (!store.restoredFromDisk || rec.at > myAt + 1500) {
    ctx.ui.resumeOffer = { deviceId: otherId, session: os, at: rec.at };
    ctx.ui.awayChanges = awayChanges;
    scheduleRender();
  }
}

function runReconstruction(items, fromName) {
  ctx.ui.reconstruct = { from: fromName, items: items.slice(0, 7) };
  ctx.ui.flash = true;
  scheduleRender();
  const dur = Math.min(2600, 950 + items.length * 180);
  setTimeout(() => {
    ctx.ui.reconstruct = null;
    pendingScrollRestore = true;
    pendingFocusRestore = true;
    scheduleRender();
    setTimeout(() => { ctx.ui.flash = false; scheduleRender(); }, 1200);
  }, dur);
}

/* ---------------- Scroll & caret capture/restoration ---------------- */
function restoreScrolls() {
  const s = ctx.store?.session;
  if (!s || !s.scroll) return;
  for (const el of $$('[data-scroll-id]')) {
    const pos = s.scroll[el.dataset.scrollId];
    if (pos) { el.scrollLeft = pos.x || 0; el.scrollTop = pos.y || 0; }
  }
}

function restoreFocus() {
  const f = ctx.store?.session?.focus;
  if (!f || !f.id) return;
  const el = $(`[data-bind="${CSS.escape(f.id)}"], [data-focus-id="${CSS.escape(f.id)}"]`);
  if (!el || el.disabled) return;
  try {
    el.focus({ preventScroll: true });
    if (typeof f.start === 'number' && typeof el.setSelectionRange === 'function') {
      const len = el.value.length;
      el.setSelectionRange(Math.min(f.start, len), Math.min(f.end ?? f.start, len));
    }
  } catch { /* ignore */ }
}

const captureScroll = throttle((id, x, y) => {
  if (!ctx.store) return;
  ctx.store.setSession((s) => { s.scroll[id] = { x: Math.round(x), y: Math.round(y) }; }, { silent: true, meaningful: false });
}, 180);

const captureFocus = debounce((el) => {
  if (!ctx.store) return;
  const id = el.dataset.focusId || el.dataset.bind;
  if (!id) return;
  let start = null, end = null;
  try { start = el.selectionStart; end = el.selectionEnd; } catch { /* not selectable */ }
  ctx.store.setSession({ focus: { id, start, end } }, { silent: true, meaningful: false });
}, 160);

function syncHashFromRoute() {
  // Keep URL readable without breaking space query param
  const r = ctx.store?.session?.route;
  if (!r) return;
  const want = r.name === 'editor' && r.did ? `#${r.did}` : '';
  if (location.hash !== want) history.replaceState(null, '', location.pathname + location.search + want);
}

/* ---------------- Navigation helpers ---------------- */
function openDashboard(did) {
  const store = ctx.store;
  const d = store.dashboard(did);
  if (!d) return;
  const stg = store.session.stage[did] || d.stage || 'setup';
  store.setSession((s) => {
    s.route = { name: 'editor', did };
    s.stage[did] = stg;
    s.lastContext = { did, stage: stg, at: Date.now() };
    s.modal = null;
  });
  store.checkpoint(`Opened “${d.title || 'Untitled'}” (${stg})`);
  pendingScrollRestore = true;
}

function setStage(stage) {
  const store = ctx.store;
  const did = store.session.route?.did;
  const d = did && store.dashboard(did);
  if (!d) return;
  const reached = STAGES.findIndex((x) => x.id === (d.stage || 'setup'));
  const target = STAGES.findIndex((x) => x.id === stage);
  if (target < 0) return;
  if (target > reached && store.canEdit()) {
    store.setField(`d:${did}.stage`, stage);
  }
  store.setSession((s) => {
    s.stage[did] = stage;
    s.lastContext = { did, stage, at: Date.now() };
    if (stage === 'data' && !s.selected) {
      const first = store.widgets(did)[0];
      if (first) s.selected = first.id;
    }
  });
  ctx.ui.menu = null;
  store.checkpoint(`${d.title || 'Untitled'} → ${STAGES[target].label}`);
  pendingScrollRestore = true;
}

/* ---------------- Widget mutations ---------------- */
function addWidget(did, props) {
  const store = ctx.store;
  const widgets = store.widgets(did);
  const T = TYPES[props.type] || TYPES.kpi;
  const w = Math.min(COLS, Math.max(2, Number(props.w) || T.w));
  const h = Math.min(8, Math.max(1, Number(props.h) || T.h));
  const spot = findSpot(widgets, w, h);
  const wid = 'w_' + uid(6);
  const data = {
    type: props.type,
    title: props.title || `New ${T.label.toLowerCase()}`,
    color: props.color || store.dashboard(did)?.accent || 'indigo',
    x: spot.x, y: spot.y, w, h,
    order: widgets.length,
    ...sampleFor(props.type),
  };
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[`d:${did}.w:${wid}.${k}`] = v;
  store.setFields(fields);
  store.setSession((s) => { s.selected = wid; s.lastContext = { did, stage: stageOf(store, did), at: Date.now() }; });
  store.checkpoint(`Added “${data.title}”`);
  return wid;
}

/* ---------------- Pointer drag & resize ---------------- */
let drag = null;

function startDrag(e) {
  if (e.button !== 0) return;
  const store = ctx.store;
  if (!store || !store.canEdit()) return;
  const d = store.session.route?.name === 'editor' && store.dashboard(store.session.route.did);
  if (!d || stageOf(store, d.id) !== 'build') return;
  const wEl = e.target.closest('.widget');
  if (!wEl) return;
  const wid = wEl.dataset.wid;
  const w = store.widgets(d.id).find((x) => x.id === wid);
  if (!w) return;

  const isResize = !!e.target.closest('[data-resize]');
  const canvas = $('#canvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const colPx = rect.width / COLS;
  const rowPx = ROW * (store.session.zoom || ctx.ui.fitZoom || 1);
  const cur = store.session.pending && store.session.pending.wid === wid ? store.session.pending.to : { x: w.x, y: w.y, w: w.w, h: w.h };

  drag = {
    did: d.id, wid, type: isResize ? 'resize' : 'move',
    startX: e.clientX, startY: e.clientY,
    colPx, rowPx,
    from: { x: w.x, y: w.y, w: w.w, h: w.h },
    base: { ...cur },
    to: { ...cur },
    moved: false,
  };
  wEl.setPointerCapture && wEl.setPointerCapture(e.pointerId);
}

function moveDrag(e) {
  if (!drag) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;
  ctx.ui.dragging = true;
  const dCol = Math.round(dx / drag.colPx);
  const dRow = Math.round(dy / drag.rowPx);
  const next = { ...drag.base };
  if (drag.type === 'move') {
    next.x = Math.max(0, Math.min(COLS - next.w, drag.base.x + dCol));
    next.y = Math.max(0, drag.base.y + dRow);
  } else {
    next.w = Math.max(2, Math.min(COLS - next.x, drag.base.w + dCol));
    next.h = Math.max(1, Math.min(8, drag.base.h + dRow));
  }
  if (next.x !== drag.to.x || next.y !== drag.to.y || next.w !== drag.to.w || next.h !== drag.to.h) {
    drag.to = next;
    // Live capture of the half-finished manipulation into session.pending!
    // If the browser crashes mid-drag, or another device opens now, it sees this exact in-flight move.
    ctx.store.setSession((s) => {
      s.selected = drag.wid;
      s.pending = { type: drag.type, wid: drag.wid, from: drag.from, to: { ...next }, device: device.id };
    });
  }
}

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  ctx.ui.dragging = false;
  if (!d.moved) return;
  const samePos = d.to.x === d.from.x && d.to.y === d.from.y && d.to.w === d.from.w && d.to.h === d.from.h;
  if (!samePos) {
    ctx.store.setFields({
      [`d:${d.did}.w:${d.wid}.x`]: d.to.x,
      [`d:${d.did}.w:${d.wid}.y`]: d.to.y,
      [`d:${d.did}.w:${d.wid}.w`]: d.to.w,
      [`d:${d.did}.w:${d.wid}.h`]: d.to.h,
    });
    ctx.store.checkpoint(`${d.type === 'resize' ? 'Resized' : 'Moved'} widget`);
  }
  ctx.store.setSession({ pending: null });
}

/* ---------------- Actions ---------------- */
const actions = {
  noop() {},
  toggleTheme() {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('ss.theme', next);
    scheduleRender();
  },
  obTab(el) { ctx.ui.onboardTab = el.dataset.tab; ctx.ui.joinError = ''; scheduleRender(); },
  goHome() {
    ctx.ui.menu = null;
    ctx.store.setSession((s) => { s.route = { name: 'home', did: null }; s.modal = null; });
    pendingScrollRestore = true;
  },
  openDash(el) { openDashboard(el.dataset.did); },
  goStage(el) { setStage(el.dataset.stage); },
  nextStage() {
    const d = ctx.store.dashboard(ctx.store.session.route?.did);
    if (!d) return;
    const i = STAGES.findIndex((x) => x.id === stageOf(ctx.store, d.id));
    if (i < STAGES.length - 1) setStage(STAGES[i + 1].id);
  },
  toggleMenu(el) { ctx.ui.menu = ctx.ui.menu === el.dataset.menu ? null : el.dataset.menu; scheduleRender(); },
  closeMenu() { ctx.ui.menu = null; scheduleRender(); },
  toggleXray() { ctx.store.setSession((s) => { s.xray = !s.xray; }, { meaningful: false }); },
  xrayTab(el) { ctx.store.setSession({ xrayTab: el.dataset.tab }, { meaningful: false }); },
  toggleOffline(el) { ctx.sync.setSimulatedOffline(!!el.checked); scheduleRender(); },
  syncNow() { ctx.sync.push(); ctx.ui.menu = null; scheduleRender(); },
  copyCode() { copyText(ctx.store.spaceId); toast('Space code copied', ctx.store.spaceId, { kind: 'ok', ms: 2500 }); },
  copyLink() {
    const link = `${location.origin}/app?space=${ctx.store.spaceId}`;
    copyText(link);
    toast('Link copied', 'Open it on another browser, tab, or device to sync live.', { kind: 'ok', ms: 3400 });
  },
  undo() { if (ctx.store.undo()) toast('Undone', 'Reverted last change across devices.', { kind: 'info', ms: 1800 }); },
  redo() { if (ctx.store.redo()) toast('Redone', 'Reapplied change across devices.', { kind: 'info', ms: 1800 }); },
  openSimDevice() {
    const slot = 'tablet-' + uid(3);
    window.open(`${location.origin}/app?space=${ctx.store.spaceId}&as=${slot}`, '_blank', 'width=1120,height=780');
    ctx.store.setSession({ modal: null });
  },

  /* modals */
  openModal(el) {
    ctx.ui.menu = null;
    const type = el.dataset.type;
    if (!ctx.store.canEdit() && ['addWidget', 'newDash', 'confirmDelete', 'publish', 'bulk'].includes(type)) return;
    let modal = { type };
    if (type === 'addWidget') modal = { type, step: 1, draft: { type: 'kpi', title: '', color: ctx.store.dashboard(ctx.store.session.route.did)?.accent || 'indigo', w: 3, h: 2 } };
    if (type === 'newDash') modal = { type, step: 1, draft: { template: 'sales', title: TEMPLATES.sales.title } };
    ctx.store.setSession({ modal });
    ctx.store.checkpoint(`Opened ${type} dialog`);
  },
  closeModal() { ctx.store.setSession({ modal: null }); },
  openConflictsFromToast(el) { dismissToast(el.dataset.id); ctx.store.setSession({ modal: { type: 'conflicts' } }); },

  /* new dashboard wizard */
  pickTemplate(el) {
    const t = el.dataset.tpl;
    ctx.store.setSession((s) => {
      if (!s.modal) return;
      s.modal.draft = { template: t, title: TEMPLATES[t]?.title || 'Untitled dashboard' };
    });
  },
  newDashStep(el) {
    const dir = Number(el.dataset.dir);
    ctx.store.setSession((s) => { if (s.modal) s.modal.step = Math.max(1, Math.min(2, s.modal.step + dir)); });
  },
  createDash() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const dr = store.session.modal?.draft;
    if (!dr || !(dr.title || '').trim()) return;
    const tpl = TEMPLATES[dr.template] || TEMPLATES.blank;
    const did = 'dash_' + uid(6);
    const fields = {
      [`d:${did}.title`]: dr.title.trim(),
      [`d:${did}.desc`]: '',
      [`d:${did}.audience`]: 'My team',
      [`d:${did}.cadence`]: 'Daily',
      [`d:${did}.accent`]: 'indigo',
      [`d:${did}.stage`]: tpl.widgets.length ? 'build' : 'setup',
      [`d:${did}.created`]: Date.now(),
    };
    tpl.widgets.forEach((w, idx) => {
      const wid = 'w_' + uid(6);
      for (const [k, v] of Object.entries(w)) fields[`d:${did}.w:${wid}.${k}`] = v;
      fields[`d:${did}.w:${wid}.order`] = idx;
    });
    store.setFields(fields, { noUndo: true });
    // Store initial template baseline so the new draft starts at 0 unsaved edits
    const created = store.dashboard(did);
    store.setField(`d:${did}.baseline`, snapshotOf(created, store.widgets(did)), { noUndo: true });
    store.log('doc', `Created dashboard “${dr.title.trim()}”`);
    openDashboard(did);
  },
  askDeleteDash(el) {
    if (!ctx.store.canEdit()) return;
    ctx.store.setSession({ modal: { type: 'confirmDeleteDash', did: el.dataset.did } });
  },
  confirmDeleteDash() {
    if (!ctx.store.canEdit()) return;
    const did = ctx.store.session.modal?.did;
    if (!did) return;
    ctx.store.setField(`d:${did}.deleted`, true);
    ctx.store.setSession((s) => {
      s.modal = null;
      if (s.route?.did === did) s.route = { name: 'home', did: null };
    });
    toast('Dashboard deleted', 'Removed across all connected devices.', { kind: 'info', ms: 3000 });
  },

  /* add widget wizard */
  wizType(el) {
    const t = el.dataset.type;
    const T = TYPES[t];
    ctx.store.setSession((s) => {
      if (!s.modal) return;
      s.modal.draft = { ...(s.modal.draft || {}), type: t, w: T.w, h: T.h };
    });
  },
  wizStep(el) {
    const dir = Number(el.dataset.dir);
    ctx.store.setSession((s) => { if (s.modal) s.modal.step = Math.max(1, Math.min(3, s.modal.step + dir)); });
  },
  wizFinish() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const dr = store.session.modal?.draft;
    if (!did || !dr) return;
    addWidget(did, dr);
    store.setSession({ modal: null });
  },
  quickAdd(el) {
    const did = ctx.store.session.route?.did;
    if (!did || !ctx.store.canEdit()) return;
    addWidget(did, { type: el.dataset.type });
  },

  /* canvas / widgets */
  selectWidget(el) {
    const wid = el.dataset.wid;
    if (ctx.store.session.selected !== wid) ctx.store.setSession({ selected: wid });
  },
  deselect() { ctx.store.setSession({ selected: null }); },
  canvasBg(el, e) { if (e.target === el) ctx.store.setSession({ selected: null }); },
  zoom(el) {
    const dir = Number(el.dataset.dir);
    if (dir === 0) { ctx.store.setSession({ zoom: null }); return; }
    const cur = ctx.store.session.zoom || ctx.ui.fitZoom || 1;
    const next = Math.round(Math.max(0.4, Math.min(1.6, cur + dir * 0.15)) * 100) / 100;
    ctx.store.setSession({ zoom: next });
  },
  commitPending() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const p = store.session.pending;
    const did = store.session.route?.did;
    if (!p || !did) return;
    store.setFields({
      [`d:${did}.w:${p.wid}.x`]: p.to.x,
      [`d:${did}.w:${p.wid}.y`]: p.to.y,
      [`d:${did}.w:${p.wid}.w`]: p.to.w,
      [`d:${did}.w:${p.wid}.h`]: p.to.h,
    });
    store.setSession({ pending: null });
    toast('Move finished', 'Applied the half-finished position.', { kind: 'ok', ms: 2600 });
  },
  cancelPending() { if (!ctx.store.canEdit()) return; ctx.store.setSession({ pending: null }); },
  setDoc(el) {
    if (!ctx.store.canEdit()) return;
    ctx.store.setField(el.dataset.k, el.dataset.v);
  },
  setSes(el) { ctx.store.setSession({ [el.dataset.path]: el.dataset.v }); },
  duplicateWidget() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
    if (!w) return;
    const spot = findSpot(store.widgets(did), w.w, w.h);
    const wid = 'w_' + uid(6);
    const fields = {};
    W_FIELDS.forEach((f) => { if (w[f] !== undefined) fields[`d:${did}.w:${wid}.${f}`] = clone(w[f]); });
    fields[`d:${did}.w:${wid}.title`] = (w.title || 'Widget') + ' copy';
    fields[`d:${did}.w:${wid}.x`] = spot.x;
    fields[`d:${did}.w:${wid}.y`] = spot.y;
    fields[`d:${did}.w:${wid}.order`] = store.widgets(did).length;
    store.setFields(fields);
    store.setSession({ selected: wid });
  },
  askDelete() {
    if (!ctx.store.canEdit()) return;
    const wid = ctx.store.session.selected;
    if (wid) ctx.store.setSession({ modal: { type: 'confirmDelete', wid } });
  },
  confirmDelete() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const wid = store.session.modal?.wid;
    if (!did || !wid) return;
    store.setField(`d:${did}.w:${wid}.deleted`, true);
    store.setSession((s) => { s.modal = null; if (s.selected === wid) s.selected = null; });
    store.checkpoint('Deleted widget');
  },

  /* data stage */
  addRow() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
    if (!w) return;
    const rows = clone(w.data || []);
    rows.push({ l: `Item ${rows.length + 1}`, v: 0 });
    store.setField(`d:${did}.w:${w.id}.data`, rows);
  },
  removeRow(el) {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
    if (!w) return;
    const rows = clone(w.data || []);
    rows.splice(Number(el.dataset.row), 1);
    store.setField(`d:${did}.w:${w.id}.data`, rows);
  },
  openBulk() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
    if (!w) return;
    const text = (w.data || []).map((r) => `${r.l}, ${r.v}`).join('\n');
    store.setSession({ modal: { type: 'bulk', wid: w.id, text } });
  },
  applyBulk() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const m = store.session.modal;
    if (!did || !m) return;
    store.setField(`d:${did}.w:${m.wid}.data`, parseBulk(m.text));
    store.setSession({ modal: null });
  },
  insertRef(el) {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const token = `[${el.dataset.name}]`;
    if (el.dataset.target === 'scratch') {
      store.setSession((s) => { s.scratch.expr = (s.scratch.expr || '') + (s.scratch.expr ? ' ' : '') + token; });
    } else {
      const did = store.session.route?.did;
      const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
      if (w) store.setField(`d:${did}.w:${w.id}.formula`, (w.formula || '') + (w.formula ? ' ' : '') + token);
    }
  },
  insertFn(el) {
    if (!ctx.store.canEdit()) return;
    ctx.store.setSession((s) => { s.scratch.expr = `${el.dataset.fn}(${s.scratch.expr || ''})`; });
  },
  scratchEval() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const expr = (store.session.scratch?.expr || '').trim();
    if (!expr || !did) return;
    try {
      const result = evaluate(expr, makeResolver(store.widgets(did)));
      store.setSession((s) => {
        s.scratch.history.unshift({ expr, result, at: Date.now() });
        if (s.scratch.history.length > 20) s.scratch.history.length = 20;
        s.scratch.expr = '';
      });
    } catch (e) { toast('Invalid expression', e.message, { kind: 'err', ms: 3000 }); }
  },
  scratchReuse(el) {
    if (!ctx.store.canEdit()) return;
    const item = ctx.store.session.scratch.history[Number(el.dataset.i)];
    if (item) ctx.store.setSession((s) => { s.scratch.expr = item.expr; });
  },
  scratchRemove(el) {
    if (!ctx.store.canEdit()) return;
    ctx.store.setSession((s) => { s.scratch.history.splice(Number(el.dataset.i), 1); });
  },
  applyScratch(el) {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const w = did && store.widgets(did).find((x) => x.id === store.session.selected);
    const item = store.session.scratch.history[Number(el.dataset.i)];
    if (!w || !item) return;
    store.setFields({ [`d:${did}.w:${w.id}.value`]: item.result, [`d:${did}.w:${w.id}.formula`]: '' });
    toast('Applied calculation', `Set “${w.title}” = ${item.result}`, { kind: 'ok', ms: 2600 });
  },

  /* publish & discard */
  openPublish() {
    if (!ctx.store.canEdit()) return;
    const did = ctx.store.session.route?.did;
    if (did) ctx.store.setSession({ modal: { type: 'publish', did, step: 1 } });
  },
  doPublish() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.modal?.did;
    const d = did && store.dashboard(did);
    if (!d) return;
    const widgets = store.widgets(did);
    const ch = changesFor(store, d);
    const ver = (d.published ? d.published.version : 0) + 1;
    const pub = store.session.publish[did] || {};
    const now = Date.now();
    store.setFields({
      [`d:${did}.published`]: { version: ver, at: now, by: device.id, snapshot: snapshotOf(d, widgets) },
      [`d:${did}.ver.${ver}`]: { version: ver, at: now, by: device.id, note: pub.note || '', changes: ch.length },
      [`d:${did}.stage`]: 'publish',
    });
    store.setSession((s) => {
      s.publish[did] = { checks: {}, note: '' };
      s.modal = { type: 'publish', did, step: 2 };
    });
    store.log('doc', `Published “${d.title}” v${ver}`);
    store.checkpoint(`Published v${ver}`);
  },
  discardChanges() {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const did = store.session.route?.did;
    const d = did && store.dashboard(did);
    const snap = d && ((d.published && d.published.snapshot) || d.baseline);
    if (!d || !snap) return;
    const fields = {};
    D_FIELDS.forEach((f) => { fields[`d:${did}.${f}`] = snap[f] ?? ''; });
    const live = new Set(store.widgets(did).map((w) => w.id));
    for (const wid of live) if (!snap.widgets[wid]) fields[`d:${did}.w:${wid}.deleted`] = true;
    for (const [wid, w] of Object.entries(snap.widgets || {})) {
      fields[`d:${did}.w:${wid}.deleted`] = false;
      W_FIELDS.forEach((f) => { if (w[f] !== undefined) fields[`d:${did}.w:${wid}.${f}`] = clone(w[f]); });
    }
    store.setFields(fields);
    store.setSession({ pending: null });
    ctx.ui.menu = null;
    toast('Changes discarded', d.published ? `Restored published v${d.published.version}.` : 'Restored initial draft baseline.', { kind: 'info', ms: 3200 });
  },

  /* conflicts */
  resolveConflict(el) {
    if (!ctx.store.canEdit()) return;
    const store = ctx.store;
    const c = store.conflicts.find((x) => x.id === el.dataset.id);
    if (!c) return;
    const pick = el.dataset.pick;
    if (pick === c.winner) {
      ctx.sync.ack(c.id);
      c.resolved = true; c.resolvedBy = device.id; c.resolvedAt = Date.now();
      store.emit('conflicts');
    } else if (pick === 'both') {
      store.setField(c.key, `${c.a.v} / ${c.b.v}`, { resolves: c.id });
    } else if (c.kind === 'edit-deleted' && pick === 'b') {
      const prefix = c.key.replace(/\.deleted$/, '');
      store.setFields({ [c.key]: false, [`${prefix}.${c.b.field}`]: c.b.fieldValue }, { resolves: c.id });
    } else {
      store.setField(c.key, c[pick].v, { resolves: c.id });
    }
    toast('Conflict resolved', 'Every device will converge to your choice.', { kind: 'ok', ms: 3000 });
  },

  /* cross-device resume & handoff */
  acceptResume() {
    const offer = ctx.ui.resumeOffer;
    if (!offer) return;
    const dev = ctx.store.devices[offer.deviceId]?.name || 'other device';
    const { items } = describeSession(offer.session, ctx.store);
    ctx.ui.resumeOffer = null;
    ctx.store.adoptSession(offer.session);
    runReconstruction(items, dev.split(' · ')[0]);
  },
  dismissResume() { ctx.ui.resumeOffer = null; scheduleRender(); },
  handoff(el) {
    const id = el.dataset.device;
    const rec = ctx.store.sessions[id];
    if (!rec || !rec.session) return;
    const dev = ctx.store.devices[id]?.name || 'other device';
    const next = clone(rec.session);
    if (el.dataset.did && next.route?.name !== 'editor') {
      next.route = { name: 'editor', did: el.dataset.did };
    }
    const { items } = describeSession(next, ctx.store);
    ctx.store.adoptSession(next);
    runReconstruction(items, dev.split(' · ')[0]);
  },
  restoreCheckpoint(el) {
    const cp = ctx.store.checkpoints[Number(el.dataset.i)];
    if (!cp) return;
    const { items } = describeSession(cp.session, ctx.store);
    ctx.store.adoptSession(cp.session);
    runReconstruction(items, `checkpoint · ${relTime(cp.at)}`);
  },

  /* X-ray tools */
  simulateCrash() {
    // Hard reload with zero unload/beacon flush — proves continuous persistence already captured everything
    suppressUnload = true;
    sessionStorage.setItem('ss.crashed', '1');
    location.reload();
  },
  async resetLocal() {
    suppressUnload = true;
    await idbDel(ctx.store.key);
    location.reload();
  },
  leaveSpace() {
    localStorage.removeItem(spaceKey);
    const url = new URL(location.href);
    url.searchParams.delete('space');
    url.hash = '';
    location.href = url.toString();
  },
  dismissToast(el) { dismissToast(el.dataset.id); },
};

/* ---------------- Global event delegation ---------------- */
root.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
  if (el.tagName === 'A') e.preventDefault();
  const fn = actions[el.dataset.action];
  if (fn) fn(el, e);
});

root.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-submit]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.submit;
  if (kind === 'createSpace') {
    const name = (ctx.ui.obName || '').trim() || `${device.name.split(' · ')[0]}'s Space`;
    await openSpace(shortCode(6), { initialName: name, seedDemo: true });
  } else if (kind === 'joinSpace') {
    const code = (ctx.ui.obCode || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) { ctx.ui.joinError = 'Enter the 6-character code (letters & numbers).'; scheduleRender(); return; }
    ctx.ui.joining = true; ctx.ui.joinError = ''; scheduleRender();
    try {
      const res = await fetch(`/api/spaces/${code}`);
      if (!res.ok) throw new Error('No space found with that code.');
      ctx.ui.joining = false;
      await openSpace(code);
    } catch (err) {
      ctx.ui.joining = false; ctx.ui.joinError = err.message; scheduleRender();
    }
  }
});

function handleInput(e) {
  const el = e.target;
  if (el.dataset.bind) {
    const [scope, ...rest] = el.dataset.bind.split(':');
    const path = rest.join(':');
    let val = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.type === 'number') {
      if (val === '') val = '';
      else { const n = Number(val); if (!Number.isNaN(n)) val = n; }
    }
    if (scope === 'doc' && ctx.store.canEdit()) ctx.store.setField(path, val);
    else if (scope === 'ses' && ctx.store.canEdit()) ctx.store.setSession({ [path]: val });
    captureFocus(el);
    return;
  }
  switch (el.dataset.input) {
    case 'obName': ctx.ui.obName = el.value; break;
    case 'obCode': ctx.ui.obCode = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); el.value = ctx.ui.obCode; break;
    case 'cell': {
      const did = ctx.store.session.route?.did;
      const w = did && ctx.store.widgets(did).find((x) => x.id === el.dataset.wid);
      if (!w || !ctx.store.canEdit()) return;
      const rows = clone(w.data || []);
      const r = rows[Number(el.dataset.row)];
      if (!r) return;
      r[el.dataset.col] = el.dataset.col === 'v' ? (el.value === '' ? 0 : Number(el.value)) : el.value;
      ctx.store.setField(`d:${did}.w:${w.id}.data`, rows);
      captureFocus(el);
      break;
    }
    case 'deviceName':
      device.name = el.value.slice(0, 48) || 'Unnamed device';
      saveDevice();
      ctx.store.devices[device.id] = { ...(ctx.store.devices[device.id] || device), name: device.name };
      ctx.store.sessionDirty = true;
      ctx.sync.scheduleSession();
      break;
    case 'setRole':
      if (ctx.store.roleOf() === 'owner') ctx.store.setField(`role:${el.dataset.device}`, el.value);
      break;
  }
}

root.addEventListener('input', handleInput);
root.addEventListener('change', (e) => {
  if (e.target.dataset.action === 'toggleOffline') { actions.toggleOffline(e.target); return; }
  if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') handleInput(e);
});
root.addEventListener('focusin', (e) => { if (e.target.matches('input,textarea')) captureFocus(e.target); });
root.addEventListener('keyup', (e) => {
  if (e.key === 'Enter' && e.target.dataset.enter && actions[e.target.dataset.enter]) { actions[e.target.dataset.enter](e.target); return; }
  if (e.target.matches('input,textarea')) captureFocus(e.target);
});
root.addEventListener('mouseup', (e) => { if (e.target.matches('input,textarea')) captureFocus(e.target); });
root.addEventListener('scroll', (e) => {
  const el = e.target;
  if (el.dataset && el.dataset.scrollId) captureScroll(el.dataset.scrollId, el.scrollLeft, el.scrollTop);
}, true);

root.addEventListener('pointerdown', startDrag);
window.addEventListener('pointermove', moveDrag);
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

// Keyboard navigation: Escape closes modals/menus; arrow keys nudge selected widget
window.addEventListener('keydown', (e) => {
  if (!ctx.store) return;
  if (e.key === 'Escape') {
    if (ctx.ui.menu) { ctx.ui.menu = null; scheduleRender(); return; }
    if (ctx.store.session.modal) { ctx.store.setSession({ modal: null }); return; }
    if (ctx.ui.resumeOffer) { ctx.ui.resumeOffer = null; scheduleRender(); return; }
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.target.matches('input,textarea,select')) {
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); actions.undo(); return; }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); actions.redo(); return; }
  }
  if (e.target.matches('input,textarea,select')) return;
  const s = ctx.store.session;
  if (s.route?.name === 'editor' && stageOf(ctx.store, s.route.did) === 'build' && s.selected && ctx.store.canEdit()) {
    const w = ctx.store.widgets(s.route.did).find((x) => x.id === s.selected);
    if (!w) return;
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dirs) {
      e.preventDefault();
      const nx = Math.max(0, Math.min(COLS - w.w, w.x + dirs[0]));
      const ny = Math.max(0, w.y + dirs[1]);
      ctx.store.setFields({ [`d:${s.route.did}.w:${w.id}.x`]: nx, [`d:${s.route.did}.w:${w.id}.y`]: ny });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      ctx.store.setSession({ modal: { type: 'confirmDelete', wid: w.id } });
    }
  }
});

window.addEventListener('resize', throttle(() => { updateFitZoom(); scheduleRender(); }, 120));

// Best-effort flush on tab switch / close (unless simulating a crash)
document.addEventListener('visibilitychange', () => {
  if (suppressUnload || !ctx.store) return;
  if (document.visibilityState === 'hidden') {
    ctx.store.persistNow();
    ctx.sync && ctx.sync.beacon();
  } else {
    ctx.sync && ctx.sync.push();
  }
});
window.addEventListener('pagehide', () => {
  if (suppressUnload || !ctx.store) return;
  ctx.store.persistNow();
  ctx.sync && ctx.sync.beacon();
});

// Keep relative timestamps fresh every 30s
setInterval(() => { if (ctx.store) scheduleRender(); }, 30000);

/* ---------------- Boot ---------------- */
(async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  const qSpace = (params.get('space') || '').toUpperCase();
  const saved = localStorage.getItem(spaceKey);
  if (/^[A-Z0-9]{6}$/.test(qSpace)) {
    await openSpace(qSpace);
  } else if (saved && /^[A-Z0-9]{6}$/.test(saved)) {
    await openSpace(saved);
  } else {
    renderNow();
  }
})();
