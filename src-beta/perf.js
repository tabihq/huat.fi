// HuatPerf: the sums behind the Portfolio page. How the paper account's value moved over time, how that compares with
// simply holding a benchmark, and how far the account is from its target mix.
//
// Everything here only reads. It is handed an account (as HuatPaper.account() gives it) or a valuation (as
// HuatPaper.value(quotes) gives it) and hands back numbers. It keeps nothing, writes nothing and places no orders.
// Prices come from the market object it is given (window.HuatMarket unless another is passed). Only that object's
// candles() and find() are used, and its "ready" promise is waited for when it has one.
//
// Times are epoch milliseconds, money is US dollars, and a percentage is written 12.5 for 12.5%.
//
//
// HuatPerf.history(account, opts) -> Promise<History>
//
//     const h = await HuatPerf.history(HuatPaper.account(), { onProgress: (done, total) => show(done + ' of ' + total) });
//
//   Rebuilds the account's value over time, from its start to now, out of its fills and the price candles of every
//   symbol it held. It rejects only when the account itself cannot be read (an Error with code 'bad-data'). Prices
//   that cannot be loaded never make it reject: see missing and notes.
//
//   opts, all optional:
//     market      the market object to ask for candles (default window.HuatMarket)
//     now         the moment the line ends (default Date.now())
//     bench       the symbol to compare with (default 'SPY'); null for no benchmark
//     maxPoints   the most points to give back, from 4 to 5000 (default 240)
//     onProgress  called as onProgress(done, total): once before the first symbol is asked for, then after each one.
//                 total is the number of symbols to ask for. It is 0 when there is nothing to ask for.
//     from        start the line at this moment instead of at the account's start, for a "last week" view. The line
//                 then opens with what the account was worth at that moment. Never earlier than the account's start.
//     quotes      { SYM: Quote }, as HuatMarket.quotes() gives it. With it, the last point values each holding that
//                 has a quote at the quote's mark, so the line ends on the figure HuatPaper.value(quotes).nav shows.
//
//   History:
//     { points:   [{ t, nav, bench }]   oldest first; the first is the opening moment and the last is now
//       daily:    [{ t, nav, bench }]   the opening moment, then every weekday close since (see stats below); never thinned
//       step:     the candle size used, in minutes: 1, 5, 15, 60, 240 or 1440
//       from, to: the first and the last moment of the line
//       benchSym: the benchmark's symbol, or null when none was asked for
//       missing:  [symbols whose prices could not be loaded]
//       notes:    [plain sentences to show under the chart] }
//
//   How the line is made:
//   - The account starts at account.created (or at its first fill, if that is earlier) with startCash. When old fills
//     have been folded into account.base, it starts at base.time with base.cash and base.positions instead.
//   - Cash and holdings at any moment follow from that start and the fills up to that moment. The first point is the
//     opening state, before any fill, so without a base its nav is exactly startCash. Fills that carry the same time
//     may be stored in any order.
//   - A holding is valued at the newest price known at that moment: the close of the last finished candle, or the
//     price of the account's own latest fill in that symbol when that is as new or newer. So before a symbol's first
//     candle it counts at the price paid, a trade never moves the value by itself, and nothing later than the moment
//     is ever used. The candle that is still forming counts as closing now. A symbol that has been sold out counts
//     for nothing.
//   - The candle size comes from the length of the line, so that all of it fits in the 720 candles the market keeps:
//     1-minute candles for a line of up to 11 hours 40 minutes, 5-minute up to 58 hours 20 minutes, 15-minute up to
//     7 days 7 hours, hourly up to 29 days 4 hours, 4-hourly up to 116 days 16 hours, and daily for anything longer.
//     A line longer than 720 days gets a note: before the first daily candle, holdings stay at the price paid and the
//     benchmark is flat.
//   - Candles are asked for one symbol at a time, each only after the one before has answered: the benchmark first,
//     then the holdings by symbol, as market.candles(sym, step). No "since" is passed, because the price service
//     answers a "since" with candles from the first trade after it, which for a quiet market is nothing at all.
//     After an answer with code 'offline' or 'rate' the rest are not asked for.
//   - A symbol whose candles cannot be loaded is carried at its last known price (its latest fill), listed in missing
//     and named in a note; the rest of the line is still worked out. A symbol whose answer holds no candles is
//     carried the same way and named in a note, but is not in missing.
//   - bench is what the opening value (startCash) would be worth had all of it been put into the benchmark at the
//     first moment. If the benchmark's candles cannot be loaded, bench is null on every point and a note says so. If
//     there are no candles yet, the benchmark is flat and a note says so.
//   - There is a point at every candle boundary. When that is more than maxPoints, they are thinned to evenly spaced
//     round times, always keeping the first point, the last, and the peak and the low of the largest fall, so the
//     drawdown worked out from the thinned points is the same as from all of them.
//   - nav and bench are rounded to cents.
//   - Candle closes are last traded prices. For a thinly traded token they can sit away from the mark a live quote
//     gives, so a line that ends on quotes may step at its last point.
//
//
// HuatPerf.stats(history) -> { ret, benchRet, maxDrawdown, sharpe, beta, days, enough }
//
//     const s = HuatPerf.stats(h);   // { ret: 4.2, benchRet: 1.9, maxDrawdown: -6.4, sharpe: 1.84, beta: 1.12, days: 61, enough: true }
//
//   Takes what history() gave back, as it is.
//   ret          the change in nav from the first point to the last, in percent
//   benchRet     the same for the benchmark; null when there is no benchmark line
//   maxDrawdown  the largest fall from an earlier peak, in percent, as a negative number (-6.4); 0 when the value never fell
//   sharpe       the mean of the daily returns over their spread (sample standard deviation), times the square root of
//                252. The risk-free rate is taken as zero. null when the value never moved.
//   beta         how the daily returns move with the benchmark's: their covariance over the benchmark's variance.
//                null when there is no benchmark line or the benchmark never moved.
//   days         how many daily returns there are
//   enough       true once there are 20 of them. Until then sharpe and beta are null.
//
//   ret, benchRet and maxDrawdown come from history.points. Daily returns come from history.daily: the value at
//   00:00 UTC after each Monday to Friday, each compared with the one before. A weekend counts as part of Monday, the
//   first return runs from the opening moment to the first close, and the day that is still running is left out. An
//   object without daily therefore gets days 0 and no sharpe or beta. ret and maxDrawdown are null only when there
//   are no usable points. No result is ever NaN or Infinity.
//
//
// HuatPerf.rebalance(valuation, targets, opts) -> { ok, rows, trades, maxDrift, notes }
//
//     const r = HuatPerf.rebalance(HuatPaper.value(quotes), HuatPaper.account().targets, { sellable: sym => HuatPaper.sellable(sym) });
//
//   Compares the mix the account has with the mix it wants. targets is { stock, etf, crypto, cash } in percent.
//   opts, all optional:
//     market     default window.HuatMarket; its find(sym).qtyDp says how finely a quantity can be cut (6 decimals at most)
//     minTrade   the smallest trade worth showing, in dollars (default 25)
//     sellable   a function (sym) -> the quantity that can still be sold. Without it a sell may use everything held,
//                including shares that an open sell order has already set aside.
//
//   ok        false when the targets were refused: one is not a number from 0 to 100, or they do not add up to 100
//             (to within 0.01). Then notes says why, trades is empty, maxDrift is null, and each row has its actual
//             share but null for drift and dollars.
//   rows      [{ cls, label, target, actual, drift, dollars }] for 'stock', 'etf', 'crypto' and 'cash', in that order.
//             label is 'Stocks', 'ETFs', 'Crypto' or 'Cash'. target and actual are percentages of the account's value.
//             drift is actual minus target, in percentage points. dollars is what would have to be bought (+) or sold
//             (-) to reach the target; for cash, how much cash should grow (+) or shrink (-).
//   trades    [{ sym, cls, side: 'buy' | 'sell', qty, dollars, price }], a preview only. Sells come first, then buys,
//             the largest of each first. dollars is qty times price, and price is the holding's price in the valuation.
//   maxDrift  the largest drift of the four rows, as a positive number of percentage points
//   notes     [plain sentences to show with the preview]
//
//   How the preview is made:
//   - Inside a class every holding is scaled by the same factor, so the class as a whole lands on its target.
//   - A trade worth less than minTrade is left out (and a note says so, if it was worth at least $1).
//   - A sell is never more than is held, or than sellable allows. A class with a target of 0 is sold in full.
//   - Buys never add up to more than the free cash (the valuation's buyingPower) plus what the preview's own sells
//     bring in. When they would, all buys are scaled down by the same factor and a note says so.
//   - A class that needs buying but holds nothing gets a note instead of a trade: there is nothing to scale.
//   - A holding without a usable price (stale in the valuation) is left out and named in a note.
//   - Quantities are rounded down to what the instrument allows. Nothing else is rounded.
//   - An account worth nothing gives rows of zeros, no trades and a note.
//   - The preview uses the valuation's prices. A real order fills at the ask or the bid, so HuatPaper.check() has the
//     last word on each trade.
//
//
// HuatPerf.allocation(valuation) -> [{ key, label, value, weight }]
//
//     const slices = HuatPerf.allocation(HuatPaper.value(quotes));   // [{ key: 'stock', label: 'Stocks', value: 52000, weight: 52 }, ...]
//
//   For a donut: one slice for each asset class that holds something ('stock', 'etf', 'crypto', in that order), then
//   one for cash, which is always there. value is in dollars and weight is its percentage of the account's value, so
//   the values add up to nav and the weights to 100. An account worth nothing gives an empty list.
//
//   Both allocation() and rebalance() add the account's value up themselves, from the valuation's cash and rows. A
//   row whose class is not 'stock', 'etf' or 'crypto' counts as a stock, as the price list does for a ticker it does
//   not know.
//
//
// Where this differs from the first written plan for it (all additions, nothing taken away):
//   history() also gives daily and missing, and takes from and quotes; a bench of null means no benchmark.
//   rebalance() also gives ok and a label on each row, and takes minTrade and sellable.
(function () {
  'use strict';

  const MIN = 60000, DAY = 86400000;
  const SIZES = [1, 5, 15, 60, 240, 1440];   // the candle sizes the market offers, in minutes
  const FIT = 700;              // a line must fit in this many candles of one size; the market keeps 720, the rest is slack for a price to start from
  const KEPT = 720;
  const MOST = 20000;           // the most moments a line is worked out at, whatever the dates say
  const OLDEST = 36525 * DAY;   // a start more than a century back is a broken date, not an account
  const DUST = 1e-9;            // a quantity smaller than this is rounding left over from selling everything
  const ASSETS = ['stock', 'etf', 'crypto'], BUCKETS = ['stock', 'etf', 'crypto', 'cash'];
  const LABEL = { stock: 'Stocks', etf: 'ETFs', crypto: 'Crypto', cash: 'Cash' };
  const YEAR = 252, ENOUGH = 20;   // trading days in a year; daily returns needed before a ratio means anything
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const num = v => typeof v === 'number' && isFinite(v);
  const isObj = v => v !== null && typeof v === 'object';
  // Accounts, quotes and targets come out of browser storage or from the network: only their own keys are looked at.
  const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const cents = v => Math.round(v * 100) / 100;
  const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const usd = n => '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');

  function symOf(v) {
    const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
    return /^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(s) ? s : '';
  }
  function fail(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
  }
  // A date for a note, in the visitor's own time zone like every other time on the site.
  function day(ms) {
    const d = new Date(ms);
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  // ---------------------------------------------------------------- history

  // Reads the account: where it starts, with how much, and its fills in time order. Anything that is not what it
  // should be is left out rather than guessed at.
  function ledger(account, to) {
    const bad = () => fail('bad-data', 'The paper account could not be read.');
    if (!isObj(account)) throw bad();
    const base = account.base, folded = base !== null && base !== undefined;
    const held = new Map(), fills = [];
    let cash, start = Infinity, unread = 0;
    if (folded) {
      if (!isObj(base) || !num(base.time) || !num(base.cash) || base.cash < 0) throw bad();
      cash = base.cash;
      start = base.time;
      const pos = isObj(base.positions) ? base.positions : {};
      Object.keys(pos).forEach(key => {
        const sym = symOf(key), p = pos[key];
        const qty = num(p) ? p : isObj(p) && num(p.qty) ? p.qty : 0;
        if (!sym || !(qty > DUST)) return;
        // what was paid per share stands in for a price until a candle gives a real one
        held.set(sym, { qty: qty, price: isObj(p) && num(p.cost) && p.cost > 0 ? p.cost / qty : NaN });
      });
    } else {
      if (!num(account.startCash) || account.startCash < 0) throw bad();
      cash = account.startCash;
      if (num(account.created)) start = account.created;
    }
    (Array.isArray(account.fills) ? account.fills : []).forEach(f => {
      const sym = isObj(f) ? symOf(f.sym) : '';
      if (!sym || (f.side !== 'buy' && f.side !== 'sell') || !num(f.qty) || !(f.qty > 0) || !num(f.price) || !(f.price > 0) || !num(f.time)) {
        unread++;
        return;
      }
      fills.push({ sym: sym, buy: f.side === 'buy', qty: f.qty, price: f.price, fee: num(f.fee) && f.fee > 0 ? f.fee : 0, time: f.time });
    });
    fills.sort((a, b) => a.time - b.time);
    if (!folded && fills.length) start = Math.min(start, fills[0].time);
    start = Math.max(Math.min(start, to), to - OLDEST);
    // A fill stamped outside the line (a clock that was wrong) still happened: it counts at the nearest end.
    fills.forEach(f => { f.time = Math.max(start, Math.min(to, f.time)); });
    return { start: start, cash: cash, held: held, fills: fills, unread: unread, folded: folded };
  }

  // The finest candle size whose kept candles still cover the whole line.
  function sizeFor(span) {
    for (let i = 0; i < SIZES.length; i++) if (span <= FIT * SIZES[i] * MIN) return SIZES[i];
    return SIZES[SIZES.length - 1];
  }

  // Turns candles into the moments at which a price became known: the first candle's open when it starts, and every
  // close when its candle ends. The candle that is still forming holds the latest price, so it "closes" now. Using a
  // close any earlier than that would let the line see into the future, and so would a candle that only starts at
  // the end of the line or after it (a line that ends in the past, or a clock that runs behind).
  function sightings(candles, stepMs, to) {
    if (!Array.isArray(candles)) return null;
    const rows = candles.filter(c => isObj(c) && num(c.t) && c.t < to && num(c.c) && c.c > 0).sort((a, b) => a.t - b.t);
    const t = [], p = [];
    if (rows.length && num(rows[0].o) && rows[0].o > 0) {
      t.push(rows[0].t);
      p.push(rows[0].o);
    }
    rows.forEach(c => {
      t.push(Math.min(c.t + stepMs, to));
      p.push(c.c);
    });
    return { t: t, p: p, first: rows.length ? rows[0].t : null };
  }

  // Walks the account forward through the given moments (rising) and values it at each one.
  function walk(times, w) {
    const state = new Map();
    w.held.forEach((h, sym) => state.set(sym, { qty: h.qty, at: -Infinity, price: h.price, k: -1 }));
    let cash = w.cash, next = 0;
    // Nothing is checked or tidied here: fills that carry the same time may come in any order (a sale listed before
    // the purchase it sells), so the holdings only have to make sense once all of a moment's fills are in.
    const apply = f => {
      let s = state.get(f.sym);
      if (!s) {
        s = { qty: 0, at: -Infinity, price: NaN, k: -1 };
        state.set(f.sym, s);
      }
      const worth = f.qty * f.price;
      cash += f.buy ? -(worth + f.fee) : worth - f.fee;
      s.qty += f.buy ? f.qty : -f.qty;
      s.at = f.time;
      s.price = f.price;
    };
    const navs = times.map((g, i) => {
      // the very first moment of an account is its opening state, so a fill stamped with that same moment comes after it
      if (i > 0 || !w.openFirst) while (next < w.fills.length && w.fills[next].time <= g) apply(w.fills[next++]);
      let nav = cash;
      state.forEach((s, sym) => {
        if (s.qty < -DUST) w.odd = true;   // more sold than was held: the fills on record are not the whole story
        if (!(s.qty > DUST)) return;
        let price = s.price;
        const seen = w.seen.get(sym);
        if (seen) {
          while (s.k + 1 < seen.t.length && seen.t[s.k + 1] <= g) s.k++;
          if (s.k >= 0 && (seen.t[s.k] > s.at || !(price > 0))) price = seen.p[s.k];
        }
        const q = g === w.to ? own(w.quotes, sym) : undefined;
        if (isObj(q) && num(q.mark) && q.mark > 0) price = q.mark;
        if (price > 0) nav += s.qty * price; else w.unpriced.add(sym);
      });
      return cents(nav);
    });
    while (next < w.fills.length) apply(w.fills[next++]);
    state.forEach(s => { if (s.qty < -DUST) w.odd = true; });
    return { navs: navs, cash: cash, state: state };
  }

  // What `stake` dollars put into the benchmark at the first moment are worth at each moment.
  function benchLine(times, seen, stake, to, markNow) {
    let k = -1;
    while (k + 1 < seen.t.length && seen.t[k + 1] <= times[0]) k++;
    const start = seen.p[Math.max(k, 0)];   // no price yet at the first moment: flat until the first one arrives
    return times.map((g, i) => {
      while (k + 1 < seen.t.length && seen.t[k + 1] <= g) k++;
      // the first moment is the stake itself, even when the line is only that one moment
      const price = i > 0 && g === to && markNow > 0 ? markNow : k >= 0 ? seen.p[k] : start;
      return cents(stake * price / start);
    });
  }

  // The largest fall from an earlier peak: where the peak and the low are, and the fall as a fraction (-0.25).
  function worstFall(values) {
    let top = 0, fall = 0, peak = -1, low = -1;
    for (let i = 0; i < values.length; i++) {
      if (values[i] > values[top]) top = i;
      if (values[top] > 0) {
        const d = values[i] / values[top] - 1;
        if (d < fall) { fall = d; peak = top; low = i; }
      }
    }
    return peak < 0 ? null : { peak: peak, low: low, fall: fall };
  }

  // Which of the moments to keep when there are more than `cap`. Dropping points can only hide a fall, never invent
  // one, so the two ends of the largest fall are always kept and the drawdown stays what it really was.
  function thin(times, navs, cap, gridMs) {
    const n = times.length, keep = new Set([0, n - 1]);
    if (n <= cap) return times.map((_, i) => i);
    const fall = worstFall(navs);
    if (fall) { keep.add(fall.peak); keep.add(fall.low); }
    if (cap > 4) {
      const every = Math.ceil((n - 2) / (cap - 4));
      for (let i = 1; i < n - 1; i++) if (Math.round(times[i] / gridMs) % every === 0) keep.add(i);
    }
    return Array.from(keep).sort((a, b) => a - b);
  }

  // The opening moment, then every weekday close up to `to`: 00:00 UTC after each Monday to Friday.
  function closes(from, to) {
    const out = [from];
    for (let d = (Math.floor(from / DAY) + 1) * DAY; d <= to; d += DAY) {
      const weekday = ((Math.floor(d / DAY) + 4) % 7 + 7) % 7;   // 1 January 1970 was a Thursday; 0 is Sunday
      if (weekday !== 0 && weekday !== 1) out.push(d);           // midnight on Sunday and on Monday ends a weekend day
    }
    return out;
  }

  // Is the account as rebuilt from its fills the account as it is now? Cash may be off by half a cent a fill, in case
  // the engine rounds each one.
  function agrees(end, account, fills) {
    if (num(account.cash) && Math.abs(end.cash - account.cash) > 0.01 + 0.005 * fills) return false;
    if (!isObj(account.positions)) return true;
    const now = new Map();
    Object.keys(account.positions).forEach(key => {
      const sym = symOf(key), p = account.positions[key];
      if (sym && isObj(p) && num(p.qty)) now.set(sym, p.qty);
    });
    let same = true;
    end.state.forEach((s, sym) => {
      if (Math.abs(s.qty - (now.get(sym) || 0)) > 1e-6) same = false;
      now.delete(sym);
    });
    now.forEach(qty => { if (Math.abs(qty) > 1e-6) same = false; });
    return same;
  }

  async function history(account, opts) {
    const o = isObj(opts) ? opts : {};
    const to = num(o.now) && o.now > 0 && o.now <= 8.64e15 ? o.now : Date.now();
    const book = ledger(account, to);
    const market = o.market || window.HuatMarket || null;
    const cap = num(o.maxPoints) ? Math.max(4, Math.min(5000, Math.floor(o.maxPoints))) : 240;
    const notes = [], missing = [];
    const tell = (done, total) => {
      if (typeof o.onProgress !== 'function') return;
      try { o.onProgress(done, total); } catch (e) { /* a page's progress bar must not stop the sums */ }
    };

    let from = book.start;
    if (num(o.from) && o.from > from) from = Math.min(o.from, to);
    const openFirst = from === book.start;
    const minutes = sizeFor(to - from), stepMs = minutes * MIN;

    let benchSym = 'SPY';
    if (o.bench !== undefined) {
      benchSym = symOf(o.bench) || null;
      if (!benchSym && o.bench !== null && o.bench !== false && o.bench !== '') notes.push('The benchmark symbol could not be read, so there is no benchmark line.');
    }

    // Which symbols need prices: whatever is held when the line starts, and whatever is traded after that.
    const wanted = new Set(), early = new Map();
    book.held.forEach((h, sym) => early.set(sym, h.qty));
    book.fills.forEach(f => {
      if (!openFirst && f.time <= from) early.set(f.sym, (early.get(f.sym) || 0) + (f.buy ? f.qty : -f.qty));
      else wanted.add(f.sym);
    });
    early.forEach((qty, sym) => { if (qty > DUST) wanted.add(sym); });
    const asks = (benchSym ? [benchSym] : []).concat(Array.from(wanted).filter(s => s !== benchSym).sort());

    // One symbol at a time: the price service allows about one request a second, and the whole site shares it.
    const seen = new Map();
    tell(0, asks.length);
    if (market && market.ready && typeof market.ready.then === 'function') {
      try { await market.ready; } catch (e) { /* the list of instruments failed to load; asking for candles will say so */ }
    }
    for (let i = 0; i < asks.length; i++) {
      let got = null, stop = false;
      try {
        got = sightings(await market.candles(asks[i], minutes), stepMs, to);
      } catch (e) {
        // offline or told to slow down: the rest would fail the same way, and asking again would only add to the load
        stop = isObj(e) && (e.code === 'offline' || e.code === 'rate');
      }
      if (got) seen.set(asks[i], got); else missing.push(asks[i]);
      if (stop) {
        asks.slice(i + 1).forEach(s => missing.push(s));
        tell(asks.length, asks.length);
        break;
      }
      tell(i + 1, asks.length);
    }

    // A moment at every candle boundary between the two ends.
    const gridMs = stepMs * Math.max(1, Math.ceil((to - from) / stepMs / MOST));
    const times = [from];
    for (let g = (Math.floor(from / gridMs) + 1) * gridMs; g < to; g += gridMs) times.push(g);
    if (to > from) times.push(to);
    const days = closes(from, to);

    const w = { cash: book.cash, held: book.held, fills: book.fills, seen: seen, openFirst: openFirst, to: to,
                quotes: isObj(o.quotes) ? o.quotes : null, unpriced: new Set(), odd: false };
    const line = walk(times, w), daily = walk(days, w);

    let bench = null, benchDaily = null;
    const benchSeen = benchSym ? seen.get(benchSym) : null;
    if (benchSeen) {
      if (benchSeen.t.length) {
        const q = own(w.quotes, benchSym), markNow = isObj(q) && num(q.mark) && q.mark > 0 ? q.mark : 0;
        bench = benchLine(times, benchSeen, line.navs[0], to, markNow);
        benchDaily = benchLine(days, benchSeen, line.navs[0], to, markNow);
      } else {
        // loaded, but nothing has traded: what was put in is still worth what it was
        bench = times.map(() => line.navs[0]);
        benchDaily = days.map(() => line.navs[0]);
        notes.push('There are no ' + benchSym + ' prices for this time yet, so the benchmark line is flat.');
      }
    }

    if (book.unread) notes.push(book.unread === 1 ? '1 fill could not be read and was left out.' : book.unread + ' fills could not be read and were left out.');
    if (book.folded && openFirst) notes.push('Older fills were folded into a starting balance, so this history starts on ' + day(from) + '.');
    const lost = missing.filter(s => wanted.has(s));
    if (lost.length) {
      notes.push('Prices for ' + list(lost) + ' could not be loaded, so ' + (lost.length === 1 ? 'it is carried at its' : 'they are carried at their') + ' last known price.');
    }
    const quiet = Array.from(wanted).filter(s => seen.has(s) && !seen.get(s).t.length).sort();
    if (quiet.length) {
      notes.push('There are no prices for ' + list(quiet) + ' in this time, so ' + (quiet.length === 1 ? 'it is carried at its' : 'they are carried at their') + ' last known price.');
    }
    if (benchSym && !benchSeen) notes.push(benchSym + ' prices could not be loaded, so there is no benchmark line.');
    if (to - from > KEPT * stepMs) {
      let first = Infinity;
      seen.forEach(s => { if (s.first !== null && s.first < first) first = s.first; });
      if (first > from && first < Infinity) {
        notes.push('Prices only go back to ' + day(first) + '. Before that, each holding is shown at the price paid for it and the benchmark line is flat.');
      }
    }
    if (w.unpriced.size) {
      const names = Array.from(w.unpriced).sort();
      notes.push(list(names) + (names.length === 1 ? ' has' : ' have') + ' no known price for part of this time and ' + (names.length === 1 ? 'counts' : 'count') + ' as nothing there.');
    }
    if (w.odd || !agrees(line, account, book.fills.length)) notes.push('The fills on record do not add up to the account as it is now, so this line may be off.');

    const point = (t, navs, b, i) => ({ t: t, nav: navs[i], bench: b ? b[i] : null });
    return {
      points: thin(times, line.navs, cap, gridMs).map(i => point(times[i], line.navs, bench, i)),
      daily: days.map((t, i) => point(t, daily.navs, benchDaily, i)),
      step: minutes, from: from, to: to, benchSym: benchSym, missing: missing, notes: notes
    };
  }

  // ---------------------------------------------------------------- stats

  const usable = rows => (Array.isArray(rows) ? rows.filter(p => isObj(p) && num(p.t) && num(p.nav)) : []);
  const fin = v => (num(v) ? v : null);

  function stats(history) {
    const pts = usable(own(history, 'points')), days = usable(own(history, 'daily'));
    const out = { ret: null, benchRet: null, maxDrawdown: null, sharpe: null, beta: null, days: 0, enough: false };
    if (pts.length) {
      const a = pts[0], z = pts[pts.length - 1], fall = worstFall(pts.map(p => p.nav));
      if (a.nav > 0) out.ret = fin((z.nav / a.nav - 1) * 100);
      if (num(a.bench) && num(z.bench) && a.bench > 0) out.benchRet = fin((z.bench / a.bench - 1) * 100);
      out.maxDrawdown = fall ? fin(fall.fall * 100) : 0;
    }
    const mine = [], both = [];   // the account's daily returns, and those days on which the benchmark has one too
    for (let i = 1; i < days.length; i++) {
      const a = days[i - 1], b = days[i];
      if (!(a.nav > 0)) continue;
      const r = b.nav / a.nav - 1;
      mine.push(r);
      if (num(a.bench) && num(b.bench) && a.bench > 0) both.push([r, b.bench / a.bench - 1]);
    }
    out.days = mine.length;
    out.enough = mine.length >= ENOUGH;
    if (out.enough) {
      const mean = mine.reduce((s, r) => s + r, 0) / mine.length;
      const spread = Math.sqrt(mine.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (mine.length - 1));
      if (spread > 1e-12) out.sharpe = fin(mean / spread * Math.sqrt(YEAR));   // a value that never moved has no ratio
    }
    if (both.length >= ENOUGH) {
      const ma = both.reduce((s, r) => s + r[0], 0) / both.length, mb = both.reduce((s, r) => s + r[1], 0) / both.length;
      const cov = both.reduce((s, r) => s + (r[0] - ma) * (r[1] - mb), 0), spreadB = both.reduce((s, r) => s + (r[1] - mb) * (r[1] - mb), 0);
      if (spreadB > 1e-18) out.beta = fin(cov / spreadB);
    }
    return out;
  }

  // ---------------------------------------------------------------- allocation and rebalance

  // Reads a valuation: the cash, the holdings of each class, the total they add up to and the cash that is free to spend.
  function holdings(valuation) {
    const v = isObj(valuation) ? valuation : {};
    const cash = num(v.cash) && v.cash > 0 ? v.cash : 0;
    const by = { stock: { value: 0, rows: [] }, etf: { value: 0, rows: [] }, crypto: { value: 0, rows: [] } };
    (Array.isArray(v.rows) ? v.rows : []).forEach(r => {
      const sym = isObj(r) ? symOf(r.sym) : '';
      if (!sym || !num(r.qty) || !(r.qty > 0)) return;
      // a class nobody knows is a stock, as the price list has it for a ticker it does not know: leaving the holding
      // out would make the account look smaller than it is
      const cls = ASSETS.indexOf(r.cls) < 0 ? 'stock' : r.cls;
      const priced = r.stale !== true && num(r.price) && r.price > 0;
      const value = num(r.value) && r.value >= 0 ? r.value : priced ? r.qty * r.price : 0;
      by[cls].value += value;
      by[cls].rows.push({ sym: sym, qty: r.qty, price: priced ? r.price : null, value: value });
    });
    const free = num(v.buyingPower) ? v.buyingPower : num(v.reserved) ? cash - v.reserved : cash;
    return { cash: cash, by: by, nav: cash + by.stock.value + by.etf.value + by.crypto.value, free: Math.max(0, Math.min(cash, free)) };
  }

  function allocation(valuation) {
    const b = holdings(valuation), out = [];
    if (!(b.nav > 0)) return out;
    ASSETS.forEach(cls => {
      if (b.by[cls].value > 0) out.push({ key: cls, label: LABEL[cls], value: b.by[cls].value, weight: b.by[cls].value / b.nav * 100 });
    });
    out.push({ key: 'cash', label: LABEL.cash, value: b.cash, weight: b.cash / b.nav * 100 });
    return out;
  }

  // The targets as given, and whether they can be used.
  function wants(targets) {
    const given = {};
    let total = 0, ok = isObj(targets);
    BUCKETS.forEach(k => {
      const v = own(targets, k);
      given[k] = num(v) ? v : null;
      if (!num(v) || v < 0 || v > 100) ok = false; else total += v;
    });
    if (!ok) return { ok: false, given: given, why: 'Each target must be a number from 0 to 100.' };
    if (Math.abs(total - 100) > 0.01) return { ok: false, given: given, why: 'The targets must add up to 100%. These add up to ' + cents(total) + '%.' };
    return { ok: true, given: given };
  }

  // How many decimals a quantity of this symbol may have: the instrument's own, but never more than 6.
  function decimals(market, sym) {
    try {
      const found = market && typeof market.find === 'function' ? market.find(sym) : null;
      if (isObj(found) && num(found.qtyDp)) return Math.max(0, Math.min(6, Math.floor(found.qtyDp)));
    } catch (e) { /* no instrument list: the finest cut the paper account allows */ }
    return 6;
  }
  // Always down: a preview must never sell more than is held or spend more than there is. But 56.99999999999999 is
  // 57 that lost its last digit to binary arithmetic, so it stays 57 rather than becoming 56.999999.
  function floorTo(qty, dp) {
    const unit = Math.pow(10, dp), x = qty * unit, near = Math.round(x);
    return (Math.abs(x - near) <= Math.max(1e-9, Math.abs(x) * 1e-12) ? near : Math.floor(x)) / unit;
  }

  function rebalance(valuation, targets, opts) {
    const o = isObj(opts) ? opts : {};
    const least = num(o.minTrade) && o.minTrade >= 0 ? o.minTrade : 25;
    const market = o.market || window.HuatMarket || null;
    const b = holdings(valuation), want = wants(targets), notes = [];
    const value = { stock: b.by.stock.value, etf: b.by.etf.value, crypto: b.by.crypto.value, cash: b.cash };
    const rows = BUCKETS.map(cls => ({ cls: cls, label: LABEL[cls], target: want.given[cls], actual: b.nav > 0 ? value[cls] / b.nav * 100 : 0, drift: null, dollars: null }));
    if (!want.ok) return { ok: false, rows: rows, trades: [], maxDrift: null, notes: [want.why] };
    if (!(b.nav > 0)) {
      rows.forEach(r => { r.drift = 0; r.dollars = 0; });
      return { ok: true, rows: rows, trades: [], maxDrift: 0, notes: ['The account is empty, so there is nothing to rebalance.'] };
    }
    const need = {};
    rows.forEach(r => {
      r.drift = r.actual - r.target;
      r.dollars = need[r.cls] = b.nav * r.target / 100 - value[r.cls];
    });

    const trades = [], unpriced = [], tied = [];
    let small = false, proceeds = 0;
    // A trade too small to show. Only one that could have been placed at all (the paper account's smallest order is $1)
    // earns a note: a few cents of rounding is not a trade that was left out.
    const tooSmall = worth => {
      if (worth >= least) return false;
      if (worth >= 1) small = true;
      return true;
    };
    // How much of a holding is free to sell: all of it, unless the page says an open sell order has set some aside.
    const loose = h => {
      if (typeof o.sellable !== 'function') return h.qty;
      try {
        const q = o.sellable(h.sym);
        if (num(q)) return Math.max(0, Math.min(h.qty, q));
      } catch (e) { /* the page's own function failed: go by what is held */ }
      return h.qty;
    };

    // Sells first: what they bring in is cash the buys can use.
    ASSETS.forEach(cls => {
      const held = b.by[cls];
      if (!(need[cls] < 0) || !(held.value > 0)) return;
      const part = Math.min(1, -need[cls] / held.value);
      held.rows.forEach(h => {
        if (h.price === null) {
          if (h.value * part >= least) unpriced.push(h.sym);
          return;
        }
        let qty = part >= 1 ? h.qty : Math.min(h.qty, floorTo(h.qty * part, decimals(market, h.sym)));
        const can = loose(h);
        if (can < qty) {
          if ((qty - can) * h.price >= 1) tied.push(h.sym);
          qty = can;
        }
        if (tooSmall(qty * h.price)) return;
        trades.push({ sym: h.sym, cls: cls, side: 'sell', qty: qty, dollars: qty * h.price, price: h.price });
        proceeds += qty * h.price;
      });
    });

    const plans = [];
    let cost = 0;
    ASSETS.forEach(cls => {
      const held = b.by[cls];
      if (!(need[cls] > 0)) return;
      if (!(held.value > 0)) {
        if (need[cls] >= least) {
          notes.push(LABEL[cls] + (cls === 'crypto' ? ' is ' : ' are ') + usd(need[cls]) + ' under target, but the account holds none, so there is nothing to scale up.');
        }
        return;
      }
      const grow = need[cls] / held.value;
      held.rows.forEach(h => {
        if (h.price === null) {
          if (h.value * grow >= least) unpriced.push(h.sym);
          return;
        }
        plans.push({ sym: h.sym, cls: cls, qty: h.qty * grow, price: h.price });
        cost += h.qty * grow * h.price;
      });
    });
    const purse = b.free + proceeds;
    let scale = 1;
    if (cost > purse) {
      scale = purse > 0 ? purse / cost : 0;
      if (cost - purse >= 1) notes.push('There is not enough free cash for all of the buys, so they are scaled down.');
    }
    const buys = plans.map(p => {
      const dp = decimals(market, p.sym);
      return { sym: p.sym, cls: p.cls, qty: floorTo(p.qty * scale, dp), price: p.price, dp: dp };
    });
    // Arithmetic in binary can leave the buys a hair over the purse. Trim the largest by just enough, so that the
    // promise never to spend more than there is holds to the last digit.
    for (let i = 0; i < 8; i++) {
      const over = buys.reduce((s, t) => s + t.qty * t.price, 0) - purse;
      if (!(over > 0)) break;
      const big = buys.reduce((x, t) => (t.qty * t.price > x.qty * x.price ? t : x));
      const unit = Math.pow(10, -big.dp);
      big.qty = Math.max(0, floorTo(big.qty - (Math.floor(over / big.price / unit) + 1) * unit, big.dp));
    }
    buys.forEach(t => {
      if (tooSmall(t.qty * t.price)) return;
      trades.push({ sym: t.sym, cls: t.cls, side: 'buy', qty: t.qty, dollars: t.qty * t.price, price: t.price });
    });

    if (tied.length) {
      tied.sort();
      notes.push(list(tied) + (tied.length === 1 ? ' is partly set aside for an open sell order, so less of it is sold.' : ' are partly set aside for open sell orders, so less of them is sold.'));
    }
    if (unpriced.length) {
      unpriced.sort();
      notes.push(list(unpriced) + (unpriced.length === 1 ? ' has no price right now, so it is' : ' have no price right now, so they are') + ' left out of the preview.');
    }
    if (small) notes.push('Trades under ' + usd(least) + ' are left out.');
    trades.sort((x, y) => (x.side !== y.side ? (x.side === 'sell' ? -1 : 1) : y.dollars - x.dollars || (x.sym < y.sym ? -1 : 1)));
    return { ok: true, rows: rows, trades: trades, maxDrift: Math.max.apply(null, rows.map(r => Math.abs(r.drift))), notes: notes };
  }

  window.HuatPerf = { history: history, stats: stats, rebalance: rebalance, allocation: allocation };
})();
