// Edit layout for the desk pages (Trade, Portfolio, Research, Screener): move, resize and hide panels.
// The layout is kept in this browser (localStorage), one per page, and sent nowhere.
//
// A page opts in with data-layout="name" on the element that holds its panels. Every panel inside it that carries
// data-id is a tile; data-w is its usual width in twelfths of the row and data-o its usual place.
// Until the visitor changes something the page keeps its own designed layout. After a change (and while editing) the
// panels are laid out as one grid of twelve columns: each tile takes its width, tiles follow one another in order,
// and a tile is as tall as its content unless a height was set. On a phone the page's own stacked layout always stays.
(function () {
  'use strict';

  var root = document.querySelector('[data-layout]');
  if (!root || !/^[a-z]{1,20}$/.test(root.getAttribute('data-layout') || '')) return;
  var KEY = 'huat.beta.layout.' + root.getAttribute('data-layout') + '.1', COLS = 12, MINW = 2, MINH = 120, MAXH = 1600;
  var tiles = Array.prototype.slice.call(root.querySelectorAll('[data-id]')).filter(function (t) { return /^[a-z0-9-]{1,30}$/.test(t.getAttribute('data-id')); });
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

  function step(id, by) {
    var shown = state.order.filter(function (x) { return state.hidden.indexOf(x) < 0; }), other = shown[shown.indexOf(id) + by];
    if (!other) return;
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
      if (act === 'narrow') state.w[id] = clamp(width(id) - 1, MINW, COLS);
      if (act === 'wide') state.w[id] = clamp(width(id) + 1, MINW, COLS);
      if (act === 'short') state.h[id] = clamp(heightNow(id) - 40, MINH, MAXH);
      if (act === 'tall') state.h[id] = clamp(heightNow(id) + 40, MINH, MAXH);
      if (act === 'auto') delete state.h[id];
      if (act === 'hide' && state.hidden.indexOf(id) < 0) state.hidden.push(id);
      change();
    });
    var from = null;   // drag the corner: width in twelfths of the row, height in steps of 10 px
    grip.addEventListener('pointerdown', function (e) {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      from = { x: e.pageX, y: e.pageY, w: width(id), h: t.getBoundingClientRect().height, row: root.getBoundingClientRect().width };
      t.classList.add('moving');
    });
    grip.addEventListener('pointermove', function (e) {
      if (!from) return;
      state.w[id] = clamp(from.w + Math.round((e.pageX - from.x) / (from.row / COLS)), MINW, COLS);
      state.h[id] = clamp(Math.round((from.h + e.pageY - from.y) / 10) * 10, MINH, MAXH);
      refresh();
    });
    function letGo() { if (from) { from = null; t.classList.remove('moving'); change(); } }
    grip.addEventListener('pointerup', letGo); grip.addEventListener('pointercancel', letGo);
  }

  var edit = el('button', 'edit', 'Edit layout'), reset = el('button', 'ghost', 'Reset layout'), done = el('button', '', 'Done');
  edit.type = reset.type = done.type = 'button';
  bar.hidden = true;
  bar.append(el('span', 'grow', 'Move a panel with the arrows, change its size with the buttons or by dragging its bottom-right corner, and hide it with the cross. Your layout is saved in this browser only.'), hiddenList, reset, done);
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
