# Recorte end to end in a browser (processor path, ?ep=cpu): the first photo downloads the cutting tool (sheet with
# progress), the dog comes out with its background gone, the brush erases and Undo brings it back, a background is
# chosen and both kinds of file are saved with their names, a second visit needs no download, the app and the cutting
# work with no internet, the page speaks Spanish, and a 360 px phone shows every button.
#   python worker/e2e_test.py [base-url]   (local: cd worker && npx wrangler dev -c wrangler.test.toml --port 8794;
#                                           run python tools/prep_parts.py first)
import io, os, pathlib, sys, tempfile

sys.stdout.reconfigure(encoding="utf-8")
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8794"
HERE = pathlib.Path(__file__).resolve().parent
DOG = str(HERE / "testdata/dog.jpg")  # Wikimedia Commons, public domain; 700 x 577
errors = []


def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what, flush=True)
    if not ok:
        errors.append(what)


ALPHA = """([fx, fy]) => { const it = __R.cur, m = it.full || null; if (!m) return -1;
  return m.getContext('2d').getImageData(Math.floor(fx * it.w), Math.floor(fy * it.h), 1, 1).data[3]; }"""

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="msedge", args=["--disable-gpu"])
    ctx = b.new_context(locale="en-US", accept_downloads=True, viewport={"width": 1000, "height": 800})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    parts_asked = []
    pg.on("request", lambda r: parts_asked.append(r.url) if "/parts/" in r.url and "manifest" not in r.url else None)
    pg.goto(f"{BASE}/?ep=cpu")
    check(pg.evaluate("crossOriginIsolated"), "the page is cross-origin isolated (several threads for the model)")
    pg.wait_for_function("() => /about 1\\d\\d MB/.test(document.getElementById('modelText').textContent)", timeout=10000)
    check(True, "the start page says how big the first download is: " + pg.inner_text("#modelText"))

    # a photo and a text file: the text file is reported by name, the photo goes to work
    txt = pathlib.Path(tempfile.gettempdir()) / "notes.txt"
    txt.write_text("not a photo", encoding="utf-8")
    pdf = pathlib.Path(tempfile.gettempdir()) / "list.pdf"
    pdf.write_text("not a photo either", encoding="utf-8")
    pg.set_input_files("#pick", [DOG, str(txt), str(pdf)])
    pg.wait_for_selector("#toast:not([hidden])")
    # two left out: one notice names both (one notice each used to leave only the last on screen)
    check("notes.txt" in pg.inner_text("#toast") and "list.pdf" in pg.inner_text("#toast"), f"every file that isn't a photo is named ({pg.inner_text('#toast')!r})")
    pg.wait_for_selector("#dlSheet:not([hidden])", timeout=10000)
    check(True, "the download sheet shows")
    check(pg.evaluate("document.activeElement && document.getElementById('dlSheet').contains(document.activeElement)"), "focus is in the download sheet")
    # U-RC1 / APP-RULES 253: it asks first, with the size, and nothing is fetched before Download
    pg.wait_for_timeout(800)
    check(pg.is_visible("#dlAsk") and "MB" in pg.inner_text("#dlAskText") and not parts_asked,
          f"it asks before downloading, with the size ({pg.inner_text('#dlAskText')!r}; {len(parts_asked)} parts fetched)")
    pg.click("#dlGo")
    pg.wait_for_function("() => document.getElementById('dlBar').value > 0", timeout=60000)
    check(True, "the download shows progress: " + pg.inner_text("#dlText"))
    pg.wait_for_function("() => __R.cur && __R.cur.state === 'done'", timeout=240000)
    check(pg.is_hidden("#dlSheet"), "the download sheet closes")
    ms = pg.evaluate("__R.cur.ms")
    print("     cut in", ms, "ms; threads", pg.evaluate("__R.ready.threads"))
    # the mask is built at full size on the first draw
    pg.wait_for_function("() => __R.cur.full", timeout=5000)
    check(pg.evaluate("[__R.cur.full.width, __R.cur.full.height]") == [700, 577],  # pinned: full size out (the test photo is 700 x 577)
          "the cut-out is full size (700 x 577)")
    dog, corner, low = pg.evaluate(ALPHA, [0.5, 0.4]), pg.evaluate(ALPHA, [0.02, 0.02]), pg.evaluate(ALPHA, [0.5, 0.95])
    check(dog > 200 and corner < 30 and low < 30, f"the dog stays, the background goes (dog {dog}, corner {corner}, bottom {low})")

    # erase brush across the dog, then Undo
    pg.click("[data-brush=erase]")
    check(pg.is_visible("#brushHint"), "the brush says how it works")
    box = pg.locator("#view").bounding_box()
    geo = pg.evaluate("""() => { const r = document.getElementById('view').getBoundingClientRect(), it = __R.cur;
        const s = Math.min(r.width / it.w, r.height / it.h) * 0.96; return [r.left + (r.width - it.w * s) / 2, r.top + (r.height - it.h * s) / 2, s]; }""")
    x0, y0, s = geo
    pg.mouse.move(x0 + 0.40 * 700 * s, y0 + 0.4 * 577 * s)
    pg.mouse.down()
    pg.mouse.move(x0 + 0.60 * 700 * s, y0 + 0.4 * 577 * s, steps=8)
    pg.mouse.up()
    check(pg.evaluate(ALPHA, [0.5, 0.4]) == 0, "the erase brush clears where it went")
    check(pg.is_enabled("#undoBtn"), "Undo is on after a stroke")
    pg.click("#undoBtn")
    pg.wait_for_timeout(300)
    check(pg.evaluate(ALPHA, [0.5, 0.4]) > 200, "Undo brings the dog back")
    pg.click("[data-brush=erase]")  # brush off

    # save with no background: a PNG with see-through corners, named after the photo
    with pg.expect_download() as dl:
        pg.click("#saveBtn")
    d = dl.value
    # pinned: saved files are named "<photo> (no background).png" (APP-RULES 220)
    check(d.suggested_filename == "dog (no background).png", f"the file is named after the photo ({d.suggested_filename!r})")
    im = Image.open(d.path())
    check(im.size == (700, 577) and  # pinned: full size, see-through PNG
          im.mode == "RGBA" and im.getpixel((5, 5))[3] < 30 and im.getpixel((350, 230))[3] > 200,
          f"the PNG is full size and see-through around the dog ({im.size}, {im.mode})")
    check("downloads" in pg.inner_text("#toast").lower(),f"saving says where the file is ({pg.inner_text('#toast')!r})")

    # white background: a JPG
    pg.click("[data-bg=white]")
    with pg.expect_download() as dl:
        pg.click("#saveBtn")
    d = dl.value
    im = Image.open(d.path())
    # pinned: a filled background saves as "<photo> (new background).jpg"
    check(d.suggested_filename == "dog (new background).jpg" and im.getpixel((5, 5))[0] > 245, f"white background saves as a JPG with white behind ({d.suggested_filename!r}, {im.getpixel((5, 5))})")

    # blur: behind the dog is blurred grass, not a pale ghost of the dog (the subject is cut out before blurring)
    pg.click("[data-bg=blur]")
    pg.wait_for_timeout(400)
    r, g = pg.evaluate("""() => { const it = __R.cur, c = it.blur; const d = c.getContext('2d').getImageData(Math.floor(c.width * 0.5), Math.floor(c.height * 0.4), 1, 1).data; return [d[0], d[1]]; }""")
    check(g >= r, f"the blur behind the dog comes from the grass around it (r {r}, g {g}; the dog is r > g)")

    # two more photos: the strip, Save all, the leave guard
    pg.set_input_files("#pickMore", [DOG, DOG])
    pg.wait_for_function("() => __R.items.length === 3 && __R.items.every((i) => i.state === 'done')", timeout=120000)
    check(pg.locator("#strip li").count() == 3, "three photos show in the strip")
    check(pg.is_visible("#saveAll"), "Save all shows with several done photos")
    pg.click("#workBack")
    check(pg.is_visible("#work") and "aren't saved" in pg.inner_text("#toast"), f"Back with unsaved cut-outs warns first ({pg.inner_text('#toast')!r})")
    pg.click("#workBack")
    check(pg.is_visible("#home"), "Back again leaves")

    # second visit: the tool is kept, no download
    pg2 = ctx.new_page()
    pg2.on("pageerror", lambda e: errors.append("pageerror (2): " + str(e)))
    pg2.goto(f"{BASE}/?ep=cpu")
    pg2.wait_for_function("() => /on this device/.test(document.getElementById('modelText').textContent)", timeout=15000)
    check(pg2.is_visible("#modelDrop"), "a second visit says the tool is kept, and offers to remove it")
    seen = []
    pg2.on("request", lambda r: seen.append(r.url) if "/parts/" in r.url and "manifest" not in r.url else None)
    pg2.set_input_files("#pick", DOG)
    pg2.wait_for_function("() => __R.cur && __R.cur.state === 'done'", timeout=120000)
    check(not seen and pg2.is_hidden("#dlSheet"), f"no part is downloaded again ({len(seen)} asked)")

    # no internet: the app opens from its kept copy and still cuts
    pg2.wait_for_function("() => navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true)", timeout=10000)
    pg2.reload()
    pg2.wait_for_function("() => navigator.serviceWorker.controller !== null", timeout=15000)
    ctx.set_offline(True)
    pg2.reload()
    check(pg2.is_visible("#pickBtn"), "with no internet the app opens")
    pg2.set_input_files("#pick", DOG)
    pg2.wait_for_function("() => __R.cur && (__R.cur.state === 'done' || __R.cur.state === 'fail')", timeout=120000)
    check(pg2.evaluate("__R.cur.state") == "done", f"with no internet a photo is still cut out ({pg2.evaluate('__R.cur.err || null')!r})")
    ctx.set_offline(False)
    pg2.close()

    # Spanish
    es = b.new_context(locale="es-AR")
    pe = es.new_page()
    pe.on("pageerror", lambda e: errors.append("pageerror (es): " + str(e)))
    pe.goto(f"{BASE}/?ep=cpu")
    # pinned: the Spanish start button text
    check(pe.inner_text("#pickBtn").strip() == "Elegir fotos" and "Sacale el fondo" in pe.inner_text(".lead"), "the page speaks Spanish")
    es.close()

    # a 360 px phone: every button of the work screen is wholly on screen
    ph = b.new_context(viewport={"width": 360, "height": 740}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-US")
    pp = ph.new_page()
    pp.goto(f"{BASE}/?ep=cpu")
    pp.set_input_files("#pick", DOG)
    pp.wait_for_selector("#work:not([hidden])")
    out = pp.evaluate("""() => [...document.querySelectorAll('#work button, #work label.chip, #work label.btn')].filter((b) => b.offsetParent)
        .filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; }).map((b) => b.textContent.trim())""")
    check(not out, f"at 360 px every button is on screen ({out})")
    stage = pp.evaluate("document.getElementById('stage').getBoundingClientRect().height / innerHeight")
    check(stage >= 0.38, f"the photo gets at least ~40% of a phone screen ({stage:.2f})")
    ph.close()

    check(not [e for e in errors if e.startswith("pageerror")], "no page errors")
    b.close()

print("errors:", errors)
print("OK" if not errors else "FAILED")
sys.exit(1 if errors else 0)
