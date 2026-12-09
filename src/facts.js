// The facts cells on the Price chart page: a row of small cells beside the Ticker and Compare boxes that says what
// is being charted. coin.js fills it for a coin (market figures from CoinGecko), company.js for a company (key
// figures from its filings with the SEC), currency.js for a pair of currencies (the ECB's reference rates),
// commodity.js for a commodity (the World Bank's monthly prices) and stockindex.js for a stock index (what it is,
// and whether its exchange is open). This file only draws what they hand over, and tells the chart how much height
// the row takes.
//
//   HuatFacts.show('coin', { head: {...}, cells: [...], moves: {...} })   draws the cells (see head, cell and periods below)
//   HuatFacts.show('coin', { message: 'One line of text' })               one line of text in place of the cells
//   HuatFacts.hide('coin')                                                hides the cells, if 'coin' was the one showing
//   HuatFacts.fit()                                                       tells the chart how much height the row takes now
(function () {
  'use strict';
  var owner = '';             // who filled the cells last: 'coin', 'company', 'currency', 'commodity', 'index', or '' while they are hidden
  var BLANK = String.fromCharCode(160);   // a space that keeps an empty line as tall as a full one
  function $(id) { return document.getElementById(id); }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
  function fill(node, kids) { while (node.firstChild) node.removeChild(node.firstChild); kids.forEach(function (k) { if (k) node.appendChild(k); }); return node; }
  // A link goes to another site over https or to a page of this site, and nowhere else.
  function safe(href) { return typeof href === 'string' && /^(https:\/\/[a-z0-9.-]+(\/|$)|[a-z][a-z0-9-]*(\?|$))/i.test(href) ? href : ''; }

  // The chart gives up the height the cells add to the top row (chart.html, --cf-h), so the page still fits the
  // screen. Beside the boxes that is a few pixels; where the cells take more rows, or sit under the boxes, it is more.
  function fit() {
    var top = document.querySelector('.ch-top'), form = $('f'), main = document.querySelector('main');
    if (main) main.style.setProperty('--cf-h', (top && form ? Math.max(0, top.offsetHeight - form.offsetHeight) : 0) + 'px');
  }

  // The first cell, two cells wide: what is being charted, how fresh the figures are, the main figure, whose data
  // it is, and a line of detail.
  // m: { name, href, hrefTitle, outside, tag, fresh, freshTitle, v, n, s, credit: { text, href, title }, sim, title }
  function head(m) {
    var link = safe(m.href), d = h('div', 'card cf-id'), name = h(link ? 'a' : 'span', 'cf-name', m.name);
    d.id = 'cf-id';
    if (m.title) d.title = m.title;
    name.id = 'cf-name';
    if (link) {
      name.setAttribute('href', link);
      if (m.outside) { name.setAttribute('target', '_blank'); name.setAttribute('rel', 'noopener nofollow'); }
      if (m.hrefTitle) name.title = m.hrefTitle;
    }
    var what = fill(h('span', 'cf-what'), [name]);
    if (m.tag) { var tag = h('span', 'cf-tag', m.tag); tag.id = 'cf-tag'; what.appendChild(tag); }
    var age = h('span', 'cf-age', m.fresh || '');
    age.id = 'cf-age';
    if (m.freshTitle) age.title = m.freshTitle;
    var fig = h('span', 'cf-fig', m.v);
    fig.id = 'cf-px';
    if (m.n) { fig.appendChild(document.createTextNode(' ')); fig.appendChild(h('small', '', m.n)); }
    var by = null, from = m.credit && safe(m.credit.href);
    if (m.sim) { by = h('span', 'tag dk-sim', 'Simulated figures'); by.id = 'cf-sim'; }   // made-up figures are nobody's data
    else if (from) {
      by = h('a', 'cf-credit', m.credit.text);
      by.id = 'cf-credit';
      by.setAttribute('href', from); by.setAttribute('target', '_blank'); by.setAttribute('rel', 'noopener nofollow');
      if (m.credit.title) by.title = m.credit.title;
    }
    var sub = h('div', 's', m.s || BLANK);
    sub.id = 'cf-sub';
    return fill(d, [fill(h('div', 'k'), [what, age]), fill(h('div', 'v'), [fig, by]), sub]);
  }
  // One cell: a label, a figure with an optional small note beside it, and a small line under it.
  // c: { id, k, v, n, s, tone: 'up' | 'down' | '', title }
  function cell(c) {
    var d = h('div', 'card'), v = h('div', 'v', c.v);
    if (c.id) d.id = 'cf-k-' + c.id;
    if (c.title) d.title = c.title;
    if (c.n) { v.appendChild(document.createTextNode(' ')); v.appendChild(h('small', '', c.n)); }
    return fill(d, [h('div', 'k', c.k), v, h('div', 's' + (c.tone ? ' ' + c.tone : ''), c.s || BLANK)]);
  }
  // A cell two cells wide with one figure for each of up to four periods. p: { label, title, list: [{ k, v, tone }] }
  function periods(p) {
    var d = h('div', 'card cf-moves'), row = h('div', 'cf-row');
    if (p.title) d.title = p.title;
    fill(row, p.list.map(function (m) { return fill(h('div'), [h('span', '', m.k), h('b', m.tone || '', m.v)]); }));
    return fill(d, [h('div', 'k', p.label), row]);
  }

  function show(who, m) {
    var box = $('cf'), cards = $('cf-cards'), msg = $('cf-msg');
    if (!box || !cards || !msg) return;
    owner = who;
    box.hidden = false;
    box.setAttribute('data-kind', who);
    cards.hidden = !!m.message;
    msg.hidden = !m.message;
    msg.textContent = m.message || '';
    fill(cards, m.message ? [] : [head(m.head)].concat(m.cells.map(cell), [].concat(m.moves || []).map(periods)));   // m.moves: one cell of periods, or a list of them
    var go = $('cf-go'), to = !m.message && m.go ? safe(m.go.href) : '';   // m.go: { text, href, title }, a button that ends the row
    if (go) {
      go.hidden = !to;
      if (to) { go.setAttribute('href', to); go.textContent = m.go.text; go.title = m.go.title || ''; }
    }
    fit();
  }
  function hide(who) {
    var box = $('cf');
    if (!box || who !== owner) return;                // the cells are another's now, or already hidden
    owner = '';
    box.hidden = true;
    box.removeAttribute('data-kind');
    fit();
  }
  // The height the row takes changes when the window is resized (the cells wrap) and once the typefaces have arrived.
  if (typeof ResizeObserver === 'function') {
    document.addEventListener('DOMContentLoaded', function () {
      var top = document.querySelector('.ch-top');
      if (top) new ResizeObserver(function () { fit(); }).observe(top);
    });
  }
  window.addEventListener('resize', fit);
  window.addEventListener('load', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);

  window.HuatFacts = Object.freeze({ show: show, hide: hide, fit: fit });
})();
