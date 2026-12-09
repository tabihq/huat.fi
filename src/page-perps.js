// The Trade page in Perps mode: paper trading of perpetual futures. Play money only.
// page-trade.js decides the mode (window.HuatTradeMode) and leaves the page alone in Perps mode; this script then fills
// the same panels from HuatPerps (the feed) and HuatPaper.perps (the account). In Spot mode it only wires the switch.
(function () {
  'use strict';

  var U = window.HuatUI, M = window.HuatMarket, P = window.HuatPaper, C = window.HuatCharts, X = window.HuatPerps;
  if (!U || !M || !P || !C || !X || !P.perps || !document.getElementById('tr-mode')) return;
  var el = U.el, F = U.fmt, DASH = String.fromCharCode(8211);
  var mode = window.HuatTradeMode === 'perps' ? 'perps' : 'spot';
  function $(id) { return document.getElementById(id); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function pref(name, value) {
    try {
      if (value === undefined) return localStorage.getItem('huat.beta.trade.' + name);
      localStorage.setItem('huat.beta.trade.' + name, value);
    } catch (e) { /* preferences are optional */ }
    return null;
  }

  // ---------------------------------------------------------------- the Spot | Perps switch
  var sw = $('tr-mode');
  sw.hidden = false;
  Array.prototype.forEach.call(sw.querySelectorAll('button[data-mode]'), function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === mode));
    b.addEventListener('click', function () {
      var to = b.getAttribute('data-mode');
      if (to === mode) return;
      pref('mode', to);
      var url = new URL(location.href), keep = url.searchParams.get('s') || '';
      ['side', 'qty', 'type', 'limit', 'stop', 'tif', 's'].forEach(function (k) { url.searchParams.delete(k); });
      url.searchParams.set('m', to);
      if (keep && to === 'perps') url.searchParams.set('s', keep);
      if (keep && to === 'spot' && M.find(keep)) url.searchParams.set('s', keep);
      location.assign(url.pathname + url.search);
    });
  });
  if (mode !== 'perps') return;

  var R = P.perps.RULES;
  var SIZES = [{ id: '1', label: '1M' }, { id: '5', label: '5M' }, { id: '15', label: '15M' }, { id: '60', label: '1H' }, { id: '1440', label: '1D' }];
  var HOW = { live: 'Live', history: 'From price history', liquidated: 'Liquidated', 'liquidated-away': 'Liquidated while away' };
  var s = { sym: '', c: null, quotes: {}, side: 'buy', type: 'market', size: 60, candles: [], chart: null, chartAt: 0, chartError: '', stops: [], tab: 'positions', tape: [], cells: {}, watched: '' };
  var typeTabs, blotTabs;

  function quote() { return s.quotes[s.sym] || null; }
  function dpOf(sym) { var c = X.find(sym), i = M.find(sym); return Math.max(c ? c.priceDp : 2, i && i.cls === 'crypto' ? i.priceDp : 0); }
  function dp() { return dpOf(s.sym); }
  function qdp() { return s.c ? s.c.qtyDp : 4; }
  function nameOf(sym) { var i = M.find(sym); return i && i.cls === 'crypto' ? i.name : sym; }
  function readNum(input) {
    var v = input.value.split(',').join('').trim();
    return /^([0-9]+[.]?[0-9]*|[.][0-9]+)$/.test(v) ? parseFloat(v) : (v === '' ? null : NaN);
  }
  function held(sym) { var st = P.perps.state(); return st.positions[sym || s.sym] || null; }
  function rateText(rate) { return rate === null || rate === undefined ? DASH : (rate * 100).toFixed(4) + '% (' + (rate * 8760 * 100).toFixed(1) + '% a year)'; }
  function untilText(ms) {
    if (!(ms > 0)) return DASH;
    var sec = Math.round(ms / 1000), m = Math.floor(sec / 60);
    return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min ' + (sec % 60) + ' s';
  }

  // ---------------------------------------------------------------- banner
  function stat(label, id, cls, title) { return el('div', null, el('dt', { text: label, title: title || null }), el('dd', { id: id, class: cls || null, text: DASH })); }
  function buildBanner() {
    var stats = document.querySelector('#tr .dk-banner .dk-stats');
    stats.replaceChildren(
      stat('Bid', 'pp-bid', 'up'), stat('Ask', 'pp-ask', 'down'),
      stat('Index price', 'pp-index', '', 'The coin\'s price on ordinary (spot) markets. The perp follows it.'),
      stat('Funding / hour', 'pp-rate', '', 'Above zero: longs pay shorts. Below zero: shorts pay longs.'),
      stat('Next rate in', 'pp-next', '', 'The funding rate is set again every hour.'),
      stat('Volume 24 h', 'pp-vol', ''));
    ['tr-token', 'tr-research', 'tr-star', 'tr-watch', 'tr-margin', 'tr-token-note', 'tr-form'].forEach(function (id) { var n = $(id); if (n) { n.hidden = true; n.style.display = 'none'; } });
    setText($('tr-cls'), 'Perp');
    var head = document.querySelector('#tr [data-id="chart"] .box-h b');
    if (head) { setText(head, 'Spot price'); head.title = 'The candles are the coin\'s ordinary (spot) price: a browser cannot read the perp\'s own history. The lines are your entry, liquidation price and waiting orders.'; }
  }
  function drawBanner() {
    var q = quote();
    setText($('tr-sym'), s.sym);
    setText($('tr-name'), nameOf(s.sym) + ' perpetual future, in US dollars');
    var closed = $('tr-closed');
    closed.hidden = !q || q.tradable !== false;
    setText(closed, 'Not trading');
    if (!q) { ['tr-last', 'pp-bid', 'pp-ask', 'pp-index', 'pp-rate', 'pp-next', 'pp-vol'].forEach(function (id) { setText($(id), DASH); }); setText($('tr-chg'), ''); return; }
    var last = $('tr-last'), before = last.textContent;
    setText(last, F.price(q.mark, dp()));
    last.title = 'Mark price: the price results and liquidations are judged on.';
    if (before !== last.textContent && before !== DASH && s.lastShown) U.flash(last, q.mark - s.lastShown);
    s.lastShown = q.mark;
    var chg = $('tr-chg');
    setText(chg, 'Mark price' + (q.changePct === null || q.changePct === undefined ? '' : ' ' + F.pct(q.changePct) + ' in 24 h'));
    chg.className = 'dk-chg ' + U.tone(q.changePct);
    setText($('pp-bid'), q.bid ? F.price(q.bid, dp()) : DASH);
    setText($('pp-ask'), q.ask ? F.price(q.ask, dp()) : DASH);
    setText($('pp-index'), q.index ? F.price(q.index, dp()) : DASH);
    setText($('pp-rate'), rateText(q.rate));
    $('pp-rate').className = q.rate > 0 ? 'down' : q.rate < 0 ? 'up' : '';
    setText($('pp-next'), q.nextRate ? untilText(q.nextRate - (q.time || Date.now())) : DASH);
    setText($('pp-vol'), q.volume && q.mark ? '$' + F.compact(q.volume * q.mark) : DASH);
  }

  // ---------------------------------------------------------------- chart: spot candles with the position's lines
  function markers() {
    var st = P.perps.state(), out = [], p = st.positions[s.sym];
    st.orders.forEach(function (o) { if (o.sym === s.sym) out.push({ y: o.limit, label: 'Limit ' + o.side + ' ' + F.qty(o.qty), color: o.side === 'buy' ? '--up' : '--down', dashed: true }); });
    if (p) {
      out.push({ y: p.entry, label: 'Entry', color: '--accent', dashed: false });
      out.push({ y: P.perps.math.liq(p.qty, p.entry, p.lev), label: 'Liquidation', color: '--down', dashed: true });
    }
    return out;
  }
  function drawChart() {
    s.chartAt = Date.now();
    var opts = { candles: s.candles, priceDp: dp(), lines: markers(), height: 340, label: 'Spot price candles for ' + s.sym,
      overlays: [], empty: s.chartError || 'There is no spot price history for ' + s.sym + ' here. The perp can still be traded.' };
    if (s.chart) s.chart.update(opts);
    else { $('tr-chart').textContent = ''; s.chart = C.candles($('tr-chart'), opts); }
  }
  function loadCandles() {
    var sym = s.sym, size = s.size, i = M.find(sym);
    if (!i || i.cls !== 'crypto') { s.candles = []; s.chartError = ''; drawChart(); return Promise.resolve(); }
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

  // ---------------------------------------------------------------- order book and trades, from the feed
  // The book works as in Spot mode. It shows both sides, or only the bids or only the asks (the choice is shared with
  // Spot mode). In a panel whose size the visitor set it shows as many price levels as fit, and asks the feed for a
  // deeper book only when it needs one. Levels can be merged into price steps of a chosen size: bids round down and
  // asks round up, so a merged row never promises a better price than the book holds. The step is kept per contract.
  var DEPTHS = [25, 100], SIDES = { both: 1, bids: 1, asks: 1 }, bookTimer = 0;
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
    s.bookStop = X.watchBook(mine, depth, function (b) { if (s.sym === mine) drawBook(b); });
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
      var r = el('button', { type: 'button', class: 'dk-lv dk-' + kind, title: 'Use this price as the limit', on: { click: function () { if (r.dataset.price) usePrice(parseFloat(r.dataset.price)); } } }, el('span'), el('span'), el('span'));
      return r;
    }
    var k;
    if (side !== 'bids') for (k = 0; k < n; k++) s.bookRows.asks.unshift(row('ask'));
    s.bookRows.asks.slice().reverse().forEach(function (r) { box.appendChild(r); });      // highest ask on top, lowest next to the spread
    s.spreadRow = el('div', { class: 'dk-spread' }, el('span', { text: 'Spread' }), el('span', { text: DASH }));
    box.appendChild(s.spreadRow);
    if (side !== 'asks') for (k = 0; k < n; k++) { var r2 = row('bid'); s.bookRows.bids.push(r2); box.appendChild(r2); }
    s.bookNote = el('p', { class: 'dk-empty', hidden: true });
    box.appendChild(s.bookNote);
  }
  function bookSteps(price) {   // the contract's own tick, then tens of it, while a step is small against the price and at most 1000
    var tick = Math.pow(10, -dp()), out = [tick];
    for (var st = tick * 10; st <= 1000.0001 && st <= price * 0.02; st *= 10) out.push(st);
    return out.map(function (x) { return Number(x.toPrecision(6)); });
  }
  function bookStep() {
    var v = parseFloat(pref('pstep.' + s.sym)), tick = Math.pow(10, -dp());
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
    var sel = $('tr-book-step'), steps = bookSteps(price), now = bookStep(), key = 'perp:' + s.sym + ':' + steps.join(',');
    if (steps.indexOf(now) < 0) now = steps[0];
    if (sel.getAttribute('data-for') !== key) {
      sel.setAttribute('data-for', key);
      sel.replaceChildren.apply(sel, steps.map(function (st) { return el('option', { value: String(st), text: F.price(st, st < 1 ? dp() : 0) }); }));
    }
    sel.value = String(now);
    sel.hidden = steps.length < 2;
    return now === steps[0] ? 0 : now;
  }
  function bookAgain() {   // the panel changed size
    clearTimeout(bookTimer);
    bookTimer = setTimeout(function () { if (s.lastBook && s.lastBook.sym === s.sym) drawBook(s.lastBook); }, 120);
  }
  $('tr-book-side').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-side]');
    if (!b) return;
    pref('book', b.getAttribute('data-side')); drawSide();
    if (s.lastBook) drawBook(s.lastBook);
  });
  $('tr-book-step').addEventListener('change', function () { pref('pstep.' + s.sym, $('tr-book-step').value); if (s.lastBook) drawBook(s.lastBook); });
  window.addEventListener('resize', bookAgain);
  drawSide();
  function drawBook(b) {
    s.lastBook = b;
    var n = bookRoom();
    if (!s.bookRows || n !== s.bookN || s.bookShown !== bookSide()) buildBook(n);
    var top = (b.bids[0] || b.asks[0] || {}).price || 0, step = top ? drawSteps(top) : 0;
    var g = { bids: grouped(b.bids, step, false), asks: grouped(b.asks, step, true) };
    var need = step ? 500 : DEPTHS.filter(function (x) { return x >= n; })[0] || 100;   // merged rows need a deep book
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
    setText(s.spreadRow.children[1], bid && ask ? F.price(ask.price - bid.price, dp()) + ' (' + ((ask.price - bid.price) / ask.price * 100).toFixed(3) + '%)' : DASH);
    s.bookNote.hidden = !!(bid || ask);
    setText(s.bookNote, bid || ask ? '' : 'No bids or asks right now.');
  }
  function drawTape() {
    var body = $('tr-tape');
    body.textContent = '';
    if (!s.tape.length) { body.appendChild(el('tr', null, el('td', { colspan: 3, class: 'dk-empty', text: 'Waiting for the next trade.' }))); return; }
    s.tape.forEach(function (t) {
      body.appendChild(el('tr', null, el('td', { class: 'l', text: F.time(t.time) }), el('td', { class: t.side === 'buy' ? 'up' : 'down', text: F.price(t.price, dp()) }), el('td', { text: F.qty(Math.round(t.size * 10000) / 10000) })));
    });
  }

  // ---------------------------------------------------------------- ticket
  function buildTicket() {
    var form = el('form', { class: 'dk-ticket', id: 'pp-form', novalidate: '' });
    form.innerHTML =
      '<div class="dk-bs" role="group" aria-label="Side"><button type="button" class="dk-buy" id="pp-buy" aria-pressed="true" title="You gain when the price rises">Buy / Long</button>' +
      '<button type="button" class="dk-sell" id="pp-sell" aria-pressed="false" title="You gain when the price falls">Sell / Short</button></div>' +
      '<div class="dk-field"><span class="dk-label">Order type</span><div class="dk-seg" id="pp-type"></div></div>' +
      '<div class="dk-field"><div class="dk-field-h"><label for="pp-lev">Leverage</label><span class="dim" id="pp-lev-note"></span></div>' +
      '<div class="dk-inbox"><input id="pp-lev" inputmode="numeric" autocomplete="off" aria-describedby="pp-msgs"><span class="dk-unit">x</span></div>' +
      '<div class="dk-quick" role="group" aria-label="Quick leverage"><button type="button" data-lev="1">1x</button><button type="button" data-lev="2">2x</button><button type="button" data-lev="5">5x</button>' +
      '<button type="button" data-lev="10">10x</button><button type="button" data-lev="20">20x</button><button type="button" data-lev="50">50x</button></div></div>' +
      '<div class="dk-field"><div class="dk-field-h"><label for="pp-qty">Size</label><span class="dim" id="pp-amount"></span></div>' +
      '<div class="dk-inbox"><input id="pp-qty" inputmode="decimal" autocomplete="off" aria-describedby="pp-msgs"><span class="dk-unit" id="pp-unit"></span></div>' +
      '<div class="dk-quick" role="group" aria-label="Quick size"><button type="button" data-pct="25">25%</button><button type="button" data-pct="50">50%</button><button type="button" data-pct="75">75%</button><button type="button" data-pct="100">Max</button></div></div>' +
      '<div class="dk-field" id="pp-price-field" hidden><div class="dk-field-h"><label for="pp-price">Limit price</label>' +
      '<span><button type="button" class="dk-mini" data-px="bid">Bid</button> <button type="button" class="dk-mini" data-px="mid">Mid</button> <button type="button" class="dk-mini" data-px="ask">Ask</button></span></div>' +
      '<div class="dk-inbox"><input id="pp-price" inputmode="decimal" autocomplete="off" aria-describedby="pp-msgs"><span class="dk-unit">USD</span></div></div>' +
      '<dl class="dk-kv dk-well">' +
      '<div><dt>Fill price</dt><dd id="pp-est-price"></dd></div>' +
      '<div><dt title="The size times the price: what the position is worth.">Position value</dt><dd id="pp-est-value"></dd></div>' +
      '<div><dt id="pp-t-margin">Margin set aside</dt><dd id="pp-est-margin"></dd></div>' +
      '<div><dt title="This desk\'s assumption, not Kraken\'s price list: 0.05% of the value when the order fills at once, 0.02% when it waited first.">Assumed fee</dt><dd id="pp-est-fee"></dd></div>' +
      '<div><dt id="pp-t-liq">Liquidation price</dt><dd id="pp-est-liq"></dd></div>' +
      '<div><dt id="pp-t-fund">Funding / hour</dt><dd id="pp-est-fund"></dd></div>' +
      '<div><dt title="Cash that can still become margin.">Free for margin</dt><dd id="pp-avail"></dd></div>' +
      '<div><dt>Position after</dt><dd id="pp-after"></dd></div>' +
      '</dl><div id="pp-msgs" aria-live="polite"></div>' +
      '<button type="submit" class="dk-go dk-buy" id="pp-go" disabled>Enter a size</button>' +
      '<ul class="dk-notes" id="pp-words"></ul>';
    $('tr-form').parentNode.insertBefore(form, $('tr-form'));
    // the four words a visitor needs, one sentence each, where they are used
    [1, 2, 3, 4].forEach(function (k) { $('pp-words').appendChild(el('li', { text: R.text[k] })); });
    $('pp-t-margin').title = R.text[2]; $('pp-t-liq').title = R.text[3]; $('pp-t-fund').title = R.text[4];
    $('pp-lev').value = String(Math.max(1, Math.min(R.maxLev, parseInt(pref('lev'), 10) || 10)));
  }
  function lev() {
    var p = held(), v = readNum($('pp-lev'));
    return p ? p.lev : v;
  }
  function draft() {
    return { sym: s.sym, side: s.side, type: s.type, qty: readNum($('pp-qty')), limit: s.type === 'limit' ? readNum($('pp-price')) : null, lev: lev() };
  }
  function usePrice(price) {
    if (!(price > 0)) return;
    if (s.type === 'market') { s.type = 'limit'; typeTabs.set('limit'); }
    $('pp-price').value = String(parseFloat(price.toFixed(dp())));
    drawTicket();
  }
  function words(d, est) {
    var what = F.qty(d.qty) + ' ' + s.sym, pre = d.type === 'limit' ? 'Place limit: ' : '', at = d.type === 'limit' ? ' at ' + F.money(d.limit, dp()) : '';
    if (est.closes > 0 && !(est.opens > 0)) return pre + (est.qtyAfter === 0 ? 'Close the ' : 'Reduce the ') + s.sym + (d.side === 'sell' ? ' long' : ' short') + (est.qtyAfter === 0 ? '' : ' by ' + F.qty(d.qty)) + at;
    return pre + (d.side === 'buy' ? 'Long ' : 'Short ') + what + ' at ' + est.lev + 'x' + at;
  }
  function drawTicket() {
    if (!s.sym) return;
    var q = quote(), p = held(), go = $('pp-go'), msgs = $('pp-msgs'), levIn = $('pp-lev');
    $('pp-buy').setAttribute('aria-pressed', String(s.side === 'buy'));
    $('pp-sell').setAttribute('aria-pressed', String(s.side === 'sell'));
    $('pp-price-field').hidden = s.type === 'market';
    go.className = 'dk-go ' + (s.side === 'buy' ? 'dk-buy' : 'dk-sell');
    levIn.disabled = !!p;
    if (p && levIn.value !== String(p.lev)) levIn.value = String(p.lev);
    setText($('pp-lev-note'), p ? 'Your ' + s.sym + ' position is at ' + p.lev + 'x' : '1x to ' + R.maxLev + 'x');
    setText($('pp-unit'), s.sym);
    var d = draft(), blank = d.qty === null || (s.type === 'limit' && d.limit === null);
    var res = P.perps.check(d, q), e = res.est, show = !blank && e.price !== null;
    setText($('pp-est-price'), show ? F.price(e.price, dp()) : DASH);
    setText($('pp-est-value'), show ? F.money(e.notional) : DASH);
    setText($('pp-amount'), show ? String.fromCharCode(8776) + ' ' + F.money(e.notional) : '');
    setText($('pp-est-margin'), show ? F.money(e.margin) : DASH);
    setText($('pp-est-fee'), show ? F.money(e.fee) : DASH);
    var liq = show && e.liq ? e.liq : (p ? P.perps.math.liq(p.qty, p.entry, p.lev) : null);
    setText($('pp-est-liq'), liq ? F.price(liq, dp()) + (show && e.liq && e.movePct ? ' (' + parseFloat(e.movePct.toFixed(2)) + '% away from entry)' : '') : DASH);
    setText($('pp-est-fund'), show && e.fundingHour !== null ? (e.fundingHour > 0 ? 'You pay ' : 'You receive ') + F.money(Math.abs(e.fundingHour), 4) : (q ? rateText(q.rate) : DASH));
    setText($('pp-avail'), F.money(P.perps.avail()));
    setText($('pp-after'), (show ? F.qty(e.qtyAfter) : F.qty(p ? p.qty : 0)) + ' ' + s.sym);
    var lines = blank ? [] : res.errors.map(function (t) { return ['dk-bad', t]; }).concat(res.warnings.map(function (t) { return ['dk-warn', t]; }));
    if (!q) lines = [['dk-warn', 'Waiting for the first ' + s.sym + ' perp price.']];
    var key = lines.map(function (l) { return l.join('|'); }).join(' / ');
    if (msgs.dataset.key !== key) {
      msgs.dataset.key = key;
      msgs.textContent = '';
      lines.forEach(function (l) { msgs.appendChild(el('p', { class: 'dk-msg ' + l[0], text: l[1] })); });
    }
    go.disabled = blank || !res.ok;
    setText(go, blank ? (d.qty === null ? 'Enter a size' : 'Enter a price') : res.ok ? words(d, e) : 'This order cannot be placed');
  }
  function report(r, d) {
    if (!r.ok) { U.toast(r.errors[0] || 'The order could not be placed.', 'bad'); return; }
    if (r.order) U.toast('Limit ' + r.order.side + ' is waiting: ' + F.qty(r.order.qty) + ' ' + r.order.sym + ' at ' + F.money(r.order.limit, dpOf(r.order.sym)) + '.', '');
    if (r.fills.length && d) $('pp-qty').value = '';
  }
  function submit(ev) {
    ev.preventDefault();
    var d = draft();
    if (!P.perps.check(d, quote()).ok) { drawTicket(); return; }
    pref('lev', String(d.lev));
    report(P.perps.place(d, quote()), d);
    drawTicket();
  }
  function quick(pct) {
    var q = quote(), p = held(), price = s.type === 'limit' ? readNum($('pp-price')) : (q ? (s.side === 'buy' ? q.ask : q.bid) : 0), l = lev();
    var closing = p && (p.qty > 0) === (s.side === 'sell');
    var m = Math.pow(10, qdp()), max = closing ? Math.abs(p.qty) : (price > 0 && l >= 1 ? P.perps.avail() / (price / l + price * R.feeNow) : 0);
    var qty = closing && pct >= 100 ? max : Math.floor(max * pct / 100 * m * (closing ? 1 : 0.999) + 1e-9) / m;
    if (!(qty > 0)) { U.toast(price > 0 ? 'There is no free money for margin.' : 'There is no price to work the size out from yet.', 'bad'); return; }
    $('pp-qty').value = String(parseFloat(qty.toFixed(6)));
    drawTicket();
  }

  // ---------------------------------------------------------------- positions, waiting orders, fills, activity
  function symButton(sym) { return el('button', { type: 'button', class: 'dk-tk dk-link', text: sym, title: 'Show ' + sym, on: { click: function () { show(sym); } } }); }
  function table(heads, rows, empty) {
    if (!rows.length) return el('p', { class: 'dk-empty', text: empty });
    return el('table', { class: 'dk-table' },
      el('thead', null, el('tr', null, heads.map(function (h, k) { return el('th', { scope: 'col', class: k < 2 || h === 'Side' || h === 'How' || h === 'What happened' ? 'l' : '', text: h }); }))),
      el('tbody', null, rows));
  }
  function sideCell(buy, long) { return el('td', { class: 'l ' + (buy ? 'up' : 'down'), text: long === undefined ? (buy ? 'Buy' : 'Sell') : (buy ? 'Long' : 'Short') }); }
  function drawBlotter() {
    var st = P.perps.state(), box = $('tr-blotter'), syms = Object.keys(st.positions).sort(), node;
    blotTabs.setLabel('positions', 'Positions (' + syms.length + ')');
    blotTabs.setLabel('orders', 'Waiting orders (' + st.orders.length + ')');
    s.cells = {};
    if (s.tab === 'positions') {
      node = table(['Contract', 'Side', 'Size', 'Leverage', 'Entry', 'Mark', 'Liq. price', 'Margin', 'Result', 'Result %', 'Funding', ''], syms.map(function (sym) {
        var p = st.positions[sym], c = s.cells[sym] = { mark: el('td'), pnl: el('td'), pct: el('td'), fund: el('td') };
        c.fund.title = 'Funding paid so far on this position. A figure below zero was received.';
        return el('tr', null, el('td', { class: 'l' }, symButton(sym)), sideCell(p.qty > 0, true), el('td', { text: F.qty(Math.abs(p.qty)) }), el('td', { text: p.lev + 'x' }),
          el('td', { text: F.price(p.entry, dpOf(sym)) }), c.mark, el('td', { class: 'down', text: F.price(P.perps.math.liq(p.qty, p.entry, p.lev), dpOf(sym)), title: R.text[3] }),
          el('td', { text: F.money(p.margin), title: R.text[2] }), c.pnl, c.pct, c.fund,
          el('td', null, el('button', { type: 'button', class: 'dk-link down', text: 'Close', 'aria-label': 'Close the ' + sym + ' position at the market', dataset: { close: sym },
            on: { click: function () { var r = P.perps.close(sym, s.quotes[sym] || X.quote(sym)); if (!r.ok) U.toast(r.errors[0], 'bad'); } } })));
      }), 'No perp positions yet. Open one with the ticket and it shows here.');
    } else if (s.tab === 'orders') {
      node = table(['Time', 'Contract', 'Side', 'Size', 'Limit', 'Leverage', 'Holds back', ''], st.orders.map(function (o) {
        return el('tr', null, el('td', { class: 'l', text: F.time(o.placed) }), el('td', { class: 'l' }, symButton(o.sym)), sideCell(o.side === 'buy'), el('td', { text: F.qty(o.qty) }),
          el('td', { text: F.price(o.limit, dpOf(o.sym)) }), el('td', { text: o.lev + 'x' }), el('td', { text: F.money(o.reserve), title: 'Margin and fee kept free for this order until it fills or is cancelled.' }),
          el('td', null, el('button', { type: 'button', class: 'dk-link down', text: 'Cancel', 'aria-label': 'Cancel the ' + o.side + ' order for ' + o.sym, dataset: { cancel: o.id },
            on: { click: function () { var r = P.perps.cancel(o.id); U.toast(r.ok ? 'Order cancelled.' : r.error, r.ok ? '' : 'bad'); } } })));
      }), 'No waiting orders. A limit order that has not filled yet shows here.');
    } else if (s.tab === 'fills') {
      node = table(['Time', 'Contract', 'Side', 'Size', 'Price', 'Result', 'Fee', 'How'], st.fills.slice(-50).reverse().map(function (f) {
        return el('tr', null, el('td', { class: 'l', text: F.dateTime(f.time) }), el('td', { class: 'l' }, symButton(f.sym)), sideCell(f.side === 'buy'), el('td', { text: F.qty(f.qty) }),
          el('td', { text: F.price(f.price, dpOf(f.sym)) }), el('td', { class: U.tone(f.pnl), text: f.pnl ? F.signed(f.pnl) : DASH }), el('td', { text: F.money(f.fee) }),
          el('td', { class: 'l' + (f.how.indexOf('liquidated') === 0 ? ' down' : ''), text: HOW[f.how] || f.how }));
      }), 'No fills yet. Every simulated fill is listed here.');
    } else {
      node = table(['Time', 'What happened'], st.notes.slice().reverse().map(function (n) {
        return el('tr', null, el('td', { class: 'l', text: F.dateTime(n.time) }), el('td', { class: 'l', style: 'white-space:normal', text: n.text }));
      }), 'Nothing yet. Liquidations and estimates for the time this page was closed are written here.');
    }
    box.textContent = '';
    box.appendChild(node);
    drawPositions();
  }
  function drawPositions() {
    var v = P.value({}, s.quotes), pv = v.perps, day = $('tr-day');
    setText(day, 'Account ' + F.money(v.nav) + ' ' + String.fromCharCode(183) + ' open perps ' + F.signed(pv.unrealized));
    day.className = U.tone(pv.unrealized) || 'dim';
    pv.rows.forEach(function (r) {
      var c = s.cells[r.sym];
      if (!c) return;
      setText(c.mark, r.stale ? DASH : F.price(r.mark, dpOf(r.sym)));
      setText(c.pnl, r.stale ? DASH : F.signed(r.pnl)); c.pnl.className = U.tone(r.pnl);
      setText(c.pct, r.stale ? DASH : F.pct(r.pnlPct)); c.pct.className = U.tone(r.pnl);
      setText(c.fund, F.money(r.funding)); c.fund.className = r.funding > 0.004 ? 'down' : r.funding < -0.004 ? 'up' : '';
    });
  }

  // ---------------------------------------------------------------- live data
  function onQuote(q) {
    s.quotes[q.sym] = q;
    if (q.sym === s.sym) {
      drawBanner(); drawTicket();
      if (s.candles.length && q.index) {
        var span = s.size * 60000, last = s.candles[s.candles.length - 1], t = Math.floor((q.time || Date.now()) / span) * span, px = q.index;
        if (t > last.t) s.candles.push({ t: t, o: last.c, h: Math.max(last.c, px), l: Math.min(last.c, px), c: px, v: 0 });
        else { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
        if (Date.now() - s.chartAt >= 1000) drawChart();
      }
    }
    drawPositions();
  }
  function watchQuotes() {
    var st = P.perps.state(), syms = [s.sym].concat(Object.keys(st.positions)).filter(function (x, k, all) { return x && all.indexOf(x) === k; }).sort();
    if (syms.join(',') === s.watched) return;
    s.watched = syms.join(',');
    if (s.stopQuotes) s.stopQuotes();
    s.stopQuotes = X.watch(syms, onQuote);
  }
  function show(sym) {
    var c = X.find(sym);
    if (!c) return false;
    if (c.sym === s.sym) return true;
    s.stops.forEach(function (stop) { stop(); });
    s.stops = [];
    if (s.bookStop) { s.bookStop(); s.bookStop = null; }
    s.sym = c.sym; s.c = c; s.candles = []; s.tape = []; s.lastShown = 0; s.chartError = ''; s.bookRows = null; s.lastBook = null; s.bookDepth = 0;
    $('pp-pick').value = c.sym;
    pref('perp', c.sym);
    try {
      var url = new URL(location.href);
      url.searchParams.set('m', 'perps'); url.searchParams.set('s', c.sym);
      history.replaceState(null, '', url.pathname + url.search);
    } catch (e) { /* the address is a nicety */ }
    $('tr-book').textContent = ''; $('tr-book').appendChild(el('p', { class: 'dk-loading', text: 'Loading the book.' }));
    $('pp-qty').value = ''; $('pp-price').value = '';
    drawBanner(); drawTape(); drawTicket();
    if (s.chart) { s.chart.destroy(); s.chart = null; $('tr-chart').appendChild(el('p', { class: 'dk-loading', text: 'Loading prices.' })); }
    watchQuotes();
    var mine = c.sym;
    watchBookAt(bookStep() ? 500 : 25);
    s.stops.push(X.watchTrades(mine, function (list) { if (s.sym !== mine) return; s.tape = list.concat(s.tape).slice(0, 100); drawTape(); }));
    return loadCandles();
  }

  // ---------------------------------------------------------------- start
  function fail(text) {
    $('tr-chart').textContent = ''; $('tr-chart').appendChild(el('p', { class: 'dk-error', text: text }));
    $('tr-book').textContent = ''; $('tr-tape').textContent = '';
    document.documentElement.dataset.ready = '1';
  }
  function start() {
    var list = X.contracts();
    if (!list.length) { fail('The perp price feed could not be reached, so there is nothing to trade here right now. Try again in a minute, or switch to Spot.'); return; }
    var pick = el('select', { id: 'pp-pick', 'aria-label': 'Contract', title: 'Contracts with the largest 24-hour volume first' }, list.map(function (c) {
      return el('option', { value: c.sym, text: c.sym + (nameOf(c.sym) !== c.sym ? '  ' + nameOf(c.sym) : '') });
    }));
    pick.addEventListener('change', function () { show(pick.value); });
    $('tr-pick').replaceChildren(pick);
    typeTabs = U.tabs($('pp-type'), [{ id: 'market', label: 'Market' }, { id: 'limit', label: 'Limit' }], { value: s.type, label: 'Order type', onChange: function (id) { s.type = id; drawTicket(); } });
    var size = pref('size');
    s.size = SIZES.some(function (z) { return z.id === size; }) ? parseInt(size, 10) : 60;
    U.tabs($('tr-sizes'), SIZES, { value: String(s.size), label: 'Candle size', onChange: function (id) { s.size = parseInt(id, 10); pref('size', id); s.candles = []; loadCandles(); } });
    var tab = pref('ptab');
    s.tab = ['positions', 'orders', 'fills', 'activity'].indexOf(tab) >= 0 ? tab : 'positions';
    blotTabs = U.tabs($('tr-tabs'), [{ id: 'positions', label: 'Positions' }, { id: 'orders', label: 'Waiting orders' }, { id: 'fills', label: 'Fills' }, { id: 'activity', label: 'Activity' }],
      { value: s.tab, label: 'Perps blotter', onChange: function (id) { s.tab = id; pref('ptab', id); drawBlotter(); } });
    $('pp-buy').addEventListener('click', function () { s.side = 'buy'; drawTicket(); });
    $('pp-sell').addEventListener('click', function () { s.side = 'sell'; drawTicket(); });
    ['pp-qty', 'pp-price', 'pp-lev'].forEach(function (id) { $(id).addEventListener('input', drawTicket); });
    $('pp-form').addEventListener('submit', submit);
    Array.prototype.forEach.call(document.querySelectorAll('#pp-form [data-pct]'), function (b) { b.addEventListener('click', function () { quick(parseInt(b.dataset.pct, 10)); }); });
    Array.prototype.forEach.call(document.querySelectorAll('#pp-form [data-lev]'), function (b) { b.addEventListener('click', function () { if (!$('pp-lev').disabled) { $('pp-lev').value = b.dataset.lev; drawTicket(); } }); });
    Array.prototype.forEach.call(document.querySelectorAll('#pp-form [data-px]'), function (b) {
      b.addEventListener('click', function () {
        var q = quote(), v = q ? (b.dataset.px === 'bid' ? q.bid : b.dataset.px === 'ask' ? q.ask : (q.bid && q.ask ? (q.bid + q.ask) / 2 : q.mark)) : 0;
        if (v) { $('pp-price').value = String(parseFloat(v.toFixed(dp()))); drawTicket(); }
      });
    });
    P.on(function (account, ev) {
      if (ev.type === 'perp' && ev.kind === 'fill' && ev.fill.how.indexOf('liquidated') !== 0) {
        U.toast((ev.fill.side === 'buy' ? 'Bought ' : 'Sold ') + F.qty(ev.fill.qty) + ' ' + ev.fill.sym + ' perp at ' + F.money(ev.fill.price, dpOf(ev.fill.sym)) +
          (ev.fill.pnl ? ', result ' + F.signed(ev.fill.pnl) : '') + (ev.fill.how === 'history' ? ' (from price history).' : '.'), 'ok');
      }
      if (ev.type === 'perp' && ev.kind === 'note') U.toast(ev.text, ev.text.indexOf('Liquidated') === 0 || ev.text.indexOf('cancelled') > 0 ? 'bad' : '');
      $('tr-unsaved').hidden = P.persistent;
      watchQuotes(); drawBlotter(); drawTicket();
      if (s.candles.length) drawChart();
    });
    $('tr-unsaved').hidden = P.persistent;
    drawBlotter();
    P.perps.attach(X);
    var saved = pref('perp'), want = U.params().s;
    var first = (want && X.find(want)) ? want : (saved && X.find(saved)) ? saved : X.find('BTC') ? 'BTC' : list[0].sym;
    Promise.resolve(show(first)).then(function () { document.documentElement.dataset.ready = '1'; });
  }

  document.documentElement.dataset.mode = 'perps';
  buildBanner();
  buildTicket();
  $('tr-rules').appendChild(el('li', { text: P.RULES.text[0] }));
  R.text.forEach(function (t) { $('tr-rules').appendChild(el('li', { text: t })); });
  $('tr-rules').appendChild(el('li', { text: 'Perps use the same play money as Spot. Your account, with every position, is on the Portfolio page.' }));
  $('tr-portfolio').setAttribute('href', 'portfolio' + (M.mock ? '?mock=1' : ''));
  var src = $('tr-src');
  function drawStatus() { var st = X.status(); setText(src, st.state === 'mock' ? 'Simulated prices' : st.state === 'live' ? 'Kraken Futures, live' : st.text); src.title = st.source; }
  X.onStatus(drawStatus);
  Promise.all([M.ready, X.ready]).then(function () { drawStatus(); start(); }).catch(function () { fail('The page could not start. Try again in a minute.'); });
})();
