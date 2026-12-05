// Minimal keyed DOM morphing: render(state) -> HTML string -> patch the live DOM.
// Keeps focus, caret, scroll positions and CSS transitions intact between renders.
export function morph(root, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  morphChildren(root, tpl.content);
}

const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute('data-key') || n.id || null : null);
const sameType = (a, b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && (a.tagName !== 'INPUT' || a.type === b.type)));

function morphChildren(from, to) {
  const toKids = [...to.childNodes];
  const keyed = new Map();
  for (const n of from.childNodes) { const k = keyOf(n); if (k) keyed.set(k, n); }
  let idx = 0;
  for (const tn of toKids) {
    const k = keyOf(tn);
    const cur = from.childNodes[idx] || null;
    let match = null;
    if (k) { const m = keyed.get(k); if (m && sameType(m, tn)) { match = m; keyed.delete(k); } }
    else if (cur && !keyOf(cur) && sameType(cur, tn)) match = cur;
    if (match) {
      if (match !== cur) from.insertBefore(match, cur);
      morphNode(match, tn);
    } else {
      from.insertBefore(tn, cur);
    }
    idx++;
  }
  while (from.childNodes.length > idx) from.removeChild(from.lastChild);
}

function morphNode(a, b) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.hasAttribute('data-morph-skip') && b.hasAttribute('data-morph-skip')) return;
  // attributes
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);

  const tag = a.tagName;
  if (tag === 'INPUT') {
    if (a.type === 'checkbox' || a.type === 'radio') { a.checked = b.hasAttribute('checked'); return; }
    setValue(a, b.getAttribute('value') ?? '');
    return;
  }
  if (tag === 'TEXTAREA') { setValue(a, b.textContent); return; }
  morphChildren(a, b);
  if (tag === 'SELECT') {
    const opt = b.querySelector('option[selected]');
    const v = opt ? opt.getAttribute('value') ?? opt.textContent : a.options[0]?.value;
    if (v !== undefined && a.value !== v) a.value = v;
  }
}

function setValue(el, v) {
  if (el.value === v) return;
  const focused = document.activeElement === el;
  // never fight the user mid-edit of a number ("", "-", "1." etc.)
  if (focused && el.type === 'number' && (el.value === '' || parseFloat(el.value) === parseFloat(v))) return;
  let s = null, e = null;
  if (focused) { try { s = el.selectionStart; e = el.selectionEnd; } catch { /* unsupported */ } }
  el.value = v;
  if (focused && s !== null) { try { el.setSelectionRange(Math.min(s, v.length), Math.min(e, v.length)); } catch { /* ignore */ } }
}
