// What a stock index is, on the Price chart page. When the name being charted is one of the well-known indices
// (FOREXCOM:SPXUSD, NASDAQ:NDX, CAPITALCOM:VIX), the cells beside the Ticker box say what it holds, how it is
// weighted, since when and by whom, whether its stock exchange is open right now, and which fund on the paper desk
// follows it. facts.js draws the cells.
//
// Nothing is asked of anybody: the facts are written out below, and the opening hours are worked out from the
// visitor's own clock (holidays are not counted). There are no index levels here: those are licensed figures, and
// the chart under the cells has them.
//
//   HuatIndex.nameOf('FOREXCOM:SPXUSD')        'S&P 500', or '' when the name is not an index these cells know
//   HuatIndex.facts('FOREXCOM:SPXUSD', ms)     what the cells say for this name at that moment (now, when left out); null when it is not one
//   HuatIndex.show('FOREXCOM:SPXUSD')          shows the cells for this name, or hides them; a promise that settles when done
(function () {
  'use strict';
  var S = window.HuatFacts;
  if (!S) return;                                   // facts.js is loaded before this file
  var mock = /(^|[?&])mock=1(&|$)/.test(String(location.search));

  // ---- stock exchanges: the place, its time zone, and its trading hours in minutes after midnight there
  var NY = ['New York', 'America/New_York', [[570, 960]]], LON = ['London', 'Europe/London', [[480, 990]]], FRA = ['Frankfurt', 'Europe/Berlin', [[540, 1050]]],
    TYO = ['Tokyo', 'Asia/Tokyo', [[540, 690], [750, 930]]], HKG = ['Hong Kong', 'Asia/Hong_Kong', [[570, 720], [780, 960]]], SHA = ['Shanghai', 'Asia/Shanghai', [[570, 690], [780, 900]]],
    SIN = ['Singapore', 'Asia/Singapore', [[540, 720], [780, 1020]]], SYD = ['Sydney', 'Australia/Sydney', [[600, 960]]], CHI = ['Chicago', 'America/Chicago', [[510, 915]]];
  var VALUE = ['Weighted by', 'Market value', 'shares free to trade'], PRICE = ['Weighted by', 'Share price', 'not company size'];

  // ---- the indices. names: what brokers and TradingView call it (with the exchange in front where the letters
  // alone mean something else: DAX alone is a fund on the paper desk). cells: [label, figure, small line] each.
  // fund: [its ticker on the paper desk, what it is to this index, the same as part of a sentence].
  var LIST = [
    { names: 'SPXUSD SPX SPX500USD SPX500 US500 SP500', name: 'S&P 500', tag: 'US stock index', at: NY,
      cells: [['Holds', '500', 'large US companies'], VALUE, ['Since', '1957', 'S&P Dow Jones Indices']], fund: ['SPY', 'follows this index', 'a fund that follows the S&P 500'] },
    { names: 'NSXUSD NDX NAS100USD NAS100 US100 USTEC', name: 'Nasdaq 100', tag: 'US stock index', at: NY,
      cells: [['Holds', '100', 'non-financials on Nasdaq'], ['Weighted by', 'Market value', 'largest ones capped'], ['Since', '1985', 'Nasdaq']], fund: ['QQQ', 'follows this index', 'a fund that follows the Nasdaq 100'] },
    { names: 'DJI US30USD US30 DJIA', name: 'Dow Jones Industrial Average', tag: 'US stock index', at: NY,
      cells: [['Holds', '30', 'large US companies'], PRICE, ['Since', '1896', 'S&P Dow Jones Indices']] },
    { names: 'US2000USD RUT US2000', name: 'Russell 2000', tag: 'US stock index', at: NY,
      cells: [['Holds', '2,000', 'small US companies'], VALUE, ['Since', '1984', 'FTSE Russell']], fund: ['IWM', 'follows this index', 'a fund that follows the Russell 2000'] },
    { names: 'UKXGBP UKX UK100GBP UK100', name: 'FTSE 100', tag: 'UK stock index', at: LON,
      cells: [['Holds', '100', 'largest in London'], VALUE, ['Since', '1984', 'FTSE Russell']], fund: ['EWU', 'UK shares, another index', 'a fund of UK shares that follows another index of them'] },
    { names: 'GRXEUR DE40EUR DE30EUR GER40 DE40 DEU40 XETR:DAX TVC:DAX', name: 'DAX', tag: 'German stock index', at: FRA,
      cells: [['Holds', '40', 'large German companies'], ['Weighted by', 'Market value', 'dividends counted in'], ['Since', '1988', 'STOXX']], fund: ['DAX', 'follows this index', 'a fund that follows the DAX'] },
    { names: 'EU50EUR SX5E EU50 STOXX50E', name: 'Euro Stoxx 50', tag: 'eurozone stock index', at: FRA,
      cells: [['Holds', '50', 'large eurozone companies'], ['Weighted by', 'Market value', 'each capped at 10%'], ['Since', '1998', 'STOXX']], fund: ['FEZ', 'follows this index', 'a fund that follows the Euro Stoxx 50'] },
    { names: 'JPXJPY NI225 NKY JP225USD JP225', name: 'Nikkei 225', tag: 'Japanese stock index', at: TYO,
      cells: [['Holds', '225', 'large Japanese companies'], PRICE, ['Since', '1950', 'Nikkei']] },
    { names: 'HKXHKD HSI HK33HKD HK50', name: 'Hang Seng', tag: 'Hong Kong stock index', at: HKG,
      cells: [['Holds', 'Over 80', 'largest in Hong Kong'], ['Weighted by', 'Market value', 'each capped at 8%'], ['Since', '1969', 'Hang Seng Indexes']] },
    { names: 'CN50USD CHINA50 CHINAA50 XIN9', name: 'FTSE China A50', tag: 'Chinese stock index', at: SHA,
      cells: [['Holds', '50', 'largest mainland shares'], VALUE, ['Since', '2003', 'FTSE Russell']] },
    { names: 'SG30SGD SG30', name: 'Singapore 30', tag: 'a broker\u2019s contract on Singapore shares', at: SIN,
      cells: [['Holds', 'Large caps', 'listed in Singapore'], VALUE] },
    { names: 'STI', name: 'Straits Times Index', tag: 'Singapore stock index', at: SIN,
      cells: [['Holds', '30', 'large Singapore companies'], VALUE, ['Since', '1966', 'FTSE Russell']] },
    { names: 'AU200AUD XJO AUS200 AU200', name: 'S&P/ASX 200', tag: 'Australian stock index', at: SYD,
      cells: [['Holds', '200', 'largest in Australia'], VALUE, ['Since', '2000', 'S&P Dow Jones Indices']] },
    { names: 'VIX', name: 'VIX', tag: 'volatility index', at: CHI,
      cells: [['Measures', '30 days', 'of expected S&P 500 swings'], ['Read as', '% a year', '16 is about 1% a day'], ['Since', '1993', 'Cboe']] }
  ];
  var BY = Object.create(null);
  LIST.forEach(function (it) { it.names.split(' ').forEach(function (n) { BY[n] = it; }); });
  function find(tv) {
    var m = /^(?:([A-Z0-9_]{1,20}):)?([A-Z0-9]{2,12})$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    if (!m || (window.HuatCoin && window.HuatCoin.coinOf(tv))) return null;   // KRAKEN:SPXUSD is a coin with the same letters
    return (m[1] && BY[m[1] + ':' + m[2]]) || BY[m[2]] || null;
  }
  function nameOf(tv) { var it = find(tv); return it ? it.name : ''; }

  // ---- open or closed, by the visitor's clock
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], clocks = Object.create(null);
  function clock(zone, ms) {                        // the day of the week (0 is Sunday) and the minutes after midnight in that place
    var f = clocks[zone] || (clocks[zone] = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', hour: 'numeric', minute: 'numeric' })), o = {};
    f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    return { day: DAYS.indexOf(o.weekday), min: (+o.hour % 24) * 60 + (+o.minute) };
  }
  function span(m) { var d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), r = m % 60; return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + r + 'm' : r + 'm'; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function hm(min) { return two(Math.floor(min / 60)) + ':' + two(min % 60); }
  function state(at, ms) {
    var c = clock(at[1], ms), ses = at[2], i, d;
    if (c.day >= 1 && c.day <= 5) {
      for (i = 0; i < ses.length; i++) {
        if (c.min >= ses[i][0] && c.min < ses[i][1]) return { word: 'Open', next: (i < ses.length - 1 ? 'pauses in ' : 'closes in ') + span(ses[i][1] - c.min) };
        if (i > 0 && c.min >= ses[i - 1][1] && c.min < ses[i][0]) return { word: 'Break', next: 'reopens in ' + span(ses[i][0] - c.min) };
      }
    }
    for (d = 0; d < 8; d++) {                        // closed: the next working day's opening (today's, when it is still to come)
      var day = (c.day + d) % 7;
      if (day === 0 || day === 6 || (d === 0 && c.min >= ses[0][0])) continue;
      return { word: 'Closed', next: 'opens in ' + span(d * 1440 + ses[0][0] - c.min) };
    }
    return { word: 'Closed', next: '' };
  }

  // ---- what the cells say
  var ABOUT = {
    'Holds': 'How many companies are in the index, and of which kind.',
    'Weighted by': 'How much each company counts. By market value, a company counts in proportion to the worth of its shares; by share price, in proportion to the price of one share, whatever the size of the company.',
    'Since': 'The year the index began, and who works it out.',
    'Measures': 'What the index stands for: how much option prices expect the S&P 500 to swing over the next 30 days.',
    'Read as': 'The index is a percentage a year. Divided by 16 it gives the daily move the market expects: 16 is about 1% a day, 32 about 2%.',
    'Fund on the desk': 'A fund the paper desk trades that follows this index or this market. The button at the end of the row opens it on the Trade page.'
  };
  var HOURS = 'Whether the stock exchange is trading right now, by its usual hours and your clock: holidays are not counted. A broker\u2019s contract on the index, as often charted below, trades for longer hours. ' +
    'This site shows no index levels of its own: those are licensed figures, and the chart has them.';
  function facts(tv, ms) {
    var it = find(tv);
    if (!it) return null;
    var st = state(it.at, typeof ms === 'number' && isFinite(ms) ? ms : Date.now());
    var cells = it.cells.map(function (c, i) { return { id: 'i' + i, k: c[0], v: c[1], s: c[2], title: ABOUT[c[0]] }; });
    if (it.fund) cells.push({ id: 'fund', k: 'Fund on the desk', v: it.fund[0], s: it.fund[1], title: ABOUT['Fund on the desk'] });
    return {
      name: it.name, status: st.word,
      head: { name: it.name, tag: it.tag, v: st.word, n: st.next, title: HOURS,
        s: it.at[0] + ' \u00b7 ' + it.at[2].map(function (s) { return hm(s[0]) + ' to ' + hm(s[1]); }).join(' and ') + ' there' },
      cells: cells,
      go: it.fund ? { text: 'Trade ' + it.fund[0], href: 'trade?s=' + it.fund[0] + (mock ? '&mock=1' : ''), title: 'Paper-trade ' + it.fund[0] + ', ' + it.fund[2] + ', on the Trade page' } : null
    };
  }

  // ---- the cells beside the Ticker box (facts.js draws them)
  var now = '', said = '';   // now: the name being shown, '' when it is not an index; said: what the first cell says, so the row is drawn again only when that changes
  function draw() {
    var f = facts(now);
    if (!f || said === f.head.v + f.head.n) return;
    said = f.head.v + f.head.n;
    S.show('index', { head: f.head, cells: f.cells, go: f.go });
  }
  function show(tv) {
    if (!document.getElementById('cf')) return Promise.resolve();   // a page without the cells
    now = find(tv) ? String(tv) : '';
    said = '';
    if (now) draw(); else S.hide('index');
    return Promise.resolve();
  }
  setInterval(function () { if (now && !document.hidden) draw(); }, 20000);   // the minutes to the opening or the close move on

  window.HuatIndex = Object.freeze({ nameOf: nameOf, facts: facts, show: show });
})();
