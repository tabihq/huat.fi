"""Builds the public finance dashboard as plain web pages in ./site (no server needed to host them).

    python build.py                             fetch the data and build every page
    python build.py --offline                   build again with the data saved by the last full build (no downloads)
    python build.py --offline --only trade.html rewrite just the named page(s) and the scripts and styles beside them

Only data that may be republished is used:
  - US Treasury daily par yield curve (treasury.gov, official CSV)
  - Euro reference exchange rates from the European Central Bank: via the Frankfurter API for the currency page, and from
    the ECB's own history file for the currency cells on the Price chart page (data/fx.json)
  - Monthly commodity prices from the World Bank (its "Pink Sheet"), for the commodity cells on the Price chart page
    (data/commodities.json)
  - Odds for the coming Federal Reserve decisions: prices from Kalshi's public market-data address, shown with their source
  - If those cannot be read: US Treasury daily bill rates and the effective federal funds rate (Federal Reserve Bank of
    New York) for a rougher estimate of the next decision; meeting dates from the Federal Reserve Board
The home-page market panels, charts, stock screener and economic calendar are TradingView's own embeddable
widgets (they load their data themselves, so no prices are stored or republished by this site).
The paper-trading pages read prices in the visitor's browser straight from Kraken's public market data; nothing of
Kraken's is stored here. Company figures come from SEC EDGAR (refresh_research.py).
The pages are built twice: the main site from src/ and the beta copy from src-beta/ (see promote.py).
Nothing in this folder contains personal details; keep it that way, because the whole folder is public once published.
"""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import shutil
import sys
import time
import xml.etree.ElementTree as ET
import zipfile
from datetime import date, datetime, timedelta, timezone
from html import escape
from html.parser import HTMLParser
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
SRC, OUT = HERE / "src", HERE / "site"
# A second copy of the pages, where new designs and features are tried without touching the main site. It is built
# with the same data and published under /beta; promote.py copies it over src/ when a design is ready. Delete the
# folder and the beta pages are gone at the next build.
BETA_SRC, BETA_PATH = HERE / "src-beta", "beta"
UA = {"User-Agent": "finance-dashboard-static-build/1.0 (python-requests)"}
SITE_NAME = "huat.fi"
TAB_NAME = "huat"              # what the browser tab says
ICONS = ["favicon.svg", "favicon.ico", "apple-touch-icon.png"]  # the huat kueh tab icon, drawn by make_icons.py
SITE_URL = "https://huat.fi"   # used for the "canonical" address search engines are told about

PAGES = [  # (file, nav label, page title)
    ("index.html", "Home", "Free market dashboard"),
    # the paper-trading desk: company figures, a practice order ticket, the practice portfolio
    ("research.html", "Research", "Equity research"),
    ("trade.html", "Trade", "Paper trading"),
    ("portfolio.html", "Portfolio", "Paper portfolio"),
    ("chart.html", "Price chart", "Price chart"),
    ("screener.html", "Screener", "Stock screens"),
    ("calendar.html", "Calendar", "Economic calendar"),
    ("curve.html", "Yield curve", "US Treasury yield curve"),
    ("bond.html", "Bond calc", "Bond calculator"),
    ("fx.html", "Currencies", "Currency board"),
]

# ---------------------------------------------------------------- yield curve (US Treasury)
TREASURY = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{y}/all"
            "?type=daily_treasury_yield_curve&field_tdr_date_value={y}&page&_format=csv")
MATURITIES = [("1M", "1 Mo", 1 / 12), ("3M", "3 Mo", 0.25), ("6M", "6 Mo", 0.5), ("1Y", "1 Yr", 1), ("2Y", "2 Yr", 2), ("3Y", "3 Yr", 3),
              ("5Y", "5 Yr", 5), ("7Y", "7 Yr", 7), ("10Y", "10 Yr", 10), ("20Y", "20 Yr", 20), ("30Y", "30 Yr", 30)]
LABELS = [m[0] for m in MATURITIES]
COLORS = {"today": "#338ced", "month": "#e76624", "year": "#00a888"}
INVERTED, SURFACE, INK, INK2, GRID, AXIS = "#dc3c3d", "#151b23", "#dce3ea", "#8a96a5", "#262e3a", "#3a4452"


def treasury_rows() -> list[tuple[date, list[float]]]:
    """Every complete daily curve for this year and last, oldest first."""
    rows = []
    for y in (date.today().year - 1, date.today().year):
        r = requests.get(TREASURY.format(y=y), headers=UA, timeout=60)
        r.raise_for_status()
        for rec in csv.DictReader(io.StringIO(r.text)):
            try:
                rows.append((datetime.strptime(rec["Date"], "%m/%d/%Y").date(), [float(rec[col]) for _, col, _ in MATURITIES]))
            except (KeyError, ValueError):
                continue  # a day with a missing maturity
    if not rows:
        raise RuntimeError("US Treasury returned no yield-curve rows")
    return sorted(rows)


def months_back(d: date, n: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 - n, 12)
    last = (date(y + (m == 11), (m + 1) % 12 + 1, 1) - timedelta(days=1)).day
    return date(y, m + 1, min(d.day, last))


def build_curve() -> dict:
    rows = treasury_rows()
    latest = rows[-1][0]
    pick = lambda target: [r for r in rows if r[0] <= target][-1] if any(r[0] <= target for r in rows) else rows[0]
    chosen = [("today", "Latest", rows[-1]), ("month", "A month ago", pick(months_back(latest, 1))), ("year", "A year ago", pick(months_back(latest, 12)))]
    curves = [{"key": k, "name": n, "date": r[0].strftime("%d %b %Y"), "yields": [round(v, 2) for v in r[1]]} for k, n, r in chosen]
    t = curves[0]["yields"]
    runs, run = [], []
    for i in range(len(t) - 1):
        if t[i + 1] < t[i] - 0.005:
            if run and i == run[-1] + 1:
                run.append(i)
            else:
                run = [i]
                runs.append(run)
    sp = lambda a, b: round(t[LABELS.index(a)] - t[LABELS.index(b)], 2)
    return {"labels": LABELS, "years": [m[2] for m in MATURITIES], "curves": curves,
            "inverted_runs": [{"from": LABELS[r[0]], "to": LABELS[r[-1] + 1], "drop": round(t[r[0]] - t[r[-1] + 1], 2)} for r in runs],
            "spreads": [("10-year minus 2-year", sp("10Y", "2Y")), ("10-year minus 3-month", sp("10Y", "3M")), ("30-year minus 5-year", sp("30Y", "5Y"))]}


def curve_summary(d: dict) -> str:
    if not d["inverted_runs"]:
        return "The curve slopes upward the whole way: longer loans pay more, which is the normal shape."
    parts = [f"{r['from']} to {r['to']} (yield falls {r['drop']:.2f} points)" for r in d["inverted_runs"]]
    return "Upside down between " + "; ".join(parts) + ". There, lending for longer pays less than lending for shorter."


