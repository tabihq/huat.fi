// HuatPerps: prices of perpetual futures for the paper-trading desk.
// Source: Kraken's public WebSocket feed (wss://uws.kraken.com/v2/public, asset class "derivatives"), read straight from
// the visitor's browser, with no key. Which contracts exist and their decimals are read from the feed when it is first
// used. Nothing of Kraken's is kept in this site's files. A browser cannot ask this feed for history.
//
// SETUP (read once when this script loads, optional)
//   window.HUAT_PERPS = { mock: true }
//   Without it, prices are simulated when the page address has mock=1. Simulated figures are invented.
//
// REFERENCE
//   HuatPerps.mock                    true when prices are simulated
//   HuatPerps.ready                   Promise, never rejects: the list of contracts is usable (empty when the feed cannot
//                                     be reached). Reading it opens the connection; nothing is contacted before first use.
//   HuatPerps.contracts()             Contract[]: largest dollar volume of the last 24 hours first, as far as known
//   HuatPerps.find('btc')             Contract or null
//   HuatPerps.quote('BTC')            the latest PerpQuote seen, or null
//   HuatPerps.watch(['BTC'], fn)      fn(quote) about once a second for each contract; returns a function that stops it
//   HuatPerps.watchBook('BTC', 12, fn)      fn({ sym, bids, asks, time }), at most four times a second; returns stop
//   HuatPerps.watchTrades('BTC', fn)        fn([Trade]) with new trades, newest first; returns stop
//   HuatPerps.status()                { state: 'live' | 'slow' | 'offline' | 'mock' | 'idle', text, source, lastOk }
//   HuatPerps.onStatus(fn)            fn(status) when it changes; returns stop
//   HuatPerps.mockControl             mock mode only: { set(sym, { mark, index, rate, spread }), release(sym), step(ms) }
//                                     set holds those figures exactly until they are set again or released; step moves the
//                                     simulated clock on and sends one round of prices
//
//   Contract { sym, contract, name, priceDp, qtyDp, qtyMin, tradable, volume }
//     sym is the coin's ticker (BTC); contract is Kraken's name for it (the letters PF_, the coin as Kraken spells it, USD).
//     volume is the dollar volume of the last 24 hours, or null while it is not known.
//   PerpQuote { sym, contract, bid, ask, last, mark, index, rate, rateNext, nextRate, open, high, low, change, changePct,
//               volume, openInterest, tradable, priceDp, qtyDp, time }
//     mark is the price results and liquidations are judged on; index is the coin's price on ordinary (spot) markets.
//     rate is the funding rate as a fraction per hour (0.0001 is 0.01% an hour); above zero, longs pay shorts.
//     rateNext is the feed's forecast of the next rate, nextRate the time (ms) it starts. A missing figure is null.
//   Level { price, size }    Trade { time, price, size, side: 'buy' | 'sell' }
//
// HOW THE CONNECTION IS KEPT
//   One socket for the page. A ping every 30 seconds; when the socket drops it is opened again after a pause that grows
//   from 1 to 30 seconds, and everything that is being watched is asked for again. It is closed once the tab has been
//   hidden for a minute and opened again when the tab is shown.
(function () {
  'use strict';

  var URL = 'wss://uws.kraken.com/v2/public', SOURCE = 'Kraken Futures public feed';
  var SYM = /^[A-Z0-9][A-Z0-9.]{0,11}$/;
  var conf = (window.HUAT_PERPS && typeof window.HUAT_PERPS === 'object') ? window.HUAT_PERPS : {};
  var mock = typeof conf.mock === 'boolean' ? conf.mock : /(^|[?&])mock=1(&|$)/.test(String(location.search));

  var list = [], bySym = {}, byContract = {}, quotes = {};
  var quoteFns = [], bookFns = [], tradeFns = [];          // { syms | sym, fn }
  var statusFns = [], statusNow = null, lastOk = 0;
  var readyPromise = null, readyDone = null;

  function num(x) { var n = typeof x === 'string' ? parseFloat(x) : x; return typeof n === 'number' && isFinite(n) ? n : null; }
  function pos(x) { var n = num(x); return n !== null && n > 0 ? n : null; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function upper(s) { return String(s || '').trim().toUpperCase(); }
  function call(fn, arg) { try { fn(arg); } catch (e) { /* a page's listener must not break the feed */ } }
  function sortList() {
    list.sort(function (a, b) { return (b.volume || 0) - (a.volume || 0) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0); });
  }
  function setStatus(state, text) {
    if (statusNow && statusNow.state === state && statusNow.text === text) { statusNow.lastOk = lastOk; return; }
    statusNow = { state: state, text: text, source: mock ? 'Simulated prices' : SOURCE, lastOk: lastOk };
    statusFns.slice().forEach(function (fn) { call(fn, status()); });
  }
  function status() {
    if (!statusNow) return { state: mock ? 'mock' : 'idle', text: mock ? 'Simulated perp prices.' : 'Not connected yet.', source: mock ? 'Simulated prices' : SOURCE, lastOk: lastOk };
    return { state: statusNow.state, text: statusNow.text, source: statusNow.source, lastOk: lastOk };
  }
  function giveQuote(q) {
    quotes[q.sym] = q;
    quoteFns.slice().forEach(function (w) { if (w.syms.indexOf(q.sym) >= 0) call(w.fn, q); });
  }
  function giveBook(sym, book) {
    bookFns.slice().forEach(function (w) {
      if (w.sym === sym) call(w.fn, { sym: sym, bids: book.bids.slice(0, w.depth), asks: book.asks.slice(0, w.depth), time: book.time });
    });
  }
  function giveTrades(sym, trades) {
    if (!trades.length) return;
    tradeFns.slice().forEach(function (w) { if (w.sym === sym) call(w.fn, trades.slice()); });
  }
  var DEPTHS = [25, 100, 500, 1000];                       // the book depths the server offers, from 25 up
  function bookDepth(sym) {                                // the smallest of them that covers every watcher of this contract
    var most = 1;
    bookFns.forEach(function (w) { if (w.sym === sym && w.depth > most) most = w.depth; });
    return DEPTHS.filter(function (d) { return d >= most; })[0] || 1000;
  }
  function wantedSyms(kind) {
    var out = [];
    (kind === 'ticker' ? quoteFns : kind === 'book' ? bookFns : tradeFns).forEach(function (w) {
      (w.syms || [w.sym]).forEach(function (s) { if (out.indexOf(s) < 0 && own(bySym, s)) out.push(s); });
    });
    return out;
  }

  // ------------------------------------------------------------------ the simulated feed
  var sim = { clock: 0, timer: null, held: {}, state: {}, seed: 7 };
  // Invented contracts and starting figures. [ticker, name, price, price decimals, size decimals, dollar volume]
  var MOCK = [['BTC', 'Bitcoin', 64000, 1, 4, 900e6], ['ETH', 'Ethereum', 3200, 2, 3, 500e6], ['SOL', 'Solana', 150, 2, 2, 200e6],
    ['XRP', 'XRP', 0.6, 4, 0, 90e6], ['DOGE', 'Dogecoin', 0.15, 5, 0, 40e6]];
  function rnd() { sim.seed = (sim.seed * 1103515245 + 12345) % 2147483648; return sim.seed / 2147483648; }
  function simNow() { return Date.now() + sim.clock; }
  function simSetup() {
    MOCK.forEach(function (m) {
      var c = { sym: m[0], contract: 'MOCK_' + m[0] + 'USD', name: m[1], priceDp: m[3], qtyDp: m[4], qtyMin: Math.pow(10, -m[4]), tradable: true, volume: m[5] };
      list.push(c); bySym[c.sym] = c; byContract[c.contract] = c;
      sim.state[c.sym] = { mark: m[2], index: m[2], rate: 0.00001, spread: m[2] * 0.0002, open: m[2], high: m[2], low: m[2] };
    });
    sortList();
  }
  function simQuote(sym) {
    var c = bySym[sym], s = sim.state[sym], half = s.spread / 2, t = simNow();
    return { sym: sym, contract: c.contract, bid: s.mark - half, ask: s.mark + half, last: s.mark, mark: s.mark, index: s.index, rate: s.rate, rateNext: s.rate,
      nextRate: (Math.floor(t / 3600000) + 1) * 3600000, open: s.open, high: s.high, low: s.low, change: s.mark - s.open, changePct: (s.mark - s.open) / s.open * 100,
      volume: c.volume / s.mark, openInterest: c.volume / s.mark / 4, tradable: c.tradable, priceDp: c.priceDp, qtyDp: c.qtyDp, time: t };
  }
  function simBook(sym) {
    var c = bySym[sym], s = sim.state[sym], step = Math.pow(10, -c.priceDp) * 5, bids = [], asks = [];
    for (var i = 0, n = bookDepth(sym); i < n; i++) {
      var size = Math.max(c.qtyMin, Math.round((1 + (i * 7 % 5)) * 400 / s.mark * Math.pow(10, c.qtyDp)) / Math.pow(10, c.qtyDp));
      if (s.mark - s.spread / 2 - i * step > 0) bids.push({ price: s.mark - s.spread / 2 - i * step, size: size });
      asks.push({ price: s.mark + s.spread / 2 + i * step, size: size });
    }
    return { bids: bids, asks: asks, time: simNow() };
  }
  function simRound(move) {
    var syms = wantedSyms('ticker'), bs = wantedSyms('book'), ts = wantedSyms('trade');
    Object.keys(sim.state).forEach(function (sym) {
      var s = sim.state[sym];
      if (move && !own(sim.held, sym)) {
        s.mark = s.mark * (1 + (rnd() - 0.5) * 0.0006);
        s.index = s.mark * (1 - 0.0001);
      }
      s.high = Math.max(s.high, s.mark); s.low = Math.min(s.low, s.mark);
    });
    lastOk = Date.now();
    syms.forEach(function (sym) { giveQuote(simQuote(sym)); });
    bs.forEach(function (sym) { giveBook(sym, simBook(sym)); });
    ts.forEach(function (sym) {
      var s = sim.state[sym], c = bySym[sym], buy = rnd() > 0.5;
      giveTrades(sym, [{ time: simNow(), price: s.mark + (buy ? 1 : -1) * s.spread / 2, size: Math.max(c.qtyMin, Math.round(rnd() * 300 / s.mark * Math.pow(10, c.qtyDp)) / Math.pow(10, c.qtyDp)), side: buy ? 'buy' : 'sell' }]);
    });
  }
  function simStart() {
    if (sim.timer) return;
    sim.timer = setInterval(function () { simRound(true); }, 1000);
  }
  var mockControl = !mock ? undefined : {
    set: function (sym, v) {
      sym = upper(sym);
      var s = sim.state[sym];
      if (!s || !v) return;
      if (pos(v.mark)) { s.mark = v.mark; if (!pos(v.index)) s.index = v.mark; }
      if (pos(v.index)) s.index = v.index;
      if (num(v.rate) !== null) s.rate = v.rate;
      if (pos(v.spread) || v.spread === 0) s.spread = v.spread;
      if (typeof v.tradable === 'boolean') bySym[sym].tradable = v.tradable;
      sim.held[sym] = true;
      s.high = Math.max(s.high, s.mark); s.low = Math.min(s.low, s.mark);
      giveQuote(simQuote(sym));
      if (wantedSyms('book').indexOf(sym) >= 0) giveBook(sym, simBook(sym));
    },
    release: function (sym) { delete sim.held[upper(sym)]; },
    step: function (ms) { sim.clock += pos(ms) || 0; simRound(false); }
  };

  // ------------------------------------------------------------------ the real feed
  var ws = null, wsOpen = false, wantOpen = false, retry = 0, retryTimer = null, pingTimer = null, hideTimer = null, slowTimer = null;
  var sent = { ticker: {}, book: {}, trade: {} };        // what the server has been asked for on this socket, by contract name
  var books = {}, bookDue = {}, gotList = false, volTimer = null, volAsked = false;

  function time(s) {
    // "2026-01-02T03:04:05.123456789Z": cut the fraction to milliseconds, which every browser reads
    if (typeof s !== 'string') return null;
    var dot = s.indexOf('.'), z = s.charAt(s.length - 1) === 'Z';
    var t = Date.parse(dot > 0 && z ? s.slice(0, dot + 4).replace(/Z$/, '') + 'Z' : s);
    return isFinite(t) ? t : null;
  }
  function send(obj) {
    if (ws && wsOpen) { try { ws.send(JSON.stringify(obj)); } catch (e) { /* the close handler takes over */ } }
  }
  function ask(method, channel, contracts, extra) {
    if (!contracts.length) return;
    var params = { channel: channel, asset_class: 'derivatives', symbol: contracts };
    for (var k in (extra || {})) params[k] = extra[k];
    send({ method: method, params: params });
  }
  // Brings what the server sends in line with what the page is watching.
  function sync() {
    if (!wsOpen || !gotList) return;
    ['ticker', 'book', 'trade'].forEach(function (kind) {
      var want = {}, add = [], drop = [];
      wantedSyms(kind).forEach(function (s) { want[bySym[s].contract] = kind === 'book' ? bookDepth(s) : 1; });
      if (kind === 'book') {       // every request carries its depth, and a contract leaves its old depth before it asks for a new one
        Object.keys(sent.book).forEach(function (c) {
          if (want[c] === sent.book[c]) return;
          ask('unsubscribe', 'book', [c], { depth: sent.book[c] });
          delete sent.book[c]; delete books[c];
        });
        Object.keys(want).forEach(function (c) { if (!own(sent.book, c)) { sent.book[c] = want[c]; ask('subscribe', 'book', [c], { depth: want[c] }); } });
        return;
      }
      Object.keys(want).forEach(function (c) { if (!own(sent[kind], c)) { add.push(c); sent[kind][c] = 1; } });
      Object.keys(sent[kind]).forEach(function (c) {
        if (own(want, c) || (kind === 'ticker' && volTimer)) return;      // while volumes are being collected every ticker stays
        drop.push(c); delete sent[kind][c];
      });
      ask('subscribe', kind, add, null);
      ask('unsubscribe', kind, drop, null);
    });
  }
  function finishReady() { if (readyDone) { var f = readyDone; readyDone = null; f(); } }
  function onInstruments(data) {
    var pairs = data && Array.isArray(data.pairs) ? data.pairs : [];
    var old = bySym;
    list = []; bySym = {}; byContract = {};
    pairs.forEach(function (p) {
      if (!p || typeof p.symbol !== 'string' || p.symbol.indexOf('PF_') !== 0 || p.quote !== 'USD' || typeof p.base !== 'string') return;
      var sym = p.base === 'XBT' ? 'BTC' : p.base.toUpperCase();
      if (!SYM.test(sym) || own(bySym, sym)) return;
      var c = { sym: sym, contract: p.symbol, name: sym, priceDp: Math.max(0, Math.min(10, num(p.price_precision) === null ? 2 : num(p.price_precision))),
        qtyDp: Math.max(0, Math.min(6, num(p.qty_precision) === null ? 0 : num(p.qty_precision))), qtyMin: pos(p.qty_min) || 0,
        tradable: p.status === 'online', volume: own(old, sym) ? old[sym].volume : null };
      list.push(c); bySym[sym] = c; byContract[c.contract] = c;
    });
    sortList();
    gotList = true;
    send({ method: 'unsubscribe', params: { channel: 'instrument', asset_class: 'derivatives' } });
    // One look at every contract's ticker for its 24-hour volume, then only the watched ones stay.
    if (!volAsked && list.length) {
      volAsked = true;
      var all = list.map(function (c) { return c.contract; });
      all.forEach(function (c) { sent.ticker[c] = 1; });
      ask('subscribe', 'ticker', all);
      volTimer = setTimeout(function () { volTimer = null; sortList(); finishReady(); sync(); }, 2500);
    } else finishReady();
    sync();
  }
  function onTicker(d) {
    var c = d && own(byContract, d.symbol) ? byContract[d.symbol] : null;
    if (!c) return;
    var vq = pos(d.volume_quote);
    if (vq !== null) c.volume = vq;
    if (d.suspended === true) c.tradable = false; else if (d.suspended === false) c.tradable = true;
    var bid = pos(d.bid), ask = pos(d.ask), last = pos(d.last), mark = pos(d.mark) || (bid && ask ? (bid + ask) / 2 : last);
    if (!mark) return;
    giveQuote({ sym: c.sym, contract: c.contract, bid: bid, ask: ask, last: last, mark: mark, index: pos(d.index), rate: num(d.relative_funding_rate),
      rateNext: num(d.relative_funding_rate_prediction), nextRate: time(d.next_funding_rate_time), open: pos(d.open), high: pos(d.high), low: pos(d.low),
      change: num(d.change), changePct: num(d.change_pct), volume: pos(d.volume), openInterest: pos(d.open_interest),
      tradable: c.tradable && !!bid && !!ask, priceDp: c.priceDp, qtyDp: c.qtyDp, time: time(d.timestamp) || Date.now() });
  }
  function levels(map, desc) {
    return Object.keys(map).map(function (k) { return { price: parseFloat(k), size: map[k] }; })
      .sort(function (a, b) { return desc ? b.price - a.price : a.price - b.price; });
  }
  function onBook(d, snapshot) {
    var c = d && own(byContract, d.symbol) ? byContract[d.symbol] : null;
    if (!c) return;
    var b = snapshot || !own(books, c.contract) ? (books[c.contract] = { bids: {}, asks: {}, time: 0 }) : books[c.contract];
    ['bids', 'asks'].forEach(function (side) {
      (Array.isArray(d[side]) ? d[side] : []).forEach(function (l) {
        var price = pos(l && l.price), qty = num(l && l.qty);
        if (price === null) return;
        if (qty === null || qty <= 0) delete b[side][price]; else b[side][price] = qty;
      });
    });
    var depth = sent.book[c.contract] || 25;       // the server keeps this many levels a side and says nothing more about the rest: drop them
    ['bids', 'asks'].forEach(function (side) {
      var keys = Object.keys(b[side]);
      if (keys.length > depth) keys.sort(function (x, y) { return side === 'bids' ? y - x : x - y; }).slice(depth).forEach(function (k) { delete b[side][k]; });
    });
    b.time = time(d.timestamp) || Date.now();
    if (bookDue[c.contract]) return;
    bookDue[c.contract] = setTimeout(function () {
      delete bookDue[c.contract];
      var now = books[c.contract];
      if (!now) return;
      var bids = levels(now.bids, true), asks = levels(now.asks, false);
      // an update can leave levels the server has already dropped beyond its depth: keep only what does not cross
      while (bids.length && asks.length && bids[0].price >= asks[0].price) { if (bids.length > asks.length) bids.shift(); else asks.shift(); }
      giveBook(c.sym, { bids: bids, asks: asks, time: now.time });
    }, 250);
  }
  function onTrades(items) {
    var by = {};
    items.forEach(function (d) {
      var c = d && own(byContract, d.symbol) ? byContract[d.symbol] : null, price = pos(d && d.price), size = pos(d && d.qty);
      if (!c || price === null || size === null) return;
      (by[c.sym] = by[c.sym] || []).push({ time: time(d.timestamp) || Date.now(), price: price, size: size, side: d.side === 'sell' ? 'sell' : 'buy' });
    });
    Object.keys(by).forEach(function (sym) { giveTrades(sym, by[sym].sort(function (a, b) { return b.time - a.time; })); });
  }
  function onMessage(ev) {
    var m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    lastOk = Date.now();
    if (statusNow && statusNow.state !== 'live') setStatus('live', 'Live perp prices from Kraken.');
    clearTimeout(slowTimer);
    slowTimer = setTimeout(function () { if (wsOpen) setStatus('slow', 'No perp prices for a while. Waiting.'); }, 8000);
    if (m.method === 'subscribe' && m.success === false && m.result && typeof m.result.symbol === 'string') {
      // a contract the server does not know (any more): stop asking for it
      var gone = own(byContract, m.result.symbol) ? byContract[m.result.symbol] : null;
      if (gone) gone.tradable = false;
      return;
    }
    var data = m.data;
    if (m.channel === 'instrument') { if (m.type === 'snapshot') onInstruments(data); return; }
    if (!Array.isArray(data)) return;
    if (m.channel === 'ticker') data.forEach(onTicker);
    else if (m.channel === 'book') data.forEach(function (d) { onBook(d, m.type === 'snapshot'); });
    else if (m.channel === 'trade') onTrades(data);
  }
  function connect() {
    if (mock || ws || !wantOpen) return;
    clearTimeout(retryTimer);
    var sock;
    try { sock = new WebSocket(URL); } catch (e) { scheduleRetry(); return; }
    ws = sock;
    sock.onopen = function () {
      if (ws !== sock) return;
      wsOpen = true; retry = 0;
      sent = { ticker: {}, book: {}, trade: {} }; books = {};
      setStatus('live', 'Live perp prices from Kraken.');
      clearInterval(pingTimer);
      pingTimer = setInterval(function () { send({ method: 'ping' }); }, 30000);
      if (gotList) sync(); else send({ method: 'subscribe', params: { channel: 'instrument', asset_class: 'derivatives' } });
    };
    sock.onmessage = function (ev) { if (ws === sock) onMessage(ev); };
    sock.onerror = function () { /* onclose follows */ };
    sock.onclose = function () {
      if (ws !== sock) return;
      ws = null; wsOpen = false;
      clearInterval(pingTimer); clearTimeout(slowTimer);
      if (volTimer) { clearTimeout(volTimer); volTimer = null; }
      if (wantOpen) { setStatus('offline', 'The perp price feed is not answering. Trying again.'); scheduleRetry(); }
    };
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    var wait = Math.min(30000, 1000 * Math.pow(2, retry++));
    if (retry >= 3) finishReady();               // the page must not wait for ever on a feed that is not there
    retryTimer = setTimeout(connect, wait);
  }
  function disconnect() {
    wantOpen = false;
    clearTimeout(retryTimer);
    if (ws) { var s = ws; ws = null; wsOpen = false; clearInterval(pingTimer); clearTimeout(slowTimer); try { s.close(); } catch (e) { /* gone already */ } }
    if (volTimer) { clearTimeout(volTimer); volTimer = null; }
  }
  function start() {
    if (!readyPromise) {
      readyPromise = new Promise(function (ok) { readyDone = ok; });
      if (mock) { simSetup(); setStatus('mock', 'Simulated perp prices.'); finishReady(); }
    }
    if (mock) { simStart(); return readyPromise; }
    if (!wantOpen && !(typeof document !== 'undefined' && document.hidden)) { wantOpen = true; connect(); }
    return readyPromise;
  }
  if (!mock && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      clearTimeout(hideTimer);
      if (!readyPromise) return;
      if (document.hidden) {
        hideTimer = setTimeout(function () { disconnect(); setStatus('idle', 'Paused while this tab is hidden.'); }, 60000);
      } else if (!wantOpen) { wantOpen = true; retry = 0; connect(); }
    });
  }

  // ------------------------------------------------------------------ what the pages call
  function changed() { start(); if (mock) return; sync(); }
  function remover(arr, w) {
    return function () {
      var i = arr.indexOf(w);
      if (i >= 0) arr.splice(i, 1);
      if (!mock) sync();
    };
  }
  function watch(syms, fn) {
    if (typeof fn !== 'function') return function () {};
    var w = { syms: (Array.isArray(syms) ? syms : [syms]).map(upper), fn: fn };
    quoteFns.push(w);
    changed();
    w.syms.forEach(function (s) { if (own(quotes, s)) call(fn, quotes[s]); });
    if (mock) w.syms.forEach(function (s) { if (own(bySym, s) && !own(quotes, s)) call(fn, quotes[s] = simQuote(s)); });
    return remover(quoteFns, w);
  }
  function watchBook(sym, depth, fn) {
    if (typeof depth === 'function') { fn = depth; depth = 12; }
    if (typeof fn !== 'function') return function () {};
    var w = { sym: upper(sym), depth: Math.max(1, Math.min(1000, depth | 0 || 12)), fn: fn };
    bookFns.push(w);
    changed();
    if (mock && own(bySym, w.sym)) { var b = simBook(w.sym); call(fn, { sym: w.sym, bids: b.bids.slice(0, w.depth), asks: b.asks.slice(0, w.depth), time: b.time }); }
    return remover(bookFns, w);
  }
  function watchTrades(sym, fn) {
    if (typeof fn !== 'function') return function () {};
    var w = { sym: upper(sym), fn: fn };
    tradeFns.push(w);
    changed();
    return remover(tradeFns, w);
  }

  var api = {
    mock: mock,
    contracts: function () { return list.map(function (c) { return { sym: c.sym, contract: c.contract, name: c.name, priceDp: c.priceDp, qtyDp: c.qtyDp, qtyMin: c.qtyMin, tradable: c.tradable, volume: c.volume }; }); },
    find: function (s) { s = upper(s); return own(bySym, s) ? JSON.parse(JSON.stringify(bySym[s])) : null; },
    quote: function (s) { s = upper(s); return own(quotes, s) ? quotes[s] : null; },
    watch: watch, watchBook: watchBook, watchTrades: watchTrades,
    status: status,
    onStatus: function (fn) {
      if (typeof fn !== 'function') return function () {};
      statusFns.push(fn);
      return function () { statusFns = statusFns.filter(function (x) { return x !== fn; }); };
    },
    mockControl: mockControl
  };
  Object.defineProperty(api, 'ready', { get: start, enumerable: true });
  window.HuatPerps = api;
})();
