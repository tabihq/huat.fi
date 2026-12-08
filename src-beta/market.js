// HuatMarket: prices for the paper-trading pages.
// Source: Kraken's public market data, read straight from the visitor's browser, with no key. Stocks and funds are
// Kraken's tokenized shares (a token's price follows the share but is not the official exchange price); crypto are
// ordinary USD pairs. Which tokens exist, their decimals and whether each can trade right now are read from Kraken's
// pair listing when the page starts and again every ten minutes. Nothing of Kraken's is kept in this site's files.
//
// SETUP (read once when this script loads, all optional)
//   window.HUAT_MARKET = { mock: true, seed: 7, universe: 'research/universe.json' }
//   Without it, prices are simulated when the page address has mock=1, and the list of names is 'research/universe.json'.
//
// REFERENCE
//   HuatMarket.ready                  Promise, never rejects: the list of instruments is usable
//   HuatMarket.mock                   true when prices are simulated
//   HuatMarket.instruments()          Instrument[]: stocks, then funds, then crypto, each by symbol
//   HuatMarket.find('nvda')           Instrument or null
//   HuatMarket.search('nv', 12)       Instrument[]: exact symbol, symbols that start with the text, names that contain it
//   HuatMarket.researchFile('BRK.B')  'research/BRK-B.json' when company figures exist, otherwise null
//   HuatMarket.quote('NVDA')          Promise<Quote>
//   HuatMarket.quotes(['NVDA','BTC']) Promise<{ SYM: Quote }>: one request per class (per 40 symbols); failures are left out
//   HuatMarket.book('NVDA', 12)       Promise<{ sym, bids: [Level], asks: [Level], time }>: bids highest first, asks lowest first
//   HuatMarket.trades('NVDA', 40)     Promise<[Trade]> newest first
//   HuatMarket.candles('NVDA', 60, since)   Promise<[Candle]> oldest first; minutes is 1, 5, 15, 60, 240 or 1440; since in ms
//                                     is optional; only the latest 720 candles of each size exist
//   HuatMarket.watch(['NVDA'], fn)    fn(quote) for every fresh quote; returns a function that stops it
//   HuatMarket.watchBook('NVDA', 12, fn)    fn({ sym, bids, asks, time }); returns stop
//   HuatMarket.watchTrades('NVDA', fn)      fn([Trade]) with trades not seen before, newest first; returns stop
//   HuatMarket.status()               { state: 'live' | 'slow' | 'offline' | 'mock', text, source, lastOk }
//   HuatMarket.onStatus(fn)           fn(status) when it changes; returns stop
//   HuatMarket.mockControl            mock mode only: { setPrice(sym, price), setOpen(sym, price), setTradable(sym, yes, why), step(ms) }
//                                     setPrice holds the price exactly there until it is set again; step moves the simulated clock on
//
//   Instrument { sym, name, cls: 'stock' | 'etf' | 'crypto', sector, pair, priceDp, qtyDp, research }
//   Quote { sym, last, bid, ask, bidSize, askSize, mark, open, high, low, vol, change, changePct, refLabel, time, tradable, why }
//     A figure that is missing or zero is null, never 0. mark is the midpoint of bid and ask when both exist and are no
//     more than 2% apart, otherwise last. open is the first price of the UTC day; change = last - open.
//     tradable is false when an order could not fill now (pair not open for trading, no bid or no ask); why says so.
//   Level { price, size }    Trade { time, price, size, side: 'buy' | 'sell' }    Candle { t, o, h, l, c, v }
//   A rejected Promise carries an Error with a plain sentence and a code: 'offline', 'rate', 'unknown-symbol', 'closed', 'bad-data'.
//
// HOW LIVE UPDATES WORK
//   Everything goes through one queue: requests start at least 1.1 seconds apart, one at a time; the same request asked
//   twice is sent once; answers are reused for a moment (quotes 2 s, book 1.5 s, trades 2 s, candles 30 s); what a visitor
//   asked for goes before background polling; a "slow down" answer doubles a pause of up to 30 s. The watch functions
//   poll in a round (quotes per class, then each watched book, then each watched trade list), a round taking at least
//   3 seconds, and stop while the tab is hidden. Kraken's WebSocket is not used: polling is simpler and slow enough.
(function () {
  'use strict';

  var API = 'https://api.kraken.com/0/public/';
  var GAP = 1100, ROUND = 3000, LIST_AGE = 600000, SIZES = [1, 5, 15, 60, 240, 1440];
  var SYM = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
  var conf = (window.HUAT_MARKET && typeof window.HUAT_MARKET === 'object') ? window.HUAT_MARKET : {};
  var mock = typeof conf.mock === 'boolean' ? conf.mock : /(^|[?&])mock=1(&|$)/.test(String(location.search));
  var seed = typeof conf.seed === 'number' && isFinite(conf.seed) ? Math.floor(conf.seed) : 1;
  var relist = typeof conf.relist === 'number' ? conf.relist : 60000;     // tests shorten this
  var universeUrl = typeof conf.universe === 'string' && conf.universe ? conf.universe : 'research/universe.json';

  // Major crypto against the dollar. [symbol, name, decimals shown in a price]
  var CRYPTO = [
    ['BTC', 'Bitcoin', 1], ['ETH', 'Ethereum', 2], ['SOL', 'Solana', 2], ['XRP', 'XRP', 5], ['BNB', 'BNB', 2], ['DOGE', 'Dogecoin', 6],
    ['ADA', 'Cardano', 5], ['TRX', 'TRON', 5], ['AVAX', 'Avalanche', 3], ['LINK', 'Chainlink', 3], ['SUI', 'Sui', 4], ['XLM', 'Stellar', 5],
    ['TON', 'Toncoin', 3], ['DOT', 'Polkadot', 4], ['LTC', 'Litecoin', 2], ['BCH', 'Bitcoin Cash', 2], ['HBAR', 'Hedera', 5], ['UNI', 'Uniswap', 3],
    ['AAVE', 'Aave', 2], ['NEAR', 'NEAR Protocol', 3], ['ATOM', 'Cosmos', 3], ['XMR', 'Monero', 2]
  ];
  // Used only when the site's own list of names cannot be loaded, so the pages still work.
  var FALLBACK = [['AAPL', 'Apple', 'stock'], ['MSFT', 'Microsoft', 'stock'], ['NVDA', 'NVIDIA', 'stock'], ['AMZN', 'Amazon', 'stock'],
    ['GOOGL', 'Alphabet', 'stock'], ['META', 'Meta Platforms', 'stock'], ['TSLA', 'Tesla', 'stock'], ['SPY', 'S&P 500 fund', 'etf'], ['QQQ', 'Nasdaq 100 fund', 'etf']];

  var list = [], bySym = {}, universe = [], universeOk = false, listing = null, listingAt = 0;
  var statusNow = null, statusFns = [], lastOk = 0, fails = 0, backoff = 0;

  function num(x) { var n = typeof x === 'string' ? parseFloat(x) : x; return typeof n === 'number' && isFinite(n) ? n : null; }
  function pos(x) { var n = num(x); return n !== null && n > 0 ? n : null; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function round(x, dp) { var m = Math.pow(10, dp); return Math.round(x * m) / m; }
  function fail(code, text) { var e = new Error(text); e.code = code; return e; }
  function now() { return Date.now(); }

  // ---------------------------------------------------------------- instruments
  function cleanUniverse(data) {
    var rows = data && Array.isArray(data.list) ? data.list : [], out = [], seen = {};
    for (var i = 0; i < rows.length && out.length < 1000; i++) {
      var r = rows[i];
      if (!r || typeof r.sym !== 'string' || !SYM.test(r.sym) || seen[r.sym]) continue;
      seen[r.sym] = 1;
      out.push({ sym: r.sym, name: typeof r.name === 'string' && r.name ? r.name.slice(0, 80) : r.sym, cls: r.cls === 'etf' ? 'etf' : 'stock',
        sector: typeof r.sector === 'string' ? r.sector.slice(0, 60) : '', research: r.research === true });
    }
    return out;
  }
  // Kraken's listing -> { TICKER: { pair, priceDp, qtyDp, status } }. The SPV twins of each token are never kept.
  function cleanListing(result) {
    var out = {}, n = 0;
    if (!result || typeof result !== 'object') return null;
    Object.keys(result).forEach(function (k) {
      var v = result[k];
      if (!v || typeof v !== 'object' || typeof v.wsname !== 'string') return;
      if (/SPV/.test(v.wsname) || /SPV/.test(String(v.base)) || /SPV/.test(String(v.altname))) return;
      var m = /^([A-Z0-9][A-Z0-9.\-]{0,10})x\/USD$/.exec(v.wsname);
      if (!m) return;
      var pd = num(v.pair_decimals), qd = num(v.lot_decimals);
      out[m[1]] = { pair: v.wsname, priceDp: pd !== null && pd >= 0 && pd <= 10 ? Math.floor(pd) : 2, qtyDp: qd !== null && qd >= 0 && qd <= 10 ? Math.floor(qd) : 8,
        status: typeof v.status === 'string' ? v.status.slice(0, 20) : '' };
      n++;
    });
    return n ? out : null;
  }
  function rebuild() {
    var rows = [], known = {};
    var names = universe.length ? universe : FALLBACK.map(function (f) { return { sym: f[0], name: f[1], cls: f[2], sector: '', research: false }; });
    names.forEach(function (u) {
      known[u.sym] = 1;
      var k = listing && own(listing, u.sym) ? listing[u.sym] : null;
      if (listing && !k && !mock) return;                        // on this site's list but Kraken does not offer it
      rows.push({ sym: u.sym, name: u.name, cls: u.cls, sector: u.sector, pair: k ? k.pair : u.sym + 'x/USD', priceDp: k ? k.priceDp : 2, qtyDp: k ? k.qtyDp : 8,
        research: u.research, _status: k ? k.status : 'online' });
    });
    if (listing && universeOk) {
      Object.keys(listing).forEach(function (t) {                // Kraken offers it but this site has no name for it yet
        if (known[t] || !SYM.test(t)) return;
        rows.push({ sym: t, name: t, cls: 'stock', sector: '', pair: listing[t].pair, priceDp: listing[t].priceDp, qtyDp: listing[t].qtyDp, research: false, _status: listing[t].status });
      });
    }
    CRYPTO.forEach(function (c) {
      rows.push({ sym: c[0], name: c[1], cls: 'crypto', sector: 'Crypto', pair: c[0] + '/USD', priceDp: c[2], qtyDp: 8, research: false, _status: 'online' });
    });
    var order = { stock: 0, etf: 1, crypto: 2 };
    rows.sort(function (a, b) { return order[a.cls] - order[b.cls] || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0); });
    list = rows; bySym = {};
    rows.forEach(function (r) { bySym[r.sym] = r; });
  }
  function pub(i) { return { sym: i.sym, name: i.name, cls: i.cls, sector: i.sector, pair: i.pair, priceDp: i.priceDp, qtyDp: i.qtyDp, research: i.research }; }
  function raw(sym) {
    var s = typeof sym === 'string' ? sym.trim().toUpperCase() : '';
    return s && own(bySym, s) ? bySym[s] : null;
  }
  function need(sym) {
    var i = raw(sym);
    if (!i) throw fail('unknown-symbol', (typeof sym === 'string' && sym ? sym.slice(0, 12).toUpperCase() : 'That') + ' is not on the list.');
    return i;
  }
  function search(text, limit) {
    var q = typeof text === 'string' ? text.trim().toUpperCase() : '', n = limit > 0 ? Math.min(limit, 100) : 12;
    if (!q) return list.slice(0, n).map(pub);
    var a = [], b = [], c = [];
    list.forEach(function (i) {
      if (i.sym === q) a.push(i);
      else if (i.sym.indexOf(q) === 0) b.push(i);
      else if (i.name.toUpperCase().indexOf(q) >= 0) c.push(i);
    });
    return a.concat(b, c).slice(0, n).map(pub);
  }

  // ---------------------------------------------------------------- status
  function computeStatus() {
    if (mock) return { state: 'mock', text: 'Simulated prices', source: 'Simulated', lastOk: now() };
    var state = fails >= 2 ? 'offline' : (backoff || fails ? 'slow' : 'live');
    var text = state === 'offline' ? 'Kraken, not reachable' : state === 'slow' ? 'Kraken, slow' : 'Kraken, live';
    if (!universeOk && state === 'live') text = 'Kraken, live (short list)';
    return { state: state, text: text, source: 'Kraken', lastOk: lastOk };
  }
  function touchStatus() {
    var s = computeStatus();
    if (statusNow && statusNow.state === s.state && statusNow.text === s.text) { statusNow = s; return; }
    statusNow = s;
    statusFns.slice().forEach(function (fn) { try { fn(s); } catch (e) { /* a page's listener must not break prices */ } });
  }

  // ---------------------------------------------------------------- the request queue
  var queue = [], inflight = {}, cache = {}, nextAt = 0, pumping = false;
  function call(path, ttl, urgent) {
    var url = API + path, c = own(cache, url) ? cache[url] : null;
    if (c && now() - c.t < ttl) return Promise.resolve(c.data);
    if (own(inflight, url)) { if (urgent) inflight[url].urgent = true; return inflight[url].promise; }
    var job = { url: url, urgent: !!urgent };
    job.promise = new Promise(function (res, rej) { job.res = res; job.rej = rej; });
    job.promise.catch(function () {});              // callers handle it; this keeps a shared failure from being "unhandled"
    inflight[url] = job;
    queue.push(job);
    pump();
    return job.promise;
  }
  function pump() {
    if (pumping || !queue.length) return;
    pumping = true;
    setTimeout(function () {
      var at = -1;
      for (var i = 0; i < queue.length; i++) if (queue[i].urgent) { at = i; break; }
      var job = queue.splice(at < 0 ? 0 : at, 1)[0];
      nextAt = now() + GAP + backoff;
      send(job.url).then(function (data) {
        cache[job.url] = { t: now(), data: data };
        var keys = Object.keys(cache);
        if (keys.length > 80) keys.slice(0, 20).forEach(function (k) { delete cache[k]; });
        lastOk = now(); fails = 0; backoff = 0;
        job.res(data);
      }, function (e) {
        if (e.code === 'rate') backoff = Math.min(30000, backoff ? backoff * 2 : 2000);
        if (e.code === 'offline') fails++;
        nextAt = now() + GAP + backoff;
        job.rej(e);
      }).then(function () {
        delete inflight[job.url];
        pumping = false;
        touchStatus();
        pump();
      });
    }, Math.max(0, nextAt - now()));
  }
  function send(url) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
    return Promise.resolve().then(function () {
      return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined });
    }).then(function (res) {
      if (res.status === 429 || res.status >= 500) throw fail('rate', 'The price service asked us to slow down. Trying again shortly.');
      if (!res.ok) throw fail('bad-data', 'The price service sent something unexpected.');
      return res.json().catch(function () { throw fail('bad-data', 'The price service sent something unexpected.'); });
    }, function () {
      throw fail('offline', 'Prices cannot be reached right now.');
    }).then(function (body) {
      clearTimeout(timer);
      if (!body || typeof body !== 'object') throw fail('bad-data', 'The price service sent something unexpected.');
      var errs = Array.isArray(body.error) ? body.error.join(' ') : '';
      if (/Rate limit|Too many requests|Throttled/i.test(errs)) throw fail('rate', 'The price service asked us to slow down. Trying again shortly.');
      var result = body.result && typeof body.result === 'object' ? body.result : null;
      if (result && Object.keys(result).length) return result;      // a batch with one unknown pair still carries the others
      if (/Unknown asset pair/i.test(errs)) throw fail('unknown-symbol', 'The price service does not know that one.');
      throw fail('bad-data', 'The price service sent something unexpected.');
    }, function (e) { clearTimeout(timer); throw e; });
  }

  // ---------------------------------------------------------------- reading Kraken's answers
  function cls(i) { return i.cls === 'crypto' ? '' : '&asset_class=tokenized_asset'; }
  function norm(k) { return String(k).replace('/', '').toUpperCase(); }
  var ALIAS = { BTCUSD: ['XBTUSD', 'XXBTZUSD'], DOGEUSD: ['XDGUSD', 'XXDGZUSD'], ETHUSD: ['XETHZUSD'], XRPUSD: ['XXRPZUSD'], LTCUSD: ['XLTCZUSD'], XLMUSD: ['XXLMZUSD'], XMRUSD: ['XXMRZUSD'] };
  // Kraken answers under its own spelling of a pair, which is not always the one asked for: find it instead of assuming it.
  function pick(result, i) {
    var want = [norm(i.pair)].concat(ALIAS[norm(i.pair)] || []), keys = Object.keys(result);
    for (var k = 0; k < keys.length; k++) if (keys[k] !== 'last' && want.indexOf(norm(keys[k])) >= 0) return result[keys[k]];
    return null;
  }
  function only(result) {
    var keys = Object.keys(result).filter(function (k) { return k !== 'last'; });
    return keys.length ? result[keys[0]] : null;
  }
  function makeQuote(i, f) {
    var bid = f.bid, ask = f.ask, last = f.last, open = f.open;
    var q = { sym: i.sym, last: last, bid: bid, ask: ask, bidSize: f.bidSize, askSize: f.askSize, mark: null, open: open, high: f.high, low: f.low, vol: f.vol,
      change: null, changePct: null, refLabel: 'since 00:00 UTC', time: now(), tradable: true, why: '' };
    if (bid && ask && ask >= bid && (ask - bid) / ((ask + bid) / 2) <= 0.02) q.mark = round((bid + ask) / 2, Math.min(10, i.priceDp + 2));
    else q.mark = last || (bid && ask && ask >= bid ? round((bid + ask) / 2, i.priceDp) : null);
    if (last && open) { q.change = round(last - open, i.priceDp); q.changePct = (last - open) / open * 100; }
    if (i._status !== 'online') { q.tradable = false; q.why = 'Trading in this token is paused right now, as when its market is closed.'; }
    else if (f.off) { q.tradable = false; q.why = f.off; }
    else if (!bid || !ask) { q.tradable = false; q.why = 'There is no ' + (!bid && !ask ? 'bid or ask' : !bid ? 'bid' : 'ask') + ' right now, so the market looks closed.'; }
    else if (ask < bid) { q.tradable = false; q.why = 'Bid and ask are crossed right now.'; }
    return q;
  }
  function parseTicker(i, t) {
    if (!t || typeof t !== 'object') return null;
    function at(a, n) { return Array.isArray(a) ? pos(a[n]) : null; }
    var dp = i.priceDp;
    function p(x) { return x === null ? null : round(x, dp); }
    return makeQuote(i, { bid: p(at(t.b, 0)), ask: p(at(t.a, 0)), last: p(at(t.c, 0)), open: p(pos(t.o)), high: p(at(t.h, 0)), low: p(at(t.l, 0)),
      bidSize: at(t.b, Array.isArray(t.b) && t.b.length > 2 ? 2 : 1), askSize: at(t.a, Array.isArray(t.a) && t.a.length > 2 ? 2 : 1), vol: at(t.v, 0) });
  }
  function parseLevels(rows, depth, dp) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var k = 0; k < rows.length && out.length < depth; k++) {
      var price = Array.isArray(rows[k]) ? pos(rows[k][0]) : null, size = Array.isArray(rows[k]) ? pos(rows[k][1]) : null;
      if (price && size) out.push({ price: round(price, dp), size: size });
    }
    return out;
  }
  function parseTrades(rows, limit, dp) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var k = rows.length - 1; k >= 0 && out.length < limit; k--) {
      var r = rows[k];
      if (!Array.isArray(r)) continue;
      var price = pos(r[0]), size = pos(r[1]), t = pos(r[2]);
      if (!price || !size || !t || t < 1e9) continue;            // a 1970 time stamp means no market, not a trade
      out.push({ time: Math.round(t * 1000), price: round(price, dp), size: size, side: r[3] === 's' ? 'sell' : 'buy' });
    }
    return out;
  }
  function parseCandles(rows, dp) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var k = 0; k < rows.length && out.length < 800; k++) {
      var r = rows[k];
      if (!Array.isArray(r)) continue;
      var t = pos(r[0]), o = pos(r[1]), h = pos(r[2]), l = pos(r[3]), c = pos(r[4]), v = num(r[6]);
      if (!t || t < 1e9 || !o || !h || !l || !c) continue;
      out.push({ t: Math.round(t * 1000), o: round(o, dp), h: round(h, dp), l: round(l, dp), c: round(c, dp), v: v !== null && v > 0 ? v : 0 });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  // ---------------------------------------------------------------- the real market
  function loadListing(urgent, again) {
    return call('AssetPairs?aclass_base=tokenized_asset&include_spv=false', again ? 0 : LIST_AGE - 5000, urgent).then(function (result) {
      var l = cleanListing(result);
      if (!l) throw fail('bad-data', 'The price service sent something unexpected.');
      listing = l; listingAt = now();
      try { sessionStorage.setItem('huat.beta.pairs.1', JSON.stringify({ t: listingAt, l: l })); } catch (e) { /* fine without */ }
      rebuild();
    });
  }
  function savedListing() {
    try {
      var d = JSON.parse(sessionStorage.getItem('huat.beta.pairs.1'));
      if (!d || typeof d.t !== 'number' || now() - d.t > LIST_AGE || now() < d.t || !d.l || typeof d.l !== 'object') return false;
      var out = {}, n = 0;
      Object.keys(d.l).forEach(function (t) {
        var v = d.l[t];
        if (!SYM.test(t) || !v || typeof v.pair !== 'string' || v.pair !== t + 'x/USD') return;
        out[t] = { pair: v.pair, priceDp: Math.max(0, Math.min(10, v.priceDp | 0)), qtyDp: Math.max(0, Math.min(10, v.qtyDp | 0)), status: String(v.status).slice(0, 20) };
        n++;
      });
      if (!n) return false;
      listing = out; listingAt = d.t;
      return true;
    } catch (e) { return false; }
  }
  // A pair name that stopped working is looked up again once, then the call is tried once more.
  function retryOnce(i, fn, urgent) {
    return fn(i).catch(function (e) {
      if (e.code !== 'unknown-symbol' || i.cls === 'crypto' || now() - listingAt < relist) {
        if (e.code === 'unknown-symbol') throw fail('unknown-symbol', 'There are no prices for ' + i.sym + ' right now.');
        throw e;
      }
      return loadListing(urgent, true).then(function () {
        var again = raw(i.sym);
        if (!again) throw fail('unknown-symbol', i.sym + ' is no longer on the list.');
        return fn(again);
      });
    });
  }
  function qs(p) { return encodeURIComponent(p).replace(/%2F/g, '/').replace(/%2C/g, ','); }

  var real = {
    quotes: function (syms, urgent) {
      var groups = { tok: [], crypto: [] }, out = {}, firstErr = null, jobs = [];
      syms.forEach(function (s) { var i = raw(s); if (i && groups[i.cls === 'crypto' ? 'crypto' : 'tok'].indexOf(i) < 0) groups[i.cls === 'crypto' ? 'crypto' : 'tok'].push(i); });
      ['tok', 'crypto'].forEach(function (g) {
        for (var k = 0; k < groups[g].length; k += 40) {
          (function (part) {
            var path = 'Ticker?pair=' + part.map(function (i) { return qs(i.pair); }).join(',') + (g === 'tok' ? '&asset_class=tokenized_asset' : '');
            jobs.push(call(path, 2000, urgent).then(function (result) {
              part.forEach(function (i) { var q = parseTicker(raw(i.sym) || i, pick(result, i)); if (q) out[i.sym] = q; });
            }, function (e) { firstErr = firstErr || e; }));
          })(groups[g].slice(k, k + 40));
        }
      });
      return Promise.all(jobs).then(function () {
        if (!Object.keys(out).length && firstErr) throw firstErr;
        return out;
      });
    },
    book: function (i, depth, urgent) {
      return retryOnce(i, function (i) {
        return call('Depth?pair=' + qs(i.pair) + '&count=' + depth + cls(i), 1500, urgent).then(function (result) {
          var b = only(result) || {};
          return { sym: i.sym, bids: parseLevels(b.bids, depth, i.priceDp), asks: parseLevels(b.asks, depth, i.priceDp), time: now() };
        });
      }, urgent);
    },
    trades: function (i, limit, urgent) {
      return retryOnce(i, function (i) {
        return call('Trades?pair=' + qs(i.pair) + '&count=' + limit + cls(i), 2000, urgent).then(function (result) { return parseTrades(only(result), limit, i.priceDp); });
      }, urgent);
    },
    candles: function (i, minutes, since) {
      return retryOnce(i, function (i) {
        var path = 'OHLC?pair=' + qs(i.pair) + '&interval=' + minutes + (since ? '&since=' + Math.floor(since / 1000) : '') + cls(i);
        return call(path, 30000, true).then(function (result) { return parseCandles(only(result), i.priceDp); });
      }, true);
    }
  };

  // ---------------------------------------------------------------- the simulated market
  // A price is a fixed function of time (smooth noise at four speeds), so candles, trades and the current quote always
  // agree with each other, and the same seed gives the same prices.
  var mstate = {}, mockShift = 0;
  function mnow() { return Date.now() + mockShift; }
  function hash(a, b, c) {
    var h = (seed * 374761393 + a * 668265263 + b * 2147483647 + c * 1274126177) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h = h ^ (h >>> 16);
    h = Math.imul(h ^ (h >>> 15), 2246822519); h = h ^ (h >>> 13);
    return ((h >>> 0) / 4294967295) * 2 - 1;
  }
  function symHash(sym) { var h = 7; for (var k = 0; k < sym.length; k++) h = (h * 31 + sym.charCodeAt(k)) | 0; return Math.abs(h) % 1000003; }
  var OCT = [[86400000, 0.02], [3600000, 0.006], [300000, 0.002], [20000, 0.0006]];
  function st(i) {
    if (!own(mstate, i.sym)) {
      var h = symHash(i.sym), u = (hash(h, 1, 1) + 1) / 2;
      var base = i.cls === 'crypto' ? ({ BTC: 90000, ETH: 3000, SOL: 150, BNB: 600, XMR: 200, LTC: 90, BCH: 400, AAVE: 150 }[i.sym] || round(0.1 + u * u * 30, 4)) : round(20 + u * 380, 2);
      mstate[i.sym] = { h: h, base: base, factor: 1, open: null, tradable: true, why: '' };
    }
    return mstate[i.sym];
  }
  function mprice(i, t) {
    var s = st(i), sum = 0;
    if (s.pin && t >= s.pinT) return s.pin;                      // a test has fixed this price
    for (var k = 0; k < OCT.length; k++) {
      var x = t / OCT[k][0], n = Math.floor(x), f = x - n, w = f * f * (3 - 2 * f);
      sum += OCT[k][1] * (hash(s.h, k, n % 1000000) * (1 - w) + hash(s.h, k, (n + 1) % 1000000) * w);
    }
    return Math.max(Math.pow(10, -i.priceDp), round(s.base * s.factor * Math.exp(sum), i.priceDp));
  }
  function mcandle(i, t, span, end) {
    var o = mprice(i, t), c = mprice(i, Math.min(t + span, end)), h = Math.max(o, c), l = Math.min(o, c);
    for (var k = 1; k < 6; k++) { var p = mprice(i, Math.min(t + span * k / 6, end)); if (p > h) h = p; if (p < l) l = p; }
    return { t: t, o: o, h: h, l: l, c: c, v: round(50 + (hash(st(i).h, 9, Math.floor(t / 60000) % 1000000) + 1) * 400, 2) };
  }
  function mquote(i) {
    var s = st(i), t = mnow(), last = mprice(i, t), tick = Math.pow(10, -i.priceDp), day = Math.floor(t / 86400000) * 86400000;
    var half = Math.max(tick, round(last * 0.0002, i.priceDp)), hi = last, lo = last;
    var open = s.open || mprice(i, day);
    for (var k = 0; k <= 24; k++) { var p = mprice(i, day + (t - day) * k / 24); if (p > hi) hi = p; if (p < lo) lo = p; }
    var q = makeQuote(i, { bid: round(Math.max(tick, last - half), i.priceDp), ask: round(last + half, i.priceDp), last: last, open: open, high: Math.max(hi, open), low: Math.min(lo, open),
      bidSize: round(1 + (hash(s.h, 3, Math.floor(t / 5000) % 1000000) + 1) * 20, 4), askSize: round(1 + (hash(s.h, 4, Math.floor(t / 5000) % 1000000) + 1) * 20, 4),
      vol: round((t - day) / 60000 * 3.5, 2), off: s.tradable ? '' : (s.why || 'The market is closed.') });
    q.time = t;
    return q;
  }
  var sim = {
    quotes: function (syms) {
      var out = {};
      syms.forEach(function (s) { var i = raw(s); if (i) out[i.sym] = mquote(i); });
      return Promise.resolve(out);
    },
    book: function (i, depth) {
      var q = mquote(i), s = st(i), tick = Math.pow(10, -i.priceDp), step = Math.max(tick, round(q.last * 0.0001, i.priceDp)), bids = [], asks = [];
      for (var k = 0; k < depth; k++) {
        var slot = Math.floor(mnow() / 4000) % 100000;
        bids.push({ price: round(Math.max(tick, q.bid - k * step), i.priceDp), size: round(0.5 + (hash(s.h, 20 + k, slot) + 1) * (4 + k * 3), 4) });
        asks.push({ price: round(q.ask + k * step, i.priceDp), size: round(0.5 + (hash(s.h, 60 + k, slot) + 1) * (4 + k * 3), 4) });
      }
      if (!s.tradable) { bids = []; asks = []; }
      return Promise.resolve({ sym: i.sym, bids: bids, asks: asks, time: mnow() });
    },
    trades: function (i, limit) {
      var s = st(i), out = [], slot = Math.floor(mnow() / 7000);
      for (var k = 0; k < limit; k++) {
        var n = slot - k;
        out.push({ time: n * 7000, price: mprice(i, n * 7000), size: round(0.01 + (hash(s.h, 5, n % 1000000) + 1) * 3, 4), side: hash(s.h, 6, n % 1000000) > 0 ? 'buy' : 'sell' });
      }
      return Promise.resolve(out);
    },
    candles: function (i, minutes, since) {
      var span = minutes * 60000, end = mnow(), lastT = Math.floor(end / span) * span, out = [];
      var first = Math.max(lastT - 719 * span, since ? Math.floor(since / span) * span : 0);
      for (var t = first; t <= lastT; t += span) out.push(mcandle(i, t, span, end));
      return Promise.resolve(out);
    }
  };

  // ---------------------------------------------------------------- watching: one round of polling for everyone
  var watchers = [], roundTimer = null, roundBusy = false, hidden = false;
  function src() { return mock ? sim : real; }
  function hear(w, v) { try { w.fn(v); } catch (e) { /* a page's listener must not stop the round */ } }
  function runRound() {
    roundTimer = null;
    if (roundBusy || !watchers.length || hidden) return;
    roundBusy = true;
    var started = now(), steps = [], syms = [];
    watchers.forEach(function (w) { if (w.kind === 'quote') w.syms.forEach(function (s) { if (syms.indexOf(s) < 0) syms.push(s); }); });
    if (!mock && listingAt && now() - listingAt > LIST_AGE) steps.push(function () { return loadListing(false); });
    if (syms.length) {
      steps.push(function () {
        return src().quotes(syms, false).then(function (qs) {
          watchers.slice().forEach(function (w) {
            if (w.kind === 'quote' && !w.off) w.syms.forEach(function (s) { if (own(qs, s) && !w.off) hear(w, qs[s]); });
          });
        });
      });
    }
    watchers.slice().forEach(function (w) {
      if (w.kind === 'book') steps.push(function () { var i = raw(w.sym); return i && !w.off ? src().book(i, w.depth, false).then(function (b) { if (!w.off) hear(w, b); }) : null; });
      if (w.kind === 'trades') {
        steps.push(function () {
          var i = raw(w.sym);
          return i && !w.off ? src().trades(i, 40, false).then(function (list) {
            var fresh = list.filter(function (t) { var k = t.time + '|' + t.price + '|' + t.size; if (w.seen[k]) return false; w.seen[k] = 1; return true; });
            if (fresh.length && !w.off) hear(w, fresh);
          }) : null;
        });
      }
    });
    var chain = Promise.resolve();
    steps.forEach(function (step) { chain = chain.then(step).catch(function () { /* the next round tries again */ }); });
    chain.then(function () {
      roundBusy = false;
      touchStatus();
      if (watchers.length && !hidden) roundTimer = setTimeout(runRound, Math.max(mock ? 1000 : 200, (mock ? 1000 : ROUND) - (now() - started)));
    });
  }
  function kick() {
    if (roundTimer) { clearTimeout(roundTimer); roundTimer = null; }
    if (watchers.length && !hidden && !roundBusy) roundTimer = setTimeout(runRound, 0);
  }
  function addWatcher(w) {
    watchers.push(w);
    ready.then(kick);
    return function () { w.off = true; watchers = watchers.filter(function (x) { return x !== w; }); };
  }
  function symsOf(a) {
    var out = [];
    (Array.isArray(a) ? a : [a]).forEach(function (s) { var i = raw(s); if (i && out.indexOf(i.sym) < 0 && out.length < 120) out.push(i.sym); });
    return out;
  }
  document.addEventListener('visibilitychange', function () {
    hidden = document.hidden;
    if (hidden) { if (roundTimer) { clearTimeout(roundTimer); roundTimer = null; } } else kick();
  });
  hidden = !!document.hidden;

  // ---------------------------------------------------------------- start
  function loadUniverse() {
    return Promise.resolve().then(function () { return fetch(universeUrl, { credentials: 'omit' }); }).then(function (r) {
      if (!r.ok) throw new Error('no list');
      return r.json();
    }).then(function (d) {
      universe = cleanUniverse(d);
      universeOk = universe.length > 0;
    }).catch(function () { universe = []; universeOk = false; });
  }
  var ready = Promise.all([
    loadUniverse(),
    mock || savedListing() ? null : loadListing(true).catch(function () { listing = null; })
  ]).then(function () { rebuild(); touchStatus(); }, function () { rebuild(); });
  rebuild();

  function safe(fn) { return ready.then(fn); }
  var api = {
    ready: ready, mock: mock,
    instruments: function () { return list.map(pub); },
    find: function (sym) { var i = raw(sym); return i ? pub(i) : null; },
    search: search,
    researchFile: function (sym) { var i = raw(sym); return i && i.research ? 'research/' + i.sym.replace(/[^A-Za-z0-9]/g, '-') + '.json' : null; },
    quote: function (sym) {
      return safe(function () {
        var i = need(sym);
        return src().quotes([i.sym], true).then(function (qs) {
          if (!own(qs, i.sym)) throw fail('unknown-symbol', 'There are no prices for ' + i.sym + ' right now.');
          return qs[i.sym];
        });
      });
    },
    quotes: function (syms) { return safe(function () { return src().quotes(symsOf(syms), true); }); },
    book: function (sym, depth) { return safe(function () { return src().book(need(sym), depth > 0 ? Math.min(Math.floor(depth), 100) : 12, true); }); },
    trades: function (sym, limit) { return safe(function () { return src().trades(need(sym), limit > 0 ? Math.min(Math.floor(limit), 200) : 40, true); }); },
    candles: function (sym, minutes, since) {
      return safe(function () {
        var i = need(sym);
        if (SIZES.indexOf(minutes) < 0) throw fail('bad-data', 'That candle size does not exist.');
        return src().candles(i, minutes, typeof since === 'number' && isFinite(since) && since > 0 ? since : 0);
      });
    },
    watch: function (syms, fn) { var w = { kind: 'quote', syms: [], fn: fn }; ready.then(function () { w.syms = symsOf(syms); }); return addWatcher(w); },
    watchBook: function (sym, depth, fn) { return addWatcher({ kind: 'book', sym: sym, depth: depth > 0 ? Math.min(Math.floor(depth), 100) : 12, fn: fn }); },
    watchTrades: function (sym, fn) { return addWatcher({ kind: 'trades', sym: sym, fn: fn, seen: {} }); },
    status: function () { return statusNow || computeStatus(); },
    onStatus: function (fn) { statusFns.push(fn); return function () { statusFns = statusFns.filter(function (x) { return x !== fn; }); }; }
  };
  if (mock) {
    api.mockControl = {
      // The price stays exactly there from now on (earlier history is scaled to meet it), until it is set again.
      setPrice: function (sym, price) {
        var i = raw(sym);
        if (!i || !(price > 0)) return;
        var s = st(i);
        s.pin = null;
        s.factor = s.factor * price / mprice(i, mnow());
        s.pin = round(price, i.priceDp); s.pinT = mnow();
        kick();
      },
      setOpen: function (sym, price) { var i = raw(sym); if (i) st(i).open = price > 0 ? price : null; kick(); },
      setTradable: function (sym, yes, why) { var i = raw(sym); if (!i) return; st(i).tradable = !!yes; st(i).why = typeof why === 'string' ? why : ''; kick(); },
      step: function (ms) { mockShift += ms > 0 ? ms : 0; kick(); }
    };
  }
  window.HuatMarket = api;
})();
