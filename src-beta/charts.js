// HuatCharts: small SVG charts drawn by hand, no library.
//
// Every drawing function takes a container element and an options object, draws at once, draws again when the
// container changes width, and returns { update(options), destroy() }. update() takes the same options again (only the
// ones that changed are needed).
//
//   HuatCharts.line(el, { series: [{ name, color, points: [{ t, y }], area, dashed }], yFormat, xFormat, xTicks: [{ t, label }], height, baseline, empty, label })
//       time on the x axis; moving the pointer over it shows a crosshair and the values. baseline draws a level line.
//   HuatCharts.candles(el, { candles: [{ t, o, h, l, c, v }], overlays: [{ name, color, points: [{ t, y }] }],
//                            lines: [{ y, label, color, dashed }], volume: true, priceDp: 2, height, empty, label })
//   HuatCharts.bars(el, { categories: [string], series: [{ name, color, values: [number or null] }], stacked, yFormat, height, empty, label })
//   HuatCharts.waterfall(el, { steps: [{ label, value, kind: 'total' | 'change' }], yFormat, height, empty, label })
//   HuatCharts.donut(el, { slices: [{ label, value, color }], centerTitle, centerValue, size, empty, label })
//   HuatCharts.spark(el, { values: [number], color, width, height })
//   HuatCharts.ema(candles, n) -> [{ t, y }]          HuatCharts.vwap(candles) -> [{ t, y }] (running, starting again each UTC day)
//
// Colours are CSS variable names ('--up') or any CSS colour; they default to the page's tokens, so a chart follows the
// theme. yFormat and xFormat are functions (number -> text, time -> text). 'empty' is the sentence shown when there is
// nothing to draw; 'label' is the text a screen reader gets (a plain one is made up when it is missing).
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var PALETTE = ['--accent', '--blue', '--up', '--down', '--text', '--dim'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function fin(x) { return typeof x === 'number' && isFinite(x); }
  function col(c, i) {
    if (typeof c !== 'string' || !c) c = PALETTE[(i || 0) % PALETTE.length];
    return /^--[\w-]+$/.test(c) ? 'var(' + c + ')' : c;
  }
  function svg(tag, attrs, styles) {
    var e = document.createElementNS(NS, tag), k;
    for (k in (attrs || {})) e.setAttribute(k, String(attrs[k]));
    for (k in (styles || {})) e.style.setProperty(k, styles[k]);
    return e;
  }
  function html(tag, styles, text) {
    var e = document.createElement(tag), k;
    for (k in (styles || {})) e.style.setProperty(k, styles[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function text(x, y, str, anchor, color) {
    var t = svg('text', { x: x, y: y, 'text-anchor': anchor || 'start' }, { fill: color || 'var(--dim)', font: '10px var(--mono)' });
    t.textContent = str;
    return t;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function compact(n) {
    if (!fin(n)) return '–';
    var a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e12) return s + (a / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return s + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e4) return s + (a / 1e3).toFixed(1) + 'K';
    return s + (a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(2) : parseFloat(a.toPrecision(3)).toString());
  }
  function timeFmt(span) {
    var lastDay = '';
    return function (t) {
      var d = new Date(t), day = d.getDate() + ' ' + MONTHS[d.getMonth()];
      if (span < 36 * 3600000) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
      if (span < 10 * 86400000) {              // a few days: name each day once, then give the time
        if (day !== lastDay) { lastDay = day; return day; }
        return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
      }
      if (span < 400 * 86400000) return d.getDate() + ' ' + MONTHS[d.getMonth()];
      return MONTHS[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2);
    };
  }
  function fullTime(t, span) {
    var d = new Date(t), day = d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    return span < 100 * 86400000 ? day + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) : day;
  }
  // Round numbers for an axis: about n of them between lo and hi.
  function ticks(lo, hi, n) {
    if (!(hi > lo)) return [lo];
    var raw = (hi - lo) / Math.max(1, n), mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), r = raw / mag;
    var step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * mag, out = [];
    for (var v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return out;
  }
  function range(values, padFrac, includeZero) {
    var lo = Infinity, hi = -Infinity;
    values.forEach(function (v) { if (fin(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } });
    if (lo === Infinity) return null;
    if (includeZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi === lo) { var d = Math.abs(hi) * 0.01 || 1; lo -= d; hi += d; }
    var p = (hi - lo) * (padFrac || 0);
    return { lo: includeZero && lo === 0 ? 0 : lo - p, hi: includeZero && hi === 0 ? 0 : hi + p };
  }

  // The part every chart shares: keeping the options, drawing again on a new width, the empty sentence, cleaning up.
  function chart(el, opts, kind, render) {
    var o = {}, dead = false, lastW = -1, ro = null, lastH = 0, extra = 0, MIN_PLOT = 110;
    function merge(n) { for (var k in (n || {})) o[k] = n[k]; }
    function draw() {
      if (dead) return;
      while (el.firstChild) el.removeChild(el.firstChild);
      var w = width() || 600, room = roomHigh(), own = o.height;
      lastW = w; lastH = room;
      var node = null;
      // In a panel whose size the visitor set, the chart is drawn at the height the panel leaves it. Only the plot
      // grows or shrinks: the picture is drawn again at the new size, never stretched.
      if (room) o.height = Math.max(MIN_PLOT, room - extra);
      try { node = render(o, w); } catch (e) { node = null; }
      if (room && node) {
        el.appendChild(node);
        var over = Math.round(node.getBoundingClientRect().height - o.height);   // the legend and the read-out above the plot
        if (over >= 0 && over < 200 && Math.abs(over - extra) > 1) {
          extra = over; o.height = Math.max(MIN_PLOT, room - extra);
          el.removeChild(node);
          try { node = render(o, w); } catch (e2) { node = null; }
        }
      }
      o.height = own;
      if (!node) {
        node = html('div', { color: 'var(--dim)', font: '12px/16px var(--ui)', padding: '24px 8px', 'text-align': 'center' }, typeof o.empty === 'string' && o.empty ? o.empty : 'Nothing to show yet.');
        node.className = 'hc-empty';
      }
      el.appendChild(node);
    }
    // The room inside the container, without its padding.
    function width() {
      var w = el.clientWidth || 0, cs = w ? getComputedStyle(el) : null;
      if (cs) w -= (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      return w > 0 ? Math.max(120, Math.floor(w)) : 0;
    }
    // The height a resizable panel leaves for the chart (0 when the chart sets its own height, as on the designed page).
    function roomHigh() {
      if (!el.closest || !el.closest('.lay-on')) return 0;
      return Math.max(0, Math.floor(el.clientHeight));
    }
    // Drawing changes the size of what is being watched, so a change seen by the observer is drawn in the next frame.
    var waiting = 0;
    function later() { if (!waiting) waiting = requestAnimationFrame(function () { waiting = 0; if (!dead) onSize(); }); }
    function onSize() {
      var w = width();
      if (w && (Math.abs(w - lastW) > 1 || Math.abs(roomHigh() - lastH) > 1)) draw();
    }
    merge(opts);
    draw();
    if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(later); ro.observe(el); }
    window.addEventListener('resize', onSize);   // the layout editor also says so when it has moved the panels
    return {
      update: function (n) { merge(n); draw(); },
      destroy: function () {
        dead = true;
        if (ro) ro.disconnect();
        window.removeEventListener('resize', onSize);
        while (el.firstChild) el.removeChild(el.firstChild);
      }
    };
  }
  function frame(w, h, label) {
    var s = svg('svg', { width: w, height: h, viewBox: '0 0 ' + w + ' ' + h, role: 'img', 'aria-label': label }, { display: 'block', 'max-width': '100%' });
    var t = svg('title'); t.textContent = label; s.appendChild(t);
    return s;
  }
  function wrap() { return html('div', { position: 'relative' }); }
  function readout() {
    return html('div', { font: '11px/14px var(--mono)', color: 'var(--dim)', 'min-height': '14px', padding: '0 0 4px', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' });
  }
  function legend(items) {
    var box = html('div', { display: 'flex', 'flex-wrap': 'wrap', gap: '4px 12px', font: '11px/14px var(--ui)', color: 'var(--dim)', padding: '0 0 4px' });
    items.forEach(function (it) {
      var row = html('span', { display: 'inline-flex', 'align-items': 'center', gap: '4px' });
      row.appendChild(html('span', { width: '8px', height: '8px', background: it.color, display: 'inline-block', 'flex-shrink': '0' }));
      row.appendChild(html('span', {}, it.name));
      box.appendChild(row);
    });
    return box;
  }
  function grid(s, m, w, yTicks, y, fmt) {
    yTicks.forEach(function (v) {
      var yy = Math.round(y(v)) + 0.5;
      s.appendChild(svg('line', { x1: m.l, x2: w - m.r, y1: yy, y2: yy }, { stroke: 'var(--line)', 'stroke-width': '1' }));
      s.appendChild(text(w - m.r + 6, yy + 3, fmt(v)));
    });
  }
  // Calls fn(index or -1) as the pointer moves over the plot.
  function hover(s, m, w, h, xToIndex, fn) {
    var pad = svg('rect', { x: m.l, y: m.t, width: Math.max(0, w - m.l - m.r), height: Math.max(0, h - m.t - m.b), fill: 'transparent' });
    function move(e) {
      var box = s.getBoundingClientRect();
      fn(xToIndex((e.clientX - box.left) * (w / (box.width || w))));
    }
    pad.addEventListener('pointermove', move);
    pad.addEventListener('pointerdown', move);
    pad.addEventListener('pointerleave', function () { fn(-1); });
    s.appendChild(pad);
  }

  // ---------------------------------------------------------------- line
  function line(el, opts) {
    return chart(el, opts, 'line', function (o, w) {
      var series = (Array.isArray(o.series) ? o.series : []).map(function (s, i) {
        return { name: String(s.name || ''), color: col(s.color, i), area: !!s.area, dashed: !!s.dashed,
          points: (Array.isArray(s.points) ? s.points : []).filter(function (p) { return p && fin(p.t) && fin(p.y); }) };
      }).filter(function (s) { return s.points.length; });
      if (!series.length) return null;
      var h = o.height > 0 ? o.height : 240, m = { l: 4, r: 58, t: 6, b: 20 };
      var ys = [], t0 = Infinity, t1 = -Infinity;
      series.forEach(function (s) { s.points.forEach(function (p) { ys.push(p.y); if (p.t < t0) t0 = p.t; if (p.t > t1) t1 = p.t; }); });
      if (fin(o.baseline)) ys.push(o.baseline);
      var r = range(ys, 0.06), span = t1 - t0 || 1;
      var yFmt = typeof o.yFormat === 'function' ? o.yFormat : compact, xFmt = typeof o.xFormat === 'function' ? o.xFormat : timeFmt(span);
      function x(t) { return m.l + (t - t0) / span * (w - m.l - m.r); }
      function y(v) { return m.t + (r.hi - v) / (r.hi - r.lo) * (h - m.t - m.b); }
      var label = typeof o.label === 'string' && o.label ? o.label : 'Line chart: ' + series.map(function (s) { return s.name; }).join(', ');
      var box = wrap(), read = readout(), s = frame(w, h, label);
      grid(s, m, w, ticks(r.lo, r.hi, Math.max(2, Math.floor(h / 50))), y, yFmt);
      var n = Math.max(2, Math.floor((w - m.l - m.r) / 110));
      var marks = (Array.isArray(o.xTicks) ? o.xTicks : []).filter(function (q) { return q && fin(q.t) && q.t >= t0 && q.t <= t1; });
      if (marks.length) {                // the caller's own labels, each under its point; some are skipped when they would touch
        var every = Math.max(1, Math.ceil(marks.length / Math.max(2, Math.floor((w - m.l - m.r) / 70))));
        marks.forEach(function (q, k) {
          if ((marks.length - 1 - k) % every) return;
          s.appendChild(text(x(q.t), h - 6, String(q.label), q.t === t0 && t1 > t0 ? 'start' : q.t === t1 ? 'end' : 'middle'));
        });
      } else for (var k = 0; k <= n; k++) {
        var tt = t0 + span * k / n;
        s.appendChild(text(x(tt), h - 6, xFmt(tt), k === 0 ? 'start' : k === n ? 'end' : 'middle'));
      }
      if (fin(o.baseline)) s.appendChild(svg('line', { x1: m.l, x2: w - m.r, y1: y(o.baseline), y2: y(o.baseline) }, { stroke: 'var(--outline)', 'stroke-width': '1', 'stroke-dasharray': '2 3' }));
      series.forEach(function (sr) {
        var d = sr.points.map(function (p, i) { return (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.y).toFixed(1); }).join('');
        if (sr.area) {
          var base = y(Math.max(r.lo, Math.min(r.hi, fin(o.baseline) ? o.baseline : r.lo)));
          s.appendChild(svg('path', { d: d + 'L' + x(sr.points[sr.points.length - 1].t).toFixed(1) + ' ' + base + 'L' + x(sr.points[0].t).toFixed(1) + ' ' + base + 'Z' }, { fill: sr.color, opacity: '0.12', stroke: 'none' }));
        }
        s.appendChild(svg('path', { d: d }, { fill: 'none', stroke: sr.color, 'stroke-width': '1.5', 'stroke-dasharray': sr.dashed ? '4 3' : 'none', 'stroke-linejoin': 'round' }));
      });
      var cross = svg('line', { y1: m.t, y2: h - m.b, x1: 0, x2: 0 }, { stroke: 'var(--outline)', 'stroke-width': '1', display: 'none' });
      s.appendChild(cross);
      var main = series[0].points;
      function say(i) {
        while (read.firstChild) read.removeChild(read.firstChild);
        if (i < 0) { cross.style.display = 'none'; i = main.length - 1; }
        else { cross.style.display = ''; cross.setAttribute('x1', x(main[i].t)); cross.setAttribute('x2', x(main[i].t)); }
        var t = main[i].t;
        read.appendChild(html('span', {}, fullTime(t, span) + '  '));
        series.forEach(function (sr) {
          var best = sr.points[0];
          sr.points.forEach(function (p) { if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p; });
          read.appendChild(html('span', { color: sr.color, 'margin-right': '10px' }, sr.name + ' ' + yFmt(best.y)));
        });
      }
      hover(s, m, w, h, function (px) {
        var t = t0 + (px - m.l) / (w - m.l - m.r) * span, best = 0;
        for (var i = 1; i < main.length; i++) if (Math.abs(main[i].t - t) < Math.abs(main[best].t - t)) best = i;
        return best;
      }, say);
      say(-1);
      box.appendChild(read); box.appendChild(s);
      return box;
    });
  }

  // ---------------------------------------------------------------- candles
  function candles(el, opts) {
    return chart(el, opts, 'candles', function (o, w) {
      var all = (Array.isArray(o.candles) ? o.candles : []).filter(function (c) { return c && fin(c.t) && c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0; });
      if (!all.length) return null;
      var h = o.height > 0 ? o.height : 320, m = { l: 4, r: 62, t: 6, b: 20 }, pw = w - m.l - m.r;
      var cs = all.slice(-Math.max(10, Math.floor(pw / 6))), n = cs.length, bw = pw / n;
      var dp = fin(o.priceDp) ? Math.max(0, Math.min(10, o.priceDp)) : 2;
      var showVol = o.volume !== false && cs.some(function (c) { return c.v > 0; });
      var volH = showVol ? Math.round((h - m.t - m.b) * 0.18) : 0, ph = h - m.t - m.b - volH - (showVol ? 6 : 0);
      var index = {}, ys = [];
      cs.forEach(function (c, i) { index[c.t] = i; ys.push(c.h, c.l); });
      var overlays = (Array.isArray(o.overlays) ? o.overlays : []).map(function (ov, i) {
        return { name: String(ov.name || ''), color: col(ov.color, i + 1), points: (Array.isArray(ov.points) ? ov.points : []).filter(function (p) { return p && fin(p.y) && index[p.t] !== undefined; }) };
      });
      overlays.forEach(function (ov) { ov.points.forEach(function (p) { ys.push(p.y); }); });
      var lines = (Array.isArray(o.lines) ? o.lines : []).filter(function (l) { return l && fin(l.y) && l.y > 0; });
      var r = range(ys, 0.05);
      lines.forEach(function (l) { if (l.y > r.hi && l.y < r.hi * 1.05) r.hi = l.y * 1.002; if (l.y < r.lo && l.y > r.lo * 0.95) r.lo = l.y * 0.998; });
      function x(i) { return m.l + (i + 0.5) * bw; }
      function y(v) { return m.t + (r.hi - v) / (r.hi - r.lo) * ph; }
      function pf(v) { return v.toFixed(dp); }
      var span = cs[n - 1].t - cs[0].t || 1, xFmt = timeFmt(span);
      var label = typeof o.label === 'string' && o.label ? o.label : 'Price candles';
      var box = wrap(), read = readout(), s = frame(w, h, label);
      grid(s, m, w, ticks(r.lo, r.hi, Math.max(2, Math.floor(ph / 46))), y, pf);
      var step = Math.max(1, Math.round(n / Math.max(2, Math.floor(pw / 110))));
      for (var k = Math.floor(step / 2); k < n; k += step) s.appendChild(text(x(k), h - 6, xFmt(cs[k].t), 'middle'));
      var maxV = 0;
      cs.forEach(function (c) { if (c.v > maxV) maxV = c.v; });
      var body = Math.max(1, Math.min(14, Math.floor(bw * 0.7)));
      cs.forEach(function (c, i) {
        var up = c.c >= c.o, color = up ? 'var(--up)' : 'var(--down)', cx = Math.round(x(i)) + 0.5;
        s.appendChild(svg('line', { x1: cx, x2: cx, y1: y(c.h), y2: y(c.l) }, { stroke: color, 'stroke-width': '1' }));
        var top = y(Math.max(c.o, c.c)), bh = Math.max(1, y(Math.min(c.o, c.c)) - top);
        s.appendChild(svg('rect', { x: cx - body / 2, y: top, width: body, height: bh }, { fill: color }));
        if (showVol && maxV > 0 && c.v > 0) {
          var vh = Math.max(1, c.v / maxV * volH);
          s.appendChild(svg('rect', { x: cx - body / 2, y: h - m.b - vh, width: body, height: vh }, { fill: color, opacity: '0.45' }));
        }
      });
      overlays.forEach(function (ov) {
        if (ov.points.length < 2) return;
        var d = ov.points.map(function (p, i) { return (i ? 'L' : 'M') + x(index[p.t]).toFixed(1) + ' ' + y(p.y).toFixed(1); }).join('');
        s.appendChild(svg('path', { d: d }, { fill: 'none', stroke: ov.color, 'stroke-width': '1.2' }));
      });
      lines.forEach(function (l, i) {
        if (l.y > r.hi || l.y < r.lo) return;
        var c = col(l.color, i), yy = Math.round(y(l.y)) + 0.5;
        s.appendChild(svg('line', { x1: m.l, x2: w - m.r, y1: yy, y2: yy }, { stroke: c, 'stroke-width': '1', 'stroke-dasharray': l.dashed ? '4 3' : 'none' }));
        if (l.label) s.appendChild(text(m.l + 4, yy - 3, String(l.label), 'start', c));
      });
      var cross = svg('line', { y1: m.t, y2: h - m.b, x1: 0, x2: 0 }, { stroke: 'var(--outline)', 'stroke-width': '1', display: 'none' });
      s.appendChild(cross);
      function say(i) {
        while (read.firstChild) read.removeChild(read.firstChild);
        if (i < 0) { cross.style.display = 'none'; i = n - 1; }
        else { cross.style.display = ''; cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); }
        var c = cs[i];
        read.appendChild(html('span', {}, fullTime(c.t, span) + '  '));
        read.appendChild(html('span', { color: c.c >= c.o ? 'var(--up)' : 'var(--down)', 'margin-right': '10px' }, 'O ' + pf(c.o) + '  H ' + pf(c.h) + '  L ' + pf(c.l) + '  C ' + pf(c.c)));
        if (showVol) read.appendChild(html('span', { 'margin-right': '10px' }, 'Vol ' + compact(c.v)));
        overlays.forEach(function (ov) {
          var p = null;
          ov.points.forEach(function (q) { if (q.t === c.t) p = q; });
          if (p) read.appendChild(html('span', { color: ov.color, 'margin-right': '10px' }, ov.name + ' ' + pf(p.y)));
        });
      }
      hover(s, m, w, h, function (px) { return Math.max(0, Math.min(n - 1, Math.floor((px - m.l) / bw))); }, say);
      say(-1);
      box.appendChild(read); box.appendChild(s);
      return box;
    });
  }

  // ---------------------------------------------------------------- bars
  function bars(el, opts) {
    return chart(el, opts, 'bars', function (o, w) {
      var cats = (Array.isArray(o.categories) ? o.categories : []).map(String);
      var series = (Array.isArray(o.series) ? o.series : []).map(function (s, i) {
        return { name: String(s.name || ''), color: col(s.color, i), values: cats.map(function (_, k) { return Array.isArray(s.values) && fin(s.values[k]) ? s.values[k] : null; }) };
      });
      if (!cats.length || !series.some(function (s) { return s.values.some(function (v) { return v !== null; }); })) return null;
      var h = o.height > 0 ? o.height : 220, m = { l: 4, r: 58, t: 6, b: 20 }, pw = w - m.l - m.r;
      var ys = [];
      cats.forEach(function (_, k) {
        if (o.stacked) {
          var up = 0, down = 0;
          series.forEach(function (s) { var v = s.values[k]; if (v > 0) up += v; else if (v < 0) down += v; });
          ys.push(up, down);
        } else series.forEach(function (s) { if (s.values[k] !== null) ys.push(s.values[k]); });
      });
      var r = range(ys, 0.08, true), yFmt = typeof o.yFormat === 'function' ? o.yFormat : compact;
      function y(v) { return m.t + (r.hi - v) / (r.hi - r.lo) * (h - m.t - m.b); }
      var label = typeof o.label === 'string' && o.label ? o.label : 'Bar chart: ' + series.map(function (s) { return s.name; }).join(', ');
      var box = wrap(), s = frame(w, h, label), gw = pw / cats.length, inner = gw * 0.72;
      grid(s, m, w, ticks(r.lo, r.hi, Math.max(2, Math.floor(h / 50))), y, yFmt);
      var every = Math.max(1, Math.ceil(cats.length / Math.max(1, Math.floor(pw / 46))));
      cats.forEach(function (c, k) {
        var gx = m.l + k * gw + (gw - inner) / 2;
        if (k % every === 0) s.appendChild(text(m.l + (k + 0.5) * gw, h - 6, c, 'middle'));
        var up = 0, down = 0;
        series.forEach(function (sr, i) {
          var v = sr.values[k];
          if (v === null) return;
          var bx, bwid, y0, y1;
          if (o.stacked) {
            bx = gx; bwid = inner;
            if (v >= 0) { y0 = up; up += v; y1 = up; } else { y0 = down; down += v; y1 = down; }
          } else { bwid = inner / series.length; bx = gx + i * bwid; y0 = 0; y1 = v; }
          var top = Math.min(y(y0), y(y1)), bh = Math.max(1, Math.abs(y(y0) - y(y1)));
          var rect = svg('rect', { x: bx.toFixed(1), y: top.toFixed(1), width: Math.max(1, bwid - (o.stacked ? 0 : 1)).toFixed(1), height: bh.toFixed(1) }, { fill: sr.color });
          var tip = svg('title'); tip.textContent = c + (sr.name ? ', ' + sr.name : '') + ': ' + yFmt(v);
          rect.appendChild(tip);
          s.appendChild(rect);
        });
      });
      if (r.lo < 0) s.appendChild(svg('line', { x1: m.l, x2: w - m.r, y1: Math.round(y(0)) + 0.5, y2: Math.round(y(0)) + 0.5 }, { stroke: 'var(--outline)', 'stroke-width': '1' }));
      if (series.length > 1 || series[0].name) box.appendChild(legend(series));
      box.appendChild(s);
      return box;
    });
  }

  // ---------------------------------------------------------------- waterfall
  function waterfall(el, opts) {
    return chart(el, opts, 'waterfall', function (o, w) {
      var steps = (Array.isArray(o.steps) ? o.steps : []).filter(function (s) { return s && fin(s.value); });
      if (!steps.length) return null;
      var h = o.height > 0 ? o.height : 240, m = { l: 4, r: 58, t: 16, b: 32 }, pw = w - m.l - m.r;
      var run = 0, ys = [0], spans = [];
      steps.forEach(function (st) {
        if (st.kind === 'total') { spans.push([0, st.value]); run = st.value; }
        else { spans.push([run, run + st.value]); run += st.value; }
        ys.push(spans[spans.length - 1][1]);
      });
      var r = range(ys, 0.1, true), yFmt = typeof o.yFormat === 'function' ? o.yFormat : compact;
      function y(v) { return m.t + (r.hi - v) / (r.hi - r.lo) * (h - m.t - m.b); }
      var label = typeof o.label === 'string' && o.label ? o.label : 'Waterfall chart: ' + steps.map(function (s) { return s.label; }).join(', ');
      var s = frame(w, h, label), gw = pw / steps.length, bwid = Math.max(4, Math.min(64, gw * 0.62));
      grid(s, m, w, ticks(r.lo, r.hi, Math.max(2, Math.floor(h / 50))), y, yFmt);
      steps.forEach(function (st, k) {
        var a = spans[k][0], b = spans[k][1], cx = m.l + (k + 0.5) * gw;
        var color = st.kind === 'total' ? 'var(--blue)' : st.value >= 0 ? 'var(--up)' : 'var(--down)';
        var top = Math.min(y(a), y(b)), bh = Math.max(1, Math.abs(y(a) - y(b)));
        s.appendChild(svg('rect', { x: (cx - bwid / 2).toFixed(1), y: top.toFixed(1), width: bwid.toFixed(1), height: bh.toFixed(1) }, { fill: color }));
        if (k < steps.length - 1) s.appendChild(svg('line', { x1: cx + bwid / 2, x2: cx + gw - bwid / 2, y1: Math.round(y(b)) + 0.5, y2: Math.round(y(b)) + 0.5 }, { stroke: 'var(--outline)', 'stroke-width': '1', 'stroke-dasharray': '2 2' }));
        s.appendChild(text(cx, top - 4, (st.kind !== 'total' && st.value > 0 ? '+' : '') + yFmt(st.value), 'middle', 'var(--text)'));
        var words = String(st.label || '').split(' '), half = Math.ceil(words.length / 2);
        if (words.length > 1 && (gw < 70 || String(st.label).length * 6.4 > gw)) {
          s.appendChild(text(cx, h - 18, words.slice(0, half).join(' '), 'middle'));
          s.appendChild(text(cx, h - 6, words.slice(half).join(' '), 'middle'));
        } else s.appendChild(text(cx, h - 14, String(st.label || ''), 'middle'));
      });
      s.appendChild(svg('line', { x1: m.l, x2: w - m.r, y1: Math.round(y(0)) + 0.5, y2: Math.round(y(0)) + 0.5 }, { stroke: 'var(--outline)', 'stroke-width': '1' }));
      return s;
    });
  }

  // ---------------------------------------------------------------- donut
  function donut(el, opts) {
    return chart(el, opts, 'donut', function (o, w) {
      var slices = (Array.isArray(o.slices) ? o.slices : []).filter(function (s) { return s && fin(s.value) && s.value > 0; });
      var total = slices.reduce(function (a, s) { return a + s.value; }, 0);
      if (!slices.length || !(total > 0)) return null;
      var size = Math.min(o.size > 0 ? o.size : 180, w), R = size / 2, r0 = R * 0.66, cx = R, cy = R;
      var label = typeof o.label === 'string' && o.label ? o.label : 'Donut chart: ' + slices.map(function (s) { return s.label + ' ' + (s.value / total * 100).toFixed(1) + '%'; }).join(', ');
      var box = html('div', { display: 'flex', 'flex-wrap': 'wrap', 'align-items': 'center', gap: '12px 20px' }), s = frame(size, size, label), a0 = -Math.PI / 2;
      slices.forEach(function (sl, i) {
        var frac = sl.value / total, a1 = a0 + frac * Math.PI * 2, color = col(sl.color, i);
        if (frac > 0.9999) {
          s.appendChild(svg('circle', { cx: cx, cy: cy, r: (R + r0) / 2 }, { fill: 'none', stroke: color, 'stroke-width': String(R - r0) }));
        } else {
          var big = frac > 0.5 ? 1 : 0;
          function pt(a, rad) { return (cx + Math.cos(a) * rad).toFixed(2) + ' ' + (cy + Math.sin(a) * rad).toFixed(2); }
          s.appendChild(svg('path', { d: 'M' + pt(a0, R) + 'A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + pt(a1, R) + 'L' + pt(a1, r0) + 'A' + r0 + ' ' + r0 + ' 0 ' + big + ' 0 ' + pt(a0, r0) + 'Z' },
            { fill: color, stroke: 'var(--panel)', 'stroke-width': '1' }));
        }
        a0 = a1;
      });
      if (o.centerTitle) { var t1 = text(cx, cy - 6, String(o.centerTitle), 'middle'); t1.style.setProperty('font', '600 10px var(--ui)'); t1.style.setProperty('letter-spacing', '.4px'); s.appendChild(t1); }
      if (o.centerValue) { var t2 = text(cx, cy + 12, String(o.centerValue), 'middle', 'var(--text)'); t2.style.setProperty('font', '500 14px var(--mono)'); s.appendChild(t2); }
      var list = html('div', { display: 'grid', 'grid-template-columns': 'auto 1fr auto', gap: '4px 8px', 'align-items': 'center', font: '12px/16px var(--ui)', 'min-width': '140px', flex: '1' });
      slices.forEach(function (sl, i) {
        list.appendChild(html('span', { width: '8px', height: '8px', background: col(sl.color, i), display: 'inline-block' }));
        list.appendChild(html('span', { color: 'var(--text)' }, String(sl.label)));
        list.appendChild(html('span', { font: '12px var(--mono)', color: 'var(--dim)', 'text-align': 'right' }, (sl.value / total * 100).toFixed(1) + '%'));
      });
      box.appendChild(s); box.appendChild(list);
      return box;
    });
  }

  // ---------------------------------------------------------------- spark
  function spark(el, opts) {
    return chart(el, opts, 'spark', function (o) {
      var v = (Array.isArray(o.values) ? o.values : []).filter(fin);
      if (v.length < 2) return html('span');
      var w = o.width > 0 ? o.width : 80, h = o.height > 0 ? o.height : 20, r = range(v, 0.05);
      var up = v[v.length - 1] >= v[0], color = o.color ? col(o.color) : (up ? 'var(--up)' : 'var(--down)');
      var s = frame(w, h, 'Trend: ' + (up ? 'up' : 'down'));
      var d = v.map(function (y, i) { return (i ? 'L' : 'M') + (i / (v.length - 1) * (w - 2) + 1).toFixed(1) + ' ' + (1 + (r.hi - y) / (r.hi - r.lo) * (h - 2)).toFixed(1); }).join('');
      s.appendChild(svg('path', { d: d }, { fill: 'none', stroke: color, 'stroke-width': '1.2' }));
      return s;
    });
  }

  // ---------------------------------------------------------------- overlays
  function ema(cs, n) {
    var out = [], k = 2 / (n + 1), e = null;
    (Array.isArray(cs) ? cs : []).forEach(function (c, i) {
      if (!c || !fin(c.c)) return;
      e = e === null ? c.c : c.c * k + e * (1 - k);
      if (i >= n - 1) out.push({ t: c.t, y: e });
    });
    return out;
  }
  function vwap(cs) {
    var out = [], day = null, pv = 0, vol = 0;
    (Array.isArray(cs) ? cs : []).forEach(function (c) {
      if (!c || !fin(c.c)) return;
      var d = Math.floor(c.t / 86400000);
      if (d !== day) { day = d; pv = 0; vol = 0; }
      var v = c.v > 0 ? c.v : 0;
      pv += (c.h + c.l + c.c) / 3 * v; vol += v;
      if (vol > 0) out.push({ t: c.t, y: pv / vol });
    });
    return out;
  }

  window.HuatCharts = { line: line, candles: candles, bars: bars, waterfall: waterfall, donut: donut, spark: spark, ema: ema, vwap: vwap };
})();
