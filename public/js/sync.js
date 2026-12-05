// Network layer: push/pull over HTTP, realtime over Server-Sent Events.
// Works offline-first: every op is queued in the persisted outbox and flushed on reconnect.
import { throttle } from './util.js';

export class Sync {
  constructor(store, device, hooks = {}) {
    this.store = store;
    this.device = device;
    this.hooks = hooks;
    this.status = 'connecting';
    this.simOffline = localStorage.getItem('ss.simOffline.' + device.id) === '1';
    this.inflight = false;
    this.again = false;
    this.retry = 0;
    this.retryTimer = null;
    this.es = null;
    this.acks = [];
    this.needSeed = false;
    this.offlineSince = null;
    this.lastError = '';
    this.lastEventAt = 0;
    this.watchdog = null;
    this.bc = null;
    this.schedule = throttle(() => this.push(), 260);
    this.scheduleSession = throttle(() => this.push(), 600);
  }

  get offline() { return this.simOffline || !navigator.onLine; }
  url(p) { return `/api/spaces/${this.store.spaceId}${p}`; }

  start() {
    this.store.onLocalOp = () => this.schedule();
    this.store.onSessionChange = () => this.scheduleSession();
    window.addEventListener('online', () => { this.store.log('net', 'Browser reports network online'); this.connect(); });
    window.addEventListener('offline', () => { this.store.log('net', 'Browser reports network offline'); this.goOffline(); });
    // Fast same-browser tab wakeup: when another tab pushes changes, pull immediately even if SSE is throttled
    if ('BroadcastChannel' in window) {
      this.bc = new BroadcastChannel(`statesync:${this.store.spaceId}`);
      this.bc.onmessage = (e) => {
        const msg = e.data;
        if (!msg || msg.deviceId === this.device.id || this.offline) return;
        if (msg.type === 'synced' && msg.seq > this.store.lastSeq) this.push();
      };
    }
    // Watchdog: if SSE silently stalls in background/NAT, reconnect & pull
    this.watchdog = setInterval(() => {
      if (this.offline) return;
      if (this.es && this.lastEventAt && Date.now() - this.lastEventAt > 45000) {
        this.closeStream();
        this.push();
      } else if (!this.es && !this.inflight) {
        this.push();
      }
    }, 15000);
    if (this.offline) this.goOffline(); else this.connect();
  }

  setStatus(s) {
    if (s === 'offline' || s === 'reconnecting') { if (!this.offlineSince) this.offlineSince = Date.now(); }
    if (this.status === s) return;
    this.status = s;
    this.hooks.onStatus && this.hooks.onStatus(s);
  }

  goOffline() {
    this.closeStream();
    this.setStatus('offline');
  }

  setSimulatedOffline(v) {
    this.simOffline = v;
    localStorage.setItem('ss.simOffline.' + this.device.id, v ? '1' : '0');
    this.store.log('net', v ? 'Simulated network cut — working offline' : 'Simulated network restored');
    if (v) this.goOffline(); else this.connect();
  }

  connect() {
    if (this.offline) return this.goOffline();
    this.setStatus(this.offlineSince ? 'reconnecting' : 'connecting');
    this.push();
  }

  openStream() {
    if (this.es || this.offline) return;
    const es = new EventSource(this.url(`/events?device=${encodeURIComponent(this.device.id)}`));
    this.es = es;
    this.lastEventAt = Date.now();
    es.onmessage = (e) => {
      this.lastEventAt = Date.now();
      try { this.onEvent(JSON.parse(e.data)); } catch (err) { console.warn(err); }
    };
    es.onerror = () => {
      if (this.offline) return;
      if (es.readyState === EventSource.CLOSED) { this.es = null; this.backoff(); }
      else this.setStatus('reconnecting');
    };
    es.onopen = () => {
      this.lastEventAt = Date.now();
      if (this.status !== 'syncing') this.setStatus('online');
    };
  }
  closeStream() { if (this.es) { this.es.close(); this.es = null; } }

  backoff() {
    clearTimeout(this.retryTimer);
    const ms = Math.min(15000, 800 * 2 ** this.retry++);
    this.retryTimer = setTimeout(() => this.connect(), ms);
  }

  onEvent(msg) {
    const st = this.store;
    switch (msg.type) {
      case 'hello':
        st.online = msg.online || [];
        if (msg.seq > st.lastSeq) this.push();
        if (this.status !== 'syncing') this.setStatus('online');
        if (this.offlineSince && this.status === 'online') this.offlineSince = null;
        st.emit('presence');
        break;
      case 'ops': {
        // Always apply incoming LWW ops immediately (idempotent & commutative), then pull if there was a seq gap
        const gap = msg.from > st.lastSeq + 1;
        const others = (msg.ops || []).filter((o) => o.d !== st.deviceId);
        const n = st.applyRemote(msg.ops || []);
        if (!gap) st.lastSeq = Math.max(st.lastSeq, msg.to);
        if (others.length) {
          st.log('recv', `Received ${others.length} change${others.length > 1 ? 's' : ''} from ${this.devName(others[0].d)}`);
          this.hooks.onRemote && this.hooks.onRemote(others);
        }
        if (n || others.length) st.emit('remote');
        if (gap) this.push();
        break;
      }
      case 'ping':
        break;
      case 'session':
        st.sessions[msg.deviceId] = msg.session;
        st.emit('presence');
        break;
      case 'presence':
        st.online = msg.online || [];
        st.emit('presence');
        break;
      case 'devices':
        st.devices = msg.devices || st.devices;
        st.emit('presence');
        break;
      case 'conflicts':
        this.updateConflicts(msg.conflicts);
        st.emit('conflicts');
        break;
    }
  }

