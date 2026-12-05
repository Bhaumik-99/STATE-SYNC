// All UI rendering: pure functions from state -> HTML string (patched via morph)
import { esc, icon, ICONS, relTime, fmtNum, clone } from './util.js';
import { STAGES, tsTime } from './store.js';
import {
  TYPES, COLORS, TEMPLATES, HAS_SERIES, ROW, CANVAS_W, changesFor, unsavedStagesFor, isPublishedClean,
  describeSession, keyLabel, valueLabel, roleLabel, lastEdited, modalLabel, widgetValue, makeResolver, findSpot,
} from './model.js';
import { renderWidgetBody, miniPreview } from './charts.js';
import { evaluate, FUNC_NAMES } from './expr.js';

const devIcon = (kind) => `<span class="dev-ico">${ICONS[kind] || ICONS.laptop}</span>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function stageOf(store, did) {
  return (store.session.stage && store.session.stage[did]) || 'setup';
}
const stageIdx = (id) => Math.max(0, STAGES.findIndex((s) => s.id === id));

/* ===================================================================== */
export function renderApp(ctx) {
  if (!ctx.store) return renderOnboarding(ctx) + toasts(ctx);
  const { store, ui } = ctx;
  const s = store.session;
  const route = s.route && s.route.name === 'editor' && store.dashboard(s.route.did) ? 'editor' : 'home';
  return `<div class="app route-${route} ${s.xray ? 'with-xray' : ''} ${store.canEdit() ? '' : 'is-viewer'}" data-key="app">
    ${topbar(ctx, route)}
    <div class="body" data-key="body">
      <main class="main" data-key="main-${route}">${route === 'editor' ? editor(ctx) : home(ctx)}</main>
      ${s.xray ? xray(ctx) : ''}
    </div>
    ${ui.menu ? menu(ctx) : ''}
    ${s.modal ? modal(ctx) : ''}
    ${ui.resumeOffer ? resumeSheet(ctx) : ''}
    ${ui.reconstruct ? reconstruct(ctx) : ''}
  </div>${toasts(ctx)}`;
}

/* ============================ ONBOARDING ============================== */
function renderOnboarding(ctx) {
  const { device, ui } = ctx;
  const tab = ui.onboardTab || 'create';
  const feats = [
    ['bolt', 'State capture', 'Selections, dialogs, caret position, half-done drags and scratch math are captured every keystroke.'],
    ['sync', 'Realtime sync', 'Field-level ops stream to every device in under a second over Server-Sent Events.'],
    ['merge', 'Conflict resolution', 'Hybrid logical clocks auto-merge edits; true conflicts are surfaced side-by-side for review.'],
    ['tablet', 'Cross-device recovery', 'Open any device and get “you were editing this, at this step, with these changes”.'],
    ['cloudOff', 'Offline ↔ online', 'Keep working without network. Changes queue on disk and merge the moment you reconnect.'],
    ['restore', 'Unfinished workflows', 'Wizards, confirmations and multi-step publishing resume at the exact step you left.'],
  ];
  return `<div class="onboard" data-key="onboard">
    <div class="ob-bg" aria-hidden="true"><span></span><span></span><span></span></div>
    <header class="ob-top"><a class="brand" href="/" aria-label="StateSync landing page">${logo()}<span class="brand-name">StateSync</span></a>
      <button class="icon-btn" data-action="toggleTheme" aria-label="Toggle theme">${icon(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun')}</button></header>
    <section class="ob-hero">
      <div class="ob-copy">
        <span class="badge-pill">${icon('sparkle')} Free forever · No sign-up · Open source</span>
        <h1>Websites that <span class="grad">resume themselves.</span></h1>
        <p class="lead">StateSync reconstructs your exact working state — not just your saved data — across laptops, tablets and phones. Lose connection, close the tab, crash, or come back next week: you land precisely where you were.</p>
        <div class="ob-device">${devIcon(device.kind)}<div><small>You are on</small><b>${esc(device.name)}</b></div></div>
      </div>
      <div class="ob-card card" data-key="ob-card">
        <div class="tabs" role="tablist">
          <button role="tab" class="tab ${tab === 'create' ? 'on' : ''}" aria-selected="${tab === 'create'}" data-action="obTab" data-tab="create">Create a space</button>
          <button role="tab" class="tab ${tab === 'join' ? 'on' : ''}" aria-selected="${tab === 'join'}" data-action="obTab" data-tab="join">Join from another device</button>
        </div>
        ${tab === 'create' ? `
          <form class="ob-form" data-submit="createSpace">
            <label class="field"><span>Space name</span><input name="name" maxlength="40" placeholder="e.g. Ravi's workspace" value="${esc(ui.obName || '')}" data-input="obName" autocomplete="off"></label>
            <p class="muted small">A space is your personal workspace shared across your own devices. You'll get a 6-character code to open it anywhere.</p>
            <button class="btn btn-primary btn-lg full" type="submit">Create space ${icon('play')}</button>
          </form>` : `
          <form class="ob-form" data-submit="joinSpace">
            <label class="field"><span>Space code</span><input name="code" class="code-input" maxlength="6" placeholder="ABC123" value="${esc(ui.obCode || '')}" data-input="obCode" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
            ${ui.joinError ? `<p class="error-text">${esc(ui.joinError)}</p>` : '<p class="muted small">Find the code under “Share” on a device that is already in the space.</p>'}
            <button class="btn btn-primary btn-lg full" type="submit" ${ui.joining ? 'disabled' : ''}>${ui.joining ? 'Checking…' : 'Join space'} ${icon('play')}</button>
          </form>`}
      </div>
    </section>
    <section class="ob-feats">${feats.map(([ic, t, d]) => `<article class="feat card"><span class="feat-ico">${ICONS[ic] ? `<span class="dev-ico">${ICONS[ic]}</span>` : icon(ic)}</span><h3>${t}</h3><p>${d}</p></article>`).join('')}</section>
    <footer class="ob-foot muted small">Zero dependencies · self-host on any free Node host · your data stays in your space</footer>
  </div>`;
}

const logo = () => `<span class="logo" aria-hidden="true"><svg viewBox="0 0 32 32"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#818cf8"/><stop offset=".55" stop-color="#a855f7"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#lg)"/><path d="M10 12.5a6.5 6.5 0 0 1 11.3-2.6M22 19.5a6.5 6.5 0 0 1-11.3 2.6" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M21.6 6.5v3.8h-3.8M10.4 25.5v-3.8h3.8" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;

/* ============================== TOPBAR ================================ */
function topbar(ctx, route) {
  const { store } = ctx;
  const s = store.session;
  const d = route === 'editor' ? store.dashboard(s.route.did) : null;
  const unresolved = store.conflicts.filter((c) => !c.resolved).length;
  const theme = document.documentElement.dataset.theme;
  return `<header class="topbar" data-key="topbar">
    <div class="tb-left">
      ${route === 'editor' ? `<button class="icon-btn" data-action="goHome" aria-label="Back to space home" title="Back to space">${icon('back')}</button>` : ''}
      <a class="brand" href="/" aria-label="StateSync landing page">${logo()}<span class="brand-name">StateSync</span></a>
      <nav class="crumbs" aria-label="Breadcrumb">
        <button class="crumb crumb-btn" data-action="goHome" title="Space home">${esc(store.doc.space.name || 'My space')}</button>
        ${d ? `<span class="sep">/</span><span class="crumb strong">${esc(d.title || 'Untitled')}</span>` : ''}
      </nav>
    </div>
    <div class="tb-center">${d ? stepper(ctx, d) : ''}</div>
    <div class="tb-right">
      ${d ? `<div class="undo-grp hide-sm"><button class="icon-btn sm" data-action="undo" ${store.canUndo() ? '' : 'disabled'} title="Undo (Ctrl+Z)" aria-label="Undo">${icon('restore')}</button></div>` : ''}
      ${d ? unsavedChip(ctx, d) : ''}
      ${unresolved ? `<button class="chip chip-warn" data-action="openModal" data-type="conflicts">${icon('merge')}<span>${plural(unresolved, 'conflict')}</span></button>` : ''}
      ${syncPill(ctx)}
      ${deviceStack(ctx)}
      <button class="icon-btn hide-sm" data-action="openModal" data-type="share" aria-label="Share space / add device" title="Add a device">${icon('share')}</button>
      <button class="icon-btn ${s.xray ? 'active' : ''}" data-action="toggleXray" aria-label="State X-ray" title="State X-ray (inspect captured state)">${icon('xray')}</button>
      <button class="icon-btn hide-sm" data-action="toggleTheme" aria-label="Toggle theme">${icon(theme === 'light' ? 'moon' : 'sun')}</button>
    </div>
  </header>`;
}

function stepper(ctx, d) {
  const cur = stageOf(ctx.store, d.id);
  const reached = stageIdx(d.stage || 'setup');
  const dirty = unsavedStagesFor(ctx.store, d);
  const publishedClean = isPublishedClean(ctx.store, d);
  const hasTitle = Boolean((d.title || '').trim());
  return `<ol class="stepper" aria-label="Workflow stages">${STAGES.map((st, i) => {
    const isDirty = dirty.has(st.id);
    const isDone = st.id === 'publish' ? publishedClean : (!isDirty && (publishedClean || i < reached));
    const state = st.id === cur ? 'current' : isDone ? 'done' : i <= reached ? 'reached' : 'todo';
    const locked = !hasTitle && i > 0;
    const tip = isDirty ? `${st.hint} · has unsaved changes` : st.hint;
    return `<li><button class="step ${state} ${isDirty ? 'has-unsaved' : ''}" data-action="goStage" data-stage="${st.id}" ${locked ? 'disabled' : ''} ${st.id === cur ? 'aria-current="step"' : ''} title="${tip}">
      <span class="step-dot">${state === 'done' ? icon('check') : i + 1}</span><span class="step-label">${st.label}</span>${isDirty ? '<span class="step-dirty" title="Unsaved changes"></span>' : ''}</button></li>`;
  }).join('<li class="step-line" aria-hidden="true"></li>')}</ol>`;
}

function unsavedChip(ctx, d) {
  const n = changesFor(ctx.store, d).length;
  if (!n && d.published) return `<button class="chip chip-ok" data-action="toggleMenu" data-menu="changes">${icon('check')}<span>Published v${d.published.version}</span></button>`;
  if (!n && !d.published) return `<button class="chip" data-action="toggleMenu" data-menu="changes" title="Draft dashboard — not published yet"><span>Draft</span></button>`;
  return `<button class="chip chip-accent" data-action="toggleMenu" data-menu="changes" title="Unsaved (unpublished) changes"><span class="pulse-dot"></span><span>${n} unsaved</span></button>`;
}

function syncPill(ctx) {
  const { sync, store } = ctx;
  const st = sync.status;
  const q = store.outbox.length;
  const label = {
    online: q ? `Saving ${q}…` : 'Synced',
    syncing: `Syncing ${q}…`,
    offline: q ? `Offline · ${q} queued` : 'Offline',
    reconnecting: q ? `Reconnecting · ${q} queued` : 'Reconnecting…',
    connecting: 'Connecting…',
  }[st] || st;
  return `<button class="pill pill-${st}" data-action="toggleMenu" data-menu="sync" aria-label="Sync status: ${label}">
    <span class="dot"></span>${icon(st === 'offline' ? 'cloudOff' : st === 'syncing' ? 'sync' : 'cloud', st === 'syncing' ? 'spin' : '')}<span class="pill-label">${label}</span></button>`;
}

function deviceStack(ctx) {
  const { store } = ctx;
  const online = new Set(store.online);
  const devs = Object.values(store.devices).sort((a, b) => (online.has(b.id) - online.has(a.id)) || b.lastSeen - a.lastSeen).slice(0, 3);
  const nOnline = [...online].filter((id) => store.devices[id]).length;
  return `<button class="dev-stack" data-action="openModal" data-type="devices" aria-label="Devices in this space (${nOnline} online)" title="Devices">
    ${devs.map((d) => `<span class="dev-av ${online.has(d.id) ? 'on' : ''} ${d.id === store.deviceId ? 'me' : ''}" title="${esc(d.name)}">${ICONS[d.kind] || ICONS.laptop}</span>`).join('')}
    <span class="dev-count">${nOnline || 0}</span></button>`;
}

/* =============================== MENUS ================================ */
function menu(ctx) {
  const { ui, store, sync } = ctx;
  let body = '';
  if (ui.menu === 'sync') {
    const st = sync.status;
    body = `<div class="menu-head"><span class="pill pill-${st}"><span class="dot"></span>${st[0].toUpperCase() + st.slice(1)}</span></div>
      <dl class="kv">
        <dt>Space code</dt><dd><code>${store.spaceId}</code></dd>
        <dt>Last synced</dt><dd>${relTime(store.lastSyncAt)}</dd>
        <dt>Queued changes</dt><dd>${store.outbox.length}</dd>
        <dt>Server position</dt><dd>#${store.lastSeq}</dd>
      </dl>
      <label class="switch-row"><span><b>Simulate offline</b><small>Cut the network for this device only</small></span>
        <input type="checkbox" class="switch" data-action="toggleOffline" ${sync.simOffline ? 'checked' : ''}></label>
      <button class="btn btn-sm full" data-action="syncNow" ${sync.offline ? 'disabled' : ''}>${icon('sync')} Sync now</button>
      <p class="muted small">Edits keep working offline — they're stored on this device and merged automatically when you reconnect.</p>`;
  } else if (ui.menu === 'changes') {
    const d = store.dashboard(store.session.route.did);
    const ch = d ? changesFor(store, d) : [];
    body = `<div class="menu-head"><b>${ch.length ? plural(ch.length, 'unsaved change') : 'No unsaved changes'}</b>
      <span class="muted small">${d && d.published ? `vs. published v${d.published.version}` : 'Not published yet'}</span></div>
      <p class="muted small">Unsaved ≠ lost: these drafts are already synced to all your devices.</p>
      <ul class="changes compact">${ch.slice(0, 12).map((c) => `<li class="ch-${c.kind}">${esc(c.text)}</li>`).join('') || '<li class="muted">Everything is published.</li>'}${ch.length > 12 ? `<li class="muted">+${ch.length - 12} more</li>` : ''}</ul>
      <div class="menu-actions">
        ${d && (d.published || d.baseline) && ch.length ? `<button class="btn btn-sm btn-danger-ghost" data-action="discardChanges" ${store.canEdit() ? '' : 'disabled'}>Discard</button>` : ''}
        <button class="btn btn-sm btn-primary" data-action="goStage" data-stage="publish">Review &amp; publish</button></div>`;
  }
  return `<div class="menu-layer" data-action="closeMenu" data-key="menu-layer"><div class="menu card" data-action="noop" role="dialog" aria-label="${ui.menu}">${body}</div></div>`;
}

/* ================================ HOME ================================ */
function latestContext(store) {
  const cands = [];
  const own = store.session;
  if (own.lastContext) cands.push({ deviceId: store.deviceId, at: own.lastContext.at, session: own, mine: true });
  for (const [id, rec] of Object.entries(store.sessions)) {
    if (id === store.deviceId || !rec || !rec.session) continue;
    const ss = rec.session;
    const at = ss.lastContext ? ss.lastContext.at : 0;
    if (at) cands.push({ deviceId: id, at, session: ss, mine: false });
  }
  const valid = cands.filter((c) => c.session.lastContext && store.dashboard(c.session.lastContext.did));
  valid.sort((a, b) => b.at - a.at);
  return valid[0] || null;
}

function home(ctx) {
  const { store } = ctx;
  const dashes = store.dashboards();
  const dis = store.canEdit() ? '' : 'disabled';
  return `<div class="home scroll" data-scroll-id="home" data-key="home">
    <div class="home-inner">
    ${!store.canEdit() ? viewerBanner() : ''}
    <section class="home-hero">
      <div class="hh-copy">
        <p class="eyebrow">Space <code class="code-chip" data-action="copyCode" title="Copy code">${store.spaceId}</code></p>
        <input class="title-input" data-bind="doc:space.name" value="${esc(store.doc.space.name || '')}" placeholder="Name your space" aria-label="Space name" maxlength="48" ${dis}>
        <p class="muted">Everything you do here — even half-finished — is captured continuously and follows you to every device.</p>
      </div>
      <div class="hh-actions">
        <button class="btn" data-action="openModal" data-type="share">${icon('share')} Add a device</button>
        <button class="btn btn-primary" data-action="openModal" data-type="newDash" ${dis}>${icon('plus')} New dashboard</button>
      </div>
    </section>
    <section class="bento">
      ${resumeCard(ctx)}
      ${healthCard(ctx)}
      ${devicesCard(ctx)}
    </section>
    <section class="dash-section">
      <div class="section-head"><h2>Dashboards <span class="count">${dashes.length}</span></h2></div>
      <div class="dash-grid">
        ${dashes.map((d) => dashCard(ctx, d)).join('')}
        <button class="dash-new card" data-action="openModal" data-type="newDash" ${dis}><span class="plus">${icon('plus')}</span><b>New dashboard</b><small>From a template or blank</small></button>
      </div>
    </section>
    ${tryIt()}
    </div>
  </div>`;
}

function resumeCard(ctx) {
  const { store } = ctx;
  const c = latestContext(store);
  if (!c) {
    return `<article class="card bento-resume empty"><div class="br-ico">${icon('restore')}</div><div><h3>Nothing to resume yet</h3>
      <p class="muted">Create a dashboard and start working. Then open this space on another device — it will offer to continue exactly where you stopped.</p></div></article>`;
  }
  const lc = c.session.lastContext;
  const d = store.dashboard(lc.did);
  const st = STAGES[stageIdx(lc.stage)];
  const dev = c.mine ? 'this device' : store.devices[c.deviceId]?.name || 'another device';
  const desc = describeSession(Object.assign(clone(c.session), { route: { name: 'editor', did: lc.did } }), store);
  return `<article class="card bento-resume">
    <div class="br-top"><span class="eyebrow">${devIcon(store.devices[c.deviceId]?.kind)} Last working context · ${esc(dev)} · ${relTime(c.at)}</span></div>
    <h3>${esc(d.title || 'Untitled')}</h3>
    <p class="muted">${st.label} stage · ${desc.items.filter((i) => ['Unsaved changes', 'Selected component', 'Unfinished action'].includes(i.label)).map((i) => esc(i.value)).join(' · ')}</p>
    <div class="br-stages">${STAGES.map((s, i) => `<span class="${i < stageIdx(lc.stage) ? 'done' : i === stageIdx(lc.stage) ? 'cur' : ''}">${s.label}</span>`).join('')}</div>
    <button class="btn btn-primary" data-action="${c.mine ? 'openDash' : 'handoff'}" data-did="${lc.did}" data-device="${c.deviceId}">${icon('play')} ${c.mine ? 'Continue' : `Continue from ${esc(dev.split(' · ')[0])}`}</button>
  </article>`;
}

function healthCard(ctx) {
  const { store, sync } = ctx;
  const unresolved = store.conflicts.filter((c) => !c.resolved).length;
  return `<article class="card bento-health">
    <h3>${icon('sync')} Sync health</h3>
    <div class="stats">
      <div><b class="${sync.status === 'online' ? 'ok' : 'warn'}">${sync.status === 'online' ? 'Live' : sync.status === 'offline' ? 'Offline' : '…'}</b><small>connection</small></div>
      <div><b>${store.outbox.length}</b><small>queued ops</small></div>
      <div><b class="${unresolved ? 'warn' : ''}">${unresolved}</b><small>conflicts</small></div>
      <div><b>#${store.lastSeq}</b><small>server seq</small></div>
    </div>
    <label class="switch-row"><span><b>Simulate offline</b><small>Try editing, then reconnect</small></span><input type="checkbox" class="switch" data-action="toggleOffline" ${sync.simOffline ? 'checked' : ''}></label>
  </article>`;
}

function devicesCard(ctx) {
  const { store } = ctx;
  const online = new Set(store.online);
  const devs = Object.values(store.devices).sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 4);
  return `<article class="card bento-devices">
    <h3>${icon('users')} Your devices</h3>
    <ul class="dev-list">${devs.map((d) => {
      const rec = store.sessions[d.id];
      return `<li>${devIcon(d.kind)}<div><b>${esc(d.name)}${d.id === store.deviceId ? ' <span class="tag">you</span>' : ''}</b>
        <small>${online.has(d.id) ? '<span class="live">● live</span> · ' : ''}${esc(activityOf(store, rec, d.id))}</small></div></li>`;
    }).join('') || '<li class="muted">Only this device so far.</li>'}</ul>
    <button class="btn btn-sm" data-action="openModal" data-type="devices">Manage devices</button>
  </article>`;
}

function activityOf(store, rec, id) {
  const ss = id === store.deviceId ? store.session : rec && rec.session;
  if (!ss) return 'no activity yet';
  const at = id === store.deviceId ? ss.updatedAt : rec.at;
  const r = ss.route || {};
  const d = r.did && store.dashboard(r.did);
  if (r.name === 'editor' && d) return `${STAGES[stageIdx(ss.stage?.[r.did])].label} · ${d.title || 'Untitled'} · ${relTime(at)}`;
  return `Space home · ${relTime(at)}`;
}

function dashCard(ctx, d) {
  const { store } = ctx;
  const widgets = store.widgets(d.id);
  const ch = changesFor(store, d);
  const dirty = new Set(ch.map((c) => c.stage));
  const cleanPub = isPublishedClean(store, d);
  const reached = stageIdx(d.stage || 'setup');
  const here = Object.entries(store.sessions).filter(([id, r]) => id !== store.deviceId && store.online.includes(id) && r.session?.route?.name === 'editor' && r.session.route.did === d.id);
  return `<article class="dash-card card" data-key="dc-${d.id}">
    <button class="dash-hit" data-action="openDash" data-did="${d.id}" aria-label="Open ${esc(d.title || 'Untitled')}"></button>
    ${miniPreview(widgets, d.accent)}
    <div class="dc-body">
      <div class="dc-top"><h3>${esc(d.title || 'Untitled')}</h3>
        <div class="dc-top-right">
          ${d.published ? `<span class="tag ${cleanPub ? 'tag-ok' : ''}">v${d.published.version}${cleanPub ? '' : ' · edited'}</span>` : '<span class="tag">Draft</span>'}
          <button class="icon-btn sm dc-del" data-action="askDeleteDash" data-did="${d.id}" aria-label="Delete ${esc(d.title || 'Untitled')}" title="Delete dashboard" ${store.canEdit() ? '' : 'disabled'}>${icon('trash')}</button>
        </div></div>
      <p class="muted small clamp">${esc(d.desc || 'No description yet')}</p>
      <div class="dc-stages" aria-label="Workflow progress">${STAGES.map((s, i) => {
        const isDirty = dirty.has(s.id);
        const cls = isDirty ? 'dirty' : (s.id === 'publish' ? (cleanPub ? 'done' : '') : (cleanPub || i < reached ? 'done' : i === reached ? 'cur' : ''));
        return `<i class="${cls}" title="${s.label}${isDirty ? ' (unsaved changes)' : ''}"></i>`;
      }).join('')}</div>
      <div class="dc-foot"><span class="muted small">${esc(lastEdited(store, d))}</span>
        ${ch.length ? `<span class="tag tag-accent">${ch.length} unsaved</span>` : ''}</div>
      ${here.length ? `<div class="dc-here">${here.map(([id]) => `<span>${devIcon(store.devices[id]?.kind)} ${esc((store.devices[id]?.name || 'Device').split(' · ')[0])} is here</span>`).join('')}</div>` : ''}
    </div>
  </article>`;
}

function tryIt() {
  const steps = [
    ['Start a dashboard', 'Pick a template, drag widgets, type in a field — don\'t save anything.'],
    ['Open a second device', 'Use “Add a device” (or the X-ray → “Open as another device”) and choose Resume.'],
    ['Cut the network', 'Toggle “Simulate offline”, keep editing on both devices, then reconnect.'],
    ['Crash it', 'X-ray → Tools → “Simulate crash” mid-drag or mid-sentence. Nothing is lost.'],
  ];
  return `<section class="tryit"><h2>Try the magic in 60 seconds</h2><ol>${steps.map(([t, d], i) => `<li class="card"><span class="num">${i + 1}</span><b>${t}</b><p class="muted small">${d}</p></li>`).join('')}</ol></section>`;
}

const viewerBanner = () => `<div class="banner banner-info">${icon('lock')}<span><b>View-only access.</b> The space owner has given this device viewer permissions — you can browse but not edit.</span></div>`;

/* =============================== EDITOR =============================== */
function editor(ctx) {
  const { store } = ctx;
  const d = store.dashboard(store.session.route.did);
  const stage = stageOf(store, d.id);
  let inner = '';
  if (stage === 'setup') inner = setupStage(ctx, d);
  else if (stage === 'build') inner = buildStage(ctx, d);
  else if (stage === 'data') inner = dataStage(ctx, d);
  else inner = publishStage(ctx, d);
  return `<div class="editor stage-${stage}" data-key="editor-${stage}">${!store.canEdit() ? viewerBanner() : ''}${inner}</div>`;
}

const AUDIENCES = ['Executives', 'My team', 'Customers', 'Public'];
const CADENCES = ['Real-time', 'Hourly', 'Daily', 'Weekly'];

function setupStage(ctx, d) {
  const { store } = ctx;
  const dis = store.canEdit() ? '' : 'disabled';
  const k = (f) => `d:${d.id}.${f}`;
  return `<div class="scroll stage-scroll" data-scroll-id="stage-setup">
    <div class="setup-wrap">
      <header class="stage-head"><span class="eyebrow">Step 1 of 4 · Setup</span><h1>What is this dashboard for?</h1>
        <p class="muted">Every keystroke is captured. Close the tab mid-sentence and reopen it on another device — your cursor will be waiting.</p></header>
      <div class="card form-card">
        <label class="field"><span>Dashboard title</span><input data-bind="doc:${k('title')}" value="${esc(d.title || '')}" maxlength="60" placeholder="e.g. Q4 Sales Command Center" ${dis}></label>
        <label class="field"><span>Description</span><textarea data-bind="doc:${k('desc')}" rows="4" maxlength="400" placeholder="Who looks at this and what decisions does it drive?" ${dis}>${esc(d.desc || '')}</textarea></label>
        <div class="field"><span>Audience</span><div class="seg" role="radiogroup">${AUDIENCES.map((a) => `<button class="seg-btn ${d.audience === a ? 'on' : ''}" role="radio" aria-checked="${d.audience === a}" data-action="setDoc" data-k="${k('audience')}" data-v="${a}" ${dis}>${a}</button>`).join('')}</div></div>
        <div class="field-row">
          <label class="field"><span>Refresh cadence</span><select data-bind="doc:${k('cadence')}" ${dis}>${CADENCES.map((c) => `<option value="${c}" ${(d.cadence || 'Daily') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
          <div class="field"><span>Accent colour</span><div class="swatches">${Object.entries(COLORS).map(([n, hex]) => `<button class="swatch ${(d.accent || 'indigo') === n ? 'on' : ''}" style="--c:${hex}" data-action="setDoc" data-k="${k('accent')}" data-v="${n}" aria-label="${n}" ${dis}></button>`).join('')}</div></div>
        </div>
      </div>
      <div class="stage-foot"><span class="muted small">${icon('bolt')} Auto-captured · synced to your devices</span>
        <button class="btn btn-primary" data-action="nextStage" ${!(d.title || '').trim() ? 'disabled title="Give it a title first"' : ''}>Continue to Build ${icon('play')}</button></div>
    </div>
  </div>`;
}

/* ---------- build ---------- */
export function canvasRows(widgets, pending) {
  let rows = 6;
  for (const w of widgets) rows = Math.max(rows, w.y + w.h);
  if (pending) rows = Math.max(rows, pending.to.y + pending.to.h);
  return rows + 3;
}

function buildStage(ctx, d) {
  const { store, ui } = ctx;
  const s = store.session;
  const widgets = store.widgets(d.id);
  const ed = store.canEdit();
  const dis = ed ? '' : 'disabled';
  const pending = s.pending && widgets.some((w) => w.id === s.pending.wid) ? s.pending : null;
  const zoom = s.zoom || ui.fitZoom || 1;
  const rows = canvasRows(widgets, pending);
  const H = rows * ROW;
  const pendW = pending && widgets.find((w) => w.id === pending.wid);
  return `<div class="build">
    <aside class="palette panel">
      <h3 class="panel-title">Components</h3>
      <div class="palette-list">${Object.entries(TYPES).map(([t, T]) => `<button class="palette-item" data-action="quickAdd" data-type="${t}" title="${ed ? `Add ${T.label}` : 'View-only access'}" ${dis}><span class="pi-ico" style="--c:${COLORS[d.accent] || COLORS.indigo}">${icon(T.icon)}</span><span class="pi-txt"><b>${T.label}</b><small>${T.desc}</small></span></button>`).join('')}</div>
      <button class="btn btn-sm full" data-action="openModal" data-type="addWidget" ${dis}>${icon('sparkle')} Guided add…</button>
    </aside>
    <section class="canvas-area">
      <div class="canvas-toolbar">
        <div class="zoom" role="group" aria-label="Zoom">
          <button class="icon-btn sm" data-action="zoom" data-dir="-1" aria-label="Zoom out">${icon('zoomOut')}</button>
          <span class="zoom-val">${Math.round(zoom * 100)}%</span>
          <button class="icon-btn sm" data-action="zoom" data-dir="1" aria-label="Zoom in">${icon('zoomIn')}</button>
          <button class="icon-btn sm ${!s.zoom ? 'active' : ''}" data-action="zoom" data-dir="0" aria-label="Fit to width" title="Fit">${icon('fit')}</button>
        </div>
        ${pending && !ui.dragging ? `<div class="pending-chip" role="status">${icon('move')}<span>Unfinished ${pending.type} of <b>${esc(pendW?.title || 'widget')}</b>${pending.device && pending.device !== store.deviceId ? ` from ${esc((store.devices[pending.device]?.name || 'another device').split(' · ')[0])}` : ''}</span>
          <button class="btn btn-xs btn-primary" data-action="commitPending" ${dis}>${icon('check')} Finish</button><button class="btn btn-xs" data-action="cancelPending" ${dis}>Revert</button></div>` : `<span class="muted small hide-sm">${plural(widgets.length, 'component')} · ${ed ? 'drag to move · corner to resize · arrows nudge' : 'view-only mode'}</span>`}
        <button class="btn btn-primary btn-sm" data-action="nextStage">Continue to Data ${icon('play')}</button>
      </div>
      <div class="canvas-viewport scroll" data-scroll-id="canvas" data-key="canvas-vp">
        <div class="canvas-sizer" style="width:${Math.round(CANVAS_W * zoom)}px;height:${Math.round(H * zoom)}px">
          <div class="canvas ${ed ? 'editable' : ''}" id="canvas" data-action="canvasBg" style="transform:scale(${zoom});height:${H}px;--row:${ROW}px">
            ${!widgets.length ? `<div class="canvas-empty"><div>${icon('grid')}</div><b>Empty canvas</b><p class="muted small">Add components from the left. Each one is synced field-by-field.</p></div>` : ''}
            ${pending ? `<div class="widget-ghost" style="--x:${pending.from.x};--y:${pending.from.y};--w:${pending.from.w};--h:${pending.from.h}"></div>` : ''}
            ${widgets.map((w) => widgetEl(ctx, d, w, widgets, pending)).join('')}
          </div>
        </div>
      </div>
    </section>
    <aside class="inspector panel scroll" data-scroll-id="inspector">${inspector(ctx, d, widgets)}</aside>
  </div>`;
}

function othersOn(store, did, wid) {
  return Object.entries(store.sessions).filter(([id, r]) => id !== store.deviceId && store.online.includes(id) && r.session?.route?.did === did && r.session.selected === wid && r.session.route.name === 'editor');
}

function widgetEl(ctx, d, w, widgets, pending) {
  const { store, ui } = ctx;
  const s = store.session;
  const p = pending && pending.wid === w.id ? pending.to : w;
  const sel = s.selected === w.id;
  const flash = (ui.flash && sel) || (ui.remoteFlash && ui.remoteFlash.has(w.id)) ? 'flash' : '';
  const others = othersOn(store, d.id, w.id);
  return `<div class="widget ${sel ? 'selected' : ''} ${pending && pending.wid === w.id ? 'is-pending' : ''} ${flash}" data-key="w-${w.id}" data-wid="${w.id}"
      style="--x:${p.x};--y:${p.y};--w:${p.w};--h:${p.h};--c:${COLORS[w.color] || COLORS.indigo}" tabindex="0" role="button" aria-pressed="${sel}" aria-label="${esc(w.title || 'Untitled')} ${TYPES[w.type]?.label || ''}" data-action="selectWidget">
    <div class="widget-card">
      <div class="widget-head"><span class="widget-title">${esc(w.title || 'Untitled')}</span><span class="widget-type">${TYPES[w.type]?.label || w.type}</span></div>
      <div class="widget-body">${renderWidgetBody(w, widgets)}</div>
      ${store.canEdit() && stageOf(store, d.id) === 'build' ? '<span class="resize-handle" data-resize="1" aria-hidden="true"></span>' : ''}
      ${others.map(([id]) => `<span class="presence-tag">${esc((store.devices[id]?.name || 'Device').split(' · ')[0])}</span>`).join('')}
    </div>
  </div>`;
}

function inspector(ctx, d, widgets) {
  const { store } = ctx;
  const s = store.session;
  const w = widgets.find((x) => x.id === s.selected);
  const dis = store.canEdit() ? '' : 'disabled';
  if (!w) {
    return `<div class="insp-empty">
      <h3 class="panel-title">Inspector</h3>
      <div class="empty-ill">${icon('grid')}</div>
      <p><b>Select a component</b> to edit it.</p>
      <p class="muted small">Your selection is part of your saved state — switch devices and the same component will still be selected.</p>
      <div class="tip card">${icon('sparkle')}<p class="small"><b>Try this:</b> start dragging a widget, then hit X-ray → Simulate crash. The half-finished move waits for you to finish or revert.</p></div>
    </div>`;
  }
  const k = (f) => `doc:d:${d.id}.w:${w.id}.${f}`;
  const T = TYPES[w.type];
  const num = (f, label, extra = '') => `<label class="field"><span>${label}</span><input type="number" data-bind="${k(f)}" data-type="number" value="${w[f] ?? ''}" ${extra} ${dis}></label>`;
  const txt = (f, label, ph = '') => `<label class="field"><span>${label}</span><input data-bind="${k(f)}" value="${esc(w[f] ?? '')}" placeholder="${ph}" ${dis}></label>`;
  let specific = '';
  if (w.type === 'kpi') specific = `<div class="field-row">${txt('prefix', 'Prefix', '$')}${txt('suffix', 'Suffix', '%')}</div><div class="field-row">${w.formula ? `<div class="field"><span>Value</span><div class="readonly">ƒx formula</div></div>` : num('value', 'Value')}${num('delta', 'Trend %', 'step="0.1"')}</div>`;
  if (w.type === 'progress') specific = `<div class="field-row">${num('value', 'Current')}${num('target', 'Target')}</div><div class="field-row">${txt('prefix', 'Prefix')}${txt('suffix', 'Suffix')}</div>`;
  if (w.type === 'note') specific = `<label class="field"><span>Note text</span><textarea rows="5" data-bind="${k('text')}" ${dis}>${esc(w.text || '')}</textarea></label>`;
  if (HAS_SERIES(w.type)) specific = `<p class="muted small">${plural((w.data || []).length, 'data point')} · edit them in the <a href="#" data-action="goStage" data-stage="data">Data stage</a>.</p>`;
  return `<div class="insp">
    <div class="insp-head"><span class="type-badge" style="--c:${COLORS[w.color] || COLORS.indigo}">${icon(T.icon)} ${T.label}</span>
      <button class="icon-btn sm" data-action="deselect" aria-label="Close inspector">${icon('x')}</button></div>
    ${txt('title', 'Title')}
    <div class="field"><span>Type</span><div class="seg seg-wrap">${Object.entries(TYPES).map(([t, TT]) => `<button class="seg-btn sm ${w.type === t ? 'on' : ''}" data-action="setDoc" data-k="d:${d.id}.w:${w.id}.type" data-v="${t}" ${dis}>${TT.label}</button>`).join('')}</div></div>
    <div class="field"><span>Colour</span><div class="swatches">${Object.entries(COLORS).map(([n, hex]) => `<button class="swatch sm ${w.color === n ? 'on' : ''}" style="--c:${hex}" data-action="setDoc" data-k="d:${d.id}.w:${w.id}.color" data-v="${n}" aria-label="${n}" ${dis}></button>`).join('')}</div></div>
    <div class="field-row">${num('w', 'Width (cols)', 'min="2" max="12"')}${num('h', 'Height (rows)', 'min="1" max="8"')}</div>
    ${specific}
    <p class="muted small">Column ${w.x + 1}, row ${w.y + 1} · last change ${relTime(tsTime(store.regs[`d:${d.id}.w:${w.id}.x`]?.t || '0'))}</p>
    <div class="insp-actions"><button class="btn btn-sm" data-action="duplicateWidget" ${dis}>${icon('copy')} Duplicate</button><button class="btn btn-sm btn-danger-ghost" data-action="askDelete" ${dis}>${icon('trash')} Delete</button></div>
  </div>`;
}

/* ---------- data ---------- */
function dataStage(ctx, d) {
  const { store } = ctx;
  const s = store.session;
  const widgets = store.widgets(d.id);
  const w = widgets.find((x) => x.id === s.selected) || null;
  const dis = store.canEdit() ? '' : 'disabled';
  let main = '';
  if (!w) {
    main = `<div class="empty-state">${icon('database')}<h3>Pick a component to bind data</h3><p class="muted">Choose from the list. Tables, formulas and scratch calculations are all captured live.</p></div>`;
  } else {
    let editorHtml = '';
    if (HAS_SERIES(w.type)) {
      const rows = w.data || [];
      editorHtml = `<div class="card table-card">
        <div class="tc-head"><h3>Data points</h3><div class="tc-actions"><button class="btn btn-xs" data-action="openBulk" ${dis}>Bulk edit</button><button class="btn btn-xs btn-primary" data-action="addRow" ${dis}>${icon('plus')} Row</button></div></div>
        <table class="data-table"><thead><tr><th>Label</th><th>Value</th><th class="sr-only">Remove</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr data-key="r-${i}"><td><input data-input="cell" data-wid="${w.id}" data-row="${i}" data-col="l" data-focus-id="cell:${w.id}:${i}:l" value="${esc(r.l ?? '')}" aria-label="Label row ${i + 1}" ${dis}></td>
          <td><input type="number" step="any" data-input="cell" data-wid="${w.id}" data-row="${i}" data-col="v" data-focus-id="cell:${w.id}:${i}:v" value="${r.v ?? ''}" aria-label="Value row ${i + 1}" ${dis}></td>
          <td><button class="icon-btn sm" data-action="removeRow" data-row="${i}" aria-label="Remove row ${i + 1}" ${dis}>${icon('x')}</button></td></tr>`).join('')}
        </tbody></table>
        ${!rows.length ? '<p class="muted small center">No rows yet.</p>' : ''}
      </div>`;
    } else if (w.type === 'kpi' || w.type === 'progress') {
      const { value, error } = widgetValue(w, widgets);
      const refs = widgets.filter((x) => x.id !== w.id);
      editorHtml = `<div class="card">
        <h3>Value</h3>
        <div class="field-row">
          <label class="field"><span>Static value</span><input type="number" step="any" data-bind="doc:d:${d.id}.w:${w.id}.value" data-type="number" value="${w.value ?? ''}" ${w.formula ? 'disabled' : dis}></label>
          ${w.type === 'progress' ? `<label class="field"><span>Target</span><input type="number" step="any" data-bind="doc:d:${d.id}.w:${w.id}.target" data-type="number" value="${w.target ?? ''}" ${dis}></label>` : `<label class="field"><span>Trend %</span><input type="number" step="0.1" data-bind="doc:d:${d.id}.w:${w.id}.delta" data-type="number" value="${w.delta ?? ''}" ${dis}></label>`}
        </div>
        <label class="field"><span>Formula <small class="muted">(optional — overrides static value)</small></span>
          <input class="mono" data-bind="doc:d:${d.id}.w:${w.id}.formula" value="${esc(w.formula || '')}" placeholder="e.g. sum([Monthly revenue]) / 1000" ${dis}></label>
        <div class="formula-result ${error && w.formula ? 'err' : ''}">${w.formula ? (error ? `${icon('alert')} ${esc(error)}` : `= <b>${esc(w.prefix || '')}${fmtNum(value, { compact: false })}${esc(w.suffix || '')}</b>`) : '<span class="muted">No formula — using the static value.</span>'}</div>
        <div class="chips">${refs.map((r) => `<button class="chip-btn" data-action="insertRef" data-target="formula" data-name="${esc(r.title || '')}" ${dis}>[${esc(r.title || 'Untitled')}]</button>`).join('')}</div>
      </div>`;
    } else if (w.type === 'note') {
      editorHtml = `<div class="card"><h3>Note text</h3><textarea rows="6" data-bind="doc:d:${d.id}.w:${w.id}.text" ${dis}>${esc(w.text || '')}</textarea></div>`;
    }
    main = `<div class="data-preview card" style="--c:${COLORS[w.color] || COLORS.indigo}">
        <div class="widget-head"><span class="widget-title">${esc(w.title || 'Untitled')}</span><span class="widget-type">${TYPES[w.type].label}</span></div>
        <div class="widget-body" style="height:${Math.max(120, w.h * 58)}px">${renderWidgetBody(w, widgets)}</div></div>
      ${editorHtml}`;
  }
  return `<div class="datastage">
    <aside class="wlist panel scroll" data-scroll-id="wlist">
      <h3 class="panel-title">Components</h3>
      ${widgets.map((x) => `<button class="wl-item ${s.selected === x.id ? 'on' : ''}" data-action="selectWidget" data-wid="${x.id}" data-key="wl-${x.id}"><span class="wl-dot" style="--c:${COLORS[x.color] || COLORS.indigo}"></span><span><b>${esc(x.title || 'Untitled')}</b><small>${TYPES[x.type]?.label}${HAS_SERIES(x.type) ? ` · ${(x.data || []).length} pts` : x.formula ? ' · ƒx' : ''}</small></span></button>`).join('') || '<p class="muted small">No components — add some in Build.</p>'}
    </aside>
    <section class="data-main scroll" data-scroll-id="stage-data">
      <div class="data-inner">${main}
      <div class="stage-foot"><button class="btn btn-ghost" data-action="goStage" data-stage="build">${icon('back')} Build</button><button class="btn btn-primary" data-action="nextStage">Continue to Publish ${icon('play')}</button></div></div>
    </section>
    <aside class="scratch panel scroll" data-scroll-id="scratch">${scratchpad(ctx, d, widgets, w)}</aside>
  </div>`;
}

