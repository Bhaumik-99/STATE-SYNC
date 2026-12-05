'use strict';
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3499;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'statesync-test-'));

function hlc(ms, c, dev) {
  return ms.toString(36).padStart(9, '0') + ':' + c.toString(36).padStart(4, '0') + ':' + dev;
}

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await api('/api/health');
      if (r.status === 200 && r.data.ok) return;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server did not start in time');
}

async function run() {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR },
    stdio: 'pipe',
  });

  try {
    await waitForHealth();
    let passed = 0;
    const test = async (name, fn) => {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    };

    const SPACE = 'TST123';
    const devA = { id: 'dev_laptopA', name: 'Laptop A', kind: 'laptop', browser: 'Chrome', os: 'Windows' };
    const devB = { id: 'dev_tabletB', name: 'Tablet B', kind: 'tablet', browser: 'Safari', os: 'iPadOS' };
    let seqA = 0, seqB = 0;
    const now = Date.now();

    await test('1. Laptop A creates space, becomes owner, and captures operational state', async () => {
      const sessionA = {
        updatedAt: now,
        route: { name: 'editor', did: 'dash1' },
        stage: { dash1: 'build' },
        selected: 'w1',
        zoom: 0.9,
        scroll: { canvas: { x: 40, y: 120 } },
        modal: { type: 'addWidget', step: 2, draft: { type: 'bar', title: 'Regional sales', color: 'cyan' } },
        pending: { type: 'move', wid: 'w1', from: { x: 0, y: 0, w: 3, h: 2 }, to: { x: 3, y: 1, w: 3, h: 2 } },
        scratch: { expr: 'sum([Revenue]) * 1.15', history: [{ expr: '128400 / 12', result: 10700, at: now }] },
        focus: { id: 'doc:d:dash1.title', start: 5, end: 5 },
      };
      const r = await api(`/api/spaces/${SPACE}/sync?create=1`, {
        method: 'POST',
        body: {
          device: devA,
          since: 0,
          ops: [
            { id: 'a1', key: 'space.name', v: 'Product HQ', t: hlc(now, 1, devA.id), d: devA.id, seen: 0 },
            { id: 'a2', key: 'd:dash1.title', v: 'Q4 Command Center', t: hlc(now, 2, devA.id), d: devA.id, seen: 0 },
            { id: 'a3', key: 'd:dash1.w:w1.type', v: 'kpi', t: hlc(now, 3, devA.id), d: devA.id, seen: 0 },
            { id: 'a4', key: 'd:dash1.w:w1.title', v: 'Revenue', t: hlc(now, 4, devA.id), d: devA.id, seen: 0 },
          ],
          session: sessionA,
        },
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.applied.length, 4);
      assert.strictEqual(r.data.regs['space.owner'].v, devA.id);
      assert.strictEqual(r.data.regs['d:dash1.title'].v, 'Q4 Command Center');
      seqA = r.data.seq;
    });

    await test('2. Tablet B joins and reconstructs Laptop A operational state & snapshot', async () => {
      const info = await api(`/api/spaces/${SPACE}`);
      assert.strictEqual(info.status, 200);
      assert.strictEqual(info.data.name, 'Product HQ');

      const r = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: { device: devB, since: 0, ops: [] },
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.snapshot, true);
      assert.strictEqual(r.data.regs['d:dash1.w:w1.title'].v, 'Revenue');
      const sA = r.data.sessions[devA.id].session;
      assert.strictEqual(sA.route.did, 'dash1');
      assert.strictEqual(sA.stage.dash1, 'build');
      assert.strictEqual(sA.selected, 'w1');
      assert.strictEqual(sA.modal.step, 2);
      assert.strictEqual(sA.pending.to.x, 3);
      assert.strictEqual(sA.scratch.history[0].result, 10700);
      seqB = r.data.seq;
    });

    let conflictId = null;
    await test('3. Offline concurrent edits trigger LWW auto-merge + conflict detection', async () => {
      // Both devices go offline at seqA === seqB and edit d:dash1.title concurrently
      const rA = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devA,
          since: seqA,
          ops: [{ id: 'a5', key: 'd:dash1.title', v: 'Q4 Revenue Desk', t: hlc(now + 1000, 1, devA.id), d: devA.id, seen: seqA }],
        },
      });
      seqA = rA.data.seq;

      // Tablet B edited slightly later while still having seen only seqB
      const rB = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devB,
          since: seqB,
          ops: [{ id: 'b1', key: 'd:dash1.title', v: 'Q4 Executive View', t: hlc(now + 2000, 1, devB.id), d: devB.id, seen: seqB }],
        },
      });
      assert.strictEqual(rB.status, 200);
      assert.strictEqual(rB.data.conflicts.length, 1);
      const cf = rB.data.conflicts[0];
      assert.strictEqual(cf.kind, 'concurrent');
      assert.strictEqual(cf.winner, 'b');
      assert.strictEqual(cf.a.v, 'Q4 Revenue Desk');
      assert.strictEqual(cf.b.v, 'Q4 Executive View');
      conflictId = cf.id;
      seqB = rB.data.seq;
    });

    await test('4. Resolving a conflict propagates choice and marks conflict resolved', async () => {
      const r = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devA,
          since: seqA,
          ops: [{
            id: 'a6', key: 'd:dash1.title', v: 'Q4 Revenue & Exec Desk',
            t: hlc(now + 3000, 1, devA.id), d: devA.id, seen: seqB, resolves: conflictId,
          }],
        },
      });
      assert.strictEqual(r.status, 200);
      const cf = r.data.conflicts.find((c) => c.id === conflictId);
      assert.strictEqual(cf.resolved, true);
      assert.strictEqual(cf.choice, 'Q4 Revenue & Exec Desk');
      seqA = r.data.seq;
    });

    await test('5. Edit-vs-delete conflict is detected when one offline device deletes and another edits', async () => {
      const baseSeq = seqA;
      // Laptop A deletes w1
      const rA = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devA,
          since: baseSeq,
          ops: [{ id: 'a7', key: 'd:dash1.w:w1.deleted', v: true, t: hlc(now + 4000, 1, devA.id), d: devA.id, seen: baseSeq }],
        },
      });
      seqA = rA.data.seq;

      // Tablet B (still at seqB < baseSeq) edits w1.title
      const rB = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devB,
          since: seqB,
          ops: [{ id: 'b2', key: 'd:dash1.w:w1.title', v: 'ARR Revenue', t: hlc(now + 4500, 1, devB.id), d: devB.id, seen: seqB }],
        },
      });
      const ed = rB.data.conflicts.find((c) => c.kind === 'edit-deleted' && !c.resolved);
      assert.ok(ed, 'Expected edit-deleted conflict');
      assert.strictEqual(ed.b.field, 'title');
      assert.strictEqual(ed.b.fieldValue, 'ARR Revenue');
      seqB = rB.data.seq;
    });

    await test('6. Permissions: owner demotes Tablet B to viewer and server rejects viewer writes', async () => {
      // Non-owner cannot change roles
      const badRole = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devB,
          since: seqB,
          ops: [{ id: 'b3', key: `role:${devA.id}`, v: 'viewer', t: hlc(now + 5000, 1, devB.id), d: devB.id, seen: seqB }],
        },
      });
      assert.strictEqual(badRole.data.rejected.length, 1);

      // Owner demotes Tablet B to viewer
      const demote = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devA,
          since: seqA,
          ops: [{ id: 'a8', key: `role:${devB.id}`, v: 'viewer', t: hlc(now + 5100, 1, devA.id), d: devA.id, seen: seqA }],
        },
      });
      assert.strictEqual(demote.data.applied.length, 1);
      seqA = demote.data.seq;

      // Tablet B write is now rejected
      const blocked = await api(`/api/spaces/${SPACE}/sync`, {
        method: 'POST',
        body: {
          device: devB,
          since: seqB,
          ops: [{ id: 'b4', key: 'space.name', v: 'Hacked', t: hlc(now + 5200, 1, devB.id), d: devB.id, seen: seqA }],
        },
      });
      assert.strictEqual(blocked.data.rejected.length, 1);
      assert.match(blocked.data.rejected[0].reason, /Viewer/i);
    });

    await test('7. Ephemeral host recovery: client re-seeds a wiped space seamlessly', async () => {
      const NEW_SPACE = 'SEED99';
      const r = await api(`/api/spaces/${NEW_SPACE}/sync?create=1`, {
        method: 'POST',
        body: {
          device: devA,
          since: 0,
          ops: [],
          seed: {
            'space.owner': { v: devA.id, t: hlc(now, 0, devA.id), d: devA.id },
            'space.name': { v: 'Recovered Space', t: hlc(now, 1, devA.id), d: devA.id },
          },
        },
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.regs['space.name'].v, 'Recovered Space');
      assert.strictEqual(r.data.regs['space.owner'].v, devA.id);
    });

    await test('8. Expression evaluator handles formulas, widget refs, functions, and errors', async () => {
      const { evaluate } = await import('../public/js/expr.js');
      const refs = { revenue: [100, 200, 300], deals: 50 };
      const resolve = (n) => refs[n.toLowerCase()];
      assert.strictEqual(evaluate('sum([Revenue]) / [Deals]', resolve), 12);
      assert.strictEqual(evaluate('growth([Revenue])', resolve), 200);
      assert.strictEqual(evaluate('round(avg([Revenue]) * 1.15, 2)', resolve), 230);
      assert.throws(() => evaluate('10 / 0'), /Division by zero/);
    });

    await test('9. Real-time SSE delivers Device B edits immediately to Device A', async () => {
      const LIVE_SPACE = 'SSE777';
      const dev1 = { id: 'dev_sse1', name: 'Browser 1', kind: 'laptop' };
      const dev2 = { id: 'dev_sse2', name: 'Browser 2', kind: 'tablet' };
      await api(`/api/spaces/${LIVE_SPACE}/sync?create=1`, {
        method: 'POST',
        body: { device: dev1, since: 0, ops: [{ id: 's1', key: 'd:d1.title', v: 'Initial', t: hlc(now, 1, dev1.id), d: dev1.id, seen: 0 }] },
      });
      const ac = new AbortController();
      const sseRes = await fetch(`${BASE}/api/spaces/${LIVE_SPACE}/events?device=${dev1.id}`, { signal: ac.signal });
      assert.strictEqual(sseRes.status, 200);
      const reader = sseRes.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const nextEvent = async (pred) => {
        for (let i = 0; i < 20; i++) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop();
          for (const f of frames) {
            const m = f.match(/^data: (.+)$/m);
            if (m) {
              const msg = JSON.parse(m[1]);
              if (pred(msg)) return msg;
            }
          }
        }
        return null;
      };
      const hello = await nextEvent((m) => m.type === 'hello');
      assert.ok(hello, 'Expected SSE hello');

      // Device 2 pushes an edit while Device 1 listens
      const pushP = api(`/api/spaces/${LIVE_SPACE}/sync`, {
        method: 'POST',
        body: {
          device: dev2,
          since: hello.seq,
          ops: [{ id: 's2', key: 'd:d1.title', v: 'Edited From Copied Link', t: hlc(now + 1000, 1, dev2.id), d: dev2.id, seen: hello.seq }],
        },
      });
      const ev = await nextEvent((m) => m.type === 'ops');
      await pushP;
      ac.abort();
      assert.ok(ev, 'Expected live SSE ops event on Device 1');
      assert.strictEqual(ev.ops[0].v, 'Edited From Copied Link');
      assert.strictEqual(ev.ops[0].d, dev2.id);
    });

    await test('10. Unsaved changes & stage indicators track baselines, edits, and publish cleanliness accurately', async () => {
      const { snapshotOf, changesFor, unsavedStagesFor, isPublishedClean } = await import('../public/js/model.js');
      const w1 = { id: 'w1', type: 'kpi', title: 'Revenue', value: 100, x: 0, y: 0, w: 3, h: 2, color: 'indigo' };
      const d = { id: 'd1', title: 'Sales', desc: '', audience: 'My team', cadence: 'Daily', accent: 'indigo', widgets: { w1 } };
      const fakeStore = { widgets: () => [w1] };
      d.baseline = snapshotOf(d, [w1]);

      // Brand-new dashboard with baseline has 0 unsaved changes and is NOT published clean
      assert.strictEqual(changesFor(fakeStore, d).length, 0);
      assert.strictEqual(isPublishedClean(fakeStore, d), false);

      // Numeric string "100" === 100 -> zero phantom diff
      w1.value = '100';
      assert.strictEqual(changesFor(fakeStore, d).length, 0);

      // Setup + Data edits tag exact stages
      d.title = 'Q4 Sales';
      w1.value = 250;
      const stages = unsavedStagesFor(fakeStore, d);
      assert.ok(stages.has('setup'));
      assert.ok(stages.has('data'));
      assert.ok(!stages.has('build'));

      // Publishing makes it clean; subsequent Build move immediately makes Publish dirty again
      d.published = { version: 1, snapshot: snapshotOf(d, [w1]) };
      assert.strictEqual(isPublishedClean(fakeStore, d), true);
      w1.x = 3;
      assert.strictEqual(isPublishedClean(fakeStore, d), false);
      assert.ok(unsavedStagesFor(fakeStore, d).has('build'));
    });

    console.log(`\nAll ${passed} tests passed!`);
  } finally {
    child.kill();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

