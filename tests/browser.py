"""Open a page in a browser that shows no window: run the self-checks, read a page's text, or save a picture of it.

    python tests/browser.py run                        run every tests/test_*.html and say what passed
    python tests/browser.py run test_paper.html -v     run one, listing every check
    python tests/browser.py text URL [--id out]        print the text of a page, or of the element with that id
    python tests/browser.py dom  URL                   print the page's final HTML
    python tests/browser.py shot URL OUT.png [--size 1440x900] [--scale 2]     save a picture of the page
    python tests/browser.py text _tests/live_market.html --id out --real 15    let a live page run 15 true seconds first

A URL without http:// is a page of the local preview:  beta/trade?mock=1  or  _tests/test_paper.html
(no leading slash: some shells turn /beta/trade into a folder path). The preview also has  _dev/trade , which is the
beta page put together on the spot from src-beta/, so a change shows without building first.

It uses the Edge or Chrome that is already installed on this computer and downloads nothing. Every call starts
that browser with a fresh, empty profile and throws the profile away afterwards: nothing is remembered between
runs and your own browser, with its history and sign-ins, is not touched.

--wait is how far the page's clock is run ahead, in milliseconds, before the result is read. Nothing really waits
that long: the page's timers fire at once, one after another, while anything loading from the network is waited for.
That is right for self-checks that use made-up prices, and wrong for a page that reads live prices: with its timers
firing at once, such a page would ask the price service many times a second. So a page that reads live prices is
only opened with --real N instead, which lets it run for N true seconds (30 at most) at normal speed.
Add --console to also see what the page wrote to the browser's console.

The pages come from the local preview (python serve.py), which this starts by itself when it is not running yet.
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
PORT = 8790
BASE = f"http://localhost:{PORT}"


def find_browser() -> str:
    for name in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    for root in filter(None, (os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"))):
        for tail in ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"):
            if (Path(root) / tail).is_file():
                return str(Path(root) / tail)
    for path in ("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        if os.path.isfile(path):
            return path
    sys.exit("No Edge or Chrome was found on this computer.")


def full(url: str) -> str:
    """A full address is used as it is; anything else is a page of the local preview (beta/trade, _tests/test_paper.html)."""
    if "://" in url:
        return url
    if re.match(r"[A-Za-z]:[\\/]", url):   # Git Bash rewrites an argument like /beta/trade into a Windows folder path
        sys.exit(f"That is a folder path, not a page: {url}\nWrite the page without the leading slash, like  beta/trade")
    return f"{BASE}/{url.lstrip('/')}"


# Pages that read live prices unless their address says mock=1: the three desk pages, and any tests/live_*.html.
LIVE = re.compile(r"/((beta|_dev)/(trade|portfolio|research)|_tests/live_)")


def browse(url: str, *extra: str, wait: int = 20000, real: int = 0, console: bool = False, limit: int = 240) -> str:
    """Loads the page and gives back what the browser printed (the HTML, for --dump-dom).

    Normally the page's clock is run `wait` ms ahead at once. With `real` the page runs that many true seconds instead."""
    address = full(url)
    if LIVE.search(address) and "mock=1" not in address and not real:
        sys.exit(f"{url} reads live prices, and fast-forwarding its clock would flood the price service.\n"
                 "Open it with  --real 15  (true speed), or add  ?mock=1  to its address for made-up prices.")
    profile = tempfile.mkdtemp(prefix="huat-browser-")
    command = [find_browser(), "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
               "--hide-scrollbars", "--disable-extensions", f"--user-data-dir={profile}"]
    if real:
        address += ("&" if "?" in address else "?") + f"_hold={min(real, 30) * 1000}"
    else:
        command.append(f"--virtual-time-budget={wait}")
    if console:
        command += ["--enable-logging=stderr", "--v=0"]
    try:
        done = subprocess.run([*command, *extra, address], capture_output=True, timeout=limit)
    except subprocess.TimeoutExpired:
        sys.exit(f"The browser did not finish within {limit} seconds: {url}")
    finally:
        for _ in range(10):   # the browser lets go of its profile a moment after it exits
            shutil.rmtree(profile, ignore_errors=True)
            if not os.path.exists(profile):
                break
            time.sleep(0.3)
    if console:
        said = [line for line in done.stderr.decode("utf-8", "replace").splitlines() if "CONSOLE" in line]
        print("\n".join(said) if said else "(the page wrote nothing to the console)", file=sys.stderr)
    return done.stdout.decode("utf-8", "replace")