function scratchpad(ctx, d, widgets, sel) {
  const { store } = ctx;
  const sc = store.session.scratch || { expr: '', history: [] };
  const dis = store.canEdit() ? '' : 'disabled';
  let live = '';
  if (sc.expr && sc.expr.trim()) {
    try { live = `<span class="ok">= ${fmtNum(evaluate(sc.expr, makeResolver(widgets)), { compact: false })}</span>`; }
    catch (e) { live = `<span class="err">${esc(e.message)}</span>`; }
  } else live = '<span class="muted">Type an expression and press Enter</span>';
  const showApply = sel && (sel.type === 'kpi' || sel.type === 'progress');
  return `<h3 class="panel-title">${icon('calc')} Scratchpad <span class="tag">temporary</span></h3>
    <p class="muted small">What-if maths that isn't part of the dashboard — yet it survives crashes and follows you across devices.</p>
    <div class="scratch-input"><input class="mono" data-bind="ses:scratch.expr" data-enter="scratchEval" value="${esc(sc.expr || '')}" placeholder="sum([Monthly revenue]) * 1.1" aria-label="Scratchpad expression" autocomplete="off" spellcheck="false" ${dis}>
      <button class="btn btn-primary btn-sm" data-action="scratchEval" aria-label="Evaluate" ${dis}>=</button></div>
    <div class="scratch-live">${live}</div>
    <div class="chips">${widgets.slice(0, 10).map((x) => `<button class="chip-btn" data-action="insertRef" data-target="scratch" data-name="${esc(x.title || '')}" ${dis}>[${esc(x.title || 'Untitled')}]</button>`).join('')}</div>
    <div class="chips fn">${FUNC_NAMES.map((f) => `<button class="chip-btn ghost" data-action="insertFn" data-fn="${f}" ${dis}>${f}()</button>`).join('')}</div>
    <h4 class="sub-title">History <span class="count">${sc.history.length}</span></h4>
    <ol class="scratch-history">${sc.history.map((h, i) => `<li data-key="sh-${h.at}">
        <button class="sh-main" data-action="scratchReuse" data-i="${i}" title="Reuse expression" ${dis}><code>${esc(h.expr)}</code><b>= ${fmtNum(h.result, { compact: false })}</b></button>
        ${showApply ? `<button class="btn btn-xs" data-action="applyScratch" data-i="${i}" title="Use as value of “${esc(sel.title)}”" ${dis}>→ ${esc((sel.title || '').slice(0, 10))}</button>` : ''}
        <button class="icon-btn sm" data-action="scratchRemove" data-i="${i}" aria-label="Remove" ${dis}>${icon('x')}</button></li>`).join('') || '<li class="muted small">No calculations yet.</li>'}</ol>`;
}

