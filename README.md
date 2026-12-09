# huat.fi

The pages behind [huat.fi](https://huat.fi). A free market dashboard made of plain web pages: market panels, company research, a paper-trading desk, price chart, stock screener, economic calendar, US Treasury yield curve, bond calculator and currency board. No server, no sign-up, no ads.

## How it works

`build.py` downloads the day's data and writes the finished pages into `site/`. A job on GitHub (`.github/workflows/publish.yml`) runs it when a file changes and on a timer, and publishes the result with GitHub Pages. GitHub starts timed runs only now and then, so the same file can start the next run itself once a wait timer is set on the repository's `refresh-timer` environment (the note in that file says how).

| Page | Where the data comes from |
|---|---|
| Yield curve, bond calculator | U.S. Department of the Treasury, daily par yield curve rates |
| Currency board | European Central Bank euro reference rates, via the Frankfurter API |
| Currency cells on the Price chart page (reference rate, highs and lows, changes, dollar index) | European Central Bank euro reference rates, from the ECB's own history file; `build.py` turns it into `data/fx.json`, and cross rates, changes and the index are worked out by this site and marked so |
| Fed rate odds (home page) | Prices from Kalshi's public market-data address, read when the site is built and shown with their source and time. If they cannot be read: this site's own rougher estimate from U.S. Treasury daily bill rates and the effective federal funds rate (Federal Reserve Bank of New York) |
| Bitcoin on-chain line (Crypto tile) | Realized price, coin supply and the daily prices behind "days since the low" from Coin Metrics community data (CC BY-NC 4.0); CVDD and balanced price worked out in `build.py` with the standard formulas from those and from BGeometrics' free transfer-price series; block height for the halving estimate from mempool.space. Read a few times a day when the site is built and kept in between, not on every build |
| Trollbox chat (home page) | Messages are relayed by ntfy.sh, a free public message service, straight between visitors' browsers; nothing is stored by this site |
| Live headlines (home page) | Public posts of a few news accounts, read from Bluesky's public address by the visitor's browser; a Telegram tab with the last day's posts of a few public Telegram channels, read from their public preview pages when the site is built and kept from one build to the next; an X tab that tries a list on X with X's own embed |
| Home-page market panels (indices, sector map, movers, news, currencies, commodities, crypto), price chart, stock screener, economic calendar | TradingView's embeddable widgets (they load their own data in the visitor's browser) |
| Trade, Portfolio | Crypto and share-token prices from Kraken's public market data, read by the visitor's browser |
| Coin facts on the Price chart page (market cap, volume, supply, all-time high) | CoinGecko's free public API, read by the visitor's browser when the chart shows a coin, and credited beside the figures as CoinGecko's terms ask |
| Research, Screener, and the company cells on the Price chart page | Company figures from SEC EDGAR, collected by `refresh_research.py` |

The bond calculator does its sums in the visitor's browser.

## Build it on your own computer

```
pip install -r requirements.txt
python build.py
```

Then run `python serve.py` and open http://127.0.0.1:8790/, or double-click `preview.bat` on Windows.

Pages link to each other without `.html` (`/chart`, not `/chart.html`). GitHub Pages serves `chart.html` for `/chart` by itself; `serve.py` does the same on your own computer.

## Editing

- Page text and layout: the files in `src-beta/`, tried at /beta first; `python promote.py` then copies them to `src/`, the main site (see below). Do not edit `src/` by hand: the next promotion would overwrite it.
- Site name, currencies, maturities: the top of `build.py`.

## The beta copy

