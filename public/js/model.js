// Domain model helpers: widget types, templates, diffs, state descriptions.
import { STAGES, tsTime } from './store.js';
import { evaluate } from './expr.js';
import { same, fmtNum, esc, relTime } from './util.js';

export const COLS = 12;
export const ROW = 76;            // px per grid row at zoom 1
export const CANVAS_W = 960;      // design width of the canvas

export const COLORS = {
  indigo: '#6366f1', violet: '#8b5cf6', cyan: '#06b6d4', emerald: '#10b981', amber: '#f59e0b', rose: '#f43f5e',
};

export const TYPES = {
  kpi: { label: 'KPI', desc: 'Headline number with trend', icon: 'bolt', w: 3, h: 2 },
  bar: { label: 'Bar chart', desc: 'Compare categories', icon: 'grid', w: 6, h: 3 },
  line: { label: 'Line chart', desc: 'Trend over time', icon: 'sync', w: 6, h: 3 },
  donut: { label: 'Donut', desc: 'Share of a whole', icon: 'clock', w: 4, h: 3 },
  progress: { label: 'Goal progress', desc: 'Value vs. target', icon: 'rocket', w: 3, h: 2 },
  note: { label: 'Note', desc: 'Context & commentary', icon: 'pen', w: 4, h: 2 },
};
export const HAS_SERIES = (t) => ['bar', 'line', 'donut'].includes(t);

export const W_FIELDS = ['type', 'title', 'x', 'y', 'w', 'h', 'color', 'data', 'value', 'formula', 'prefix', 'suffix', 'delta', 'text', 'target', 'order'];
export const D_FIELDS = ['title', 'desc', 'audience', 'cadence', 'accent'];
export const FIELD_LABEL = {
  title: 'Title', desc: 'Description', audience: 'Audience', cadence: 'Refresh cadence', accent: 'Accent colour',
  x: 'Position', y: 'Position', w: 'Size', h: 'Size', data: 'Data', value: 'Value', formula: 'Formula', color: 'Colour',
  type: 'Type', prefix: 'Prefix', suffix: 'Suffix', delta: 'Trend', text: 'Note text', target: 'Target', deleted: 'Existence',
  stage: 'Workflow stage', published: 'Published version', name: 'Space name', owner: 'Owner', order: 'Order',
};

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const series = (labels, vals) => labels.map((l, i) => ({ l, v: vals[i] }));

export const TEMPLATES = {
  blank: { label: 'Blank canvas', desc: 'Start from scratch', title: 'Untitled dashboard', widgets: [] },
  sales: {
    label: 'Sales pipeline', desc: 'Revenue, deals & targets', title: 'Q4 Sales Command Center',
    widgets: [
      { type: 'kpi', title: 'Revenue', prefix: '$', value: 128400, delta: 12.4, x: 0, y: 0, w: 3, h: 2, color: 'indigo', data: series(months, [62, 71, 80, 94, 110, 128]) },
      { type: 'kpi', title: 'New deals', value: 342, delta: 8.1, x: 3, y: 0, w: 3, h: 2, color: 'emerald' },
      { type: 'kpi', title: 'Win rate', suffix: '%', value: 27.5, delta: -2.3, x: 6, y: 0, w: 3, h: 2, color: 'amber' },
      { type: 'progress', title: 'Quarter target', prefix: '$', value: 128400, target: 180000, x: 9, y: 0, w: 3, h: 2, color: 'violet' },
      { type: 'bar', title: 'Monthly revenue', x: 0, y: 2, w: 8, h: 3, color: 'indigo', data: series(months, [62000, 71000, 80500, 94000, 110200, 128400]) },
      { type: 'donut', title: 'Pipeline by stage', x: 8, y: 2, w: 4, h: 3, color: 'cyan', data: series(['Lead', 'Qualified', 'Proposal', 'Won'], [48, 26, 16, 10]) },
      { type: 'line', title: 'Weekly signups', x: 0, y: 5, w: 7, h: 3, color: 'emerald', data: series(['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'], [120, 135, 128, 162, 170, 158, 190, 214]) },
      { type: 'note', title: 'Notes', text: 'Pipeline grew 12% QoQ. Focus: convert Proposal-stage deals before quarter close.', x: 7, y: 5, w: 5, h: 3, color: 'rose' },
    ],
  },
  product: {
    label: 'Product analytics', desc: 'Usage, retention, platforms', title: 'Product Health',
    widgets: [
      { type: 'kpi', title: 'Daily active users', value: 18420, delta: 4.2, x: 0, y: 0, w: 4, h: 2, color: 'violet' },
      { type: 'kpi', title: 'D30 retention', suffix: '%', value: 41.8, delta: 1.6, x: 4, y: 0, w: 4, h: 2, color: 'emerald' },
      { type: 'progress', title: 'Activation goal', suffix: '%', value: 62, target: 75, x: 8, y: 0, w: 4, h: 2, color: 'cyan' },
      { type: 'line', title: 'Active users', x: 0, y: 2, w: 8, h: 3, color: 'violet', data: series(months, [12100, 13400, 14900, 15800, 17200, 18420]) },
      { type: 'donut', title: 'Platform split', x: 8, y: 2, w: 4, h: 3, color: 'amber', data: series(['Web', 'iOS', 'Android'], [52, 29, 19]) },
      { type: 'bar', title: 'Feature usage', x: 0, y: 5, w: 12, h: 3, color: 'cyan', data: series(['Search', 'Export', 'Share', 'Comments', 'API'], [880, 540, 420, 390, 160]) },
    ],
  },
  ops: {
    label: 'Ops & reliability', desc: 'Uptime, latency, incidents', title: 'Platform Reliability',
    widgets: [
      { type: 'kpi', title: 'Uptime', suffix: '%', value: 99.96, delta: 0.02, x: 0, y: 0, w: 3, h: 2, color: 'emerald' },
      { type: 'kpi', title: 'Open incidents', value: 3, delta: -40, x: 3, y: 0, w: 3, h: 2, color: 'rose' },
      { type: 'progress', title: 'SLA budget used', suffix: '%', value: 34, target: 100, x: 6, y: 0, w: 6, h: 2, color: 'amber' },
      { type: 'line', title: 'p95 latency (ms)', x: 0, y: 2, w: 7, h: 3, color: 'indigo', data: series(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], [182, 176, 240, 198, 171, 160, 158]) },
      { type: 'bar', title: 'Tickets by team', x: 7, y: 2, w: 5, h: 3, color: 'violet', data: series(['Core', 'Infra', 'Data', 'Mobile'], [14, 22, 9, 6]) },
    ],
  },
};