/* ---------- publish ---------- */
const CHECKS = [['layout', 'Layout reviewed on desktop & tablet'], ['data', 'Numbers verified against source'], ['audience', 'Right audience & permissions']];

function publishStage(ctx, d) {
  const { store } = ctx;
  const widgets = store.widgets(d.id);
  const ch = changesFor(store, d);
  const pub = store.session.publish[d.id] || { checks: {}, note: '' };
  const allChecked = CHECKS.every(([k]) => pub.checks && pub.checks[k]);
  const dis = store.canEdit() ? '' : 'disabled';
  const next = (d.published ? d.published.version : 0) + 1;
  const versions = Object.values(d.ver || {}).sort((a, b) => b.version - a.version);
  const rows = Math.max(4, ...widgets.map((w) => w.y + w.h));
  return `<div class="scroll stage-scroll" data-scroll-id="stage-publish">
    <div class="publish-wrap">
      <header class="stage-head"><span class="eyebrow">Step 4 of 4 · Publish</span><h1>Review &amp; go live</h1>
        <p class="muted">The checklist and release note are part of your in-progress state — start here, finish on another device.</p></header>
      <div class="publish-grid">
        <section class="card preview-card">
          <div class="pc-head"><h3>${esc(d.title || 'Untitled')}</h3><span class="muted small">${esc(d.audience || 'No audience')} · ${esc(d.cadence || 'Daily')}</span></div>
          <div class="preview-grid" style="--rows:${rows}">${widgets.map((w) => `<div class="pv-w" data-key="pv-${w.id}" style="grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h};--c:${COLORS[w.color] || COLORS.indigo}"><div class="widget-head"><span class="widget-title">${esc(w.title || '')}</span></div><div class="widget-body">${renderWidgetBody(w, widgets)}</div></div>`).join('') || '<p class="muted center">Nothing to preview yet.</p>'}</div>
        </section>
        <aside class="publish-side">
          <div class="card"><h3>Changes ${d.published ? `since v${d.published.version}` : 'in this draft'} <span class="count">${ch.length}</span></h3>
            <ul class="changes">${ch.slice(0, 14).map((c) => `<li class="ch-${c.kind}">${esc(c.text)}</li>`).join('') || '<li class="muted">No changes to publish.</li>'}${ch.length > 14 ? `<li class="muted">+${ch.length - 14} more</li>` : ''}</ul></div>
          <div class="card"><h3>Pre-flight checklist</h3>
            ${CHECKS.map(([k, l]) => `<label class="check"><input type="checkbox" data-bind="ses:publish.${d.id}.checks.${k}" ${pub.checks && pub.checks[k] ? 'checked' : ''} ${dis}><span>${l}</span></label>`).join('')}</div>
          <div class="card"><h3>Release note</h3><textarea rows="3" data-bind="ses:publish.${d.id}.note" placeholder="What changed and why?" ${dis}>${esc(pub.note || '')}</textarea></div>
          <button class="btn btn-primary btn-lg full" data-action="openPublish" ${!allChecked || (!ch.length && d.published) || dis ? 'disabled' : ''}>${icon('rocket')} Publish v${next}</button>
          ${!allChecked ? '<p class="muted small center">Complete the checklist to publish.</p>' : (!ch.length && d.published) ? '<p class="muted small center">Nothing new to publish.</p>' : ''}
          ${versions.length ? `<div class="card"><h3>Version history</h3><ul class="versions">${versions.map((v) => `<li><span class="tag tag-ok">v${v.version}</span><div><b>${esc(v.note || 'No release note')}</b><small class="muted">${relTime(v.at)} · ${esc(store.devices[v.by]?.name || 'a device')} · ${plural(v.changes || 0, 'change')}</small></div></li>`).join('')}</ul></div>` : ''}
        </aside>
      </div>
    </div>
  </div>`;
}