def curve_chart(d: dict) -> str:
    W, H, ml, mr, mt, mb = 1000, 430, 46, 132, 22, 44
    n = len(d["labels"])
    allv = [v for c in d["curves"] for v in c["yields"]]
    lo, hi = min(allv), max(allv)
    pad = max((hi - lo) * 0.12, 0.1)
    lo, hi = lo - pad, hi + pad
    step = 0.25 if hi - lo <= 2 else 0.5 if hi - lo <= 4 else 1.0
    x = lambda i: ml + i * (W - ml - mr) / (n - 1)
    y = lambda v: mt + (hi - v) * (H - mt - mb) / (hi - lo)
    s = [f'<svg viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="US Treasury yield curve: latest, a month ago, a year ago" '
         f'style="display:block;background:{SURFACE};border-radius:6px;font:12px \'Segoe UI\',system-ui,sans-serif">']
    tick = (int(lo / step) + 1) * step
    while tick < hi:
        s.append(f'<line x1="{ml}" x2="{W - mr}" y1="{y(tick):.1f}" y2="{y(tick):.1f}" stroke="{GRID}" stroke-width="1"/>'
                 f'<text x="{ml - 8}" y="{y(tick) + 4:.1f}" fill="{INK2}" text-anchor="end">{tick:.2f}%</text>')
        tick += step
    s.append(f'<line x1="{ml}" x2="{W - mr}" y1="{H - mb}" y2="{H - mb}" stroke="{AXIS}"/>')
    for i, lab in enumerate(d["labels"]):
        s.append(f'<text x="{x(i):.1f}" y="{H - mb + 18}" fill="{INK2}" text-anchor="middle">{lab}</text>')
    s.append(f'<text x="{(ml + W - mr) / 2:.0f}" y="{H - 6}" fill="{INK2}" text-anchor="middle">Time until the loan is repaid</text>')
    today = d["curves"][0]["yields"]
    for run in d["inverted_runs"]:
        a, b = d["labels"].index(run["from"]), d["labels"].index(run["to"])
        pts = " ".join(f"{x(i):.1f},{y(today[i]):.1f}" for i in range(a, b + 1))
        s.append(f'<polyline points="{pts}" fill="none" stroke="{INVERTED}" stroke-opacity=".38" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>')
        top = min(y(today[i]) for i in range(a, b + 1))
        s.append(f'<text x="{(x(a) + x(b)) / 2:.1f}" y="{top - 14:.1f}" fill="{INK}" text-anchor="middle" font-weight="600">▼ upside down</text>')
    for c in reversed(d["curves"]):
        col, main = COLORS[c["key"]], c["key"] == "today"
        pts = " ".join(f"{x(i):.1f},{y(v):.1f}" for i, v in enumerate(c["yields"]))
        dash = ' stroke-dasharray="6 4"' if c["key"] == "year" else ""
        s.append(f'<polyline points="{pts}" fill="none" stroke="{col}" stroke-width="{2.5 if main else 2}"{dash} stroke-linejoin="round" stroke-linecap="round"/>')
        if main:
            s += [f'<circle cx="{x(i):.1f}" cy="{y(v):.1f}" r="4.5" fill="{col}" stroke="{SURFACE}" stroke-width="2"/>' for i, v in enumerate(c["yields"])]
    ends, ys = sorted(d["curves"], key=lambda c: -c["yields"][-1]), []
    for c in ends:
        yy = y(c["yields"][-1])
        if ys and yy - ys[-1] < 30:
            yy = ys[-1] + 30
        ys.append(yy)
    for c, yy in zip(ends, ys):
        xx = W - mr + 12
        s.append(f'<line x1="{xx}" x2="{xx + 14}" y1="{yy - 4:.1f}" y2="{yy - 4:.1f}" stroke="{COLORS[c["key"]]}" stroke-width="3"/>'
                 f'<text x="{xx + 20}" y="{yy:.1f}" fill="{INK}" font-weight="{600 if c["key"] == "today" else 400}">{c["name"]}</text>'
                 f'<text x="{xx + 20}" y="{yy + 14:.1f}" fill="{INK2}" font-size="11">{c["date"]} · {c["yields"][-1]:.2f}%</text>')
    w = (W - ml - mr) / (n - 1)
    for i in range(n):
        s.append(f'<rect class="yc-hit" data-i="{i}" x="{x(i) - w / 2:.1f}" y="{mt}" width="{w:.1f}" height="{H - mt - mb}" fill="transparent"/>')
    s.append(f'<line id="yc-cross" y1="{mt}" y2="{H - mb}" stroke="{INK2}" stroke-dasharray="3 3" visibility="hidden"/></svg>')
    data = json.dumps({"labels": d["labels"], "curves": [{"name": c["name"], "date": c["date"], "yields": c["yields"], "color": COLORS[c["key"]]} for c in d["curves"]],
                       "x": [round(x(i), 1) for i in range(n)]})
    s.append(f'''<div id="yc-tip" style="position:absolute;display:none;pointer-events:none;background:#0d1117;border:1px solid {AXIS};border-radius:5px;padding:7px 10px;font-size:12px;color:{INK};white-space:nowrap;z-index:5"></div>
<script>(function(){{const D={data},tip=document.getElementById('yc-tip'),cross=document.getElementById('yc-cross'),wrap=tip.parentElement;wrap.style.position='relative';
document.querySelectorAll('.yc-hit').forEach(r=>{{r.addEventListener('mousemove',e=>{{const i=+r.dataset.i,b=wrap.getBoundingClientRect();
cross.setAttribute('x1',D.x[i]);cross.setAttribute('x2',D.x[i]);cross.setAttribute('visibility','visible');
tip.innerHTML='<b>'+D.labels[i]+' Treasury</b>'+D.curves.map(c=>'<div><span style="display:inline-block;width:10px;height:3px;vertical-align:middle;margin-right:6px;background:'+c.color+'"></span>'+c.name+' <span style="color:{INK2}">('+c.date+')</span>: <b>'+c.yields[i].toFixed(2)+'%</b></div>').join('');
tip.style.display='block';let left=e.clientX-b.left+14;if(left+tip.offsetWidth>b.width)left=e.clientX-b.left-tip.offsetWidth-14;tip.style.left=left+'px';tip.style.top=(e.clientY-b.top+12)+'px';}});
r.addEventListener('mouseleave',()=>{{tip.style.display='none';cross.setAttribute('visibility','hidden');}});}});}})();</script>''')
    return "".join(s)


def curve_table(d: dict) -> str:
    t, m, yr = (c["yields"] for c in d["curves"])
    head = "<tr><th class='l'>Maturity</th>" + "".join(f"<th>{lab}</th>" for lab in d["labels"]) + "</tr>"
    row = lambda name, vals, f: f"<tr><td class='l'>{escape(name)}</td>" + "".join(f"<td>{f(v)}</td>" for v in vals) + "</tr>"
    return ("<table>" + head + "".join(row(f"{c['name']} ({c['date']})", c["yields"], lambda v: f"{v:.2f}%") for c in d["curves"])
            + row("Change over a month", [a - b for a, b in zip(t, m)], lambda v: f"{v:+.2f}")
            + row("Change over a year", [a - b for a, b in zip(t, yr)], lambda v: f"{v:+.2f}") + "</table>")


# ---------------------------------------------------------------- currencies (ECB reference rates via Frankfurter)
FX_API = "https://api.frankfurter.dev/v1"
CURRENCIES = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "SGD", "CNY", "HKD"]


def spark(values: list[float], w: int = 110, h: int = 30) -> str:
    lo, hi = min(values), max(values)
    span = (hi - lo) or 1
    pts = [(2 + i * (w - 4) / max(len(values) - 1, 1), 3 + (hi - v) * (h - 6) / span) for i, v in enumerate(values)]
    line = " ".join(f"{px:.1f},{py:.1f}" for px, py in pts)
    return (f'<svg viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="one-month trend"><polyline points="{line}" fill="none" stroke="#338ced" stroke-width="2" '
            f'stroke-linejoin="round" stroke-linecap="round"/><circle cx="{pts[-1][0]:.1f}" cy="{pts[-1][1]:.1f}" r="3" fill="#338ced" stroke="#151b23" stroke-width="1.5"/></svg>')


def build_fx() -> str:
    start = date.today() - timedelta(days=37)
    names = requests.get(f"{FX_API}/currencies", headers=UA, timeout=30).json()
    boards = []
    for base in ("USD", "EUR"):
        syms = [c for c in CURRENCIES if c != base]
        r = requests.get(f"{FX_API}/{start.isoformat()}..", params={"base": base, "symbols": ",".join(syms)}, headers=UA, timeout=30)
        r.raise_for_status()
        data = r.json()["rates"]
        days = sorted(data)
        latest = days[-1]
        target = (date.fromisoformat(latest) - timedelta(days=30)).isoformat()
        ref = max([d for d in days if d <= target] or [days[0]])
        window = [d for d in days if d >= ref]
        body = []
        for c in syms:
            vals = [data[d][c] for d in window if c in data[d]]
            now, then = data[latest][c], data[ref][c]
            chg = (now / then - 1) * 100
            dg = 2 if now >= 20 else 4
            body.append(f"<tr><td class='l'><b>{c}</b> <span class='dim'>{escape(names.get(c, ''))}</span></td><td>{now:,.{dg}f}</td>"
                        f"<td class='{'up' if chg > 0 else 'down'}'>{chg:+.2f}%</td><td class='c'>{spark(vals)}</td></tr>")
        fmt = lambda iso: date.fromisoformat(iso).strftime("%d %b %Y")
        boards.append(f"<div class='panel'><h2 style='margin-top:0'>1 {base} buys…</h2><div class='scrollx'><table><tr><th class='l'>Currency</th><th>Rate</th>"
                      f"<th>1 month</th><th class='c'>Trend</th></tr>{''.join(body)}</table></div>"
                      f"<p class='note'>Rates for {fmt(latest)}, compared with {fmt(ref)}. A rising number means the {base} buys more, i.e. the other currency got weaker.</p></div>")
    return "".join(boards)


# ---------------------------------------------------------------- Fed rate estimate (US Treasury bills + New York Fed)
# The usual "Fed odds" come from futures prices, which may not be republished. This is a rougher estimate from data that may:
# a Treasury bill that is repaid after the next Fed decision pays a yield that blends today's overnight rate (until the
# decision) with the rate traders expect afterwards, so the expected rate after the decision can be worked back out of it.
# Tested against the 15 decisions of 2025 and 2026 it usually pointed the right way, but it was often a quarter of a
# move or more away from what happened, so the page shows it as a coarse reading, never as an exact figure.
BILLS = TREASURY.replace("daily_treasury_yield_curve", "daily_treasury_bill_rates")
EFFR_API = "https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json"
# The day the Fed announces each rate decision (second day of the meeting), from
# https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm. Add the next year when the Fed publishes it.
FED_DECISIONS = [date(*d) for d in [
    (2025, 1, 29), (2025, 3, 19), (2025, 5, 7), (2025, 6, 18), (2025, 7, 30), (2025, 9, 17), (2025, 10, 29), (2025, 12, 10),
    (2026, 1, 28), (2026, 3, 18), (2026, 4, 29), (2026, 6, 17), (2026, 7, 29), (2026, 9, 16), (2026, 10, 28), (2026, 12, 9),
    (2027, 1, 27), (2027, 3, 17), (2027, 4, 28), (2027, 6, 9), (2027, 7, 28), (2027, 9, 15), (2027, 10, 27), (2027, 11, 17),
    (2028, 1, 26)]]