/* ---------------- placement ---------------- */
export function findSpot(widgets, w, h) {
  const hit = (x, y) => widgets.some((o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y);
  for (let y = 0; y < 200; y++) for (let x = 0; x <= COLS - w; x++) if (!hit(x, y)) return { x, y };
  return { x: 0, y: 0 };
}

/* ---------------- values ---------------- */
export function makeResolver(widgets) {
  return (name) => {
    const w = widgets.find((x) => (x.title || '').toLowerCase() === name.toLowerCase());
    if (!w) throw new Error(`No widget named “${name}”`);
    if (HAS_SERIES(w.type)) return (w.data || []).map((r) => Number(r.v) || 0);
    return Number(widgetValue(w, widgets).value) || 0;
  };
}
export function widgetValue(w, widgets, depth = 0) {
  if (w.formula && String(w.formula).trim()) {
    if (depth > 4) return { value: null, error: 'Circular formula' };
    try {
      const res = makeResolverDepth(widgets.filter((x) => x.id !== w.id), depth + 1);
      return { value: evaluate(w.formula, res), formula: true };
    } catch (e) { return { value: null, error: e.message, formula: true }; }
  }
  return { value: w.value };
}
function makeResolverDepth(widgets, depth) {
  return (name) => {
    const w = widgets.find((x) => (x.title || '').toLowerCase() === name.toLowerCase());
    if (!w) throw new Error(`No widget named “${name}”`);
    if (HAS_SERIES(w.type)) return (w.data || []).map((r) => Number(r.v) || 0);
    return Number(widgetValue(w, widgets, depth).value) || 0;
  };
}

/* ---------------- snapshots & diffs (unsaved changes) ---------------- */
export function snapshotOf(d, widgets) {
  const snap = {};
  D_FIELDS.forEach((f) => { if (d[f] !== undefined) snap[f] = d[f]; });
  snap.widgets = {};
  widgets.forEach((w) => { const o = {}; W_FIELDS.forEach((f) => { if (w[f] !== undefined) o[f] = w[f]; }); snap.widgets[w.id] = o; });
  return snap;
}

const normVal = (v) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  if (Array.isArray(v)) return v.map((r) => (r && typeof r === 'object' ? { l: String(r.l ?? ''), v: Number(r.v) || 0 } : r));
  return v;
};

