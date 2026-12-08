// The price tape under the header of every page except Markets, which has its own. It is TradingView's framed
// ticker tape with its credit line as TradingView draws it. A click on a price opens, in a new browser tab, the page
// that suits where the visitor is: Research from Research, Screener and Portfolio, Trade from Trade, and the Chart
// page from every other page. TradingView's link carries the name as ?tvwidgetsymbol=EXCHANGE:TICKER. The first half
// of this file, which runs before the page's own script, turns that into the page's own address, or passes the visitor
// on to the Chart page when the page has nothing for that name (an index on Research, for example).
(function () {
  'use strict';
  var SYMBOLS = [
    ['FOREXCOM:SPXUSD', 'S&P 500'], ['FOREXCOM:NSXUSD', 'Nasdaq 100'], ['FOREXCOM:DJI', 'Dow 30'], ['OANDA:US2000USD', 'Russell 2000'], ['CAPITALCOM:VIX', 'VIX'], ['CAPITALCOM:DXY', 'Dollar index'],
    ['NASDAQ:NVDA', 'NVDA'], ['NASDAQ:AAPL', 'AAPL'], ['NASDAQ:MSFT', 'MSFT'], ['NASDAQ:AMZN', 'AMZN'], ['NASDAQ:GOOGL', 'GOOGL'], ['NASDAQ:META', 'META'], ['NASDAQ:TSLA', 'TSLA'],
    ['OANDA:XAUUSD', 'Gold'], ['OANDA:XAGUSD', 'Silver'], ['TVC:USOIL', 'WTI oil'], ['TVC:UKOIL', 'Brent oil'], ['OANDA:NATGASUSD', 'Natural gas'], ['OANDA:XCUUSD', 'Copper'],
    ['COINBASE:BTCUSD', 'BTC'], ['COINBASE:ETHUSD', 'ETH'], ['COINBASE:SOLUSD', 'SOL'], ['COINBASE:XRPUSD', 'XRP']
  ];
  var SHARES = { NASDAQ: 1, NYSE: 1, AMEX: 1 }, COINS = { COINBASE: 1, KRAKEN: 1 };
  function pageName(path) { var m = /([a-z-]+)(?:\.html)?\/?$/.exec(String(path)); return m ? m[1] : ''; }
  function target(page) { return page === 'research' || page === 'screener' || page === 'portfolio' ? 'research' : page === 'trade' ? 'trade' : 'chart'; }
  // What a page does with a name clicked in the tape: { query } to show it itself, or { go } to pass it on to the Chart page.
  function route(page, tv) {
    var m = /^([A-Z0-9_]{1,20}):([A-Z0-9.!_]{1,20})$/.exec(String(tv || '').toUpperCase());
    if (!m) return null;
    var sym = m[1] + ':' + m[2], coin = COINS[m[1]] && /USD$/.test(m[2]) ? m[2].replace(/USD$/, '') : '';
    if (page === 'research' && SHARES[m[1]]) return { query: '?s=' + encodeURIComponent(m[2]) };
    if (page === 'trade' && SHARES[m[1]]) return { query: '?s=' + encodeURIComponent(m[2]) };
    if (page === 'trade' && coin) return { query: '?s=' + encodeURIComponent(coin) };
    if (page === 'research' || page === 'trade') return { go: 'chart?t=' + encodeURIComponent(sym) + '&from=' + page };
    return { query: '?t=' + encodeURIComponent(sym) };
  }
  window.HuatTape = Object.freeze({ route: route, pageName: pageName, target: target });

  var page = pageName(location.pathname), q, note = '';
  try { q = new URLSearchParams(location.search); } catch (e) { return; }
  if (q.get('tvwidgetsymbol')) {
    var r = route(page, q.get('tvwidgetsymbol')), mock = q.get('mock') === '1' ? '&mock=1' : '';   // simulated prices stay simulated
    if (r && r.go) { location.replace(r.go + mock); return; }
    try { history.replaceState(null, '', location.pathname + (r ? r.query + mock : mock ? '?mock=1' : '')); } catch (e2) { /* the address is a nicety */ }
  }
  if (page === 'chart' && (q.get('from') === 'research' || q.get('from') === 'trade') && q.get('t')) {
    note = (q.get('from') === 'research' ? 'Research has no company page for ' : 'The paper desk does not trade ') + String(q.get('t')).replace(/[^A-Za-z0-9:.!_]/g, '').slice(0, 40) + ', so this is its price chart.';
  }

  function build() {
    var header = document.querySelector('header');
    if (!header || document.querySelector('.tape')) return;   // Markets has its own tape
    var box = document.createElement('div'), inner = document.createElement('div'), tag = document.createElement('script');
    box.className = 'tape tape-f tradingview-widget-container';
    inner.className = 'tradingview-widget-container__widget';
    tag.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js';
    tag.async = true;
    tag.text = JSON.stringify({
      symbols: SYMBOLS.map(function (s) { return { proName: s[0], title: s[1] }; }),
      showSymbolLogo: false, isTransparent: true, displayMode: 'regular', colorTheme: 'dark', locale: 'en',
      largeChartUrl: new URL(target(page), location.href).href
    });
    box.setAttribute('data-opens', new URL(target(page), location.href).href);
    box.setAttribute('data-names', String(SYMBOLS.length));
    box.appendChild(inner);
    if (q.get('mock') !== '1') box.appendChild(tag);   // a page on simulated prices (the tests) does not load the live tape
    header.parentNode.insertBefore(box, header.nextSibling);   // outside main, so it spans the window on every page
    if (note) { var p = document.createElement('p'); p.className = 'note'; p.id = 'tape-note'; p.setAttribute('role', 'status'); p.textContent = note; box.parentNode.insertBefore(p, box.nextSibling); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
