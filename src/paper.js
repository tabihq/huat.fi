// HuatPaper: the paper trading account. Play money only: nothing here can place a real order, and nothing is sent anywhere.
// The account lives in this browser's localStorage under 'huat.beta.paper.1' ('huat.beta.paper.mock' when HuatMarket.mock
// is true, so simulated prices never touch the real paper account).
//
// REFERENCE
//   HuatPaper.RULES               { startCash, fee, minOrder, maxOrder, maxOpenOrders, leverage, keep, text: [sentences for the pages to show] }
//       leverage 2: positions together can be worth twice the account. keep 25: below that share of the positions' size
//       the positions are closed for the visitor.
//   HuatPaper.persistent          false when the browser would not save the account (it then lives until the page closes)
//   HuatPaper.account()           a copy of the account:
//       { v: 1, id, created, startCash, cash, positions: { SYM: { qty, cost } }, orders: [Order], fills: [Fill], realized,
//         targets: { stock, etf, crypto, cash }, checked, base }
//       cash is below zero while money is borrowed. A short position has a qty below zero, and its cost is then what
//       the short sale brought in. Accounts saved before borrowing and shorts existed read the same way, unchanged.
//       Order { id, sym, cls, side, type, qty, limit, stop, tif, placed, expires, status, filledQty, avgPrice, done, note }
//       Fill  { id, orderId, sym, cls, side, qty, price, time, fee, how: 'live' | 'history' }
//   HuatPaper.on(fn)              fn(account, event) after every change; returns a function that stops it.
//       event.type: 'fill' { fill, order } | 'order' { order } | 'cancel' { order } | 'expire' { orders } | 'reset' { why }
//                   | 'import' | 'targets' | 'sync' (another tab changed the account)
//                   | 'closeout' { fills, cancelled } (positions were closed for the visitor; each fill also comes as 'fill')
//   HuatPaper.attach()            once per page: catches up, then matches resting orders against live quotes; returns stop
//   HuatPaper.buyingPower()       the value of new positions that can still be opened: twice the account's value, minus
//                                 the positions' size, minus what waiting orders have set aside   HuatPaper.buyingPower() -> 199000
//   HuatPaper.sellable(sym)       quantity held minus what open sell orders have set aside   HuatPaper.sellable('NVDA') -> 2.5
//   HuatPaper.maxQty(sym, side, price)   the whole position when this side closes one; otherwise the largest quantity
//                                 the buying power allows                                HuatPaper.maxQty('NVDA', 'buy', 180)
//   HuatPaper.check(draft, quote) { ok, errors: [string], warnings: [string], est: { price, notional, cashAfter, qtyAfter, opens, needs } }
//       est.opens is the part of the quantity that opens or adds to a position, est.needs the buying power that part takes.
//       draft = { sym, side: 'buy'|'sell', type: 'market'|'limit'|'stop', qty, limit, stop, tif: 'day'|'gtc'|'ioc' }
//       quote is a HuatMarket quote, or null when there is none. No side effects.
//   HuatPaper.place(draft)        Promise<{ ok, order, fills, errors }>   await HuatPaper.place({ sym: 'NVDA', side: 'buy', type: 'market', qty: 1 })
//   HuatPaper.cancel(id)          { ok, order, error }
//   HuatPaper.onQuote(quote)      Fill[]: matches that symbol's resting orders against a live quote (attach() does this)
//   HuatPaper.catchUp()           Promise<{ fills, expired, notes }>: expires day orders and matches resting orders against
//                                 price candles for the time since account.checked
//   HuatPaper.value(quotes)       Valuation from { SYM: Quote }:
//       { cash, reserved, buyingPower, positionsValue, nav, startCash, totalPnl, totalPnlPct, unrealized, realized, dayPnl, dayPnlPct,
//         longValue, shortValue, gross, borrowed, leverage, margin, closeBelow,
//         rows: [{ sym, name, cls, qty, avgCost, cost, price, value, weight, pnl, pnlPct, dayPnl, stale, short, liq }],
//       A short row has a qty and a value below zero. gross is the size of all positions, long and short added up.
//       margin is true while money is borrowed or something is short; closeBelow is then the account value under which
//       positions are closed, and a row's liq the price of that holding at which that happens (null when it cannot).
//         byClass: { stock: { value, weight }, etf: {...}, crypto: {...}, cash: {...} }, missing: [sym] }
//   HuatPaper.setTargets({ stock, etf, crypto, cash })   { ok, error }; percentages that add up to 100
//   HuatPaper.reset(startCash)    wipes the account and starts a new one
//   HuatPaper.exportText()        the account as text, for a backup      HuatPaper.importText(text) -> { ok, error }
//
//   PERPETUAL FUTURES (HuatPaper.perps): play-money positions on perp contracts, in the same account.
//   They are kept beside the account under the storage key with '.perps' added, and carry the account's id. The account's
//   own text is never changed by them, so a page that knows nothing about perps (an older copy of this file) reads and
//   writes the account as before and simply does not count them. A perps part with another account's id is ignored.
//   HuatPaper.perps.RULES         { maxLev, feeNow, feeRested, maxOrders, text: [sentences for the pages to show] }
//   HuatPaper.perps.math          { margin(qty, price, lev), liq(qty, entry, lev), pnl(qty, entry, price),
//                                   funding(qty, rate, index, ms), fee(qty, price, rested) }; qty is below zero for a short.
//                                 funding() above zero means the position pays.
//   HuatPaper.perps.state()       a copy: { v: 1, acct, positions: { SYM: { qty, entry, lev, margin, funding, opened, ft } },
//                                   orders: [{ id, sym, side, qty, limit, lev, reserve, placed }],
//                                   fills: [{ id, sym, side, qty, price, time, fee, pnl, lev, how }], notes: [{ time, text }],
//                                   realized, fees, funding, checked }
//       how: 'live' | 'history' (a waiting order judged on spot candles) | 'liquidated' | 'liquidated-away'
//       ft is the time up to which funding has been counted. funding is what was paid (below zero: received).
//   PerpQuote { sym, bid, ask, mark, index, rate, tradable }: sym is the coin (BTC), rate the funding rate as a fraction
//       per hour (above zero: longs pay). HuatPerps hands these out.
//   HuatPaper.perps.avail()       the money free to become margin
//   HuatPaper.perps.check(draft, quote)   { ok, errors, warnings, est: { price, notional, margin, fee, lev, liq, opens,
//                                   closes, pnl, qtyAfter, entryAfter, fundingHour, movePct } }; no side effects.
//       draft = { sym, side: 'buy'|'sell', type: 'market'|'limit', qty, limit, lev }. On an open position its leverage is used.
//   HuatPaper.perps.place(draft, quote)   { ok, order, fills, errors } at once (the page passes the feed's latest quote)
//   HuatPaper.perps.close(sym, quote)     closes the whole position at the market
//   HuatPaper.perps.cancel(id)    { ok, error }
//   HuatPaper.perps.onQuote(quote)        Fill[]: liquidation, waiting orders and funding against a live quote
//   HuatPaper.perps.catchUp()     Promise<{ fills, notes }>: judges the time away on spot candles
//   HuatPaper.perps.attach(feed)  once per page: catches up, then follows the feed (feed.watch(syms, fn)); returns stop
//   HuatPaper.value(quotes, perpQuotes) also gives perps: { rows: [{ sym, side, qty, lev, entry, mark, index, liq, margin,
//       value, pnl, pnlPct, funding, rate, stale }], margin, reserved, unrealized, realized, fees, funding, cash, avail }
//       and counts them: nav has the perps' results and unrealized result in it, cash is what is left after margin was
//       set aside, and byClass.crypto holds the margin and the unrealized result. dayPnl does not count perps.
//       Events: on(fn) gets { type: 'perp', kind: 'fill' | 'order' | 'cancel' | 'note', fill, order, text }.
//   HuatPaper._use({ storage, market, now, locks })   tests only: swaps what the engine stands on and loads the account again
//   HuatPaper._make(deps)         tests only: a second, separate engine (a second "tab"); it has _storage(key) to hand it a storage event
//
// WHERE THIS DEPARTS FROM THE WRITTEN CONTRACT
//   - An order that breaks a rule is not recorded: place() answers { ok: false, errors } and the account is unchanged, so the
//     status 'rejected' is never stored. An immediate-or-cancel limit that cannot fill is recorded as 'cancelled'.
//   - place() and catchUp() run inside a Web Lock when the browser has one. cancel(), onQuote(), setTargets(), reset() and
//     importText() answer at once, so they cannot wait for a lock: they re-read storage, change and save in one step instead.
//   - A last price only fills a resting order when it differs from the last price this page saw before (a new trade), so an
//     old trade from before the order was placed cannot fill it.
//   - Catching up uses only candles that start after the order was placed and after 'checked', and that end before the order
//     expires. A candle's low or high that only touches a limit does not fill it; a stop fills when touched.
(function () {
  'use strict';

  var DAY = 86400000, MIN = 60000;
  var SIZES = [1, 5, 15, 60, 240, 1440];
  var CLASSES = ['stock', 'etf', 'crypto'];
  var SYM = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
  var T0 = 1.5e12, T1 = 4.2e12;          // any time stamp outside 2017..2103 is not believed
  var MAX_CLOSED = 300, MAX_FILLS = 3000, FOLD_TO = 2800, MAX_TEXT = 2000000;

  var RULES = Object.freeze({
    startCash: 100000, fee: 0, minOrder: 1, maxOrder: 10000000, maxOpenOrders: 50, leverage: 2, keep: 25,
    text: Object.freeze([
      'This is play money. Nothing here is a real order, and no real money can be won or lost.',
      'You start with $100,000. There are no fees.',
      'Borrowing: your positions together can be worth up to twice what the account is worth. Buying more than your cash covers borrows the rest, and cash then shows as a negative number.',
      'Short selling: selling something you do not hold borrows it and sells it. It shows as a negative quantity. You gain when its price falls and lose when it rises, and you close it by buying the same quantity back.',
      'Nothing is charged for borrowed money or for borrowed shares and coins.',
      'Closed for you: while you borrow or hold a short, the account is checked at every new price. When it is worth less than 25% of the size of its positions, waiting orders are cancelled and every position that can trade at that moment is closed at the market, a long at the bid and a short at the ask. This is done so a loss cannot keep growing past what the account can pay.',
      'Quantities can be fractions. An order must be worth at least $1 and at most $10,000,000. At most 50 orders can be open at once.',
      'A market order fills in full at once: a buy at the ask, a sell at the bid. When the market is closed it is refused.',
      'A limit order fills at once if the market is already at your price or better. Otherwise it waits, also while the market is closed.',
      'A stop order waits until the price reaches your stop and then fills at the market: a buy stop sits above the ask, a sell stop below the bid.',
      'A waiting order that would open or add to a position sets buying power aside, and a waiting order that closes one sets that quantity aside, until it fills, ends or is cancelled.',
      'A day order ends at 16:00 New York time on a weekday for stocks and funds, and at 00:00 UTC for crypto. Good-till-cancelled stays. Immediate-or-cancel fills at once or not at all.',
      'Orders fill in full or not at all. Holdings use the average cost.',
      'While no page is open nothing is matched. On your next visit, waiting orders are checked against the price history since then. The 25% check is made at current prices only, so after a sharp move while you were away the account can be worth less than zero. Reset starts a new one.',
      'Dividends and stock splits are not applied to paper holdings.',
      'The account is kept in this browser only. Clearing the browser data removes it, so keep a backup if it matters to you.'
    ])
  });

  // ---- arithmetic: cash to the cent, quantities to six decimals ----
  function r2(x) { return Math.round(x * 100 + (x >= 0 ? 1e-7 : -1e-7)) / 100; }
  function rq(x, dp) { var m = Math.pow(10, dp === undefined ? 6 : dp); return Math.round(x * m + (x >= 0 ? 1e-7 : -1e-7)) / m; }
  function pos(x) { return typeof x === 'number' && isFinite(x) && x > 0; }
  function num(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function money(n) {
    var s = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-$' : '$') + s;
  }
  function trimNum(n, dp) { return String(parseFloat(n.toFixed(dp === undefined ? 6 : dp))); }

  // One fill applied to { cash, positions }. Gives back the realized profit or loss of the part that closed something.
  // Used for live fills, for folding old fills into 'base' and for nothing else, so there is one place where the
  // average-cost sums are done. A position's qty is below zero when it is short; its cost is then what the sale brought in.
  function applyFill(st, f) {
    var n = r2(f.qty * f.price), buy = f.side === 'buy';
    var p = own(st.positions, f.sym) ? st.positions[f.sym] : null, gain = 0, left = f.qty, leftN = n;
    st.cash = r2(st.cash + (buy ? -n : n));
    if (p && (buy ? p.qty < 0 : p.qty > 0)) {
      // this fill closes all or part of what is there
      var size = Math.abs(p.qty), all = f.qty >= size - 1e-9, part = all ? size : f.qty;
      var out = all ? p.cost : r2(p.cost * part / size);
      var partN = all && f.qty > size + 1e-9 ? r2(size * f.price) : n;
      gain = buy ? r2(out - partN) : r2(partN - out);
      left = all ? rq(f.qty - size) : 0;
      leftN = r2(n - partN);
      p.qty = rq(p.qty + (buy ? part : -part));
      p.cost = r2(p.cost - out);
      if (all || Math.abs(p.qty) < 1e-9) { delete st.positions[f.sym]; p = null; }
    }
    if (left > 1e-9) {
      // what is left opens a position or adds to one on the same side
      if (!p) p = st.positions[f.sym] = { qty: 0, cost: 0 };
      p.qty = rq(p.qty + (buy ? left : -left));
      p.cost = r2(p.cost + leftN);
    }
    return gain;
  }

  // ---- checking stored or imported data: every field is rebuilt from scratch, anything odd makes the whole thing fail ----
  function cleanPositions(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    var keys = Object.keys(p), out = {};
    if (keys.length > 500) return null;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], v = p[k];
      if (!SYM.test(k) || !v || typeof v !== 'object' || !(num(v.qty, 1e-9, 1e12) || num(v.qty, -1e12, -1e-9)) || !num(v.cost, 0, 1e13)) return null;
      out[k] = { qty: rq(v.qty), cost: r2(v.cost) };
    }
    return out;
  }
  function oneOf(v, list) { return list.indexOf(v) >= 0; }
  function nullOr(v, test) { return v === null || v === undefined || test(v); }
  function isTime(v) { return num(v, T0, T1); }
  function isId(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(v); }
  function cleanOrder(o) {
    if (!o || typeof o !== 'object') return null;
    if (!isId(o.id) || typeof o.sym !== 'string' || !SYM.test(o.sym) || !oneOf(o.cls, CLASSES)) return null;
    if (!oneOf(o.side, ['buy', 'sell']) || !oneOf(o.type, ['market', 'limit', 'stop']) || !oneOf(o.tif, ['day', 'gtc', 'ioc'])) return null;
    if (!oneOf(o.status, ['open', 'filled', 'cancelled', 'expired', 'rejected'])) return null;
    if (!num(o.qty, 1e-9, 1e12) || !isTime(o.placed) || !num(o.filledQty, 0, 1e12)) return null;
    if (!nullOr(o.limit, pos) || !nullOr(o.stop, pos) || !nullOr(o.avgPrice, pos) || !nullOr(o.expires, isTime) || !nullOr(o.done, isTime)) return null;
    if (o.type === 'limit' && !pos(o.limit)) return null;
    if (o.type === 'stop' && !pos(o.stop)) return null;
    if (o.status === 'open' && o.type === 'market') return null;
    return {
      id: o.id, sym: o.sym, cls: o.cls, side: o.side, type: o.type, qty: rq(o.qty),
      limit: pos(o.limit) ? o.limit : null, stop: pos(o.stop) ? o.stop : null, tif: o.tif, placed: o.placed,
      expires: isTime(o.expires) ? o.expires : null, status: o.status, filledQty: rq(o.filledQty),
      avgPrice: pos(o.avgPrice) ? o.avgPrice : null, done: isTime(o.done) ? o.done : null,
      note: typeof o.note === 'string' ? o.note.slice(0, 200) : ''
    };
  }
  function cleanFill(f) {
    if (!f || typeof f !== 'object') return null;
    if (!isId(f.id) || !isId(f.orderId) || typeof f.sym !== 'string' || !SYM.test(f.sym) || !oneOf(f.cls, CLASSES)) return null;
    if (!oneOf(f.side, ['buy', 'sell']) || !num(f.qty, 1e-9, 1e12) || !num(f.price, 1e-12, 1e12) || !isTime(f.time)) return null;
    if (!oneOf(f.how, ['live', 'history'])) return null;
    return { id: f.id, orderId: f.orderId, sym: f.sym, cls: f.cls, side: f.side, qty: rq(f.qty), price: f.price, time: f.time, fee: 0, how: f.how };
  }
  function cleanTargets(t) {
    if (!t || typeof t !== 'object') return null;
    var keys = ['stock', 'etf', 'crypto', 'cash'], sum = 0, out = {};
    for (var i = 0; i < keys.length; i++) {
      if (!num(t[keys[i]], 0, 100)) return null;
      out[keys[i]] = Math.round(t[keys[i]] * 100) / 100;
      sum += out[keys[i]];
    }
    return Math.abs(sum - 100) <= 0.01 ? out : null;
  }
  // Gives { account } or { error: 'a plain sentence' }.
  function cleanAccount(a) {
    function bad(what) { return { error: 'This is not a usable paper account: ' + what + '.' }; }
    if (!a || typeof a !== 'object' || Array.isArray(a)) return bad('it is not an account');
    if (a.v !== 1) return bad('it is a version this page does not know');
    if (!isId(a.id) || !isTime(a.created)) return bad('its id or start date is wrong');
    if (!num(a.startCash, 100, 1e9)) return bad('its starting cash is wrong');
    if (!num(a.cash, -1e12, 1e12)) return bad('its cash is not a sensible amount');
    if (!num(a.realized, -1e12, 1e12) || !isTime(a.checked)) return bad('its totals are wrong');
    var positions = cleanPositions(a.positions);
    if (!positions) return bad('a holding is not valid');
    if (!Array.isArray(a.orders) || a.orders.length > MAX_CLOSED + 100) return bad('its list of orders is wrong');
    if (!Array.isArray(a.fills) || a.fills.length > MAX_FILLS + 100) return bad('its list of fills is wrong');
    var orders = [], fills = [], i, open = 0, seen = {};
    for (i = 0; i < a.orders.length; i++) {
      var o = cleanOrder(a.orders[i]);
      if (!o || seen[o.id]) return bad('order ' + (i + 1) + ' is not valid');
      seen[o.id] = 1;
      if (o.status === 'open') open++;
      orders.push(o);
    }
    if (open > RULES.maxOpenOrders) return bad('it has too many open orders');
    for (i = 0; i < a.fills.length; i++) {
      var f = cleanFill(a.fills[i]);
      if (!f) return bad('fill ' + (i + 1) + ' is not valid');
      fills.push(f);
    }
    var targets = cleanTargets(a.targets);
    if (!targets) return bad('its targets do not add up to 100');
    var base = null;
    if (a.base !== null && a.base !== undefined) {
      var bp = a.base && typeof a.base === 'object' ? cleanPositions(a.base.positions) : null;
      if (!bp || !isTime(a.base.time) || !num(a.base.cash, -1e12, 1e12)) return bad('its folded history is wrong');
      base = { time: a.base.time, cash: r2(a.base.cash), positions: bp };
    }
    return { account: {
      v: 1, id: a.id, created: a.created, startCash: r2(a.startCash), cash: r2(a.cash), positions: positions, orders: orders,
      fills: fills, realized: r2(a.realized), targets: targets, checked: a.checked, base: base
    } };
  }

  // ---- perpetual futures: the rules and the sums, in one place ----
  var PERP = Object.freeze({
    maxLev: 50, feeNow: 0.0005, feeRested: 0.0002, maxOrders: 20, maxFills: 500, maxNotes: 30, away: 90000, every: 60000, maxRate: 0.005,
    text: Object.freeze([
      'A perpetual future (perp) is a contract that follows a coin\'s price and never expires. You never hold the coin: you gain or lose the price change on the size you chose.',
      'Leverage is how many times larger the position is than the money you put down for it: at 10x, $1,000 controls $10,000 of the coin. You pick 1x to 50x for each position.',
      'Margin is the money set aside from your cash to back one position: its value divided by its leverage. It comes back, plus the profit or minus the loss, when the position is closed.',
      'The liquidation price is where the position is closed for you: when the loss has used up half of its margin. The other half goes back to your cash. A position can never lose more than its margin.',
      'Funding is a small payment between longs and shorts, counted every minute you hold a position: when the rate is above zero longs pay shorts, below zero shorts pay longs. It keeps the perp\'s price near the coin\'s price.',
      'Profit, loss and liquidation use the mark price, a smoothed price that a single odd trade cannot move.',
      'A market order fills at once, a buy at the ask and a sell at the bid. A limit order waits until the other side reaches its price.',
      'Assumed fee: 0.05% of the order\'s value when it fills at once and 0.02% when it waited first. This is this desk\'s assumption, not Kraken\'s price list. Nothing is charged on a liquidation.',
      'While this page is closed nothing is matched. On your next visit, liquidations and waiting orders are judged on the coin\'s ordinary (spot) price history, and funding for the time away is estimated at the rate on your return.'
    ])
  });
  function perpMargin(qty, price, lev) { return r2(Math.abs(qty) * price / lev); }
  // Half of the margin is the least a position must keep, so it ends when the price has gone 1 / (2 x leverage) against it.
  function perpLiq(qty, entry, lev) { return entry * (qty > 0 ? 1 - 1 / (2 * lev) : 1 + 1 / (2 * lev)); }
  function perpPnl(qty, entry, price) { return r2(qty * (price - entry)); }
  function perpFunding(qty, rate, index, ms) { return qty * Math.max(-PERP.maxRate, Math.min(PERP.maxRate, rate)) * index * ms / 3600000; }
  function perpFee(qty, price, rested) { return r2(Math.abs(qty) * price * (rested ? PERP.feeRested : PERP.feeNow)); }
  function isLev(x) { return num(x, 1, PERP.maxLev) && Math.floor(x) === x; }
  function signedQty(x) { return num(x, 1e-9, 1e12) || num(x, -1e12, -1e-9); }
  function perpAny(p) { return !!p && (p.orders.length > 0 || Object.keys(p.positions).length > 0); }
  function perpEmpty(p) { return !perpAny(p) && !p.fills.length && !p.notes.length; }
  // Rebuilds a stored or imported perps part field by field. Anything odd, or another account's id, gives null.
  function cleanPerps(p, id) {
    if (!p || typeof p !== 'object' || Array.isArray(p) || p.v !== 1 || p.acct !== id) return null;
    if (!num(p.realized, -1e12, 1e12) || !num(p.fees, 0, 1e12) || !num(p.funding, -1e12, 1e12) || !isTime(p.checked)) return null;
    if (!p.positions || typeof p.positions !== 'object' || Array.isArray(p.positions)) return null;
    if (!Array.isArray(p.orders) || !Array.isArray(p.fills) || !Array.isArray(p.notes)) return null;
    if (p.orders.length > PERP.maxOrders || p.fills.length > PERP.maxFills + 50 || p.notes.length > PERP.maxNotes + 30) return null;
    var out = { v: 1, acct: id, positions: {}, orders: [], fills: [], notes: [], realized: r2(p.realized), fees: r2(p.fees), funding: rq(p.funding), checked: p.checked };
    var keys = Object.keys(p.positions), i, x, seen = {};
    if (keys.length > 100) return null;
    for (i = 0; i < keys.length; i++) {
      x = p.positions[keys[i]];
      if (!SYM.test(keys[i]) || !x || typeof x !== 'object' || !signedQty(x.qty) || !pos(x.entry) || !isLev(x.lev)) return null;
      if (!num(x.margin, 0, 1e12) || !num(x.funding, -1e12, 1e12) || !isTime(x.opened) || !isTime(x.ft)) return null;
      out.positions[keys[i]] = { qty: rq(x.qty), entry: x.entry, lev: x.lev, margin: r2(x.margin), funding: rq(x.funding), opened: x.opened, ft: x.ft };
    }
    for (i = 0; i < p.orders.length; i++) {
      x = p.orders[i];
      if (!x || typeof x !== 'object' || !isId(x.id) || seen[x.id] || typeof x.sym !== 'string' || !SYM.test(x.sym) || !oneOf(x.side, ['buy', 'sell'])) return null;
      if (!num(x.qty, 1e-9, 1e12) || !pos(x.limit) || !isLev(x.lev) || !num(x.reserve, 0, 1e12) || !isTime(x.placed)) return null;
      seen[x.id] = 1;
      out.orders.push({ id: x.id, sym: x.sym, side: x.side, qty: rq(x.qty), limit: x.limit, lev: x.lev, reserve: r2(x.reserve), placed: x.placed });
    }
    for (i = 0; i < p.fills.length; i++) {
      x = p.fills[i];
      if (!x || typeof x !== 'object' || !isId(x.id) || typeof x.sym !== 'string' || !SYM.test(x.sym) || !oneOf(x.side, ['buy', 'sell'])) return null;
      if (!num(x.qty, 1e-9, 1e12) || !pos(x.price) || !isTime(x.time) || !num(x.fee, 0, 1e12) || !num(x.pnl, -1e12, 1e12) || !isLev(x.lev)) return null;
      if (!oneOf(x.how, ['live', 'history', 'liquidated', 'liquidated-away'])) return null;
      out.fills.push({ id: x.id, sym: x.sym, side: x.side, qty: rq(x.qty), price: x.price, time: x.time, fee: r2(x.fee), pnl: r2(x.pnl), lev: x.lev, how: x.how });
    }
    for (i = 0; i < p.notes.length; i++) {
      x = p.notes[i];
      if (!x || typeof x !== 'object' || !isTime(x.time) || typeof x.text !== 'string') return null;
      out.notes.push({ time: x.time, text: x.text.slice(0, 300) });
    }
    return out;
  }

  // ---- New York closing time, for day orders on stocks and funds ----
  var nyFmt = null;
  function nyParts(ms) {
    if (!nyFmt) {
      nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    }
    var o = {};
    nyFmt.formatToParts(new Date(ms)).forEach(function (p) { if (p.type !== 'literal') o[p.type] = parseInt(p.value, 10); });
    return o;
  }
  // The moment it is 16:00 in New York on the given calendar day (the day may overflow the month, Date.UTC sorts that out).
  function nyClose(y, m, d) {
    var guess = Date.UTC(y, m - 1, d, 21), p = nyParts(guess);
    var wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return Date.UTC(y, m - 1, d, 16) - (wall - guess);
  }
  function dayEnd(cls, now) {
    if (cls === 'crypto') return (Math.floor(now / DAY) + 1) * DAY;
    var p = nyParts(now);
    for (var i = 0; i < 8; i++) {
      var wd = new Date(Date.UTC(p.year, p.month - 1, p.day + i)).getUTCDay();
      if (wd === 0 || wd === 6) continue;
      var t = nyClose(p.year, p.month, p.day + i);
      if (t > now) return t;
    }
    return now + DAY;
  }

  function make(deps) {
    deps = deps || {};
    var isDefault = false;
    var acct = null, lastText = null, persistent = true, listeners = [], startNote = null, prevLast = {};
    var catching = null;
    var marks = {};                          // the latest quote seen for each symbol, in memory only
    var perps = null, lastPerps = null, pmarks = {}, pcatching = null;   // the perps part, its stored text, the latest perp quotes

    function market() { return deps.market || window.HuatMarket || null; }
    function now() { return deps.now ? deps.now() : Date.now(); }
    function store() {
      if (deps.storage) return deps.storage;
      try { return window.localStorage; } catch (e) { return null; }
    }
    function key() { var m = market(); return m && m.mock ? 'huat.beta.paper.mock' : 'huat.beta.paper.1'; }
    function newId() { return now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
    function inst(sym) {
      var m = market();
      try { return m && m.find ? m.find(sym) : null; } catch (e) { return null; }
    }

    function fresh(startCash) {
      var t = now();
      return { v: 1, id: newId(), created: t, startCash: startCash, cash: startCash, positions: {}, orders: [], fills: [], realized: 0,
        targets: { stock: 50, etf: 20, crypto: 10, cash: 20 }, checked: t, base: null };
    }
    function read() {
      var s = store();
      try { return s ? s.getItem(key()) : null; } catch (e) { return null; }
    }
    function save() {
      var text = JSON.stringify(acct), s = store();
      try {
        if (!s) throw new Error('no storage');
        s.setItem(key(), text);
        persistent = true;
      } catch (e) { persistent = false; }
      lastText = text;
      savePerps();
    }
    // Brings the account in memory in line with storage. Gives true when it changed.
    function reload() {
      var a = reloadAcct(), b = reloadPerps();
      return a || b;
    }
    function freshPerps() {
      return { v: 1, acct: acct.id, positions: {}, orders: [], fills: [], notes: [], realized: 0, fees: 0, funding: 0, checked: now() };
    }
    function reloadPerps() {
      if (perps && !persistent) return false;
      var text = null, s = store(), c = null, had = perps;
      try { text = s ? s.getItem(key() + '.perps') : null; } catch (e) { text = null; }
      if (perps && perps.acct === acct.id && text === lastPerps) return false;
      if (typeof text === 'string' && text.length <= MAX_TEXT) {
        try { c = cleanPerps(JSON.parse(text), acct.id); } catch (e) { c = null; }
      }
      perps = c || freshPerps();
      lastPerps = typeof text === 'string' ? text : null;
      return !!c || (!!had && !perpEmpty(had));
    }
    // Written only once there is something to write, so an account without perps leaves no trace of them in storage.
    function savePerps() {
      if (!perps) return;
      var text = JSON.stringify(perps), s = store();
      if (text === lastPerps || (lastPerps === null && perpEmpty(perps))) return;
      try {
        if (!s) throw new Error('no storage');
        s.setItem(key() + '.perps', text);
      } catch (e) { persistent = false; }
      lastPerps = text;
    }
    function reloadAcct() {
      if (acct && !persistent) return false;       // storage refused the last save: what is in memory is the truth
      var text = read();
      if (acct && text === lastText) return false;
      if (typeof text === 'string' && text.length <= MAX_TEXT) {
        var parsed = null;
        try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
        var c = cleanAccount(parsed);
        if (c.account) { acct = c.account; lastText = text; return true; }
      }
      if (text !== null && text !== undefined) {
        // Unreadable or tampered: keep the text aside so nothing is lost for good, and start again.
        try { store().setItem(key() + '.bad', String(text).slice(0, MAX_TEXT)); } catch (e) { /* nothing more to do */ }
        startNote = 'The saved paper account could not be read, so a new one was started. The old text was kept aside.';
      }
      acct = fresh(RULES.startCash);
      save();
      return true;
    }
    function ensure() { if (!acct) reload(); return acct; }
    function copy() { return JSON.parse(JSON.stringify(ensure())); }
    function emit(events) {
      if (!events || !events.length) return;
      var snap = copy();
      events.forEach(function (ev) {
        listeners.slice().forEach(function (fn) {
          try { fn(snap, ev); } catch (e) { /* a page's listener must not break the account */ }
        });
      });
    }

    // Long histories: the oldest closed orders are dropped and the oldest fills are folded into 'base'.
    function trim() {
      var closed = 0, i;
      for (i = 0; i < acct.orders.length; i++) if (acct.orders[i].status !== 'open') closed++;
      if (closed > MAX_CLOSED) {
        var drop = closed - MAX_CLOSED;
        acct.orders = acct.orders.filter(function (o) { return o.status === 'open' || drop-- <= 0; });
      }
      if (acct.fills.length > MAX_FILLS) {
        var st = acct.base ? { cash: acct.base.cash, positions: acct.base.positions } : { cash: acct.startCash, positions: {} };
        var cut = acct.fills.length - FOLD_TO, last = 0;
        for (i = 0; i < cut; i++) { applyFill(st, acct.fills[i]); last = acct.fills[i].time; }
        acct.fills = acct.fills.slice(cut);
        acct.base = { time: last, cash: st.cash, positions: st.positions };
      }
      if (perps && perps.fills.length > PERP.maxFills) perps.fills = perps.fills.slice(perps.fills.length - PERP.maxFills);
      if (perps && perps.notes.length > PERP.maxNotes) perps.notes = perps.notes.slice(perps.notes.length - PERP.maxNotes);
    }

    // Every change goes through here: re-read storage, change, save, tell the listeners.
    function tx(fn) {
      reload();
      var events = [];
      var result = fn(acct, events);
      trim();
      save();
      emit(events);
      return result;
    }
    function withLock(fn) {
      var locks = own(deps, 'locks') ? deps.locks : (typeof navigator !== 'undefined' ? navigator.locks : null);
      if (!locks || typeof locks.request !== 'function') return Promise.resolve().then(fn);
      // A lock that is not granted within two seconds is not waited for: the work then runs without it, which is still
      // safe because every change re-reads storage first.
      return new Promise(function (resolve) {
        var started = false;
        function run() { started = true; return Promise.resolve().then(fn); }
        var timer = setTimeout(function () { if (!started) resolve(run()); }, 2000);
        try {
          Promise.resolve(locks.request(key() + '.lock', function () {
            if (started) return undefined;
            clearTimeout(timer);
            var p = run();
            resolve(p);
            return p.then(function () {}, function () {});
          })).catch(function () { if (!started) { clearTimeout(timer); resolve(run()); } });
        } catch (e) { if (!started) { clearTimeout(timer); resolve(run()); } }
      });
    }

    // ---- prices, what the account is worth, and what is set aside ----
    function note(q) {
      if (!q || typeof q !== 'object' || typeof q.sym !== 'string' || !SYM.test(q.sym)) return;
      var bid = pos(q.bid) ? q.bid : 0, ask = pos(q.ask) ? q.ask : 0;
      var mark = pos(q.mark) ? q.mark : (bid && ask ? (bid + ask) / 2 : (pos(q.last) ? q.last : 0));
      if (!mark) return;
      marks[q.sym] = { mark: mark, bid: bid, ask: ask, tradable: q.tradable !== false && !!bid && !!ask, t: now() };
    }
    // The price a holding is valued at: the latest quote seen, and without one what was paid or received for it.
    function priceOf(a, sym) {
      if (own(marks, sym)) return marks[sym].mark;
      var p = a.positions[sym];
      return p.cost / Math.abs(p.qty);
    }
    // equity: cash plus longs minus shorts. gross: the size of all positions, long and short added up.
    function stand(a) {
      var equity = a.cash + perpFree(), gross = 0;
      for (var s in a.positions) {
        var v = a.positions[s].qty * priceOf(a, s);
        equity += v; gross += Math.abs(v);
      }
      return { equity: r2(equity), gross: r2(gross) };
    }
    // What perps have earned or cost so far, and what they hold back: margin of open positions and of waiting orders.
    function perpCash() { return perps ? r2(perps.realized - perps.fees - perps.funding) : 0; }
    function perpMargins() {
      var sum = 0;
      if (perps) for (var s in perps.positions) sum += perps.positions[s].margin;
      return r2(sum);
    }
    function perpReserved(exceptId) {
      var sum = 0;
      if (perps) perps.orders.forEach(function (o) { if (o.id !== exceptId) sum += o.reserve; });
      return r2(sum);
    }
    function perpFree(exceptId) { return perps ? r2(perpCash() - perpMargins() - perpReserved(exceptId)) : 0; }
    function borrows(a) {
      if (a.cash + perpFree() < -0.005) return true;
      for (var s in a.positions) if (a.positions[s].qty < 0) return true;
      return false;
    }
    function heldOf(a, sym) { return own(a.positions, sym) ? a.positions[sym].qty : 0; }
    function reservedQty(a, sym, side, exceptId) {
      var sum = 0;
      a.orders.forEach(function (o) { if (o.status === 'open' && o.side === side && o.sym === sym && o.id !== exceptId) sum += o.qty; });
      return rq(sum);
    }
    // How much of a position waiting orders have not yet spoken for: of a long for sells, of a short for buys.
    function sellableOf(a, sym) { return Math.max(0, rq(heldOf(a, sym) - reservedQty(a, sym, 'sell'))); }
    function coverOf(a, sym) { return Math.max(0, rq(-heldOf(a, sym) - reservedQty(a, sym, 'buy'))); }
    // The buying power waiting orders have set aside: the part of each that would open or add to a position, at its price.
    function useOf(a, exceptId) {
      var left = {}, sum = 0;
      a.orders.forEach(function (o) {
        if (o.status !== 'open' || o.id === exceptId) return;
        if (!own(left, o.sym)) left[o.sym] = heldOf(a, o.sym);
        var room = o.side === 'sell' ? Math.max(0, left[o.sym]) : Math.max(0, -left[o.sym]);
        var close = Math.min(o.qty, room);
        left[o.sym] = rq(left[o.sym] + (o.side === 'sell' ? -close : close));
        sum += (o.qty - close) * (o.type === 'stop' ? o.stop : o.limit);
      });
      return r2(sum);
    }
    function powerOf(a, exceptId) {
      var st = stand(a);
      return Math.max(0, r2(RULES.leverage * st.equity - st.gross - useOf(a, exceptId)));
    }
    function bpOf(a) { return powerOf(a); }
    function clsFor(a, sym) {
      var ins = inst(sym), cls = ins && oneOf(ins.cls, CLASSES) ? ins.cls : '';
      if (!cls) a.fills.forEach(function (f) { if (f.sym === sym) cls = f.cls; });
      return cls || 'stock';
    }
    function openCount(a) { return a.orders.filter(function (o) { return o.status === 'open'; }).length; }

    // ---- the rules, in one place: check() and place() both use this ----
    function judge(a, draft, quote) {
      var errors = [], warnings = [], est = { price: null, notional: null, cashAfter: null, qtyAfter: null, opens: null, needs: null };
      var out = { ok: false, errors: errors, warnings: warnings, est: est, plan: null };
      draft = draft || {};
      var sym = typeof draft.sym === 'string' ? draft.sym.trim().toUpperCase() : '';
      if (!sym) { errors.push('Pick something to trade.'); return out; }
      var ins = SYM.test(sym) ? inst(sym) : null;
      if (!ins || !oneOf(ins.cls, CLASSES)) { errors.push(sym.slice(0, 12) + ' is not on the list.'); return out; }
      sym = ins.sym;
      var side = draft.side, type = draft.type, tif = draft.tif || 'day';
      if (!oneOf(side, ['buy', 'sell'])) { errors.push('Choose buy or sell.'); return out; }
      if (!oneOf(type, ['market', 'limit', 'stop'])) { errors.push('Choose market, limit or stop.'); return out; }
      if (!oneOf(tif, ['day', 'gtc', 'ioc'])) { errors.push('Choose how long the order lasts.'); return out; }
      var qdp = Math.max(0, Math.min(6, ins.qtyDp === undefined ? 6 : ins.qtyDp | 0));
      var pdp = Math.max(0, Math.min(10, ins.priceDp === undefined ? 2 : ins.priceDp | 0));
      var qty = draft.qty;
      if (!pos(qty) || qty > 1e12) { errors.push('Enter a quantity above zero.'); return out; }
      if (Math.abs(rq(qty, qdp) - qty) > 1e-9) {
        errors.push(qdp ? 'A quantity of ' + sym + ' can have at most ' + qdp + ' decimals.' : sym + ' trades in whole units only.');
        return out;
      }
      qty = rq(qty, qdp);
      var limit = null, stop = null;
      if (type === 'limit') {
        if (!pos(draft.limit) || draft.limit > 1e12) { errors.push('Enter a limit price above zero.'); return out; }
        limit = rq(draft.limit, pdp);
        if (!(limit > 0)) { errors.push('That limit price is too small for ' + sym + '.'); return out; }
      }
      if (type === 'stop') {
        if (!pos(draft.stop) || draft.stop > 1e12) { errors.push('Enter a stop price above zero.'); return out; }
        stop = rq(draft.stop, pdp);
        if (!(stop > 0)) { errors.push('That stop price is too small for ' + sym + '.'); return out; }
        if (tif === 'ioc') { errors.push('A stop order waits for its price, so it cannot be immediate-or-cancel.'); return out; }
      }
      var q = quote && typeof quote === 'object' && quote.sym === sym ? quote : null;
      if (q) note(q);
      var bid = q && pos(q.bid) ? q.bid : 0, ask = q && pos(q.ask) ? q.ask : 0, last = q && pos(q.last) ? q.last : 0;
      var open = !!(q && q.tradable !== false && bid && ask);
      var near = side === 'buy' ? ask : bid;      // the price an order fills at right now
      var fillNow = false, price = null;

      if (type === 'market') {
        if (!open) {
          errors.push('The market for ' + sym + ' is closed right now' + (q && typeof q.why === 'string' && q.why ? ' (' + q.why.replace(/\.$/, '') + ')' : '') + '. A limit order can wait for it to open.');
          return out;
        }
        fillNow = true; price = near;
      } else if (type === 'limit') {
        if (open && (side === 'buy' ? limit >= ask : limit <= bid)) {
          fillNow = true; price = near;
          warnings.push('This limit is already ' + (side === 'buy' ? 'at or above the ask' : 'at or below the bid') + ', so it fills at once at ' + trimNum(near, pdp) + '.');
        } else {
          price = limit;
          if (!open) warnings.push('The market for ' + sym + ' is closed right now. The order will wait.');
        }
      } else {
        var ref = near || last;
        if (!ref) { errors.push('There is no current price for ' + sym + ', so a stop cannot be checked.'); return out; }
        if (side === 'buy' && !(stop > ref)) { errors.push('A buy stop must be above the current ' + (near ? 'ask' : 'price') + ' (' + trimNum(ref, pdp) + ').'); return out; }
        if (side === 'sell' && !(stop < ref)) { errors.push('A sell stop must be below the current ' + (near ? 'bid' : 'price') + ' (' + trimNum(ref, pdp) + ').'); return out; }
        price = stop;
      }

      var notional = r2(qty * price);
      est.price = price; est.notional = notional;
      if (notional < RULES.minOrder) errors.push('An order must be worth at least ' + money(RULES.minOrder) + '.');
      if (notional > RULES.maxOrder) errors.push('An order can be worth at most ' + money(RULES.maxOrder) + '.');
      // The part that closes what is held needs nothing. The part that opens or adds to a position needs buying power.
      var bp = bpOf(a), held = heldOf(a, sym), buy = side === 'buy';
      var room = buy ? coverOf(a, sym) : sellableOf(a, sym);
      var opens = Math.max(0, rq(qty - room)), needs = r2(opens * price);
      est.opens = opens; est.needs = needs;
      est.cashAfter = r2(a.cash + (buy ? -notional : notional)); est.qtyAfter = rq(held + (buy ? qty : -qty));
      if (opens > 1e-9 && needs > bp + 0.005) {
        errors.push('Not enough buying power: this needs ' + money(needs) + ' and ' + money(bp) + ' is free. Positions can be worth up to ' +
          RULES.leverage + ' times what the account is worth.');
      } else if (opens > 1e-9 && !buy) {
        warnings.push((room > 1e-9 ? 'This sells more ' + sym + ' than you have free, so ' + trimNum(opens) + ' is sold short' : 'This is a short sale: ' + trimNum(opens) + ' ' + sym + ' is borrowed and sold') +
          '. You gain if the price falls and lose if it rises.');
      } else if (opens > 1e-9 && est.cashAfter < -0.005) {
        warnings.push('This borrows ' + money(Math.min(needs, -est.cashAfter)) + '. A loss then counts for more against the account.');
      }
      var rests = !fillNow && tif !== 'ioc';
      if (rests && openCount(a) >= RULES.maxOpenOrders) errors.push('At most ' + RULES.maxOpenOrders + ' orders can be open at once. Cancel one first.');
      if (!fillNow && tif === 'ioc' && !errors.length) warnings.push('This cannot fill right now, so it would be cancelled at once.');
      if (open && (ask - bid) / ask > 0.02) warnings.push('Bid and ask are far apart right now (' + ((ask - bid) / ask * 100).toFixed(1) + '%).');
      out.ok = !errors.length;
      out.plan = { sym: sym, cls: ins.cls, side: side, type: type, tif: tif, qty: qty, limit: limit, stop: stop, fillNow: fillNow, price: price };
      return out;
    }

    // Fills an open order in full at a price, or cancels it when the buying power it needs is no longer there.
    function doFill(a, o, price, time, how, events) {
      var why = '';
      if (!pos(price)) return null;
      var held = heldOf(a, o.sym), room = o.side === 'sell' ? Math.max(0, held) : Math.max(0, -held);
      var opens = Math.max(0, rq(o.qty - room));
      if (opens > 1e-9 && r2(opens * price) > powerOf(a, o.id) + 0.01) {
        why = 'Cancelled: the price had moved to ' + trimNum(price, 8) + ' and there was not enough buying power.';
      }
      if (why) {
        o.status = 'cancelled'; o.done = time; o.note = why;
        events.push({ type: 'cancel', order: o });
        return null;
      }
      var f = { id: newId(), orderId: o.id, sym: o.sym, cls: o.cls, side: o.side, qty: o.qty, price: price, time: time, fee: 0, how: how };
      a.realized = r2(a.realized + applyFill(a, f));
      a.fills.push(f);
      o.status = 'filled'; o.filledQty = o.qty; o.avgPrice = price; o.done = time;
      events.push({ type: 'fill', fill: f, order: o });
      return f;
    }
    // Is the account, at the latest prices seen, worth less than the share of its positions it must keep?
    function under(a) {
      if (!borrows(a)) return false;
      var st = stand(a);
      return st.gross > 0 && st.equity < RULES.keep / 100 * st.gross;
    }
    // Closes positions for the visitor: waiting orders are cancelled and every position with a quote that can trade
    // now is closed at the market. Positions whose market is closed stay until it opens.
    function closeOut(a, t, events) {
      if (!under(a)) return [];
      var can = Object.keys(a.positions).filter(function (sym) {
        return own(marks, sym) && marks[sym].tradable && t - marks[sym].t < 5 * MIN;
      }).sort();
      if (!can.length) return [];
      var fills = [], gone = [];
      a.orders.forEach(function (o) {
        if (o.status !== 'open') return;
        o.status = 'cancelled'; o.done = t; o.note = 'Cancelled: positions were closed for you.';
        gone.push(o);
      });
      can.forEach(function (sym) {
        var p = a.positions[sym], side = p.qty > 0 ? 'sell' : 'buy', price = side === 'sell' ? marks[sym].bid : marks[sym].ask;
        var o = { id: newId(), sym: sym, cls: clsFor(a, sym), side: side, type: 'market', qty: Math.abs(p.qty), limit: null, stop: null, tif: 'day',
          placed: t, expires: null, status: 'filled', filledQty: Math.abs(p.qty), avgPrice: price, done: t,
          note: 'Closed for you: the account was worth less than ' + RULES.keep + '% of its positions.' };
        var f = { id: newId(), orderId: o.id, sym: sym, cls: o.cls, side: side, qty: o.qty, price: price, time: t, fee: 0, how: 'live' };
        a.orders.push(o);
        a.realized = r2(a.realized + applyFill(a, f));
        a.fills.push(f);
        fills.push(f);
        events.push({ type: 'fill', fill: f, order: o, forced: true });
      });
      events.push({ type: 'closeout', fills: fills, cancelled: gone });
      return fills;
    }
    function expireDue(a, upTo, events) {
      var gone = [];
      a.orders.forEach(function (o) {
        if (o.status === 'open' && o.expires !== null && o.expires <= upTo) {
          o.status = 'expired'; o.done = o.expires; o.note = 'The day ended before it could fill.';
          gone.push(o);
        }
      });
      if (gone.length && events) events.push({ type: 'expire', orders: gone });
      return gone;
    }

    function place(draft) {
      ensure();
      var m = market(), sym = draft && typeof draft.sym === 'string' ? draft.sym.trim().toUpperCase() : '';
      return withLock(function () {
        var getQuote = m && m.quote && SYM.test(sym) && inst(sym) ? Promise.resolve().then(function () { return m.quote(sym); }).catch(function () { return null; }) : Promise.resolve(null);
        return getQuote.then(function (quote) {
          return tx(function (a, events) {
            expireDue(a, now(), events);
            var j = judge(a, draft, quote);
            if (!j.ok) return { ok: false, order: null, fills: [], errors: j.errors };
            var p = j.plan, t = now(), fills = [];
            var o = { id: newId(), sym: p.sym, cls: p.cls, side: p.side, type: p.type, qty: p.qty, limit: p.limit, stop: p.stop, tif: p.tif,
              placed: t, expires: p.tif === 'day' && !p.fillNow ? dayEnd(p.cls, t) : null, status: 'open', filledQty: 0, avgPrice: null, done: null, note: '' };
            a.orders.push(o);
            if (p.fillNow) {
              var f = doFill(a, o, p.price, t, 'live', events);
              if (f) fills.push(f);
            } else if (p.tif === 'ioc') {
              o.status = 'cancelled'; o.done = t; o.note = 'It could not fill at once.';
              events.push({ type: 'cancel', order: o });
            } else {
              events.push({ type: 'order', order: o });
            }
            return { ok: o.status !== 'cancelled' || p.tif === 'ioc', order: JSON.parse(JSON.stringify(o)), fills: fills, errors: [] };
          });
        });
      }).catch(function () {
        return { ok: false, order: null, fills: [], errors: ['The order could not be placed. Try again.'] };
      });
    }

    function cancel(id) {
      ensure();
      return tx(function (a, events) {
        var o = null;
        a.orders.forEach(function (x) { if (x.id === id) o = x; });
        if (!o) return { ok: false, order: null, error: 'That order is not in the account.' };
        if (o.status !== 'open') return { ok: false, order: JSON.parse(JSON.stringify(o)), error: 'That order is already ' + o.status + '.' };
        o.status = 'cancelled'; o.done = now(); o.note = 'Cancelled by you.';
        events.push({ type: 'cancel', order: o });
        return { ok: true, order: JSON.parse(JSON.stringify(o)), error: '' };
      });
    }

    // Would this open order fill against this quote, and at what price? Gives 0 for no.
    function liveMatch(o, q, fresh) {
      var bid = pos(q.bid) ? q.bid : 0, ask = pos(q.ask) ? q.ask : 0, last = fresh && pos(q.last) ? q.last : 0;
      if (o.type === 'limit') {
        if (o.side === 'buy') return ask && ask <= o.limit ? ask : (last && last < o.limit ? o.limit : 0);
        return bid && bid >= o.limit ? bid : (last && last > o.limit ? o.limit : 0);
      }
      if (o.type === 'stop') {
        if (o.side === 'buy') return ((last && last >= o.stop) || (bid && bid >= o.stop)) ? ask : 0;
        return ((last && last <= o.stop) || (ask && ask <= o.stop)) ? bid : 0;
      }
      return 0;
    }
    function onQuote(q) {
      ensure();
      if (!q || typeof q !== 'object' || typeof q.sym !== 'string' || !SYM.test(q.sym)) return [];
      var sym = q.sym, had = own(prevLast, sym), fresh = had && pos(q.last) && q.last !== prevLast[sym];
      if (pos(q.last)) prevLast[sym] = q.last;
      note(q);
      if (q.tradable === false) return [];
      var t = now();
      function due(a) {
        return a.orders.some(function (o) {
          return o.status === 'open' && ((o.expires !== null && o.expires <= t) || (o.sym === sym && liveMatch(o, q, fresh)));
        });
      }
      if (!due(acct) && !under(acct)) return [];  // the cheap look first: most quotes change nothing
      return tx(function (a, events) {
        var fills = [];
        expireDue(a, t, events);
        a.orders.slice().forEach(function (o) {
          if (o.status !== 'open' || o.sym !== sym) return;
          var price = liveMatch(o, q, fresh);
          if (!price) return;
          var f = doFill(a, o, price, t, 'live', events);
          if (f) fills.push(f);
        });
        return fills.concat(closeOut(a, t, events));
      });
    }

    function candleSize(gap) {
      for (var i = 0; i < SIZES.length; i++) if (SIZES[i] * MIN * 720 >= gap) return SIZES[i];
      return 1440;
    }
    function historyMatch(o, c) {
      if (o.type === 'limit') {
        if (o.side === 'buy') return c.o < o.limit ? c.o : (c.l < o.limit ? o.limit : 0);
        return c.o > o.limit ? c.o : (c.h > o.limit ? o.limit : 0);
      }
      if (o.type === 'stop') {
        if (o.side === 'buy') return c.o >= o.stop ? c.o : (c.h >= o.stop ? o.stop : 0);
        return c.o <= o.stop ? c.o : (c.l <= o.stop ? o.stop : 0);
      }
      return 0;
    }
    function catchUp() {
      ensure();
      if (catching) return catching;
      catching = runCatchUp().then(function (r) { catching = null; return r; }, function () {
        catching = null;
        return { fills: [], expired: [], notes: ['Waiting orders could not be checked against the price history. They stay open.'] };
      });
      return catching;
    }
    function runCatchUp() {
      reload();
      var m = market(), t = now(), from = acct.checked, gap = t - from;
      var syms = [];
      acct.orders.forEach(function (o) { if (o.status === 'open' && syms.indexOf(o.sym) < 0) syms.push(o.sym); });
      // Nothing waiting, or away for less than a minute and a half: there is no price history worth asking for.
      if (!syms.length || gap < 90000 || !m || !m.candles) {
        return Promise.resolve(tx(function (a, events) {
          var gone = expireDue(a, t, events);
          if (a.checked < t) a.checked = t;
          return { fills: [], expired: gone.map(function (o) { return o.id; }), notes: [] };
        }));
      }
      var size = candleSize(gap), span = size * MIN, got = {}, chain = Promise.resolve();
      syms.forEach(function (s) {
        chain = chain.then(function () { return m.candles(s, size, from - span); }).then(function (list) {
          if (!Array.isArray(list)) throw new Error('bad candles');
          got[s] = list.filter(function (c) { return c && num(c.t, T0, T1) && pos(c.o) && pos(c.h) && pos(c.l) && pos(c.c); });
        });
      });
      return chain.then(function () {
        return withLock(function () {
          return tx(function (a, events) {
            var start = Math.max(from, a.checked), end = now(), fills = [], gone = [], notes = [], all = [];
            if (gap > 720 * 1440 * MIN) notes.push('You were away longer than the price history reaches, so only the latest two years were checked.');
            Object.keys(got).forEach(function (s) {
              var list = got[s].filter(function (c) { return c.t >= start && c.t <= end; });
              var first = got[s].length ? got[s][0].t : null;
              if (first === null) notes.push('There is no price history for ' + s + ' since your last visit, so its orders were not checked.');
              else if (first > start + span) notes.push('The price history for ' + s + ' starts later than your last visit, so the earlier part was not checked.');
              list.forEach(function (c) { all.push({ sym: s, c: c }); });
            });
            all.sort(function (x, y) { return x.c.t - y.c.t || (x.sym < y.sym ? -1 : x.sym > y.sym ? 1 : 0); });
            all.forEach(function (item) {
              var c = item.c;
              gone = gone.concat(expireDue(a, c.t, events));
              a.orders.slice().forEach(function (o) {
                if (o.status !== 'open' || o.sym !== item.sym || c.t < o.placed) return;
                if (o.expires !== null && c.t + span > o.expires) return;
                var price = historyMatch(o, c);
                if (!price) return;
                var f = doFill(a, o, price, c.t, 'history', events);
                if (f) fills.push(f);
              });
            });
            gone = gone.concat(expireDue(a, end, events));
            if (a.checked < end) a.checked = end;
            return { fills: fills, expired: gone.map(function (o) { return o.id; }), notes: notes };
          });
        });
      });
    }

    function attach() {
      ensure();
      var stopped = false, stopWatch = null, watched = '';
      function rewatch() {
        if (stopped) return;
        var m = market(), syms = [];
        acct.orders.forEach(function (o) { if (o.status === 'open' && syms.indexOf(o.sym) < 0) syms.push(o.sym); });
        if (borrows(acct)) Object.keys(acct.positions).forEach(function (k) { if (syms.indexOf(k) < 0) syms.push(k); });
        syms.sort();
        if (syms.join(',') === watched) return;
        watched = syms.join(',');
        if (stopWatch) { try { stopWatch(); } catch (e) { /* ignore */ } stopWatch = null; }
        if (syms.length && m && m.watch) {
          try { stopWatch = m.watch(syms, function (q) { try { onQuote(q); } catch (e) { /* never throw from a feed */ } }); } catch (e) { stopWatch = null; }
        }
      }
      // Twice a minute: end day orders that are due and move 'checked' on while prices are arriving. If prices were
      // missing for a while, look at the price history instead.
      function sweep() {
        if (stopped) return;
        try {
          reload();
          var m = market(), st = m && m.status ? m.status() : null, t = now();
          var offline = st && st.state === 'offline';
          var hasOpen = acct.orders.some(function (o) { return o.status === 'open'; });
          if (!hasOpen || offline) return;
          if (t - acct.checked > 3 * MIN) { catchUp().then(rewatch); return; }
          tx(function (a, events) { expireDue(a, t, events); a.checked = t; });
        } catch (e) { /* never throw from a timer */ }
      }
      function onVisible() { if (!document.hidden) catchUp().then(rewatch); }
      var stopOn = on(rewatch);
      var timer = setInterval(sweep, 30000);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
      catchUp().then(rewatch);
      return function () {
        stopped = true;
        clearInterval(timer);
        stopOn();
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        if (stopWatch) { try { stopWatch(); } catch (e) { /* ignore */ } stopWatch = null; }
      };
    }

    function value(quotes, perpQuotes) {
      var a = ensure(), t = now(), dayStart = Math.floor(t / DAY) * DAY;
      quotes = quotes && typeof quotes === 'object' ? quotes : {};
      function usable(sym) {
        var q = own(quotes, sym) ? quotes[sym] : null;
        return q && pos(q.mark) ? q : null;
      }
      // What was held when the UTC day began, and the cash each symbol took or gave today.
      var startQty = {}, flow = {}, firstPrice = {}, clsOf = {}, cashStart = a.cash, s;
      for (s in a.positions) startQty[s] = a.positions[s].qty;
      a.orders.forEach(function (o) { clsOf[o.sym] = o.cls; });
      for (var i = a.fills.length - 1; i >= 0; i--) {
        var f = a.fills[i];
        clsOf[f.sym] = f.cls;
        if (f.time < dayStart) continue;
        var n = r2(f.qty * f.price), sign = f.side === 'buy' ? 1 : -1;
        startQty[f.sym] = rq((startQty[f.sym] || 0) - sign * f.qty);
        flow[f.sym] = r2((flow[f.sym] || 0) - sign * n);
        cashStart = r2(cashStart + sign * n);
        firstPrice[f.sym] = f.price;
      }
      var rows = [], missing = [], positionsValue = 0, unrealized = 0, navStart = cashStart, dayPnl = 0;
      var byClass = { stock: { value: 0, weight: 0 }, etf: { value: 0, weight: 0 }, crypto: { value: 0, weight: 0 }, cash: { value: a.cash, weight: 0 } };
      var syms = Object.keys(startQty).filter(function (k) { return Math.abs(startQty[k]) > 1e-9 || own(a.positions, k); }).sort();
      var longValue = 0, shortValue = 0;
      syms.forEach(function (sym) {
        var p = own(a.positions, sym) ? a.positions[sym] : null, q = usable(sym), ins = inst(sym);
        var sq = startQty[sym] || 0;
        var basis = p ? (p.qty < 0 ? -p.cost : p.cost) : 0;      // a short's cost counts below zero, as its value does
        var val = p ? (q ? r2(p.qty * q.mark) : basis) : 0;
        // The day's starting price: the quote's open; without one, a price that makes the day's change zero.
        var open = q && pos(q.open) ? q.open : (q ? q.mark : (firstPrice[sym] || (p && p.qty ? p.cost / Math.abs(p.qty) : 0)));
        var startVal = r2(sq * open);
        var day = q || !p ? r2(val - startVal + (flow[sym] || 0)) : 0;
        if (!q && p) startVal = r2(val + (flow[sym] || 0));      // no quote: counts for nothing in the day's change
        navStart = r2(navStart + startVal);
        dayPnl = r2(dayPnl + day);
        if (!p) return;
        var cls = ins && oneOf(ins.cls, CLASSES) ? ins.cls : (clsOf[sym] || 'stock');
        if (!q) missing.push(sym);
        positionsValue = r2(positionsValue + val);
        unrealized = r2(unrealized + (val - basis));
        if (val < 0) shortValue = r2(shortValue - val); else longValue = r2(longValue + val);
        byClass[cls].value = r2(byClass[cls].value + val);
        rows.push({ sym: sym, name: ins && typeof ins.name === 'string' && ins.name ? ins.name : sym, cls: cls, qty: p.qty,
          avgCost: p.cost / Math.abs(p.qty), cost: p.cost, price: q ? q.mark : p.cost / Math.abs(p.qty), value: val, weight: 0,
          pnl: r2(val - basis), pnlPct: p.cost > 0 ? (val - basis) / p.cost * 100 : 0, dayPnl: day, stale: !q, short: p.qty < 0, liq: null });
      });
      var pv = perpValue(perpQuotes, t), pOwn = r2(pv.margin + pv.reserved);      // pOwn: money perps hold back
      var cash = r2(a.cash + pv.cash - pOwn), free = r2(cash + positionsValue);      // free: what spot trading stands on
      var nav = r2(free + pOwn + pv.unrealized), reserved = useOf(a), gross = r2(longValue + shortValue);
      var keep = RULES.keep / 100, margin = borrows(a), spare = free - keep * gross;
      byClass.cash.value = r2(cash + pv.reserved);
      byClass.crypto.value = r2(byClass.crypto.value + pv.margin + pv.unrealized);
      // The price of one holding, the others standing still, at which the account reaches the level where it is closed.
      if (margin) rows.forEach(function (r) {
        if (r.stale) return;
        var at = r.short ? r.price + spare / ((1 + keep) * -r.qty) : r.price - spare / ((1 - keep) * r.qty);
        r.liq = at > 0 && isFinite(at) ? at : null;
      });
      rows.forEach(function (r) { r.weight = nav > 0 ? r.value / nav * 100 : 0; });
      ['stock', 'etf', 'crypto', 'cash'].forEach(function (k) { byClass[k].weight = nav > 0 ? byClass[k].value / nav * 100 : 0; });
      return {
        cash: cash, reserved: reserved, buyingPower: Math.max(0, r2(RULES.leverage * free - gross - reserved)), positionsValue: positionsValue, nav: nav,
        longValue: longValue, shortValue: shortValue, gross: gross, borrowed: Math.max(0, r2(-cash)), leverage: nav > 0 ? gross / nav : 0,
        margin: margin, closeBelow: margin ? r2(keep * gross) : null,
        startCash: a.startCash, totalPnl: r2(nav - a.startCash), totalPnlPct: (nav - a.startCash) / a.startCash * 100,
        unrealized: unrealized, realized: a.realized, dayPnl: dayPnl, dayPnlPct: navStart > 0 ? dayPnl / navStart * 100 : 0,
        rows: rows, byClass: byClass, missing: missing, perps: pv
      };
    }

    // ---- perpetual futures: positions, orders, liquidation and funding ----
    function perpNote(text, t, events) {
      perps.notes.push({ time: t, text: text });
      events.push({ type: 'perp', kind: 'note', text: text });
    }
    function spanWords(ms) {
      var m = Math.round(ms / MIN);
      if (m < 90) return m + ' minutes';
      if (m < 48 * 60) return (Math.round(m / 6) / 10) + ' hours';
      return (Math.round(m / 144) / 10) + ' days';
    }
    // A usable perp quote, or null. The latest one of each contract is remembered for valuing positions.
    function pquote(q) {
      if (!q || typeof q !== 'object' || typeof q.sym !== 'string' || !SYM.test(q.sym) || !pos(q.mark)) return null;
      var out = { sym: q.sym, mark: q.mark, index: pos(q.index) ? q.index : q.mark, bid: pos(q.bid) ? q.bid : 0, ask: pos(q.ask) ? q.ask : 0,
        rate: typeof q.rate === 'number' && isFinite(q.rate) ? q.rate : null, tradable: q.tradable !== false,
        qtyDp: typeof q.qtyDp === 'number' ? Math.max(0, Math.min(6, q.qtyDp | 0)) : 6 };
      pmarks[q.sym] = out;
      return out;
    }
    // The money that can still become margin: free cash, and never more than spot borrowing leaves room for.
    function perpAvail(a) {
      return Math.max(0, Math.min(r2(a.cash + perpFree()), r2(powerOf(a) / RULES.leverage)));
    }
    // What an order does to the position that is there: how much it closes, how much it opens, and what closing gives.
    function perpSplit(sym, side, qty, price) {
      var p = own(perps.positions, sym) ? perps.positions[sym] : null, held = p ? p.qty : 0, buy = side === 'buy';
      var room = buy ? Math.max(0, -held) : Math.max(0, held), closes = Math.min(qty, room), opens = Math.max(0, rq(qty - closes));
      var all = !!p && closes >= Math.abs(held) - 1e-9;
      var released = closes > 1e-9 ? (all ? p.margin : r2(p.margin * closes / Math.abs(held))) : 0;
      var pnl = closes > 1e-9 ? Math.max(-released, perpPnl(held > 0 ? closes : -closes, p.entry, price)) : 0;
      return { p: p, held: held, closes: closes, opens: opens, all: all, released: released, pnl: pnl };
    }
    // Counts funding on one position up to now, at the quote's rate.
    function perpSettle(sym, q, t, events) {
      var p = own(perps.positions, sym) ? perps.positions[sym] : null;
      if (!p || !q || q.rate === null || t <= p.ft) return;
      var ms = t - p.ft, amt = rq(perpFunding(p.qty, q.rate, q.index, ms));
      p.funding = rq(p.funding + amt);
      perps.funding = rq(perps.funding + amt);
      p.ft = t;
      if (ms > PERP.away && Math.abs(amt) >= 0.005) {
        perpNote('Funding on ' + sym + ' for the ' + spanWords(ms) + ' this page was closed is an estimate at the rate on your return: you ' +
          (amt > 0 ? 'paid ' : 'received ') + money(Math.abs(amt)) + '.', t, events);
      }
    }
    // One fill applied to the perps part. The loss of a closing part is never more than the margin behind it.
    function perpFill(sym, side, qty, price, lev, t, how, rested, events) {
      var s = perpSplit(sym, side, qty, price), p = s.p, buy = side === 'buy', left = s.opens;
      var fee = how.indexOf('liquidated') === 0 ? 0 : perpFee(qty, price, rested);
      if (s.closes > 1e-9) {
        p.qty = rq(p.qty + (buy ? s.closes : -s.closes));
        p.margin = r2(p.margin - s.released);
        if (s.all) { delete perps.positions[sym]; p = null; }
      }
      if (left > 1e-9) {
        if (!p) p = perps.positions[sym] = { qty: 0, entry: price, lev: lev, margin: 0, funding: 0, opened: t, ft: t };
        var old = Math.abs(p.qty), sum = old + left;
        p.entry = (old * p.entry + left * price) / sum;
        p.ft = Math.round((old * p.ft + left * t) / sum);
        p.qty = rq(buy ? sum : -sum);
        p.margin = r2(p.margin + perpMargin(left, price, p.lev));
      }
      perps.realized = r2(perps.realized + s.pnl);
      perps.fees = r2(perps.fees + fee);
      var f = { id: newId(), sym: sym, side: side, qty: qty, price: price, time: t, fee: fee, pnl: s.pnl, lev: lev, how: how };
      perps.fills.push(f);
      events.push({ type: 'perp', kind: 'fill', fill: f });
      return f;
    }
    function liqHit(p, mark) { var at = perpLiq(p.qty, p.entry, p.lev); return p.qty > 0 ? mark <= at : mark >= at; }
    function perpLiquidate(sym, price, t, how, events) {
      var p = perps.positions[sym], long = p.qty > 0, margin = p.margin;
      var f = perpFill(sym, long ? 'sell' : 'buy', Math.abs(p.qty), price, p.lev, t, how, false, events);
      var gone = perps.orders.filter(function (o) { return o.sym === sym; });
      perps.orders = perps.orders.filter(function (o) { return o.sym !== sym; });
      gone.forEach(function (o) { events.push({ type: 'perp', kind: 'cancel', order: o }); });
      perpNote((how === 'liquidated' ? 'Liquidated: the ' : 'Liquidated while this page was closed, judged on the spot price history: the ') + sym + (long ? ' long' : ' short') +
        ' was closed at ' + trimNum(price, 8) + ' because the price reached its liquidation price. ' + money(-f.pnl) + ' of its ' + money(margin) + ' margin was lost' +
        (gone.length ? ', and its waiting orders were cancelled.' : '.'), t, events);
      return f;
    }

    function perpJudge(a, draft, quote) {
      var errors = [], warnings = [];
      var est = { price: null, notional: null, margin: null, fee: null, lev: null, liq: null, opens: null, closes: null, pnl: null, qtyAfter: null, entryAfter: null, fundingHour: null, movePct: null };
      var out = { ok: false, errors: errors, warnings: warnings, est: est, plan: null };
      draft = draft || {};
      var sym = typeof draft.sym === 'string' ? draft.sym.trim().toUpperCase() : '';
      if (!sym || !SYM.test(sym)) { errors.push('Pick a contract to trade.'); return out; }
      var q = quote && typeof quote === 'object' && quote.sym === sym ? pquote(quote) : null;
      if (!q) { errors.push('There is no live price for the ' + sym + ' perp right now.'); return out; }
      var side = draft.side, type = draft.type, buy = side === 'buy';
      if (!oneOf(side, ['buy', 'sell'])) { errors.push('Choose buy or sell.'); return out; }
      if (!oneOf(type, ['market', 'limit'])) { errors.push('Choose market or limit.'); return out; }
      var qty = draft.qty;
      if (!pos(qty) || qty > 1e12) { errors.push('Enter a size above zero.'); return out; }
      if (Math.abs(rq(qty, q.qtyDp) - qty) > 1e-9) {
        errors.push(q.qtyDp ? 'A size in ' + sym + ' can have at most ' + q.qtyDp + ' decimals.' : sym + ' trades in whole units only.');
        return out;
      }
      qty = rq(qty, q.qtyDp);
      var held = own(perps.positions, sym) ? perps.positions[sym] : null, lev = held ? held.lev : draft.lev;
      if (!isLev(lev)) { errors.push('Choose a leverage from 1x to ' + PERP.maxLev + 'x, in whole numbers.'); return out; }
      var limit = null;
      if (type === 'limit') {
        if (!pos(draft.limit) || draft.limit > 1e12) { errors.push('Enter a limit price above zero.'); return out; }
        limit = draft.limit;
      }
      var open = q.tradable && !!q.bid && !!q.ask, near = buy ? q.ask : q.bid, fillNow = false, price;
      if (type === 'market') {
        if (!open) { errors.push('The ' + sym + ' perp cannot trade right now. A limit order can wait.'); return out; }
        fillNow = true; price = near;
      } else if (open && (buy ? limit >= q.ask : limit <= q.bid)) {
        fillNow = true; price = near;
        warnings.push('This limit is already ' + (buy ? 'at or above the ask' : 'at or below the bid') + ', so it fills at once at ' + trimNum(near, 8) + '.');
      } else {
        price = limit;
      }
      var s = perpSplit(sym, side, qty, price), notional = r2(qty * price);
      var margin = s.opens > 1e-9 ? perpMargin(s.opens, price, lev) : 0, fee = perpFee(qty, price, !fillNow);
      var after = rq(s.held + (buy ? qty : -qty)), entryAfter = null;
      if (Math.abs(after) > 1e-9) {
        if (s.opens <= 1e-9) entryAfter = s.p.entry;
        else if (s.closes > 1e-9 || !s.p) entryAfter = price;
        else entryAfter = (Math.abs(s.held) * s.p.entry + s.opens * price) / (Math.abs(s.held) + s.opens);
      } else after = 0;
      est.price = price; est.notional = notional; est.margin = margin; est.fee = fee; est.lev = lev;
      est.opens = s.opens; est.closes = s.closes; est.pnl = s.pnl; est.qtyAfter = after; est.entryAfter = entryAfter;
      est.liq = after ? perpLiq(after, entryAfter, lev) : null;
      est.fundingHour = after && q.rate !== null ? perpFunding(after, q.rate, q.index, 3600000) : null;
      est.movePct = 100 / (2 * lev);
      if (notional < RULES.minOrder) errors.push('An order must be worth at least ' + money(RULES.minOrder) + '.');
      if (notional > RULES.maxOrder) errors.push('An order can be worth at most ' + money(RULES.maxOrder) + '.');
      if (s.opens > 1e-9) {
        var have = r2(perpAvail(a) + s.released + s.pnl);
        if (margin + fee > have + 0.005) {
          errors.push('Not enough free money: this needs ' + money(r2(margin + fee)) + ' for margin and fee, and ' + money(Math.max(0, have)) + ' is free. Lower the size or raise the leverage.');
        } else if (lev >= 10) {
          warnings.push('At ' + lev + 'x, a move of ' + trimNum(est.movePct, 2) + '% against you closes the position and half of its margin is lost.');
        }
      }
      if (!fillNow && perps.orders.length >= PERP.maxOrders) errors.push('At most ' + PERP.maxOrders + ' perp orders can wait at once. Cancel one first.');
      out.ok = !errors.length;
      out.plan = { sym: sym, side: side, qty: qty, limit: limit, lev: lev, fillNow: fillNow, price: price, reserve: s.opens > 1e-9 ? r2(margin + fee) : 0 };
      return out;
    }
    function perpPlace(draft, quote) {
      ensure();
      return tx(function (a, events) {
        var t = now(), j = perpJudge(a, draft, quote);
        if (!j.ok) return { ok: false, order: null, fills: [], errors: j.errors };
        var pl = j.plan;
        if (!perpAny(perps)) perps.checked = t;
        if (pl.fillNow) {
          perpSettle(pl.sym, pmarks[pl.sym], t, events);
          return { ok: true, order: null, fills: [perpFill(pl.sym, pl.side, pl.qty, pl.price, pl.lev, t, 'live', false, events)], errors: [] };
        }
        var o = { id: newId(), sym: pl.sym, side: pl.side, qty: pl.qty, limit: pl.limit, lev: pl.lev, reserve: pl.reserve, placed: t };
        perps.orders.push(o);
        events.push({ type: 'perp', kind: 'order', order: o });
        return { ok: true, order: JSON.parse(JSON.stringify(o)), fills: [], errors: [] };
      });
    }
    function perpClose(sym, quote) {
      ensure();
      sym = String(sym || '').toUpperCase();
      var p = own(perps.positions, sym) ? perps.positions[sym] : null;
      if (!p) return { ok: false, order: null, fills: [], errors: ['There is no open ' + sym.slice(0, 12) + ' perp position.'] };
      var q = quote && typeof quote === 'object' ? JSON.parse(JSON.stringify(quote)) : quote;
      if (q) q.qtyDp = 6;                      // the whole position, whatever its decimals
      return perpPlace({ sym: sym, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty) }, q);
    }
    function perpCancel(id) {
      ensure();
      return tx(function (a, events) {
        var o = null;
        perps.orders.forEach(function (x) { if (x.id === id) o = x; });
        if (!o) return { ok: false, error: 'That order is not waiting any more.' };
        perps.orders = perps.orders.filter(function (x) { return x !== o; });
        events.push({ type: 'perp', kind: 'cancel', order: o });
        return { ok: true, error: '' };
      });
    }
    // Fills a waiting order in full, or cancels it when the margin it needs is no longer free.
    function perpFillOrder(a, o, price, t, how, events) {
      perps.orders = perps.orders.filter(function (x) { return x !== o; });
      var s = perpSplit(o.sym, o.side, o.qty, price), lev = s.p ? s.p.lev : o.lev, words = (o.side === 'buy' ? 'buy ' : 'sell ') + trimNum(o.qty) + ' ' + o.sym;
      if (s.opens > 1e-9 && perpMargin(s.opens, price, lev) + perpFee(o.qty, price, true) > perpAvail(a) + s.released + s.pnl + 0.01) {
        events.push({ type: 'perp', kind: 'cancel', order: o });
        perpNote('The waiting order to ' + words + ' was cancelled: the price reached ' + trimNum(price, 8) + ' but there was not enough free money for its margin.', t, events);
        return null;
      }
      if (how === 'history') perpNote('While this page was closed, judged on the spot price history: the waiting order to ' + words + ' filled at ' + trimNum(price, 8) + '.', t, events);
      return perpFill(o.sym, o.side, o.qty, price, lev, t, how, true, events);
    }
    function perpMatch(o, q) {
      if (o.side === 'buy') return q.ask && q.ask <= o.limit ? q.ask : 0;
      return q.bid && q.bid >= o.limit ? q.bid : 0;
    }
    function perpOnQuote(raw) {
      ensure();
      var q = pquote(raw);
      if (!q || !perpAny(perps)) return [];
      var t = now(), sym = q.sym;
      if (t - perps.checked > PERP.away) { perpCatchUp(); return []; }     // the time away is judged first
      var p = own(perps.positions, sym) ? perps.positions[sym] : null;
      var due = (p && (liqHit(p, q.mark) || t - p.ft >= PERP.every)) || t - perps.checked >= PERP.every ||
        (q.tradable && perps.orders.some(function (o) { return o.sym === sym && perpMatch(o, q); }));
      if (!due) return [];
      return tx(function (a, events) {
        var fills = [];
        if (!perpAny(perps) || t - perps.checked > PERP.away) return fills;
        perpSettle(sym, q, t, events);
        if (own(perps.positions, sym) && liqHit(perps.positions[sym], q.mark)) fills.push(perpLiquidate(sym, q.mark, t, 'liquidated', events));
        if (q.tradable) perps.orders.slice().forEach(function (o) {
          if (o.sym !== sym) return;
          var price = perpMatch(o, q);
          if (!price) return;
          var f = perpFillOrder(a, o, price, t, 'live', events);
          if (f) fills.push(f);
        });
        if (perps.checked < t) perps.checked = t;
        return fills;
      });
    }
    function perpCatchUp() {
      ensure();
      if (pcatching) return pcatching;
      pcatching = runPerpCatchUp().then(function (r) { pcatching = null; return r; }, function () {
        pcatching = null;
        return tx(function (a, events) {
          var t = now(), n0 = perps.notes.length;
          if (perpAny(perps)) perpNote('The time this page was closed could not be checked against the price history, so perp positions and waiting orders were left as they were.', t, events);
          if (perps.checked < t) perps.checked = t;
          return { fills: [], notes: perps.notes.slice(n0).map(function (x) { return x.text; }) };
        });
      });
      return pcatching;
    }
    function runPerpCatchUp() {
      reload();
      var m = market(), t = now(), from = perps.checked, gap = t - from, syms = Object.keys(perps.positions);
      perps.orders.forEach(function (o) { if (syms.indexOf(o.sym) < 0) syms.push(o.sym); });
      if (!syms.length || gap < PERP.away || !m || !m.candles) {
        return Promise.resolve(tx(function () {
          if (perps.checked < t) perps.checked = t;
          return { fills: [], notes: [] };
        }));
      }
      var size = candleSize(gap), span = size * MIN, got = {}, miss = [], chain = Promise.resolve();
      syms.sort().forEach(function (s) {
        chain = chain.then(function () {
          if (!inst(s)) { miss.push(s); return null; }
          return m.candles(s, size, from - span);
        }).then(function (list) {
          if (list === null) return;
          if (!Array.isArray(list)) throw new Error('bad candles');
          got[s] = list.filter(function (c) { return c && num(c.t, T0, T1) && pos(c.o) && pos(c.h) && pos(c.l) && pos(c.c); });
        });
      });
      return chain.then(function () {
        return withLock(function () {
          return tx(function (a, events) {
            var start = Math.max(from, perps.checked), end = now(), fills = [], n0 = perps.notes.length, all = [];
            miss.forEach(function (s) {
              if (own(perps.positions, s) || perps.orders.some(function (o) { return o.sym === s; })) {
                perpNote('There is no spot price history for ' + s + ', so its perp was not checked for the time this page was closed.', end, events);
              }
            });
            Object.keys(got).forEach(function (s) {
              got[s].forEach(function (c) { if (c.t >= start && c.t <= end) all.push({ sym: s, c: c }); });
            });
            all.sort(function (x, y) { return x.c.t - y.c.t || (x.sym < y.sym ? -1 : x.sym > y.sym ? 1 : 0); });
            all.forEach(function (item) {
              var c = item.c, s = item.sym;
              perps.orders.slice().forEach(function (o) {
                if (o.sym !== s || c.t < o.placed) return;
                var price = historyMatch({ type: 'limit', side: o.side, limit: o.limit }, c);
                if (!price) return;
                var f = perpFillOrder(a, o, price, c.t, 'history', events);
                if (f) fills.push(f);
              });
              var p = own(perps.positions, s) ? perps.positions[s] : null;
              if (!p || c.t <= p.opened) return;             // a candle that began before the position did says nothing about it
              var liq = perpLiq(p.qty, p.entry, p.lev);
              var at = p.qty > 0 ? (c.o <= liq ? c.o : (c.l <= liq ? liq : 0)) : (c.o >= liq ? c.o : (c.h >= liq ? liq : 0));
              if (at) fills.push(perpLiquidate(s, at, c.t, 'liquidated-away', events));
            });
            if (perps.checked < end) perps.checked = end;
            return { fills: fills, notes: perps.notes.slice(n0).map(function (x) { return x.text; }) };
          });
        });
      });
    }
    function perpAttach(feed) {
      ensure();
      var stopped = false, stopWatch = null, watched = '';
      function rewatch() {
        if (stopped) return;
        var syms = Object.keys(perps.positions);
        perps.orders.forEach(function (o) { if (syms.indexOf(o.sym) < 0) syms.push(o.sym); });
        syms.sort();
        if (syms.join(',') === watched) return;
        watched = syms.join(',');
        if (stopWatch) { try { stopWatch(); } catch (e) { /* ignore */ } stopWatch = null; }
        if (syms.length && feed && feed.watch) {
          try { stopWatch = feed.watch(syms, function (q) { try { perpOnQuote(q); } catch (e) { /* never throw from a feed */ } }); } catch (e) { stopWatch = null; }
        }
      }
      function onVisible() { if (!document.hidden) perpCatchUp().then(rewatch); }
      var stopOn = on(rewatch);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
      perpCatchUp().then(rewatch);
      return function () {
        stopped = true;
        stopOn();
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        if (stopWatch) { try { stopWatch(); } catch (e) { /* ignore */ } stopWatch = null; }
      };
    }
    function perpValue(pq, t) {
      var rows = [], unreal = 0;
      pq = pq && typeof pq === 'object' ? pq : {};
      Object.keys(perps.positions).sort().forEach(function (sym) {
        var p = perps.positions[sym], raw = own(pq, sym) ? pq[sym] : null;
        var q = raw && raw.sym === sym && pos(raw.mark) ? pquote(raw) : (own(pmarks, sym) ? pmarks[sym] : null);
        var mark = q ? q.mark : p.entry, pnl = Math.max(-p.margin, perpPnl(p.qty, p.entry, mark));
        var pend = q && q.rate !== null && t > p.ft ? perpFunding(p.qty, q.rate, q.index, t - p.ft) : 0;
        unreal = r2(unreal + pnl);
        rows.push({ sym: sym, side: p.qty > 0 ? 'long' : 'short', qty: p.qty, lev: p.lev, entry: p.entry, mark: mark, index: q ? q.index : null,
          liq: perpLiq(p.qty, p.entry, p.lev), margin: p.margin, value: r2(Math.abs(p.qty) * mark), pnl: pnl, pnlPct: p.margin > 0 ? pnl / p.margin * 100 : 0,
          funding: r2(p.funding + pend), rate: q ? q.rate : null, stale: !q });
      });
      return { rows: rows, margin: perpMargins(), reserved: perpReserved(), unrealized: unreal, realized: perps.realized, fees: perps.fees,
        funding: r2(perps.funding), cash: perpCash(), avail: perpAvail(acct) };
    }

    function setTargets(t) {
      ensure();
      var c = cleanTargets(t);
      if (!c) return { ok: false, error: 'The four targets must be between 0 and 100 and add up to 100.' };
      tx(function (a, events) { a.targets = c; events.push({ type: 'targets' }); });
      return { ok: true, error: '' };
    }
    function reset(startCash) {
      var cash = num(startCash, 100, 1e9) ? r2(startCash) : RULES.startCash;
      acct = fresh(cash);
      prevLast = {}; pmarks = {};
      if (!perps) reloadPerps();
      perps = freshPerps();
      save();
      emit([{ type: 'reset', why: 'asked' }]);
    }
    function exportText() {
      var out = { what: 'huat.fi paper account backup', exported: now(), account: ensure() };
      if (!perpEmpty(perps)) out.perps = perps;
      return JSON.stringify(out, null, 1);
    }
    function importText(text) {
      ensure();
      if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'There is no backup text to read.' };
      if (text.length > MAX_TEXT) return { ok: false, error: 'That text is too long to be a paper account backup.' };
      var data;
      try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'That text is not a paper account backup.' }; }
      var extra = null;
      if (data && typeof data === 'object' && !Array.isArray(data) && data.account && typeof data.account === 'object') { extra = data.perps; data = data.account; }
      var c = cleanAccount(data);
      if (!c.account) return { ok: false, error: c.error };
      var cp = extra === null || extra === undefined ? null : cleanPerps(extra, c.account.id);
      if (extra !== null && extra !== undefined && !cp) return { ok: false, error: 'This is not a usable paper account: its perps part is not valid.' };
      acct = c.account;
      perps = cp || freshPerps();
      prevLast = {}; pmarks = {};
      trim();
      save();
      emit([{ type: 'import' }]);
      return { ok: true, error: '' };
    }

    function on(fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      ensure();
      if (startNote) {
        var note = startNote;
        startNote = null;
        Promise.resolve().then(function () { try { fn(copy(), { type: 'reset', why: 'damaged', note: note }); } catch (e) { /* ignore */ } });
      }
      return function () { listeners = listeners.filter(function (x) { return x !== fn; }); };
    }
    function storageEvent(k) {
      if (k !== null && k !== undefined && k !== key() && k !== key() + '.perps') return;
      if (!acct) return;
      try { if (reload()) emit([{ type: 'sync' }]); } catch (e) { /* never throw from an event */ }
    }

    var api = {
      RULES: RULES,
      account: copy, on: on, attach: attach,
      buyingPower: function () { return bpOf(ensure()); },
      sellable: function (sym) { return sellableOf(ensure(), String(sym || '').toUpperCase()); },
      maxQty: function (sym, side, price) {
        var a = ensure(), ins = inst(String(sym || '').toUpperCase());
        if (!ins) return 0;
        var dp = Math.max(0, Math.min(6, ins.qtyDp === undefined ? 6 : ins.qtyDp | 0)), unit = Math.pow(10, -dp);
        var room = side === 'sell' ? sellableOf(a, ins.sym) : coverOf(a, ins.sym);
        if (room > 1e-9) return room;
        if (!pos(price)) return 0;
        var bp = Math.min(bpOf(a), RULES.maxOrder), q = Math.floor(bp / price * Math.pow(10, dp) + 1e-9) / Math.pow(10, dp);
        while (q > 0 && r2(q * price) > bp) q = rq(q - unit, dp);
        return Math.max(0, rq(q, dp));
      },
      check: function (draft, quote) {
        var j = judge(ensure(), draft, quote);
        return { ok: j.ok, errors: j.errors, warnings: j.warnings, est: j.est };
      },
      place: place, cancel: cancel, onQuote: onQuote, catchUp: catchUp, value: value,
      perps: {
        RULES: PERP, math: { margin: perpMargin, liq: perpLiq, pnl: perpPnl, funding: perpFunding, fee: perpFee },
        state: function () { ensure(); return JSON.parse(JSON.stringify(perps)); },
        avail: function () { return perpAvail(ensure()); },
        check: function (draft, q) { ensure(); var j = perpJudge(acct, draft, q); return { ok: j.ok, errors: j.errors, warnings: j.warnings, est: j.est }; },
        place: perpPlace, close: perpClose, cancel: perpCancel, onQuote: perpOnQuote, catchUp: perpCatchUp, attach: perpAttach
      },
      setTargets: setTargets, reset: reset, exportText: exportText, importText: importText,
      _use: function (d) {
        d = d || {};
        ['storage', 'market', 'now', 'locks'].forEach(function (k) { if (own(d, k)) deps[k] = d[k]; });
        acct = null; lastText = null; persistent = true; prevLast = {}; marks = {}; startNote = null; catching = null;
        perps = null; lastPerps = null; pmarks = {}; pcatching = null;
        ensure();
      },
      _storage: storageEvent,
      _dayEnd: dayEnd
    };
    Object.defineProperty(api, 'persistent', { get: function () { ensure(); return persistent; }, enumerable: true });
    api._markDefault = function () {
      if (isDefault) return;
      isDefault = true;
      window.addEventListener('storage', function (e) { storageEvent(e.key); });
    };
    return api;
  }

  var main = make({});
  main._markDefault();
  main._make = make;
  window.HuatPaper = main;
})();