export function changesFor(store, d) {
  if (!d) return [];
  const widgets = store.widgets(d.id);
  const base = (d.published && d.published.snapshot) || d.baseline || { widgets: {} };
  const baseWidgets = base.widgets || {};
  const out = [];
  D_FIELDS.forEach((f) => {
    if (!same(normVal(d[f]), normVal(base[f]))) {
      out.push({ kind: 'edit', stage: 'setup', text: `${FIELD_LABEL[f]} ${base[f] ? 'changed' : 'set'}` });
    }
  });
  for (const w of widgets) {
    const p = baseWidgets[w.id];
    if (!p) { out.push({ kind: 'add', stage: 'build', text: `Added ${TYPES[w.type]?.label || 'widget'} “${w.title || 'Untitled'}”` }); continue; }
    const diff = (f) => !same(normVal(p[f]), normVal(w[f]));
    if (diff('x') || diff('y')) out.push({ kind: 'move', stage: 'build', text: `Moved “${w.title}”` });
    if (diff('w') || diff('h')) out.push({ kind: 'move', stage: 'build', text: `Resized “${w.title}”` });
    if (diff('title')) out.push({ kind: 'edit', stage: 'build', text: `Renamed “${p.title}” → “${w.title}”` });
    if (['data', 'value', 'formula', 'target', 'delta'].some(diff)) out.push({ kind: 'data', stage: 'data', text: `Edited data of “${w.title}”` });
    if (['color', 'type', 'text', 'prefix', 'suffix'].some(diff)) out.push({ kind: 'edit', stage: 'build', text: `Edited “${w.title}”` });
  }
  const live = new Set(widgets.map((w) => w.id));
  for (const [id, p] of Object.entries(baseWidgets)) {
    if (!live.has(id)) out.push({ kind: 'del', stage: 'build', text: `Removed “${p.title}”` });
  }
  return out;
}

export function unsavedStagesFor(store, d) {
  return new Set(changesFor(store, d).map((c) => c.stage));
}

export function isPublishedClean(store, d) {
  return Boolean(d && d.published && changesFor(store, d).length === 0);
}

/* ---------------- labels ---------------- */
export function keyLabel(store, key) {
  if (key === 'space.name') return 'Space name';
  if (key.startsWith('role:')) return `Permissions of ${store.devices[key.slice(5)]?.name || 'a device'}`;
  const m = key.match(/^d:([^.]+)(?:\.w:([^.]+))?\.(.+)$/);
  if (!m) return key;
  const d = store.doc.dashboards[m[1]] || {};
  const f = FIELD_LABEL[m[3]] || m[3];
  if (m[2]) {
    const w = (d.widgets || {})[m[2]] || {};
    if (m[3] === 'deleted') return `Widget “${w.title || 'Untitled'}” in “${d.title || 'Untitled'}”`;
    return `${f} of “${w.title || 'widget'}” · ${d.title || 'Untitled'}`;
  }
  if (m[3] === 'deleted') return `Dashboard “${d.title || 'Untitled'}”`;
  return `${f} of dashboard “${d.title || 'Untitled'}”`;
}

