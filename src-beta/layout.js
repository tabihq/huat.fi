// Edit layout for the desk pages (Trade, Portfolio, Research, Screener): move, resize and hide panels.
// The layout is kept in this browser (localStorage), one per page, and sent nowhere.
//
// A page opts in with data-layout="name" on the element that holds its panels. Every panel inside it that carries
// data-id is a tile; data-w is its usual width in twelfths of the row and data-o its usual place.
// Until the visitor changes something the page keeps its own designed layout. After a change (and while editing) the
// panels are laid out as one grid of twelve columns: each tile takes its width, tiles follow one another in order,
// and a tile is as tall as its content unless a height was set. On a phone the page's own stacked layout always stays.
// Changing a width moves the edge between a panel and its neighbour: the row stays full and nothing drops a row.
// Widths inside one row of panels, shared by the desk pages and the Markets page.
// A row is the panels that stand side by side. A panel that grows takes width from its neighbours in the row (first
// the free space, then the ones to its right, then the ones to its left) down to a smallest width, and a panel that
// shrinks hands the width to the neighbour, so a row stays full and no panel drops to another row by itself.
window.HuatRows = (function () {
  'use strict';
  // ids: the row in order. w: width of each. Returns the new widths of the row; null if the panels cannot fit.
  function fit(ids, w, min, cols) {
    if (!ids.length) return {};
    if (ids.length * min > cols) return null;
    var sum = ids.reduce(function (a, id) { return a + w[id]; }, 0), out = {}, total = 0;
    ids.forEach(function (id) { out[id] = Math.max(min, Math.round(w[id] * cols / sum)); total += out[id]; });
    function pick(most) { return ids.reduce(function (best, id) { return (most ? out[id] > out[best] : out[id] < out[best]) ? id : best; }, ids[0]); }
    while (total > cols) { out[pick(true)] -= 1; total -= 1; }
    while (total < cols) { out[pick(false)] += 1; total += 1; }
    return out;
  }
  // The panel id is asked to be `want` wide. Dragged all the way to the full row, it takes a row of its own.
  function resize(ids, w, id, want, min, cols) {
    var out = {}, i = ids.indexOf(id), k, sum = 0;
    ids.forEach(function (x) { out[x] = w[x]; sum += w[x]; });
    want = Math.max(min, Math.min(cols, want));
    if (i < 0 || ids.length < 2) { out[id] = want; return out; }
    if (want >= cols) {
      var rest = fit(ids.filter(function (x) { return x !== id; }), w, min, cols) || {};
      for (k in rest) out[k] = rest[k];
      out[id] = cols; return out;
    }
    if (want < out[id]) { out[ids[i + 1] || ids[i - 1]] += out[id] - want; out[id] = want; return out; }
    var need = want - out[id], free = Math.max(0, Math.min(need, cols - sum));
    need -= free;
    var from = ids.slice(i + 1).concat(ids.slice(0, i).reverse());
    from.forEach(function (x) { var give = Math.max(0, Math.min(need, out[x] - min)); out[x] -= give; need -= give; });
    out[id] = want - need;
    return out;
  }
  // The panels that stand in the same row as `el` on the screen, left to right.
  function rowOf(el, all) {
    var top = el.getBoundingClientRect().top;
    return all.filter(function (x) { return !x.hidden && Math.abs(x.getBoundingClientRect().top - top) < 6; })
      .sort(function (a, b) { return a.getBoundingClientRect().left - b.getBoundingClientRect().left; });
  }
  return Object.freeze({ fit: fit, resize: resize, rowOf: rowOf });
})();

