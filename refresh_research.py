"""Company figures for the beta Research page, read from SEC EDGAR. Run it by hand, now and then:

    python refresh_research.py                 every company on the list (a few minutes the first time)
    python refresh_research.py --only NVDA KO  just these
    python refresh_research.py --offline       rebuild from the downloads already saved under .cache/sec/
    python refresh_research.py --check         only check the files that are there; exit code 1 when one is wrong
    python refresh_research.py --kraken        first ask Kraken which share tokens it offers and add new tickers to the list
    python refresh_research.py --screener      build research/screener.json: one line for every exchange-listed company,
                                               from the SEC's two nightly bulk files (over a gigabyte each, kept in .cache/)

It writes src-beta/research/universe.json (this site's own list: ticker, name, class, sector, whether figures exist)
and one small file per company, src-beta/research/TICKER.json. Nothing of Kraken's is written: only the tickers.

The SEC asks for a contact name and e-mail address with every request. They are read when the script runs, from
../config/sec_identity.txt (outside this repository), the environment variable SEC_IDENTITY or --identity-file, and
are sent to www.sec.gov and data.sec.gov only. They are never written anywhere.

How a figure is chosen: from the SEC's "company facts" (the tagged numbers of every filing). For each of our lines a
list of standard tags is tried in order. A value must cover exactly the period (about a year, or about a quarter; a
balance sheet line must be dated the period's last day); when several filings report it, the latest filing wins, so
restated figures replace the first ones. A quarter that is only reported as part of a year-to-date total is worked
out by subtraction, and the fourth quarter is the year minus the first nine months (those periods say derived: true).
A figure the filings do not give is null, never zero and never a guess.
"""
import argparse
import gzip
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
OUT = HERE / "src-beta" / "research"
CACHE = HERE / ".cache" / "sec"
IDENTITY_FILE = HERE / ".." / "config" / "sec_identity.txt"

SEC_HOSTS = ("www.sec.gov", "data.sec.gov")
SEC_GAP = 0.25
KRAKEN_PAIRS = "https://api.kraken.com/0/public/AssetPairs?aclass_base=tokenized_asset&include_spv=false"
KRAKEN_UA = "huat-research-refresh/1.0"


class Stop(Exception):
    """A plain sentence for the person running the script; ends the run."""


def read_identity(path_option):
    if path_option:
        path = Path(path_option)
        if not path.is_file():
            raise Stop("The identity file given with --identity-file was not found.")
        text = path.read_text(encoding="utf-8-sig")
    elif os.environ.get("SEC_IDENTITY", "").strip():
        text = os.environ["SEC_IDENTITY"]
    elif IDENTITY_FILE.is_file():
        text = IDENTITY_FILE.read_text(encoding="utf-8-sig")
    else:
        raise Stop("The SEC asks for a contact name and e-mail address with every request, and none was found.\n"
                   "Put them on one line in ../config/sec_identity.txt (like: Name name@example.com),\n"
                   "or set the environment variable SEC_IDENTITY, or pass --identity-file FILE.")
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            if not re.fullmatch(r"[^\r\n]*[^@\s]+@[^@\s]+\.[^@\s]+[^\r\n]*", line) or len(line) > 200:
                raise Stop("The SEC identity must be one line with a name and an e-mail address.")
            return line
    raise Stop("The SEC identity is empty: it needs one line with a name and an e-mail address.")