BILL_TENORS = [(28, "4 WEEKS"), (42, "6 WEEKS"), (56, "8 WEEKS"), (91, "13 WEEKS"), (119, "17 WEEKS")]
CME_FEDWATCH = "https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html"


def bill_yield(row: dict, weeks: str, days: int) -> float | None:
    """A bill's yield on the same footing as the overnight rate (simple interest, 360-day year), from its quoted discount."""
    try:
        disc = float(row[f"{weeks} BANK DISCOUNT"])
    except (KeyError, ValueError):
        return None
    return disc / (1 - disc / 100 * days / 360)


def fed_data() -> dict:
    today = date.today()
    bills = {}
    for y in (today.year - 1, today.year):
        r = requests.get(BILLS.format(y=y), headers=UA, timeout=60)
        r.raise_for_status()
        for rec in csv.DictReader(io.StringIO(r.text)):
            try:
                bills[datetime.strptime(rec["Date"], "%m/%d/%Y").date()] = rec
            except (KeyError, ValueError):
                continue
    r = requests.get(EFFR_API, params={"startDate": (today - timedelta(days=500)).isoformat(), "endDate": today.isoformat()}, headers=UA, timeout=60)
    r.raise_for_status()
    effr = {date.fromisoformat(x["effectiveDate"]): x for x in r.json()["refRates"] if x.get("percentRate") is not None}
    if not bills or not effr:
        raise RuntimeError("no Treasury bill rates or no overnight rate")
    return {"bills": bills, "effr": effr}