class Text(HTMLParser):
    """Collects the text inside one element, or inside the whole page, leaving out scripts and styles."""
    BREAKS = {"p", "div", "tr", "li", "br", "h1", "h2", "h3", "h4", "pre", "section", "table", "dt", "dd", "option"}
    EMPTY = {"br", "hr", "img", "input", "meta", "link", "source", "wbr", "col", "area", "base", "embed", "track"}

    def __init__(self, wanted: str | None):
        super().__init__(convert_charrefs=True)
        self.wanted, self.depth, self.hidden, self.parts = wanted, 0 if wanted else 1, 0, []

    def handle_starttag(self, tag, attrs):
        if tag in self.BREAKS and self.depth:
            self.parts.append("\n")
        if tag in self.EMPTY:
            return
        if self.depth:
            self.depth += 1
        elif dict(attrs).get("id") == self.wanted:
            self.depth = 1
        if tag in ("script", "style", "template"):
            self.hidden += 1

    def handle_endtag(self, tag):
        if tag in self.EMPTY:
            return
        if tag in ("script", "style", "template") and self.hidden:
            self.hidden -= 1
        if self.depth and self.wanted:
            self.depth -= 1
        if tag in ("td", "th") and self.depth:
            self.parts.append("\t")

    def handle_data(self, data):
        if self.depth and not self.hidden:
            self.parts.append(data)


def text_of(html: str, wanted: str | None = None) -> str:
    reader = Text(wanted)
    reader.feed(html)
    lines = [re.sub(r"[ \t]+$", "", line) for line in "".join(reader.parts).splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def preview():
    """Makes sure the local preview answers; gives back a function that stops it again if this call started it."""
    def up() -> bool:
        try:
            urllib.request.urlopen(BASE + "/_tests/harness.js", timeout=3).close()
            return True
        except OSError:
            return False

    if up():
        return lambda: None
    if not (HERE.parent / "site").is_dir():
        sys.exit("No site folder yet: run  python build.py  first.")
    server = subprocess.Popen([sys.executable, str(HERE.parent / "serve.py"), str(PORT)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        if up():
            return server.terminate
        time.sleep(0.2)
    server.terminate()
    sys.exit("The local preview did not start.")


def run(names: list[str], wait: int, verbose: bool, console: bool) -> int:
    pages = names or sorted(p.name for p in HERE.glob("test_*.html"))
    bad = 0
    for name in pages:
        html = browse(f"/_tests/{name}", "--dump-dom", wait=wait, console=console)
        root = re.search(r"<html[^>]*>", html)
        marks = dict(re.findall(r'data-(tests|passed|failed)="([^"]*)"', root.group(0))) if root else {}
        report = text_of(html, "out")
        if marks.get("tests") != "done":
            bad += 1
            print(f"FAIL {name}: it did not finish (a script error, or it needs a longer --wait)")
            print("     " + (report or "(nothing was written to the page)").replace("\n", "\n     "))
            continue
        failed, passed = int(marks.get("failed", 0)), int(marks.get("passed", 0))
        bad += 1 if failed else 0
        print(f"{'FAIL' if failed else 'ok  '} {name}: {passed} passed" + (f", {failed} failed" if failed else ""))
        for line in report.splitlines():
            if verbose or line.startswith(("FAIL", "       ")):
                print("     " + line)
    return 1 if bad else 0


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("what", choices=["run", "text", "dom", "shot"])
    parser.add_argument("rest", nargs="*")
    parser.add_argument("--wait", type=int, help="ms the page's clock is run ahead (default 20000; 60000 for run)")
    parser.add_argument("--real", type=int, default=0, help="run the page this many true seconds instead (30 at most)")
    parser.add_argument("--id", help="for text: only the element with this id")
    parser.add_argument("--size", default="1440x900", help="for shot: width x height of the window")
    parser.add_argument("--scale", default="1", help="for shot: 2 gives a sharper, twice as large picture")
    parser.add_argument("--console", action="store_true", help="also print what the page wrote to the console")
    parser.add_argument("-v", "--verbose", action="store_true", help="for run: list every check, not only the failed ones")
    args = parser.parse_args()

    stop = preview()
    try:
        if args.what == "run":
            sys.exit(run(args.rest, args.wait or 60000, args.verbose, args.console))
        if not args.rest:
            parser.error("give the address of the page")
        url = args.rest[0]
        if args.what == "shot":
            if len(args.rest) < 2:
                parser.error("give the file to save the picture to")
            out = Path(args.rest[1]).resolve()
            width, height = args.size.lower().split("x")
            browse(url, f"--screenshot={out}", f"--window-size={width},{height}",
                   f"--force-device-scale-factor={args.scale}", wait=args.wait or 20000, real=args.real, console=args.console)
            print(f"Saved {out}" if out.is_file() else "No picture was saved.")
        else:
            html = browse(url, "--dump-dom", wait=args.wait or 20000, real=args.real, console=args.console)
            print(html if args.what == "dom" else text_of(html, args.id))
    finally:
        stop()


if __name__ == "__main__":
    main()
