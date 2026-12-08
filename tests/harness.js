// A very small test kit for the pages in this folder. No libraries.
//
//   test('adds up', function (t) { t.eq(1 + 1, 2, 'sum'); });
//   test('loads', async function (t) { var r = await fetch('/_src/style.css'); t.ok(r.ok, 'stylesheet is served'); });
//
// Checks:  t.ok(value, what)   t.eq(got, wanted, what)   t.near(got, wanted, tolerance, what)   await t.throws(fn, what)
//
// When every test has run, the report is in <pre id="out"> and the totals are on
// <html data-tests="done" data-passed="…" data-failed="…">. That is what  python tests/browser.py run  reads.
// Opening the page in a normal browser shows the same report.
//
// A test that is still running after 15 seconds on the page's clock fails; a page may set window.TEST_LIMIT (ms) to change that.
(function () {
  'use strict';
  var tests = [], stray = [];

  function show(v) {
    if (typeof v === 'number' || v === undefined) return String(v);
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  // Deep equality for plain data. NaN counts as equal to NaN.
  function same(a, b) {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(function (k) { return Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]); });
  }

  function Checks() { this.bad = []; this.count = 0; }
  Checks.prototype.ok = function (value, what) {
    this.count++;
    if (!value) this.bad.push((what || 'value') + ': expected it to hold');
  };
  Checks.prototype.eq = function (got, wanted, what) {
    this.count++;
    if (!same(got, wanted)) this.bad.push((what || 'value') + ': got ' + show(got) + ', wanted ' + show(wanted));
  };
  Checks.prototype.near = function (got, wanted, tolerance, what) {
    this.count++;
    if (!(typeof got === 'number' && Math.abs(got - wanted) <= tolerance)) {
      this.bad.push((what || 'value') + ': got ' + show(got) + ', wanted ' + show(wanted) + ' within ' + tolerance);
    }
  };
  // Passes when fn throws or its promise is rejected; gives back the error so the test can look at it.
  Checks.prototype.throws = async function (fn, what) {
    this.count++;
    try { await fn(); } catch (e) { return e; }
    this.bad.push((what || 'call') + ': expected an error');
  };

  window.test = function (name, fn) { tests.push({ name: name, fn: fn }); };

  window.addEventListener('error', function (e) {
    stray.push('script error: ' + e.message + ' (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')');
  });
  window.addEventListener('unhandledrejection', function (e) {
    stray.push('promise rejected and nobody caught it: ' + (e.reason && e.reason.message || e.reason));
  });

  function limit(promise, ms) {
    return Promise.race([promise, new Promise(function (_, no) {
      setTimeout(function () { no(new Error('still running after ' + ms + ' ms')); }, ms);
    })]);
  }

  async function run() {
    var lines = [], passed = 0, failed = 0;
    for (var i = 0; i < tests.length; i++) {
      var t = new Checks(), name = tests[i].name;
      try {
        await limit(Promise.resolve().then(tests[i].fn.bind(null, t)), window.TEST_LIMIT || 15000);
      } catch (e) {
        t.bad.push('threw ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
      }
      if (!t.count && !t.bad.length) t.bad.push('made no checks');
      if (t.bad.length) {
        failed++;
        lines.push('FAIL ' + name);
        t.bad.forEach(function (b) { lines.push('       ' + b); });
      } else {
        passed++;
        lines.push('ok   ' + name + '  (' + t.count + ')');
      }
    }
    stray.forEach(function (s) { failed++; lines.push('FAIL ' + s); });
    lines.push('', (failed ? failed + ' failed, ' : '') + passed + ' passed');

    var out = document.getElementById('out');
    if (!out) {
      out = document.createElement('pre');
      out.id = 'out';
      document.body.appendChild(out);
    }
    out.textContent = lines.join('\n');
    var root = document.documentElement;
    root.dataset.passed = passed;
    root.dataset.failed = failed;
    root.dataset.tests = 'done';
    document.title = (failed ? 'FAIL ' + failed : 'ok ' + passed) + ' · ' + document.title;
  }

  window.addEventListener('load', function () { setTimeout(run, 0); });
})();
