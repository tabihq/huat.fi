// Company figures on the Price chart page. When the name being charted is a share of a company this site has a
// Research page for, the cells beside the Ticker box give the company's key figures for its latest fiscal year:
// the same eight figures as the top of the Research page, worked out by the same code (keyFigures in
// page-research.js). facts.js draws the cells.
//
// The figures come from the site's own files (research/TICKER.json, written by refresh_research.py from the
// company's filings with the SEC), so nobody else is asked anything, and a page with mock=1 shows the same.
//
//   HuatCompany.tickerOf('NASDAQ:AAPL')   'AAPL', or '' when the name cannot be a share listed in the US
//   HuatCompany.show('NASDAQ:AAPL')       shows the cells for this name, or hides them; a promise that settles when done
(function () {
  'use strict';
  var U = window.HuatUI, F = U && U.fmt, R = window.__researchMath, S = window.HuatFacts;
  if (!F || !R || !R.keyFigures || !S) return;       // ui.js, facts.js and page-research.js are loaded before this file
  var mock = /(^|[?&])mock=1(&|$)/.test(String(location.search));
  function num(x) { return typeof x === 'number' && isFinite(x); }

  // ---- which names are shares. TradingView writes a name as EXCHANGE:TICKER. A ticker on a US exchange, or one
  // typed without an exchange, can be a company in the files; a name on any other exchange is somebody else, even
  // when the letters are the same.
  var SHARES = { NASDAQ: 1, NYSE: 1, AMEX: 1, BATS: 1, CBOE: 1 };   // the same list as in tape.js
  function tickerOf(tv) {
    var m = /^(?:([A-Z0-9_]{1,20}):)?([A-Z]{1,5}(?:\.[A-Z])?)$/.exec(String(tv === null || tv === undefined ? '' : tv).trim().toUpperCase());
    if (!m || (m[1] && !SHARES[m[1]])) return '';
    return window.HuatCoin && window.HuatCoin.coinOf(tv) ? '' : m[2];   // a name the coin facts take is not a share
  }

  // ---- the site's own files: the list of names (which of them have company figures), and one file per company
  function read(url) {
    return fetch(url, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r.json(); });
  }
  var list = null, files = Object.create(null);
  function companies() {
    if (!list) {
      list = read('research/universe.json').then(function (u) {
        var have = Object.create(null);
        (u && Array.isArray(u.list) ? u.list : []).forEach(function (i) { if (i && i.research === true && typeof i.sym === 'string') have[i.sym.toUpperCase()] = true; });
        return have;
      });
      list.catch(function () { list = null; });      // asked for again the next time
    }
    return list;
  }
  function company(t) {
    if (!files[t]) {
      files[t] = read('research/' + t.replace(/[^A-Za-z0-9]/g, '-') + '.json').then(function (doc) {
        if (!R.valid(doc, t)) throw new Error('not a company file');   // the file is this site's own, but it is still checked before it is drawn
        return doc;
      });
      files[t].catch(function () { delete files[t]; });
    }
    return files[t];
  }

  // ---- the cells
  var SHORT = { eps: 'EPS, diluted' };               // the Research page has room for the long label, a cell here has not
  var ABOUT = {
    rev: 'Revenue of the latest fiscal year, and its change on the year before.',
    gm: 'Gross profit as a share of revenue, and its change in percentage points.',
    opi: 'Operating income: what the business earned before interest and tax, and its change on the year before.',
    nm: 'Net income as a share of revenue, and its change in percentage points.',
    eps: 'Earnings per share, diluted: net income for each share, counting the shares that options and convertible debt could still add.',
    roe: 'Return on equity: net income as a share of the average shareholders\u2019 equity of the year.',
    fcf: 'Free cash flow: cash from operations minus capital spending, and its change on the year before.',
    de: 'Debt to equity: the company\u2019s debt divided by its shareholders\u2019 equity, and the change on the year before.'
  };
  function cells(doc, p, b) {
    var unit = R.unitFor(num(p.rev) ? p.rev : num(p.ni) ? p.ni : p.assets);
    return R.keyFigures(doc, p, b, { unit: unit }).map(function (k) {
      var missing = k.value === F.dash;
      return { id: k.id, k: SHORT[k.id] || k.label, v: k.value, s: missing ? '' : k.change, tone: missing ? '' : U.tone(k.tone), title: missing ? k.why : ABOUT[k.id] };
    });
  }
  function frame(t) {                                // the cells with dashes, while the company's file is on its way
    S.show('company', { head: { name: t, v: F.dash, s: 'Loading the company figures\u2026' }, cells: cells({ currency: 'USD' }, {}, {}).map(function (c) { c.title = ''; return c; }) });
  }
  function draw(t, doc) {
    var years = doc.annual, p = years[years.length - 1], b = years.length > 1 ? years[years.length - 2] : {};
    var end = Date.parse(p.end), got = Date.parse(String(doc.updated || ''));
    S.show('company', {
      head: {
        name: doc.name, href: 'research?s=' + encodeURIComponent(t) + (mock ? '&mock=1' : ''), hrefTitle: 'Open ' + t + ' on the Research page, which shows these figures over the years', tag: t,
        fresh: num(got) ? 'collected ' + F.date(got) : '', freshTitle: 'When these figures were last collected from the company\u2019s filings',
        v: p.label, n: num(end) ? 'to ' + F.date(end) : '', s: (typeof doc.sector === 'string' && doc.sector ? doc.sector : 'Company') + (doc.currency !== 'USD' ? ' \u00b7 figures in ' + doc.currency : ''),
        credit: /^https:\/\/www\.sec\.gov\//.test(String(doc.filingsUrl)) ? { text: 'SEC filings', href: doc.filingsUrl, title: 'The company\u2019s filings at the SEC, where these figures come from' } : null,
        title: 'Key figures of ' + doc.name + ' for its latest fiscal year, as it reported them to the SEC.'
      },
      cells: cells(doc, p, b),
      go: { text: 'Research', href: 'research?s=' + encodeURIComponent(t) + (mock ? '&mock=1' : ''), title: 'Open ' + t + ' on the Research page: these figures over the years, the statements and charts' }
    });
  }

  var turn = 0;               // an answer to an older question is not drawn
  function show(tv) {
    var t = tickerOf(tv), mine = ++turn;
    if (!t || !document.getElementById('cf')) { S.hide('company'); return Promise.resolve(); }
    return companies().then(function (have) {
      if (mine !== turn) return;
      if (!have[t]) { S.hide('company'); return; }   // a fund, or a company without a file: no cells
      frame(t);
      return company(t).then(function (doc) { if (mine === turn) draw(t, doc); }, function () {
        if (mine === turn) S.show('company', { message: 'The company figures for ' + t + ' could not be loaded. Press Show to try again.' });
      });
    }, function () { if (mine === turn) S.hide('company'); });
  }

  window.HuatCompany = Object.freeze({ tickerOf: tickerOf, show: show });
})();
