// The Research page: a company's figures as it reported them to the SEC, read from one small file per company
// (research/TICKER.json, written by refresh_research.py). The figures do not need prices: the page works when the
// price source cannot be reached. All arithmetic is in the small functions at the top, which give null, never NaN
// or Infinity, when something is missing.
// The Price chart page loads this file too, for that arithmetic and the eight key figures only (company.js): without
// the Research page's own parts on the page, everything after them is skipped.
(function () {
  'use strict';

  // ---------------------------------------------------------------- arithmetic
  var FLOWS = ['rev', 'cogs', 'gp', 'rd', 'sga', 'opex', 'opi', 'pretax', 'tax', 'ni', 'cfo', 'capex', 'fcf', 'buyback', 'div'];
  var LEVELS = ['cash', 'sti', 'recv', 'inv', 'assetsCur', 'assets', 'liabCur', 'liab', 'debt', 'equity'];

  function num(x) { return typeof x === 'number' && isFinite(x); }
  function ratio(a, b) { return num(a) && num(b) && b !== 0 ? a / b : null; }
  // A share of revenue, in percent. Revenue must be above zero.
  function margin(part, rev) { return num(part) && num(rev) && rev > 0 ? part / rev * 100 : null; }
  // Change in percent. Only against a figure above zero: growth from a loss means nothing.
  function growth(now, before) { return num(now) && num(before) && before > 0 ? (now / before - 1) * 100 : null; }
  function diff(now, before) { return num(now) && num(before) ? now - before : null; }
  function average(now, before) { return num(now) && num(before) ? (now + before) / 2 : num(now) ? now : null; }
  // Return on equity in percent, on the average of the equity now and a year before when both are known.
  function roe(ni, equity, equityBefore) {
    var avg = average(equity, equityBefore);
    return num(ni) && num(avg) && avg > 0 ? ni / avg * 100 : null;
  }
  function debtToEquity(debt, equity) { return num(debt) && num(equity) && equity > 0 ? debt / equity : null; }
  // Net margin x asset turnover x equity multiplier = return on equity. All four or nothing.
  function dupont(p, before) {
    var assets = average(p.assets, before && before.assets), equity = average(p.equity, before && before.equity);
    var out = { margin: margin(p.ni, p.rev), turnover: num(p.rev) && num(assets) && assets > 0 ? p.rev / assets : null, multiplier: num(assets) && num(equity) && equity > 0 ? assets / equity : null, roe: null };
    if (num(out.margin) && num(out.turnover) && num(out.multiplier)) out.roe = out.margin * out.turnover * out.multiplier;
    return out;
  }
  // The steps from revenue down to net income. Steps the company does not report are left out, and what is left
  // still adds up exactly: every 'change' is the difference between the totals on either side of it.
  function bridge(p) {
    if (!p || !num(p.rev) || !num(p.ni)) return [];
    var steps = [{ label: 'Revenue', value: p.rev, kind: 'total' }], level = p.rev;
    if (num(p.gp) && num(p.cogs)) {
      steps.push({ label: 'Cost of revenue', value: p.gp - level, kind: 'change' }, { label: 'Gross profit', value: p.gp, kind: 'total' });
      level = p.gp;
    }
    if (num(p.opi)) {
      var named = 0;
      if (level === p.gp) {              // research and selling costs sit between gross profit and operating income
        if (num(p.rd) && p.rd > 0) { steps.push({ label: 'Research', value: -p.rd, kind: 'change' }); named += p.rd; }
        if (num(p.sga) && p.sga > 0) { steps.push({ label: 'Selling and admin', value: -p.sga, kind: 'change' }); named += p.sga; }
      }
      var other = p.opi - (level - named);
      if (other !== 0) steps.push({ label: named || level === p.gp ? 'Other operating costs' : 'Operating costs', value: other, kind: 'change' });
      steps.push({ label: 'Operating income', value: p.opi, kind: 'total' });
      level = p.opi;
    }
    if (p.ni - level !== 0) steps.push({ label: level === p.rev ? 'All costs and tax' : 'Tax and other items', value: p.ni - level, kind: 'change' });
    steps.push({ label: 'Net income', value: p.ni, kind: 'total' });
    return steps;
  }
  function days(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  // A derived fourth quarter has no earnings per share in the file. For the last-12-months figure only it is
  // taken as the year's figure minus the three reported quarters.
  function quarterEps(q, doc) {
    if (num(q.eps)) return q.eps;
    if (q.fp !== 'Q4') return null;
    var year = (doc.annual || []).filter(function (a) { return a.fy === q.fy; })[0], sum = 0, n = 0;
    (doc.quarterly || []).forEach(function (x) { if (x.fy === q.fy && x.fp !== 'Q4' && num(x.eps)) { sum += x.eps; n++; } });
    return year && num(year.eps) && n === 3 ? Math.round((year.eps - sum) * 1000) / 1000 : null;
  }
  // The four quarters that end with quarter number i added up; the balance sheet is the latest quarter's.
  // null when there are not four quarters in a row.
  function ttm(doc, i) {
    var qs = doc.quarterly || [];
    if (i < 3 || i >= qs.length) return null;
    var four = qs.slice(i - 3, i + 1), last = four[3], span = days(four[0].end, last.end);
    if (!(span > 250 && span < 300)) return null;
    var out = { fy: last.fy, fp: 'LTM', label: '12m to ' + last.label, start: four[0].start, end: last.end, form: last.form, filed: last.filed, derived: false };
    FLOWS.forEach(function (k) { out[k] = four.every(function (q) { return num(q[k]); }) ? four.reduce(function (a, q) { return a + q[k]; }, 0) : null; });
    var eps = four.map(function (q) { return quarterEps(q, doc); });
    out.eps = eps.every(num) ? Math.round(eps.reduce(function (a, b) { return a + b; }, 0) * 1000) / 1000 : null;
    out.sharesDil = last.sharesDil;
    LEVELS.forEach(function (k) { out[k] = last[k]; });
    return out;
  }
  function ttmAll(doc) {
    var out = [];
    for (var i = 3; i < (doc.quarterly || []).length; i++) { var t = ttm(doc, i); if (t) { t.index = i; out.push(t); } }
    return out;
  }
  // Billions, millions or thousands, from the size of the revenue.
  function unitFor(amount) {
    var a = Math.abs(num(amount) ? amount : 0);
    return a >= 1e10 ? { div: 1e9, word: 'billions', letter: 'B' } : a >= 1e7 ? { div: 1e6, word: 'millions', letter: 'M' } : { div: 1e3, word: 'thousands', letter: 'K' };
  }

  // ---------------------------------------------------------------- figures as text
  // HuatUI.fmt is looked up when a function runs, so this part also works on a page that loads this file only for
  // its arithmetic and the key figures: the Price chart page, through company.js.
  function fmt() { return window.HuatUI.fmt; }
  var MISSING = 'The filings do not give this figure under a standard tag.';
  // An amount in the unit unitFor() chose: $28.4B, or EUR 28.4B for another currency.
  function money(v, unit, currency) {
    var F = fmt();
    if (!num(v)) return F.dash;
    if (v === 0) return '0';
    var a = Math.abs(v) / unit.div;
    var body = F.num(a, a >= 100 ? (unit.div === 1e9 ? 1 : 0) : a >= 10 ? 1 : 2) + unit.letter;
    return (v < 0 ? '-' : '') + (currency === 'USD' ? '$' + body : currency + ' ' + body);
  }
  function pctText(v, dp) { var F = fmt(); return num(v) ? F.num(v, dp === undefined ? 1 : dp) + '%' : F.dash; }
  function pts(v) { return num(v) ? fmt().signed(v, 1) + ' pts' : ''; }
  function isBank(doc) { return /^6[0-4]/.test(String(doc.sic || '')); }
  function valid(doc, sym) {             // the file is this site's own, but it is still checked before it is drawn
    function periods(list) {
      return Array.isArray(list) && list.every(function (p) {
        return p && typeof p === 'object' && typeof p.label === 'string' && /^\d{4}-\d\d-\d\d$/.test(String(p.end)) && typeof p.start === 'string' &&
          FLOWS.concat(LEVELS, ['eps', 'sharesDil']).every(function (k) { return p[k] === null || num(p[k]); });
      });
    }
    return !!doc && typeof doc === 'object' && doc.sym === sym && typeof doc.name === 'string' && /^[A-Z]{3}$/.test(String(doc.currency)) &&
      periods(doc.annual) && periods(doc.quarterly) && doc.annual.length > 0 && Array.isArray(doc.notes);
  }
  function why(key, p, doc) {
    if (isBank(doc) && /^(cogs|gp|gm|inv|assetsCur|capex|fcf|opi|debt|de)$/.test(key)) return 'Banks, brokers and insurers do not report this line.';
    if ((key === 'roe' || key === 'de') && num(p.equity) && p.equity <= 0) return 'Shareholders\' equity is zero or negative, so the ratio means nothing.';
    if (key === 'eps' && p.derived) return 'This quarter is worked out from the annual figure, which gives no earnings per share for it.';
    return MISSING;
  }
  // The eight key figures of period p, each with its change on b, the same period a year before ({} when there is
  // none). opt: { unit: what unitFor() gave, quarterly: true when p is a single quarter }. Gives
  // [{ id, label, value, change, tone, why }]: change is '' when it cannot be worked out, tone is the number whose
  // sign colours it, and why says what is behind a missing value. The Research page and the Price chart page both
  // draw their cards from this, so the two always agree.
  function keyFigures(doc, p, b, opt) {
    var F = fmt(), yearly = opt.quarterly ? 4 : 1, cur = doc.currency, unit = opt.unit, vs = b.label ? ' vs ' + b.label : '';
    var gm = margin(p.gp, p.rev), nm = margin(p.ni, p.rev), r = roe(num(p.ni) ? p.ni * yearly : null, p.equity, b.equity), de = debtToEquity(p.debt, p.equity);
    var bGm = margin(b.gp, b.rev), bNm = margin(b.ni, b.rev), bRoe = roe(num(b.ni) ? b.ni * yearly : null, b.equity, undefined), deChange = diff(de, debtToEquity(b.debt, b.equity));
    function g(now, before) { var x = growth(now, before); return num(x) ? F.pct(x, 1) + vs : ''; }
    function gp(now, before) { var x = diff(now, before); return num(x) ? pts(x) + vs : ''; }
    function one(id, label, value, change, tone, key) { return { id: id, label: label, value: value, change: change, tone: tone, why: why(key || id, p, doc) }; }
    return [
      one('rev', 'Revenue', money(p.rev, unit, cur), g(p.rev, b.rev), growth(p.rev, b.rev)),
      one('gm', 'Gross margin', pctText(gm), gp(gm, bGm), diff(gm, bGm)),
      one('opi', 'Operating income', money(p.opi, unit, cur), g(p.opi, b.opi), growth(p.opi, b.opi)),
      one('nm', 'Net margin', pctText(nm), gp(nm, bNm), diff(nm, bNm), 'ni'),
      one('eps', 'Earnings per share, diluted', num(p.eps) ? F.num(p.eps, 2) : F.dash, g(p.eps, b.eps), growth(p.eps, b.eps)),
      one('roe', opt.quarterly ? 'Return on equity, yearly rate' : 'Return on equity', pctText(r), gp(r, bRoe), diff(r, bRoe)),
      one('fcf', 'Free cash flow', money(p.fcf, unit, cur), g(p.fcf, b.fcf), growth(p.fcf, b.fcf)),
      one('de', 'Debt to equity', num(de) ? F.num(de, 2) + 'x' : F.dash, num(deChange) ? F.signed(deChange, 2) + vs : '', 0)
    ];
  }
  window.__researchMath = { ratio: ratio, margin: margin, growth: growth, diff: diff, roe: roe, debtToEquity: debtToEquity, dupont: dupont, bridge: bridge, ttm: ttm, ttmAll: ttmAll, quarterEps: quarterEps, unitFor: unitFor,
    money: money, isBank: isBank, valid: valid, keyFigures: keyFigures };

  // ---------------------------------------------------------------- the page
  var U = window.HuatUI, M = window.HuatMarket, C = window.HuatCharts;
  if (!U || !M || !C || !document.getElementById('rs')) return;
  var el = U.el, F = U.fmt;
  function $(id) { return document.getElementById(id); }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
  function fill(node) {                  // replaces what is in node; lists are flattened, null and false are skipped
    var parts = [];
    (function add(x) { if (Array.isArray(x)) x.forEach(add); else if (x !== null && x !== undefined && x !== false && x !== '') parts.push(x); })(Array.prototype.slice.call(arguments, 1));
    node.replaceChildren.apply(node, parts);
  }
  function pref(value) {
    try {
      if (value === undefined) return localStorage.getItem('huat.beta.research.sym');
      localStorage.setItem('huat.beta.research.sym', value);
    } catch (e) { /* remembering the last company is optional */ }
    return null;
  }
  var CLS = { stock: 'Stock', etf: 'Fund', crypto: 'Crypto' };
  var s = { sym: '', doc: null, view: 'annual', quote: null, stop: null, charts: [], load: 0 };
  var picker, viewTabs;

  function mockQ(first) { return M.mock ? (first ? '?mock=1' : '&mock=1') : ''; }
  function periods() {
    var d = s.doc;
    if (s.view === 'quarterly') return d.quarterly;
    if (s.view === 'ttm') return ttmAll(d);
    return d.annual;
  }
  // The same period a year earlier.
  function yearBefore(list, i) {
    var p = list[i], k;
    if (s.view === 'annual') return i > 0 ? list[i - 1] : null;
    if (s.view === 'quarterly') { for (k = i - 1; k >= 0; k--) if (list[k].fp === p.fp && list[k].fy === p.fy - 1) return list[k]; return null; }
    for (k = i - 1; k >= 0; k--) if (list[k].index === p.index - 4) return list[k];
    return null;
  }

  function amount(v) { return money(v, s.unit, s.doc ? s.doc.currency : 'USD'); }
  function mark(p) { return p.label + (p.derived ? '*' : ''); }

  function card(id, label, value, change, changeTone, title) {
    var missing = value === F.dash;
    return el('div', { class: 'card', id: 'rs-k-' + id, title: missing ? title : null },
      el('div', { class: 'k' }, label),
      el('div', { class: 'v' }, value),
      el('div', { class: 's ' + (missing ? '' : U.tone(changeTone)) }, missing ? '' : change));
  }
  function drawCards(list) {
    var box = $('rs-kpis'), i = list.length - 1;
    box.replaceChildren();
    if (!list.length) return;
    keyFigures(s.doc, list[i], yearBefore(list, i) || {}, { unit: s.unit, quarterly: s.view === 'quarterly' }).forEach(function (k) {
      box.append(card(k.id, k.label, k.value, k.change, k.tone, k.why));
    });
  }

  function chart(kind, id, options) {
    var node = $(id);
    node.replaceChildren();
    s.charts.push(C[kind](node, options));
  }
  function drawCharts(list) {
    s.charts.forEach(function (c) { if (c && c.destroy) c.destroy(); });
    s.charts = [];
    var d = s.doc, shown = list.slice(s.view === 'annual' ? -5 : -8), last = list[list.length - 1];
    var cats = shown.map(mark), yAmount = function (v) { return amount(v); };
    chart('bars', 'rs-c-rev', { categories: cats, height: 240, yFormat: yAmount, empty: 'No periods to show.',
      label: 'Revenue and net income by period, in ' + d.currency + ' ' + s.unit.word,
      series: [{ name: 'Revenue', color: '--blue', values: shown.map(function (p) { return p.rev; }) }, { name: 'Net income', color: '--accent', values: shown.map(function (p) { return p.ni; }) }] });
    var steps = bridge(last);
    setText($('rs-wf-period'), last ? mark(last) : '');
    chart('waterfall', 'rs-c-wf', { steps: steps, height: 240, yFormat: yAmount, empty: 'Revenue or net income is missing for this period.' });
    $('rs-c-wf').dataset.sum = steps.length ? String(steps.reduce(function (a, st) { return st.kind === 'total' ? st.value : a + st.value; }, 0)) : '';
    var at = {}, lines = [['Gross', 'gp', '--blue'], ['Operating', 'opi', '--accent'], ['Net', 'ni', '--up'], ['Free cash flow', 'fcf', '--dim']].map(function (m) {
      return { name: m[0], color: m[2], points: shown.map(function (p) { var t = Date.parse(p.end); at[t] = mark(p); return { t: t, y: margin(p[m[1]], p.rev) }; }).filter(function (pt) { return num(pt.y); }) };
    }).filter(function (line) { return line.points.length; });
    chart('line', 'rs-c-mar', { series: lines, height: 240, baseline: 0, xTicks: shown.map(function (p) { return { t: Date.parse(p.end), label: mark(p) }; }), yFormat: function (v) { return F.num(v, 0) + '%'; },
      xFormat: function (t) { var best = null; Object.keys(at).forEach(function (k) { if (best === null || Math.abs(k - t) < Math.abs(best - t)) best = k; }); return best === null ? '' : at[best]; },
      empty: 'No margins can be worked out.', label: 'Gross, operating, net and free cash flow margin by period, in percent' });
    var four = shown.slice(-4).filter(function (p) { return num(p.assets); }), bcats = [], parts = { cash: [], recv: [], inv: [], other: [], debt: [], liab: [], equity: [] };
    four.forEach(function (p) {
      var cash = (p.cash || 0) + (p.sti || 0), recv = p.recv || 0, inv = p.inv || 0, restLiab = num(p.liab) ? p.liab - (p.debt || 0) : null;
      bcats.push(mark(p) + ' owns', mark(p) + ' owes');
      parts.cash.push(cash, null); parts.recv.push(recv || null, null); parts.inv.push(inv || null, null); parts.other.push(Math.max(0, p.assets - cash - recv - inv), null);
      parts.debt.push(null, p.debt); parts.liab.push(null, num(restLiab) && restLiab >= 0 ? restLiab : null); parts.equity.push(null, num(p.equity) && p.equity > 0 ? p.equity : null);
    });
    chart('bars', 'rs-c-bal', { categories: bcats, stacked: true, height: 240, yFormat: yAmount, empty: 'No balance sheet to show.',
      label: 'What the company owns beside what it owes, by period',
      series: [{ name: 'Cash and investments', color: '--up', values: parts.cash }, { name: 'Receivables', color: '--blue', values: parts.recv }, { name: 'Inventory', color: '--on-accent-box', values: parts.inv },
        { name: 'Other assets', color: '--dim', values: parts.other }, { name: 'Debt', color: '--down', values: parts.debt }, { name: 'Other liabilities', color: '--outline', values: parts.liab }, { name: 'Equity', color: '--accent', values: parts.equity }] });
  }

  function table(head, rows) {
    return el('table', null,
      el('thead', null, el('tr', null, head.map(function (h, i) { return el('th', { class: i ? '' : 'l', scope: 'col' }, h); }))),
      el('tbody', null, rows.map(function (r) { return el('tr', null, r.map(function (c, i) { return i ? el('td', { title: c === F.dash ? MISSING : null }, c) : el('th', { class: 'l', scope: 'row' }, c); })); })));
  }
  function drawTables(list) {
    var shown = list.slice(s.view === 'annual' ? -5 : -8);
    $('rs-cash').replaceChildren(table([''].concat(shown.map(mark)), [
      ['Cash from operations'].concat(shown.map(function (p) { return amount(p.cfo); })),
      ['Capital spending'].concat(shown.map(function (p) { return amount(p.capex); })),
      ['Free cash flow'].concat(shown.map(function (p) { return amount(p.fcf); })),
      ['Share buybacks'].concat(shown.map(function (p) { return amount(p.buyback); })),
      ['Dividends'].concat(shown.map(function (p) { return amount(p.div); })),
      ['Free cash flow, % of revenue'].concat(shown.map(function (p) { return pctText(margin(p.fcf, p.rev)); }))]));
    var years = s.doc.annual, from = Math.max(0, years.length - 5), rows = [];
    for (var i = from; i < years.length; i++) {
      var x = dupont(years[i], i ? years[i - 1] : null);
      rows.push([years[i].label, pctText(x.margin), num(x.turnover) ? F.num(x.turnover, 2) : F.dash, num(x.multiplier) ? F.num(x.multiplier, 2) : F.dash, pctText(x.roe)]);
    }
    $('rs-dupont').replaceChildren(table(['Year', 'Net margin', 'Asset turnover', 'Equity multiplier', 'Return on equity'], rows));
  }

  function drawPrice() {
    var d = s.doc, q = s.quote, ins = M.find(s.sym), last = q && num(q.last) ? q.last : null;
    setText($('rs-last'), last === null ? F.dash : F.price(last, ins ? ins.priceDp : 2));
    var chg = $('rs-chg');
    setText(chg, q && num(q.change) ? F.signed(q.change, ins ? ins.priceDp : 2) + ' (' + F.pct(q.changePct) + ')' : last === null ? 'No price right now' : '');
    chg.className = 'dk-chg ' + (q ? U.tone(q.change) : '');
    var cap = F.dash, pe = F.dash, capWhy = 'Needs a price and the share count from the latest filing.', peWhy = 'Needs a price and four quarters of earnings per share above zero.';
    if (d && d.currency !== 'USD') capWhy = peWhy = 'Not worked out: the company reports in ' + d.currency + ' and the token is priced in US dollars.';
    else if (d && last !== null) {
      if (d.sharesOut && num(d.sharesOut.value) && d.sharesOut.value > 0) cap = F.compactMoney(d.sharesOut.value * last);
      var all = ttmAll(d), t = all[all.length - 1];
      if (t && num(t.eps) && t.eps > 0) pe = F.num(last / t.eps, 1);
    }
    var off = last === null || (q && q.tradable === false), trade = $('rs-trade');
    trade.classList.toggle('rs-off', !!off);
    trade.title = off ? 'There is no price for ' + s.sym + ' right now, so an order could not fill.' : '';
    setText(trade, off ? 'Trade ' + s.sym + ' (no price now)' : 'Trade ' + s.sym);
    $('rs-src').hidden = last === null && s.priced === false;      // "live" would be wrong for a name that has no price
    setText($('rs-cap'), cap); $('rs-cap').title = cap === F.dash ? capWhy : '';
    setText($('rs-pe'), pe); $('rs-pe').title = pe === F.dash ? peWhy : '';
  }

  function draw() {
    var d = s.doc, list = periods(), last = list[list.length - 1];
    setText($('rs-unit'), d.currency + ', in ' + s.unit.word);
    setText($('rs-latest'), last ? mark(last) + ', to ' + F.date(Date.parse(last.end)) : F.dash);
    drawCards(list); drawCharts(list); drawTables(list); drawPrice();
    document.documentElement.dataset.view = s.view;
  }

  function message(text, link) {
    var m = $('rs-msg');
    fill(m, text, link ? ' ' : null, link || null);
    m.hidden = !text;
  }
  function head(ins) {
    setText($('rs-sym'), s.sym);
    setText($('rs-cls'), ins ? CLS[ins.cls] || '' : '');
    setText($('rs-name'), ins ? ins.name + (ins.sector ? ' · ' + ins.sector : '') : '');
    var t = $('rs-trade');
    t.href = 'trade?s=' + encodeURIComponent(s.sym) + mockQ(false);
    setText(t, 'Trade ' + s.sym);
    drawWatch();
    $('rs-chart').href = 'chart?t=' + encodeURIComponent(s.sym);
    $('rs-chart').title = 'Price chart of ' + s.sym + ' (TradingView)';
    document.title = s.sym + ' research · ' + document.title.replace(/^.* research · /, '');
  }
  function drawWatch() {
    var b = $('rs-watch'), on = U.watchlist.has(s.sym);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    setText(b, on ? '\u2605 Watching' : '\u2606 Watch');
  }
  function watch() {
    if (s.stop) s.stop();
    s.quote = null; s.priced = null;
    var sym = s.sym;
    s.stop = M.watch([sym], function (q) { if (q && q.sym === sym && sym === s.sym) { s.quote = q; drawPrice(); } });
    M.quote(sym).then(function (q) { if (sym === s.sym) { s.quote = q; s.priced = !!q && num(q.last); drawPrice(); } }).catch(function () { if (sym === s.sym) { s.priced = false; drawPrice(); } });
  }
  function ttmState() {
    var ok = !!s.doc && ttmAll(s.doc).length > 0, b = null;
    Array.prototype.forEach.call(viewTabs.el.querySelectorAll('button'), function (x) { if (/12 months/.test(x.textContent)) b = x; });
    if (b) { b.disabled = !ok; b.title = ok ? '' : 'Needs four quarters in a row, and this company\'s filings do not give them.'; }
    if (!ok && s.view === 'ttm') { s.view = 'annual'; viewTabs.set('annual'); }
  }

  function show(sym, fromUser) {
    var ins = M.find(sym);
    if (!ins) { ins = M.find('NVDA') || M.instruments().filter(function (i) { return i.research; })[0] || M.instruments()[0]; }
    if (!ins) { message('The list of instruments could not be loaded. Try again in a minute.'); return Promise.resolve(); }
    s.sym = ins.sym; s.doc = null;
    var my = ++s.load;
    pref(s.sym);
    if (picker) picker.set(s.sym);
    if (fromUser || new URLSearchParams(location.search).get('s') !== s.sym) {
      try { history.replaceState(null, '', location.pathname + '?s=' + encodeURIComponent(s.sym) + mockQ(false)); } catch (e) { /* the address is a convenience */ }
    }
    head(ins);
    $('rs-body').hidden = true;
    setText($('rs-source'), '');
    ['rs-unit', 'rs-cap', 'rs-pe', 'rs-latest'].forEach(function (id) { setText($(id), F.dash); });
    watch();
    var file = M.researchFile(s.sym);
    if (!file) {
      ttmState();
      message('No company figures for this kind of instrument.', el('a', { href: 'trade?s=' + encodeURIComponent(s.sym) + mockQ(false) }, 'Trade ' + s.sym + ' with play money'));
      if (ins.cls === 'stock') message('There are no company figures for ' + s.sym + ' yet: it does not file standard reports with the SEC.', el('a', { href: 'trade?s=' + encodeURIComponent(s.sym) + mockQ(false) }, 'Trade ' + s.sym + ' with play money'));
      return Promise.resolve();
    }
    message('Loading the figures for ' + s.sym + '.');
    return fetch(file, { credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('not found');
      return r.json();
    }).then(function (doc) {
      if (my !== s.load) return;
      if (!valid(doc, s.sym)) throw new Error('bad file');
      s.doc = doc;
      var top = doc.annual[doc.annual.length - 1];
      s.unit = unitFor(num(top.rev) ? top.rev : num(top.ni) ? top.ni : top.assets);
      message('');
      ttmState();
      var newest = (doc.quarterly.length ? doc.quarterly : doc.annual).slice(-1)[0];
      fill($('rs-source'), 'Source: SEC filings, as reported. Collected ' + F.date(Date.parse(doc.updated)) + '. Latest period: ' + newest.label + ', to ' + F.date(Date.parse(newest.end)) + '. ',
        /^https:\/\/www\.sec\.gov\//.test(String(doc.filingsUrl)) ? el('a', { href: doc.filingsUrl, target: '_blank', rel: 'noopener nofollow' }, 'The company\'s filings at the SEC') : null,
        doc.currency !== 'USD' ? ' Figures are in ' + doc.currency + '. Market value and price to earnings are not worked out, because the token is priced in US dollars and may stand for a different number of shares.' : null,
        doc.quarterly.some(function (q) { return q.derived; }) ? ' * A quarter worked out as the year minus the first nine months.' : null);
      fill($('rs-notes'), doc.notes.filter(function (n) { return typeof n === 'string'; }).map(function (n) { return el('li', null, n); }));
      $('rs-body').hidden = false;
      draw();
    }).catch(function () {
      if (my !== s.load) return;
      message('The figures for ' + s.sym + ' could not be loaded. Try again in a minute.');
    });
  }

  function start() {
    U.sourceTag($('rs-src'));
    $('rs-watch').addEventListener('click', function () { if (s.sym) U.watchlist.toggle(s.sym); });
    U.watchlist.on(drawWatch);
    window.HuatTapeShow = function (sym) { show(sym, true); };   // a company clicked in the price tape
    picker = U.picker($('rs-pick'), { placeholder: 'Find a company', label: 'Company', onPick: function (i) { show(i.sym, true); } });
    viewTabs = U.tabs($('rs-view'), [{ id: 'annual', label: 'Annual' }, { id: 'quarterly', label: 'Quarterly' }, { id: 'ttm', label: '12 months' }], { value: 'annual', label: 'Periods', onChange: function (id) {
      if (id === 'ttm' && !(s.doc && ttmAll(s.doc).length)) { viewTabs.set(s.view); return; }
      s.view = id;
      if (s.doc) draw();
    } });
    var wanted = U.params().s || pref() || 'NVDA';
    return show(wanted, false);
  }
  function ready() { document.documentElement.dataset.ready = '1'; }
  M.ready.then(start).then(ready, ready);
})();
