// Lightweight, dependency-free chart renderers (HTML + inline SVG)
import { COLORS, widgetValue, HAS_SERIES } from './model.js';
import { esc, fmtNum } from './util.js';

const color = (w) => COLORS[w.color] || COLORS.indigo;

export function renderWidgetBody(w, widgets) {
  const c = color(w);
  switch (w.type) {
    case 'kpi': return kpi(w, widgets, c);
    case 'bar': return bar(w, c);
    case 'line': return line(w, c);
    case 'donut': return donut(w, c);
    case 'progress': return progress(w, widgets, c);
    case 'note': return `<p class="w-note">${esc(w.text || 'Double-click in the inspector to add context…')}</p>`;
    default: return '';
  }
}

function kpi(w, widgets, c) {
  const { value, error, formula } = widgetValue(w, widgets);
  const delta = Number(w.delta);
  const hasDelta = w.delta !== undefined && w.delta !== '' && !Number.isNaN(delta);
  const spark = Array.isArray(w.data) && w.data.length > 1 ? sparkline(w.data.map((r) => Number(r.v) || 0), c) : '';
  return `<div class="w-kpi">
    <div class="w-kpi-value" ${error ? `title="${esc(error)}"` : ''}>${error ? '<span class="w-err">#ERR</span>' : `${esc(w.prefix || '')}${fmtNum(value)}<small>${esc(w.suffix || '')}</small>`}</div>
    <div class="w-kpi-meta">
      ${hasDelta ? `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span>` : ''}
      ${formula ? `<span class="fx" title="Computed by formula">ƒx</span>` : ''}
    </div>
    ${spark}
  </div>`;
}

function sparkline(vals, c) {
  const max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${28 - ((v - min) / rng) * 24}`).join(' ');
  return `<svg class="w-spark" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function bar(w, c) {
  const data = (w.data || []).slice(0, 24);
  if (!data.length) return empty();
  const max = Math.max(...data.map((r) => Number(r.v) || 0), 1);
  return `<div class="w-bars">${data.map((r) => {
    const v = Number(r.v) || 0;
    return `<div class="w-bar" title="${esc(r.l)}: ${fmtNum(v, { compact: false })}">
      <span class="w-bar-val">${fmtNum(v)}</span>
      <span class="w-bar-fill" style="height:${Math.max(2, (v / max) * 100)}%;background:linear-gradient(180deg, ${c}, ${c}99)"></span>
      <span class="w-bar-lbl">${esc(r.l)}</span></div>`;
  }).join('')}</div>`;
}

function line(w, c) {
  const data = (w.data || []).slice(0, 60);
  if (data.length < 2) return empty('Add at least two points');
  const vals = data.map((r) => Number(r.v) || 0);
  const max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1;
  const P = data.map((r, i) => [(i / (data.length - 1)) * 100, 92 - ((vals[i] - min) / rng) * 80]);
  const pts = P.map((p) => p.join(',')).join(' ');
  const gid = 'g' + (w.id || 'x');
  return `<div class="w-line">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
      ${[20, 50, 80].map((y) => `<line x1="0" x2="100" y1="${y}" y2="${y}" class="grid-line" vector-effect="non-scaling-stroke"/>`).join('')}
      <polygon points="0,100 ${pts} 100,100" fill="url(#${gid})"/>
      <polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>
    <div class="w-line-axis"><span>${esc(data[0].l)}</span><span class="w-line-last">${fmtNum(vals[vals.length - 1])}</span><span>${esc(data[data.length - 1].l)}</span></div>
  </div>`;
}

function donut(w, c) {
  const data = (w.data || []).slice(0, 8);
  const total = data.reduce((s, r) => s + (Number(r.v) || 0), 0);
  if (!total) return empty();
  const palette = [c, '#22d3ee', '#a78bfa', '#fbbf24', '#34d399', '#fb7185', '#60a5fa', '#f472b6'];
  let acc = 0;
  const R = 15.915; // circumference = 100
  const arcs = data.map((r, i) => {
    const pct = ((Number(r.v) || 0) / total) * 100;
    const el = `<circle r="${R}" cx="21" cy="21" fill="none" stroke="${palette[i % palette.length]}" stroke-width="6" stroke-dasharray="${Math.max(0, pct - 0.6)} ${100 - Math.max(0, pct - 0.6)}" stroke-dashoffset="${25 - acc}"/>`;
    acc += pct; return el;
  }).join('');
  return `<div class="w-donut">
    <svg viewBox="0 0 42 42"><circle r="${R}" cx="21" cy="21" fill="none" class="donut-track" stroke-width="6"/>${arcs}
      <text x="21" y="20" text-anchor="middle" class="donut-total">${fmtNum(total)}</text><text x="21" y="26" text-anchor="middle" class="donut-sub">total</text></svg>
    <ul class="w-legend">${data.map((r, i) => `<li><i style="background:${palette[i % palette.length]}"></i><span>${esc(r.l)}</span><b>${Math.round(((Number(r.v) || 0) / total) * 100)}%</b></li>`).join('')}</ul>
  </div>`;
}

function progress(w, widgets, c) {
  const { value, error } = widgetValue(w, widgets);
  const target = Number(w.target) || 0;
  const pct = target ? Math.min(100, Math.max(0, (Number(value) / target) * 100)) : 0;
  return `<div class="w-progress">
    <div class="w-progress-top"><b>${error ? '#ERR' : esc(w.prefix || '') + fmtNum(value) + esc(w.suffix || '')}</b><span>of ${esc(w.prefix || '')}${fmtNum(target)}${esc(w.suffix || '')}</span></div>
    <div class="w-progress-track"><span style="width:${pct}%;background:linear-gradient(90deg, ${c}, ${c}bb)"></span></div>
    <div class="w-progress-pct">${Math.round(pct)}% of goal</div>
  </div>`;
}

const empty = (t = 'No data yet — add rows in the Data stage') => `<div class="w-empty">${t}</div>`;

/** Tiny schematic thumbnail of a dashboard layout */
export function miniPreview(widgets, accent) {
  const rows = Math.max(6, ...widgets.map((w) => w.y + w.h));
  return `<div class="mini" style="--rows:${rows}">${widgets.slice(0, 14).map((w) =>
    `<i style="grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h};--c:${COLORS[w.color] || COLORS[accent] || COLORS.indigo}"></i>`).join('')
  }${!widgets.length ? '<span class="mini-empty">Empty canvas</span>' : ''}</div>`;
}
export { HAS_SERIES };