def fed_estimate(data: dict, now: datetime) -> dict:
    bills, effr = data["bills"], data["effr"]
    day = max(bills)                                   # latest day of Treasury bill rates
    rate_day = max(d for d in effr if d <= day)        # latest overnight rate on or before it
    now_rate, rec = effr[rate_day]["percentRate"], effr[rate_day]
    announced = lambda m: datetime(m.year, m.month, m.day, 19, tzinfo=timezone.utc)   # decisions come out at 14:00 New York time
    ahead = [m for m in FED_DECISIONS if announced(m) > now and m >= day]
    past = [m for m in FED_DECISIONS if m not in ahead]
    out = {"day": day, "rate": now_rate, "low": rec.get("targetRateFrom"), "high": rec.get("targetRateTo"),
           "next": ahead[0] if ahead else None, "moves": None, "waiting": None, "path": []}
    # Just after a decision the published overnight rate is still the old one for about two days; an estimate made then would be wrong.
    if past and max(effr) <= past[-1]:
        out["waiting"] = past[-1]
        return out
    # How far bills normally sit from the overnight rate: the middle value over the last 60 days on which the 4-week bill
    # was repaid before any decision could change the rate.
    gaps = []
    for d in sorted((d for d in bills if d < day and d in effr), reverse=True):
        if any(d < m + timedelta(days=1) <= d + timedelta(days=29) for m in FED_DECISIONS):
            continue
        y = bill_yield(bills[d], "4 WEEKS", 28)
        if y is not None:
            gaps.append(y - effr[d]["percentRate"])
        if len(gaps) == 60:
            break
    gap = sorted(gaps)[len(gaps) // 2] if gaps else 0.0
    if out["next"]:
        before = (out["next"] - day).days              # days of the bill's life spent at today's rate
        for days, weeks in BILL_TENORS:
            y = bill_yield(bills[day], weeks, days)
            if y is None or days - before < 14:
                continue
            after = (y * days - (now_rate + gap) * before) / (days - before) - gap
            out["moves"] = (after - now_rate) / 0.25   # +1 = one full quarter-point rise expected, -1 = one full cut
            break
    # Further out: the average overnight rate that each stretch of the next year's bills implies.
    grow = {}
    for days, weeks in [(91, "13 WEEKS"), (182, "26 WEEKS"), (364, "52 WEEKS")]:
        y = bill_yield(bills[day], weeks, days)
        if y is not None:
            grow[days] = 1 + y / 100 * days / 360      # what 1 dollar becomes by the time the bill is repaid
    spans = [("Next 3 months", 0, 91), ("3 to 6 months ahead", 91, 182), ("6 to 12 months ahead", 182, 364)]
    for name, a, b in spans:
        if b in grow and (a == 0 or a in grow):
            avg = ((grow[b] / grow.get(a, 1.0)) ** (1 / (b - a)) - 1) * 360 * 100 - gap
            out["path"].append((name, avg, avg - now_rate))
    return out


def fed_tile(e: dict | None) -> str:
    """The body of the home page's Fed tile."""
    link = f'<a href="{CME_FEDWATCH}" rel="noopener" target="_blank">CME FedWatch</a>'
    if e is None:
        return f'<p class="note">The estimate could not be worked out today. For the odds from futures prices see {link}.</p>'
    long = lambda d: f"{d.strftime('%a')} {d.day} {d.strftime('%b %Y')}"
    rng = f" (target range {e['low']:.2f}% to {e['high']:.2f}%)" if e["low"] is not None and e["high"] is not None else ""
    s = []
    if e["waiting"]:
        s.append(f'<div class="fed-k">Last decision · {long(e["waiting"])}</div><div class="fed-call">Updating</div>'
                 f'<p class="fed-sub">The estimate for the next decision comes back once the first overnight rate after this decision is published, about two days later.</p>')
    elif e["next"] is None or e["moves"] is None:
        s.append('<div class="fed-call">No estimate</div><p class="fed-sub">The next decision date is not in this site\'s list yet.</p>')
    else:
        x = e["moves"]
        way = "rise" if x > 0 else "cut"
        call = ("Rise expected" if x >= 0.75 else "Rise possible" if x >= 0.35 else "Cut expected" if x <= -0.75
                else "Cut possible" if x <= -0.35 else "No change expected")
        pct = int(round(min(abs(x), 1) * 10)) * 10
        if abs(x) < 0.15:
            sub = "Treasury bills price in almost no chance of a change."
        else:
            sub = f"Rough odds of a quarter-point {way}: about {pct}%."
            if abs(x) > 1.3:
                sub += f" Bills price in more than one quarter point, so a bigger {way} is possible."
        mark = 50 + max(-1.25, min(1.25, x)) * 40
        s.append(f'<div class="fed-k">Next decision · {long(e["next"])}</div><div class="fed-call">{call}</div><p class="fed-sub">{sub}</p>'
                 f'<div class="fed-meter" role="img" aria-label="{call}"><i style="left:{mark:.0f}%"></i></div>'
                 f'<div class="fed-scale"><span>Cut</span><span>No change</span><span>Rise</span></div>')
    rows = f'<tr><td class="l">Overnight rate now</td><td>{e["rate"]:.2f}%</td><td></td></tr>'
    for name, avg, diff in ([] if e["waiting"] else e["path"]):
        rows += f'<tr><td class="l">{name}</td><td>{avg:.2f}%</td><td class="{"mid" if abs(diff) >= 0.125 else "dim"}">{diff / 0.25:+.1f}</td></tr>'
    s.append(f'<table class="hours"><tr><th class="l">Rate that bills imply</th><th>Average</th><th>Quarter-point moves</th></tr>{rows}</table>')
    s.append(f'<p class="note">This site\'s own estimate from US Treasury bill yields of {long(e["day"])}{rng}. It is a rough guide: tested on the 2025 and 2026 decisions '
             f'it usually pointed the right way but was often 25 points or more out, and longer bills pay a little extra that makes later rises look larger. '
             f'For the odds from futures prices see {link}.</p>'
             f'<p class="note">The effective federal funds rate (EFFR) is subject to the Terms of Use posted at newyorkfed.org. The New York Fed is not responsible for '
             f'publication of the EFFR by {SITE_NAME}, does not sanction or endorse any particular republication, and has no liability for your use.</p>')
    return "".join(s)


# The odds themselves: prices on Kalshi, a US prediction market with one contract per possible outcome of each Fed decision.
# Its public market-data address needs no key. It refuses requests that come from another website's page, so the prices
# are read here, when the site is built, and shown with the time they were read.
KALSHI = "https://api.elections.kalshi.com/trade-api/v2/events"
KALSHI_OUTCOMES = {"C26": "cut", "C25": "cut", "H0": "hold", "H25": "rise", "H26": "rise"}
KALSHI_NAMES = {"C26": "Bigger cut", "C25": "Quarter-point cut", "H0": "No change", "H25": "Quarter-point rise", "H26": "Bigger rise"}


def kalshi_odds(now: datetime) -> list[dict]:
    """The coming Fed decisions, soonest first: [{"day": date, "shares": {"C25": 0.01, ...}, "cut": .., "hold": .., "rise": ..}]."""
    r = requests.get(KALSHI, params={"series_ticker": "KXFEDDECISION", "status": "open", "with_nested_markets": "true", "limit": 40}, headers=UA, timeout=45)
    r.raise_for_status()
    out = []
    for ev in r.json().get("events", []):
        try:
            when = datetime.fromisoformat(ev["strike_date"].replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        if when <= now:
            continue
        prices = {}
        for m in ev.get("markets", []):
            code = m.get("ticker", "").rsplit("-", 1)[-1]
            if code not in KALSHI_OUTCOMES:
                continue
            try:
                bid, ask, last = (float(m.get(k) or 0) for k in ("yes_bid_dollars", "yes_ask_dollars", "last_price_dollars"))
            except ValueError:
                continue
            # Halfway between what buyers offer and sellers ask; if those are far apart, the last traded price is the better guide.
            prices[code] = (bid + ask) / 2 if 0 < ask and ask - bid <= 0.10 else last
        total = sum(prices.values())
        if len(prices) < 3 or not 0.5 <= total <= 1.5:
            continue   # a market that is missing outcomes, or whose prices are far from adding up to 100%, cannot be read as odds
        shares = {k: v / total for k, v in prices.items()}
        row = {"day": when.date(), "shares": shares}
        for side in ("cut", "hold", "rise"):
            row[side] = sum(v for k, v in shares.items() if KALSHI_OUTCOMES[k] == side)
        out.append(row)
    if not out:
        raise RuntimeError("Kalshi returned no usable Fed decision markets")
    return sorted(out, key=lambda r: r["day"])


def kalshi_tile(rows: list[dict], now: datetime) -> str:
    long = lambda d: f"{d.strftime('%a')} {d.day} {d.strftime('%b %Y')}"
    pc = lambda v: "under 1%" if 0 < v < 0.005 else f"{v * 100:.0f}%"
    first = rows[0]
    top = max(first["shares"], key=first["shares"].get)
    bar = "".join(f'<i class="{side}" style="width:{first[side] * 100:.1f}%"></i>' for side in ("cut", "hold", "rise"))
    s = [f'<div class="fed-k">Next decision · {long(first["day"])}</div>'
         f'<div class="fed-call">{KALSHI_NAMES[top]} <span>{pc(first["shares"][top])}</span></div>'
         f'<div class="fed-bar" role="img" aria-label="Cut {pc(first["cut"])}, no change {pc(first["hold"])}, rise {pc(first["rise"])}">{bar}</div>'
         f'<div class="fed-scale"><span class="cut">Cut {pc(first["cut"])}</span><span>No change {pc(first["hold"])}</span><span class="rise">Rise {pc(first["rise"])}</span></div>']
    body = ""
    for r in rows[:6]:
        best = max(("cut", "hold", "rise"), key=lambda k: r[k])
        cell = lambda k: f'<td class="{k if k != "hold" else ""}{" best" if k == best else ""}">{pc(r[k])}</td>'
        body += f'<tr><td class="l">{r["day"].day} {r["day"].strftime("%b %Y")}</td>{cell("cut")}{cell("hold")}{cell("rise")}</tr>'
    s.append(f'<table class="hours"><tr><th class="l">Decision</th><th>Cut</th><th>No change</th><th>Rise</th></tr>{body}</table>')
    s.append(f'<p class="note">Prices on Kalshi, a prediction market, read <time data-local datetime="{now.strftime("%Y-%m-%dT%H:%M:%SZ")}">{now.strftime("%d %b %H:%M UTC")}</time>. '
             f'A contract that costs 96 cents and pays 1 dollar is read as a 96% chance. Each row is the odds for that one decision, not the total change by then. '
             f'These are traders\' bets, not a forecast by this site and not advice. Kalshi is not open to people in every country.</p>')
    return "".join(s)


def build_fed(now: datetime) -> tuple[str, str]:
    """(label, tile body). Never stops the build: Kalshi's odds if they can be read, else the Treasury-bill estimate,
    else a line saying neither worked; the rest of the site is published either way."""
    try:
        rows = kalshi_odds(now)
        print(f"Fed tile: Kalshi odds for {len(rows)} decisions, next {rows[0]['day']}")
        return "Kalshi odds", kalshi_tile(rows, now)
    except Exception as err:   # noqa: BLE001 - any failure here must not take the whole site down
        print(f"Fed tile: Kalshi odds skipped ({err}); using the Treasury-bill estimate", file=sys.stderr)
    try:
        est = fed_estimate(fed_data(), now)
    except Exception as err:   # noqa: BLE001
        print(f"Fed tile: Treasury-bill estimate skipped too ({err})", file=sys.stderr)
        est = None
    return "Estimate", fed_tile(est)


# ---------------------------------------------------------------- headlines from Telegram
# Public Telegram channels have a web preview (t.me/s/<channel>) that anyone can open without an account. Browsers are
# not allowed to load it from another site's page, so the posts are read here, when the site is built, and written
# into the home page with a link back to each post. To change the channels, edit this list.
#
# A preview page shows a channel's 20 newest posts, and a busy channel posts more than that between two builds. So
# each build reads on, page by page, until it meets what an earlier build already collected (kept in
# .cache/telegram.json, which GitHub carries from one run to the next), and the home page gets the last day's posts
# instead of only the newest handful.
TELEGRAM = [  # (channel name in its t.me address, name shown)
    ("financialjuice", "FinancialJuice"),        # the channel FinancialJuice itself runs
    ("WatcherGuru", "Watcher Guru"),             # carries Telegram's verified mark
    ("unfolded", "unfolded."),                   # run by @cryptounfolded on X (the channel links to that account)
    ("walter_bloomberg", "Walter Bloomberg"),    # small channel in the style of @DeItaone on X; not confirmed to be his
]
# Checked and left out: "PolymarketIntel" and "KalshiPolitics" on Telegram are not the X accounts of those names (the
# first posts crypto scams). Look at a channel's recent posts before adding it here: anyone can take any name.
TG_CACHE = HERE / ".cache" / "telegram.json"
TG_KEEP = timedelta(hours=24)   # how far back the Telegram tab reaches
TG_MAX = 300                    # and never more posts than this, so the home page stays light
TG_PAGES = 12                   # catching up after a long gap: at most this many older pages per channel in one build
TG_MEDIA = {                    # a post without words is still listed, as "(picture)" and so on
    "tgme_widget_message_photo_wrap": "picture", "tgme_widget_message_video_player": "video",
    "tgme_widget_message_roundvideo_player": "video", "tgme_widget_message_poll": "poll",
    "tgme_widget_message_document_wrap": "file", "tgme_widget_message_voice": "voice message",
    "tgme_widget_message_sticker_wrap": "sticker",
}
TG_URL = re.compile(r"https://t\.me/[A-Za-z0-9_]+/\d+")


class TelegramPreview(HTMLParser):
    """Pulls (post address, time, text, kind of attachment) out of a channel's preview page."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.posts, self.cur, self.depth = [], None, 0   # depth > 0 while inside the text of a post

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class") or ""
        if tag == "div" and a.get("data-post"):
            self.cur = {"post": a["data-post"], "text": [], "time": None, "kind": None}
            self.posts.append(self.cur)
        elif self.cur is None:
            return
        elif self.depth:
            if tag == "div":
                self.depth += 1
            elif tag == "br":
                self.cur["text"].append(" ")
        elif tag == "div" and "js-message_text" in cls.split():
            self.depth = 1
            self.cur["text"] = []   # a post that quotes another carries two text blocks; the last one is its own
        elif tag == "time" and a.get("datetime") and self.cur["time"] is None:
            self.cur["time"] = a["datetime"]
        elif self.cur["kind"] is None:
            self.cur["kind"] = next((TG_MEDIA[c] for c in cls.split() if c in TG_MEDIA), None)

    def handle_endtag(self, tag):
        if self.depth and tag == "div":
            self.depth -= 1

    def handle_data(self, data):
        if self.depth and self.cur is not None:
            self.cur["text"].append(data)


def _post_number(url: str) -> int:
    return int(url.rsplit("/", 1)[1])


def _telegram_page(channel: str, name: str, before: int | None = None) -> tuple[list[dict], int | None]:
    """One page of a channel's preview: its 20 newest posts, or the 20 before post number `before`. Returns the rows
    for the home page and the lowest post number on the page (None when the page holds no posts)."""
    r = requests.get(f"https://t.me/s/{channel}", params={"before": before} if before else None, headers=UA, timeout=45, allow_redirects=False)
    r.raise_for_status()
    if r.status_code != 200:
        raise RuntimeError(f"no public preview (HTTP {r.status_code})")
    page = TelegramPreview()
    page.feed(r.text)
    rows, numbers = [], []
    for post in page.posts:
        m = re.fullmatch(r"[A-Za-z0-9_]+/(\d+)", post["post"])
        if not m:
            continue
        numbers.append(int(m.group(1)))
        text = re.sub(r"\s+", " ", "".join(post["text"])).strip() or (f"({post['kind']})" if post["kind"] else "")
        if not text or not post["time"]:
            continue
        try:
            when = datetime.fromisoformat(post["time"])
        except ValueError:
            continue
        if len(text) > 420:
            text = text[:420].rsplit(" ", 1)[0] + "…"
        rows.append({"t": int(when.timestamp() * 1000), "text": text, "name": name, "url": "https://t.me/" + post["post"]})
    return rows, (min(numbers) if numbers else None)


def telegram_posts(now: datetime) -> tuple[list[dict], bool]:
    """The last day's posts of every channel in TELEGRAM, newest first, and whether the list differs from the one the
    last build kept. A channel that cannot be read keeps the posts collected earlier."""
    names = {name for _, name in TELEGRAM}
    try:   # what earlier builds collected; anything that does not look like one of our own rows is left behind
        saved = json.loads(TG_CACHE.read_text(encoding="utf-8"))
        old = [{"t": r["t"], "text": r["text"], "name": r["name"], "url": r["url"]} for r in saved["rows"]
               if isinstance(r, dict) and isinstance(r.get("t"), int) and isinstance(r.get("text"), str)
               and r.get("name") in names and isinstance(r.get("url"), str) and TG_URL.fullmatch(r["url"])]
        seen = {k: v for k, v in saved["seen"].items() if isinstance(k, str) and isinstance(v, int)}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        old, seen = [], {}
    rows, seen_before = {r["url"]: r for r in old}, dict(seen)
    cutoff = int((now - TG_KEEP).timestamp() * 1000)
    for channel, name in TELEGRAM:
        last, before, got, lowest_read = seen.get(channel), None, [], None   # last: the highest post number read so far
        for _ in range(TG_PAGES + 1):
            try:
                page, lowest = _telegram_page(channel, name, before)
            except Exception as err:   # noqa: BLE001 - one channel failing must not take the site down
                print(f"Telegram: {channel} {'skipped' if before is None else 'not read further back'} ({err})", file=sys.stderr)
                break
            got += page
            if lowest is None:
                break
            lowest_read = lowest
            if (last is not None and lowest <= last + 1) or (page and min(r["t"] for r in page) < cutoff):
                break   # met what an earlier build has, or gone back a full day
            before = lowest
            time.sleep(0.5)   # a short pause between pages: this is someone else's server
        else:
            print(f"Telegram: {channel} has more new posts than {TG_PAGES + 1} pages hold; the oldest of them are left out", file=sys.stderr)
        if lowest_read is None:
            continue
        # A post in the stretch just read that is no longer on the channel was deleted there: it goes here too.
        fresh, channels = {r["url"] for r in got}, {r["url"].rsplit("/", 1)[0] for r in got}
        for url in [u for u in rows if u.rsplit("/", 1)[0] in channels and _post_number(u) >= lowest_read and u not in fresh]:
            del rows[url]
        rows.update((r["url"], r) for r in got)
        if got:
            seen[channel] = max(seen.get(channel, 0), max(_post_number(r["url"]) for r in got))
    out = sorted((r for r in rows.values() if r["t"] >= cutoff), key=lambda r: (-r["t"], r["url"]))[:TG_MAX]
    changed = out != old or seen != seen_before
    if changed:
        TG_CACHE.parent.mkdir(exist_ok=True)
        TG_CACHE.write_text(json.dumps({"saved": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "seen": seen, "rows": out}, ensure_ascii=False), encoding="utf-8")
    print(f"Telegram: {len(out)} posts of the last {int(TG_KEEP.total_seconds() // 3600)} hours from {len({x['name'] for x in out})} of {len(TELEGRAM)} channels")
    return out, changed


# ---------------------------------------------------------------- Bitcoin on-chain line (foot of the Crypto tile)
# Realized price, CVDD, balanced price, days since the low and the next halving. These move once a day at most, and
# BGeometrics allows 10 requests an hour and 15 a day, so the figures are kept in a small file between builds
# (.cache/onchain.json; GitHub carries it from one run to the next) and fetched again only when it has gone stale.
#
# CVDD and balanced price are worked out here with the usual formulas, from one running total:
#     total    = sum over every day so far of (coin-days destroyed that day x that day's price)
#     transfer price = total / (days since the first block x coins in circulation)
#     CVDD           = total / (days since the first block x 6,000,000)     (Willy Woo's definition)
#     balanced price = realized price - transfer price                      (David Puell's definition)
# BGeometrics' series named "cvdd" is in fact the transfer price: multiplied back by days and supply it matches the
# sum of its own coin-days-destroyed series times price to within 0.2% (checked over Dec 2022 to Dec 2026). So the
# CVDD shown is that series x supply / 6,000,000. BGeometrics' own "balanced-price" series follows another recipe
# and comes out far lower than the widely quoted one, so it is not used.
BG_API = "https://bitcoin-data.com/v1"                  # BGeometrics: transfer price (their "cvdd" series)
CVDD_DIVISOR = 6_000_000
CM_API = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"   # Coin Metrics community data (CC BY-NC 4.0)
CHAIN_APIS = ["https://mempool.space/api", "https://blockstream.info/api"]   # block height; the second is the stand-in
ONCHAIN_CACHE = HERE / ".cache" / "onchain.json"
ONCHAIN_FRESH = timedelta(hours=6)    # 4 refreshes a day x 1 BGeometrics request, well inside its daily limit
ONCHAIN_RETRY = timedelta(hours=1)    # after a failed part, wait this long before asking again
HALVING_EVERY = 210_000               # blocks between halvings


def _bg_last(path: str, field: str) -> dict:
    r = requests.get(f"{BG_API}/{path}/last", headers=UA, timeout=45)
    r.raise_for_status()
    j = r.json()
    return {"v": float(j[field]), "d": j["d"]}


def _coinmetrics() -> dict:
    """Daily closes since 2020: the realized price (price divided by the market-value-to-realized-value ratio),
    the highest close (every all-time high so far falls in this span) and the lowest close since it."""
    r = requests.get(CM_API, params={"assets": "btc", "metrics": "PriceUSD,CapMVRVCur,SplyCur", "frequency": "1d",
                                     "start_time": "2020-01-01", "page_size": 10000}, headers=UA, timeout=90)
    r.raise_for_status()
    raw = r.json()["data"]
    rows = [(x["time"][:10], float(x["PriceUSD"]), float(x["CapMVRVCur"]) if x.get("CapMVRVCur") else None)
            for x in raw if x.get("PriceUSD")]
    if len(rows) < 1000:
        raise RuntimeError(f"only {len(rows)} daily prices")
    out = {}
    top = max(range(len(rows)), key=lambda i: (rows[i][1], i))
    out["ath"] = {"v": rows[top][1], "d": rows[top][0]}
    out["low"] = None
    if top < len(rows) - 1:
        low = min(rows[top + 1:], key=lambda x: x[1])
        out["low"] = {"v": low[1], "d": low[0]}
    with_ratio = [x for x in rows[-10:] if x[2]]
    if with_ratio:
        d, price, ratio = with_ratio[-1]
        out["realized"] = {"v": price / ratio, "d": d, "src": "Coin Metrics"}
    coins = [(x["time"][:10], float(x["SplyCur"])) for x in raw[-10:] if x.get("SplyCur")]
    if coins:
        out["supply"] = {"v": coins[-1][1], "d": coins[-1][0]}
    return out


def _chain(now: datetime) -> dict:
    """Current block height, and the time of the block that started this halving era (for the pace of blocks)."""
    err = None
    for base in CHAIN_APIS:
        try:
            height = int(requests.get(f"{base}/blocks/tip/height", headers=UA, timeout=30).text)
            era = height // HALVING_EVERY * HALVING_EVERY
            block = requests.get(f"{base}/block-height/{era}", headers=UA, timeout=30).text.strip()
            started = int(requests.get(f"{base}/block/{block}", headers=UA, timeout=30).json()["timestamp"])
            if not 800_000 < height < 5_000_000:
                raise RuntimeError(f"unlikely block height {height}")
            return {"height": height, "at": int(now.timestamp()), "era": era, "era_started": started,
                    "src": base.split("/")[2]}
        except Exception as e:   # noqa: BLE001 - try the stand-in
            err = e
    raise RuntimeError(err)


def onchain_data(now: datetime) -> tuple[dict, bool]:
    """The kept figures, refreshed part by part when stale. A part that cannot be read keeps its last value.
    Returns the figures and whether anything was fetched (the workflow then saves the file for the next run)."""
    try:
        data = json.loads(ONCHAIN_CACHE.read_text(encoding="utf-8"))
        tried = datetime.fromisoformat(data["tried"])
    except Exception:   # noqa: BLE001 - no file yet, or an unreadable one: start again
        data, tried = {"failed": ["bg", "cm", "chain"]}, None
    age = now - tried if tried else None
    if age is not None and age < ONCHAIN_RETRY:
        return data, False
    parts = ["bg", "cm", "chain"] if age is None or age >= ONCHAIN_FRESH else data.get("failed", [])
    if not parts:
        return data, False
    failed = []
    if "cm" in parts:
        try:
            data.update(_coinmetrics())
        except Exception as err:   # noqa: BLE001
            failed.append("cm")
            print(f"On-chain: Coin Metrics not read ({err})", file=sys.stderr)
    if "bg" in parts:
        try:
            data["transfer"] = _bg_last("cvdd", "cvdd")   # see the note at the top of this section about the name
            # Coin Metrics gives a current realized price. BGeometrics' free one runs a week late, so it is only the
            # stand-in for when the Coin Metrics figure is missing or has stopped updating.
            if data.get("realized", {}).get("d", "") < (now - timedelta(days=4)).date().isoformat():
                data["realized"] = _bg_last("realized-price", "realizedPrice") | {"src": "BGeometrics"}
        except Exception as err:   # noqa: BLE001
            failed.append("bg")
            print(f"On-chain: BGeometrics not read ({err})", file=sys.stderr)
    if "chain" in parts:
        try:
            data["chain"] = _chain(now)
        except Exception as err:   # noqa: BLE001
            failed.append("chain")
            print(f"On-chain: block height not read ({err})", file=sys.stderr)
    data["failed"], data["tried"] = failed, now.isoformat()
    ONCHAIN_CACHE.parent.mkdir(exist_ok=True)
    ONCHAIN_CACHE.write_text(json.dumps(data, indent=1), encoding="utf-8")
    print(f"On-chain: refreshed {', '.join(p for p in parts if p not in failed) or 'nothing'}"
          + (f"; failed {', '.join(failed)}" if failed else ""))
    return data, True


def _day(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%d %b %Y").lstrip("0")


def onchain_line(data: dict, now: datetime) -> str:
    """One line for the foot of the Crypto tile; each figure explains itself when pointed at. Missing figures are left out."""
    items = []

    def item(label: str, value: str, tip: str):
        items.append(f'<span title="{escape(tip)}"><i>{label}</i>{value}</span>')

    def usd(x: float) -> str:
        return f"${x:,.0f}"

    r = data.get("realized")
    if r:
        late = " (the free figure runs about a week late)" if r.get("src") == "BGeometrics" else ""
        item("Realized", usd(r["v"]), f"Realized price: the average price at which every bitcoin last moved, a rough cost basis "
             f"of all holders. Value of {_day(r['d'])}{late}. Source: {r.get('src', 'Coin Metrics')}.")
    tr, coins = data.get("transfer"), data.get("supply")
    if tr and coins and 15e6 < coins["v"] <= 21e6:
        item("CVDD", usd(tr["v"] * coins["v"] / CVDD_DIVISOR), "Cumulative value-days destroyed (Willy Woo): the running total of "
             "coin-days destroyed times price, divided by the market's age in days and by 6 million. A slow-rising floor that "
             f"past bear-market lows came close to. Value of {_day(tr['d'])}. Worked out by this site from BGeometrics and Coin Metrics data.")
    if tr and r:
        item("Balanced", usd(r["v"] - tr["v"]), f"Balanced price (David Puell): realized price minus transfer price ({usd(tr['v'])}), "
             f"another level that past bear-market lows approached. Value of {_day(min(tr['d'], r['d']))}. "
             "Worked out by this site from BGeometrics and Coin Metrics data.")
    low, ath = data.get("low"), data.get("ath")
    if low and ath:
        days = (now.date() - date.fromisoformat(low["d"])).days
        item("Since bottom", f'<span data-since="{low["d"]}">{days} day{"" if days == 1 else "s"}</span>',
             f"Days since the lowest daily close after the all-time high: {usd(low['v'])} on {_day(low['d'])} "
             f"(high: {usd(ath['v'])} on {_day(ath['d'])}). It restarts from 0 whenever a lower close is set. Source: Coin Metrics.")
    ch = data.get("chain")
    if ch:
        nxt, done = ch["era"] + HALVING_EVERY, ch["height"] - ch["era"]
        pace = (ch["at"] - ch["era_started"]) / done if done >= 2016 else 600.0   # seconds a block in this era so far
        pace = min(660.0, max(540.0, pace))
        when = datetime.fromtimestamp(ch["at"] + (nxt - ch["height"]) * pace, timezone.utc)
        item("Next halving", "≈ " + when.strftime("%d %b %Y").lstrip("0"),
             f"Block {nxt:,}: {nxt - ch['height']:,} blocks to go from block {ch['height']:,}, at the average pace since the "
             f"last halving ({pace / 60:.2f} minutes a block). The date shifts as the pace changes. Block height: {ch.get('src', 'mempool.space')}.")
    if not items:
        return ""
    return '<div class="box-f"><b title="Bitcoin on-chain levels. Point at a figure for what it means.">BTC</b>' + "".join(items) + "</div>"


# ---------------------------------------------------------------- assemble
# Pages built around a live table or chart: they use the whole width and height of the screen.
# The other pages keep a narrower column, which is easier to read.
# ---------------------------------------------------------------- figures for the cells on the Price chart page
# Currencies: the European Central Bank's euro foreign exchange reference rates, read from the ECB's own history file
# (one rate per currency against the euro for every working day since 1999, set around 16:00 Frankfurt time). The
# site gets a file, data/fx.json, with the last FX_DAYS days of every rate, every rate 5 and 10 years ago, and for
# every pair of currencies its highest and lowest rate since 1999; the browser works out a pair's figures from that
# (currency.js), so a visitor's browser asks nobody but this site. The US dollar index is worked out here from the
# same rates with the index's public formula. The ECB allows free use of its figures when it is named as the source
# and figures worked out from them are said to be so; the cells say both.
ECB_HIST = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
ECB_PAGE = "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html"
FX_CACHE = HERE / ".cache" / "fx.json"
FX_FORMAT = 1                     # goes up when the shape of data/fx.json changes: a kept file of another shape is not used
FX_FRESH = timedelta(hours=8)     # the rates change once a working day: a kept answer goes out again for this long,
FX_DUE = timedelta(hours=1)       # but only for an hour while the day's rates are due (a working day from 14:00 UTC, kept ones older)
FX_DAYS = 400                     # a little over a year of daily rates, for the 52-week figures


def _sig(v: float) -> float:
    return float(f"{v:.6g}")


def _years_back(day: str, years: int) -> str:
    d = date.fromisoformat(day)
    try:
        return d.replace(year=d.year - years).isoformat()
    except ValueError:            # 29 February
        return d.replace(year=d.year - years, day=28).isoformat()


def _extremes(days: list[str], values: list[float | None]) -> list | None:
    """[highest, its day, lowest, its day, first day] of a series that may have gaps."""
    hi = lo = first = None
    for d, v in zip(days, values):
        if v is None:
            continue
        if hi is None:
            hi = lo = (v, d)
            first = d
        elif v > hi[0]:
            hi = (v, d)
        elif v < lo[0]:
            lo = (v, d)
    return [_sig(hi[0]), hi[1], _sig(lo[0]), lo[1], first] if hi else None


def _dollar_index(r: dict, i: int) -> float | None:
    """The US dollar index on day i by its public formula: six currencies against the dollar with fixed weights
    (euro 57.6%, yen 13.6%, pound 11.9%, Canadian dollar 9.1%, Swedish krona 4.2%, Swiss franc 3.6%).
    Every rate in r is per euro, the way the ECB publishes it."""
    usd, jpy, gbp, cad, sek, chf = (r[c][i] if c in r else None for c in ("USD", "JPY", "GBP", "CAD", "SEK", "CHF"))
    if None in (usd, jpy, gbp, cad, sek, chf):
        return None
    return (50.14348112 * usd ** -0.576 * (jpy / usd) ** 0.136 * (usd / gbp) ** -0.119
            * (cad / usd) ** 0.091 * (sek / usd) ** 0.042 * (chf / usd) ** 0.036)


def fx_figures(raw: bytes, now: datetime) -> dict:
    """Turns the ECB's history file (a zip holding one CSV: a row per day, newest first, a column per currency with
    the rate per euro or N/A) into what data/fx.json holds."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        rows = list(csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8")))
    head = [h.strip() for h in rows[0]]
    body = sorted((r for r in rows[1:] if r and re.fullmatch(r"\d{4}-\d\d-\d\d", r[0].strip())), key=lambda r: r[0].strip())
    if len(body) < 300:
        raise ValueError("the ECB file has too few days")
    days = [r[0].strip() for r in body]
    rates: dict[str, list[float | None]] = {}
    for i, code in enumerate(head):
        if not re.fullmatch(r"[A-Z]{3}", code):
            continue
        col = []
        for r in body:
            try:
                v = float(r[i])
            except (ValueError, IndexError):
                v = None
            col.append(v if v and v > 0 else None)
        if col[-1] is not None:               # a currency the ECB no longer publishes is left out
            rates[code] = col
    if "USD" not in rates:
        raise ValueError("the ECB file has no dollar rate for its newest day")
    last = days[-1]
    first_kept = (date.fromisoformat(last) - timedelta(days=FX_DAYS)).isoformat()
    start = next(i for i, d in enumerate(days) if d >= first_kept)

    def on(day: str) -> int:                  # the last day on or before this one
        return max(i for i, d in enumerate(days) if d <= day)

    back = {}
    for label, years in (("5y", 5), ("10y", 10)):
        i = on(_years_back(last, years))
        back[label] = {"day": days[i], "rates": {c: v[i] for c, v in rates.items() if v[i] is not None}}
    ones = [1.0] * len(days)
    codes = sorted([*rates, "EUR"])
    extremes = {}
    for n, a in enumerate(codes):             # A/B, A before B in the alphabet: how many B one A buys
        for b in codes[n + 1:]:
            ra, rb = rates.get(a, ones), rates.get(b, ones)
            found = _extremes(days, [y / x if x is not None and y is not None else None for x, y in zip(ra, rb)])
            if found:
                extremes[f"{a}/{b}"] = found
    dxy = [_dollar_index(rates, i) for i in range(len(days))]
    dxy_back = {k: dxy[on(b["day"])] for k, b in back.items()}
    return {
        "v": FX_FORMAT, "source": "European Central Bank, euro foreign exchange reference rates", "page": ECB_PAGE,
        "last": last, "fetched": now.isoformat(timespec="seconds"),
        "days": days[start:],
        "rates": {c: v[start:] for c, v in rates.items()},
        "back": back,
        "extremes": extremes,
        "dxy": {"v": [None if v is None else round(v, 3) for v in dxy[start:]],
                "back": {k: round(v, 3) for k, v in dxy_back.items() if v is not None},
                "extremes": _extremes(days, dxy)},
    }


