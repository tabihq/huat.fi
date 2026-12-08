// Helpers for the test pages that drive a whole desk page inside a frame, with simulated prices.
var Pages = (function () {
  'use strict';
  var frame = null, errors = [];
  function wait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  // Opens a page of the preview in the frame and waits until it says it is ready.
  async function open(url) {
    if (!frame) { frame = document.createElement('iframe'); frame.style.cssText = 'width:1400px;height:900px;border:1px solid #333'; document.body.appendChild(frame); }
    await new Promise(function (ok) { frame.onload = ok; frame.src = url; });
    var w = frame.contentWindow;
    w.addEventListener('error', function (e) { errors.push(String(e.message)); });
    w.addEventListener('unhandledrejection', function (e) { errors.push('rejected: ' + (e.reason && e.reason.message || e.reason)); });
    for (var k = 0; k < 200 && w.document.documentElement.dataset.ready !== '1'; k++) await wait(50);
    return w;
  }
  function type(input, text) { input.focus(); input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); }
  function press(win, group, words) {
    var all = win.document.querySelectorAll(group + ' button'), hit = null;
    Array.prototype.forEach.call(all, function (b) { if (!hit && b.textContent.trim().toLowerCase().indexOf(words.toLowerCase()) === 0) hit = b; });
    if (!hit) throw new Error('no button "' + words + '" in ' + group);
    hit.click();
    return hit;
  }
  return { open: open, wait: wait, type: type, press: press, errors: errors };
})();
