"""Makes the main site (src/) a copy of the beta copy (src-beta/).

    python promote.py             copy beta over the main site
    python promote.py --dry-run   only list what would change

New designs and features are built and tried in src-beta/, which is published under /beta. When they are ready,
this script copies the whole folder to src/, the main site. The copy differs from beta in three places, all in
base.html, the frame every page sits in: search engines may list the main site, its header has no "beta" mark, and
its page foot does not say "Beta design". Nothing else is changed. The names under which a visitor's browser keeps
the layout, the watchlist and the paper account are the same on both, so they carry over between the two.

After running it: python build.py, look at the result (python serve.py), then commit src/.
To undo a promotion, bring src/ back from the commit before it:  git checkout <that commit> -- src
"""
import argparse
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BETA, MAIN = HERE / "src-beta", HERE / "src"

# What the main site's base.html does not have: (the piece, what it is, does it fill a line of its own).
# Each piece must be found exactly once in beta's base.html. If beta's frame is reworded, the script stops with a
# message instead of putting a main site with a beta mark on it, or one hidden from search engines, in place.
CUTS = [
    ('<meta name="robots" content="noindex">', "the line that asks search engines not to list the page", True),
    ('<a class="beta" href="../" title="This is the beta copy, where new designs are tried. Click for the main site.">beta</a>',
     'the "beta" mark in the header', False),
    ("<span>Beta design</span>", 'the words "Beta design" in the page foot', False),
]


def wanted() -> dict[str, bytes]:
    """Every file the main site should have, by its path inside the folder."""
    files = {path.relative_to(BETA).as_posix(): path.read_bytes()
             for path in sorted(BETA.rglob("*")) if path.is_file() and "__pycache__" not in path.parts}
    if "base.html" not in files:
        sys.exit("src-beta/base.html is missing. Nothing was changed.")
    base = files["base.html"].decode("utf-8")
    for piece, what, whole_line in CUTS:
        if base.count(piece) != 1:
            sys.exit(f"src-beta/base.html: expected {what} exactly once, found it {base.count(piece)} times. Nothing was changed.")
        if whole_line:
            base, cut = re.subn(r"(?m)^[ \t]*" + re.escape(piece) + r"[ \t]*\r?\n", "", base)
            if cut != 1:
                sys.exit(f"src-beta/base.html: {what} no longer stands on a line of its own. Nothing was changed.")
        else:
            base = base.replace(piece, "")
    files["base.html"] = base.encode("utf-8")
    return files


def listing(label: str, names: list[str]):
    """One line per file; the files of a sub-folder (company figures, typefaces) as one line with a count."""
    folders: dict[str, int] = {}
    for name in names:
        if "/" in name:
            folders[name.split("/")[0]] = folders.get(name.split("/")[0], 0) + 1
        else:
            print(f"{label:8} {name}")
    for folder, count in folders.items():
        print(f"{label:8} {folder}/  ({count} file{'s' if count != 1 else ''})")


def main():
    ap = argparse.ArgumentParser(description="Copies the beta copy (src-beta/) over the main site (src/).")
    ap.add_argument("--dry-run", action="store_true", help="only list what would change")
    args = ap.parse_args()
    if not BETA.is_dir():
        sys.exit("There is no src-beta folder to copy from.")
    new = wanted()
    old = {p.relative_to(MAIN).as_posix(): p for p in MAIN.rglob("*") if p.is_file()} if MAIN.is_dir() else {}
    added = [n for n in new if n not in old]
    changed = [n for n in new if n in old and old[n].read_bytes() != new[n]]
    removed = [n for n in old if n not in new]
    if not (added or changed or removed):
        print("The main site already matches beta.")
        return
    listing("new", added)
    listing("changed", changed)
    listing("removed", removed)
    count = f"{len(added)} new, {len(changed)} changed, {len(removed)} removed"
    if args.dry_run:
        print(f"{count}. Nothing was written (--dry-run).")
        return
    for name in added + changed:
        target = MAIN / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(new[name])
    for name in removed:
        (MAIN / name).unlink()
    for folder in sorted((p for p in MAIN.rglob("*") if p.is_dir()), reverse=True):
        if not any(folder.iterdir()):
            folder.rmdir()
    print(f"{count} in src/. Next: python build.py, look at the pages (python serve.py), then commit src/.")


if __name__ == "__main__":
    main()