def fx_facts(now: datetime, offline: bool = False) -> tuple[dict | None, bool]:
    """The currency figures for data/fx.json, and whether they were fetched just now. The last answer is kept in
    .cache and goes out again for FX_FRESH (FX_DUE while new rates are due); when the ECB cannot be reached, the kept
    one goes out however old it is."""
    kept = None
    try:
        kept = json.loads(FX_CACHE.read_text(encoding="utf-8"))
        if kept.get("v") != FX_FORMAT:
            kept = None
    except (OSError, ValueError, AttributeError):
        pass
    if offline:
        return kept, False
    if kept:
        due = now.weekday() < 5 and now.hour >= 14 and kept["last"] < now.date().isoformat()
        if now - datetime.fromisoformat(kept["fetched"]) < (FX_DUE if due else FX_FRESH):
            return kept, False
    try:
        r = requests.get(ECB_HIST, headers=UA, timeout=60)
        r.raise_for_status()
        data = fx_figures(r.content, now)
    except Exception as e:   # the cells then say the figures are missing; the rest of the site is built all the same
        print(f"Currency figures: not refreshed ({type(e).__name__}: {e})")
        return kept, False
    FX_CACHE.parent.mkdir(exist_ok=True)
    FX_CACHE.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"Currency figures: ECB rates of {data['last']} for {len(data['rates'])} currencies")
    return data, True


