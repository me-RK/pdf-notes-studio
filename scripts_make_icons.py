"""Generate PDF Notes Studio PWA icons (paper / ink / teal)."""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), "public", "icons")
os.makedirs(OUT, exist_ok=True)
TEAL = (15, 118, 110, 255)
TEAL_DARK = (11, 92, 86, 255)
PAPER = (255, 253, 248, 255)
INK = (27, 34, 42, 255)
LINE = (148, 163, 184, 255)
BLUE = (37, 99, 235, 255)

def draw_icon(size, maskable=False, rounded=True):
    S = 4  # supersample
    n = size * S
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable or not rounded:
        d.rectangle([0, 0, n, n], fill=TEAL)
    else:
        d.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.22), fill=TEAL)
    # subtle darker band at bottom
    band = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    bd.ellipse([-n * 0.3, n * 0.62, n * 1.3, n * 1.6], fill=TEAL_DARK)
    mask = Image.new("L", (n, n), 0)
    md = ImageDraw.Draw(mask)
    if maskable or not rounded:
        md.rectangle([0, 0, n, n], fill=255)
    else:
        md.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.22), fill=255)
    img.paste(band, (0, 0), Image.composite(band.split()[3], Image.new("L", (n, n), 0), mask))
    d = ImageDraw.Draw(img)

    # paper sheet (scaled into safe zone for maskable: central 80%)
    scale = 0.78 if maskable else 1.0
    def X(v): return n * (0.5 + (v - 0.5) * scale)
    def Y(v): return n * (0.5 + (v - 0.5) * scale)
    x0, y0, x1, y1 = X(0.25), Y(0.15), X(0.75), Y(0.85)
    fold = (x1 - x0) * 0.28
    d.polygon([(x0, y0), (x1 - fold, y0), (x1, y0 + fold), (x1, y1), (x0, y1)], fill=PAPER)
    d.polygon([(x1 - fold, y0), (x1, y0 + fold), (x1 - fold, y0 + fold)], fill=(214, 226, 224, 255))
    # handwritten-style lines
    lw = max(2, int(n * 0.022 * scale))
    left = x0 + (x1 - x0) * 0.16
    right = x1 - (x1 - x0) * 0.16
    ys = [0.40, 0.50, 0.60]
    for i, yy in enumerate(ys):
        y = Y(yy)
        r_end = right if i < 2 else left + (right - left) * 0.62
        d.line([(left, y), (r_end, y)], fill=BLUE if i else INK, width=lw)
    # teal check badge
    cx, cy, r = X(0.70), Y(0.76), (x1 - x0) * 0.24
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=TEAL, outline=PAPER, width=max(2, int(n * 0.012)))
    cw = max(2, int(n * 0.028 * scale))
    d.line([(cx - r * 0.48, cy + r * 0.02), (cx - r * 0.12, cy + r * 0.38), (cx + r * 0.52, cy - r * 0.36)], fill=PAPER, width=cw, joint="curve")
    return img.resize((size, size), Image.LANCZOS)

draw_icon(192).save(os.path.join(OUT, "icon-192.png"))
draw_icon(512).save(os.path.join(OUT, "icon-512.png"))
draw_icon(512, maskable=True).save(os.path.join(OUT, "icon-maskable-512.png"))
draw_icon(180, rounded=False).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
print("icons written")