  devName(id) { return (this.store.devices[id] && this.store.devices[id].name) || (id === '~server' ? 'server' : 'another device'); }

  updateConflicts(list) {
    const st = this.store;
    const known = new Set(st.conflicts.filter((c) => !c.resolved).map((c) => c.id + c.at));
    const fresh = (list || []).filter((c) => !c.resolved && !known.has(c.id + c.at));
    st.conflicts = list || [];
    if (fresh.length) {
      st.log('conflict', `${fresh.length} conflict${fresh.length > 1 ? 's' : ''} detected — auto-resolved by latest edit, review available`);
      this.hooks.onConflicts && this.hooks.onConflicts(fresh);
    }
    return fresh;
  }

  ack(conflictId) { this.acks.push(conflictId); this.push(); }

  /** One round-trip: send queued ops + session, receive everything new. */
  async push() {
    const st = this.store;
    if (this.offline) { this.goOffline(); return; }
    if (this.inflight) { this.again = true; return; }
    this.inflight = true;
    clearTimeout(this.retryTimer);
    const ops = st.outbox.slice();
    const sendSession = st.sessionDirty;
    st.sessionDirty = false;
    const acks = this.acks.splice(0);
    const since = this.needSeed ? 0 : st.lastSeq;
    const wasOffline = this.offlineSince;
    if (ops.length) this.setStatus('syncing');
    try {
      const body = { device: this.device, since, ops, acks };
      if (sendSession) body.session = st.session;
      if (this.needSeed) body.seed = st.regs;
      const res = await fetch(this.url('/sync?create=1'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined,
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (this.offline) throw new Error('went offline');
      const seeded = this.needSeed;
      this.needSeed = false;
      if (data.seq < since && !seeded) {
        // server lost its data (e.g. ephemeral free hosting) → re-seed it from this device
        st.log('net', 'Server state was reset — re-seeding it from this device');
        this.needSeed = true; st.lastSeq = 0; this.again = true;
        st.sessionDirty = true;
        return;
      }
      this.handleResponse(data, ops, wasOffline);
      this.retry = 0;
      this.lastError = '';
      this.offlineSince = null;
      this.setStatus('online');
      this.openStream();
    } catch (e) {
      st.sessionDirty = st.sessionDirty || sendSession;
      this.acks.unshift(...acks);
      this.lastError = e.message || String(e);
      this.closeStream();
      this.setStatus(this.offline ? 'offline' : 'reconnecting');
      if (!this.offline) this.backoff();
    } finally {
      this.inflight = false;
      if (this.again && !this.offline) { this.again = false; setTimeout(() => this.push(), 30); }
    }
  }

  handleResponse(data, sentOps, wasOffline) {
    const st = this.store;
    const applied = new Set(data.applied || []);
    const rejected = data.rejected || [];
    const rejectedIds = new Set(rejected.map((r) => r.id));
    st.outbox = st.outbox.filter((o) => !applied.has(o.id) && !rejectedIds.has(o.id));
    if (rejected.length) {
      // permission denied → roll back optimistic local values by refetching authoritative state
      for (const r of rejected) {
        const cur = r.key && st.regs[r.key];
        if (cur && cur.d === st.deviceId) delete st.regs[r.key];
      }
      st.docVersion++;
      st.lastSeq = 0; this.again = true;
      st.log('denied', `${rejected.length} change${rejected.length > 1 ? 's' : ''} rejected: ${rejected[0].reason}`);
      this.hooks.onRejected && this.hooks.onRejected(rejected);
    }
    let remoteOps = [];
    if (data.snapshot) st.applySnapshot(data.regs || {});
    else {
      remoteOps = (data.ops || []).filter((o) => o.d !== st.deviceId);
      st.applyRemote(data.ops || []);
    }
    st.lastSeq = data.seq;
    st.devices = data.devices || st.devices;
    st.sessions = data.sessions || st.sessions;
    st.online = data.online || st.online;
    st.lastSyncAt = Date.now();
    const freshConflicts = this.updateConflicts(data.conflicts);
    if (sentOps.length) {
      st.log('sent', `Pushed ${sentOps.length} change${sentOps.length > 1 ? 's' : ''} to the cloud`);
      this.bc && this.bc.postMessage({ type: 'synced', deviceId: this.device.id, seq: data.seq });
    }
    if (remoteOps.length) st.log('recv', `Merged ${remoteOps.length} change${remoteOps.length > 1 ? 's' : ''} from other devices`);
    if (wasOffline && (sentOps.length || remoteOps.length || freshConflicts.length)) {
      this.hooks.onReconnected && this.hooks.onReconnected({
        pushed: sentOps.length, merged: remoteOps.length, conflicts: freshConflicts.length, offlineFor: Date.now() - wasOffline,
      });
    }
    if (remoteOps.length && this.hooks.onRemote) this.hooks.onRemote(remoteOps);
    this.hooks.onSynced && this.hooks.onSynced(remoteOps);
    st.emit('sync');
  }

  /** Best-effort flush when the page is being hidden/closed. */
  beacon() {
    const st = this.store;
    if (this.offline || !navigator.sendBeacon) return;
    if (!st.outbox.length && !st.sessionDirty) return;
    const body = JSON.stringify({ device: this.device, since: st.lastSeq, ops: st.outbox, session: st.session });
    try { navigator.sendBeacon(this.url('/sync?create=1'), new Blob([body], { type: 'application/json' })); } catch { /* ignore */ }
  }
}