# Commodities: the World Bank's monthly prices (its "Pink Sheet"): for some seventy commodities the average price of
# every month since 1960, published in the first days of the next month as a spreadsheet. The address of the
# spreadsheet changes over the years, so it is read from the Bank's commodity page each time. The site gets a file,
# data/commodities.json, with the last WB_MONTHS months of the commodities people chart and each one's highest and
# lowest month since 1960; the browser works out the rest (commodity.js). The Bank's commodity page points to its
# open-data terms for this data (Creative Commons Attribution 4.0): the cells name the World Bank and link there.
WB_PAGE = "https://www.worldbank.org/en/research/commodity-markets"
WB_CACHE = HERE / ".cache" / "commodities.json"
WB_FORMAT = 1                     # goes up when the shape of data/commodities.json changes
WB_FRESH = timedelta(days=3)      # the prices change once a month: a kept answer goes out again for this long,
WB_DUE = timedelta(hours=12)      # but only for half a day while last month's prices are not in it yet
WB_MONTHS = 241                   # twenty years and a month, for the change over twenty years
WB_SERIES = {                     # the name used here: the column's name in the sheet "Monthly Prices"
    "gold": "Gold", "silver": "Silver", "platinum": "Platinum", "copper": "Copper", "aluminum": "Aluminum", "nickel": "Nickel",
    "wti": "Crude oil, WTI", "brent": "Crude oil, Brent", "natgas": "Natural gas, US", "wheat": "Wheat, US SRW", "maize": "Maize",
    "soybeans": "Soybeans", "coffee": "Coffee, Arabica", "sugar": "Sugar, world", "cotton": "Cotton, A Index",
}
_XL = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_XR = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _sheet_rows(z: zipfile.ZipFile, name: str):
    """The rows of one sheet of a spreadsheet file (.xlsx), each as {column number: text}. A spreadsheet file is a
    zip of XML files, so the standard library reads it."""
    book = ET.parse(z.open("xl/workbook.xml")).getroot()
    rels = {r.get("Id"): r.get("Target") for r in ET.parse(z.open("xl/_rels/workbook.xml.rels")).getroot()}
    target = next(rels[s.get(_XR + "id")] for s in book.find(_XL + "sheets") if s.get("name") == name)
    strings = []
    if "xl/sharedStrings.xml" in z.namelist():
        strings = ["".join(t.text or "" for t in si.iter(_XL + "t"))
                   for si in ET.parse(z.open("xl/sharedStrings.xml")).getroot().findall(_XL + "si")]
    for row in ET.parse(z.open("xl/" + target.lstrip("/").removeprefix("xl/"))).getroot().iter(_XL + "row"):
        cells = {}
        for c in row.findall(_XL + "c"):
            letters = re.match(r"[A-Z]+", c.get("r", ""))
            v = c.find(_XL + "v")
            if not letters or (v is None and c.get("t") != "inlineStr"):
                continue
            col = 0
            for ch in letters.group(0):
                col = col * 26 + ord(ch) - 64
            if v is None:
                text = "".join(t.text or "" for t in c.iter(_XL + "t"))
            else:
                text = strings[int(v.text)] if c.get("t") == "s" else v.text
            cells[col - 1] = text
        yield cells


