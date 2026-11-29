"""Draws the app icon (web/img/icon-192.png, icon-512.png, and android sizes later): an indigo tile with a white
figure lifted off a checkered (see-through) background, a dashed cut line around it."""
import math, pathlib
from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
S = 1024


def icon():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=230, fill=(67, 56, 202, 255))
    # checkered see-through square behind the figure
    box = (212, 212, 812, 812)
    cell = 75
    for y in range(box[1], box[3], cell):
        for x in range(box[0], box[2], cell):
            on = ((x - box[0]) // cell + (y - box[1]) // cell) % 2 == 0
            d.rectangle([x, y, min(x + cell, box[2]) - 1, min(y + cell, box[3]) - 1], fill=(129, 120, 230, 255) if on else (98, 88, 216, 255))
    # the figure: head and shoulders
    fig = Image.new("L", (S, S), 0)
    f = ImageDraw.Draw(fig)
    f.ellipse([402, 300, 622, 520], fill=255)
    f.rounded_rectangle([302, 560, 722, 900], radius=170, fill=255)
    f.rectangle([212, 812, 812, 1024], fill=0)
    white = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    im.paste(white, (0, 0), fig)
    # dashed cut line around the figure
    cx, cy, r = 512, 560, 345
    n = 28
    for i in range(n):
        a0 = 2 * math.pi * i / n
        a1 = a0 + math.pi / n
        d.arc([cx - r, cy - r, cx + r, cy + r], math.degrees(a0), math.degrees(a1), fill=(255, 214, 102, 255), width=26)
    return im


im = icon()
for size in (192, 512):
    im.resize((size, size), Image.LANCZOS).save(ROOT / f"web/img/icon-{size}.png")
im.save(ROOT / "tools/icon-1024.png")
print("ok")
