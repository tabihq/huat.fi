// Currency figures on the Price chart page. When the name being charted is a pair of currencies (FX:EURUSD,
// OANDA:USDSGD, or a pair typed without an exchange) or the US dollar index, the cells beside the Ticker box give
// the reference rate, the highest and lowest rate of the last 52 weeks and since 1999, and how the rate has moved
// over eight periods. facts.js draws the cells.
//
// The figures come from one of the site's own files, data/fx.json, which build.py makes from the European Central
// Bank's euro foreign exchange reference rates: one rate a working day for each currency against the euro. So the
// visitor's browser asks nobody but this site, and a page with mock=1 shows the same figures. The ECB allows free
// use of its figures when it is named as the source and anything worked out from them is said to be so. The first
// cell does both: "ECB rate of 8 Dec" beside the ECB's own figure (a currency against the euro), "from ECB rates
// of 8 Dec" beside one worked out here (any other pair, and the dollar index). The changes, highs, lows and the
// volatility are worked out here from the daily rates as well. These are rates for information, one a day: the
// chart under them is live.
//
//   HuatCurrency.pairOf('FX:EURUSD')        { base: 'EUR', quote: 'USD', asked: '' }, { index: 'DXY' }, or null when the name is neither
//   HuatCurrency.facts(file, 'FX:EURUSD')   what the cells say for this name, given data/fx.json as read; null when the file has no rate for it
//   HuatCurrency.show('FX:EURUSD')          shows the cells for this name, or hides them; a promise that settles when done
(function () {
  'use strict';
  var F = window.HuatUI && window.HuatUI.fmt, S = window.HuatFacts;
  if (!F || !S) return;                             // ui.js and facts.js are loaded before this file
  var ECB = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function pos(n) { return isNum(n) && n > 0 ? n : null; }

  // ---- which names are currencies. TradingView writes a pair as six letters, with or without the broker in front:
  // the currency that is priced, then the currency it is priced in. Only the currencies the ECB sets a rate for
  // count, so XAUUSD (gold), BTCUSD or a share never brings up these cells.
  var NAMES = {
    EUR: 'Euro', USD: 'US dollar', JPY: 'Japanese yen', GBP: 'British pound', CHF: 'Swiss franc', CAD: 'Canadian dollar', AUD: 'Australian dollar',
    NZD: 'New Zealand dollar', SEK: 'Swedish krona', NOK: 'Norwegian krone', DKK: 'Danish krone', CZK: 'Czech koruna', HUF: 'Hungarian forint',
    PLN: 'Polish zloty', RON: 'Romanian leu', ISK: 'Icelandic krona', TRY: 'Turkish lira', BRL: 'Brazilian real', CNY: 'Chinese yuan',
    HKD: 'Hong Kong dollar', IDR: 'Indonesian rupiah', ILS: 'Israeli shekel', INR: 'Indian rupee', KRW: 'South Korean won', MXN: 'Mexican peso',
    MYR: 'Malaysian ringgit', PHP: 'Philippine peso', SGD: 'Singapore dollar', THB: 'Thai baht', ZAR: 'South African rand'
  };
  var STAND_IN = { CNH: 'CNY' };                     // the yuan traded outside mainland China: the ECB sets a rate only for the yuan inside, and the two stay close
  var SHARES = { NASDAQ: 1, NYSE: 1, AMEX: 1, BATS: 1, CBOE: 1 };   // the same list as in tape.js and company.js: a name there is a share or a fund
  function pairOf(tv) {
    var m = /^(?:([A-Z0-9_]{1,20}):)?([A-Z]{3,6})$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    if (!m || (m[1] && SHARES[m[1]])) return null;
    if (m[2] === 'DXY') return { index: 'DXY' };
    if (m[2].length !== 6) return null;
    var a = m[2].slice(0, 3), b = m[2].slice(3), base = STAND_IN[a] || a, quote = STAND_IN[b] || b;
    if (!NAMES[base] || !NAMES[quote] || base === quote) return null;
    return { base: base, quote: quote, asked: a !== base ? a : b !== quote ? b : '' };
  }

  // ---- days, written as in the file: 2026-12-08
  function ymd(day) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(day)); return m ? [+m[1], +m[2], +m[3]] : null; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  // The same day of the month so many months later (earlier, for a number below zero); a month too short for it gives its last day.
  function moved(day, months) {
    var p = ymd(day), first = new Date(Date.UTC(p[0], p[1] - 1 + months, 1)), y = first.getUTCFullYear(), m = first.getUTCMonth();
    return y + '-' + two(m + 1) + '-' + two(Math.min(p[2], new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
  }
  function daysBefore(day, n) { var p = ymd(day); return new Date(Date.UTC(p[0], p[1] - 1, p[2] - n)).toISOString().slice(0, 10); }
  function date(day) { var p = ymd(day); return p ? F.date(new Date(p[0], p[1] - 1, p[2], 12).getTime()) : ''; }   // the calendar day as written, whatever the visitor's time zone

  // ---- figures as text
  function rate(v) { return pos(v) ? F.price(v, v >= 10000 ? 0 : v >= 1000 ? 1 : v >= 100 ? 2 : v >= 10 ? 3 : v >= 1 ? 4 : undefined) : F.dash; }   // five figures or so: 1.0846, 160.66, 0.9220
  function points(v) { return pos(v) ? F.price(v, 2) : F.dash; }
  function change(n) { var a = Math.abs(n); return isNum(n) ? F.pct(n, a >= 99.95 ? 0 : a >= 9.995 ? 1 : 2) : F.dash; }
  function tone(n) { return isNum(n) ? (n > 0 ? 'up' : n < 0 ? 'down' : '') : ''; }

  // ---- what a row of daily rates says. days: the days, oldest first. s: the rate on each, null for a day without
  // one. old: { '5y': rate, '10y': rate }, from further back than the row goes.
  var YEAR = 256;             // about the number of working days a year the ECB sets its rates on: the daily changes are scaled to a year with it
  function stats(days, s, old) {
    var n = s.length - 1, i;
    while (n >= 0 && !pos(s[n])) n--;
    if (n < 1 || !ymd(days[n])) return null;
    var last = s[n], day = days[n], p = ymd(day);
    function at(target) {                           // the rate on that day, or on the last day before it that has one
      for (var k = n - 1; k >= 0; k--) if (days[k] <= target && pos(s[k])) return s[k];
      return null;
    }
    function since(v) { return pos(v) ? (last / v - 1) * 100 : null; }
    var yearAgo = moved(day, -12), before = at(yearAgo), prev = before, hi = null, lo = null, sum = 0, count = 0, logs = [];
    for (i = 0; i <= n; i++) {                       // the last 52 weeks: every day after the same day a year ago
      if (days[i] <= yearAgo || !pos(s[i])) continue;
      if (!hi || s[i] > hi.v) hi = { v: s[i], day: days[i] };
      if (!lo || s[i] < lo.v) lo = { v: s[i], day: days[i] };
      sum += s[i]; count++;
      if (prev) logs.push(Math.log(s[i] / prev));
      prev = s[i];
    }
    var vol = null;                                 // how much the rate moves: the standard deviation of its daily changes, scaled to a year
    if (logs.length >= 20) {
      var mean = logs.reduce(function (a, b) { return a + b; }, 0) / logs.length;
      vol = Math.sqrt(logs.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (logs.length - 1) * YEAR) * 100;
    }
    var marks = [['1d', at(daysBefore(day, 1))], ['1w', at(daysBefore(day, 7))], ['1m', at(moved(day, -1))], ['3m', at(moved(day, -3))],
      ['YTD', at((p[0] - 1) + '-12-31')], ['1y', before], ['5y', old ? old['5y'] : null], ['10y', old ? old['10y'] : null]];
    return { day: day, last: last, hi: hi, lo: lo, avg: sum / count, vol: vol, moves: marks.map(function (m) { return { k: m[0], pct: since(m[1]) }; }) };
  }

  // ---- reading data/fx.json (build.py says what is in it)
  function usable(file) { return !!file && typeof file === 'object' && Array.isArray(file.days) && file.days.length > 1 && !!file.rates && typeof file.rates === 'object'; }
  function column(file, code) {                     // one currency's rates for a euro, a day each; the euro's own are all 1
    if (code === 'EUR') return file.days.map(function () { return 1; });
    var c = Object.prototype.hasOwnProperty.call(file.rates, code) ? file.rates[code] : null;
    return Array.isArray(c) && c.length === file.days.length ? c : null;
  }
  // The highest and lowest rate of the whole history: [highest, its day, lowest, its day, first day]. The file keeps
  // each pair once, in the order of the alphabet; read the other way round, the highest is one over the lowest.
  function ends(e, flip) {
    if (!Array.isArray(e) || !pos(e[0]) || !pos(e[2])) return null;
    return flip ? { hi: { v: 1 / e[2], day: e[3] }, lo: { v: 1 / e[0], day: e[1] }, first: e[4] } : { hi: { v: e[0], day: e[1] }, lo: { v: e[2], day: e[3] }, first: e[4] };
  }

  // ---- what the cells say
  var HOW = ' The ECB sets its rates once each working day, early in the afternoon in Frankfurt, and publishes them around 16:00 Central European Time. ' +
    'They are for information: not a live price, so the figure can differ from the chart below.';
  var BASKET = 'The US dollar against six currencies, by the public formula of the US Dollar Index: euro 57.6%, yen 13.6%, pound 11.9%, Canadian dollar 9.1%, ' +
    'Swedish krona 4.2%, Swiss franc 3.6%. This site works it out from the European Central Bank\u2019s reference rates, so it is one figure a working day, ' +
    'and it can differ a little from the official index, which is worked out from live prices.';
  function facts(file, tv) {
    var p = pairOf(tv);
    if (!p || !usable(file)) return null;
    var days = file.days, st, top, text, head, direct = false;
    if (p.index) {
      var x = file.dxy;
      if (!x || typeof x !== 'object' || !Array.isArray(x.v) || x.v.length !== days.length) return null;
      st = stats(days, x.v, x.back);
      if (!st) return null;
      top = ends(x.extremes, false);
      text = points;
      head = { name: 'US dollar index', tag: 'not the official figure', s: 'worked out here', title: BASKET };
    } else {
      var cb = column(file, p.base), cq = column(file, p.quote);
      if (!cb || !cq) return null;
      var old = {};
      ['5y', '10y'].forEach(function (k) {
        var r = file.back && file.back[k] && file.back[k].rates, b = r && (p.base === 'EUR' ? 1 : r[p.base]), q = r && (p.quote === 'EUR' ? 1 : r[p.quote]);
        if (pos(b) && pos(q)) old[k] = q / b;
      });
      st = stats(days, days.map(function (_, i) { return pos(cb[i]) && pos(cq[i]) ? cq[i] / cb[i] : null; }), old);
      if (!st) return null;
      top = ends(file.extremes && file.extremes[p.base < p.quote ? p.base + '/' + p.quote : p.quote + '/' + p.base], p.base > p.quote);
      text = rate;
      direct = p.base === 'EUR';
      head = {
        name: p.base + '/' + p.quote, tag: NAMES[p.base] + ' / ' + NAMES[p.quote],
        s: p.asked ? 'CNY rate: the ECB sets none for ' + p.asked : '1 ' + p.quote + ' = ' + rate(1 / st.last) + ' ' + p.base,
        title: (direct ? 'The European Central Bank\u2019s reference rate' : 'Worked out by this site from the European Central Bank\u2019s reference rates, which are all against the euro') +
          ': how many ' + p.quote + ' one ' + p.base + ' buys.' + HOW +
          (p.asked ? ' The ECB sets no rate for ' + p.asked + ', the yuan traded outside mainland China: this is its rate for CNY, the yuan inside, which stays close to it.' : '')
      };
    }
    var vol = isNum(st.vol) ? F.num(st.vol, 1) + '%' : '', on = date(st.day).replace(/ \d{4}$/, '');
    if (vol && !p.asked) head.s += ' \u00b7 1y volatility ' + vol;
    if (vol) head.title += ' Volatility: the daily changes of the last 52 weeks, as a standard deviation scaled to a year, come to ' + vol + '.';
    head.v = text(st.last);
    head.href = 'fx';
    head.hrefTitle = 'Open the Currencies page: the major currencies against the dollar and the euro';
    head.credit = direct ? { text: 'ECB rate of ' + on, href: ECB, title: 'The European Central Bank\u2019s euro foreign exchange reference rate of ' + date(st.day) + ', as the ECB published it' }
      : { text: 'from ECB rates of ' + on, href: ECB, title: 'Worked out by this site from the European Central Bank\u2019s euro foreign exchange reference rates of ' + date(st.day) };
    function far(v) { return pos(v) ? change((st.last / v - 1) * 100) : ''; }
    var began = top && ymd(top.first) ? top.first : '', from = began ? ' since ' + ymd(began)[0] : '';
    var whole = (began ? ' since ' + date(began) + ', the first day of these figures' : '') + ', how far the rate is from it now, and the day. One rate a day: prices within a day went further.';
    function move(m) { return { k: m.k, v: change(m.pct), tone: tone(m.pct) }; }
    return {
      name: head.name, day: st.day, rate: head.v, last: st.last, avg: st.avg, vol: st.vol, head: head,
      cells: [
        { id: 'hi52', k: '52-week high', v: text(st.hi.v), n: far(st.hi.v), s: date(st.hi.day),
          title: 'The highest of the daily rates of the last 52 weeks, how far the rate is from it now, and the day. Over those 52 weeks the rate averaged ' + text(st.avg) + '.' },
        { id: 'lo52', k: '52-week low', v: text(st.lo.v), n: far(st.lo.v), s: date(st.lo.day),
          title: 'The lowest of the daily rates of the last 52 weeks, how far the rate is above it now, and the day.' },
        { id: 'hi', k: 'High' + from, v: top ? text(top.hi.v) : F.dash, n: top ? far(top.hi.v) : '', s: top ? date(top.hi.day) : '', title: 'The highest daily rate' + whole },
        { id: 'lo', k: 'Low' + from, v: top ? text(top.lo.v) : F.dash, n: top ? far(top.lo.v) : '', s: top ? date(top.lo.day) : '', title: 'The lowest daily rate' + whole }
      ],
      moves: [
        { label: 'Change', title: 'How the rate has moved since the working day before, and over a week, a month and three months.', list: st.moves.slice(0, 4).map(move) },
        { label: 'Change, longer', title: 'How the rate has moved since the end of last year, and over one, five and ten years.', list: st.moves.slice(4).map(move) }
      ]
    };
  }

  // ---- the cells beside the Ticker box (facts.js draws them)
  var file = null, readAt = 0, AGE = 3600000;        // the file is read once and again after an hour: it changes once a working day
  function read() {
    if (!file || Date.now() - readAt > AGE) {
      var mine = file = fetch('data/fx.json', { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('data/fx.json: ' + r.status); return r.json(); });
      readAt = Date.now();
      mine.catch(function () { if (file === mine) file = null; });   // asked for again the next time
    }
    return file;
  }
  function frame(p) {                                // the cells with dashes, while the file is on its way
    function gap(k) { return { k: k, v: F.dash, tone: '' }; }
    S.show('currency', {
      head: { name: p.index ? 'US dollar index' : p.base + '/' + p.quote, v: F.dash, s: 'Loading the currency figures\u2026' },
      cells: ['52-week high', '52-week low', 'High since 1999', 'Low since 1999'].map(function (k) { return { k: k, v: F.dash }; }),
      moves: [{ label: 'Change', list: ['1d', '1w', '1m', '3m'].map(gap) }, { label: 'Change, longer', list: ['YTD', '1y', '5y', '10y'].map(gap) }]
    });
  }
  var turn = 0;               // an answer to an older question is not drawn
  function show(tv) {
    var p = pairOf(tv), mine = ++turn;
    if (!document.getElementById('cf')) return Promise.resolve();   // a page without the cells
    if (!p) { S.hide('currency'); return Promise.resolve(); }
    frame(p);
    return read().then(function (data) {
      if (mine !== turn) return;
      var f = facts(data, tv);
      if (f) S.show('currency', { head: f.head, cells: f.cells, moves: f.moves });
      else S.hide('currency');                      // the file has no rate for one of the two: no cells
    }, function () {
      if (mine === turn) S.show('currency', { message: 'The currency figures could not be loaded. Press Show to try again.' });
    });
  }

  window.HuatCurrency = Object.freeze({ pairOf: pairOf, facts: facts, show: show });
})();
