// The Portfolio page: what the paper account is worth, how it has done against a benchmark, what it holds, how far it
// is from its target mix, and the account's backup, restore and reset. Play money only.
(function () {
  'use strict';

  var U = window.HuatUI, M = window.HuatMarket, P = window.HuatPaper, C = window.HuatCharts, R = window.HuatPerf;
  if (!U || !M || !P || !C || !R) return;
  var el = U.el, F = U.fmt;
  function $(id) { return document.getElementById(id); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function pref(name, value) {
    try {
      if (value === undefined) return localStorage.getItem('huat.beta.portfolio.' + name);
      localStorage.setItem('huat.beta.portfolio.' + name, value);
    } catch (e) { /* preferences are optional */ }
    return null;
  }
  var CLS = { stock: 'Stock', etf: 'Fund', crypto: 'Crypto' };
  var COLORS = { stock: '--accent', etf: '--on-accent-box', crypto: '--blue', cash: '--dim' };
  var LABELS = { stock: 'Stocks', etf: 'Funds', crypto: 'Crypto', cash: 'Cash' };
  var RANGES = [{ id: '1d', label: '1D', ms: 86400000 }, { id: '1w', label: '1W', ms: 7 * 86400000 }, { id: '1m', label: '1M', ms: 30 * 86400000 }, { id: 'all', label: 'All', ms: 0 }];
  var COLS = [['sym', 'Asset'], ['cls', 'Class'], ['qty', 'Quantity'], ['avgCost', 'Avg cost'], ['price', 'Last'], ['value', 'Value'], ['weight', 'Weight'], ['dayPnl', 'Day'], ['pnl', 'Unrealised'], ['liq', 'Closed at'], ['', '']];

  var s = { quotes: {}, filter: 'all', sort: 'value', dir: -1, range: 'all', act: 'orders', history: null, stats: null, cells: {}, watched: null, donutAt: 0, line: null, donut: null, histTimer: null, showReb: false };
  var rangeTabs, filterTabs, actTabs;

  function mockQ(first) { return M.mock ? (first ? '?mock=1' : '&mock=1') : ''; }
  function tradeLink(sym, side, qty) { return 'trade?s=' + encodeURIComponent(sym) + (side ? '&side=' + side : '') + (qty ? '&qty=' + qty : '') + mockQ(false); }
  var X = window.HuatPerps && P.perps ? window.HuatPerps : null;      // the perps feed; without it perps are valued at their entry
  var pq = {};                                                         // the latest perp quotes, by coin
  function value() { return P.value(s.quotes, pq); }
  // Perp positions, under the holdings: the same account, counted in the figures at the top.
  function drawPerps(v) {
    var box = $('pf-perps'), pv = v.perps, st = P.perps ? P.perps.state() : null;
    if (!box || !pv || !st) return;
    var show = pv.rows.length > 0 || st.orders.length > 0 || st.fills.length > 0;
    box.hidden = !show;
    if (!show) { box.textContent = ''; return; }
    var help = P.perps.RULES.text, dash = String.fromCharCode(8211);
    function dpOf(sym) { var c = X ? X.find(sym) : null, i = M.find(sym); return Math.max(c ? c.priceDp : 2, i && i.cls === 'crypto' ? i.priceDp : 0); }
    var heads = [['Contract', ''], ['Side', ''], ['Size', ''], ['Leverage', help[1]], ['Entry', ''], ['Mark', help[5]], ['Liq. price', help[3]], ['Margin', help[2]], ['Result', ''], ['Funding', help[4]]];
    var table = el('table', { class: 'dk-table' },
      el('thead', null, el('tr', null, heads.map(function (h, k) { return el('th', { scope: 'col', class: k < 2 ? 'l' : '', text: h[0], title: h[1] || null }); }))),
      el('tbody', null, pv.rows.map(function (r) {
        return el('tr', null,
          el('td', { class: 'l' }, el('a', { class: 'dk-tk dk-link', href: 'trade?m=perps&s=' + encodeURIComponent(r.sym) + mockQ(false), text: r.sym, title: 'Open ' + r.sym + ' on the Trade page, in Perps mode' })),
          el('td', { class: 'l ' + (r.side === 'long' ? 'up' : 'down'), text: r.side === 'long' ? 'Long' : 'Short' }), el('td', { text: F.qty(Math.abs(r.qty)) }), el('td', { text: r.lev + 'x' }),
          el('td', { text: F.price(r.entry, dpOf(r.sym)) }), el('td', { text: r.stale ? dash : F.price(r.mark, dpOf(r.sym)) }), el('td', { class: 'down', text: F.price(r.liq, dpOf(r.sym)) }),
          el('td', { text: F.money(r.margin) }), el('td', { class: U.tone(r.pnl), text: r.stale ? dash : F.signed(r.pnl) + ' (' + F.pct(r.pnlPct) + ')' }),
          el('td', { class: r.funding > 0.004 ? 'down' : r.funding < -0.004 ? 'up' : '', text: F.money(r.funding), title: 'Funding paid so far. A figure below zero was received.' }));
      })));
    var sum = 'Margin set aside ' + F.money(pv.margin) + (pv.reserved ? ', held back for ' + st.orders.length + ' waiting order' + (st.orders.length === 1 ? '' : 's') + ' ' + F.money(pv.reserved) : '') +
      '. Closed positions so far: result ' + F.signed(pv.realized) + ', fees ' + F.money(pv.fees) + ', funding paid ' + F.money(pv.funding) + '. All of it is in the figures at the top; the line chart and the day figure count spot trades only.';
    box.replaceChildren(el('h3', { text: 'Perps' }), pv.rows.length ? table : el('p', { class: 'dk-empty', text: 'No open perp positions.' }), el('p', { class: 'note', text: sum }));
  }
  function watchPerps() {
    if (!X) return;
    var st = P.perps.state(), syms = Object.keys(st.positions).sort();
    if (syms.join(',') === s.pwatched) return;
    s.pwatched = syms.join(',');
    if (s.stopPerps) s.stopPerps();
    s.stopPerps = syms.length ? X.watch(syms, function (q) { pq[q.sym] = q; onQuote(null); }) : null;
  }
  function pdp(sym) { var i = M.find(sym); return i ? i.priceDp : 2; }

  // ---------------------------------------------------------------- figures at the top
  function drawKpis(v) {
    setText($('pf-nav'), F.money(v.nav));
    var day = $('pf-day');
    setText(day, F.signed(v.dayPnl) + ' (' + F.pct(v.dayPnlPct) + ') since 00:00 UTC');
    day.className = 's ' + U.tone(v.dayPnl);
    var pnl = $('pf-pnl');
    setText(pnl, F.signed(v.totalPnl) + ' (' + F.pct(v.totalPnlPct) + ')');
    pnl.className = 'v ' + U.tone(v.totalPnl);
    setText($('pf-pnl-split'), 'Unrealised ' + F.signed(v.unrealized) + ' · realised ' + F.signed(v.realized));
    setText($('pf-cash'), F.money(v.cash));
    setText($('pf-cash-split'), 'Buying power ' + F.money(v.buyingPower) + (v.reserved ? ' · ' + F.money(v.reserved) + ' set aside' : '') + ' · ' + F.num(v.byClass.cash.weight, 1) + '% of net worth');
    $('pf-cash').className = 'v' + (v.cash < 0 ? ' down' : '');
    var m = $('pf-margin');
    m.hidden = !v.margin;
    if (v.margin) {
      setText(m, (v.borrowed ? F.money(v.borrowed) + ' borrowed' : 'No money borrowed') + ' · ' + (v.shortValue ? F.money(v.shortValue) + ' short' : 'nothing short') +
        ' · positions ' + F.money(v.gross) + ', ' + F.num(v.leverage, 2) + ' times the net worth. Positions are closed for you if the net worth, now ' + F.money(v.nav) +
        ', falls below ' + F.money(v.closeBelow) + ' (25% of their size).');
      m.className = 'dk-margin-line' + (v.nav < v.closeBelow * 1.2 ? ' dk-near' : '');
    }
    $('pf-mix-note').hidden = !v.margin;
    var st = s.stats, ret = $('pf-ret');
    if (!st || st.ret === null) { setText(ret, F.pct(v.totalPnlPct)); setText($('pf-risk'), s.history ? '' : 'Working out the history.'); }
    else {
      setText(ret, F.pct(st.ret) + (st.benchRet === null ? '' : ' vs ' + F.pct(st.benchRet)));
      setText($('pf-risk'), 'Largest fall ' + F.pct(st.maxDrawdown) + ' · ' + (st.enough ? 'Sharpe ' + (st.sharpe === null ? '–' : F.num(st.sharpe, 2)) + ' · beta ' + (st.beta === null ? '–' : F.num(st.beta, 2)) : 'Sharpe and beta need 20 days of history'));
    }
    ret.className = 'v ' + U.tone(st && st.ret !== null ? st.ret : v.totalPnl);
  }

  // ---------------------------------------------------------------- performance line
  function drawLine() {
    var h = s.history, box = $('pf-chart'), a = P.account();
    var r = RANGES.filter(function (x) { return x.id === s.range; })[0] || RANGES[3];
    var pts = h ? h.points : [];
    if (r.ms && pts.length) { var from = pts[pts.length - 1].t - r.ms; pts = pts.filter(function (p) { return p.t >= from; }); }
    var series = [{ name: 'Account', color: '--accent', area: true, points: pts.map(function (p) { return { t: p.t, y: p.nav }; }) }];
    if (pts.some(function (p) { return typeof p.bench === 'number'; })) series.push({ name: (h && h.benchSym) || 'SPY', color: '--dim', dashed: true, points: pts.filter(function (p) { return typeof p.bench === 'number'; }).map(function (p) { return { t: p.t, y: p.bench }; }) });
    var opts = { series: !a.fills.length || pts.length < 2 ? [] : series, height: 260, baseline: r.ms ? undefined : a.startCash, yFormat: function (n) { return F.compactMoney(n); },
      label: 'The account\'s value over time against the benchmark', empty: !h ? 'Working out the history.' : !a.fills.length ? 'Your line starts with your first trade.' : 'Not enough history yet for a line.' };
    if (s.line) s.line.update(opts);
    else { box.textContent = ''; s.line = C.line(box, opts); }
    setText($('pf-chart-note'), h && a.fills.length ? ['Both lines start at the starting cash.'].concat(h.notes || []).join(' ') : '');
  }
  function loadHistory() {
    var a = P.account(), started = s.histRun = (s.histRun || 0) + 1;
    return R.history(a, { quotes: s.quotes, onProgress: function (done, total) { if (!s.history && total) setText($('pf-chart-note'), 'Loading price history: ' + done + ' of ' + total + '.'); } }).then(function (h) {
      if (started !== s.histRun) return;
      s.history = h; s.stats = R.stats(h);
      var age = h.to - h.from;
      Array.prototype.forEach.call($('pf-ranges').querySelectorAll('button'), function (b, k) { b.disabled = RANGES[k].ms > 0 && age < RANGES[k].ms; if (b.disabled) b.title = 'The account is younger than this.'; else b.removeAttribute('title'); });
      if (RANGES.some(function (x) { return x.id === s.range && x.ms > age; })) { s.range = 'all'; rangeTabs.set('all'); }
      drawLine(); drawKpis(value());
    }, function () {
      if (started !== s.histRun) return;
      s.history = { points: [], notes: [] }; s.stats = null;
      drawLine();
      setText($('pf-chart-note'), 'The history could not be worked out right now.');
    });
  }

  // ---------------------------------------------------------------- holdings
  function drawHoldings() {
    var v = value(), box = $('pf-holdings');
    var rows = v.rows.filter(function (r) { return s.filter === 'all' || r.cls === s.filter; });
    rows.sort(function (a, b) {
      var x = a[s.sort], y = b[s.sort];
      return (typeof x === 'string' ? (x < y ? -1 : x > y ? 1 : 0) : x - y) * s.dir || (a.sym < b.sym ? -1 : 1);
    });
    s.cells = {};
    box.textContent = '';
    if (!v.rows.length) { box.appendChild(el('p', { class: 'dk-empty', text: 'Nothing held yet. What you buy on the Trade page shows here.' })); return; }
    var head = el('tr', null, COLS.map(function (c, k) {
      if (!c[0]) return el('th', { scope: 'col' }, el('span', { class: 'sr', text: 'Links' }));
      var th = el('th', { scope: 'col', class: k < 2 ? 'l' : '', 'aria-sort': s.sort === c[0] ? (s.dir > 0 ? 'ascending' : 'descending') : null },
        el('button', { type: 'button', class: 'dk-sort', text: c[1], dataset: { sort: c[0] }, on: { click: function () {
          if (s.sort === c[0]) s.dir = -s.dir; else { s.sort = c[0]; s.dir = c[0] === 'sym' || c[0] === 'cls' ? 1 : -1; }
          drawHoldings();
        } } }));
      return th;
    }));
    var body = rows.map(function (r) {
      var c = s.cells[r.sym] = { price: el('td'), value: el('td'), weight: el('td'), bar: el('i'), day: el('td'), pnl: el('td'), liq: el('td') };
      c.weightText = el('span');
      c.weight.appendChild(c.weightText); c.weight.appendChild(el('span', { class: 'pf-w', 'aria-hidden': 'true' }, c.bar));
      return el('tr', { dataset: { sym: r.sym } },
        el('td', { class: 'l' }, el('a', { class: 'dk-tk', href: tradeLink(r.sym), text: r.sym }), ' ', el('span', { class: 'dim', text: r.name === r.sym ? '' : r.name }),
          r.short ? ' ' : null, r.short ? el('span', { class: 'tag dk-bad dk-short', text: 'Short', title: 'Sold without holding it. You gain when the price falls and lose when it rises.' }) : null),
        el('td', { class: 'l', text: CLS[r.cls] }), el('td', { text: F.qty(r.qty) }), el('td', { text: F.price(r.avgCost, pdp(r.sym)) }), c.price, c.value, c.weight, c.day, c.pnl, c.liq,
        el('td', null, el('a', { class: 'dk-link', href: tradeLink(r.sym), text: 'Trade' }), M.researchFile(r.sym) ? ' ' : null,
          M.researchFile(r.sym) ? el('a', { class: 'dk-link', href: 'research?s=' + encodeURIComponent(r.sym) + mockQ(false), text: 'Research' }) : null));
    });
    s.cashCells = { value: el('td'), weight: el('td') };
    s.totalCells = { value: el('td'), day: el('td'), pnl: el('td') };
    body.push(el('tr', null, el('td', { class: 'l', text: 'Cash' }), el('td', { class: 'l', text: 'Cash' }), el('td'), el('td'), el('td'), s.cashCells.value, s.cashCells.weight, el('td'), el('td'), el('td'), el('td')));
    body.push(el('tr', { class: 'dk-total' }, el('td', { class: 'l', text: 'Total' }), el('td'), el('td'), el('td'), el('td'), s.totalCells.value, el('td', { text: '100.0%' }), s.totalCells.day, s.totalCells.pnl, el('td'), el('td')));
    box.appendChild(el('table', { class: 'dk-table' }, el('thead', null, head), el('tbody', null, body)));
    fillHoldings(v);
  }
  function fillHoldings(v) {
    v.rows.forEach(function (r) {
      var c = s.cells[r.sym];
      if (!c) return;
      setText(c.price, r.stale ? 'no price' : F.price(r.price, pdp(r.sym)));
      c.price.title = r.stale ? 'There is no usable price right now, so this holding is counted at what it cost.' : '';
      setText(c.value, F.money(r.value));
      setText(c.weightText, F.num(r.weight, 1) + '%');
      c.bar.style.width = Math.max(0, Math.min(100, r.weight)).toFixed(1) + '%';
      setText(c.day, r.stale ? '–' : F.signed(r.dayPnl)); c.day.className = U.tone(r.dayPnl);
      setText(c.pnl, r.stale ? '–' : F.signed(r.pnl) + ' (' + F.pct(r.pnlPct) + ')'); c.pnl.className = U.tone(r.pnl);
      setText(c.liq, r.liq ? F.price(r.liq, pdp(r.sym)) : '–');
      c.liq.title = r.liq ? 'If ' + r.sym + (r.short ? ' rises' : ' falls') + ' to about this price and nothing else changes, positions are closed for you.' : 'Nothing is borrowed against this, or no price would close it.';
    });
    if (!s.cashCells) return;
    setText(s.cashCells.value, F.money(v.cash)); setText(s.cashCells.weight, F.num(v.byClass.cash.weight, 1) + '%');
    setText(s.totalCells.value, F.money(v.nav));
    setText(s.totalCells.day, F.signed(v.dayPnl)); s.totalCells.day.className = U.tone(v.dayPnl);
    setText(s.totalCells.pnl, F.signed(v.unrealized)); s.totalCells.pnl.className = U.tone(v.unrealized);
  }

  // ---------------------------------------------------------------- allocation, targets, rebalance
  function drawAllocation(v) {
    s.donutAt = Date.now();
    var slices = R.allocation(v).map(function (x) { return { label: LABELS[x.key] || x.label, value: x.value, color: COLORS[x.key] }; });
    var opts = { slices: slices, centerTitle: 'NET WORTH', centerValue: F.compactMoney(v.nav), size: 170, label: 'How the account is split between stocks, funds, crypto and cash', empty: 'Nothing to show yet.' };
    if (s.donut) s.donut.update(opts); else s.donut = C.donut($('pf-donut'), opts);
    var t = P.account().targets, bars = $('pf-bars');
    if (!bars.firstChild) {
      s.bars = {};
      ['stock', 'etf', 'crypto', 'cash'].forEach(function (k) {
        var b = s.bars[k] = { now: el('b'), target: el('span'), fill: el('i'), mark: el('b') };
        bars.appendChild(el('div', { class: 'dk-' + k }, el('div', { class: 'dk-bar-h' }, el('span', { text: LABELS[k] }), el('span', null, b.now, b.target)), el('div', { class: 'dk-bar', 'aria-hidden': 'true' }, b.fill, b.mark)));
      });
    }
    ['stock', 'etf', 'crypto', 'cash'].forEach(function (k) {
      var b = s.bars[k], w = v.byClass[k].weight;
      setText(b.now, F.num(w, 1) + '%'); setText(b.target, ' / ' + F.num(t[k], 0) + '% target');
      b.fill.style.width = Math.max(0, Math.min(100, w)).toFixed(1) + '%'; b.mark.style.left = Math.max(0, Math.min(100, t[k])) + '%';
    });
    drawRebalance(v);
  }
  function fillTargets() {
    var t = P.account().targets;
    ['stock', 'etf', 'crypto', 'cash'].forEach(function (k) { if (document.activeElement !== $('pf-t-' + k)) $('pf-t-' + k).value = String(t[k]); });
  }
  function drawRebalance(v) {
    var r = R.rebalance(v, P.account().targets, { sellable: function (sym) { return P.sellable(sym); } }), box = $('pf-reb');
    setText($('pf-drift'), r.maxDrift === null || r.maxDrift === undefined ? '' : 'Furthest from target: ' + F.num(Math.abs(r.maxDrift), 1) + ' percentage points.');
    box.hidden = !s.showReb;
    $('pf-reb-btn').setAttribute('aria-expanded', String(s.showReb));
    setText($('pf-reb-btn'), s.showReb ? 'Hide suggested trades' : 'Show suggested trades');
    if (!s.showReb) return;
    var key = JSON.stringify([r.trades, r.notes]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    if (r.trades.length) {
      box.appendChild(el('table', { class: 'dk-table' }, el('thead', null, el('tr', null, ['Side', 'Symbol', 'Quantity', 'Amount', ''].map(function (h, k) { return el('th', { scope: 'col', class: k < 2 ? 'l' : '', text: h }); }))),
        el('tbody', null, r.trades.map(function (t) {
          return el('tr', null, el('td', { class: 'l ' + (t.side === 'buy' ? 'up' : 'down'), text: t.side === 'buy' ? 'Buy' : 'Sell' }), el('td', { class: 'l dk-tk', text: t.sym }), el('td', { text: F.qty(t.qty) }), el('td', { text: F.money(Math.abs(t.dollars)) }),
            el('td', null, el('a', { class: 'dk-link', href: tradeLink(t.sym, t.side, t.qty), text: 'Open in Trade' })));
        }))));
    } else box.appendChild(el('p', { class: 'dk-empty', text: 'No trades to suggest: the account is close to its targets, or holds nothing to scale.' }));
    (r.notes || []).forEach(function (n) { box.appendChild(el('p', { class: 'note', text: n })); });
  }

  // ---------------------------------------------------------------- activity
  function drawActivity() {
    var a = P.account(), box = $('pf-activity'), open = a.orders.filter(function (o) { return o.status === 'open'; }), node;
    actTabs.setLabel('orders', 'Open orders (' + open.length + ')');
    function tbl(heads, rows, empty) {
      if (!rows.length) return el('p', { class: 'dk-empty', text: empty });
      return el('table', { class: 'dk-table' }, el('thead', null, el('tr', null, heads.map(function (h) { return el('th', { scope: 'col', class: /Time|Symbol|Side|Type|Lasts|How/.test(h) ? 'l' : '', text: h }); }))), el('tbody', null, rows));
    }
    if (s.act === 'orders') {
      node = tbl(['Time', 'Symbol', 'Side', 'Type', 'Quantity', 'Price', 'Lasts', ''], open.map(function (o) {
        return el('tr', null, el('td', { class: 'l', text: F.dateTime(o.placed) }), el('td', { class: 'l' }, el('a', { class: 'dk-tk', href: tradeLink(o.sym), text: o.sym })), el('td', { class: 'l ' + (o.side === 'buy' ? 'up' : 'down'), text: o.side === 'buy' ? 'Buy' : 'Sell' }),
          el('td', { class: 'l', text: o.type === 'stop' ? 'Stop' : 'Limit' }), el('td', { text: F.qty(o.qty) }), el('td', { text: F.price(o.type === 'stop' ? o.stop : o.limit, pdp(o.sym)) }), el('td', { class: 'l', text: o.tif === 'gtc' ? 'GTC' : 'Day' }),
          el('td', null, el('button', { type: 'button', class: 'dk-link down', text: 'Cancel', 'aria-label': 'Cancel the ' + o.side + ' order for ' + o.sym, dataset: { cancel: o.id }, on: { click: function () { var r = P.cancel(o.id); U.toast(r.ok ? 'Order cancelled.' : r.error, r.ok ? '' : 'bad'); } } })));
      }), 'No open orders.');
    } else {
      node = tbl(['Time', 'Symbol', 'Side', 'Quantity', 'Price', 'Amount', 'How'], a.fills.slice(-50).reverse().map(function (f) {
        return el('tr', null, el('td', { class: 'l', text: F.dateTime(f.time) }), el('td', { class: 'l' }, el('a', { class: 'dk-tk', href: tradeLink(f.sym), text: f.sym })), el('td', { class: 'l ' + (f.side === 'buy' ? 'up' : 'down'), text: f.side === 'buy' ? 'Buy' : 'Sell' }),
          el('td', { text: F.qty(f.qty) }), el('td', { text: F.price(f.price, pdp(f.sym)) }), el('td', { text: F.money(f.qty * f.price) }), el('td', { class: 'l', text: f.how === 'history' ? 'From price history' : 'Live' }));
      }), 'No fills yet.');
    }
    box.textContent = '';
    box.appendChild(node);
  }

  // ---------------------------------------------------------------- account: backup, restore, start again
  function say(id, text, kind) { var m = $(id); m.className = 'dk-msg' + (kind ? ' dk-' + kind : ''); m.textContent = text; }
  // ---- moving the account to another device: a transfer code, or a link that carries the code after "#" ----
  // The code is the backup text without spaces, compressed where the browser can, written with letters, digits, "-"
  // and "_". Nothing is stored or sent anywhere: the code is the account, and it is only ever read on the visitor's say.
  // A code is never applied by itself: what it holds is shown first, and the usual checks of a backup apply after that.
  var CODE = /^huat(\d{1,3})([pz])-([A-Za-z0-9_-]+)$/, MAX_CODE = 400000, MAX_PLAIN = 2000000, ONE_MESSAGE = 4096;
  function toB64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromB64(text) {
    var bin = atob(text.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function pipe(bytes, stream, cap) {   // through a compressor or back, never keeping more than cap bytes
    var w = stream.writable.getWriter(), r = stream.readable.getReader(), parts = [], size = 0;
    w.write(bytes).catch(function () {}); w.close().catch(function () {});
    function next() {
      return r.read().then(function (step) {
        if (step.done) { var out = new Uint8Array(size), at = 0; parts.forEach(function (x) { out.set(x, at); at += x.length; }); return out; }
        size += step.value.length;
        if (size > cap) { r.cancel().catch(function () {}); throw new Error('too large'); }
        parts.push(step.value);
        return next();
      });
    }
    return next();
  }
  function makeCode(plainOnly) {
    var bytes = new TextEncoder().encode(JSON.stringify(JSON.parse(P.exportText())));
    if (plainOnly || typeof CompressionStream !== 'function') return Promise.resolve('huat1p-' + toB64(bytes));
    return pipe(bytes, new CompressionStream('deflate-raw'), MAX_PLAIN).then(function (z) { return 'huat1z-' + toB64(z); }, function () { return 'huat1p-' + toB64(bytes); });
  }
  function isCode(text) { return /^\s*(https?:\/\/\S*#t=)?huat\d{1,3}[pz]-/.test(text); }
  // The backup text inside a code or link, and a short description of the account it holds.
  function readCode(text) {
    function no(why) { return Promise.reject(new Error(why)); }
    text = String(text).trim();
    if (text.length > MAX_CODE) return no('That code is too long to be a paper account.');
    var m = CODE.exec(text.indexOf('#t=') >= 0 ? text.slice(text.indexOf('#t=') + 3) : text);
    if (!m) return no('That is not a transfer code. It may have been cut short when it was copied.');
    if (Number(m[1]) !== 1) return no('That code was made by a newer version of this page. Reload this page and try again.');
    var bytes;
    try { bytes = fromB64(m[3]); } catch (e) { return no('That transfer code is damaged.'); }
    var plain;
    if (m[2] === 'p') plain = Promise.resolve(bytes);
    else if (typeof DecompressionStream !== 'function') return no('This browser cannot read a compressed code. Use "Download a backup" on the other device instead.');
    else plain = pipe(bytes, new DecompressionStream('deflate-raw'), MAX_PLAIN);
    return plain.then(function (out) {
      if (out.length > MAX_PLAIN) throw new Error('too large');
      var back = new TextDecoder('utf-8', { fatal: true }).decode(out), data = JSON.parse(back), a = data && data.account;
      if (!a || typeof a !== 'object') throw new Error('no account');
      var num = function (v) { return typeof v === 'number' && isFinite(v) ? v : 0; };
      var holdings = a.positions && typeof a.positions === 'object' ? Object.keys(a.positions).length : 0;
      var open = Array.isArray(a.orders) ? a.orders.filter(function (o) { return o && o.status === 'open'; }).length : 0;
      var made = num(data.exported) ? new Date(num(data.exported)).toUTCString().slice(5, 22) + ' UTC' : 'an unknown date';
      return { text: back, about: F.money(num(a.cash)) + ' in cash, ' + holdings + (holdings === 1 ? ' holding, ' : ' holdings, ') + open + (open === 1 ? ' open order' : ' open orders') + ', made on ' + made };
    }).catch(function (e) {
      throw new Error(/^That|^This/.test(e && e.message) ? e.message : e && e.message === 'too large' ? 'That code unpacks into more than a paper account can be.' : 'That transfer code is damaged.');
    });
  }
  function receive(text, msgId) {
    return readCode(text).then(function (got) {
      return U.confirm('Replace the paper account on this device with the one in the code? It holds ' + got.about + '. The account that is here now will be gone.', { ok: 'Replace', danger: true }).then(function (yes) {
        if (!yes) { say(msgId, 'Nothing was changed.', ''); return false; }
        var r = P.importText(got.text);
        say(msgId, r.ok ? 'The account was moved to this device.' : r.error, r.ok ? 'good' : 'bad');
        if (r.ok) { $('pf-paste').value = ''; U.toast('The account was moved to this device.', 'ok'); }
        return r.ok;
      });
    }, function (e) { say(msgId, e.message, 'bad'); return false; });
  }
  function copyOut(text, done) {
    (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { U.toast(done, 'ok'); }, function () {
      $('pf-paste').value = text; $('pf-paste').closest('details').open = true; $('pf-paste').select();
      U.toast('Copying was not allowed. It is in the box under "Restore from a backup": copy it from there.', '');
    });
  }
  function wireMove() {
    function give(link) {
      makeCode(false).then(function (code) {
        var out = link ? location.origin + location.pathname + '#t=' + code : code;
        say('pf-move-msg', out.length > ONE_MESSAGE ? 'This account makes a long ' + (link ? 'link' : 'code') + ' (' + F.num(out.length) + ' characters). Some chat apps cut a message at 4,096 characters: if it does not arrive whole, send the file from "Download a backup" instead.' : 'Whoever has the ' + (link ? 'link' : 'code') + ' has a copy of this account.', out.length > ONE_MESSAGE ? 'bad' : '');
        copyOut(out, link ? 'Link copied.' : 'Transfer code copied.');
      });
    }
    $('pf-tcode').addEventListener('click', function () { give(false); });
    $('pf-tlink').addEventListener('click', function () { give(true); });
    var hash = location.hash || '';
    if (hash.indexOf('#t=') === 0) {   // a link from another device: take the code out of the address, then ask
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* the address is a nicety */ }
      receive(hash.slice(3), 'pf-move-msg');
    }
  }
  window.__transfer = { make: makeCode, read: readCode, receive: receive };
  function restore(text) {
    if (isCode(text)) { receive(text, 'pf-restore-msg'); return; }
    U.confirm('Replace the paper account in this browser with the one in the backup?', { ok: 'Restore', danger: true }).then(function (yes) {
      if (!yes) return;
      var r = P.importText(text);
      say('pf-restore-msg', r.ok ? 'The backup was restored.' : r.error, r.ok ? 'good' : 'bad');
      if (r.ok) { $('pf-paste').value = ''; $('pf-file').value = ''; U.toast('The backup was restored.', 'ok'); }
    });
  }
  function wireAccount() {
    wireMove();
    $('pf-backup').addEventListener('click', function () {
      try {
        var url = URL.createObjectURL(new Blob([P.exportText()], { type: 'application/json' }));
        var a = el('a', { href: '#', download: 'huat-paper-account-' + new Date().toISOString().slice(0, 10) + '.json' });
        a.href = url; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
      } catch (e) { U.toast('The backup could not be downloaded. Use "Copy backup text" instead.', 'bad'); }
    });
    $('pf-copy').addEventListener('click', function () {
      var text = P.exportText();
      (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { U.toast('Backup text copied.', 'ok'); }, function () {
        $('pf-paste').value = text; $('pf-paste').closest('details').open = true; $('pf-paste').select();
        U.toast('Copying was not allowed. The text is in the box under "Restore from a backup": copy it from there.', '');
      });
    });
    $('pf-restore').addEventListener('click', function () {
      var file = $('pf-file').files && $('pf-file').files[0], pasted = $('pf-paste').value;
      if (pasted.trim()) { restore(pasted); return; }
      if (!file) { say('pf-restore-msg', 'Choose a backup file or paste the backup text first.', 'bad'); return; }
      if (file.size > 2000000) { say('pf-restore-msg', 'That file is too large to be a paper account backup.', 'bad'); return; }
      var rd = new FileReader();
      rd.onload = function () { restore(String(rd.result)); };
      rd.onerror = function () { say('pf-restore-msg', 'The file could not be read.', 'bad'); };
      rd.readAsText(file);
    });
    $('pf-reset').addEventListener('click', function () {
      var cash = parseInt($('pf-start-cash').value, 10);
      if ([10000, 100000, 1000000].indexOf(cash) < 0) cash = 100000;
      U.confirm('Start again with ' + F.money(cash, 0) + '? The current paper account, with its holdings and history, is wiped. This cannot be undone.', { ok: 'Start again', danger: true }).then(function (yes) {
        if (yes) { P.reset(cash); U.toast('A new paper account was started.', 'ok'); }
      });
    });
    $('pf-targets').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var t = {};
      ['stock', 'etf', 'crypto', 'cash'].forEach(function (k) { var v = $('pf-t-' + k).value.trim(); t[k] = /^\d{1,3}(\.\d{1,2})?$/.test(v) ? parseFloat(v) : NaN; });
      var sum = t.stock + t.etf + t.crypto + t.cash;
      var r = P.setTargets(t);
      say('pf-t-msg', r.ok ? 'Targets saved.' : isFinite(sum) ? 'The four targets add up to ' + F.num(sum, 2) + '. They must add up to 100.' : 'Each target must be a number from 0 to 100.', r.ok ? 'good' : 'bad');
    });
    $('pf-reb-btn').addEventListener('click', function () { s.showReb = !s.showReb; drawRebalance(value()); });
  }

  // ---------------------------------------------------------------- putting it together
  function onQuote(q) {
    if (q) s.quotes[q.sym] = q;
    if (s.tick) return;
    s.tick = setTimeout(function () {         // several quotes arrive together: one redraw for all of them
      s.tick = null;
      var v = value();
      drawKpis(v); fillHoldings(v); drawPerps(v);
      if (Date.now() - s.donutAt > 5000) drawAllocation(v);
    }, 50);
  }
  function watch() {
    var syms = Object.keys(P.account().positions).sort();
    if (syms.join(',') === s.watched) return;
    s.watched = syms.join(',');
    if (s.stopWatch) s.stopWatch();
    s.stopWatch = syms.length ? M.watch(syms, onQuote) : null;
  }
  function drawAll() {
    var a = P.account(), v = value(), isNew = !a.fills.length && !a.orders.length && !a.base && !(P.perps && P.perps.state().fills.length);
    $('pf-first').hidden = !isNew;
    setText($('pf-first-cash'), F.money(a.startCash, 0));
    $('pf-unsaved').hidden = P.persistent;
    $('pf-token-note').hidden = !v.rows.some(function (r) { return r.cls !== 'crypto'; });
    drawKpis(v); drawHoldings(); drawPerps(v); drawAllocation(v); drawActivity(); fillTargets(); drawLine();
  }
  function start() {
    U.sourceTag($('pf-src'));
    P.RULES.text.forEach(function (t) { $('pf-rules').appendChild(el('li', { text: t })); });
    $('pf-first-link').setAttribute('href', 'trade' + mockQ(true));
    var saved = pref('range');
    s.range = RANGES.some(function (r) { return r.id === saved; }) ? saved : 'all';
    rangeTabs = U.tabs($('pf-ranges'), RANGES, { value: s.range, label: 'Time range', onChange: function (id) { s.range = id; pref('range', id); drawLine(); } });
    filterTabs = U.tabs($('pf-filters'), [{ id: 'all', label: 'All' }, { id: 'stock', label: 'Stocks' }, { id: 'etf', label: 'Funds' }, { id: 'crypto', label: 'Crypto' }], { value: 'all', label: 'Show', onChange: function (id) { s.filter = id; drawHoldings(); } });
    actTabs = U.tabs($('pf-act-tabs'), [{ id: 'orders', label: 'Open orders' }, { id: 'fills', label: 'Latest fills' }], { value: 'orders', label: 'Activity', onChange: function (id) { s.act = id; drawActivity(); } });
    wireAccount();
    P.on(function (account, ev) {
      if (ev.type === 'fill' && ev.fill.how === 'history') U.toast((ev.fill.side === 'buy' ? 'Bought ' : 'Sold ') + F.qty(ev.fill.qty) + ' ' + ev.fill.sym + ' at ' + F.money(ev.fill.price, pdp(ev.fill.sym)) + ' (from price history).', 'ok');
      if (ev.type === 'reset' && ev.note) U.toast(ev.note, 'bad');
      if (ev.type === 'perp' && ev.kind === 'note') U.toast(ev.text, ev.text.indexOf('Liquidated') === 0 ? 'bad' : '');
      if (ev.type === 'closeout') U.toast('Positions were closed for you: the account was worth less than 25% of their size. "How this works" explains the rule.', 'bad');
      watch(); watchPerps(); drawAll();
      if (ev.type !== 'targets' && ev.type !== 'order' && ev.type !== 'cancel') {
        clearTimeout(s.histTimer);
        s.histTimer = setTimeout(loadHistory, 300);
      }
    });
    drawAll();
    P.attach();
    if (X) P.perps.attach(X);
    watch(); watchPerps();
    var held = Object.keys(P.account().positions);
    var first = held.length ? M.quotes(held).then(function (qs) { Object.keys(qs).forEach(function (k) { s.quotes[k] = qs[k]; }); drawAll(); }, function () { /* the watch keeps trying */ }) : Promise.resolve();
    first.then(function () { document.documentElement.dataset.ready = '1'; return loadHistory(); }).then(function () { document.documentElement.dataset.history = '1'; });
  }

  M.ready.then(start).catch(function () { document.documentElement.dataset.ready = '1'; });
})();
