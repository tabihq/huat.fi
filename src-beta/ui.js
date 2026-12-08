/* huat.fi beta: the small shared kit of the desk pages (Trade, Portfolio, Research). Sets one global: window.HuatUI.
   No libraries. It builds every node with createElement and textContent, so text from the network, the address bar
   or browser storage can never turn into markup. The matching styles are the "desk kit" section at the end of style.css.

   HuatUI.el(tag, attrs, ...children) -> element
     Makes one HTML element.   HuatUI.el('td', { class: 'l', text: 'NVDA' })
     attrs (may be null or left out):
       class     a string, or a list whose empty entries are skipped: ['tag', isLive && 'live']
       text      becomes textContent
       dataset   { id: 'x' } sets data-id="x"
       on        { click: fn } is added with addEventListener
       style     { '--dk-fill': '40%' } or 'width: 40%'. Set one property at a time; a value with quotes, a backslash
                 or url( is left out, so data cannot make the page load anything.
       href, src, action, formaction, poster   only relative addresses and http: or https: links; anything else is left out
       value     set as the attribute and as the live value (after the children, so it also works on a select)
       aria-...  written as text, so 'aria-pressed': false gives aria-pressed="false"
       other     true writes the bare attribute (disabled: true), false, null and undefined leave it out,
                 everything else is written as text. Names that start with "on", and innerHTML, outerHTML, html,
                 srcdoc and srcset, are always left out. A link with a target also gets rel="noopener".
     children: elements and strings (a string or number becomes a text node). Lists are flattened and null, undefined,
     false and true are skipped, so  cond && el(...)  and  rows.map(...)  can be passed as they are.
     It throws a TypeError for script, style, iframe, frame, frameset, object, embed, link, meta and base.

   HuatUI.fmt   every function gives '—' (HuatUI.fmt.dash) for anything that is not a finite number: null, undefined,
                NaN, Infinity, and also numbers written as text. Minus is the plain '-'. A value that rounds to zero has no sign.
     money(n, dp)      '$1,234.50'  '-$12.00'      dp is the number of decimals, 2 if left out      fmt.money(-12) -> '-$12.00'
     price(n, dp)      '96,420.00'                 with dp left out: 2 decimals, or for a price under 1 as many as show
                                                   four figures (0.01235), 10 at most               fmt.price(134.8, 2) -> '134.80'
     num(n, dp)        '1,235'                     dp decimals, 0 if left out                       fmt.num(1234.5, 1) -> '1,234.5'
     qty(n)            '0.25'  '1,200'             up to 6 decimals, no trailing zeros              fmt.qty(2.5) -> '2.5'
     pct(n, dp)        '+1.24%'  '-0.50%'  '0.00%' n is already in percent; dp is 2 if left out     fmt.pct(1.239) -> '+1.24%'
     signed(n, dp)     '+12.50'  '-4.01'  '0.00'   dp is 2 if left out                              fmt.signed(12.5) -> '+12.50'
     compact(n)        '1.24B' '18.3M' '950K' '12.5'   three figures; K, M, B, T                    fmt.compact(18300000) -> '18.3M'
     compactMoney(n)   '$1.24B'  '-$950K'                                                           fmt.compactMoney(1.24e9) -> '$1.24B'
     time(ms)          '14:32:07'                  the visitor's own time zone, 24 hours            fmt.time(Date.now())
     date(ms)          '8 Dec 2026'                                                                 fmt.date(order.placed)
     dateTime(ms)      '8 Dec 2026 14:32'                                                           fmt.dateTime(fill.time)
     ago(ms)           'just now' (under 5 seconds), '12 sec ago', '3 min ago', '2 hr ago', '1 day ago', '5 days ago',
                       and 'in 3 min' for a time that is still to come                              fmt.ago(quote.time)

   HuatUI.tone(n) -> 'up' when n is above zero, 'down' when below, '' for zero and for anything that is not a finite
     number. These are the class names style.css colours gains and losses with.   cell.className = HuatUI.tone(row.pnl)

   HuatUI.picker(container, { value, placeholder, label, onPick(instrument) }) -> { set(sym), focus(), value(), el }
     Adds a search box for instruments to container (an ARIA combobox). It waits for HuatMarket.ready, then lists what
     HuatMarket.search(text, 12) gives: ticker, name and a tag for the class. The first row is marked as you type.
     Keys: Down and Up move the mark (and open the list), Enter picks the marked row (or, with the list shut, a ticker
     typed in full), Escape shuts the list and then puts the current ticker back, Tab leaves without picking. A row can
     also be clicked or tapped. Enter in the box never sends a form the box sits in.
     onPick gets the instrument object from HuatMarket. set(sym) shows a ticker as the current one without calling
     onPick. value() is the current ticker or ''. label names the box for screen readers.
       var pick = HuatUI.picker(box, { value: 'NVDA', onPick: function (ins) { show(ins.sym); } });

   HuatUI.tabs(container, [{ id, label }], { value, onChange(id), label }) -> { set(id), value(), setLabel(id, text), el }
     Adds a row of buttons to container, one pressed at a time (aria-pressed). Ids are kept as text. onChange runs when
     the visitor picks another one, not when set(id) is called. set gives false for an id that is not there.
     options.label names the group for screen readers. Put the container in class="dk-seg" to stretch the buttons
     across the full width (the order type in the ticket).
       var t = HuatUI.tabs(head, [{ id: 'orders', label: 'Open orders' }, { id: 'fills', label: 'Fills' }], { onChange: draw });

   HuatUI.sourceTag(el) -> stop
     Keeps el (a span) showing where prices come from, read from HuatMarket.status() and HuatMarket.onStatus: the text
     is status.text, in green when live, amber when slow and red when offline. In mock mode it always reads
     'Simulated prices' in solid amber. Call stop() to end it.   var stop = HuatUI.sourceTag(document.getElementById('src'));

   HuatUI.toast(text, kind)
     Shows a short message at the foot of the screen for a few seconds (longer for longer text); a click removes it.
     kind is 'ok' (green edge), 'bad' (red edge) or '' (amber edge). All toasts share one aria-live region.
       HuatUI.toast('Order filled.', 'ok');

   HuatUI.confirm(text, { ok, cancel, danger }) -> Promise<boolean>
     Asks a question in a small dialog (the native dialog element). ok and cancel are the button words ('OK' and
     'Cancel' if left out); danger: true makes the ok button red. The cursor starts on the cancel button. Resolves true
     only when the ok button is pressed: Escape, the cancel button and a click outside the dialog give false.
       if (await HuatUI.confirm('Reset the paper account?', { ok: 'Reset', danger: true })) HuatPaper.reset();

   HuatUI.flash(el, n)
     Call it each time el is given a new number. When n differs from the number of the call before, el is tinted green
     (higher) or red (lower) for about half a second. Nothing is tinted on the first call, for a value that is not a
     finite number, or when the visitor has asked their device for less motion.   HuatUI.flash(lastCell, quote.last);

   HuatUI.params(query) -> { s, side, qty, type, limit, stop, tif, tab, mock }
     The page address's query, checked. query is only for tests: text to read in place of the address.
       s      a ticker in upper case, or '': 1 to 10 letters, digits or dots, starting with a letter or digit
       side   'buy', 'sell' or ''            type   'market', 'limit', 'stop' or ''        tif   'day', 'gtc', 'ioc' or ''
       qty, limit, stop   a number above zero written in plain digits (12 or 0.25), or null
       tab    up to 20 lower-case letters, digits or hyphens, or ''                        mock  true only for mock=1
     Nothing else from the address is passed on.   var p = HuatUI.params();   // on trade?s=nvda&side=buy -> p.s === 'NVDA'
*/
(function () {
  'use strict';

  var DASH = '\u2014';
  var noop = function () {};

  function isNum(n) { return typeof n === 'number' && isFinite(n); }

  // A page's own callback must not be able to break the control that called it: the error goes to the console instead.
  function report(e) {
    if (window.console && typeof window.console.error === 'function') window.console.error(e);
  }

  // ------------------------------------------------------------------------------------------------ el
  var NO_TAGS = ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link', 'meta', 'base'];
  var URL_ATTRS = ['href', 'src', 'action', 'formaction', 'poster', 'cite', 'data', 'background', 'ping', 'manifest', 'xlink:href'];
  var NO_ATTRS = ['innerhtml', 'outerhtml', 'html', 'srcdoc', 'srcset'];

  // A relative address, or a full http(s) one. Browsers skip control characters inside an address, which is how
  // "java<newline>script:" gets past a naive check, so an address that holds any is refused.
  function safeUrl(value) {
    if (typeof value !== 'string') return null;
    var s = value.trim();
    if (!s || /[\u0000-\u001f\u007f]/.test(s)) return null;
    if (/^[a-z][a-z0-9+.\-]*:/i.test(s)) return /^https?:\/\//i.test(s) ? s : null;
    return s;
  }

  // Each property goes through the browser's own setter, so one value cannot smuggle in a second property. Quotes,
  // backslashes and url( are the only ways to name a file to load, so a value with any of them is left out.
  function setStyle(node, value) {
    var pairs = [];
    if (typeof value === 'string') {
      value.split(';').forEach(function (part) {
        var i = part.indexOf(':');
        if (i > 0) pairs.push([part.slice(0, i).trim(), part.slice(i + 1).trim()]);
      });
    } else if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (k) { pairs.push([k, value[k]]); });
    }
    pairs.forEach(function (pair) {
      var prop = pair[0], v = pair[1];
      if (v === null || v === undefined || v === false || v === true) return;
      var text = String(v);
      if (!/^(--)?[a-zA-Z][a-zA-Z0-9\-]*$/.test(prop) || text.length > 200 || /["'\\]|url\s*\(/i.test(text)) return;
      if (prop.slice(0, 2) !== '--') prop = prop.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
      node.style.setProperty(prop, text);
    });
  }

  function setAttr(node, name, value) {
    var key = name.toLowerCase();
    if (value === null || value === undefined) return;
    if (!/^[a-z_][a-z0-9_.:\-]*$/i.test(name) || key.slice(0, 2) === 'on' || NO_ATTRS.indexOf(key) >= 0) return;
    if (URL_ATTRS.indexOf(key) >= 0) {
      var url = safeUrl(value);
      if (url !== null) node.setAttribute(name, url);
      return;
    }
    if (key.slice(0, 5) === 'aria-') { node.setAttribute(name, String(value)); return; }
    if (value === false) return;
    node.setAttribute(name, value === true ? '' : String(value));
  }

  function el(tag, attrs) {
    if (typeof tag !== 'string' || !/^[a-z][a-z0-9]*$/i.test(tag) || NO_TAGS.indexOf(tag.toLowerCase()) >= 0) {
      throw new TypeError('HuatUI.el does not make a "' + String(tag).slice(0, 20) + '" element.');
    }
    var node = document.createElement(tag), first = 2, value;
    if (attrs !== null && attrs !== undefined && (typeof attrs !== 'object' || Array.isArray(attrs) || attrs.nodeType)) {
      first = 1;   // no attributes were given: the second argument is already a child
    } else if (attrs) {
      Object.keys(attrs).forEach(function (name) {
        var v = attrs[name];
        if (name === 'class' || name === 'className') {
          if (Array.isArray(v)) v = v.filter(function (c) { return typeof c === 'string' && c; }).join(' ');
          if (typeof v === 'string' && v) node.className = v;
        } else if (name === 'text') {
          if (v !== null && v !== undefined) node.textContent = String(v);
        } else if (name === 'dataset') {
          if (v && typeof v === 'object') {
            Object.keys(v).forEach(function (k) {
              if (/^[a-z][a-zA-Z0-9]*$/.test(k) && v[k] !== null && v[k] !== undefined) node.dataset[k] = String(v[k]);
            });
          }
        } else if (name === 'on') {
          if (v && typeof v === 'object') {
            Object.keys(v).forEach(function (type) {
              if (/^[a-zA-Z]+$/.test(type) && typeof v[type] === 'function') node.addEventListener(type, v[type]);
            });
          }
        } else if (name === 'style') {
          setStyle(node, v);
        } else if (name === 'value') {
          value = v;
        } else {
          setAttr(node, name, v);
        }
      });
    }
    var add = function (child) {
      if (child === null || child === undefined || child === false || child === true) return;
      if (Array.isArray(child)) { child.forEach(add); return; }
      node.appendChild(child.nodeType ? child : document.createTextNode(String(child)));
    };
    for (var i = first; i < arguments.length; i++) add(arguments[i]);
    if (value !== null && value !== undefined && value !== false) {
      node.setAttribute('value', String(value));
      if ('value' in node) { try { node.value = String(value); } catch (e) { /* a file input takes no value */ } }
    }
    if (node.hasAttribute('target') && !node.hasAttribute('rel')) node.setAttribute('rel', 'noopener');
    return node;
  }

  // ------------------------------------------------------------------------------------------------ fmt
  var formats = Object.create(null);   // one Intl.NumberFormat per setting, made the first time it is asked for
  function format(key, options) { return formats[key] || (formats[key] = new Intl.NumberFormat('en-US', options)); }
  function fixed(dp) { return format('f' + dp, { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
  function places(dp, usual) { return isNum(dp) && dp >= 0 && dp <= 20 ? Math.round(dp) : usual; }
  // The sign goes in by hand, in front of any $: a value that rounds to zero then shows as 0.00, never as -0.00.
  function sign(n, body, plus) { return !/[1-9]/.test(body) ? '' : n < 0 ? '-' : plus ? '+' : ''; }

  function money(n, dp) {
    if (!isNum(n)) return DASH;
    var body = fixed(places(dp, 2)).format(Math.abs(n));
    return sign(n, body, false) + '$' + body;
  }
  function num(n, dp) {
    if (!isNum(n)) return DASH;
    var body = fixed(places(dp, 0)).format(Math.abs(n));
    return sign(n, body, false) + body;
  }
  function price(n, dp) {
    if (!isNum(n)) return DASH;
    var a = Math.abs(n), d = places(dp, -1);
    if (d < 0) d = a >= 1 || a === 0 ? 2 : Math.min(10, 3 - Math.floor(Math.log10(a)));   // under 1: four figures
    var body = fixed(d).format(a);
    return sign(n, body, false) + body;
  }
  function qty(n) {
    if (!isNum(n)) return DASH;
    var body = format('q', { minimumFractionDigits: 0, maximumFractionDigits: 6 }).format(Math.abs(n));
    return sign(n, body, false) + body;
  }
  function signed(n, dp) {
    if (!isNum(n)) return DASH;
    var body = fixed(places(dp, 2)).format(Math.abs(n));
    return sign(n, body, true) + body;
  }
  function pct(n, dp) { return isNum(n) ? signed(n, dp) + '%' : DASH; }

  var UNITS = ['', 'K', 'M', 'B', 'T'];
  // Rounded to three figures before the unit is chosen, so 999,950 steps up to 1M and never shows as 1000K.
  function compactBody(a) {
    var v = Number(a.toPrecision(3)), i = 0;
    while (v >= 1000 && i < UNITS.length - 1) { v /= 1000; i++; }
    return format('s', { maximumSignificantDigits: 3 }).format(Number(v.toPrecision(3))) + UNITS[i];
  }
  function compact(n) {
    if (!isNum(n)) return DASH;
    var body = compactBody(Math.abs(n));
    return sign(n, body, false) + body;
  }
  function compactMoney(n) {
    if (!isNum(n)) return DASH;
    var body = compactBody(Math.abs(n));
    return sign(n, body, false) + '$' + body;
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function when(ms) { return isNum(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms) : null; }
  function time(ms) {
    var d = when(ms);
    return d ? two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) : DASH;
  }
  function date(ms) {
    var d = when(ms);
    return d ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : DASH;
  }
  function dateTime(ms) {
    var d = when(ms);
    return d ? date(ms) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) : DASH;
  }
  function ago(ms) {
    if (!isNum(ms)) return DASH;
    var gap = Date.now() - ms, a = Math.abs(gap), text, days;
    if (a < 5000) return 'just now';
    if (a < 60000) text = Math.floor(a / 1000) + ' sec';
    else if (a < 3600000) text = Math.floor(a / 60000) + ' min';
    else if (a < 86400000) text = Math.floor(a / 3600000) + ' hr';
    else { days = Math.floor(a / 86400000); text = num(days) + (days === 1 ? ' day' : ' days'); }
    return gap > 0 ? text + ' ago' : 'in ' + text;
  }

  var fmt = Object.freeze({
    dash: DASH, money: money, price: price, num: num, qty: qty, pct: pct, signed: signed, compact: compact,
    compactMoney: compactMoney, time: time, date: date, dateTime: dateTime, ago: ago
  });

  function tone(n) { return isNum(n) ? (n > 0 ? 'up' : n < 0 ? 'down' : '') : ''; }

  // ------------------------------------------------------------------------------------------------ picker
  var serial = 0;
  var CLASS_NAMES = { stock: 'Stock', etf: 'ETF', crypto: 'Crypto' };
  var LIST_SIZE = 12;

  function usable(ins) { return !!ins && typeof ins === 'object' && typeof ins.sym === 'string' && ins.sym !== ''; }
  function shown(sym) { return typeof sym === 'string' ? sym.trim().toUpperCase().slice(0, 20) : ''; }

  function picker(container, options) {
    if (!container || typeof container.appendChild !== 'function') throw new TypeError('HuatUI.picker needs an element to draw into.');
    var opts = options && typeof options === 'object' ? options : {};
    var id = 'dk-pick-' + (++serial);
    var current = shown(opts.value);   // the ticker the page is showing; the box goes back to it when a search is given up
    var items = [], active = -1, open = false, ready = true;

    var input = el('input', {
      class: 'dk-pick-in', type: 'text', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false',
      'aria-haspopup': 'listbox', 'aria-controls': id + '-list',
      'aria-label': typeof opts.label === 'string' && opts.label ? opts.label : 'Find an instrument',
      autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
      placeholder: typeof opts.placeholder === 'string' ? opts.placeholder : 'Ticker or name', value: current
    });
    var list = el('ul', { class: 'dk-pick-list', id: id + '-list', role: 'listbox', 'aria-label': 'Matching instruments' });
    var note = el('p', { class: 'dk-pick-note', hidden: true });
    var pop = el('div', { class: 'dk-pick-pop', hidden: true }, list, note);
    var said = el('span', { class: 'sr', role: 'status', 'aria-live': 'polite' });   // tells a screen reader how many rows there are
    var wrap = el('div', { class: 'dk-pick' }, input, pop, said);
    container.appendChild(wrap);

    // The list is fixed to the screen under the box (above it when there is no room below), so a panel that clips
    // its contents cannot cut it off. It is put in place again whenever anything scrolls or the window changes size.
    function place() {
      if (!open) return;
      var r = input.getBoundingClientRect(), root = document.documentElement, view = window.visualViewport;
      var top = view ? view.offsetTop : 0, bottom = view ? view.offsetTop + view.height : root.clientHeight;
      var below = bottom - r.bottom - 6, above = r.top - top - 6, up = below < 140 && above > below;
      var width = Math.max(0, Math.min(Math.max(r.width, 260), root.clientWidth - 16));
      pop.style.width = width + 'px';
      pop.style.left = Math.max(8, Math.min(r.left, root.clientWidth - 8 - width)) + 'px';
      pop.style.maxHeight = Math.max(96, Math.min(324, up ? above : below)) + 'px';
      pop.style.top = up ? 'auto' : (r.bottom + 2) + 'px';
      pop.style.bottom = up ? (root.clientHeight - r.top + 2) + 'px' : 'auto';
    }
    function listen(on) {
      var how = on ? 'addEventListener' : 'removeEventListener';
      window[how]('scroll', place, true);
      window[how]('resize', place);
      if (window.visualViewport) { window.visualViewport[how]('resize', place); window.visualViewport[how]('scroll', place); }
    }
    function show() {
      pop.hidden = false;
      if (!open) { open = true; listen(true); }
      input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
      place();
    }
    function hide() {
      if (open) { open = false; listen(false); }
      pop.hidden = true;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function mark() {
      var rows = list.children, row = active >= 0 ? rows[active] : null;
      for (var i = 0; i < rows.length; i++) rows[i].setAttribute('aria-selected', i === active ? 'true' : 'false');
      if (!row) { input.removeAttribute('aria-activedescendant'); return; }
      input.setAttribute('aria-activedescendant', row.id);
      if (row.offsetTop < pop.scrollTop) pop.scrollTop = row.offsetTop;
      else if (row.offsetTop + row.offsetHeight > pop.scrollTop + pop.clientHeight) pop.scrollTop = row.offsetTop + row.offsetHeight - pop.clientHeight;
    }
    // which: true marks the first row, 'last' the last one, false none.
    function search(which) {
      var text = input.value.trim(), market = window.HuatMarket, message = '', found;
      items = [];
      active = -1;
      if (!market || typeof market.search !== 'function') message = 'The list of instruments is not available.';
      else if (!ready) message = 'Loading the list of instruments.';
      else {
        try {
          found = market.search(text, LIST_SIZE);
          if (Array.isArray(found)) items = found.filter(usable).slice(0, LIST_SIZE);
        } catch (e) { report(e); message = 'The search did not work. Try again.'; }
        if (!items.length && !message && text) message = 'No match for "' + text.slice(0, 20) + '".';
      }
      list.textContent = '';
      items.forEach(function (ins, i) {
        var kind = typeof ins.cls === 'string' && Object.prototype.hasOwnProperty.call(CLASS_NAMES, ins.cls) ? CLASS_NAMES[ins.cls] : '';
        list.appendChild(el('li', { class: 'dk-pick-opt', role: 'option', id: id + '-o' + i, 'aria-selected': 'false', dataset: { i: i } },
          el('b', { text: ins.sym }), el('span', { text: typeof ins.name === 'string' ? ins.name : '' }),
          kind && el('i', { class: 'tag dk-quiet', text: kind })));
      });
      list.hidden = !items.length;
      note.hidden = !message;
      note.textContent = message;
      said.textContent = items.length ? (items.length === 1 ? '1 match' : items.length + ' matches') : message;
      if (!items.length && !message) { hide(); return; }
      if (items.length && which) active = which === 'last' ? items.length - 1 : 0;
      show();
      mark();
    }
    function pick(ins) {
      current = shown(ins.sym);
      input.value = current;
      hide();
      said.textContent = '';
      if (typeof opts.onPick === 'function') { try { opts.onPick(ins); } catch (e) { report(e); } }
    }

    var market = window.HuatMarket;
    if (market && market.ready && typeof market.ready.then === 'function') {
      ready = false;
      var arrived = function () { ready = true; if (open) search(true); };
      market.ready.then(arrived, arrived);
    }

    input.addEventListener('input', function () {
      if (input.value.trim()) search(true); else hide();
    });
    // A click puts the cursor where it lands only after this event, so the text is selected a moment later.
    input.addEventListener('focus', function () {
      setTimeout(function () { if (document.activeElement === input) { try { input.select(); } catch (e) { /* nothing to select */ } } }, 0);
    });
    input.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      var key = e.key, down = key === 'ArrowDown', text, exact = null, source = window.HuatMarket;
      if (down || key === 'ArrowUp') {
        e.preventDefault();
        if (!open || !items.length) {
          if (!(e.altKey && !down)) search(e.altKey ? false : down ? true : 'last');
        } else if (e.altKey) {
          if (!down) hide();
        } else {
          active = active < 0 ? (down ? 0 : items.length - 1) : (active + (down ? 1 : items.length - 1)) % items.length;
          mark();
        }
      } else if (key === 'Enter') {
        e.preventDefault();   // the box may sit inside a form: Enter here must not send it
        if (open && active >= 0 && items[active]) { pick(items[active]); return; }
        text = input.value.trim();
        if (text && source && typeof source.find === 'function') { try { exact = source.find(text); } catch (err) { report(err); } }
        if (usable(exact)) pick(exact); else if (text) search(true);
      } else if (key === 'Escape') {
        if (open) { e.preventDefault(); e.stopPropagation(); hide(); }
        else if (input.value !== current) { e.preventDefault(); input.value = current; try { input.select(); } catch (err2) { /* nothing to select */ } }
      }
    });
    wrap.addEventListener('focusout', function (e) {
      if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
      hide();
      input.value = current;
    });
    // Pressing on the list must not take the cursor out of the box, or the list would shut before the click lands.
    pop.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) {
      var row = e.target && typeof e.target.closest === 'function' ? e.target.closest('.dk-pick-opt') : null;
      var ins = row && list.contains(row) ? items[Number(row.dataset.i)] : null;
      if (!ins) return;
      pick(ins);
      // On a touch screen the keyboard would stay up over the page that was just asked for.
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) input.blur();
    });

    return {
      set: function (sym) { current = shown(sym); hide(); input.value = current; },
      focus: function () { input.focus(); },
      value: function () { return current; },
      el: wrap
    };
  }

  // ------------------------------------------------------------------------------------------------ tabs
  function tabs(container, items, options) {
    if (!container || typeof container.appendChild !== 'function') throw new TypeError('HuatUI.tabs needs an element to draw into.');
    var opts = options && typeof options === 'object' ? options : {};
    var list = (Array.isArray(items) ? items : []).filter(function (it) {
      return it && (typeof it.id === 'string' || isNum(it.id));
    }).map(function (it) {
      return { id: String(it.id), label: it.label === null || it.label === undefined ? String(it.id) : String(it.label) };
    });
    var wanted = opts.value === null || opts.value === undefined ? '' : String(opts.value);
    var current = list.some(function (it) { return it.id === wanted; }) ? wanted : (list.length ? list[0].id : null);
    var buttons = {};
    var group = el('div', { class: 'dk-tabs', role: 'group', 'aria-label': typeof opts.label === 'string' && opts.label ? opts.label : null });

    function choose(id, tell) {
      if (!Object.prototype.hasOwnProperty.call(buttons, id)) return false;
      if (id === current) return true;
      current = id;
      Object.keys(buttons).forEach(function (k) { buttons[k].setAttribute('aria-pressed', k === current ? 'true' : 'false'); });
      if (tell && typeof opts.onChange === 'function') { try { opts.onChange(current); } catch (e) { report(e); } }
      return true;
    }
    list.forEach(function (it) {
      if (Object.prototype.hasOwnProperty.call(buttons, it.id)) return;   // an id given twice is shown once
      buttons[it.id] = el('button', { type: 'button', class: 'tag', 'aria-pressed': it.id === current, dataset: { id: it.id }, text: it.label,
        on: { click: function () { choose(it.id, true); } } });
      group.appendChild(buttons[it.id]);
    });
    container.appendChild(group);

    return {
      set: function (id) { return choose(String(id), false); },
      value: function () { return current; },
      setLabel: function (id, text) {
        var key = String(id);
        if (!Object.prototype.hasOwnProperty.call(buttons, key)) return false;
        buttons[key].textContent = String(text);
        return true;
      },
      el: group
    };
  }

  // ------------------------------------------------------------------------------------------------ sourceTag
  var STATE_TEXT = { live: 'Live prices', slow: 'Prices are slow', offline: 'Prices offline', mock: 'Simulated prices' };

  function sourceTag(node) {
    if (!node || node.nodeType !== 1) return noop;
    var market = window.HuatMarket, stopped = false, unsubscribe = null;
    if (!node.hasAttribute('role')) node.setAttribute('role', 'status');

    function paint(status) {
      if (stopped) return;
      var st = status && typeof status === 'object' ? status : {};
      var mock = !!(market && market.mock === true) || st.state === 'mock';
      var state = mock ? 'mock' : (st.state === 'live' || st.state === 'slow') ? st.state : 'offline';
      var text = !mock && typeof st.text === 'string' && st.text.trim() ? st.text.trim().slice(0, 40) : STATE_TEXT[state];
      var source = typeof st.source === 'string' && st.source.trim() ? st.source.trim().slice(0, 40) : '';
      var last = isNum(st.lastOk) && st.lastOk > 0 ? ' Last read at ' + time(st.lastOk) + '.' : '';
      var tip;
      if (!market) { text = 'No price feed'; tip = 'The price script did not load.'; }
      else if (mock) tip = 'These prices are made up for testing. They are not market prices.';
      else if (state === 'live') tip = 'Prices are arriving' + (source ? ' from ' + source : '') + '.' + last;
      else if (state === 'slow') tip = 'Prices are arriving late' + (source ? ' from ' + source : '') + '.' + last;
      else tip = 'Prices cannot be read right now.' + (last || ' No price has been read yet.');
      node.classList.add('tag');
      node.classList.toggle('live', state === 'live');
      node.classList.toggle('late', state === 'slow');
      node.classList.toggle('dk-bad', state === 'offline');
      node.classList.toggle('dk-sim', state === 'mock');
      node.dataset.state = state;
      if (node.textContent !== text) node.textContent = text;   // unchanged text is left alone, so it is not read out again
      node.title = tip;
    }

    if (!market) { paint(null); return noop; }
    try { paint(typeof market.status === 'function' ? market.status() : null); } catch (e) { report(e); paint(null); }
    try { if (typeof market.onStatus === 'function') unsubscribe = market.onStatus(function (status) { paint(status); }); } catch (e2) { report(e2); }
    return function () {
      if (stopped) return;
      stopped = true;
      if (typeof unsubscribe === 'function') { try { unsubscribe(); } catch (e) { report(e); } }
    };
  }

  // ------------------------------------------------------------------------------------------------ toast
  var toastBox = null;
  // The region is put on the page as soon as there is a body: screen readers only announce what is added to a
  // live region that was already there.
  function toastRegion() {
    if (!toastBox && document.body) {
      toastBox = el('div', { class: 'dk-toasts', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(toastBox);
    }
    return toastBox;
  }
  if (document.body) toastRegion(); else document.addEventListener('DOMContentLoaded', toastRegion);

  function toast(text, kind) {
    var box = toastRegion(), words = text === null || text === undefined ? '' : String(text).slice(0, 400);
    if (!box || !words) return;
    var item = el('div', { class: 'dk-toast' + (kind === 'ok' ? ' dk-good' : kind === 'bad' ? ' dk-bad' : ''), text: words });
    var timer = setTimeout(remove, Math.min(10000, 4000 + 50 * words.length));
    function remove() {
      clearTimeout(timer);
      if (item.parentNode) item.parentNode.removeChild(item);
    }
    item.addEventListener('click', remove);
    box.appendChild(item);
    while (box.children.length > 4) box.removeChild(box.firstChild);   // a burst of messages must not fill the screen
  }

  // ------------------------------------------------------------------------------------------------ confirm
  function ask(text, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var question = text === null || text === undefined ? '' : String(text);
    return new Promise(function (resolve) {
      var plain = function () {   // a browser without the dialog element still gets asked
        var yes = false;
        try { yes = window.confirm(question) === true; } catch (e) { report(e); }
        resolve(yes);
      };
      if (typeof window.HTMLDialogElement !== 'function' || !document.body) { plain(); return; }
      var id = 'dk-ask-' + (++serial), done = false;
      var no = el('button', { type: 'button', class: 'ghost', autofocus: true, text: typeof opts.cancel === 'string' && opts.cancel ? opts.cancel : 'Cancel' });
      var yesButton = el('button', { type: 'button', class: opts.danger ? 'dk-danger' : null, text: typeof opts.ok === 'string' && opts.ok ? opts.ok : 'OK' });
      var box = el('dialog', { class: 'dk-dialog', role: 'alertdialog', 'aria-labelledby': id },
        el('p', { class: 'dk-dialog-t', id: id, text: question }), el('div', { class: 'dk-dialog-b' }, no, yesButton));
      var finish = function (answer) {
        if (done) return;
        done = true;
        try { if (box.open) box.close(); } catch (e) { report(e); }
        if (box.parentNode) box.parentNode.removeChild(box);
        resolve(answer);
      };
      no.addEventListener('click', function () { finish(false); });
      yesButton.addEventListener('click', function () { finish(true); });
      box.addEventListener('cancel', function (e) { e.preventDefault(); finish(false); });   // Escape
      box.addEventListener('close', function () { finish(false); });
      // A click on the dark area around the dialog lands on the dialog element itself, outside its box.
      box.addEventListener('click', function (e) {
        if (e.target !== box) return;
        var r = box.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) finish(false);
      });
      document.body.appendChild(box);
      try { box.showModal(); } catch (e) {
        if (box.parentNode) box.parentNode.removeChild(box);
        plain();
        return;
      }
      no.focus();
    });
  }

  // ------------------------------------------------------------------------------------------------ flash
  var seen = new WeakMap(), fading = new WeakMap();

  function flash(node, n) {
    if (!node || node.nodeType !== 1) return;
    var before = seen.get(node);
    if (!isNum(n)) { seen.delete(node); return; }
    seen.set(node, n);
    if (before === undefined || before === n) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    node.classList.remove('dk-flash-up', 'dk-flash-down');
    node.classList.add(n > before ? 'dk-flash-up' : 'dk-flash-down');
    clearTimeout(fading.get(node));
    fading.set(node, setTimeout(function () { node.classList.remove('dk-flash-up', 'dk-flash-down'); }, 600));
  }

  // ------------------------------------------------------------------------------------------------ params
  var TICKER = /^[A-Z0-9][A-Z0-9.]{0,9}$/;

  function oneOf(value, allowed) {
    var v = value.toLowerCase();
    return allowed.indexOf(v) >= 0 ? v : '';
  }
  // Plain digits only: no sign, no exponent, no thousands marks. Anything else is not a number we were given.
  function above0(value) {
    if (!/^(\d{1,12}(\.\d{1,10})?|\.\d{1,10})$/.test(value)) return null;
    var n = Number(value);
    return isNum(n) && n > 0 ? n : null;
  }

  function params(query) {
    var q;
    try { q = new URLSearchParams(typeof query === 'string' ? query : window.location.search); } catch (e) { q = new URLSearchParams(''); }
    var get = function (name) {
      var v = q.get(name);
      return typeof v === 'string' && v.length <= 40 ? v.trim() : '';
    };
    var s = get('s').toUpperCase(), tab = get('tab');
    return {
      s: TICKER.test(s) ? s : '',
      side: oneOf(get('side'), ['buy', 'sell']),
      qty: above0(get('qty')),
      type: oneOf(get('type'), ['market', 'limit', 'stop']),
      limit: above0(get('limit')),
      stop: above0(get('stop')),
      tif: oneOf(get('tif'), ['day', 'gtc', 'ioc']),
      tab: /^[a-z0-9-]{1,20}$/.test(tab) ? tab : '',
      mock: get('mock') === '1'
    };
  }

  // The watchlist: tickers the visitor has marked, kept in this browser only and sent nowhere.
  //   HuatUI.watchlist.list() -> ['NVDA', ...]   .has(sym)   .toggle(sym) -> true when it is now on the list   .on(fn) -> stop
  var WATCH = 'huat.beta.watch.1', watchers = [], watchMemory = null;
  function watchList() {
    var a = watchMemory;
    if (!a) { try { a = JSON.parse(localStorage.getItem(WATCH)); } catch (e) { a = null; } }
    if (!Array.isArray(a)) return [];
    return a.filter(function (x, i) { return typeof x === 'string' && TICKER.test(x) && a.indexOf(x) === i; }).slice(0, 200);
  }
  function watchTell() { watchers.slice().forEach(function (fn) { try { fn(watchList()); } catch (e) { report(e); } }); }
  var watchlist = {
    list: watchList,
    has: function (sym) { return watchList().indexOf(String(sym)) >= 0; },
    toggle: function (sym) {
      sym = String(sym);
      if (!TICKER.test(sym)) return false;
      var a = watchList(), at = a.indexOf(sym);
      if (at >= 0) a.splice(at, 1); else a.unshift(sym);
      try { localStorage.setItem(WATCH, JSON.stringify(a)); watchMemory = null; } catch (e) { watchMemory = a; }   // without storage it lasts until the page closes
      watchTell();
      return at < 0;
    },
    on: function (fn) { watchers.push(fn); return function () { watchers = watchers.filter(function (x) { return x !== fn; }); }; }
  };
  window.addEventListener('storage', function (e) { if (e.key === WATCH) watchTell(); });

  window.HuatUI = Object.freeze({
    watchlist: watchlist,
    el: el, fmt: fmt, tone: tone, picker: picker, tabs: tabs, sourceTag: sourceTag, toast: toast, confirm: ask,
    flash: flash, params: params
  });
})();