def commodity_figures(raw: bytes, now: datetime) -> dict:
    """Turns the World Bank's monthly spreadsheet into what data/commodities.json holds. The sheet "Monthly Prices"
    has a row of names, under it a row of units like ($/bbl), then a row a month (1960M01 ...) with a price in each
    column, or a mark where there is none."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if sum(i.file_size for i in z.infolist()) > 60_000_000:
            raise ValueError("the World Bank file is far larger than it should be")
        rows = list(_sheet_rows(z, "Monthly Prices"))
    first = next(i for i, r in enumerate(rows) if re.fullmatch(r"\d{4}M\d\d", str(r.get(0, "")).strip()))
    top = next(i for i in range(first) if any(str(v).strip() == "Gold" for v in rows[i].values()))
    names = {re.sub(r"[\s*]+$", "", str(v).strip()): c for c, v in rows[top].items()}
    units = rows[top + 1]
    note = next((str(v).strip() for r in rows[:top] for v in r.values() if str(v).strip().lower().startswith("updated on")), "")
    months, table = [], []
    for r in rows[first:]:
        m = re.fullmatch(r"(\d{4})M(\d\d)", str(r.get(0, "")).strip())
        if m:
            months.append(f"{m.group(1)}-{m.group(2)}")
            table.append(r)
    if len(months) < 300:
        raise ValueError("the World Bank file has too few months")
    series = {}
    for key, name in WB_SERIES.items():
        col = names.get(name)
        if col is None:
            continue
        values = []
        for r in table:
            try:
                v = float(r.get(col, ""))
            except (TypeError, ValueError):
                v = None
            values.append(v if v and v > 0 else None)
        found = _extremes(months, values)
        if not found or all(v is None for v in values[-3:]):   # a commodity the Bank no longer prices is left out
            continue
        series[key] = {"name": name, "unit": re.sub(r"^\(|\)$", "", str(units.get(col, "")).strip()),
                       "v": [None if v is None else _sig(v) for v in values[-WB_MONTHS:]],
                       "hi": found[:2], "lo": found[2:4], "first": found[4]}
    if "gold" not in series:
        raise ValueError("the World Bank file has no gold price")
    return {"v": WB_FORMAT, "source": "World Bank Commodity Price Data (The Pink Sheet)", "page": WB_PAGE,
            "updated": note[len("updated on"):].strip(), "fetched": now.isoformat(timespec="seconds"),
            "months": months[-WB_MONTHS:], "series": series}


def commodity_facts(now: datetime, offline: bool = False) -> tuple[dict | None, bool]:
    """The commodity figures for data/commodities.json, and whether they were fetched just now. Kept in .cache like
    the currency figures; when the World Bank cannot be reached, the kept ones go out however old they are."""
    kept = None
    try:
        kept = json.loads(WB_CACHE.read_text(encoding="utf-8"))
        if kept.get("v") != WB_FORMAT:
            kept = None
    except (OSError, ValueError, AttributeError):
        pass
    if offline:
        return kept, False
    if kept:
        last_month = (now.date().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
        if now - datetime.fromisoformat(kept["fetched"]) < (WB_DUE if kept["months"][-1] < last_month else WB_FRESH):
            return kept, False
    try:
        page = requests.get(WB_PAGE, headers=UA, timeout=60)
        page.raise_for_status()
        link = re.search(r"https://thedocs\.worldbank\.org/[^\"'\s<>]+/CMO-Historical-Data-Monthly\.xlsx", page.text)
        if not link:
            raise ValueError("no link to the monthly prices on the World Bank's page")
        r = requests.get(link.group(0), headers=UA, timeout=120)
        r.raise_for_status()
        data = commodity_figures(r.content, now)
    except Exception as e:   # the cells then say the figures are missing; the rest of the site is built all the same
        print(f"Commodity figures: not refreshed ({type(e).__name__}: {e})")
        return kept, False
    WB_CACHE.parent.mkdir(exist_ok=True)
    WB_CACHE.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"Commodity figures: World Bank monthly prices to {data['months'][-1]} for {len(data['series'])} commodities")
    return data, True


def write_data(out: Path, files: dict):
    """The figures the build makes for the pages' scripts (data/fx.json, data/commodities.json). A part that could not be made is
    left out, and the script that wanted it says so on the page."""
    folder = out / "data"
    folder.mkdir(exist_ok=True)
    for name, content in files.items():
        if content is not None:
            (folder / name).write_text(json.dumps(content, separators=(",", ":")), encoding="utf-8")


WIDE = {"index.html", "chart.html", "screener.html", "calendar.html", "research.html", "trade.html", "portfolio.html"}
TOKENS_FILE = HERE / ".cache" / "tokens.json"   # the data of the last full build, kept for --offline


def clean(file: str) -> str:
    """The address a page is linked by: no .html ("chart.html" -> "chart", the home page -> "./").
    The files keep their .html names; the web host serves chart.html when /chart is asked for."""
    return "./" if file == "index.html" else file.removesuffix(".html")


def assets(src: Path) -> list[str]:
    """The files a set of pages needs beside its HTML: the stylesheet, the tab icons and any scripts."""
    return ["style.css", *ICONS, *sorted(p.name for p in src.glob("*.js"))]


def copy_assets(src: Path, out: Path):
    for name in assets(src):
        shutil.copy(src / name, out / name)
    # Two folders go along whole: the company figures for the research page, written by refresh_research.py, and the
    # typefaces with their licence texts, which the site serves itself.
    for folder in ("research", "fonts"):
        if (src / folder).is_dir():
            shutil.rmtree(out / folder, ignore_errors=True)   # so a file that was dropped does not linger
            shutil.copytree(src / folder, out / folder, dirs_exist_ok=True)


def render(file: str, title: str, body: str, built: str, src: Path = SRC, url: str = SITE_URL, tab: str = TAB_NAME, pages: list = PAGES) -> str:
    nav = "".join(f'<a href="{clean(f)}"{" class=on" if f == file else ""}>{escape(label)}</a>' for f, label, _ in pages if f != "index.html")
    canonical = url + "/" + ("" if file == "index.html" else clean(file))
    base = (src / "base.html").read_text(encoding="utf-8")
    # A short fingerprint of the stylesheet goes into its link, so browsers fetch the new one as soon as it changes.
    css_version = hashlib.sha1((src / "style.css").read_bytes()).hexdigest()[:8]
    # The same for scripts: a page links them as market.js?v={{v}}, and {{v}} changes whenever any script or the stylesheet does.
    version = hashlib.sha1(b"".join((src / name).read_bytes() for name in assets(src) if name.endswith((".js", ".css")))).hexdigest()[:8]
    # Browser tab: just "huat" on the home page, "huat · Price chart" and so on elsewhere, so every tab starts with the name.
    tab_title = tab if file == "index.html" else f"{tab} · {title}"
    return (base.replace("{{content}}", body).replace("{{tab_title}}", escape(tab_title)).replace("{{site}}", SITE_NAME).replace("{{nav}}", nav)
            .replace("{{css_version}}", css_version).replace("{{v}}", version).replace("{{body_class}}", ' class="wide"' if file in WIDE else "")
            .replace("{{canonical}}", canonical).replace("{{home_class}}", " class=on" if file == "index.html" else "").replace("{{built}}", built))


def gather(now: datetime) -> tuple[dict, str, bool]:
    """Fetches the day's data and returns the text that fills each {{placeholder}}, the yield-curve date, and whether
    anything kept in .cache between builds changed (the Bitcoin on-chain figures, the Telegram posts)."""
    curve = build_curve()
    fed_tag, fed_body = build_fed(now)
    onchain, onchain_fetched = onchain_data(now)
    telegram, telegram_changed = telegram_posts(now)
    tokens = {
        "{{curve_date}}": curve["curves"][0]["date"],
        "{{curve_summary}}": escape(curve_summary(curve)),
        "{{curve_chart}}": curve_chart(curve),
        "{{curve_table}}": curve_table(curve),
        "{{curve_spreads}}": "".join(f"<div class='card'><div class='k'>{escape(k)}</div><div class='v {'down' if v < 0 else ''}'>{v:+.2f}</div>"
                                     f"<div class='s'>{'upside down' if v < 0 else 'normal'}</div></div>" for k, v in curve["spreads"]),
        "{{curve_json}}": json.dumps({"date": curve["curves"][0]["date"], "years": curve["years"], "yields": curve["curves"][0]["yields"]}),
        "{{fx_boards}}": build_fx(),
        "{{fed_tag}}": fed_tag,
        "{{fed_tile}}": fed_body,
        "{{btc_line}}": onchain_line(onchain, now),
        # "<" is written as \u003c so that no post text can end the script block it is placed in
        "{{tg_posts}}": json.dumps(telegram, ensure_ascii=False).replace("<", "\\u003c"),
        "{{built_iso}}": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    return tokens, curve["curves"][0]["date"], onchain_fetched or telegram_changed


def main():
    ap = argparse.ArgumentParser(description="Builds the site into ./site.")
    ap.add_argument("--offline", action="store_true", help="reuse the data saved by the last full build instead of fetching it again")
    ap.add_argument("--only", nargs="+", metavar="PAGE", default=[],
                    help="with --offline: rewrite only these pages (for example trade.html) and leave the rest of the site as it is")
    args = ap.parse_args()
    if args.only and not args.offline:
        sys.exit("--only needs --offline (a full build always rewrites every page)")
    now = datetime.now(timezone.utc)
    if args.offline:
        if not TOKENS_FILE.exists():
            sys.exit("No saved data yet: run a full  python build.py  once first.")
        saved = json.loads(TOKENS_FILE.read_text(encoding="utf-8"))
        tokens, curve_date, built, cache_changed = saved["tokens"], saved["curve_date"], saved["built"], False
    else:
        built = now.strftime("%d %b %Y %H:%M UTC")
        tokens, curve_date, cache_changed = gather(now)
        if not os.environ.get("GITHUB_ACTIONS"):   # on your own computer only: lets --offline rebuild without downloading
            TOKENS_FILE.parent.mkdir(exist_ok=True)
            TOKENS_FILE.write_text(json.dumps({"tokens": tokens, "curve_date": curve_date, "built": built}, ensure_ascii=False), encoding="utf-8")
    fx, fx_fetched = fx_facts(now, args.offline)
    commodities, commodities_fetched = commodity_facts(now, args.offline)
    cache_changed = cache_changed or fx_fetched or commodities_fetched
    if OUT.exists() and not args.only:
        shutil.rmtree(OUT)
    # the main pages, then the beta copy if there is one: (where the pages come from, where they go, address, tab name, its pages)
    sets = [(SRC, OUT, SITE_URL, TAB_NAME, PAGES)]
    if BETA_SRC.is_dir():
        sets.append((BETA_SRC, OUT / BETA_PATH, f"{SITE_URL}/{BETA_PATH}", f"{TAB_NAME} beta", PAGES))
    written = 0
    for src, out, url, tab, pages in sets:
        out.mkdir(parents=True, exist_ok=True)
        copy_assets(src, out)
        write_data(out, {"fx.json": fx, "commodities.json": commodities})
        for file, _, title in pages:
            if args.only and file not in args.only:
                continue
            body = (src / file).read_text(encoding="utf-8")
            for k, v in tokens.items():
                body = body.replace(k, v)
            html = render(file, title, body, built, src, url, tab, pages)
            left = re.findall(r"\{\{[a-z_]+\}\}", html)
            if left:
                sys.exit(f"{src.name}/{file}: unfilled placeholder {left[0]}")
            (out / file).write_text(html, encoding="utf-8")
            written += 1
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    if cache_changed and os.environ.get("GITHUB_OUTPUT"):   # tells the workflow to keep .cache for the next run
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write("cache_changed=true\n")
    print(f"Built {written} pages in {OUT}  (yield curve {curve_date}; data of {built}{', reused' if args.offline else ''})")


if __name__ == "__main__":
    main()