/* =============================== MODALS =============================== */
function modal(ctx) {
  const { store, ui } = ctx;
  const m = store.session.modal;
  let html = '';
  switch (m.type) {
    case 'addWidget': html = addWidgetModal(ctx, m); break;
    case 'newDash': html = newDashModal(ctx, m); break;
    case 'confirmDelete': html = confirmDeleteModal(ctx, m); break;
    case 'confirmDeleteDash': html = confirmDeleteDashModal(ctx, m); break;
    case 'publish': html = publishModal(ctx, m); break;
    case 'bulk': html = bulkModal(ctx, m); break;
    case 'conflicts': html = conflictsModal(ctx); break;
    case 'share': html = shareModal(ctx); break;
    case 'devices': html = devicesModal(ctx); break;
    default: return '';
  }
  const wide = ['conflicts', 'devices', 'addWidget', 'newDash'].includes(m.type);
  return `<div class="modal-layer" data-action="closeModal" data-key="modal-${m.type}">
    <div class="modal card ${wide ? 'wide' : ''} ${ui.flash ? 'flash' : ''}" role="dialog" aria-modal="true" aria-label="${esc(modalLabel(m, store))}" data-action="noop">${html}</div></div>`;
}

const mHead = (title, sub, step, total) => `<header class="m-head">
  <div><h2>${title}</h2>${sub ? `<p class="muted small">${sub}</p>` : ''}</div>
  <button class="icon-btn" data-action="closeModal" aria-label="Close">${icon('x')}</button></header>
  ${step ? `<div class="m-steps" aria-label="Step ${step} of ${total}">${Array.from({ length: total }, (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('')}<span>Step ${step} of ${total}</span></div>` : ''}`;
const persistNote = '<p class="persist-note">' + icon('bolt') + ' This unfinished dialog is part of your live state — close the tab or switch devices and it reopens at this exact step.</p>';

function addWidgetModal(ctx, m) {
  const { store } = ctx;
  const d = store.dashboard(store.session.route.did);
  const dr = m.draft || {};
  const T = TYPES[dr.type];
  let body = '';
  if (m.step === 1) {
    body = `<div class="type-grid">${Object.entries(TYPES).map(([t, TT]) => `<button class="type-card ${dr.type === t ? 'on' : ''}" data-action="wizType" data-type="${t}"><span class="pi-ico">${icon(TT.icon)}</span><b>${TT.label}</b><small>${TT.desc}</small></button>`).join('')}</div>`;
  } else if (m.step === 2) {
    const preview = { id: 'preview', type: dr.type, title: dr.title, color: dr.color, ...sampleFor(dr.type) };
    body = `<div class="wiz-2">
      <div>
        <label class="field"><span>Title</span><input data-bind="ses:modal.draft.title" value="${esc(dr.title || '')}" placeholder="${T ? `My ${T.label.toLowerCase()}` : ''}" maxlength="40" autocomplete="off"></label>
        <div class="field"><span>Colour</span><div class="swatches">${Object.entries(COLORS).map(([n, hex]) => `<button class="swatch ${dr.color === n ? 'on' : ''}" style="--c:${hex}" data-action="setSes" data-path="modal.draft.color" data-v="${n}" aria-label="${n}"></button>`).join('')}</div></div>
      </div>
      <div class="wiz-preview" style="--c:${COLORS[dr.color] || COLORS.indigo}"><div class="widget-head"><span class="widget-title">${esc(dr.title || 'Untitled')}</span><span class="widget-type">${T?.label || ''}</span></div><div class="widget-body">${renderWidgetBody(preview, [])}</div></div>
    </div>`;
  } else {
    const widgets = store.widgets(d.id);
    const spot = findSpot(widgets, dr.w || 3, dr.h || 2);
    const rows = Math.max(6, ...widgets.map((w) => w.y + w.h), spot.y + (dr.h || 2));
    body = `<div class="wiz-3">
      <div class="field-row">
        <label class="field"><span>Width (columns)</span><input type="number" min="2" max="12" data-bind="ses:modal.draft.w" data-type="number" value="${dr.w || 3}"></label>
        <label class="field"><span>Height (rows)</span><input type="number" min="1" max="8" data-bind="ses:modal.draft.h" data-type="number" value="${dr.h || 2}"></label>
      </div>
      <p class="muted small">It will be placed at the first free spot: column ${spot.x + 1}, row ${spot.y + 1}.</p>
      <div class="mini placement" style="--rows:${rows}">${widgets.map((w) => `<i style="grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h};--c:#64748b"></i>`).join('')}
        <i class="new" style="grid-column:${spot.x + 1} / span ${Math.min(12, dr.w || 3)};grid-row:${spot.y + 1} / span ${dr.h || 2};--c:${COLORS[dr.color] || COLORS.indigo}"></i></div>
    </div>`;
  }
  return `${mHead('Add a component', 'Guided, multi-step — resumable at any step', m.step, 3)}
    <div class="m-body">${body}</div>${persistNote}
    <footer class="m-foot">
      ${m.step > 1 ? `<button class="btn btn-ghost" data-action="wizStep" data-dir="-1">${icon('back')} Back</button>` : '<span></span>'}
      ${m.step < 3 ? `<button class="btn btn-primary" data-action="wizStep" data-dir="1" ${!dr.type ? 'disabled' : ''}>Next ${icon('play')}</button>` : `<button class="btn btn-primary" data-action="wizFinish">${icon('plus')} Add to canvas</button>`}
    </footer>`;
}

export function sampleFor(type) {
  switch (type) {
    case 'kpi': return { value: 4280, delta: 6.5, prefix: '' };
    case 'bar': return { data: [{ l: 'A', v: 40 }, { l: 'B', v: 65 }, { l: 'C', v: 52 }, { l: 'D', v: 80 }] };
    case 'line': return { data: [{ l: 'Mon', v: 12 }, { l: 'Tue', v: 18 }, { l: 'Wed', v: 15 }, { l: 'Thu', v: 24 }, { l: 'Fri', v: 28 }] };
    case 'donut': return { data: [{ l: 'One', v: 50 }, { l: 'Two', v: 30 }, { l: 'Three', v: 20 }] };
    case 'progress': return { value: 64, target: 100, suffix: '%' };
    case 'note': return { text: 'Add context for your readers here.' };
    default: return {};
  }
}

function newDashModal(ctx, m) {
  const dr = m.draft || {};
  let body = '';
  if (m.step === 1) {
    body = `<div class="tpl-grid">${Object.entries(TEMPLATES).map(([k, t]) => {
      const ws = t.widgets.map((w, i) => ({ ...w, id: String(i) }));
      return `<button class="tpl-card ${dr.template === k ? 'on' : ''}" data-action="pickTemplate" data-tpl="${k}">${miniPreview(ws, 'indigo')}<b>${t.label}</b><small>${t.desc}</small></button>`;
    }).join('')}</div>`;
  } else {
    body = `<label class="field"><span>Dashboard title</span><input data-bind="ses:modal.draft.title" value="${esc(dr.title || '')}" maxlength="60" autocomplete="off"></label>
      <p class="muted small">Template: <b>${TEMPLATES[dr.template]?.label}</b> · ${TEMPLATES[dr.template]?.widgets.length || 0} components</p>`;
  }
  return `${mHead('New dashboard', 'Choose a starting point', m.step, 2)}
    <div class="m-body">${body}</div>${persistNote}
    <footer class="m-foot">
      ${m.step > 1 ? `<button class="btn btn-ghost" data-action="newDashStep" data-dir="-1">${icon('back')} Back</button>` : '<span></span>'}
      ${m.step < 2 ? `<button class="btn btn-primary" data-action="newDashStep" data-dir="1" ${!dr.template ? 'disabled' : ''}>Next ${icon('play')}</button>` : `<button class="btn btn-primary" data-action="createDash" ${!(dr.title || '').trim() ? 'disabled' : ''}>Create dashboard</button>`}
    </footer>`;
}

function confirmDeleteModal(ctx, m) {
  const { store } = ctx;
  const d = store.dashboard(store.session.route.did);
  const w = d && d.widgets[m.wid];
  return `${mHead('Delete component?', '')}
    <div class="m-body"><p>“<b>${esc(w?.title || 'Untitled')}</b>” will be removed from the draft. You can still discard this change before publishing.</p>
    <p class="muted small">If another device edits this component while you're offline, StateSync will flag an <b>edit-vs-delete conflict</b> so nothing silently disappears.</p></div>
    <footer class="m-foot"><button class="btn btn-ghost" data-action="closeModal">Cancel</button><button class="btn btn-danger" data-action="confirmDelete">${icon('trash')} Delete</button></footer>`;
}

function confirmDeleteDashModal(ctx, m) {
  const d = ctx.store.dashboard(m.did);
  return `${mHead('Delete dashboard?', '')}
    <div class="m-body"><p>“<b>${esc(d?.title || 'Untitled')}</b>” will be removed from this space across all connected devices.</p></div>
    <footer class="m-foot"><button class="btn btn-ghost" data-action="closeModal">Cancel</button><button class="btn btn-danger" data-action="confirmDeleteDash">${icon('trash')} Delete dashboard</button></footer>`;
}

function publishModal(ctx, m) {
  const { store } = ctx;
  const d = store.dashboard(m.did);
  if (!d) return '';
  if (m.step === 2) {
    return `<div class="m-success"><div class="burst">${icon('check')}</div><h2>Published v${d.published?.version}</h2>
      <p class="muted">Every device now sees this version. Your workflow is complete.</p>
      <div class="m-foot center"><button class="btn" data-action="closeModal">Keep editing</button><button class="btn btn-primary" data-action="goHome">Back to space</button></div></div>`;
  }
  const ch = changesFor(store, d);
  const pub = store.session.publish[d.id] || {};
  return `${mHead(`Publish “${esc(d.title || 'Untitled')}”`, 'Final confirmation', 1, 2)}
    <div class="m-body">
      <p>You're about to publish <b>${plural(ch.length, 'change')}</b> as <b>version ${(d.published ? d.published.version : 0) + 1}</b>.</p>
      ${pub.note ? `<blockquote class="note-quote">${esc(pub.note)}</blockquote>` : '<p class="muted small">No release note.</p>'}
    </div>${persistNote}
    <footer class="m-foot"><button class="btn btn-ghost" data-action="closeModal">Not yet</button><button class="btn btn-primary" data-action="doPublish">${icon('rocket')} Publish now</button></footer>`;
}

export function parseBulk(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const parts = l.split(/[,;\t]/);
    const v = parseFloat(String(parts[parts.length - 1]).replace(/[^0-9.\-e]/gi, ''));
    return { l: parts.length > 1 ? parts.slice(0, -1).join(',').trim() : '', v: Number.isFinite(v) ? v : 0 };
  });
}

