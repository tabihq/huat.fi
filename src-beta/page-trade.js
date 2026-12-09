// The Trade page: one instrument with its chart, order book and trades, and a ticket that places paper orders.
// Play money only. Everything is built on HuatMarket (prices), HuatPaper (the account), HuatCharts and HuatUI.
(function () {
  'use strict';

  var U = window.HuatUI, M = window.HuatMarket, P = window.HuatPaper, C = window.HuatCharts;
  if (!U || !M || !P || !C) return;
  var el = U.el, F = U.fmt;
  function $(id) { return document.getElementById(id); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function pref(name, value) {
    try {
      if (value === undefined) return localStorage.getItem('huat.beta.trade.' + name);
      localStorage.setItem('huat.beta.trade.' + name, value);
    } catch (e) { /* preferences are optional */ }
    return null;
  }
  // Spot or Perps: the address decides (m=perps, m=spot); without it, a plain visit opens the mode used last, and a link
  // to a name (s=NVDA) opens Spot. In Perps mode page-perps.js fills the page and this script leaves it alone.
  var search = String(location.search), asked = /(^|[?&])m=perps(&|$)/.test(search) ? 'perps' : /(^|[?&])m=spot(&|$)/.test(search) ? 'spot' : '';
  var mode = asked || (!/(^|[?&])s=/.test(search) && pref('mode') === 'perps' ? 'perps' : 'spot');
  if (mode === 'perps' && !(window.HuatPerps && P.perps)) mode = 'spot';
  window.HuatTradeMode = mode;
  if (mode === 'perps') return;
  var CLS = { stock: 'Stock', etf: 'Fund', crypto: 'Crypto' };
  var SIZES = [{ id: '1', label: '1M' }, { id: '5', label: '5M' }, { id: '15', label: '15M' }, { id: '60', label: '1H' }, { id: '1440', label: '1D' }];
  var TIF_HELP = { day: 'Day: ends at 16:00 New York time (00:00 UTC for crypto) if it has not filled.', gtc: 'Good till cancelled: stays until it fills or you cancel it.', ioc: 'Immediate or cancel: fills at once or not at all.' };

  var params = U.params();
  var s = { sym: '', inst: null, quotes: {}, side: params.side || 'buy', type: params.type || 'market', tif: params.tif || 'day',
    size: 60, candles: [], chart: null, chartAt: 0, stops: [], tab: 'orders', busy: false, book: null, tape: [], ready: false };
  var typeTabs, tifTabs, sizeTabs, blotTabs, picker;

  function link(page, sym) { return page + '?s=' + encodeURIComponent(sym) + (M.mock ? '&mock=1' : ''); }
  function quote() { return s.quotes[s.sym] || null; }
  function dp() { return s.inst ? s.inst.priceDp : 2; }
  function qdp() { return s.inst ? Math.min(6, s.inst.qtyDp) : 6; }
  function readNum(input) {
    var v = input.value.replace(/[,\s]/g, '');
    return /^(\d+\.?\d*|\.\d+)$/.test(v) ? parseFloat(v) : (v === '' ? null : NaN);
  }
  function unitWord() { return s.inst && s.inst.cls === 'crypto' ? s.sym : 'shares'; }

  // ---------------------------------------------------------------- banner
  function drawBanner() {
    var i = s.inst, q = quote();
    setText($('tr-sym'), i.sym);
    setText($('tr-cls'), CLS[i.cls] || '');
    setText($('tr-name'), i.name + (i.sector && i.cls !== 'crypto' ? ' · ' + i.sector : ''));
    $('tr-token').hidden = i.cls === 'crypto';
    var note = $('tr-token-note');
    note.hidden = i.cls === 'crypto';
    setText(note, i.cls === 'crypto' ? '' : 'The ' + i.sym + ' price here is for a token traded on Kraken that follows the ' + i.name + ' share price. It is Kraken\'s price for the token, not the official stock exchange price, and the two can differ, most of all when the US market is closed.');
    var res = $('tr-research'), file = M.researchFile(i.sym);
    res.hidden = !file;
    if (file) res.setAttribute('href', link('research', i.sym));
    setText($('tr-unit'), unitWord());
    if (!q) { setText($('tr-last'), '–'); setText($('tr-chg'), ''); setText($('tr-bid'), '–'); setText($('tr-ask'), '–'); setText($('tr-vol'), '–'); $('tr-closed').hidden = true; return; }
    var last = $('tr-last'), before = last.textContent;
    setText(last, F.price(q.last, dp()));
    if (before !== last.textContent && before !== '–' && s.lastShown) U.flash(last, q.last - s.lastShown);
    s.lastShown = q.last;
    var chg = $('tr-chg');
    setText(chg, q.change === null ? '' : F.signed(q.change, dp()) + ' (' + F.pct(q.changePct) + ') ' + q.refLabel);
    chg.className = 'dk-chg ' + U.tone(q.change);
    setText($('tr-bid'), q.bid ? F.price(q.bid, dp()) + ' × ' + F.qty(q.bidSize) : '–');
    setText($('tr-ask'), q.ask ? F.price(q.ask, dp()) + ' × ' + F.qty(q.askSize) : '–');
    setText($('tr-vol'), q.vol ? F.compact(q.vol) : '–');
    var closed = $('tr-closed');
    closed.hidden = q.tradable !== false;
    closed.title = q.why || '';
    setText(closed, 'Market closed');
  }

  // ---------------------------------------------------------------- chart
  function markers() {
    var a = P.account(), out = [];
    a.orders.forEach(function (o) {
      if (o.status !== 'open' || o.sym !== s.sym) return;
      out.push({ y: o.type === 'stop' ? o.stop : o.limit, label: (o.type === 'stop' ? 'Stop ' : 'Limit ') + o.side + ' ' + F.qty(o.qty), color: o.side === 'buy' ? '--up' : '--down', dashed: true });
    });
    var p = a.positions[s.sym];
    if (p) out.push({ y: p.cost / p.qty, label: 'Average cost', color: '--accent', dashed: false });
    return out;
  }
  function drawChart() {
    s.chartAt = Date.now();
    var opts = { candles: s.candles, priceDp: dp(), lines: markers(), height: 340, label: 'Price candles for ' + s.sym,
      overlays: [{ name: 'EMA 20', color: '--accent', points: C.ema(s.candles, 20) }, { name: 'VWAP', color: '--blue', points: C.vwap(s.candles) }],
      empty: s.chartError || 'No price history for ' + s.sym + ' at this candle size.' };
    if (s.chart) s.chart.update(opts);
    else { $('tr-chart').textContent = ''; s.chart = C.candles($('tr-chart'), opts); }
  }
  function loadCandles() {
    var sym = s.sym, size = s.size;
    return M.candles(sym, size).then(function (list) {
      if (sym !== s.sym || size !== s.size) return;
      s.candles = list; s.chartError = '';
      drawChart();
    }, function (e) {
      if (sym !== s.sym || size !== s.size) return;
      s.candles = []; s.chartError = e && e.message ? e.message : 'The price history could not be loaded.';
      drawChart();
    });
  }
  // The live price moves the last candle, and starts a new one when its time has come.
  function liveCandle(q) {
    if (!q.last || !s.candles.length) return;
    var span = s.size * 60000, last = s.candles[s.candles.length - 1], t = Math.floor(q.time / span) * span;
    if (t > last.t) s.candles.push({ t: t, o: last.c, h: Math.max(last.c, q.last), l: Math.min(last.c, q.last), c: q.last, v: 0 });
    else { last.c = q.last; if (q.last > last.h) last.h = q.last; if (q.last < last.l) last.l = q.last; }
    if (s.candles.length > 720) s.candles.shift();
    if (Date.now() - s.chartAt >= 1000) drawChart();
  }

  // ---------------------------------------------------------------- order book and trades
  // The book shows both sides, or only the bids or only the asks (kept in this browser). In a panel whose size the
  // visitor set it shows as many price levels as fit, and asks the market for a deeper book only when it needs one.
  var DEPTHS = [10, 25, 100], SIDES = { both: 1, bids: 1, asks: 1 };
  function bookSide() { var v = pref('book'); return SIDES[v] ? v : 'both'; }
  function bookRoom() {   // price levels to show on each side that is shown
    var box = $('tr-book'), both = bookSide() === 'both';
    if (!box.closest('.lay-on')) return both ? 10 : 20;
    var one = s.bookRows && (s.bookRows.asks[0] || s.bookRows.bids[0]), rowH = (one && one.offsetHeight) || 18;
    var fixed = 14 + (s.spreadRow ? s.spreadRow.offsetHeight : 22) + (box.firstChild && box.firstChild.offsetHeight ? box.firstChild.offsetHeight : 22);
    var n = Math.floor((box.parentNode.clientHeight - fixed) / rowH);
    return Math.max(3, Math.min(100, both ? Math.floor(n / 2) : n));
  }
  function watchBookAt(depth) {
    if (s.bookStop) s.bookStop();
    var mine = s.sym;
    s.bookDepth = depth;
    s.bookStop = M.watchBook(mine, depth, function (b) { if (s.sym === mine) drawBook(b); });
  }
  function drawSide() {
    var side = bookSide();
    Array.prototype.forEach.call($('tr-book-side').querySelectorAll('button[data-side]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-side') === side)); });
  }
  function buildBook(n) {
    var box = $('tr-book'), side = bookSide();
    box.textContent = '';
    box.appendChild(el('div', { class: 'dk-book-h' }, el('span', { text: 'Price' }), el('span', { text: 'Size' }), el('span', { text: 'Total' })));
    s.bookRows = { asks: [], bids: [] };
    s.bookN = n; s.bookShown = side;
    function row(kind) {
      var r = el('button', { type: 'button', class: 'dk-lv dk-' + kind, title: 'Use this price as the limit', on: { click: function () { if (r.dataset.price) usePrice(parseFloat(r.dataset.price)); } } },
        el('span'), el('span'), el('span'));
      return r;
    }
    var k;
    if (side !== 'bids') for (k = 0; k < n; k++) { var a = row('ask'); s.bookRows.asks.unshift(a); }
    s.bookRows.asks.slice().reverse().forEach(function (r) { box.appendChild(r); });      // highest ask on top, lowest next to the spread
    s.spreadRow = el('div', { class: 'dk-spread' }, el('span', { text: 'Spread' }), el('span', { text: '–' }));
    box.appendChild(s.spreadRow);
    if (side !== 'asks') for (k = 0; k < n; k++) { var b = row('bid'); s.bookRows.bids.push(b); box.appendChild(b); }
    s.bookNote = el('p', { class: 'dk-empty', hidden: true });
    box.appendChild(s.bookNote);
  }
  // Price step of the rows: levels are merged into steps of the chosen size. Bids round down and asks round up, so a
  // merged row never promises a better price than the book holds. The step is kept per instrument in this browser.
  function bookSteps(price) {   // the pair's own tick, then tens of it, while a step is small against the price and at most 1000
    var tick = Math.pow(10, -dp()), out = [tick];
    for (var st = tick * 10; st <= 1000.0001 && st <= price * 0.02; st *= 10) out.push(st);
    return out.map(function (x) { return Number(x.toPrecision(6)); });
  }
  function bookStep() {
    var v = parseFloat(pref('step.' + s.sym)), tick = Math.pow(10, -dp());
    return v > tick * 1.5 && v <= 1000 ? v : 0;   // 0: the book as it comes
  }
  function grouped(levels, step, up) {
    if (!step) return levels;
    var out = [], last = null;
    levels.forEach(function (lv) {
      var q = lv.price / step, price = Number(((up ? Math.ceil(q - 1e-9) : Math.floor(q + 1e-9)) * step).toFixed(dp()));
      if (last && last.price === price) last.size += lv.size; else { last = { price: price, size: lv.size }; out.push(last); }
    });
    return out;
  }
  function drawSteps(price) {
    var sel = $('tr-book-step'), steps = bookSteps(price), now = bookStep(), key = s.sym + ':' + steps.join(',');
    if (steps.indexOf(now) < 0) now = steps[0];
    if (sel.getAttribute('data-for') !== key) {
      sel.setAttribute('data-for', key);
      sel.replaceChildren.apply(sel, steps.map(function (st) { return el('option', { value: String(st), text: F.price(st, st < 1 ? dp() : 0) }); }));
    }
    sel.value = String(now);
    sel.hidden = steps.length < 2;
    return now === steps[0] ? 0 : now;
  }
  window.__tradeBook = { grouped: function (levels, step, up, places) { var keep = s.inst; s.inst = { priceDp: places }; try { return grouped(levels, step, up); } finally { s.inst = keep; } } };
  var bookTimer = 0;
  function bookAgain() {   // the panel changed size, or the side was switched
    clearTimeout(bookTimer);
    bookTimer = setTimeout(function () { if (s.lastBook && s.lastBook.sym === s.sym) drawBook(s.lastBook); }, 120);
  }
  $('tr-book-side').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-side]');
    if (!b) return;
    pref('book', b.getAttribute('data-side')); drawSide();
    if (s.lastBook) drawBook(s.lastBook);
  });
  $('tr-book-step').addEventListener('change', function () { pref('step.' + s.sym, $('tr-book-step').value); if (s.lastBook) drawBook(s.lastBook); });
  window.addEventListener('resize', bookAgain);
  drawSide();
  function drawBook(b) {
    s.lastBook = b;
    var n = bookRoom();
    if (!s.bookRows || n !== s.bookN || s.bookShown !== bookSide()) buildBook(n);
    var top = (b.bids[0] || b.asks[0] || {}).price || 0, step = top ? drawSteps(top) : 0;
    var g = { bids: grouped(b.bids, step, false), asks: grouped(b.asks, step, true) };
    var need = step ? 500 : DEPTHS.filter(function (d) { return d >= n; })[0] || 100;   // merged rows need the deepest book
    if (need !== s.bookDepth && s.bookStop) watchBookAt(need);
    var max = 0, sums = { asks: [], bids: [] };
    ['asks', 'bids'].forEach(function (side) {
      var sum = 0;
      g[side].slice(0, n).forEach(function (lv) { sum += lv.size; sums[side].push(sum); });
      if (sum > max && s.bookRows[side].length) max = sum;
    });
    ['asks', 'bids'].forEach(function (side) {
      s.bookRows[side].forEach(function (r, k) {
        var lv = g[side][k];
        r.hidden = !lv;
        if (!lv) { r.dataset.price = ''; return; }
        r.dataset.price = String(lv.price);
        setText(r.children[0], F.price(lv.price, dp()));
        setText(r.children[1], F.qty(Math.round(lv.size * 10000) / 10000));
        setText(r.children[2], F.qty(Math.round(sums[side][k] * 1000) / 1000));
        r.style.setProperty('--dk-fill', (max ? sums[side][k] / max * 100 : 0).toFixed(1) + '%');
      });
    });
    var bid = b.bids[0], ask = b.asks[0];
    setText(s.spreadRow.children[1], bid && ask ? F.price(ask.price - bid.price, dp()) + ' (' + ((ask.price - bid.price) / ask.price * 100).toFixed(2) + '%)' : '–');
    s.bookNote.hidden = !!(bid || ask);
    setText(s.bookNote, bid || ask ? '' : 'No bids or asks right now.');
  }
  function drawTape() {
    var body = $('tr-tape');
    body.textContent = '';
    if (!s.tape.length) { body.appendChild(el('tr', null, el('td', { colspan: 3, class: 'dk-empty', text: 'No trades yet today.' }))); return; }
    s.tape.forEach(function (t) {
      body.appendChild(el('tr', null, el('td', { class: 'l', text: F.time(t.time) }), el('td', { class: t.side === 'buy' ? 'up' : 'down', text: F.price(t.price, dp()) }), el('td', { text: F.qty(Math.round(t.size * 10000) / 10000) })));
    });
  }

  // ---------------------------------------------------------------- blotter
  function symButton(sym) { return el('button', { type: 'button', class: 'dk-tk dk-link', text: sym, title: 'Show ' + sym, on: { click: function () { show(sym, true); } } }); }
  function table(heads, rows, empty) {
    if (!rows.length) return el('p', { class: 'dk-empty', text: empty });
    return el('table', { class: 'dk-table' },
      el('thead', null, el('tr', null, heads.map(function (h, k) { return el('th', { scope: 'col', class: k < 2 || h === 'Side' || h === 'Type' || h === 'Lasts' || h === 'How' ? 'l' : '', text: h }); }))),
      el('tbody', null, rows));
  }
  function drawBlotter() {
    var a = P.account(), box = $('tr-blotter'), open = a.orders.filter(function (o) { return o.status === 'open'; });
    var held = Object.keys(a.positions).sort();
    blotTabs.setLabel('orders', 'Open orders (' + open.length + ')');
    blotTabs.setLabel('positions', 'Positions (' + held.length + ')');
    var node;
    s.posCells = {};
    if (s.tab === 'orders') {
      node = table(['Time', 'Symbol', 'Side', 'Type', 'Quantity', 'Price', 'Lasts', ''], open.map(function (o) {
        var i = M.find(o.sym);
        return el('tr', null, el('td', { class: 'l', text: F.time(o.placed) }), el('td', { class: 'l' }, symButton(o.sym)), el('td', { class: 'l ' + (o.side === 'buy' ? 'up' : 'down'), text: o.side === 'buy' ? 'Buy' : 'Sell' }),
          el('td', { class: 'l', text: o.type === 'stop' ? 'Stop' : 'Limit' }), el('td', { text: F.qty(o.qty) }), el('td', { text: F.price(o.type === 'stop' ? o.stop : o.limit, i ? i.priceDp : 2) }),
          el('td', { class: 'l', text: o.tif === 'gtc' ? 'GTC' : 'Day', title: o.expires ? 'Ends ' + F.dateTime(o.expires) : 'Until cancelled' }),
          el('td', null, el('button', { type: 'button', class: 'dk-link down', text: 'Cancel', 'aria-label': 'Cancel the ' + o.side + ' order for ' + o.sym, dataset: { cancel: o.id },
            on: { click: function () { var r = P.cancel(o.id); U.toast(r.ok ? 'Order cancelled.' : r.error, r.ok ? '' : 'bad'); } } })));
      }), 'No open orders. A limit or stop order that is waiting shows here.');
    } else if (s.tab === 'positions') {
      node = table(['Symbol', 'Quantity', 'Avg cost', 'Last', 'Value', 'Profit', 'Profit %', 'Closed at'], held.map(function (sym) {
        var cells = s.posCells[sym] = { last: el('td'), value: el('td'), pnl: el('td'), pct: el('td'), liq: el('td') }, i = M.find(sym), p = a.positions[sym];
        return el('tr', null, el('td', { class: 'l' }, symButton(sym), p.qty < 0 ? ' ' : null, p.qty < 0 ? el('span', { class: 'tag dk-bad dk-short', text: 'Short', title: 'Sold without holding it. You gain when the price falls and lose when it rises.' }) : null),
          el('td', { text: F.qty(p.qty) }), el('td', { text: F.price(p.cost / Math.abs(p.qty), i ? i.priceDp : 2) }), cells.last, cells.value, cells.pnl, cells.pct, cells.liq);
      }), 'No positions yet. Buy something with the ticket and it shows here.');
    } else {
      node = table(['Time', 'Symbol', 'Side', 'Quantity', 'Price', 'Amount', 'How'], a.fills.slice(-50).reverse().map(function (f) {
        var i = M.find(f.sym);
        return el('tr', null, el('td', { class: 'l', text: F.dateTime(f.time) }), el('td', { class: 'l' }, symButton(f.sym)), el('td', { class: 'l ' + (f.side === 'buy' ? 'up' : 'down'), text: f.side === 'buy' ? 'Buy' : 'Sell' }),
          el('td', { text: F.qty(f.qty) }), el('td', { text: F.price(f.price, i ? i.priceDp : 2) }), el('td', { text: F.money(f.qty * f.price) }),
          el('td', { class: 'l', text: f.how === 'history' ? 'From price history' : 'Live', title: f.how === 'history' ? 'Matched afterwards from price candles, for a time when no page was open.' : 'Matched against a live quote.' }));
      }), 'No fills yet. Every simulated fill is listed here.');
    }
    box.textContent = '';
    box.appendChild(node);
    drawPositions();
  }
  function drawPositions() {
    var v = P.value(s.quotes);
    var day = $('tr-day');
    setText(day, 'Day ' + F.signed(v.dayPnl) + ' (' + F.pct(v.dayPnlPct) + ')');
    day.className = U.tone(v.dayPnl) || 'dim';
    // what is borrowed and where the account is closed, shown on the ticket while it applies
    $('tr-margin').hidden = !v.margin;
    if (v.margin) {
      setText($('tr-nav'), F.money(v.nav));
      setText($('tr-borrowed'), v.borrowed ? F.money(v.borrowed) : 'Nothing');
      setText($('tr-short'), v.shortValue ? F.money(v.shortValue) : 'None');
      setText($('tr-close'), F.money(v.closeBelow) + ' account value');
      $('tr-close').className = v.nav < v.closeBelow * 1.2 ? 'down' : '';
    }
    if (s.tab !== 'positions') return;
    v.rows.forEach(function (r) {
      var c = s.posCells[r.sym], i = M.find(r.sym);
      if (!c) return;
      setText(c.last, r.stale ? '–' : F.price(r.price, i ? i.priceDp : 2));
      setText(c.value, F.money(r.value));
      setText(c.pnl, r.stale ? '–' : F.signed(r.pnl)); c.pnl.className = U.tone(r.pnl);
      setText(c.pct, r.stale ? '–' : F.pct(r.pnlPct)); c.pct.className = U.tone(r.pnl);
      setText(c.liq, r.liq ? F.price(r.liq, i ? i.priceDp : 2) : '–');
      c.liq.title = r.liq ? 'If ' + r.sym + (r.short ? ' rises' : ' falls') + ' to about this price and nothing else changes, positions are closed for you.' : 'Nothing is borrowed against this, or no price would close it.';
    });
  }

  // ---------------------------------------------------------------- ticket
  function draft() {
    var price = readNum($('tr-price'));
    return { sym: s.sym, side: s.side, type: s.type, qty: readNum($('tr-qty')), limit: s.type === 'limit' ? price : null, stop: s.type === 'stop' ? price : null, tif: s.type === 'market' ? 'day' : s.tif };
  }
  function priceForMax() {
    var q = quote(), price = readNum($('tr-price')), sell = s.side === 'sell', near = q ? (sell ? q.bid : q.ask) : 0;
    if (s.type === 'market') return near || 0;
    if (!(price > 0)) return 0;
    return s.type === 'limit' && q && q.tradable && near && (sell ? price <= near : price >= near) ? near : price;
  }
  function usePrice(price) {
    if (!(price > 0)) return;
    if (s.type === 'market') { s.type = 'limit'; typeTabs.set('limit'); }
    $('tr-price').value = String(parseFloat(price.toFixed(dp())));
    drawTicket();
  }
  function words(d, est) {
    var what = F.qty(d.qty) + ' ' + s.sym;
    var short = d.side === 'sell' && est && est.opens > 0 && est.opens >= d.qty - 1e-9;
    if (d.type === 'market') return (d.side === 'buy' ? 'Buy ' : short ? 'Sell short ' : 'Sell ') + what + ' at market';
    return 'Place ' + d.type + ' ' + (short ? 'short sale' : d.side) + ': ' + what + ' at ' + F.money(d.type === 'limit' ? d.limit : d.stop, dp());
  }
  function drawTicket() {
    var d = draft(), q = quote(), go = $('tr-go'), msgs = $('tr-msgs');
    $('tr-buy').setAttribute('aria-pressed', String(s.side === 'buy'));
    $('tr-sell').setAttribute('aria-pressed', String(s.side === 'sell'));
    $('tr-price-field').hidden = s.type === 'market';
    $('tr-tif-field').hidden = s.type === 'market';
    setText($('tr-price-label'), s.type === 'stop' ? 'Stop price' : 'Limit price');
    go.className = 'dk-go ' + (s.side === 'buy' ? 'dk-buy' : 'dk-sell');
    var blank = d.qty === null || (s.type !== 'market' && readNum($('tr-price')) === null);
    var res = P.check(d, q);
    var a = P.account(), held = a.positions[s.sym] ? a.positions[s.sym].qty : 0;
    setText($('tr-bp'), F.money(P.buyingPower()));
    setText($('tr-est-price'), !blank && res.est.price ? F.price(res.est.price, dp()) : '–');
    setText($('tr-est-amount'), !blank && res.est.notional !== null ? F.money(res.est.notional) : '–');
    setText($('tr-amount'), !blank && res.est.notional !== null ? '≈ ' + F.money(res.est.notional) : '');
    setText($('tr-after'), !blank && res.est.cashAfter !== null ? F.money(res.est.cashAfter) : '–');
    setText($('tr-pos-after'), (!blank && res.est.qtyAfter !== null ? F.qty(res.est.qtyAfter) : F.qty(held)) + ' ' + s.sym);
    var lines = blank ? [] : res.errors.map(function (t) { return ['dk-bad', t]; }).concat(res.warnings.map(function (t) { return ['dk-warn', t]; }));
    if (blank && s.type === 'market' && q && q.tradable === false) lines.push(['dk-warn', 'The market for ' + s.sym + ' is closed right now. A limit order can wait for it to open.']);
    var key = lines.map(function (l) { return l.join('|'); }).join('\n');
    if (msgs.dataset.key !== key) {
      msgs.dataset.key = key;
      msgs.textContent = '';
      lines.forEach(function (l) { msgs.appendChild(el('p', { class: 'dk-msg ' + l[0], text: l[1] })); });
    }
    $('tr-qty').setAttribute('aria-invalid', String(!blank && d.qty !== null && !(d.qty > 0)));
    go.disabled = s.busy || blank || !res.ok;
    setText(go, s.busy ? 'Placing the order' : blank ? (d.qty === null ? 'Enter a quantity' : 'Enter a price') : res.ok ? words(d, res.est) : 'This order cannot be placed');
  }
  function submit(ev) {
    ev.preventDefault();
    if (s.busy) return;
    var d = draft();
    if (!P.check(d, quote()).ok) { drawTicket(); return; }
    s.busy = true;
    drawTicket();
    P.place(d).then(function (r) {
      s.busy = false;
      if (!r.ok && r.errors.length) U.toast(r.errors[0], 'bad');
      else if (r.order && r.order.status === 'open') U.toast((r.order.type === 'stop' ? 'Stop ' : 'Limit ') + r.order.side + ' placed: ' + F.qty(r.order.qty) + ' ' + r.order.sym + ' at ' + F.money(r.order.type === 'stop' ? r.order.stop : r.order.limit, dp()) + '.', '');
      else if (r.order && r.order.status === 'cancelled') U.toast('Not filled: ' + r.order.note, 'bad');
      if (r.ok && r.fills.length) $('tr-qty').value = '';
      drawTicket();
    });
  }
  function quick(pct) {
    var max = P.maxQty(s.sym, s.side, priceForMax());
    if (!(max > 0)) { U.toast(priceForMax() ? 'There is no buying power free for this.' : 'There is no price to work the quantity out from yet.', 'bad'); return; }
    var m = Math.pow(10, qdp()), qty = pct >= 100 ? max : Math.floor(max * pct / 100 * m + 1e-9) / m;
    $('tr-qty').value = String(parseFloat(qty.toFixed(qdp())));
    drawTicket();
  }
  function pxButton(which) {
    var q = quote();
    if (!q) return;
    var v = which === 'bid' ? q.bid : which === 'ask' ? q.ask : (q.bid && q.ask ? (q.bid + q.ask) / 2 : q.last);
    if (v) { $('tr-price').value = String(parseFloat(v.toFixed(dp()))); drawTicket(); }
  }

  // ---------------------------------------------------------------- live data
  function onQuote(q) {
    s.quotes[q.sym] = q;
    if (q.sym === s.sym) { drawBanner(); liveCandle(q); drawTicket(); }
    drawPositions();
  }
  function watchQuotes() {
    var syms = [s.sym].concat(Object.keys(P.account().positions)).filter(function (x, k, all) { return all.indexOf(x) === k; }).sort();
    if (syms.join(',') === s.watched) return;
    s.watched = syms.join(',');
    if (s.stopQuotes) s.stopQuotes();
    s.stopQuotes = M.watch(syms, onQuote);
  }
  // The watchlist: a star for the instrument on screen, and the watched names that can be traded as a row of buttons.
  function drawWatch() {
    var now = picker ? picker.value() : '', star = $('tr-star'), row = $('tr-watch'), on = U.watchlist.has(now);
    star.setAttribute('aria-pressed', on ? 'true' : 'false');
    star.textContent = on ? '\u2605 Watching' : '\u2606 Watch';
    var names = U.watchlist.list().filter(function (x) { return !!M.find(x); }).slice(0, 16);
    row.hidden = !names.length;
    row.replaceChildren.apply(row, ['Watchlist'].concat(names.map(function (x) {
      return U.el('button', { type: 'button', class: 'ghost', 'data-sym': x, 'aria-current': x === now ? 'true' : null }, x);
    })));
  }
  function show(sym, byVisitor) {
    var inst = M.find(sym);
    if (!inst) return false;
    if (inst.sym === s.sym) return true;
    s.stops.forEach(function (stop) { stop(); });
    s.stops = [];
    s.sym = inst.sym; s.inst = inst; s.candles = []; s.tape = []; s.lastShown = 0; s.chartError = '';
    picker.set(inst.sym);
    drawWatch();
    pref('sym', inst.sym);
    try {
      var url = new URL(location.href);
      url.searchParams.set('s', inst.sym);
      ['side', 'qty', 'type', 'limit', 'stop', 'tif'].forEach(function (k) { if (byVisitor) url.searchParams.delete(k); });
      history.replaceState(null, '', url.pathname + url.search);
    } catch (e) { /* the address is a nicety */ }
    $('tr-portfolio').setAttribute('href', 'portfolio' + (M.mock ? '?mock=1' : ''));
    if (byVisitor) { $('tr-qty').value = ''; $('tr-price').value = ''; }
    s.bookRows = null;
    $('tr-book').textContent = ''; $('tr-book').appendChild(el('p', { class: 'dk-loading', text: 'Loading the book.' }));
    drawBanner(); drawTape(); drawTicket();
    if (s.chart) { s.chart.destroy(); s.chart = null; $('tr-chart').appendChild(el('p', { class: 'dk-loading', text: 'Loading prices.' })); }
    watchQuotes();
    var mine = inst.sym;
    s.lastBook = null;
    watchBookAt(10);
    s.stops.push(function () { if (s.bookStop) { s.bookStop(); s.bookStop = null; } });
    s.stops.push(M.watchTrades(mine, function (list) { if (s.sym !== mine) return; s.tape = list.concat(s.tape).slice(0, 100); drawTape(); }));
    var first = M.quote(mine).then(function (q) { if (s.sym === mine) onQuote(q); }, function () { /* the watch keeps trying */ });
    return Promise.all([first, loadCandles()]);
  }

  // ---------------------------------------------------------------- start
  function start() {
    P.RULES.text.forEach(function (t) { $('tr-rules').appendChild(el('li', { text: t })); });
    U.sourceTag($('tr-src'));
    $('tr-star').addEventListener('click', function () { var now = picker.value(); if (now) U.watchlist.toggle(now); });
    $('tr-watch').addEventListener('click', function (e) { var b = e.target.closest('button[data-sym]'); if (b) show(b.getAttribute('data-sym'), true); });
    U.watchlist.on(drawWatch);
    window.HuatTapeShow = function (sym) { show(sym, true); };   // a name clicked in the price tape
    picker = U.picker($('tr-pick'), { placeholder: 'Find a stock, fund or coin', label: 'Instrument', onPick: function (i) { show(i.sym, true); } });
    typeTabs = U.tabs($('tr-type'), [{ id: 'market', label: 'Market' }, { id: 'limit', label: 'Limit' }, { id: 'stop', label: 'Stop' }], { value: s.type, label: 'Order type', onChange: function (id) {
      s.type = id;
      if (id === 'stop' && s.tif === 'ioc') { s.tif = 'day'; tifTabs.set('day'); }
      drawTicket();
    } });
    tifTabs = U.tabs($('tr-tif'), [{ id: 'day', label: 'Day' }, { id: 'gtc', label: 'GTC' }, { id: 'ioc', label: 'IOC' }], { value: s.tif, label: 'How long the order lasts', onChange: function (id) {
      if (id === 'ioc' && s.type === 'stop') { U.toast('A stop order waits for its price, so it cannot be immediate-or-cancel.', 'bad'); tifTabs.set(s.tif); return; }
      s.tif = id; drawTicket();
    } });
    Array.prototype.forEach.call($('tr-tif').querySelectorAll('button'), function (b, k) { b.title = TIF_HELP[['day', 'gtc', 'ioc'][k]]; });
    var size = pref('size');
    s.size = SIZES.some(function (z) { return z.id === size; }) ? parseInt(size, 10) : 60;
    sizeTabs = U.tabs($('tr-sizes'), SIZES, { value: String(s.size), label: 'Candle size', onChange: function (id) { s.size = parseInt(id, 10); pref('size', id); s.candles = []; loadCandles(); } });
    var tab = pref('tab');
    s.tab = ['orders', 'positions', 'fills'].indexOf(tab) >= 0 ? tab : 'orders';
    blotTabs = U.tabs($('tr-tabs'), [{ id: 'orders', label: 'Open orders' }, { id: 'positions', label: 'Positions' }, { id: 'fills', label: 'Fills' }], { value: s.tab, label: 'Blotter', onChange: function (id) { s.tab = id; pref('tab', id); drawBlotter(); } });
    $('tr-buy').addEventListener('click', function () { s.side = 'buy'; drawTicket(); });
    $('tr-sell').addEventListener('click', function () { s.side = 'sell'; drawTicket(); });
    $('tr-qty').addEventListener('input', drawTicket);
    $('tr-price').addEventListener('input', drawTicket);
    $('tr-form').addEventListener('submit', submit);
    Array.prototype.forEach.call(document.querySelectorAll('#tr-form [data-pct]'), function (b) { b.addEventListener('click', function () { quick(parseInt(b.dataset.pct, 10)); }); });
    Array.prototype.forEach.call(document.querySelectorAll('#tr-form [data-px]'), function (b) { b.addEventListener('click', function () { pxButton(b.dataset.px); }); });
    if (params.qty) $('tr-qty').value = String(params.qty);
    if (params.limit && s.type === 'limit') $('tr-price').value = String(params.limit);
    if (params.stop && s.type === 'stop') $('tr-price').value = String(params.stop);

    P.on(function (account, ev) {
      if (ev.type === 'closeout') U.toast('Positions were closed for you: the account was worth less than 25% of their size. "How this works" explains the rule.', 'bad');
      if (ev.type === 'fill') U.toast((ev.forced ? 'Closed for you: ' : '') + (ev.fill.side === 'buy' ? (ev.forced ? 'bought ' : 'Bought ') : (ev.forced ? 'sold ' : 'Sold ')) + F.qty(ev.fill.qty) + ' ' + ev.fill.sym + ' at ' + F.money(ev.fill.price, (M.find(ev.fill.sym) || {}).priceDp) + (ev.fill.how === 'history' ? ' (from price history).' : '.'), 'ok');
      if (ev.type === 'expire') U.toast(ev.orders.length === 1 ? 'A day order for ' + ev.orders[0].sym + ' has ended.' : ev.orders.length + ' day orders have ended.', '');
      if (ev.type === 'cancel' && ev.order.note && ev.order.note.indexOf('Cancelled:') === 0) U.toast(ev.order.sym + ': ' + ev.order.note, 'bad');
      if (ev.type === 'reset' && ev.note) U.toast(ev.note, 'bad');
      $('tr-unsaved').hidden = P.persistent;
      watchQuotes(); drawBlotter(); drawTicket();
      if (s.candles.length) drawChart();
    });
    $('tr-unsaved').hidden = P.persistent;
    drawBlotter();
    P.attach();

    var saved = pref('sym');
    var firstSym = (params.s && M.find(params.s)) ? params.s : (saved && M.find(saved)) ? saved : M.find('NVDA') ? 'NVDA' : (M.instruments()[0] || {}).sym;
    var done = firstSym ? show(firstSym, false) : null;
    if (!firstSym) { $('tr-chart').textContent = ''; $('tr-chart').appendChild(el('p', { class: 'dk-error', text: 'The list of instruments could not be loaded. Try again in a minute.' })); }
    Promise.resolve(done).then(function () { document.documentElement.dataset.ready = '1'; });
  }

  M.ready.then(start).catch(function () { document.documentElement.dataset.ready = '1'; });
})();
