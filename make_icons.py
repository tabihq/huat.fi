"""Draws the site's tab icon, a huat kueh (the steamed "prosperity cake" whose top splits open), and writes it
to src/ as favicon.svg, favicon.ico and apple-touch-icon.png.

Run by hand only when the drawing changes:  python make_icons.py   (needs Pillow; the site build does not).
The shapes are listed once, on a 64 x 64 grid, and both the SVG and the bitmaps are made from that list.
"""
from pathlib import Path

from PIL import Image, ImageDraw

SRC = Path(__file__).resolve().parent / "src"
DARK = "#0d1117"  # backdrop of the phone home-screen icon, which may not be see-through

CUP, PLEAT = "#f6e2bd", "#c9a676"
PINK, DEEP, LIGHT, SHINE = "#f0477c", "#d92f68", "#ff86aa", "#ffc3d5"

SHAPES = [  # drawn in this order
    ("poly", [(13, 38), (51, 38), (46, 60), (18, 60)], CUP),            # paper cup
    ("line", (20.5, 40, 23, 60), PLEAT, 1.8),                           # its pleats
    ("line", (26.5, 40, 27.5, 60), PLEAT, 1.8),
    ("line", (32, 40, 32, 60), PLEAT, 1.8),
    ("line", (37.5, 40, 36.5, 60), PLEAT, 1.8),
    ("line", (43.5, 40, 41, 60), PLEAT, 1.8),
    ("rrect", (9, 28, 55, 42), 7, DEEP),                                # cake swelling over the rim
    ("ellipse", (32, 19, 11.5, 14), LIGHT),                             # the paler inside, showing where the top has split
    ("ellipse", (19, 26, 13, 13.5), PINK),                              # left petal of the split top
    ("ellipse", (45, 26, 13, 13.5), PINK),                              # right petal
    ("ellipse", (14.5, 19, 4, 2.6), SHINE),                             # shine
]


def svg() -> str:
    out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">', "<title>huat kueh</title>"]
    for s in SHAPES:
        kind = s[0]
        if kind == "poly":
            out.append(f'<polygon points="{" ".join(f"{x},{y}" for x, y in s[1])}" fill="{s[2]}"/>')
        elif kind == "line":
            x1, y1, x2, y2 = s[1]
            out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{s[2]}" stroke-width="{s[3]}"/>')
        elif kind == "rrect":
            x1, y1, x2, y2 = s[1]
            out.append(f'<rect x="{x1}" y="{y1}" width="{x2 - x1}" height="{y2 - y1}" rx="{s[2]}" fill="{s[3]}"/>')
        elif kind == "ellipse":
            cx, cy, rx, ry = s[1]
            out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{s[2]}"/>')
    return "\n".join(out + ["</svg>", ""])


def bitmap(size: int, backdrop: str | None = None, scale: float = 1.0) -> Image.Image:
    """The same drawing as a bitmap: drawn 8 times too large, then shrunk, so the edges come out smooth."""
    big = size * 8
    k = big / 64 * scale
    off = (big - 64 * k) / 2
    img = Image.new("RGBA", (big, big), backdrop or (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def p(x, y):
        return (off + x * k, off + y * k)

    for s in SHAPES:
        kind = s[0]
        if kind == "poly":
            d.polygon([p(x, y) for x, y in s[1]], fill=s[2])
        elif kind == "line":
            x1, y1, x2, y2 = s[1]
            d.line([p(x1, y1), p(x2, y2)], fill=s[2], width=max(1, round(s[3] * k)))
        elif kind == "rrect":
            x1, y1, x2, y2 = s[1]
            d.rounded_rectangle([p(x1, y1), p(x2, y2)], radius=s[2] * k, fill=s[3])
        elif kind == "ellipse":
            cx, cy, rx, ry = s[1]
            d.ellipse([p(cx - rx, cy - ry), p(cx + rx, cy + ry)], fill=s[2])
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    (SRC / "favicon.svg").write_text(svg(), encoding="utf-8")
    # each size is drawn on its own rather than shrunk from the largest, which keeps the 16-pixel one crisp
    bitmap(48).save(SRC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[bitmap(16), bitmap(32)])
    bitmap(180, DARK, 0.78).convert("RGB").save(SRC / "apple-touch-icon.png", optimize=True)
    print("Wrote favicon.svg, favicon.ico and apple-touch-icon.png to", SRC)