(function () {
  'use strict';

  var Rows = window.HuatRows, root = document.querySelector('[data-layout]');
  if (!root || !/^[a-z]{1,20}$/.test(root.getAttribute('data-layout') || '')) return;
  var KEY = 'huat.beta.layout.' + root.getAttribute('data-layout') + '.1', COLS = 12, MINW = 2, MINH = 120, MAXH = 1600;
  // Only the panels themselves: a switch drawn inside a panel may carry data-id too, and may be there before this script runs.
  var tiles = Array.prototype.slice.call(root.querySelectorAll('[data-id]')).filter(function (t) {
    var outer = t.parentNode.closest('[data-id]');
    return /^[a-z0-9-]{1,30}$/.test(t.getAttribute('data-id')) && !(outer && root.contains(outer));
  });
  if (!tiles.length) return;
  function int(text, usual) { var n = parseInt(text, 10); return isFinite(n) ? n : usual; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  tiles.sort(function (a, b) { return int(a.getAttribute('data-o'), 99) - int(b.getAttribute('data-o'), 99); });
  var ids = tiles.map(function (t) { return t.getAttribute('data-id'); }), byId = {}, base = {};
  tiles.forEach(function (t) { var id = t.getAttribute('data-id'); byId[id] = t; base[id] = clamp(int(t.getAttribute('data-w'), 4), MINW, COLS); });
  function title(id) { return byId[id].getAttribute('aria-label') || id; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

  var saved = false, editing = false, state;
  function numbers(o) { var out = {}; if (o && typeof o === 'object') ids.forEach(function (id) { if (typeof o[id] === 'number' && isFinite(o[id])) out[id] = o[id]; }); return out; }
  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { s = null; }
    saved = !!s && typeof s === 'object';
    if (!saved) s = {};
    var order = (Array.isArray(s.order) ? s.order : []).filter(function (id, i, a) { return byId[id] && a.indexOf(id) === i; });
    ids.forEach(function (id, i) { if (order.indexOf(id) < 0) order.splice(i ? order.indexOf(ids[i - 1]) + 1 : 0, 0, id); });   // a new panel goes next to its usual neighbour
    return { order: order, w: numbers(s.w), h: numbers(s.h), hidden: (Array.isArray(s.hidden) ? s.hidden : []).filter(function (id) { return !!byId[id]; }) };
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); saved = true; } catch (e) { /* the layout then lasts until the page closes */ saved = true; } }
  function width(id) { return clamp(Math.round(state.w[id] || base[id]), MINW, COLS); }
  function phone() { return window.innerWidth <= 760; }

  var bar = el('div', 'editbar'), hiddenList = el('span');
  function apply() {
    var on = (saved || editing) && !phone();
    root.classList.toggle('lay-on', on);
    state.order.forEach(function (id, i) {
      var t = byId[id];
      if (!on) { t.style.removeProperty('--lw'); t.style.removeProperty('--lo'); t.style.removeProperty('--lh'); t.classList.remove('lay-h', 'lay-wide'); if (t.hasAttribute('data-lay-hidden')) { t.hidden = false; t.removeAttribute('data-lay-hidden'); } return; }
      var w = width(id), gone = state.hidden.indexOf(id) >= 0;
      t.style.setProperty('--lw', String(w));
      t.style.setProperty('--lo', String(i));
      t.classList.toggle('lay-wide', w > 6);
      if (state.h[id]) { t.style.setProperty('--lh', clamp(state.h[id], MINH, MAXH) + 'px'); t.classList.add('lay-h'); } else { t.style.removeProperty('--lh'); t.classList.remove('lay-h'); }
      if (gone) { t.hidden = true; t.setAttribute('data-lay-hidden', '1'); } else if (t.hasAttribute('data-lay-hidden')) { t.hidden = false; t.removeAttribute('data-lay-hidden'); }
      var size = t.querySelector('.csize');
      if (size) size.textContent = Math.round(w / COLS * 100) + '% wide · ' + (state.h[id] ? Math.round(t.getBoundingClientRect().height) + ' px tall' : 'as tall as its content');
    });
    hiddenList.replaceChildren.apply(hiddenList, state.hidden.map(function (id) { var b = el('button', 'ghost', '+ ' + title(id)); b.type = 'button'; b.setAttribute('data-show', id); return b; }));
    window.dispatchEvent(new Event('resize'));   // charts measure their panel again
  }
  var applying = false;
  function change() { save(); refresh(); }
  function refresh() { if (applying) return; applying = true; try { apply(); } finally { applying = false; } }

  function wideScreen() { return window.innerWidth >= 1200; }   // below that the panels are half a row or a whole row
  function rowIds(id) { return Rows.rowOf(byId[id], tiles).map(function (t) { return t.getAttribute('data-id'); }); }
  function widths(list) { var w = {}; list.forEach(function (x) { w[x] = width(x); }); return w; }
  function put(w) { for (var k in w) state.w[k] = w[k]; }
  function setWidth(id, want, row, w) {   // row and w: the row as it stood when the change began
    if (!wideScreen() || !root.classList.contains('lay-on')) { state.w[id] = clamp(want, MINW, COLS); return; }
    row = row || rowIds(id);
    put(Rows.resize(row, w || widths(row), id, want, MINW, COLS));
  }
  function step(id, by) {
    var shown = state.order.filter(function (x) { return state.hidden.indexOf(x) < 0; }), other = shown[shown.indexOf(id) + by];
    if (!other) return;
    if (wideScreen() && root.classList.contains('lay-on')) {   // past the end of its row a panel joins the next row, which makes room
      var row = rowIds(id), next = rowIds(other);
      if (row.indexOf(other) < 0) {
        var joined = Rows.fit(by < 0 ? next.concat([id]) : [id].concat(next), widths(next.concat([id])), MINW, COLS);
        if (joined) { var left = row.filter(function (x) { return x !== id; }); put(Rows.fit(left, widths(left), MINW, COLS) || {}); put(joined); return; }
      }
    }
    var a = state.order.indexOf(id), b = state.order.indexOf(other);
    state.order[a] = other; state.order[b] = id;
  }
  function heightNow(id) { return Math.round(byId[id].getBoundingClientRect().height / 10) * 10; }

  function addCover(t) {
    var id = t.getAttribute('data-id'), c = el('div', 'cover'), cbar = el('div', 'cbar'), grip = el('i', 'grip');
    function btn(act, text, tip) { var b = el('button', '', text); b.type = 'button'; b.setAttribute('data-act', act); b.title = tip; b.setAttribute('aria-label', tip + ': ' + title(id)); return b; }
    cbar.append(el('span', 'grab', title(id)), btn('back', '←', 'Move earlier'), btn('fwd', '→', 'Move later'), el('small', '', 'Width'), btn('narrow', '−', 'Narrower'), btn('wide', '+', 'Wider'),
      el('small', '', 'Height'), btn('short', '−', 'Shorter'), btn('tall', '+', 'Taller'), btn('auto', 'Auto', 'As tall as its content'), btn('hide', '✕', 'Hide this panel'));
    grip.title = 'Drag to resize';
    c.append(cbar, el('div', 'csize'), grip);
    t.appendChild(c);
    c.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]'), act = b && b.getAttribute('data-act');
      if (!act) return;
      if (act === 'back') step(id, -1);
      if (act === 'fwd') step(id, 1);
      if (act === 'narrow') setWidth(id, width(id) - 1);
      if (act === 'wide') { var was = width(id); setWidth(id, was + 1); if (width(id) === was) setWidth(id, COLS); }   // at its widest beside the others, one more gives it a row of its own
      if (act === 'short') state.h[id] = clamp(heightNow(id) - 40, MINH, MAXH);
      if (act === 'tall') state.h[id] = clamp(heightNow(id) + 40, MINH, MAXH);
      if (act === 'auto') delete state.h[id];
      if (act === 'hide' && state.hidden.indexOf(id) < 0) state.hidden.push(id);
      change();
    });
    var from = null;   // drag the corner: width in twelfths of the row, height in steps of 10 px
    grip.addEventListener('pointerdown', function (e) {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      var ids = rowIds(id);
      from = { x: e.pageX, y: e.pageY, w: width(id), h: t.getBoundingClientRect().height, row: root.getBoundingClientRect().width, ids: ids, ws: widths(ids) };
      t.classList.add('moving');
    });
    grip.addEventListener('pointermove', function (e) {
      if (!from) return;
      setWidth(id, from.w + Math.round((e.pageX - from.x) / (from.row / COLS)), from.ids, from.ws);
      state.h[id] = clamp(Math.round((from.h + e.pageY - from.y) / 10) * 10, MINH, MAXH);
      refresh();
    });
    function letGo() { if (from) { from = null; t.classList.remove('moving'); change(); } }
    grip.addEventListener('pointerup', letGo); grip.addEventListener('pointercancel', letGo);
  }

  var edit = el('button', 'edit', 'Edit layout'), reset = el('button', 'ghost', 'Reset layout'), done = el('button', '', 'Done');
  edit.type = reset.type = done.type = 'button';
  bar.hidden = true;
  bar.append(el('span', 'grow', 'Move a panel with the arrows, change its size with the buttons or by dragging its bottom-right corner, and hide it with the cross. A panel that grows takes the width from its neighbours in the row. Your layout is saved in this browser only.'), hiddenList, reset, done);
  root.parentNode.insertBefore(bar, root);
  var header = document.querySelector('header');
  if (header) header.appendChild(edit);
  function setEditing(on) {
    editing = on && !phone();
    if (editing && !root.querySelector('.cover')) tiles.forEach(addCover);
    document.body.classList.toggle('editing', editing);
    bar.hidden = !editing;
    edit.textContent = editing ? 'Done' : 'Edit layout';
    refresh();
  }
  edit.addEventListener('click', function () { setEditing(!editing); });
  done.addEventListener('click', function () { setEditing(false); });
  reset.addEventListener('click', function () {
    try { localStorage.removeItem(KEY); } catch (e) { /* nothing was kept */ }
    state = load(); saved = false; refresh();
  });
  hiddenList.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-show]');
    if (b) { state.hidden = state.hidden.filter(function (x) { return x !== b.getAttribute('data-show'); }); change(); }
  });
  var wasPhone = phone();
  window.addEventListener('resize', function () { if (phone() !== wasPhone) { wasPhone = phone(); if (wasPhone) setEditing(false); else refresh(); } });
  state = load();
  refresh();
})();
