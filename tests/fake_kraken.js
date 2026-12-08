// A stand-in for Kraken's public API for the test pages: the real shapes, invented numbers. Replaces window.fetch.
// No real network here: fetch is replaced by a fake that answers in Kraken's shapes with invented numbers.
window.TEST_LIMIT = 120000;
var sent = [], plan = {}, realFetch = window.fetch;
function tok(o) { return Object.assign({ aclass_base: 'tokenized_asset', pair_decimals: 2, lot_decimals: 8, status: 'online' }, o); }
var PAIRS = {
  'AAPLxUSD': tok({ altname: 'AAPLxUSD', wsname: 'AAPLx/USD', base: 'AAPLx' }),
  'NVDAxUSD': tok({ altname: 'NVDAxUSD', wsname: 'NVDAx/USD', base: 'NVDAx' }),
  'NVDASPVUSD': tok({ altname: 'NVDASPVUSD', wsname: 'NVDASPV/USD', base: 'NVDASPV' }),
  'NVOxUSD': tok({ altname: 'NVOxUSD', wsname: 'NVOx/USD', base: 'NVOx', status: 'post_only' }),
  'BRK.BxUSD': tok({ altname: 'BRK.BxUSD', wsname: 'BRK.Bx/USD', base: 'BRK.Bx' }),
  'SPYxUSD': tok({ altname: 'SPYxUSD', wsname: 'SPYx/USD', base: 'SPYx' }),
  'QQQxUSD': tok({ altname: 'QQQxUSD', wsname: 'QQQx/USD', base: 'QQQx' }),
  'NEWxUSD': tok({ altname: 'NEWxUSD', wsname: 'NEWx/USD', base: 'NEWx', pair_decimals: 3 }),
  'ODD': { wsname: '<b>x/USD' }
};
function tick(a, b, c, o) { return { a: [a, '2'], b: [b, '1'], c: [c, '0.5'], v: ['10.5', '99'], p: ['1', '1'], t: [3, 9], l: ['90.00', '80'], h: ['120.00', '130'], o: o }; }
window.fetch = function (url) {
  url = String(url);
  if (url.indexOf('api.kraken.com') < 0) return realFetch.apply(window, arguments);
  var path = url.split('/0/public/')[1];
  sent.push({ path: path, at: Date.now() });
  var name = path.split('?')[0], body;
  if (plan[name]) { var p = plan[name]; if (p.once) delete plan[name]; if (p.fail) return Promise.reject(new TypeError('net')); if (p.status) return Promise.resolve(new Response('{}', { status: p.status })); body = p.body; }
  else if (name === 'AssetPairs') body = { error: [], result: PAIRS };
  else if (name === 'Ticker') {
    body = { error: [], result: {} };
    decodeURIComponent(path.split('pair=')[1].split('&')[0]).split(',').forEach(function (pair) {
      if (pair === 'NVDAx/USD') body.result['NVDAx/USD'] = tick('100.10', '100.00', '100.05', '98.00');
      else if (pair === 'AAPLx/USD') body.result['AAPLxUSD'] = tick('200.00', '0.00', '199.00', '199.00');       // answered under another spelling, and no bid
      else if (pair === 'NVOx/USD') body.result['NVOx/USD'] = tick('50.10', '50.00', '50.00', '50.00');
      else if (pair === 'SPYx/USD') body.result['SPYx/USD'] = tick('520.00', '500.00', '510.00', '505.00');      // far apart
      else if (pair === 'BTC/USD') body.result['XXBTZUSD'] = tick('90000.10000', '90000.00000', '90000.04999', '89000.0');
      else if (pair === 'ETH/USD') body.result['ETH/USD'] = tick('0', '0', '0', '0');
      else body.error = ['EQuery:Unknown asset pair'];
    });
  }
  else if (name === 'Depth') body = { error: [], result: { 'NVDAx/USD': { asks: [['100.10', '2.5', 1796700000], ['100.20', '1', 1796700000], ['bad', '1', 1], ['100.30', '0', 1]], bids: [['100.00', '3', 1796700000], ['99.90', '4', 1796700000]] } } };
  else if (name === 'Trades') body = { error: [], result: { 'NVDAx/USD': [['99.00', '1.5', 1796700000.25, 'b', 'l', '', 1], ['99.50', '2', 1796700010.5, 's', 'm', '', 2], ['0.00', '0', 0, 'b', 'l', '', 3]], last: '1796700010500000000' } };
  else if (name === 'OHLC') body = { error: [], result: { 'NVDAx/USD': [[1796698800, '99.00', '101.00', '98.50', '100.00', '99.80', '53.2', 36], [1796695200, '98.00', '99.50', '97.00', '99.00', '98.4', '10', 5], [1796702400, '0', '0', '0', '0', '0', '0', 0]], last: 1796698800 } };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};