function bulkModal(ctx, m) {
  const rows = parseBulk(m.text);
  return `${mHead('Bulk edit data', 'One “label, value” per line — paste from a spreadsheet')}
    <div class="m-body"><textarea class="mono" rows="10" data-bind="ses:modal.text" spellcheck="false" placeholder="Jan, 1200&#10;Feb, 1350">${esc(m.text || '')}</textarea>
    <p class="muted small">${plural(rows.length, 'row')} detected. Unapplied text is saved as part of your session.</p></div>
    <footer class="m-foot"><button class="btn btn-ghost" data-action="closeModal">Cancel</button><button class="btn btn-primary" data-action="applyBulk">Apply ${plural(rows.length, 'row')}</button></footer>`;
}

function conflictsModal(ctx) {
  const { store } = ctx;
  const open = store.conflicts.filter((c) => !c.resolved);
  const done = store.conflicts.filter((c) => c.resolved).slice(-6).reverse();
  const dn = (id) => (id === store.deviceId ? 'This device' : (store.devices[id]?.name || 'Another device'));
  const side = (c, which) => {
    const x = c[which];
    const isWinner = c.winner === which;
    let val = valueLabel(x.v);
    if (c.kind === 'edit-deleted') val = which === 'a' ? '<em>Deleted</em>' : `Edited ${esc(x.field)} → ${valueLabel(x.fieldValue)}`;
    return `<div class="cf-side ${isWinner ? 'winner' : ''}">
      <div class="cf-dev">${devIcon(store.devices[x.d]?.kind)}<span><b>${esc(dn(x.d))}</b><small>${relTime(tsTime(x.t))}</small></span>${isWinner ? '<span class="tag tag-ok">applied</span>' : ''}</div>
      <div class="cf-val">${val}</div>
      <button class="btn btn-sm ${isWinner ? '' : 'btn-primary'}" data-action="resolveConflict" data-id="${c.id}" data-pick="${which}" ${store.canEdit() ? '' : 'disabled'}>${isWinner ? 'Keep this' : 'Use this instead'}</button>
    </div>`;
  };
  return `${mHead(`${icon('merge')} Conflict center`, 'Concurrent edits were auto-merged by the most recent edit. Nothing is lost — review and choose.')}
    <div class="m-body cf-body">
      ${open.length ? open.map((c) => `<article class="cf card" data-key="cf-${c.id}">
        <header><span class="cf-kind ${c.kind}">${c.kind === 'edit-deleted' ? 'Edit vs. delete' : 'Concurrent edit'}</span><b>${esc(keyLabel(store, c.key))}</b></header>
        <div class="cf-sides">${side(c, 'a')}<span class="cf-vs">vs</span>${side(c, 'b')}</div>
        ${c.kind === 'concurrent' && typeof c.a.v === 'string' && typeof c.b.v === 'string' ? `<button class="btn btn-xs btn-ghost" data-action="resolveConflict" data-id="${c.id}" data-pick="both" ${store.canEdit() ? '' : 'disabled'}>${icon('merge')} Combine both</button>` : ''}
      </article>`).join('') : `<div class="empty-state small">${icon('check')}<h3>All clear</h3><p class="muted">No open conflicts. Edit the same field on two offline devices to see one.</p></div>`}
      ${done.length ? `<details class="cf-history"><summary>Recently resolved (${done.length})</summary><ul>${done.map((c) => `<li><b>${esc(keyLabel(store, c.key))}</b> <span class="muted small">· ${esc(dn(c.resolvedBy))} · ${relTime(c.resolvedAt)}</span></li>`).join('')}</ul></details>` : ''}
    </div>`;
}

