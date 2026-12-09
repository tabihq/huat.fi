"""Local preview of the built site, only reachable from this computer.

    python serve.py [port]        (default 8790)

It behaves like the web host: asking for /chart opens chart.html, so the clean
addresses used in the pages' links work here too. Not used on the live site.
"""
import functools
import http.server
import json
import os
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SITE = HERE / "site"
# Two extra folders, served on your own computer only and never part of the published site:
#   /_tests/  the self-checks of the beta scripts (tests/)        /_src/  the beta scripts as they are being edited (src-beta/)
# And /_wait?ms=3000, which answers "ok" after that long (30 seconds at most). A self-check that has to let real time
# pass, for a live price to arrive, asks for it: the test browser fast-forwards its clock except while a request is open.
# Any page asked for with ?_hold=8000 gets a hidden picture added that takes that long to arrive, so the page counts as
# "still loading" for 8 real seconds: tests/browser.py --real uses this to watch a page run at true speed.
#   /_dev/    the beta pages put together on the spot from src-beta/, so an edit shows on the next reload with no
#             build in between: /_dev/trade is src-beta/trade.html inside base.html, and its scripts, stylesheet and
#             company figures come straight from src-beta/ too.
LOCAL = {"/_tests/": HERE / "tests", "/_src/": HERE / "src-beta", "/_dev/": HERE / "src-beta"}


def dev_page(name: str) -> bytes:
    """One beta page, made the way build.py makes it, from the files as they are right now."""
    import build   # here and not at the top: the preview should start even while build.py is being changed
    pages = build.PAGES
    file, title = next(((f, t) for f, _, t in pages if f == f"{name}.html"), (f"{name}.html", name.capitalize()))
    body = (build.BETA_SRC / file).read_text(encoding="utf-8")
    try:   # the day's data of the last full build, for pages that show any
        saved = json.loads(build.TOKENS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {"tokens": {}, "built": "not built yet"}
    for key, value in saved["tokens"].items():
        body = body.replace(key, value)
    html = build.render(file, title, body, saved["built"], build.BETA_SRC, f"{build.SITE_URL}/{build.BETA_PATH}",
                        f"{build.TAB_NAME} beta", pages)
    return html.encode("utf-8")


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/_wait"):
            asked = re.search(r"[?&]ms=(\d{1,6})", self.path)
            time.sleep(min(int(asked.group(1)) if asked else 1000, 30000) / 1000)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
            return
        plain = self.path.split("?")[0].split("#")[0]
        hold = re.search(r"[?&]_hold=(\d{1,6})", self.path)
        dev = re.fullmatch(r"/_dev/([a-z]*)(?:\.html)?", plain)
        body = None
        if dev and dev.group(1) != "base" and (LOCAL["/_dev/"] / f"{dev.group(1) or 'index'}.html").is_file():
            body = dev_page(dev.group(1) or "index")
        elif hold:
            page = self.translate_path(self.path)
            if page.endswith(".html") and os.path.isfile(page):
                body = Path(page).read_bytes()
        if body is None:
            return super().do_GET()
        if hold:
            body += f'<img src="/_wait?ms={hold.group(1)}" alt="" hidden>'.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        if self.path.startswith(("/_tests/", "/_src/", "/_dev/", "/_wait")):   # always the file as it is on disk right now
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        plain = path.split("?")[0].split("#")[0]
        for prefix, folder in LOCAL.items():
            if plain.startswith(prefix):
                rest = plain[len(prefix):].replace("..", "")
                if prefix == "/_dev/" and rest.startswith("data/") and not (folder / rest).exists():
                    return str(SITE / "beta" / rest)   # figures that build.py makes (data/fx.json): those of the last build
                return str(folder / rest)
        full = super().translate_path(path)
        if not os.path.exists(full) and os.path.isfile(full + ".html"):
            return full + ".html"
        return full


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    if not SITE.is_dir():
        sys.exit("No site folder yet: run  python build.py  first.")
    handler = functools.partial(Handler, directory=str(SITE))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"Preview at http://127.0.0.1:{port}/   (Ctrl+C to stop)")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