`src-beta/` is a second, separate copy of the pages, scripts and stylesheet, where new designs and features are tried first. It is built with the same data and published at [huat.fi/beta](https://huat.fi/beta/). Nothing in `src-beta/` is used by the main site, so changes there cannot break it. The beta pages ask search engines not to list them and carry a small "beta" mark that leads back to the main site.

Both wear the "huat.fi Terminal" look designed in Stitch (near-black surfaces, amber accents, sharp corners, tight gaps). The three typefaces (Instrument Sans, Red Hat Mono, Wix Madefor Display) are served by the site itself from the `fonts/` folder, under the SIL Open Font License; the licence texts are in that folder. No page contacts Google.

To move what is on beta to the main site, run `python promote.py` (`--dry-run` lists what would change). It copies all of `src-beta/` over `src/` and leaves out the three beta-only touches in `base.html`: the `noindex` line, the "beta" mark in the header and the words "Beta design" in the page foot. Everything a visitor's browser keeps (tile layout, watchlist, paper account) has the same name on both, so it carries over. The main site was first replaced by the beta copy this way on 8 December 2026; the tag `before-promotion-2026-12-08` marks the last commit before that. Deleting `src-beta/` removes the beta pages at the next build.

### The desk pages

Three pages work in the visitor's browser and need no server:

- **Trade** and **Portfolio** are a paper trading game: play money, simulated fills, no real orders, no keys, no account. The account is kept in the browser's own storage and can be saved to a file and restored. Prices are read by the browser from Kraken's public market data; stocks and funds are priced as Kraken's share tokens, which follow the share price but are not the official exchange price. Nothing of Kraken's is stored in this repository.
- **Research** shows company figures from SEC EDGAR. `refresh_research.py` collects them by hand, now and then, into `src-beta/research/` (one small file per company and `universe.json`, the list of tickers). The SEC asks for a contact line with each request; the script reads it when it runs from a file outside this repository or from the environment variable `SEC_IDENTITY`, and never writes it anywhere. `python refresh_research.py --check` checks the files that are there.

- **Price tape** (`tape.js`): TradingView's tape component under the header of every page, Markets included, with one list of names. It can be dragged sideways. A click stays in the tab. Two pages keep a click to themselves: the Chart page charts every name clicked on it, a company too (its figures then show beside the Ticker box, and its name there opens Research), and Trade loads a name the paper desk trades. On every other page the click depends on the name: a company opens Research, anything else opens its price chart. The click is read from the component's own documented `tv-link-open` event. The tape is trimmed to a slim strip, 48 px with its frame: TradingView's logo keeps its corner and the sentence the component puts under the prices is not shown. Every price gets a slot of the same fixed width (`SLOT` in `tape.js`), so the tape looks the same on every page.
- **Coin facts** (`coin.js`, drawn by `facts.js`): when the Price chart page shows a coin, a row of small cells beside the Ticker and Compare boxes gives the coin's name, rank, average price and day range, then its market cap, fully diluted value, 24-hour volume, supply, all-time high and low, and how the price has moved over a day, a week, a month and a year. On a wide screen the cells fit in one row next to the Show button; on a narrower one they take a second row, and on a phone they sit under the boxes. The chart gives up exactly the height they add. The visitor's browser reads them from CoinGecko's free public API, with no key and no account, and nothing of CoinGecko's is stored in this repository. CoinGecko's terms ask for the credit "Powered by CoinGecko" beside its data, in text of size 10 or larger: it is in the first cell, beside the price, and has to stay there. Requests are kept few, because the free service allows one network only a handful a minute and turns the rest away for about half a minute: one request when a coin is shown, which brings the coins of the price tape along, then one every two minutes while the page is in view. The answers are kept in the browser tab (`sessionStorage`), so turning pages or going back to a coin asks nothing new; when CoinGecko cannot be reached, figures up to an hour old stay on the page, marked "not refreshed", and the page asks again after a minute and then every five. The figures follow the page's Ticker box, not a name changed inside TradingView's chart, which the page cannot see. With `?mock=1` the page shows made-up figures and contacts nobody.
- **Company figures on the Price chart page** (`company.js`, drawn by `facts.js`): when the chart shows a share of a company that has a file in `research/`, the same row of cells gives the company's name, its latest fiscal year, and the eight key figures from the top of the Research page (revenue, gross margin, operating income, net margin, earnings per share, return on equity, free cash flow, debt to equity), each against the year before. Both pages draw them from one function, `keyFigures` in `page-research.js`, which the Chart page loads for that purpose, so they cannot disagree; `tests/test_company.html` compares the two pages. The company's name opens it on the Research page, and "SEC filings" opens its filings at the SEC. A name on an exchange outside the US, a fund, or a company without a file gets no cells. Nothing is asked of anybody outside the site for this. A Research button ends the row (`go` in what `company.js` hands to `HuatFacts.show`); the Research page has its own Chart button, so the two pages lead to each other.
- **Currency figures on the Price chart page** (`currency.js`, drawn by `facts.js`): when the chart shows a pair of currencies the ECB sets a rate for (`FX:EURUSD`, `OANDA:USDSGD`, a pair typed without a broker), the row of cells gives the ECB's reference rate with its day, the rate the other way round and the volatility of the last year, the highest and lowest rate of the last 52 weeks and since 1999 with the distance from each, and the change over eight periods from a day to ten years. `CNH` is shown with the ECB's rate for `CNY` and says so. `DXY` shows a dollar index worked out here by the index's public formula, marked as not the official figure. The figures are one rate a working day, not live: the first cell says "ECB rate of" for the ECB's own figure and "from ECB rates of" for one worked out here, as the ECB's terms ask. `build.py` downloads the ECB's history file a few times a day (kept in `.cache/fx.json`) and writes `data/fx.json` for both the main site and the beta copy; the visitor's browser asks nobody but this site. `tests/test_currency.html` checks the arithmetic on a made-up file and the page on the real one.
- **Watchlist**: a star on Research, on a Screener row and on Trade marks a company. The list is kept in the visitor's browser only and can be used as a Screener filter.
- **Edit layout** (Markets and the desk pages): a panel that is made wider takes the width from its neighbours in the row, so no panel drops to another row by itself. The row arithmetic is `HuatRows` at the top of `layout.js`.
- **Screener** lists every exchange-listed company that files with the SEC, one line each, from `src-beta/research/screener.json`. `python refresh_research.py --screener` builds that file from the SEC's two nightly bulk files, which are over a gigabyte each and stay in `.cache/`. Only the names tradable on the paper desk get a price; TradingView's screener is the page's second tab and is loaded only when that tab is opened.

Add `?mock=1` to a desk page's address to run it on simulated prices. The scripts are `ui.js`, `charts.js`, `market.js`, `paper.js`, `perf.js`, `layout.js` (the "Edit layout" button of the desk pages; the layout is kept in the browser), `troll.js` (the chat tab) and one `page-*.js` per page, all in `src-beta/`. Their tests are pages under `tests/`, run in a headless browser with `python tests/browser.py run`.

Nothing here is investment advice. Data can be late, revised or wrong.
