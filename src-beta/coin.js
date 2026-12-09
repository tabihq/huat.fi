// Coin facts on the Price chart page. When the name being charted is a coin, the cells beside the Ticker box give
// its average price and rank, market value, fully diluted value, trading volume, supply, the all-time high and low,
// and how the price has moved. facts.js draws the cells.
//
// The figures are read by the visitor's browser from CoinGecko's free public API: no key, no account, and nothing of
// CoinGecko's is kept in this repository. CoinGecko's terms ask for the credit "Powered by CoinGecko" beside its data,
// in text of size 10 or larger: it is in the first cell, beside the price (.cf-credit in chart.html), and has to stay there. Requests are
// kept few, because the free service allows a network only a handful a minute: one when a coin is shown, which
// brings the coins of the price tape along, then one every two minutes while the page is in view. Answers are kept
// in the browser tab, so turning pages or going back to a coin asks nothing new. The value of all coins together,
// for the "share of all crypto", is asked for at most every ten minutes.
//
// For TradingView's series of the whole market (CRYPTOCAP:TOTAL, TOTAL2 and TOTAL3: all coins, all but Bitcoin, all
// but Bitcoin and Ether) the cells give that value, the 24-hour change and volume of all coins, and the shares of
// Bitcoin, Ether, the two large dollar coins and all the rest. They come from that same ten-minute request; the
// values without Bitcoin, or without Bitcoin and Ether, are worked out here from the shares.
//
// A page with mock=1 in its address (the tests) contacts nobody: it shows made-up figures, marked as simulated.
//
//   HuatCoin.coinOf('COINBASE:BTCUSD')   'BTC', or '' when the name is not a coin
//   HuatCoin.facts(coin, total)          what the cells say for one coin as CoinGecko answers it, as plain text
//   HuatCoin.marketOf('CRYPTOCAP:TOTAL2')  'TOTAL2', or '' when the name is not a series of the whole market
//   HuatCoin.market(world, 'TOTAL2')     what the cells say for such a series, given the whole-market figures as kept here
//   HuatCoin.show('COINBASE:BTCUSD')     shows the cells for this name, or hides them; a promise that settles when done
//   HuatCoin.mock                        true when the figures are made up
(function () {
  'use strict';
  var F = window.HuatUI && window.HuatUI.fmt;
  if (!F) return;                                   // ui.js and facts.js are loaded before this file
  var API = 'https://api.coingecko.com/api/v3';
  var mock = /(^|[?&])mock=1(&|$)/.test(String(location.search));

  // ---- which names are coins. TradingView writes a name as EXCHANGE:PAIR. On a crypto exchange every pair counts;
  // anywhere else (a broker's BTCUSD, or a pair typed without an exchange) only the well-known coins below do, so
  // that EURUSD, XAUUSD or a share never brings up the facts of some small coin with the same letters.
  var VENUES = {};
  ('COINBASE KRAKEN BINANCE BINANCEUS BITSTAMP BITFINEX BYBIT OKX KUCOIN GEMINI MEXC GATEIO GATE HTX BITGET CRYPTO ' +
   'CRYPTOCOM POLONIEX UPBIT BITHUMB BINGX PHEMEX DERIBIT BITMEX HYPERLIQUID WHITEBIT LBANK BITFLYER BITVAVO COINEX ' +
   'BITMART BLOFIN PIONEX BITTREX BITKUB BITSO COINW TOKOCRYPTO UNISWAP UNISWAP3ETH PANCAKESWAP RAYDIUM').split(' ').forEach(function (v) { VENUES[v] = 1; });
  var KNOWN = {};
  ('BTC ETH USDT USDC XRP BNB SOL DOGE ADA TRX AVAX LINK DOT LTC BCH XLM XMR TON SUI HBAR UNI AAVE NEAR APT ATOM ETC ' +
   'FIL ARB OP PEPE SHIB HYPE TEL ZEC DASH ALGO ICP INJ SEI TIA RENDER MKR LDO CRO KAS TAO ENA ONDO WLD POL MATIC ' +
   'STX IMX GRT VET XTZ EOS BONK WIF FET JUP').split(' ').forEach(function (c) { KNOWN[c] = 1; });
  var QUOTES = ['FDUSD', 'USDT', 'USDC', 'USD', 'EUR', 'GBP', 'JPY', 'KRW', 'TRY', 'BRL', 'AUD', 'CAD', 'CHF', 'BTC', 'ETH', 'DAI', 'TUSD', 'BUSD'];
  var MONEY = { USD: 1, EUR: 1, GBP: 1, JPY: 1, CHF: 1, AUD: 1, CAD: 1, NZD: 1, SGD: 1, HKD: 1, KRW: 1, TRY: 1, BRL: 1, MXN: 1, ZAR: 1, CNH: 1, CNY: 1, SEK: 1, NOK: 1, PLN: 1 };
  var ALIAS = { XBT: 'BTC', XDG: 'DOGE' };          // Kraken's own letters for two coins

  // The coin of a pair is what is left when the money it is priced in is taken off the end: BTCUSD, BTCUSDT, BTCEUR,
  // ETHBTC. Some pairs can be read two ways (DOTUSD is DOT in dollars, not DO in TUSD): a well-known coin wins, and
  // after that the order of QUOTES.
  function baseOf(pair) {
    var found = '';
    for (var i = 0; i < QUOTES.length; i++) {
      var quote = QUOTES[i], base = pair.length > quote.length && pair.slice(-quote.length) === quote ? pair.slice(0, -quote.length) : '';
      if (!/^[A-Z0-9]{2,12}$/.test(base)) continue;
      base = ALIAS[base] || base;
      if (KNOWN[base]) return base;
      if (!found) found = base;
    }
    return found;
  }
  function coinOf(tv) {
    var m = /^(?:([A-Z0-9_]{1,20}):)?([A-Z0-9.!_]{1,20})$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    if (!m) return '';
    var venue = m[1] || '', name = m[2];
    if (venue === 'CRYPTOCAP') {                     // TradingView's market-value series: CRYPTOCAP:BTC, CRYPTOCAP:BTC.D
      name = name.replace(/\.D$/, '');
      return /^[A-Z0-9]{2,12}$/.test(name) && !/^(TOTAL|OTHERS)/.test(name) ? ALIAS[name] || name : '';
    }
    var base = baseOf(name.replace(/\.P$/, ''));     // BINANCE:BTCUSDT.P is the perpetual contract on the same coin
    if (!base || MONEY[base]) return '';             // KRAKEN:EURUSD is a currency pair
    return VENUES[venue] || KNOWN[base] ? base : '';
  }
  function marketOf(tv) {                            // TradingView's series of the whole market: all coins, all but Bitcoin, all but Bitcoin and Ether
    var m = /^CRYPTOCAP:(TOTAL[23]?)$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    return m ? m[1] : '';
  }

  // ---- figures as text
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function pos(n) { return isNum(n) && n > 0 ? n : null; }
  function usd(n) { return isNum(n) && n > 0 ? '$' + F.price(n, n >= 1000 ? 0 : undefined) : F.dash; }
  function part(a, b) {                              // a as a percentage of b: 95.8%
    if (!a || !b) return '';
    var p = a / b * 100;
    return F.num(p, p >= 99.95 || p < 0.05 ? 0 : 1) + '%';
  }
  function change(n) { return isNum(n) ? F.pct(n, Math.abs(n) >= 99.95 ? 0 : 1) : F.dash; }
  function day(iso) { var ms = Date.parse(String(iso || '')); return isNum(ms) ? F.date(ms) : ''; }
  function first() { for (var i = 0; i < arguments.length; i++) if (isNum(arguments[i])) return arguments[i]; return null; }

  // What the cells say for one coin. c: a coin as CoinGecko's /coins/markets answers it ({} gives the empty frame).
  // total: the value of all coins together in dollars, when known.
  function facts(c, total) {
    c = c && typeof c === 'object' ? c : {};
    var sym = String(c.symbol || '').toUpperCase().slice(0, 12), rank = pos(c.market_cap_rank);
    var cap = pos(c.market_cap), fdv = pos(c.fully_diluted_valuation), vol = pos(c.total_volume);
    var circ = pos(c.circulating_supply), tot = pos(c.total_supply), max = pos(c.max_supply);
    var supply = !circ ? '' : max ? part(circ, max) + ' of ' + F.compact(max) + ' max'
      : tot && tot > circ * 1.001 ? part(circ, tot) + ' of ' + F.compact(tot) + ' total' : 'no maximum supply';
    var moves = [['24h', first(c.price_change_percentage_24h_in_currency, c.price_change_percentage_24h)], ['7d', c.price_change_percentage_7d_in_currency],
      ['30d', c.price_change_percentage_30d_in_currency], ['1y', c.price_change_percentage_1y_in_currency]];
    var asOf = Date.parse(String(c.last_updated || ''));
    var px = pos(c.current_price), lo = pos(c.low_24h), hi = pos(c.high_24h);
    if (px && lo && px < lo) lo = px;               // CoinGecko refreshes the day's range less often than the price, and the
    if (px && hi && px > hi) hi = px;               // newest price is itself one of the last 24 hours' prices, so it widens the range
    return {
      id: typeof c.id === 'string' ? c.id : '', name: String(c.name || '').slice(0, 60), sym: sym,
      link: typeof c.id === 'string' && c.id ? 'https://www.coingecko.com/en/coins/' + encodeURIComponent(c.id) : '',
      rank: rank ? 'Rank #' + F.num(rank) : '',     // by market cap, among all the coins CoinGecko tracks
      price: usd(c.current_price),
      range: lo && hi ? usd(lo) + ' \u2013 ' + usd(hi) : '',
      asOf: isNum(asOf) ? asOf : null,
      cards: [
        { k: 'Market cap', v: F.compactMoney(cap), s: cap && pos(total) ? part(cap, total) + ' of all crypto' : '',
          title: 'The price times the number of coins in circulation, and how much that is of all the coins CoinGecko tracks together.' },
        { k: 'Fully diluted', v: F.compactMoney(fdv), s: cap && fdv ? F.num(fdv / cap, 2) + '\u00d7 market cap' : '',
          title: 'The price times the total supply: what the market value would be if every coin that exists were in circulation. A figure far above the market cap means many coins are still to be released.' },
        { k: 'Volume, 24h', v: F.compactMoney(vol), s: vol && cap ? part(vol, cap) + ' of market cap' : '',
          title: 'The value traded in the last 24 hours, added up over the exchanges CoinGecko tracks.' },
        { k: 'Circulating', v: circ ? F.compact(circ) + (sym ? ' ' + sym : '') : F.dash, s: supply,
          title: 'Coins in public hands now, and how much that is of the most there can ever be, or of the total made so far.' },
        { k: 'All-time high', v: usd(c.ath), n: pos(c.ath) && isNum(c.ath_change_percentage) ? change(c.ath_change_percentage) : '', s: day(c.ath_date),
          title: 'The highest average price CoinGecko has recorded, how far the price is from it now, and the day it was reached.' },
        { k: 'All-time low', v: usd(c.atl), s: day(c.atl_date),
          title: 'The lowest average price CoinGecko has recorded, and the day.' }
      ],
      moves: moves.map(function (m) { return { k: m[0], v: change(m[1]), tone: isNum(m[1]) ? (m[1] > 0 ? 'up' : m[1] < 0 ? 'down' : '') : '' }; })
    };
  }

  // What the cells say for a series of the whole market. g: the whole-market figures as kept here, { usd, vol, chg,
  // btc, eth, usdt, usdc, coins, markets, asOf }: the value of all coins and the 24-hour volume in dollars, the
  // 24-hour change and the shares of four coins in per cent ({} gives the empty frame).
  var WHOLE = {
    TOTAL: { name: 'All crypto', tag: 'market value', less: [], how: '' },
    TOTAL2: { name: 'Crypto without Bitcoin', tag: '', less: ['btc'], how: 'less Bitcoin' },
    TOTAL3: { name: 'Crypto without BTC and ETH', tag: '', less: ['btc', 'eth'], how: 'less BTC and ETH' }
  };
  function share(p) { return isNum(p) && p >= 0 && p <= 100 ? F.num(p, 1) + '%' : F.dash; }
  function market(g, which) {
    var w = Object.prototype.hasOwnProperty.call(WHOLE, which) ? WHOLE[which] : null;
    if (!w) return null;
    g = g && typeof g === 'object' ? g : {};
    var all = pos(g.usd), vol = pos(g.vol), off = 0, whole = !!all;
    w.less.forEach(function (c) { if (pos(g[c]) && g[c] < 100) off += g[c]; else whole = false; });
    var usdt = pos(g.usdt), usdc = pos(g.usdc), dollars = usdt || usdc ? (usdt || 0) + (usdc || 0) : null;
    var rest = pos(g.btc) && isNum(g.eth) && dollars !== null ? Math.max(0, 100 - g.btc - g.eth - dollars) : null;
    function of(p) { return all && isNum(p) ? F.compactMoney(all * p / 100) : ''; }
    return {
      name: w.name, tag: w.tag, value: F.compactMoney(whole ? all * (1 - off / 100) : null), asOf: pos(g.asOf),
      sub: !all ? '' : w.how ? 'all crypto ' + F.compactMoney(all) + ' ' + w.how : pos(g.coins) ? F.num(g.coins) + ' coins' + (pos(g.markets) ? ' on ' + F.num(g.markets) + ' exchanges' : '') : 'all coins together',
      cards: [
        { k: 'All crypto, 24h', v: change(g.chg), s: isNum(g.chg) ? 'change in dollar value' : '', tone: isNum(g.chg) ? (g.chg > 0 ? 'up' : g.chg < 0 ? 'down' : '') : '',
          title: 'How the value of all coins together, in US dollars, has changed over the last 24 hours.' },
        { k: 'Volume, 24h', v: F.compactMoney(vol), s: vol && all ? part(vol, all) + ' of market value' : '',
          title: 'The value of all coins traded in the last 24 hours, added up over the exchanges CoinGecko tracks, and how much that is of the value of all coins.' },
        { k: 'Bitcoin', v: share(g.btc), s: of(g.btc), title: 'Bitcoin\u2019s share of the value of all coins, often called its dominance, and its market value.' },
        { k: 'Ether', v: share(g.eth), s: of(g.eth), title: 'Ether\u2019s share of the value of all coins, and its market value.' },
        { k: usdt && !usdc ? 'USDT' : usdc && !usdt ? 'USDC' : 'USDT + USDC', v: share(dollars), s: of(dollars),
          title: 'The share of the two largest dollar coins, Tether and USDC, together: dollars parked inside crypto.' },
        { k: 'All other coins', v: share(rest), s: of(rest), title: 'What is left for every other coin: 100% less Bitcoin, Ether and the dollar coins beside it.' }
      ]
    };
  }

  // ---- made-up figures for a page on simulated prices: round numbers, not anybody's data
  var MOCK = {
    BTC: { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', current_price: 50000, market_cap: 1000000000000, market_cap_rank: 1, fully_diluted_valuation: 1050000000000,
      total_volume: 40000000000, high_24h: 51000, low_24h: 49000, circulating_supply: 20000000, total_supply: 20000000, max_supply: 21000000,
      ath: 100000, ath_change_percentage: -50, ath_date: '2025-01-15T12:00:00.000Z', atl: 50, atl_date: '2013-07-05T12:00:00.000Z', last_updated: '2026-01-02T12:00:00.000Z',
      price_change_percentage_24h_in_currency: 1.26, price_change_percentage_7d_in_currency: -4.5, price_change_percentage_30d_in_currency: 12, price_change_percentage_1y_in_currency: 150 },
    ETH: { id: 'ethereum', symbol: 'eth', name: 'Ethereum', current_price: 2000, market_cap: 240000000000, market_cap_rank: 2, fully_diluted_valuation: 240000000000,
      total_volume: 12000000000, high_24h: 2050, low_24h: 1950, circulating_supply: 120000000, total_supply: 120000000, max_supply: null,
      ath: 5000, ath_change_percentage: -60, ath_date: '2025-02-20T12:00:00.000Z', atl: 0.4321, atl_date: '2015-10-20T12:00:00.000Z', last_updated: '2026-01-02T12:00:00.000Z',
      price_change_percentage_24h_in_currency: -0.5, price_change_percentage_7d_in_currency: 3, price_change_percentage_30d_in_currency: -8, price_change_percentage_1y_in_currency: -20 }
  }, MOCK_TOTAL = 2000000000000;
  var MOCK_WORLD = { at: 0, usd: MOCK_TOTAL, vol: 80000000000, chg: 1.5, btc: 50, eth: 12, usdt: 5, usdc: 3, coins: 10000, markets: 1000, asOf: Date.parse('2026-01-02T12:00:00.000Z') };

  // ---- what CoinGecko last said, kept in this browser tab only (sessionStorage), so that turning pages or going
  // back to a coin asks nothing new. An answer is used as it is for two minutes. When CoinGecko cannot be reached, an
  // answer up to an hour old is still shown, with its time. Only the fields the cells use are kept, and made-up
  // figures never are.
  var STORE = 'huat.coin.2', FRESH = 120000, KEEP = 3600000, TOTAL_AGE = 600000, RETRY = 60000, AFTER_ERROR = 300000, PATIENCE = 12000;
  var FIELDS = ['id', 'symbol', 'name', 'current_price', 'market_cap', 'market_cap_rank', 'fully_diluted_valuation', 'total_volume', 'high_24h', 'low_24h',
    'circulating_supply', 'total_supply', 'max_supply', 'ath', 'ath_change_percentage', 'ath_date', 'atl', 'atl_date', 'last_updated', 'price_change_percentage_24h',
    'price_change_percentage_24h_in_currency', 'price_change_percentage_7d_in_currency', 'price_change_percentage_30d_in_currency', 'price_change_percentage_1y_in_currency'];
  var kept = null;   // { coins: { BTC: { at, c } }, total: { at, usd, vol, chg, btc, eth, usdt, usdc, coins, markets, asOf } }
  function memory() {
    if (kept) return kept;
    kept = { coins: {}, total: null };
    if (mock) return kept;
    try {
      var saved = JSON.parse(sessionStorage.getItem(STORE) || 'null');
      if (saved && typeof saved === 'object' && saved.coins && typeof saved.coins === 'object' && !Array.isArray(saved.coins)) kept = { coins: saved.coins, total: saved.total || null };
    } catch (e) { /* no storage, or not ours: start empty */ }
    return kept;
  }
  function remember() {
    if (mock) return;
    try { sessionStorage.setItem(STORE, JSON.stringify(kept)); } catch (e) { /* full or switched off: the page works without it */ }
  }
  function known(base) {   // the last answer for a coin, if it is not too old to show
    var e = memory().coins[base], age = e && isNum(e.at) ? Date.now() - e.at : -1;
    return e && e.c && typeof e.c === 'object' && age >= -60000 && age < KEEP ? e : null;
  }
  function totalKept() {
    var t = memory().total, age = t && isNum(t.at) ? Date.now() - t.at : -1;
    return t && pos(t.usd) && age >= -60000 && age < KEEP ? t : null;
  }

  // ---- asking CoinGecko. Its free service without a key allows a network only a handful of requests a minute, and
  // turns the rest away for about half a minute. So one request brings the coin asked for and the coins of the price
  // tape with it: a click on one of those then asks nothing.
  var ALONG = ['BTC', 'ETH', 'SOL', 'XRP'];
  function ask(path) {
    var stop = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = stop ? setTimeout(function () { stop.abort(); }, PATIENCE) : 0;
    return fetch(API + path, stop ? { signal: stop.signal } : undefined).then(function (r) {
      if (!r.ok) throw new Error('CoinGecko answered ' + r.status);
      return r.json();
    }).then(function (data) { clearTimeout(timer); return data; }, function (e) { clearTimeout(timer); throw e; });
  }
  function readCoins(base) {
    var want = [base].concat(ALONG.filter(function (c) { return c !== base; }));
    if (mock) return Promise.resolve(want.map(function (c) { return MOCK[c]; }).filter(Boolean));
    // for each set of letters the best-ranked coin, with its price changes over four periods
    return ask('/coins/markets?vs_currency=usd&symbols=' + want.join(',').toLowerCase() + '&include_tokens=top&price_change_percentage=24h,7d,30d,1y');
  }
  // The whole-market figures, or null: never fails. full: the cells of the whole market need all of them, the share
  // of all crypto only the value.
  function readWorld(full) {
    if (mock) return Promise.resolve(MOCK_WORLD);
    var t = totalKept();
    if (t && Date.now() - t.at < TOTAL_AGE && (!full || isNum(t.btc))) return Promise.resolve(t);
    return ask('/global').then(function (g) {
      var d = g && g.data && typeof g.data === 'object' ? g.data : {}, n = d.total_market_cap && d.total_market_cap.usd;
      var p = d.market_cap_percentage && typeof d.market_cap_percentage === 'object' ? d.market_cap_percentage : {};
      function pct(x) { return isNum(x) && x >= 0 && x <= 100 ? x : null; }
      if (!pos(n)) return t;
      memory().total = { at: Date.now(), usd: n, vol: pos(d.total_volume && d.total_volume.usd), chg: isNum(d.market_cap_change_percentage_24h_usd) ? d.market_cap_change_percentage_24h_usd : null,
        btc: pct(p.btc), eth: pct(p.eth), usdt: pct(p.usdt), usdc: pct(p.usdc), coins: pos(d.active_cryptocurrencies), markets: pos(d.markets), asOf: pos(d.updated_at) ? d.updated_at * 1000 : null };
      remember();
      return memory().total;
    }).catch(function () { return t; });             // the share of all crypto is an extra: without it the card just says less
  }
  function readTotal() { return readWorld(false).then(function (g) { return g ? g.usd : null; }); }
  function rankOf(c) { return pos(c.market_cap_rank) || Infinity; }
  // Files an answer under each coin's letters and gives back what it held. Of two coins with the same letters the
  // better-ranked one is kept.
  function file(list) {
    var got = {}, at = Date.now(), coins = memory().coins;
    (Array.isArray(list) ? list : []).forEach(function (c) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id || typeof c.symbol !== 'string') return;
      var key = c.symbol.toUpperCase();
      if (!/^[A-Z0-9]{2,12}$/.test(key)) return;      // only letters a chart name can have: nothing else is ever looked up
      if (!got[key] || rankOf(c) < rankOf(got[key])) got[key] = c;
    });
    Object.keys(got).forEach(function (key) {
      var slim = {};
      FIELDS.forEach(function (f) { if (got[key][f] !== undefined) slim[f] = got[key][f]; });
      coins[key] = { at: at, c: slim };
      got[key] = slim;
    });
    Object.keys(coins).forEach(function (key) { var e = coins[key]; if (!e || !isNum(e.at) || at - e.at >= KEEP) delete coins[key]; });   // too old to show: out
    remember();
    return got;
  }

  // ---- the cells beside the Ticker box (facts.js draws them)
  var S = window.HuatFacts;
  var now = null, turn = 0;   // now: { base, coin, total, tried, wait, none, failed, fails } for a coin, { market, g, tried, wait, failed, fails } for the whole market; turn: an answer to an older question is not drawn
  var SORRY = 'The coin facts could not be loaded just now: CoinGecko did not answer, most likely because it limits how often one network may ask. They are tried again shortly.';
  var ABOUT = 'CoinGecko\u2019s price is an average over many exchanges, so it can differ a little from the exchange charted below. The rank is the coin\u2019s place by market cap among all the coins CoinGecko tracks.';
  function draw() {
    if (!now || !S) return;
    if (now.market) { drawMarket(); return; }
    var f = now.coin ? facts(now.coin, now.total) : null;
    if (!f && (now.none || now.failed)) {
      S.show('coin', { message: now.none ? 'CoinGecko lists no coin with the letters ' + now.base + ', so there are no coin facts for this chart.' : SORRY });
      return;
    }
    var shown = f || facts({}, null), late = !!f && now.failed, at = f && f.asOf ? F.time(f.asOf).slice(0, 5) : '';
    S.show('coin', {
      head: {
        name: f && f.name ? f.name : now.base, href: f ? f.link : '', hrefTitle: 'Open this coin\u2019s page on CoinGecko', outside: true, tag: f ? f.rank : '',
        fresh: at ? 'as of ' + at + (late ? ', not refreshed' : '') : '', freshTitle: late ? SORRY : 'The time of CoinGecko\u2019s figures, on your clock',
        v: f ? f.price : F.dash, s: f ? 'average price' + (f.range ? ' \u00b7 24h ' + f.range : '') : 'Loading the coin facts\u2026',
        credit: { text: 'Powered by CoinGecko', href: 'https://www.coingecko.com' }, sim: mock, title: ABOUT   // the credit in the words CoinGecko's terms ask for
      },
      cells: shown.cards,                              // the empty frame at first, so the chart does not jump when the figures arrive
      moves: { label: 'Price change', title: 'How the average price has moved over the last 24 hours, 7 days, 30 days and year.', list: shown.moves }
    });
  }
  function drawMarket() {
    if (!now.g && now.failed) { S.show('coin', { message: SORRY }); return; }
    var f = market(now.g, now.market), late = !!now.g && now.failed, at = f.asOf ? F.time(f.asOf).slice(0, 5) : '';
    S.show('coin', {
      head: {
        name: f.name, tag: f.tag, fresh: at ? 'as of ' + at + (late ? ', not refreshed' : '') : '', freshTitle: late ? SORRY : 'The time of CoinGecko\u2019s figures, on your clock',
        v: f.value, s: now.g ? f.sub : 'Loading the market figures\u2026',
        credit: { text: 'Powered by CoinGecko', href: 'https://www.coingecko.com' }, sim: mock,   // the credit in the words CoinGecko's terms ask for
        title: 'The value of all the coins CoinGecko tracks, added together, in US dollars' + (now.market === 'TOTAL' ? '' : ', less the share of ' + (now.market === 'TOTAL2' ? 'Bitcoin' : 'Bitcoin and Ether') + ': worked out here from CoinGecko\u2019s figures') +
          '. TradingView works out the series charted below from its own list of coins, so the two differ a little.'
      },
      cells: f.cards
    });
  }
  function missed(cur) { cur.failed = true; cur.wait = cur.fails++ ? AFTER_ERROR : RETRY; }   // asked once more after a minute, then every five
  function load() {
    var mine = ++turn, cur = now;
    cur.tried = Date.now();
    if (cur.market) {
      return readWorld(true).then(function (g) {
        if (mine !== turn) return;
        if (g) cur.g = g;
        if (g && isNum(g.btc) && Date.now() - g.at < TOTAL_AGE) { cur.failed = false; cur.fails = 0; cur.tried = g.at; cur.wait = TOTAL_AGE + 20000; }   // asked again when these are ten minutes old
        else missed(cur);
        draw();
      });
    }
    return Promise.all([readCoins(cur.base), readTotal()]).then(function (got) {
      var filed = file(got[0]);                      // kept even when the visitor has moved on to another coin meanwhile
      if (mine !== turn) return;
      if (filed[cur.base]) { cur.coin = filed[cur.base]; cur.total = got[1]; cur.none = cur.failed = false; cur.fails = 0; cur.wait = FRESH; }
      else if (cur.coin) missed(cur);                // the coin was in the answer before: its last figures stay, marked as not refreshed
      else { cur.none = true; cur.failed = false; cur.wait = KEEP; }   // a name CoinGecko does not know is not asked for again and again
      draw();
    }, function () {
      if (mine !== turn) return;
      missed(cur);
      draw();
    });
  }
  function showMarket(whole) {
    if (now && now.market === whole) return Promise.resolve();
    var g = mock ? MOCK_WORLD : totalKept();
    if (g && !isNum(g.btc)) g = null;                // kept for the share of all crypto only: not enough for these cells
    turn++;
    now = { market: whole, base: '', g: g, tried: g ? g.at : 0, wait: TOTAL_AGE + 20000, failed: false, fails: 0 };
    draw();                                          // at once: the last figures if there are any, else the empty frame
    return g && (mock || Date.now() - g.at < TOTAL_AGE) ? Promise.resolve() : load();
  }
  function show(tv) {
    var base = coinOf(tv), whole = base ? '' : marketOf(tv);
    if (!S || !document.getElementById('cf')) return Promise.resolve();   // a page without the cells
    if (whole) return showMarket(whole);
    if (!base) { now = null; turn++; S.hide('coin'); return Promise.resolve(); }
    if (now && now.base === base) return Promise.resolve();   // the same coin on another exchange: nothing new to ask
    var last = known(base), total = totalKept();
    turn++;                                          // an answer still on its way for the coin before is kept but not drawn
    now = { base: base, coin: last ? last.c : null, total: mock ? MOCK_TOTAL : total ? total.usd : null, tried: last ? last.at : 0, wait: FRESH, none: false, failed: false, fails: 0 };
    draw();                                          // at once: the last figures if there are any, else the empty frame
    return last && Date.now() - last.at < FRESH ? Promise.resolve() : load();
  }
  function due() { return now && !mock && !document.hidden && Date.now() - now.tried >= now.wait; }
  setInterval(function () { if (due()) load(); }, 15000);
  document.addEventListener('visibilitychange', function () { if (due()) load(); });

  window.HuatCoin = Object.freeze({ coinOf: coinOf, marketOf: marketOf, facts: facts, market: market, show: show, mock: mock });
})();
