# Screenshots of Recorte for a look and for the store: start page, a cut-out on a phone (none / blur / colour), the
# brush, Spanish. Writes worker/shots/*.png.   python worker/shots.py [base-url]
import pathlib, sys

sys.stdout.reconfigure(encoding="utf-8")
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8794"
HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "shots"
OUT.mkdir(exist_ok=True)
DOG = str(HERE / "testdata/dog.jpg")

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="msedge", args=["--disable-gpu"])
    for lang, loc in (("en", "en-US"), ("es", "es-AR")):
        for dark in (False, True):
            ctx = b.new_context(viewport={"width": 412, "height": 892}, device_scale_factor=2, is_mobile=True, has_touch=True,
                                locale=loc, color_scheme="dark" if dark else "light")
            pg = ctx.new_page()
            pg.goto(f"{BASE}/?ep=cpu")
            pg.wait_for_timeout(800)
            tag = f"{lang}{'-dark' if dark else ''}"
            pg.screenshot(path=str(OUT / f"phone-home-{tag}.png"))
            pg.set_input_files("#pick", DOG)
            pg.click("#dlGo", timeout=15000)  # the ask before the download (U-RC1)
            pg.wait_for_timeout(1500)
            pg.screenshot(path=str(OUT / f"phone-cutting-{tag}.png"))
            pg.wait_for_function("() => __R.cur && __R.cur.state === 'done'", timeout=240000)
            pg.wait_for_timeout(500)
            pg.screenshot(path=str(OUT / f"phone-cut-{tag}.png"))
            if lang == "en" and not dark:
                pg.click("[data-bg=blur]")
                pg.wait_for_timeout(400)
                pg.screenshot(path=str(OUT / "phone-blur-en.png"))
                pg.evaluate("() => { const i = document.getElementById('bgColor'); i.value = '#f4c430'; i.dispatchEvent(new Event('change', { bubbles: true })); }")
                pg.wait_for_timeout(400)
                pg.screenshot(path=str(OUT / "phone-colour-en.png"))
                pg.click("[data-brush=keep]")
                pg.wait_for_timeout(300)
                pg.screenshot(path=str(OUT / "phone-brush-en.png"))
            ctx.close()
    ctx = b.new_context(viewport={"width": 1280, "height": 800}, locale="en-US")
    pg = ctx.new_page()
    pg.goto(f"{BASE}/?ep=cpu")
    pg.set_input_files("#pick", [DOG, DOG])
    pg.click("#dlGo", timeout=15000)  # the ask before the download (U-RC1)
    pg.wait_for_function("() => __R.items.every((i) => i.state === 'done')", timeout=240000)
    pg.wait_for_timeout(500)
    pg.screenshot(path=str(OUT / "desktop-two.png"))
    b.close()
print("ok", OUT)