function shareModal(ctx) {
  const { store } = ctx;
  const link = `${location.origin}/app?space=${store.spaceId}`;
  return `${mHead('Continue on another device', 'Your space follows you — no account needed')}
    <div class="m-body share">
      <div class="big-code" aria-label="Space code">${store.spaceId.split('').map((c) => `<span>${c}</span>`).join('')}</div>
      <div class="copy-row"><input readonly value="${esc(link)}" aria-label="Space link"><button class="btn btn-primary" data-action="copyLink">${icon('copy')} Copy link</button></div>
      <ol class="share-steps">
        <li>Open <b>${esc(location.host)}</b> on your tablet or phone (same network or deployed URL).</li>
        <li>Choose <b>Join from another device</b> and enter the code — or open the link.</li>
        <li>Tap <b>Resume session</b>: your dashboard, stage, selection, dialogs and unsaved edits are rebuilt.</li>
      </ol>
      <div class="divider"><span>or on this computer</span></div>
      <button class="btn full" data-action="openSimDevice">${devIcon('tablet')} Open a simulated tablet in a new window</button>
    </div>`;
}

function devicesModal(ctx) {
  const { store } = ctx;
  const online = new Set(store.online);
  const isOwner = store.roleOf() === 'owner';
  const devs = Object.values(store.devices).sort((a, b) => b.lastSeen - a.lastSeen);
  return `${mHead(`${icon('users')} Devices &amp; permissions`, 'Every device keeps its own live state. Hand off from any of them.')}
    <div class="m-body">
      <label class="field"><span>This device's name</span><input data-input="deviceName" value="${esc(ctx.device.name)}" maxlength="48"></label>
      <ul class="dev-rows">${devs.map((d) => {
        const role = store.roleOf(d.id);
        const me = d.id === store.deviceId;
        const rec = store.sessions[d.id];
        return `<li class="dev-row" data-key="dr-${d.id}">
          ${devIcon(d.kind)}
          <div class="dr-main"><b>${esc(d.name)} ${me ? '<span class="tag">this device</span>' : ''}</b>
            <small>${online.has(d.id) ? '<span class="live">● online</span>' : `last seen ${relTime(d.lastSeen)}`} · ${esc(activityOf(store, rec, d.id))}</small></div>
          <div class="dr-role">${role === 'owner' ? '<span class="tag tag-accent">Owner</span>' : isOwner ? `<select data-input="setRole" data-device="${d.id}" aria-label="Role">${['editor', 'viewer'].map((r) => `<option value="${r}" ${role === r ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select>` : `<span class="tag">${role}</span>`}</div>
          ${!me && rec && rec.session ? `<button class="btn btn-sm" data-action="handoff" data-device="${d.id}">${icon('play')} Continue here</button>` : ''}
        </li>`;
      }).join('')}</ul>
      <p class="muted small">${isOwner ? 'As owner you can make a device read-only. The server enforces it on every write.' : `Your access: ${roleLabel(store.roleOf())}.`}</p>
    </div>`;
}

/* ============================ RESUME / RECONSTRUCT ============================ */
function resumeSheet(ctx) {
  const { store, ui } = ctx;
  const o = ui.resumeOffer;
  const dev = store.devices[o.deviceId] || {};
  const desc = describeSession(o.session, store);
  const days = (Date.now() - o.at) / 864e5;
  return `<div class="resume-layer" data-key="resume">
    <div class="resume card" role="dialog" aria-modal="true" aria-labelledby="resume-title">
      <div class="resume-glow" aria-hidden="true"></div>
      <span class="eyebrow">${devIcon(dev.kind)} ${esc(dev.name || 'Another device')} · ${relTime(o.at)}</span>
      <h2 id="resume-title">Pick up exactly where you left off</h2>
      <p class="lead">${desc.headline}</p>
      ${days > 1 ? `<p class="away">${icon('clock')} Welcome back — it's been ${Math.floor(days)} day${days >= 2 ? 's' : ''}. ${ui.awayChanges ? `${plural(ui.awayChanges, 'change')} happened since.` : ''}</p>` : ''}
      <ul class="resume-items">${desc.items.map((i) => `<li>${icon(i.icon)}<span>${esc(i.label)}</span><b>${esc(i.value)}</b></li>`).join('')}</ul>
      <footer><button class="btn btn-ghost" data-action="dismissResume">Stay on this device's state</button>
        <button class="btn btn-primary btn-lg" data-action="acceptResume">${icon('play')} Resume session</button></footer>
    </div></div>`;
}

function reconstruct(ctx) {
  const r = ctx.ui.reconstruct;
  return `<div class="rc-layer" data-key="rc" aria-live="polite">
    <div class="rc card"><div class="rc-orb" aria-hidden="true">${icon('restore')}</div>
      <h3>Reconstructing state${r.from ? ` from ${esc(r.from)}` : ''}</h3>
      <ul>${r.items.map((it, i) => `<li style="--i:${i}">${icon('check')}<span>${esc(it.label)}</span><b>${esc(it.value)}</b></li>`).join('')}</ul></div></div>`;
}

/* =============================== X-RAY =============================== */
function jsonHtml(obj) {
  const s = JSON.stringify(obj, null, 2) || '';
  return s.replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/g, (m, str, colon, bool, num) => {
    if (str) return colon ? `<span class="j-k">${esc(str)}</span>${colon}` : `<span class="j-s">${esc(str)}</span>`;
    if (bool) return `<span class="j-b">${bool}</span>`;
    if (num) return `<span class="j-n">${num}</span>`;
    return m;
  });
}

function xray(ctx) {
  const { store, sync } = ctx;
  const s = store.session;
  const tab = s.xrayTab || 'state';
  const tabs = [['state', 'State'], ['sync', 'Sync'], ['activity', 'Activity'], ['timeline', 'Timeline'], ['tools', 'Tools']];
  let body = '';
  if (tab === 'state') {
    const { headline, items } = describeSession(s, store);
    const view = clone(s); delete view.xray; delete view.xrayTab;
    body = `<p class="small">${headline}</p>
      <ul class="xr-items">${items.map((i) => `<li><span>${esc(i.label)}</span><b>${esc(i.value)}</b></li>`).join('')}</ul>
      <h4 class="sub-title">Operational state (live)</h4>
      <p class="muted small">Captured to disk ≈100 ms after every change and streamed to the cloud ≈0.7 s later.</p>
      <pre class="json">${jsonHtml(view)}</pre>`;
  } else if (tab === 'sync') {
    body = `<dl class="kv">
        <dt>Status</dt><dd><span class="pill pill-${sync.status}"><span class="dot"></span>${sync.status}</span></dd>
        <dt>Device</dt><dd><code>${esc(store.deviceId)}</code></dd>
        <dt>Space</dt><dd><code>${store.spaceId}</code></dd>
        <dt>Server seq</dt><dd>#${store.lastSeq}</dd>
        <dt>HLC clock</dt><dd><code>${esc(store.hlc.fmt().split(':').slice(0, 2).join(':'))}</code></dd>
        <dt>Fields</dt><dd>${Object.keys(store.regs).length} registers</dd>
        <dt>Last sync</dt><dd>${relTime(store.lastSyncAt)}</dd>
        ${sync.lastError ? `<dt>Last error</dt><dd class="err">${esc(sync.lastError)}</dd>` : ''}
      </dl>
      <h4 class="sub-title">Outbox <span class="count">${store.outbox.length}</span></h4>
      <p class="muted small">Ops waiting for the server. Persisted on disk — they survive reloads, crashes and offline periods.</p>
      <ul class="outbox">${store.outbox.slice(-40).reverse().map((o) => `<li><code>${esc(o.key)}</code><span>${valueLabel(o.v)}</span></li>`).join('') || '<li class="muted small">Empty — everything is synced.</li>'}</ul>`;
  } else if (tab === 'activity') {
    body = `<ul class="activity">${store.activity.slice(0, 60).map((a) => `<li class="act-${a.type}"><span class="act-dot"></span><div><span>${esc(a.text)}</span><small>${relTime(a.at)}</small></div></li>`).join('') || '<li class="muted small">No activity yet.</li>'}</ul>`;
  } else if (tab === 'timeline') {
    body = `<p class="muted small">Checkpoints of your operational state. Jump back to any moment (document edits are kept).</p>
      <ol class="timeline">${store.checkpoints.map((c, i) => `<li><div><b>${esc(c.label)}</b><small>${relTime(c.at)}</small></div><button class="btn btn-xs" data-action="restoreCheckpoint" data-i="${i}">${icon('restore')} Restore</button></li>`).join('') || '<li class="muted small">Work for a bit to create checkpoints.</li>'}</ol>`;
  } else {
    body = `<div class="tools">
      <label class="switch-row"><span><b>Simulate offline</b><small>Disconnect this device; edits queue locally</small></span><input type="checkbox" class="switch" data-action="toggleOffline" ${sync.simOffline ? 'checked' : ''}></label>
      <button class="tool" data-action="simulateCrash">${icon('bolt')}<span><b>Simulate crash</b><small>Hard-reload without any save/unload handlers</small></span></button>
      <button class="tool" data-action="openSimDevice">${devIcon('tablet')}<span><b>Open as another device</b><small>New window with its own device identity</small></span></button>
      <button class="tool" data-action="resetLocal">${icon('restore')}<span><b>Wipe local cache</b><small>Forget this device's disk copy, rebuild from the cloud</small></span></button>
      <button class="tool danger" data-action="leaveSpace">${icon('back')}<span><b>Leave space</b><small>Return to onboarding on this device</small></span></button>
    </div>`;
  }
  return `<aside class="xray panel" aria-label="State X-ray" data-key="xray">
    <header class="xr-head"><h3>${icon('xray')} State X-ray</h3><button class="icon-btn sm" data-action="toggleXray" aria-label="Close X-ray">${icon('x')}</button></header>
    <div class="tabs xr-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" class="tab ${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-action="xrayTab" data-tab="${k}">${l}</button>`).join('')}</div>
    <div class="xr-body scroll" data-scroll-id="xray">${body}</div>
  </aside>`;
}

/* =============================== TOASTS =============================== */
function toasts(ctx) {
  const list = ctx.ui.toasts || [];
  return `<div class="toasts" aria-live="polite" data-key="toasts">${list.map((t) => `<div class="toast toast-${t.kind || 'info'}" data-key="t-${t.id}" role="status">
    <span class="toast-ico">${icon({ ok: 'check', warn: 'alert', err: 'alert', restore: 'restore', sync: 'sync' }[t.kind] || 'sparkle')}</span>
    <div class="toast-txt"><b>${esc(t.title)}</b>${t.body ? `<p>${t.body}</p>` : ''}</div>
    ${t.action ? `<button class="btn btn-xs" data-action="${t.action}" data-id="${t.id}">${esc(t.actionLabel)}</button>` : ''}
    <button class="icon-btn sm" data-action="dismissToast" data-id="${t.id}" aria-label="Dismiss">${icon('x')}</button></div>`).join('')}</div>`;
}