export function valueLabel(v) {
  if (v === null || v === undefined || v === '') return '<em>empty</em>';
  if (Array.isArray(v)) return esc(v.map((r) => (r && typeof r === 'object' ? `${r.l}: ${fmtNum(r.v)}` : r)).join(' · '));
  if (typeof v === 'object') return v.version ? `Version ${v.version}` : esc(JSON.stringify(v).slice(0, 80));
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return esc(fmtNum(v, { compact: false }));
  if (/^#[0-9a-f]{6}$/i.test(v) || COLORS[v]) return `<span class="swatch-inline" style="--c:${COLORS[v] || v}"></span> ${esc(v)}`;
  return `“${esc(v)}”`;
}

const FOCUS_NAMES = { title: 'Title', desc: 'Description', expr: 'Scratchpad', note: 'Release note', text: 'Note text', formula: 'Formula', value: 'Value', name: 'Space name', target: 'Target', prefix: 'Prefix', suffix: 'Suffix', delta: 'Trend', text2: 'Bulk data' };
export function focusLabel(id = '') {
  if (id.startsWith('cell:')) { const [, , row, col] = id.split(':'); return `Data table row ${Number(row) + 1}, ${col === 'l' ? 'label' : 'value'}`; }
  const last = id.split(/[.:]/).pop();
  if (id.includes('modal.draft')) return `New widget ${FOCUS_NAMES[last]?.toLowerCase() || last}`;
  if (id.includes('modal.text')) return 'Bulk data editor';
  return FOCUS_NAMES[last] || last;
}

export function modalLabel(m, store) {
  if (!m) return '';
  switch (m.type) {
    case 'addWidget': return `Adding a widget — step ${m.step}/3${m.draft?.title ? ` (“${m.draft.title}”)` : ''}`;
    case 'newDash': return `Creating a dashboard — step ${m.step}/2${m.draft?.title ? ` (“${m.draft.title}”)` : ''}`;
    case 'confirmDelete': { const w = findWidget(store, m.wid); return `Confirming deletion of “${w?.title || 'widget'}”`; }
    case 'confirmDeleteDash': { const d = store.dashboard(m.did); return `Confirming deletion of “${d?.title || 'dashboard'}”`; }
    case 'publish': return `Publishing — step ${m.step}/2`;
    case 'bulk': return `Bulk-editing data (${(m.text || '').split('\n').filter(Boolean).length} rows typed)`;
    case 'conflicts': return 'Reviewing conflicts';
    case 'share': return 'Sharing the space';
    case 'devices': return 'Managing devices';
    default: return m.type;
  }
}
export function findWidget(store, wid) {
  for (const d of Object.values(store.doc.dashboards)) if (d.widgets && d.widgets[wid]) return d.widgets[wid];
  return null;
}

/** Human description of an operational state — used for resume prompts & reconstruction. */
export function describeSession(s, store) {
  const items = [];
  const r = s.route || {};
  const d = r.did && store.dashboard(r.did);
  let headline = 'You were on your space home.';
  if (r.name === 'editor' && d) {
    const stg = (s.stage && s.stage[r.did]) || 'setup';
    const si = Math.max(0, STAGES.findIndex((x) => x.id === stg));
    const ch = changesFor(store, d).length;
    headline = `You were editing <b>${esc(d.title || 'Untitled')}</b> at the <b>${STAGES[si].label}</b> stage with <b>${ch} unsaved change${ch === 1 ? '' : 's'}</b>.`;
    items.push({ icon: 'layers', label: 'Dashboard', value: d.title || 'Untitled' });
    items.push({ icon: STAGES[si].icon, label: 'Workflow stage', value: `${si + 1} of ${STAGES.length} · ${STAGES[si].label}` });
    items.push({ icon: 'pen', label: 'Unsaved changes', value: ch ? `${ch} pending change${ch === 1 ? '' : 's'}` : 'None' });
    if (s.selected && d.widgets[s.selected] && !d.widgets[s.selected].deleted) {
      const w = d.widgets[s.selected];
      items.push({ icon: 'grid', label: 'Selected component', value: `${w.title || 'Untitled'} · ${TYPES[w.type]?.label || w.type}` });
    }
  } else items.push({ icon: 'home', label: 'Location', value: 'Space home' });
  if (s.modal) items.push({ icon: 'bolt', label: 'Unfinished action', value: modalLabel(s.modal, store) });
  if (s.pending) {
    const w = findWidget(store, s.pending.wid);
    items.push({ icon: 'move', label: 'Half-finished move', value: `${s.pending.type === 'resize' ? 'Resizing' : 'Moving'} “${w?.title || 'widget'}” to col ${s.pending.to.x + 1}, row ${s.pending.to.y + 1}` });
  }
  const hist = (s.scratch && s.scratch.history) || [];
  if (hist.length || (s.scratch && s.scratch.expr)) {
    items.push({ icon: 'calc', label: 'Temporary calculations', value: `${hist.length} result${hist.length === 1 ? '' : 's'}${s.scratch.expr ? ` · typing “${s.scratch.expr.slice(0, 28)}”` : ''}` });
  }
  if (s.focus && s.focus.id) items.push({ icon: 'pen', label: 'Cursor', value: `${focusLabel(s.focus.id)} · position ${s.focus.start ?? 0}` });
  const scrolled = Object.values(s.scroll || {}).some((p) => p && (p.x > 4 || p.y > 4));
  if (r.name === 'editor') items.push({ icon: 'fit', label: 'Viewport', value: `Zoom ${s.zoom ? Math.round(s.zoom * 100) + '%' : 'fit'}${scrolled ? ' · scroll position' : ''}` });
  items.push({ icon: 'lock', label: 'Permissions', value: roleLabel(store.roleOf()) });
  return { headline, items };
}

export const roleLabel = (r) => ({ owner: 'Owner · full control', editor: 'Editor · can edit & publish', viewer: 'Viewer · read-only' }[r] || r);

export function lastEdited(store, d) {
  if (!d || !d._t) return '';
  const who = d._by === store.deviceId ? 'this device' : store.devices[d._by]?.name || 'another device';
  return `${relTime(tsTime(d._t))} · ${who}`;
}
