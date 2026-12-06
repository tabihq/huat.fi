"""Local preview of the built site, only reachable from this computer.

    python serve.py [port]        (default 8790)

It behaves like the web host: asking for /chart opens chart.html, so the clean
addresses used in the pages' links work here too. Not used on the live site.
"""
import functools
import http.server
import os
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent / "site"


class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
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
