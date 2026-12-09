// Commodity figures on the Price chart page. When the name being charted is a commodity (OANDA:XAUUSD, TVC:USOIL,
// a futures contract like NYMEX:CL1!), the cells beside the Ticker box give its average price for the latest month,
// the highest and lowest month of the last twelve, the record month, the ten-year average, and how the monthly
// average has moved over eight periods. facts.js draws the cells.
//
// The figures come from one of the site's own files, data/commodities.json, which build.py makes from the World
// Bank's monthly commodity prices (its "Pink Sheet"). So the visitor's browser asks nobody but this site, and a page
// with mock=1 shows the same figures. The first cell names the World Bank and links to its commodity page; the
// changes, highs, lows and averages are worked out here from the monthly figures. One figure a month, published in
// the first days of the next: the chart under the cells is live, the cells are not, and they say so.
//
//   HuatCommodity.nameOf('OANDA:XAUUSD')        'gold', or '' when the name is not a commodity these cells know
//   HuatCommodity.facts(file, 'OANDA:XAUUSD')   what the cells say for this name, given data/commodities.json as read; null when it has no price for it
//   HuatCommodity.show('OANDA:XAUUSD')          shows the cells for this name, or hides them; a promise that settles when done
(function () {
  'use strict';
  var F = window.HuatUI && window.HuatUI.fmt, S = window.HuatFacts;
  if (!F || !S) return;                             // ui.js and facts.js are loaded before this file
  var PAGE = 'https://www.worldbank.org/en/research/commodity-markets';
  var mock = /(^|[?&])mock=1(&|$)/.test(String(location.search));
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function pos(n) { return isNum(n) && n > 0 ? n : null; }

  // ---- which names are commodities. names: what brokers and TradingView call it; roots: the letters of its futures
  // contract (GC1! is the nearest gold contract); fund: a fund on the paper desk that holds the metal itself;
  // other: the unit the chart usually quotes when it is not the World Bank's, as [the Bank's unit, how many of the
  // chart's units make one of the Bank's, the words for it].
  var LIST = {
    gold: { name: 'Gold', names: 'XAUUSD GOLD XAU', roots: 'GC', fund: 'GLD', holds: 'a fund that holds gold' },
    silver: { name: 'Silver', names: 'XAGUSD SILVER XAG', roots: 'SI', fund: 'SLV', holds: 'a fund that holds silver' },
    platinum: { name: 'Platinum', names: 'XPTUSD PLATINUM XPT', roots: 'PL', fund: 'PPLT', holds: 'a fund that holds platinum' },
    copper: { name: 'Copper', names: 'XCUUSD COPPER', roots: 'HG', other: ['$/mt', 2204.62, 'per lb'] },
    aluminum: { name: 'Aluminium', names: 'XALUSD ALUMINIUM ALUMINUM', roots: 'ALI' },
    nickel: { name: 'Nickel', names: 'XNIUSD NICKEL', roots: '' },
    wti: { name: 'Crude oil, WTI', names: 'USOIL WTICOUSD WTIUSD USOUSD WTI', roots: 'CL' },
    brent: { name: 'Crude oil, Brent', names: 'UKOIL BCOUSD UKOUSD BRENT', roots: 'BRN BZ' },
    natgas: { name: 'Natural gas, US', names: 'NATGASUSD NATGAS NGAS', roots: 'NG' },
    wheat: { name: 'Wheat', names: 'WHEATUSD WHEAT', roots: 'ZW', other: ['$/mt', 36.7437, 'per bushel'] },
    maize: { name: 'Maize (corn)', names: 'CORNUSD CORN MAIZE', roots: 'ZC', other: ['$/mt', 39.368, 'per bushel'] },
    soybeans: { name: 'Soybeans', names: 'SOYBNUSD SOYBEANS SOYBEAN', roots: 'ZS', other: ['$/mt', 36.7437, 'per bushel'] },
    coffee: { name: 'Coffee, arabica', names: 'COFFEE', roots: 'KC' },
    sugar: { name: 'Sugar', names: 'SUGARUSD SUGAR', roots: 'SB' },
    cotton: { name: 'Cotton', names: 'COTTON', roots: 'CT' }
  };
  var BY_NAME = Object.create(null), BY_ROOT = Object.create(null);
  Object.keys(LIST).forEach(function (key) {
    LIST[key].names.split(' ').forEach(function (n) { BY_NAME[n] = key; });
    LIST[key].roots.split(' ').forEach(function (r) { if (r) BY_ROOT[r] = key; });
  });
  var SHARES = { NASDAQ: 1, NYSE: 1, AMEX: 1, BATS: 1, CBOE: 1 };   // the same list as in tape.js: NYSE:GOLD or AMEX:CORN is a share or a fund, not the commodity
  function nameOf(tv) {
    var m = /^(?:([A-Z0-9_]{1,20}):)?([A-Z0-9!]{2,12})$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    if (!m || (m[1] && SHARES[m[1]]) || (window.HuatCoin && window.HuatCoin.coinOf(tv))) return '';
    var contract = /^([A-Z]{2,3})[12]!$/.exec(m[2]);
    return BY_NAME[m[2]] || (contract && BY_ROOT[contract[1]]) || '';
  }

  // ---- figures as text
  var UNITS = { '$/troy oz': 'per troy oz', '$/mt': 'per tonne', '$/bbl': 'per barrel', '$/mmbtu': 'per MMBtu', '$/kg': 'per kg' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function usd(v) { return pos(v) ? '$' + F.price(v, v >= 1000 ? 0 : v >= 100 ? 1 : v >= 1 ? 2 : undefined) : F.dash; }
  function change(n) { var a = Math.abs(n); return isNum(n) ? F.pct(n, a >= 99.95 ? 0 : a >= 9.995 ? 1 : 2) : F.dash; }
  function tone(n) { return isNum(n) ? (n > 0 ? 'up' : n < 0 ? 'down' : '') : ''; }
  function month(m) { var p = /^(\d{4})-(\d\d)$/.exec(String(m)); return p && MONTHS[+p[2] - 1] ? MONTHS[+p[2] - 1] + ' ' + p[1] : ''; }   // 2026-11 as Nov 2026

  // ---- what the cells say (build.py says what is in the file)
  function facts(file, tv) {
    var key = nameOf(tv), it = key ? LIST[key] : null;
    if (!it || !file || typeof file !== 'object' || !Array.isArray(file.months) || !file.series || typeof file.series !== 'object') return null;
    var s = Object.prototype.hasOwnProperty.call(file.series, key) ? file.series[key] : null, months = file.months, v = s && s.v;
    if (!s || !Array.isArray(v) || v.length !== months.length) return null;
    var n = v.length - 1, i;
    while (n >= 0 && !pos(v[n])) n--;
    if (n < 12) return null;                        // under a year of prices: nothing worth saying
    var last = v[n], from = Math.max(0, n - 119), hi = null, lo = null, sum = 0, count = 0;
    for (i = from; i <= n; i++) {                    // the last ten years, and within them the last twelve months
      if (!pos(v[i])) continue;
      sum += v[i]; count++;
      if (i <= n - 12) continue;
      if (!hi || v[i] > hi.v) hi = { v: v[i], m: months[i] };
      if (!lo || v[i] < lo.v) lo = { v: v[i], m: months[i] };
    }
    function pct(x) { return pos(x) ? (last / x - 1) * 100 : null; }
    function far(x) { return pos(x) ? change(pct(x)) : ''; }
    function move(k, back) { var p = pct(n - back >= 0 ? v[n - back] : null); return { k: k, v: change(p), tone: tone(p) }; }
    var avg = sum / count, top = Array.isArray(s.hi) && pos(s.hi[0]) ? { v: s.hi[0], m: s.hi[1] } : null;
    var unit = typeof s.unit === 'string' ? s.unit : '', per = UNITS[unit] || unit.replace('$/', 'per '), on = month(months[n]), began = month(s.first);
    var also = it.other && it.other[0] === unit ? usd(last / it.other[1]) + ' ' + it.other[2] : '';
    return {
      key: key, name: it.name, month: months[n], price: usd(last), last: last, avg: avg,
      head: {
        name: it.name, tag: 'monthly average', fresh: on,
        freshTitle: 'The month this is the average of. The World Bank publishes a month\u2019s prices in the first days of the next' + (typeof file.updated === 'string' && file.updated ? ': it last did on ' + file.updated : '') + '.',
        v: usd(last), n: per, s: (also ? '= ' + also + ' \u00b7 ' : 'a month\u2019s average, ') + 'not a live price',
        credit: { text: 'World Bank', href: PAGE, title: 'World Bank Commodity Price Data (The Pink Sheet), where these figures come from' },
        title: 'The World Bank\u2019s average price for ' + on + (typeof s.name === 'string' ? ' (its series \u201c' + s.name + '\u201d, in US dollars ' + per + ')' : '') +
          '. One figure a month, published in the first days of the next month: not a live price, so it differs from the chart below. ' +
          'The changes, highs, lows and the average beside it are worked out by this site from the monthly figures.'
      },
      cells: [
        { id: 'hi12', k: '12-month high', v: usd(hi.v), n: far(hi.v), s: month(hi.m), title: 'The highest monthly average of the last twelve months, how far the latest month is from it, and the month.' },
        { id: 'lo12', k: '12-month low', v: usd(lo.v), n: far(lo.v), s: month(lo.m), title: 'The lowest monthly average of the last twelve months, how far the latest month is above it, and the month.' },
        { id: 'hi', k: 'Record month', v: top ? usd(top.v) : F.dash, n: top ? far(top.v) : '', s: top ? month(top.m) : '',
          title: 'The highest monthly average' + (began ? ' since ' + began : '') + ', in dollars of the day (not adjusted for inflation), how far the latest month is from it, and the month.' },
        { id: 'avg', k: '10-year average', v: usd(avg), n: far(avg), s: 'since ' + month(months[from]), title: 'The average of the monthly figures of the last ten years, and how far the latest month is above or below it.' }
      ],
      moves: [
        { label: 'Change', title: 'How the monthly average has moved against one, three, six and twelve months before.', list: [move('1m', 1), move('3m', 3), move('6m', 6), move('1y', 12)] },
        { label: 'Change, longer', title: 'How the monthly average has moved against three, five, ten and twenty years before.', list: [move('3y', 36), move('5y', 60), move('10y', 120), move('20y', 240)] }
      ],
      go: it.fund ? { text: 'Trade ' + it.fund, href: 'trade?s=' + it.fund + (mock ? '&mock=1' : ''), title: 'Paper-trade ' + it.fund + ', ' + it.holds + ', on the Trade page' } : null
    };
  }

  // ---- the cells beside the Ticker box (facts.js draws them)
  var file = null, readAt = 0, AGE = 3600000;        // the file is read once and again after an hour: it changes once a month
  function read() {
    if (!file || Date.now() - readAt > AGE) {
      var mine = file = fetch('data/commodities.json', { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('data/commodities.json: ' + r.status); return r.json(); });
      readAt = Date.now();
      mine.catch(function () { if (file === mine) file = null; });   // asked for again the next time
    }
    return file;
  }
  function frame(key) {                              // the cells with dashes, while the file is on its way
    function gap(k) { return { k: k, v: F.dash, tone: '' }; }
    S.show('commodity', {
      head: { name: LIST[key].name, v: F.dash, s: 'Loading the commodity figures\u2026' },
      cells: ['12-month high', '12-month low', 'Record month', '10-year average'].map(function (k) { return { k: k, v: F.dash }; }),
      moves: [{ label: 'Change', list: ['1m', '3m', '6m', '1y'].map(gap) }, { label: 'Change, longer', list: ['3y', '5y', '10y', '20y'].map(gap) }]
    });
  }
  var turn = 0;               // an answer to an older question is not drawn
  function show(tv) {
    var key = nameOf(tv), mine = ++turn;
    if (!document.getElementById('cf')) return Promise.resolve();   // a page without the cells
    if (!key) { S.hide('commodity'); return Promise.resolve(); }
    frame(key);
    return read().then(function (data) {
      if (mine !== turn) return;
      var f = facts(data, tv);
      if (f) S.show('commodity', { head: f.head, cells: f.cells, moves: f.moves, go: f.go });
      else S.hide('commodity');                     // the file has no price for it: no cells
    }, function () {
      if (mine === turn) S.show('commodity', { message: 'The commodity figures could not be loaded. Press Show to try again.' });
    });
  }

  window.HuatCommodity = Object.freeze({ nameOf: nameOf, facts: facts, show: show });
})();