class Sec:
    def __init__(self, identity, offline=False, max_age_hours=20.0):
        self.identity, self.offline, self.max_age = identity, offline, max_age_hours * 3600
        self.session = requests.Session()
        self.last = 0.0
        self.asked = 0
        self.stale = []

    def _path(self, name):
        return CACHE / (name + ".gz")

    def cached(self, name):
        path = self._path(name)
        if path.is_file():
            return gzip.decompress(path.read_bytes())
        return None

    def age(self, name):
        for path in (self._path(name), CACHE / (name + ".none")):
            if path.is_file():
                return time.time() - path.stat().st_mtime
        return None

    def get(self, url, name, max_age=None):
        """The body at that SEC address, or None when the SEC has no such file."""
        max_age = self.max_age if max_age is None else max_age
        none_mark = CACHE / (name + ".none")
        age = self.age(name)
        if self.offline or (age is not None and age < max_age):
            if none_mark.is_file() and not self._path(name).is_file():
                return None
            body = self.cached(name)
            if body is None and self.offline:
                raise LookupError("not in the saved downloads")
            if body is not None:
                return body
        try:
            status, body = self._ask(url)
        except requests.RequestException as err:
            body = self.cached(name)
            if body is None:
                raise LookupError("could not be downloaded (" + type(err).__name__ + ")")
            self.stale.append(name)
            return body
        if status == 404:
            none_mark.parent.mkdir(parents=True, exist_ok=True)
            none_mark.write_bytes(b"")
            path = self._path(name)
            if path.is_file():
                path.unlink()
            return None
        write_atomic(self._path(name), gzip.compress(body, 6))
        if none_mark.is_file():
            none_mark.unlink()
        return body

    def fetch_file(self, url, path, max_age):
        """A large SEC file, saved as it is. Asked again only when the saved copy is older than max_age seconds."""
        if path.is_file() and (self.offline or time.time() - path.stat().st_mtime < max_age):
            return path
        if self.offline:
            raise Stop(f"{path.name} is not in the saved downloads. Run once without --offline.")
        host = re.match(r"https://([^/]+)/", url)
        if not host or host.group(1) not in SEC_HOSTS:
            raise Stop("not an SEC address")
        print(f"Downloading {path.name} from the SEC (over a gigabyte, this takes a while)", flush=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_name(path.name + ".part")
        self.asked += 1
        with self.session.get(url, headers={"User-Agent": self.identity}, timeout=120, stream=True, allow_redirects=False) as r:
            if r.status_code != 200:
                raise Stop(f"the SEC answered {r.status_code} for {path.name}")
            with open(part, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
        os.replace(part, path)
        return path

    def _ask(self, url):
        waits = [20, 60, 300, 660]
        tries = 0
        while True:
            host = re.match(r"https://([^/]+)/", url)
            if not host or host.group(1) not in SEC_HOSTS:
                raise requests.RequestException("not an SEC address")
            pause = self.last + SEC_GAP - time.monotonic()
            if pause > 0:
                time.sleep(pause)
            self.last = time.monotonic()
            self.asked += 1
            try:
                r = self.session.get(url, headers={"User-Agent": self.identity, "Accept-Encoding": "gzip, deflate"},
                                     timeout=60, allow_redirects=False)
            except requests.RequestException:
                tries += 1
                if tries > 3:
                    raise
                time.sleep(5 * tries)
                continue
            if r.status_code == 200:
                return 200, r.content
            if r.status_code == 404:
                return 404, b""
            if r.status_code in (301, 302, 307, 308) and r.headers.get("Location", "").startswith("https://"):
                url = r.headers["Location"]
                tries += 1
                if tries > 3:
                    raise requests.RequestException("too many redirects")
                continue
            if r.status_code in (429, 403) or r.status_code >= 500:
                if tries >= len(waits):
                    raise requests.RequestException("the SEC keeps answering " + str(r.status_code))
                print(f"  the SEC answered {r.status_code}: waiting {waits[tries]} seconds before asking again", flush=True)
                time.sleep(waits[tries])
                tries += 1
                continue
            raise requests.RequestException("the SEC answered " + str(r.status_code))


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


# ---------------------------------------------------------------- which tags stand for which line
DUR = {   # figures for a period
    "rev": ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax",
            "SalesRevenueNet", "RevenuesNetOfInterestExpense", "Revenue"],
    "cogs": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfSales"],
    "gp": ["GrossProfit"],
    "rd": ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
    "sga": ["SellingGeneralAndAdministrativeExpense"],
    "opex": ["OperatingExpenses"],
    "opi": ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"],
    "pretax": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
               "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "ProfitLossBeforeTax"],
    "tax": ["IncomeTaxExpenseBenefit", "IncomeTaxExpenseContinuingOperations"],
    "ni": ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashFlowsFromUsedInOperatingActivities"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"],
    "buyback": ["PaymentsForRepurchaseOfCommonStock", "PaymentsToAcquireOrRedeemEntitysShares"],
    "div": ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "DividendsPaidClassifiedAsFinancingActivities"],
}
PER_SHARE = {"eps": ["EarningsPerShareDiluted", "DilutedEarningsLossPerShare"]}
SHARES = {"sharesDil": ["WeightedAverageNumberOfDilutedSharesOutstanding", "AdjustedWeightedAverageShares"]}
INSTANT = {   # balance sheet lines, at the period's end
    "cash": ["CashAndCashEquivalentsAtCarryingValue", "CashAndCashEquivalents", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "sti": ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
    "recv": ["AccountsReceivableNetCurrent", "TradeAndOtherCurrentReceivables"],
    "inv": ["InventoryNet", "Inventories"],
    "assetsCur": ["AssetsCurrent", "CurrentAssets"],
    "assets": ["Assets"],
    "liabCur": ["LiabilitiesCurrent", "CurrentLiabilities"],
    "liab": ["Liabilities"],
    "equity": ["StockholdersEquity", "EquityAttributableToOwnersOfParent", "Equity"],
    "_equityAll": ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Equity"],
    "_liabEq": ["LiabilitiesAndStockholdersEquity", "EquityAndLiabilities"],
    "_debtAll": ["DebtLongtermAndShorttermCombinedAmount"],
    "_ltd": ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"],
    "_ltdNon": ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"],
    "_ltdCur": ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"],
    "_short": ["ShortTermBorrowings", "CommercialPaper"],
}
ORDER = ["rev", "cogs", "gp", "rd", "sga", "opex", "opi", "pretax", "tax", "ni", "eps", "sharesDil", "cfo", "capex", "fcf", "buyback", "div",
         "cash", "sti", "recv", "inv", "assetsCur", "assets", "liabCur", "liab", "debt", "equity"]
REPORT_FORMS = ("10-K", "10-Q", "20-F", "40-F", "6-K")
ANNUAL_FORMS = ("10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT")

# Fund names, as their issuers write them. A fund that is not here keeps its bare ticker until someone confirms its name.
FUNDS = {
    "SPY": ("SPDR S&P 500 ETF Trust", "Equity ETF"), "QQQ": ("Invesco QQQ Trust", "Equity ETF"), "IWM": ("iShares Russell 2000 ETF", "Equity ETF"),
    "IJR": ("iShares Core S&P Small-Cap ETF", "Equity ETF"), "IEMG": ("iShares Core MSCI Emerging Markets ETF", "Equity ETF"),
    "VOO": ("Vanguard S&P 500 ETF", "Equity ETF"), "VTI": ("Vanguard Total Stock Market ETF", "Equity ETF"), "VT": ("Vanguard Total World Stock ETF", "Equity ETF"),
    "VUG": ("Vanguard Growth ETF", "Equity ETF"), "VXUS": ("Vanguard Total International Stock ETF", "Equity ETF"), "VGK": ("Vanguard FTSE Europe ETF", "Equity ETF"),
    "SCHF": ("Schwab International Equity ETF", "Equity ETF"), "SGOV": ("iShares 0-3 Month Treasury Bond ETF", "Bond ETF"),
    "JPST": ("JPMorgan Ultra-Short Income ETF", "Bond ETF"), "JAAA": ("Janus Henderson AAA CLO ETF", "Bond ETF"), "TBLL": ("Invesco Short Term Treasury ETF", "Bond ETF"),
    "FLBL": ("Franklin Senior Loan ETF", "Bond ETF"), "SMH": ("VanEck Semiconductor ETF", "Equity ETF"), "SOXX": ("iShares Semiconductor ETF", "Equity ETF"),
    "SOXL": ("Direxion Daily Semiconductor Bull 3X Shares", "Leveraged ETF"), "TQQQ": ("ProShares UltraPro QQQ", "Leveraged ETF"),
    "BITX": ("2x Bitcoin Strategy ETF", "Leveraged ETF"), "XLE": ("Energy Select Sector SPDR Fund", "Equity ETF"),
    "XOP": ("SPDR S&P Oil & Gas Exploration & Production ETF", "Equity ETF"), "GDX": ("VanEck Gold Miners ETF", "Equity ETF"),
    "GLD": ("SPDR Gold Shares", "Commodity ETF"), "SLV": ("iShares Silver Trust", "Commodity ETF"), "PPLT": ("abrdn Physical Platinum Shares ETF", "Commodity ETF"),
    "PALL": ("abrdn Physical Palladium Shares ETF", "Commodity ETF"), "URA": ("Global X Uranium ETF", "Equity ETF"), "COPX": ("Global X Copper Miners ETF", "Equity ETF"),
    "ITA": ("iShares U.S. Aerospace & Defense ETF", "Equity ETF"), "EWG": ("iShares MSCI Germany ETF", "Equity ETF"), "EWQ": ("iShares MSCI France ETF", "Equity ETF"),
    "EWU": ("iShares MSCI United Kingdom ETF", "Equity ETF"), "EWY": ("iShares MSCI South Korea ETF", "Equity ETF"), "FEZ": ("SPDR EURO STOXX 50 ETF", "Equity ETF"),
    "MOO": ("VanEck Agribusiness ETF", "Equity ETF"), "NLR": ("VanEck Uranium and Nuclear ETF", "Equity ETF"), "DAX": ("Global X DAX Germany ETF", "Equity ETF"),
    "FGDL": ("Franklin Responsibly Sourced Gold ETF", "Commodity ETF"),
    "FLQM": ("Franklin U.S. Mid Cap Multifactor Index ETF", "Equity ETF"),
}
KEEP_UPPER = {"ETF", "USA", "US", "SPDR", "NV", "SA", "AG", "PLC", "LLC", "LP", "II", "III", "IV", "ASML", "IBM", "AMD", "KLA", "GE", "HP", "AT&T", "QQQ", "S&P", "NVIDIA", "TJX", "CME", "AAA", "CLO"}
SMALL = {"of", "and", "the", "for", "in", "de"}


def tidy_name(name):
    """The SEC writes many names in capitals: NVIDIA CORP -> NVIDIA Corp, COCA COLA CO -> Coca Cola Co."""
    name = re.sub(r"\s+", " ", str(name)).strip()
    name = re.sub(r"\s*/[A-Z]{2,3}/?$", "", name)            # a state or country suffix such as /DE/
    if not name or name != name.upper():
        return name[:80]
    words = []
    for i, w in enumerate(name.split(" ")):
        bare = w.strip(".,")
        if bare in KEEP_UPPER or (len(bare) <= 3 and not re.search(r"[AEIOUY]", bare)):
            words.append(w)
        elif i and bare.lower() in SMALL:
            words.append(w.lower())
        else:
            words.append("-".join(part[:1] + part[1:].lower() for part in w.split("-")))
    return " ".join(words)[:80]


def day(text):
    return date.fromisoformat(text)


class Facts:
    """One company's tagged figures, with the look-ups the periods need."""

    def __init__(self, raw):
        self.groups = [raw.get("facts", {}).get(k, {}) for k in ("us-gaap", "ifrs-full")]
        self.dei = raw.get("facts", {}).get("dei", {})
        self.currency = self._currency()

    def rows(self, concept, unit):
        for group in self.groups:
            got = group.get(concept, {}).get("units", {}).get(unit)
            if got:        # only the reports themselves: a proxy statement repeats some figures, rounded
                return [f for f in got if str(f.get("form", "")).startswith(REPORT_FORMS)]
        return []

    def _currency(self):
        count = {}
        for concept in DUR["ni"] + INSTANT["assets"]:
            for group in self.groups:
                for unit, rows in group.get(concept, {}).get("units", {}).items():
                    if re.fullmatch(r"[A-Z]{3}", unit):
                        count[unit] = count.get(unit, 0) + len(rows)
        return max(count, key=count.get) if count else "USD"

    def duration(self, concepts, unit, end, days, slack):
        """The value for the period of about `days` days that ends on `end`: first tag that has it, latest filing."""
        for concept in concepts:
            best = None
            for f in self.rows(concept, unit):
                if f.get("end") != end or "start" not in f or not isinstance(f.get("val"), (int, float)):
                    continue
                if abs((day(end) - day(f["start"])).days + 1 - days) > slack:
                    continue
                if best is None or f.get("filed", "") > best.get("filed", ""):
                    best = f
            if best is not None:
                return best
        return None

    def instant(self, concepts, unit, end):
        for concept in concepts:
            best = None
            for f in self.rows(concept, unit):
                if f.get("end") != end or "start" in f or not isinstance(f.get("val"), (int, float)):
                    continue
                if best is None or f.get("filed", "") > best.get("filed", ""):
                    best = f
            if best is not None:
                return best
        return None

    def anchors(self):
        """Every period for which net income or revenue was reported: (start, end, days, fact)."""
        out = []
        for concept in DUR["ni"] + DUR["rev"]:
            for f in self.rows(concept, self.currency):
                if "start" in f and "end" in f:
                    out.append((f["start"], f["end"], (day(f["end"]) - day(f["start"])).days + 1, f))
        return out


def val(f):
    return None if f is None else f["val"]


def build_periods(facts):
    cur, anchors = facts.currency, facts.anchors()
    years = {}
    for start, end, days, f in anchors:
        if 350 <= days <= 380 and f.get("form") in ANNUAL_FORMS:
            fy = f.get("fy") if f.get("fp") == "FY" and isinstance(f.get("fy"), int) else None
            got = years.setdefault(end, {"start": start, "fy": None})
            if fy is not None and (got["fy"] is None or fy < got["fy"]):
                got["fy"] = fy            # the filing that first reported this year names it; later ones only repeat it
    year_ends = sorted(years)
    for end in year_ends:
        if years[end]["fy"] is None:
            years[end]["fy"] = day(end).year
    for later, end in zip(reversed(year_ends), list(reversed(year_ends))[1:]):
        years[end]["fy"] = min(years[end]["fy"], years[later]["fy"] - 1)   # a first annual report names all its years alike
    quarter_ends = sorted({end for start, end, days, f in anchors if 80 <= days <= 100})

    def flows(end, days, slack, k=1, prev_end=None, direct_only=False):
        """Period figures for the stretch that ends on `end`; a quarter reported only year-to-date is worked out by subtraction."""
        out = {}
        for field, concepts in DUR.items():
            f = facts.duration(concepts, cur, end, days, slack)
            if f is None and k > 1 and prev_end and not direct_only:
                ytd = facts.duration(concepts, cur, end, 91 * k, 10 + 4 * k)
                before = facts.duration(concepts, cur, prev_end, 91 * (k - 1), 10 + 4 * (k - 1))
                out[field] = val(ytd) - val(before) if ytd is not None and before is not None else None
            else:
                out[field] = val(f)
        out["eps"] = val(facts.duration(PER_SHARE["eps"], cur + "/shares", end, days, slack))
        out["sharesDil"] = val(facts.duration(SHARES["sharesDil"], "shares", end, days, slack))
        return out

    def balance(end):
        b = {k: val(facts.instant(c, cur, end)) for k, c in INSTANT.items()}
        if b["liab"] is None and b["_liabEq"] is not None and b["_equityAll"] is not None:
            b["liab"] = b["_liabEq"] - b["_equityAll"]
        long_term = b["_ltd"] if b["_ltd"] is not None else (None if b["_ltdNon"] is None else b["_ltdNon"] + (b["_ltdCur"] or 0))
        b["debt"] = b["_debtAll"] if b["_debtAll"] is not None else (None if long_term is None else long_term + (b["_short"] or 0))
        return {k: v for k, v in b.items() if not k.startswith("_")}

    def finish(p):
        if p.get("gp") is None and p.get("rev") is not None and p.get("cogs") is not None:
            p["gp"] = p["rev"] - p["cogs"]
        for k in ("capex", "buyback", "div"):
            if p.get(k) is not None:
                p[k] = abs(p[k])
        p["fcf"] = p["cfo"] - p["capex"] if p.get("cfo") is not None and p.get("capex") is not None else None
        for k in ORDER:
            v = p.get(k)
            p[k] = None if v is None else (round(v, 3) if k == "eps" else int(round(v)))
        return p

    def source(end, days, slack):
        f = facts.duration(DUR["ni"] + DUR["rev"], cur, end, days, slack)
        return (f.get("form"), f.get("filed")) if f else (None, None)

    def quarter(fy, k, q, prev_end):
        form, filed = source(q, 91, 14)
        f = facts.duration(DUR["ni"] + DUR["rev"], cur, q, 91, 14)
        qp = {"fy": fy, "fp": "Q" + str(k), "label": "Q%d FY%s" % (k, str(fy)[2:]), "start": f["start"] if f else (day(q) - timedelta(days=90)).isoformat(),
              "end": q, "form": form, "filed": filed, "derived": False}
        qp.update(flows(q, 91, 14, k, prev_end))
        qp.update(balance(q))
        return finish(qp)

    annual, quarterly = [], []
    for i, end in enumerate(year_ends):
        y = years[end]
        form, filed = source(end, 365, 20)
        p = {"fy": y["fy"], "fp": "FY", "label": "FY" + str(y["fy"])[2:], "start": y["start"], "end": end, "form": form, "filed": filed, "derived": False}
        p.update(flows(end, 365, 20))
        p.update(balance(end))
        annual.append(finish(p))
        before = year_ends[i - 1] if i else (day(y["start"]) - timedelta(days=1)).isoformat()
        done = {}
        for q in [q for q in quarter_ends if before < q < end and (day(end) - day(q)).days > 45]:
            k = round((day(q) - day(before)).days / 91.25)
            if k in (1, 2, 3) and k not in done:
                done[k] = quarter(y["fy"], k, q, done[k - 1]["end"] if k - 1 in done else None)
        quarterly.extend(done[k] for k in sorted(done))
        if 3 in done:                      # the fourth quarter: the year minus the first nine months
            q3 = done[3]
            q4 = {"fy": y["fy"], "fp": "Q4", "label": "Q4 FY" + str(y["fy"])[2:], "start": (day(q3["end"]) + timedelta(days=1)).isoformat(), "end": end,
                  "form": p["form"], "filed": p["filed"], "derived": True}
            nine = flows(q3["end"], 273, 22, direct_only=True)
            for field in DUR:
                first9 = nine[field]
                if first9 is None and all(k in done and done[k].get(field) is not None for k in (1, 2, 3)):
                    first9 = sum(done[k][field] for k in (1, 2, 3))
                year_raw = val(facts.duration(DUR[field], cur, end, 365, 20))
                q4[field] = year_raw - first9 if year_raw is not None and first9 is not None else None
            q4["eps"] = None
            q4["sharesDil"] = None
            if q4.get("gp") is None and p.get("gp") is not None and all(k in done and done[k].get("gp") is not None for k in (1, 2, 3)):
                q4["gp"] = p["gp"] - sum(done[k]["gp"] for k in (1, 2, 3))
            q4.update(balance(end))
            q4 = finish(q4)
            if q4["rev"] is not None and (q4["rev"] < 0 or (p["rev"] and p["rev"] > 0 and q4["rev"] > 0.9 * p["rev"])):
                for field in list(DUR) + ["gp", "fcf"]:
                    q4[field] = None      # the subtraction gave something a quarter cannot be: better nothing than a wrong figure
            quarterly.append(q4)
    if year_ends:                           # quarters of the year that is still running
        last, y = year_ends[-1], years[year_ends[-1]]
        done = {}
        for q in [q for q in quarter_ends if q > last]:
            k = round((day(q) - day(last)).days / 91.25)
            if k in (1, 2, 3) and k not in done:
                done[k] = quarter(y["fy"] + 1, k, q, done[k - 1]["end"] if k - 1 in done else None)
        quarterly.extend(done[k] for k in sorted(done))
    return annual[-6:], quarterly[-12:]


def shares_out(facts, latest_end):
    rows = facts.dei.get("EntityCommonStockSharesOutstanding", {}).get("units", {}).get("shares", [])
    rows = [r for r in rows if isinstance(r.get("val"), (int, float)) and r.get("end")]
    if not rows:
        return None
    newest = max(r["end"] for r in rows)
    same = {r["val"] for r in rows if r["end"] == newest}
    if len(same) != 1 or (latest_end and abs((day(newest) - day(latest_end)).days) > 250):
        return None                        # several share classes, or an old cover page: not sure enough
    return {"value": int(same.pop()), "asOf": newest}


def problems(doc):
    """What is wrong with one company file, as plain sentences. Empty when it is fine."""
    out = []
    for key in ("sym", "cik", "name", "currency", "updated", "source", "filingsUrl"):
        if not isinstance(doc.get(key), str) or not doc[key]:
            out.append("missing " + key)
    if not isinstance(doc.get("annual"), list) or not isinstance(doc.get("quarterly"), list) or not isinstance(doc.get("notes"), list):
        return out + ["annual, quarterly or notes is not a list"]
    for name in ("annual", "quarterly"):
        seen, last = set(), ""
        for p in doc[name]:
            for k in ORDER:
                v = p.get(k, "absent")
                if v == "absent" or not (v is None or (isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float("inf"))):
                    out.append(f"{p.get('label')}: {k} is not a number or null")
            if p.get("end", "") <= last or p.get("label") in seen:
                out.append(f"{p.get('label')}: periods are out of order or repeated")
            last = p.get("end", "")
            seen.add(p.get("label"))
            if None not in (p.get("gp"), p.get("rev"), p.get("cogs")) and abs(p["gp"] - (p["rev"] - p["cogs"])) > 0.02 * abs(p["rev"]) + 1:
                out.append(f"{p.get('label')}: gross profit is not revenue minus cost")
            if None not in (p.get("assets"), p.get("liab"), p.get("equity")) and p["assets"] < (p["liab"] + p["equity"]) * 0.98 - 1:
                out.append(f"{p.get('label')}: assets are below liabilities plus equity")
    by_year = {}
    for p in doc["quarterly"]:
        by_year.setdefault(p.get("fy"), []).append(p)
    for a in doc["annual"]:
        qs = by_year.get(a.get("fy"), [])
        if len(qs) == 4 and a.get("rev") is not None and all(q.get("rev") is not None for q in qs):
            if abs(sum(q["rev"] for q in qs) - a["rev"]) > 0.005 * abs(a["rev"]) + 4:
                out.append(f"{a.get('label')}: the four quarters do not add up to the year")
    return out


def figures(sym, cik, info, raw, today):
    """From what the SEC holds on one company to our compact figures. `info` is the company's submissions header
    (name, sic, sicDescription) and `raw` its company facts, both already read from JSON; it makes no difference
    whether they came from single downloads or from the SEC's bulk files. Returns (meta, doc); doc is None when
    there is nothing to show. Nothing is fetched here."""
    name, sic = tidy_name(info.get("name") or sym), str(info.get("sic") or "")
    sector = str(info.get("sicDescription") or "").strip()
    sector = sector if sector != sector.upper() else sector.capitalize()
    meta = {"name": name, "sector": sector[:60], "sic": sic}
    if not raw:
        return meta, None
    facts = Facts(raw)
    annual, quarterly = build_periods(facts)
    if not annual or all(p["ni"] is None and p["rev"] is None for p in annual):
        return meta, None
    notes = ["Net income is the figure that belongs to the company's shareholders.",
             "Debt is long-term debt plus short-term borrowings as the company tags them. Some companies include finance leases in that tag."]
    for p in annual + quarterly:           # a doubtful figure is dropped, with a note, never published
        if None not in (p["gp"], p["rev"], p["cogs"]) and abs(p["gp"] - (p["rev"] - p["cogs"])) > 0.02 * abs(p["rev"]) + 1:
            p["cogs"] = None
            notes.append(p["label"] + ": the cost of revenue tag did not agree with the reported gross profit, so cost of revenue is left out.")
        if None not in (p["assets"], p["liab"], p["equity"]) and p["assets"] < (p["liab"] + p["equity"]) * 0.98 - 1:
            p["liab"] = None
            notes.append(p["label"] + ": total liabilities did not fit the balance sheet, so they are left out.")
    by_year = {}
    for q in quarterly:
        by_year.setdefault(q["fy"], []).append(q)
    for a in annual:                       # restated quarters that no longer add up to the year: the worked-out quarter goes
        qs = by_year.get(a["fy"], [])
        if len(qs) == 4 and a["rev"] is not None and all(q["rev"] is not None for q in qs) and abs(sum(q["rev"] for q in qs) - a["rev"]) > 0.005 * abs(a["rev"]) + 4:
            for field in list(DUR) + ["fcf"]:
                qs[3][field] = None
            notes.append(qs[3]["label"] + ": the reported quarters do not add up to the year, so this quarter's figures are left out.")
    if sic[:2] in ("60", "61", "62", "63", "64"):
        notes.append("A bank, broker or insurer: cost of revenue, gross profit and current assets do not apply and are left empty.")
    forms = sorted({p["form"] for p in annual + quarterly if p["form"]})
    if any(f.startswith(("20-F", "40-F")) for f in forms):
        notes.append("A foreign company that reports once a year to the SEC, in " + facts.currency + ". Quarterly figures may be missing.")
    if any(p["derived"] for p in quarterly):
        notes.append("Fourth quarters are worked out as the year minus the first nine months, so they carry no earnings per share.")
    doc = {"sym": sym, "cik": cik, "name": name, "sector": meta["sector"], "sic": sic, "currency": facts.currency, "fyEnd": annual[-1]["end"][5:], "updated": today,
           "source": "SEC EDGAR, XBRL company facts", "forms": forms,
           "filingsUrl": f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={cik}&type=10-K&dateb=&owner=include&count=40",
           "annual": annual, "quarterly": quarterly, "sharesOut": shares_out(facts, (quarterly or annual)[-1]["end"]), "publicFloat": public_float(facts), "notes": notes}
    return meta, doc


def make_company(sym, cik, sec, today):
    """The same, for one company fetched by itself."""
    sub = sec.get(f"https://data.sec.gov/submissions/CIK{cik}.json", f"submissions-{cik}")
    raw = sec.get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json", f"facts-{cik}")
    return figures(sym, cik, json.loads(sub) if sub else {}, json.loads(raw) if raw else None, today)


def public_float(facts):
    """The value of the shares held by the public, as the company states it on the cover of its annual report."""
    rows = facts.dei.get("EntityPublicFloat", {}).get("units", {}).get("USD", [])
    rows = [r for r in rows if isinstance(r.get("val"), (int, float)) and r.get("end") and r["val"] > 0]
    if not rows:
        return None
    best = max(rows, key=lambda r: (r["end"], r.get("filed", "")))
    return {"value": int(best["val"]), "asOf": best["end"]}


# One line of the screener: the latest fiscal year in a few figures. Amounts are in millions of the reporting currency.
ROW = ["sym", "name", "sector", "cur", "fy", "end", "rev", "g1", "g5", "gm", "om", "nm", "ni", "eps", "roe", "fcf", "de", "dps", "dgy", "float", "sh", "cik"]


def screener_row(doc):
    """From one company's figures (as figures() gives them) to its screener line, in the order of ROW."""
    years = doc["annual"]
    p, b = years[-1], (years[-2] if len(years) > 1 else {})

    def mil(v):
        return None if v is None else round(v / 1e6, 1)

    def share(part, whole):
        return round(100 * part / whole, 1) if part is not None and whole is not None and whole > 0 else None

    rev, before = p["rev"], b.get("rev")
    g1 = round(100 * (rev / before - 1), 1) if rev is not None and before is not None and before > 0 else None
    g5 = None
    if len(years) >= 6 and rev is not None and rev > 0 and years[-6]["rev"] is not None and years[-6]["rev"] > 0:
        g5 = round(100 * ((rev / years[-6]["rev"]) ** 0.2 - 1), 1)
    equity = p["equity"] if b.get("equity") is None or p["equity"] is None else (p["equity"] + b["equity"]) / 2
    roe = round(100 * p["ni"] / equity, 1) if p["ni"] is not None and equity is not None and equity > 0 else None
    de = round(p["debt"] / p["equity"], 2) if p["debt"] is not None and p["equity"] is not None and p["equity"] > 0 else None
    dps = round(p["div"] / p["sharesDil"], 2) if p["div"] is not None and p["sharesDil"] else None
    paid = [y["div"] / y["sharesDil"] if y["div"] is not None and y["sharesDil"] else None for y in years]
    raised = 0                             # how many years in a row the dividend per share went up, counted back from the latest
    while raised < len(paid) - 1 and paid[-1 - raised] is not None and paid[-2 - raised] is not None and paid[-1 - raised] > paid[-2 - raised] > 0:
        raised += 1
    flt = doc.get("publicFloat")
    shares = doc["sharesOut"]["value"] if doc.get("sharesOut") else p["sharesDil"]
    return [doc["sym"], doc["name"], doc["sector"], doc["currency"], p["label"], p["end"], mil(rev), g1, g5, share(p["gp"], rev), share(p["opi"], rev),
            share(p["ni"], rev), mil(p["ni"]), p["eps"], roe, mil(p["fcf"]), de, dps, raised, mil(flt["value"]) if flt else None, mil(shares), int(doc["cik"])]


BULK = {"companyfacts.zip": "https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip",
        "submissions.zip": "https://www.sec.gov/Archives/edgar/daily-index/bulkdata/submissions.zip"}
LISTED = ("Nasdaq", "NYSE", "CBOE", "TXSE")


def build_screener(sec, today, own):
    """Every exchange-listed company in the SEC's nightly bulk files, one line each, into research/screener.json.
    The two bulk files are over a gigabyte each: they stay under .cache/ and are never part of the site."""
    import zipfile
    paths = {name: sec.fetch_file(url, CACHE / name, 7 * 86400) for name, url in BULK.items()}
    listing = json.loads(sec.get("https://www.sec.gov/files/company_tickers_exchange.json", "company_tickers_exchange", max_age=7 * 86400))
    at = {f: i for i, f in enumerate(listing["fields"])}
    chosen = {}                            # one ticker per company: the one traded on the paper desk, else the first listed
    for r in listing["data"]:
        if r[at["exchange"]] not in LISTED:
            continue
        cik, sym = int(r[at["cik"]]), str(r[at["ticker"]]).upper().replace("-", ".")
        if cik not in chosen or (sym in own and chosen[cik] not in own):
            chosen[cik] = sym
    rows, skipped, old = [], 0, (date.fromisoformat(today) - timedelta(days=900)).isoformat()
    with zipfile.ZipFile(paths["companyfacts.zip"]) as zf, zipfile.ZipFile(paths["submissions.zip"]) as zs:
        have_f, have_s = set(zf.namelist()), set(zs.namelist())
        for n, (cik, sym) in enumerate(sorted(chosen.items())):
            name = "CIK%010d.json" % cik
            if name not in have_f or name not in have_s:
                continue
            try:
                info = json.loads(zs.read(name))
                if str(info.get("sic")) in ("6221", "6726"):
                    continue               # funds and commodity pools are not companies
                meta, doc = figures(sym, "%010d" % cik, info, json.loads(zf.read(name)), today)
            except (ValueError, KeyError, TypeError, ArithmeticError):
                skipped += 1
                continue
            if not doc or doc["annual"][-1]["end"] < old or problems(doc):
                skipped += bool(doc)
                continue
            rows.append(screener_row(doc))
            if n % 500 == 0:
                print(f"  {n} of {len(chosen)} companies read", flush=True)
    rows.sort(key=lambda r: (r[ROW.index("cur")] != "USD", -(r[ROW.index("rev")] or 0)))   # dollar reporters first: amounts in other currencies do not compare
    snapshot = datetime.fromtimestamp(paths["companyfacts.zip"].stat().st_mtime, timezone.utc).date().isoformat()
    out = {"updated": today, "snapshot": snapshot, "source": "SEC EDGAR, XBRL company facts (nightly bulk file)", "cols": ROW, "rows": rows}
    write_atomic(OUT / "screener.json", json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    print(f"Screener: {len(rows)} companies written, {skipped} left out (old, empty or doubtful figures).")


def file_name(sym):
    return re.sub(r"[^A-Za-z0-9]", "-", sym) + ".json"


def check_all():
    bad = 0
    try:
        uni = json.loads((OUT / "universe.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        print("universe.json is missing or not readable")
        return 1
    for row in uni.get("list", []):
        path = OUT / file_name(row["sym"])
        found = []
        if bool(row.get("research")) != path.is_file():
            found.append("universe.json and the files disagree")
        if set(row) != {"sym", "name", "cls", "sector", "research"}:
            found.append("unexpected fields in universe.json")
        if path.is_file():
            try:
                found += problems(json.loads(path.read_text(encoding="utf-8")))
            except ValueError:
                found.append("not readable")
        for line in found:
            print(f"{row['sym']}: {line}")
        bad += len(found)
    print(f"Checked {len(uni.get('list', []))} tickers: {bad} problem(s).")
    return 1 if bad else 0


def kraken_tickers():
    r = requests.get(KRAKEN_PAIRS, headers={"User-Agent": KRAKEN_UA}, timeout=30)
    out = set()
    for v in r.json().get("result", {}).values():
        name = str(v.get("wsname", ""))
        m = re.fullmatch(r"([A-Z0-9][A-Z0-9.\-]{0,10})x/USD", name)
        if m and "SPV" not in name and "SPV" not in str(v.get("base", "")) and "SPV" not in str(v.get("altname", "")):
            out.add(m.group(1))
    return out


def main():
    ap = argparse.ArgumentParser(description="Company figures for the beta Research page, from SEC EDGAR.")
    ap.add_argument("--only", nargs="+", metavar="SYM", default=[], help="redo only these tickers")
    ap.add_argument("--offline", action="store_true", help="use only the downloads already saved")
    ap.add_argument("--check", action="store_true", help="only check the files that are there")
    ap.add_argument("--kraken", action="store_true", help="ask Kraken which share tokens it offers and add new tickers")
    ap.add_argument("--screener", action="store_true", help="build the screener's list of all listed companies from the SEC's bulk files")
    ap.add_argument("--identity-file", help="a file with the contact line the SEC asks for")
    args = ap.parse_args()
    if args.check:
        return check_all()
    try:
        rows = {r["sym"]: r for r in json.loads((OUT / "universe.json").read_text(encoding="utf-8"))["list"]}
    except (OSError, ValueError, KeyError):
        rows = {}
    if args.kraken and not args.offline:
        try:
            for sym in sorted(kraken_tickers() - set(rows)):
                rows[sym] = {"sym": sym, "name": sym, "cls": "stock", "sector": "", "research": False}
        except (requests.RequestException, ValueError):
            print("Kraken could not be reached: the list of tickers stays as it was.")
    if not rows:
        raise Stop("There is no list of tickers yet. Run once with --kraken.")
    sec = Sec("offline" if args.offline else read_identity(args.identity_file), offline=args.offline)
    tickers = json.loads(sec.get("https://www.sec.gov/files/company_tickers.json", "company_tickers", max_age=7 * 86400))
    by_ticker = {str(v["ticker"]).upper(): v for v in tickers.values()}
    today = datetime.now(timezone.utc).date().isoformat()
    if args.screener:
        build_screener(sec, today, set(rows))
        return 0
    written, without, trouble = 0, [], []
    for sym in [s.upper() for s in args.only] or sorted(rows):
        if sym not in rows:
            print(f"{sym}: not on the list")
            continue
        row, path = rows[sym], OUT / file_name(sym)
        hit = by_ticker.get(sym.replace(".", "-")) or by_ticker.get(sym)
        doc = None
        if sym in FUNDS:
            row.update(name=FUNDS[sym][0], cls="etf", sector=FUNDS[sym][1])
        elif hit:
            try:
                meta, doc = make_company(sym, str(hit["cik_str"]).zfill(10), sec, today)
            except LookupError as err:
                trouble.append(f"{sym}: {err}")
                print(f"{sym}: {err}; kept as it was")
                continue
            fund = not doc and (meta["sic"] in ("6221", "6726") or re.search(r"\b(ETF|Trust|Fund|Shares)\b", meta["name"]) is not None)
            row.update(name=meta["name"], sector="Fund" if fund else meta["sector"], cls="etf" if fund else "stock")
        if doc:
            found = problems(doc)
            if found:
                trouble.append(f"{sym}: " + "; ".join(found[:3]))
                doc = None
        if doc:
            write_atomic(path, json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
            written += 1
            print(f"{sym}: {doc['name']}, {len(doc['annual'])} years, {len(doc['quarterly'])} quarters")
        else:
            if path.is_file():
                path.unlink()
            without.append(sym)
            print(f"{sym}: no company figures" + ("" if hit or sym in FUNDS else " (not on the SEC's ticker list)"))
        row["research"] = bool(doc)
    out = {"updated": today, "list": [{k: rows[s][k] for k in ("sym", "name", "cls", "sector", "research")} for s in sorted(rows)]}
    write_atomic(OUT / "universe.json", json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    print(f"\nWritten: {written} companies. Without figures: {len(without)}. Asked the SEC {sec.asked} times.")
    if trouble:
        print("Problems:\n  " + "\n  ".join(trouble))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Stop as stop:
        sys.exit(str(stop))
