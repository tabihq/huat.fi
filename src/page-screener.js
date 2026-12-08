// The Screener page: every exchange-listed company that files with the SEC, one line each, from research/screener.json
// (written by refresh_research.py --screener from the SEC's bulk files). The names that can be traded on the paper
// desk also get a price, read from Kraken by the browser; no other company has a price here. Only one page of rows
// is drawn at a time.
(function () {
  'use strict';

  var U = window.HuatUI, M = window.HuatMarket;
  if (!U || !M || !document.getElementById('sc-list')) return;
  var el = U.el, F = U.fmt, PAGE = 50;
  function $(id) { return document.getElementById(id); }
  function num(x) { return typeof x === 'number' && isFinite(x); }
  function options(select, list) { select.replaceChildren.apply(select, [el('option', { value: '' }, 'Any')].concat(list)); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function mockQ(first) { return M.mock ? (first ? '?mock=1' : '&mock=1') : ''; }

  // key, heading, what it is, kind: text | amount (millions) | pct | growth | ratio | eps | price | cap | pe
  var COLS = [
    ['sym', 'Symbol', 'Ticker', 'text'],
    ['name', 'Name and sector', 'The company and the SEC\'s industry group', 'text'],
    ['price', 'Price', 'Kraken token price, only for names tradable on the paper desk', 'price'],
    ['cap', 'Mkt value', 'Approximate: shares outstanding from the latest filing times the token price. Tradable names that report in US dollars only.', 'cap'],
    ['pe', 'P/E', 'Approximate: token price divided by the last fiscal year\'s diluted earnings per share. Tradable names that report in US dollars only.', 'pe'],
    ['rev', 'Revenue', 'Revenue of the last fiscal year', 'amount'],
    ['g1', 'Growth', 'Revenue against the fiscal year before', 'growth'],
    ['g5', '5y growth', 'Revenue growth a year over the last five fiscal years', 'growth'],
    ['gm', 'Gross', 'Gross profit as a share of revenue', 'pct'],
    ['om', 'Op margin', 'Operating income as a share of revenue', 'pct'],
    ['nm', 'Net margin', 'Net income as a share of revenue', 'pct'],
    ['ni', 'Net income', 'Net income of the last fiscal year', 'amount'],
    ['eps', 'EPS', 'Diluted earnings per share of the last fiscal year', 'eps'],
    ['roe', 'ROE', 'Return on equity: net income over average shareholders\' equity', 'pct'],
    ['fcf', 'Free cash', 'Cash from operations minus capital spending', 'amount'],
    ['de', 'Debt/eq', 'Debt divided by shareholders\' equity', 'ratio'],
    ['end', 'Year', 'The fiscal year the figures are for', 'text']
  ];
  var ICONS = {   // small drawings for the two icon buttons of a row
    chart: 'M4 3v10M2.5 5h3v5h-3zM11 2v12M9.5 4h3v7h-3z',
    trade: 'M9 1L3 9h4l-1 6 6-8H8z'
  };
  function icon(name) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 15 16'); svg.setAttribute('width', '13'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', ICONS[name]); path.setAttribute('fill', name === 'trade' ? 'currentColor' : 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.2'); path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }
  var FILTERS = [   // select id, row key, choices [lowest or null, highest or null, words]
    ['sc-float', 'float', [[200000, null, 'Over $200 billion'], [10000, null, 'Over $10 billion'], [2000, 10000, '$2 billion to $10 billion'], [null, 2000, 'Under $2 billion']]],
    ['sc-pe', 'pe', [[null, 15, 'Under 15'], [15, 35, '15 to 35'], [null, 50, 'Under 50']]],
    ['sc-rev', 'rev', [[100, null, 'Over 100 million'], [1000, null, 'Over 1 billion'], [10000, null, 'Over 10 billion'], [50000, null, 'Over 50 billion']]],
    ['sc-g1', 'g1', [[0, null, 'Growing'], [10, null, 'Over 10% a year'], [25, null, 'Over 25% a year']]],
    ['sc-nm', 'nm', [[0, null, 'Profitable'], [10, null, 'Over 10%'], [20, null, 'Over 20%']]],
    ['sc-roe', 'roe', [[10, null, 'Over 10%'], [15, null, 'Over 15%'], [25, null, 'Over 25%']]],
    ['sc-de', 'de', [[null, 0.5, 'Under 0.5'], [null, 1, 'Under 1'], [null, 2, 'Under 2']]]
  ];
  // Ready-made screens: tests [row key, lowest or null, highest or null] and the sentence that says what they are.
  var PRESETS = [
    { id: 'quality', label: 'Quality compounders', tests: [['roe', 15, null], ['de', null, 1], ['g5', 8, null], ['nm', 10, null]],
      text: 'Return on equity over 15%, debt no larger than equity, revenue up at least 8% a year over five years, net margin over 10%.' },
    { id: 'dividend', label: 'Dividend growers', tests: [['dgy', 3, null], ['nm', 0, null], ['de', null, 2]],
      text: 'Dividend per share raised at least three years in a row, profitable, debt at most twice equity.' },
    { id: 'value', label: 'Deep value', tests: [['pe', null, 15], ['nm', 0, null], ['de', null, 1]],
      text: 'Price under 15 times earnings, profitable, debt no larger than equity. This needs a price, so it lists only the names tradable on the paper desk.' }
  ];
  var s = { rows: [], shown: [], quotes: {}, sort: 'rev', dir: -1, page: 0, tab: 'list', timer: null, doc: null, preset: null };
  var tabs;

  function valid(doc) {
    return !!doc && Array.isArray(doc.cols) && Array.isArray(doc.rows) && doc.cols.indexOf('sym') >= 0 && doc.cols.indexOf('cik') >= 0;
  }
  function toRows(doc) {
    var at = {}, text = { sym: 1, name: 1, sector: 1, cur: 1, fy: 1, end: 1 };
    doc.cols.forEach(function (c, i) { at[c] = i; });
    return doc.rows.filter(function (r) { return Array.isArray(r) && /^[A-Z0-9.]{1,10}$/.test(String(r[at.sym])) && /^\d{1,10}$/.test(String(r[at.cik])); }).map(function (r) {
      var o = {};
      Object.keys(at).forEach(function (k) { var v = r[at[k]]; o[k] = text[k] ? (typeof v === 'string' ? v : '') : (num(v) ? v : null); });
      var ins = M.find(o.sym);
      o.traded = !!ins && ins.cls === 'stock';
      o.file = !!M.researchFile(o.sym);
      o.dp = ins ? ins.priceDp : 2;
      return o;
    });
  }
  function live(r, key) {
    var q = s.quotes[r.sym], p = r.traded && q && num(q.last) ? q.last : null;
    if (key === 'price') return p;
    if (p === null || r.cur !== 'USD') return null;
    if (key === 'cap') return num(r.sh) && r.sh > 0 ? r.sh * 1e6 * p : null;
    return num(r.eps) && r.eps > 0 ? p / r.eps : null;
  }
  function value(r, key) { return key === 'price' || key === 'cap' || key === 'pe' ? live(r, key) : r[key]; }
  // For putting in order and for filters: an amount in another currency does not compare with dollars, so it counts as no figure.
  var AMOUNT = { rev: 1, ni: 1, fcf: 1, eps: 1, float: 0 };
  function rank(r, key) { return AMOUNT[key] && r.cur !== 'USD' ? null : value(r, key); }

  function cell(r, col) {
    var v = value(r, col[0]), cur = r.cur && r.cur !== 'USD' ? ' ' + r.cur : '';
    if (col[3] === 'text') return col[0] === 'end' ? r.fy : String(v || '');
    if (!num(v)) return F.dash;
    if (col[3] === 'amount') return F.compact(v * 1e6) + cur;
    if (col[3] === 'growth') return F.pct(v, 1);
    if (col[3] === 'pct') return F.num(v, 1) + '%';
    if (col[3] === 'ratio') return F.num(v, 2);
    if (col[3] === 'eps') return F.num(v, 2) + cur;
    if (col[3] === 'price') return F.price(v, r.dp);
    if (col[3] === 'cap') return F.compactMoney(v);
    return F.num(v, 1);
  }
  function filingsUrl(r) { return 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=' + ('0000000000' + r.cik).slice(-10) + '&type=10-K&dateb=&owner=include&count=40'; }
  function researchUrl(r) { return 'research?s=' + encodeURIComponent(r.sym) + mockQ(false); }

  function apply() {
    var q = $('sc-q').value.trim().toUpperCase(), sector = $('sc-sector').value, only = $('sc-traded').checked, first = $('sc-first').checked, mine = $('sc-watch').checked ? U.watchlist.list() : null;
    var tests = FILTERS.map(function (f) { var c = f[2][parseInt($(f[0]).value, 10)]; return c ? [f[1], c[0], c[1]] : null; }).filter(Boolean).concat(s.preset ? s.preset.tests : []);
    var out = s.rows.filter(function (r) {
      if (only && !r.traded) return false;
      if (mine && mine.indexOf(r.sym) < 0) return false;
      if (sector && r.sector !== sector) return false;
      if (q && r.sym.indexOf(q) !== 0 && r.name.toUpperCase().indexOf(q) < 0) return false;
      return tests.every(function (t) { var v = rank(r, t[0]); return num(v) && (t[1] === null || v >= t[1]) && (t[2] === null || v <= t[2]); });
    });
    var key = s.sort, dir = s.dir, isText = key === 'sym' || key === 'name' || key === 'end';
    out.sort(function (a, b) {
      if (first && a.traded !== b.traded) return a.traded ? -1 : 1;
      var x = isText ? value(a, key) : rank(a, key), y = isText ? value(b, key) : rank(b, key);
      if (isText) return dir * String(x).localeCompare(String(y)) || a.sym.localeCompare(b.sym);
      if (!num(x) || !num(y)) return num(x) ? -1 : num(y) ? 1 : a.sym.localeCompare(b.sym);   // no figure: always last
      return dir * (x - y) || a.sym.localeCompare(b.sym);
    });
    s.shown = out;
    if (s.page * PAGE >= out.length) s.page = 0;
    draw();
  }

  // The table keeps every column and scrolls sideways inside its panel when it is wider. Say so, and shade the pinned
  // edge on the side where more columns wait.
  function more() {
    var box = $('sc-table'), wide = box.scrollWidth > box.clientWidth + 1;
    box.classList.toggle('sc-more-l', wide && box.scrollLeft > 1);
    box.classList.toggle('sc-more-r', wide && box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    $('sc-more').hidden = !wide;
  }
  function draw() {
    var from = s.page * PAGE, rows = s.shown.slice(from, from + PAGE), watched = U.watchlist.list();
    var head = el('tr', null, COLS.map(function (c, i) {
      var on = s.sort === c[0];
      return el('th', { class: (i < 2 ? 'l' : '') + (i ? '' : ' dk-stick'), scope: 'col', title: c[2], 'aria-sort': on ? (s.dir > 0 ? 'ascending' : 'descending') : null },
        el('button', { type: 'button', class: 'sc-sort', 'data-sort': c[0] }, c[1] + (on ? (s.dir > 0 ? ' ▲' : ' ▼') : '')));
    }), el('th', { class: 'l dk-stick-r', scope: 'col' }, el('span', { class: 'sr' }, 'Links')));
    var body = rows.map(function (r) {
      return el('tr', { 'data-sym': r.sym, class: r.traded ? 'sc-traded' : '' }, COLS.map(function (c, i) {
        if (c[0] === 'sym') return el('th', { class: 'l dk-stick', scope: 'row' }, el('button', { type: 'button', class: 'sc-star', 'data-watch': r.sym, 'aria-pressed': watched.indexOf(r.sym) >= 0, 'aria-label': 'Watchlist: ' + r.sym, title: 'Add to or take off your watchlist' }, watched.indexOf(r.sym) >= 0 ? '\u2605' : '\u2606'), r.file ? el('a', { class: 'dk-link', href: researchUrl(r) }, r.sym) : r.sym, r.traded ? el('span', { class: 'tag dk-quiet sc-tag', title: 'Can be traded with play money on the Trade page' }, 'Desk') : null);
        if (c[0] === 'name') return el('td', { class: 'l sc-name' }, el('b', null, r.name), el('span', null, r.sector));
        var v = value(r, c[0]), text = cell(r, c);
        return el('td', { class: c[3] === 'growth' ? U.tone(v) : '', title: text === F.dash && i < 5 && !r.traded ? 'A price exists only for names tradable on the paper desk.' : null }, text);
      }), el('td', { class: 'l sc-links dk-stick-r' },
        r.file ? el('a', { class: 'sc-act sc-act-res', href: researchUrl(r) }, 'Research →') : el('a', { class: 'dk-link', href: filingsUrl(r), target: '_blank', rel: 'noopener nofollow', title: 'This site has no figures page for this company yet: its filings at the SEC' }, 'Filings ↗'),
        el('a', { class: 'sc-act', href: 'chart?t=' + encodeURIComponent(r.sym), title: 'Price chart of ' + r.sym, 'aria-label': 'Price chart of ' + r.sym }, icon('chart')),
        r.traded ? el('a', { class: 'sc-act sc-act-trade', href: 'trade?s=' + encodeURIComponent(r.sym) + mockQ(false), title: 'Trade ' + r.sym + ' with play money', 'aria-label': 'Trade ' + r.sym + ' with play money' }, icon('trade')) : null));
    });
    if (!rows.length) body = [el('tr', null, el('td', { class: 'dk-empty', colspan: COLS.length + 1 }, s.rows.length ? ($('sc-watch').checked && !watched.length ? 'Your watchlist is empty. Mark a company with the star next to its ticker.' : 'No company passes these filters.') : 'The list could not be loaded. Try again in a minute.'))];
    $('sc-table').replaceChildren(el('table', { class: 'dk-table' }, el('thead', null, head), el('tbody', null, body)));
    more();
    setText($('sc-showing'), s.shown.length ? 'Showing ' + F.num(from + 1) + ' to ' + F.num(from + rows.length) + ' of ' + F.num(s.shown.length) : '');
    $('sc-prev').disabled = s.page === 0;
    $('sc-next').disabled = from + PAGE >= s.shown.length;
  }

  function prices() {
    if (s.tab !== 'list' || document.hidden) return;
    var syms = s.rows.filter(function (r) { return r.traded; }).map(function (r) { return r.sym; });
    if (!syms.length) return;
    M.quotes(syms).then(function (q) { s.quotes = q || {}; if (s.sort === 'price' || s.sort === 'cap' || s.sort === 'pe') apply(); else draw(); }).catch(function () { /* the list works without prices */ });
  }

  function showTab(id, view) {
    s.tab = id;
    $('sc-list').hidden = id !== 'list';
    $('sc-foot').hidden = id !== 'list';
    $('sc-preset-row').hidden = id !== 'list';
    $('sc-tv').hidden = id !== 'tv';
    if (id === 'tv') document.dispatchEvent(new CustomEvent('sc-tv-open', { detail: view || '' }));
    else { try { history.replaceState(null, '', location.pathname + mockQ(true)); } catch (e) { /* the address is a convenience */ } prices(); }
  }

  function start() {
    U.sourceTag($('sc-src'));
    U.watchlist.on(function () { if ($('sc-watch').checked) apply(); else draw(); });
    var view = new URLSearchParams(location.search).get('v') || '';
    view = /^[a-z]{1,12}$/.test(view) ? view : '';
    tabs = U.tabs($('sc-tabs'), [{ id: 'list', label: 'Equities' }, { id: 'tv', label: 'TradingView screener' }], { value: view ? 'tv' : 'list', label: 'Screener', onChange: function (id) { showTab(id, ''); } });
    FILTERS.forEach(function (f) {
      options($(f[0]), f[2].map(function (c, i) { return el('option', { value: String(i) }, c[2]); }));
    });
    $('sc-filters').addEventListener('input', function () { s.page = 0; apply(); });
    $('sc-filters').addEventListener('submit', function (e) { e.preventDefault(); });
    function preset(p) {
      s.preset = p; s.page = 0;
      Array.prototype.forEach.call($('sc-presets').querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', p && b.getAttribute('data-preset') === p.id ? 'true' : 'false'); });
      setText($('sc-preset-note'), p ? p.label + ': ' + p.text : '');
    }
    $('sc-presets').replaceChildren.apply($('sc-presets'), PRESETS.map(function (p) { return el('button', { type: 'button', class: 'ghost', 'data-preset': p.id, 'aria-pressed': 'false' }, p.label); }));
    $('sc-presets').addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]');
      if (!b) return;
      var p = PRESETS.filter(function (x) { return x.id === b.getAttribute('data-preset'); })[0];
      preset(s.preset === p ? null : p);
      apply();
    });
    $('sc-reset').addEventListener('click', function () { $('sc-filters').reset(); preset(null); s.sort = 'rev'; s.dir = -1; apply(); });
    $('sc-prev').addEventListener('click', function () { if (s.page > 0) { s.page--; draw(); } });
    $('sc-next').addEventListener('click', function () { if ((s.page + 1) * PAGE < s.shown.length) { s.page++; draw(); } });
    $('sc-table').addEventListener('scroll', more, { passive: true });
    window.addEventListener('resize', more);
    $('sc-table').addEventListener('click', function (e) {
      var star = e.target.closest('[data-watch]');
      if (star) { U.watchlist.toggle(star.getAttribute('data-watch')); return; }
      var sort = e.target.closest('[data-sort]');
      if (sort) {
        var key = sort.getAttribute('data-sort');
        if (s.sort === key) s.dir = -s.dir; else { s.sort = key; s.dir = key === 'sym' || key === 'name' ? 1 : -1; }
        s.page = 0; apply();
        return;
      }
      var tr = e.target.closest('tr[data-sym]');
      if (!tr || e.target.closest('a')) return;
      var r = s.shown.filter(function (x) { return x.sym === tr.getAttribute('data-sym'); })[0];
      if (!r) return;
      if (r.file) location.href = researchUrl(r); else window.open(filingsUrl(r), '_blank', 'noopener');
    });
    showTab(view ? 'tv' : 'list', view === 'tv' ? '' : view);
    return fetch('research/screener.json', { credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('not found');
      return r.json();
    }).then(function (doc) {
      if (!valid(doc)) throw new Error('bad file');
      s.doc = doc;
      s.rows = toRows(doc);
      var count = {}, traded = 0;
      s.rows.forEach(function (r) { if (r.sector) count[r.sector] = (count[r.sector] || 0) + 1; if (r.traded) traded++; });
      options($('sc-sector'), Object.keys(count).filter(function (k) { return count[k] >= 8; }).sort().map(function (k) { return el('option', { value: k }, k + ' (' + count[k] + ')'); }));
      setText($('sc-count'), F.num(s.rows.length) + ' companies listed, ' + F.num(traded) + ' tradable on the paper desk');
      var snap = Date.parse(doc.snapshot);
      setText($('sc-source'), 'Company figures: SEC EDGAR company facts, the SEC\'s bulk file of ' + (isFinite(snap) ? F.date(snap) : 'an unknown date') + ', latest fiscal year of each company, as reported. Amounts are in US dollars unless a currency is named; a company that reports in another currency comes after the dollar reporters when the list is put in order by an amount, and does not pass a revenue filter. Prices: Kraken token prices, for the names tradable on the paper desk only; every other company shows a dash. Market value and P/E are approximate. Not investment advice.');
      apply();
      prices();
      s.timer = setInterval(prices, 60000);
    }).catch(function () { s.rows = []; s.shown = []; draw(); });
  }
  function ready() { document.documentElement.dataset.ready = '1'; }
  M.ready.then(start).then(ready, ready);
})();
