"""Builds the public finance dashboard as plain web pages in ./site (no server needed to host them).

    python build.py

Only data that may be republished is used:
  - US Treasury daily par yield curve (treasury.gov, official CSV)
  - Euro reference exchange rates from the European Central Bank, via the Frankfurter API
The home-page market panels, charts, stock screener and economic calendar are TradingView's own embeddable
widgets (they load their data themselves, so no prices are stored or republished by this site).
Nothing in this folder contains personal details; keep it that way, because the whole folder is public once published.
"""
import csv
import hashlib
import io
import json
import re
import shutil
import sys
from datetime import date, datetime, timedelta, timezone
from html import escape
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
SRC, OUT = HERE / "src", HERE / "site"
UA = {"User-Agent": "finance-dashboard-static-build/1.0 (python-requests)"}
SITE_NAME = "huat.fi"
SITE_URL = "https://huat.fi"   # used for the "canonical" address search engines are told about

PAGES = [  # (file, nav label, page title)
    ("index.html", "Home", "Free market dashboard"),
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


# ---------------------------------------------------------------- assemble
# Pages built around a live table or chart: they use the whole width and height of the screen.
# The other pages keep a narrower column, which is easier to read.
WIDE = {"index.html", "chart.html", "screener.html", "calendar.html"}


def clean(file: str) -> str:
    """The address a page is linked by: no .html ("chart.html" -> "chart", the home page -> "./").
    The files keep their .html names; the web host serves chart.html when /chart is asked for."""
    return "./" if file == "index.html" else file.removesuffix(".html")


def render(file: str, title: str, body: str, built: str) -> str:
    nav = "".join(f'<a href="{clean(f)}"{" class=on" if f == file else ""}>{escape(label)}</a>' for f, label, _ in PAGES if f != "index.html")
    canonical = SITE_URL + "/" + ("" if file == "index.html" else clean(file))
    base = (SRC / "base.html").read_text(encoding="utf-8")
    # A short fingerprint of the stylesheet goes into its link, so browsers fetch the new one as soon as it changes.
    css_version = hashlib.sha1((SRC / "style.css").read_bytes()).hexdigest()[:8]
    return (base.replace("{{title}}", escape(title)).replace("{{site}}", SITE_NAME).replace("{{nav}}", nav)
            .replace("{{css_version}}", css_version).replace("{{body_class}}", ' class="wide"' if file in WIDE else "")
            .replace("{{canonical}}", canonical).replace("{{content}}", body).replace("{{built}}", built))


def main():
    built = datetime.now(timezone.utc).strftime("%d %b %Y %H:%M UTC")
    curve = build_curve()
    tokens = {
        "{{curve_date}}": curve["curves"][0]["date"],
        "{{curve_summary}}": escape(curve_summary(curve)),
        "{{curve_chart}}": curve_chart(curve),
        "{{curve_table}}": curve_table(curve),
        "{{curve_spreads}}": "".join(f"<div class='card'><div class='k'>{escape(k)}</div><div class='v {'down' if v < 0 else ''}'>{v:+.2f}</div>"
                                     f"<div class='s'>{'upside down' if v < 0 else 'normal'}</div></div>" for k, v in curve["spreads"]),
        "{{curve_json}}": json.dumps({"date": curve["curves"][0]["date"], "years": curve["years"], "yields": curve["curves"][0]["yields"]}),
        "{{fx_boards}}": build_fx(),
    }
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    shutil.copy(SRC / "style.css", OUT / "style.css")
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    for file, _, title in PAGES:
        body = (SRC / file).read_text(encoding="utf-8")
        for k, v in tokens.items():
            body = body.replace(k, v)
        html = render(file, title, body, built)
        left = re.findall(r"\{\{[a-z_]+\}\}", html)
        if left:
            sys.exit(f"{file}: unfilled placeholder {left[0]}")
        (OUT / file).write_text(html, encoding="utf-8")
    print(f"Built {len(PAGES)} pages in {OUT}  (yield curve {curve['curves'][0]['date']}; built {built})")


if __name__ == "__main__":
    main()
