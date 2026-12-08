// The price tape under the header of every page: TradingView's tape component (tv-ticker-tape), trimmed to a slim
// strip. TradingView's logo, which links to TradingView, keeps its corner of the strip; the sentence the component
// puts under the prices ("Ticker tape by TradingView") is not shown. That is the site owner's choice: to show it
// again, take out SLIM below and give .tape in style.css its height back. The tape scrolls by itself and can be
// dragged sideways.
//
// A click on a price stays in this tab and depends on the name, not on the page: a company opens Research, anything
// else (an index, VIX, gold, a currency, a coin) opens its price chart. Two pages keep clicks to themselves: on Chart
// every name is charted, and on Trade a name the paper desk trades is loaded in Trade. The component tells the page
// which name was clicked with its own "tv-link-open" event, which TradingView documents for this purpose; nothing
// lies over the tape.
//
// This file is loaded right after the page header, before TradingView's script, because it has to note down where
// the component keeps its inner parts while they are being made (see "inner parts" below).
(function () {
  'use strict';
  var SYMBOLS = ['FOREXCOM:SPXUSD', 'FOREXCOM:NSXUSD', 'FOREXCOM:DJI', 'OANDA:US2000USD', 'CAPITALCOM:VIX', 'CAPITALCOM:DXY',
    'NASDAQ:NVDA', 'NASDAQ:AAPL', 'NASDAQ:MSFT', 'NASDAQ:AMZN', 'NASDAQ:GOOGL', 'NASDAQ:META', 'NASDAQ:TSLA',
    'FX:EURUSD', 'FX:USDJPY', 'OANDA:USDSGD',
    'OANDA:XAUUSD', 'OANDA:XAGUSD', 'TVC:USOIL', 'TVC:UKOIL', 'OANDA:NATGASUSD', 'OANDA:XCUUSD',
    'COINBASE:BTCUSD', 'COINBASE:ETHUSD', 'COINBASE:SOLUSD', 'COINBASE:XRPUSD'];
  var SHARES = { NASDAQ: 1, NYSE: 1, AMEX: 1, BATS: 1, CBOE: 1 }, COINS = { COINBASE: 1, KRAKEN: 1, BINANCE: 1, BITSTAMP: 1 };
  function pageName(path) { var m = /([a-z-]+)(?:\.html)?\/?$/.exec(String(path)); return m ? m[1] : ''; }
  function parse(tv) {
    var m = /^([A-Z0-9_]{1,20}):([A-Z0-9.!_]{1,20})$/.exec(String(tv || '').toUpperCase());
    if (!m) return null;
    return { sym: m[1] + ':' + m[2], ticker: m[2], company: !!SHARES[m[1]], coin: COINS[m[1]] && /USD$/.test(m[2]) ? m[2].replace(/USD$/, '') : '' };
  }
  // Where a clicked name goes. page: the page the visitor is on. traded(ticker): does the paper desk trade it (asked on Trade only).
  // Answers { page: 'research' | 'trade' | 'chart', value, here } where here says the visitor is already on that page.
  function dest(page, tv, traded) {
    var n = parse(tv);
    if (!n) return null;
    var to, value;
    if (page === 'chart') { to = 'chart'; value = n.sym; }
    else if (page === 'trade' && traded && traded(n.company ? n.ticker : n.coin)) { to = 'trade'; value = n.company ? n.ticker : n.coin; }
    else if (page === 'trade') { to = 'chart'; value = n.sym; }
    else if (n.company) { to = 'research'; value = n.ticker; }
    else { to = 'chart'; value = n.sym; }
    return { page: to, value: value, here: to === page, from: to === 'chart' && page === 'research' ? 'research' : '' };
  }
  function address(d, mock) {
    return d.page + (d.page === 'chart' ? '?t=' : '?s=') + encodeURIComponent(d.value) + (d.from ? '&from=' + d.from : '') + (mock && d.page !== 'chart' ? '&mock=1' : '');
  }
  // An address made by the earlier framed tape (?tvwidgetsymbol=...), which may still be open in somebody's tab.
  function route(page, tv) {
    var d = dest(page, tv, function () { return true; });
    if (!d) return null;
    return d.here ? { query: (d.page === 'chart' ? '?t=' : '?s=') + encodeURIComponent(d.value) } : { go: address(d, false) };
  }
  window.HuatTape = Object.freeze({ dest: dest, address: address, route: route, pageName: pageName, symbols: SYMBOLS.slice() });

  var page = pageName(location.pathname), q, note = '';
  try { q = new URLSearchParams(location.search); } catch (e) { return; }
  var mock = q.get('mock') === '1';
  if (q.get('tvwidgetsymbol')) {
    var r = route(page, q.get('tvwidgetsymbol'));
    if (r && r.go) { location.replace(r.go + (mock && r.go.indexOf('chart') !== 0 ? '&mock=1' : '')); return; }
    try { history.replaceState(null, '', location.pathname + (r ? r.query + (mock ? '&mock=1' : '') : mock ? '?mock=1' : '')); } catch (e2) { /* the address is a nicety */ }
  }
  if (page === 'chart' && q.get('from') === 'research' && q.get('t')) {
    note = 'Research has no company page for ' + String(q.get('t')).replace(/[^A-Za-z0-9:.!_]/g, '').slice(0, 40) + ', so this is its price chart.';
  }

  // ---- inner parts: the tape and its pieces (all named tv-...) keep their insides in sealed-off areas of the page.
  // This notes down where each area is when it is made, and changes nothing else about how they work.
  var parts = window.tapeParts = new WeakMap();
  var make = Element.prototype.attachShadow;
  var tape = null;
  // ---- the slim strip: 46 px inside its frame (.tape in style.css). The frame TradingView draws around the prices
  // gives up its own top and bottom edge and padding, every price becomes as tall as the strip with its text in the
  // middle, and the sentence under the prices is not shown. TradingView's logo is left where TradingView puts it.
  // Only this page's tape is trimmed: another TradingView component on the page would keep its own look.
  var SLIM = {
    'tv-attribution-boundary': '.bottom-link { display: none !important; } .border { padding-block: 0 !important; border-block-width: 0 !important; }',
    'tv-ticker-tape': '.ticker-item { block-size: 46px !important; padding-block: 7px !important; }'
  };
  function inTape(el) {
    for (var n = el; n;) { if (n === tape) return true; var home = n.getRootNode ? n.getRootNode() : null; n = home && home.host; }
    return false;
  }
  function slim(el, area) {   // true once the piece is known to belong to the tape and carries the rules
    if (!tape || !area || !inTape(el)) return false;
    if (!area.querySelector('style[data-huat-slim]')) {
      var rule = document.createElement('style');
      rule.setAttribute('data-huat-slim', '');
      rule.textContent = SLIM[el.localName];
      area.appendChild(rule);
    }
    return true;
  }
  Element.prototype.attachShadow = function (options) {
    var area = make.call(this, options), el = this;
    if (this.localName.indexOf('tv-') === 0) parts.set(this, area);
    // a piece made before it is put into the tape is looked at again right after, and keepSlim() below is the safety net
    if (SLIM[this.localName] && !slim(el, area)) Promise.resolve().then(function () { slim(el, area); });
    return area;
  };
  function keepSlim() {
    var area = tape && parts.get(tape), frame = area && area.querySelector('tv-attribution-boundary');
    if (area) slim(tape, area);
    if (frame) slim(frame, parts.get(frame));
  }

  // ---- the tape itself, right under the header, as wide as the window
  var header = document.querySelector('header');
  if (!header || document.getElementById('tape')) return;
  var box = document.createElement('div');
  tape = document.createElement('tv-ticker-tape');
  box.className = 'tape';
  tape.id = 'tape';
  tape.setAttribute('theme', 'dark');
  ['transparent', 'hide-chart', 'hide-logo'].forEach(function (a) { tape.setAttribute(a, ''); });
  tape.setAttribute('item-size', 'compact');
  tape.setAttribute('symbols', SYMBOLS.join(','));
  var live = !mock || q.get('tape') === '1';
  if (live) {   // a page on simulated prices (the tests) does not load the live tape, unless asked with &tape=1
    var tag = document.createElement('script');
    tag.type = 'module';
    tag.src = 'https://widgets.tradingview-widget.com/w/en/tv-ticker-tape.js';
    box.appendChild(tag);
  }
  box.appendChild(tape);
  header.parentNode.insertBefore(box, header.nextSibling);
  if (note) { var p = document.createElement('p'); p.className = 'note tape-note'; p.id = 'tape-note'; p.setAttribute('role', 'status'); p.textContent = note; box.parentNode.insertBefore(p, box.nextSibling); }

  // ---- a click on a price
  var drag = null, moved = false, draggedAt = 0;
  tape.addEventListener('tv-link-open', function (e) {
    var name = e.detail && e.detail.context && e.detail.context.symbol;
    var d = dest(page, name, function (t) { return !!(t && window.HuatMarket && window.HuatMarket.find && window.HuatMarket.find(t)); });
    if (!d) return;                       // not a name we know how to show: TradingView's own link opens as usual
    e.preventDefault();
    if (Date.now() - draggedAt < 400) return;   // the end of a drag is not a click
    if (d.here && typeof window.HuatTapeShow === 'function') { window.HuatTapeShow(d.value); return; }
    location.assign(address(d, mock));
  });

  // ---- dragging: each price is moved by its own animation. Dragging pauses them and winds them all back or forward
  // by the distance dragged; letting go starts them again.
  function movers() {
    var area = parts.get(tape);
    if (!area || !area.getAnimations) return [];
    return area.getAnimations().filter(function (a) {
      var el = a.effect && a.effect.target;
      return el && el.classList && el.classList.contains('ticker-item');
    });
  }
  tape.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    var list = movers();
    if (!list.length) return;
    // how far one full lap is, and how long it takes: that gives the time to wind per pixel dragged
    var ends = list[0].effect.getKeyframes().map(function (k) { return parseFloat((/translateX\((-?[\d.]+)px\)/.exec(k.transform || '') || [])[1]); });
    var lap = list[0].effect.getTiming().duration, far = ends[ends.length - 1] - ends[0];
    if (!(lap > 0) || !far) return;
    drag = { x: e.clientX, list: list, lap: lap, perPx: lap / far, from: list.map(function (a) { return a.currentTime || 0; }) };
    moved = false;
  });
  window.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x;
    if (!moved && Math.abs(dx) < 4) return;   // a click, not a drag
    moved = true;
    tape.classList.add('dragging');
    drag.list.forEach(function (a, i) {
      var t = drag.from[i] + dx * drag.perPx;
      // Never below zero: on letting go the browser would jump such a price back to its start and leave the others
      // where they are, which tears the tape apart. A whole lap further on looks exactly the same.
      while (t < 0) t += drag.lap;
      if (a.playState === 'running') a.pause();
      a.currentTime = t;
    });
  });
  function letGo() {
    if (!drag) return;
    if (moved) { draggedAt = Date.now(); drag.list.forEach(function (a) { a.play(); }); }
    tape.classList.remove('dragging');
    drag = null;
  }
  window.addEventListener('pointerup', letGo);
  window.addEventListener('pointercancel', letGo);
  // a drag that ends on a price must not count as a click on it
  tape.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
  tape.addEventListener('dragstart', function (e) { e.preventDefault(); }, true);

  // ---- even spacing. The tape gives every price a slot of the same width, sized for the longest text it could ever
  // hold, with the text at the slot's left edge; short prices then leave a wide gap. This centres each price in its
  // slot and narrows the slots to fit the longest price actually showing. (The slots must stay equal in width, that
  // is how the tape works out its movement, so the gaps come out close to even rather than identical.)
  var MARGIN = 30, slotNow = 0, slotMax = 0, seen = 0;   // MARGIN: room around the longest price (the slot's own 16 px of padding plus some air)
  function tidy() {
    var area = parts.get(tape);
    var belt = area && area.querySelector('tv-infinite-ticker'), items = area ? area.querySelectorAll('.ticker-item') : [];
    if (!belt || !items.length || drag) return false;
    var widest = 0, narrowest = Infinity, ready = 0;
    items.forEach(function (item) {
      var piece = item.querySelector('tv-ticker-chart-item'), inside = piece && parts.get(piece), row = inside && inside.querySelector('#info');
      if (!row || !row.children.length) return;
      if (!inside.querySelector('style[data-huat]')) {
        var s = document.createElement('style');
        s.setAttribute('data-huat', '');
        s.textContent = '#info { justify-content: center; }';
        inside.appendChild(s);
      }
      var left = Infinity, right = -Infinity;
      for (var i = 0; i < row.children.length; i++) {
        var b = row.children[i].getBoundingClientRect();
        if (b.width) { left = Math.min(left, b.left); right = Math.max(right, b.right); }
      }
      // counted only once the whole text is there: the percent change arrives a moment after the price
      var price = row.querySelector('tv-price-with-change'), shown = price && parts.get(price);
      if (shown && shown.textContent.indexOf('%') > -1 && right - left > 60) {
        widest = Math.max(widest, right - left); narrowest = Math.min(narrowest, right - left); ready++;
      }
    });
    if (ready < items.length) return false;   // some prices have not arrived yet
    if (widest - narrowest < 1) return false;   // all the same width: still the grey placeholders shown while loading
    if (Math.abs(widest - seen) > 1) { seen = widest; return false; }   // still settling: act only on two readings that agree
    if (!slotMax) slotMax = parseInt(belt.getAttribute('dimension'), 10) || 320;   // the tape's own slot width: never go wider
    var slot = Math.max(180, Math.min(slotMax, Math.ceil(widest) + MARGIN));
    if (belt.getAttribute('dimension') !== String(slotNow) || Math.abs(slot - slotNow) > 6) {   // first time, the tape reset it, or the prices grew or shrank
      if (Math.abs(slot - slotNow) > 6) slotNow = slot;
      belt.setAttribute('dimension', slotNow);
      belt.style.setProperty('--td', slotNow + 'px');
    }
    return true;
  }
  if (live) {
    // often while the page loads (prices and fonts arrive in steps), then now and then in case a price gains a digit
    var tries = 0, early = setInterval(function () { keepSlim(); tidy(); if (++tries > 120) clearInterval(early); }, 500);
    setInterval(function () { keepSlim(); tidy(); }, 10000);
  }
})();
