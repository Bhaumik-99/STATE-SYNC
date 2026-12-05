// Safe expression evaluator for formulas & the scratchpad (no eval()).
//  numbers, + - * / % ^, parentheses, [Widget Name] references,
//  functions: sum avg min max count round abs sqrt first last growth pct
const FUNCS = {
  sum: (a) => a.reduce((s, x) => s + x, 0),
  avg: (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0),
  mean: (a) => FUNCS.avg(a),
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  count: (a) => a.length,
  first: (a) => a[0] ?? 0,
  last: (a) => a[a.length - 1] ?? 0,
  abs: (a) => Math.abs(a[0]),
  sqrt: (a) => Math.sqrt(a[0]),
  round: (a) => { const p = 10 ** (a[1] || 0); return Math.round(a[0] * p) / p; },
  growth: (a) => (a.length > 1 && a[0] ? ((a[a.length - 1] - a[0]) / Math.abs(a[0])) * 100 : 0),
  pct: (a) => (a[1] ? (a[0] / a[1]) * 100 : 0),
};
export const FUNC_NAMES = Object.keys(FUNCS).filter((f) => f !== 'mean');

function tokenize(src) {
  const toks = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
      if (!m) throw new Error('Bad number');
      toks.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue;
    }
    if (c === '[') {
      const j = src.indexOf(']', i);
      if (j < 0) throw new Error('Missing ]');
      toks.push({ t: 'ref', v: src.slice(i + 1, j).trim() }); i = j + 1; continue;
    }
    if (/[a-z_]/i.test(c)) {
      const m = src.slice(i).match(/^[a-z_][a-z0-9_]*/i);
      toks.push({ t: 'id', v: m[0].toLowerCase() }); i += m[0].length; continue;
    }
    if ('+-*/%^(),'.includes(c)) { toks.push({ t: c }); i++; continue; }
    throw new Error(`Unexpected “${c}”`);
  }
  return toks;
}

const scalar = (v) => (Array.isArray(v) ? FUNCS.sum(v) : v);

export function evaluate(src, resolveRef = () => { throw new Error('No references'); }) {
  const s = String(src || '').trim().replace(/^=/, '');
  if (!s) throw new Error('Empty');
  const toks = tokenize(s); let p = 0;
  const peek = () => toks[p];
  const eat = (t) => { if (!toks[p] || toks[p].t !== t) throw new Error(`Expected “${t}”`); return toks[p++]; };

  function expr() {
    let v = term();
    while (peek() && (peek().t === '+' || peek().t === '-')) { const op = toks[p++].t; const r = term(); v = op === '+' ? scalar(v) + scalar(r) : scalar(v) - scalar(r); }
    return v;
  }
  function term() {
    let v = power();
    while (peek() && ['*', '/', '%'].includes(peek().t)) {
      const op = toks[p++].t; const r = scalar(power()); const l = scalar(v);
      if (op === '/' && r === 0) throw new Error('Division by zero');
      v = op === '*' ? l * r : op === '/' ? l / r : l % r;
    }
    return v;
  }
  function power() { const b = unary(); if (peek() && peek().t === '^') { p++; return scalar(b) ** scalar(power()); } return b; }
  function unary() { if (peek() && peek().t === '-') { p++; return -scalar(unary()); } if (peek() && peek().t === '+') { p++; return unary(); } return primary(); }
  function primary() {
    const tk = toks[p++];
    if (!tk) throw new Error('Unexpected end');
    if (tk.t === 'num') return tk.v;
    if (tk.t === 'ref') return resolveRef(tk.v);
    if (tk.t === '(') { const v = expr(); eat(')'); return v; }
    if (tk.t === 'id') {
      if (tk.v === 'pi') return Math.PI;
      const fn = FUNCS[tk.v];
      if (!fn) throw new Error(`Unknown function ${tk.v}()`);
      eat('(');
      const args = [];
      if (peek() && peek().t !== ')') { args.push(expr()); while (peek() && peek().t === ',') { p++; args.push(expr()); } }
      eat(')');
      const flat = args.flat().map(Number).filter((x) => !Number.isNaN(x));
      return fn(flat);
    }
    throw new Error('Unexpected token');
  }
  const out = scalar(expr());
  if (p < toks.length) throw new Error('Unexpected input after expression');
  if (typeof out !== 'number' || !Number.isFinite(out)) throw new Error('Not a finite number');
  return Math.round(out * 1e6) / 1e6;
}

