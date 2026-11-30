# The cold UX review of 2026-11-29 (SelfSustainment/research/ux-review-2026-11-29/recorte.md), checked in a browser:
# the download asks first and "Not now" fetches nothing (U-RC1), Back during the download closes it and keeps the
# photo (U-RC5), the screen reader hears the cut is done and the photo's label says so (U-RC12), a hint says how to fix
# edges (U-RC10), the strip shows the cut-out (U-RC18), double tap zooms and Fit comes back (U-RC17), Colour works on
# the first tap (U-RC20), the last photo removed has Undo (U-RC2), the photos come back after the page is closed
# (U-RC3), Save shows it is working (U-RC7), the toast sits above the tools (U-RC21), "Remove the downloaded tool"
# asks once (U-RC16), the privacy page opens offline (U-RC25).
#   python worker/ux29_test.py [base-url]   (local: wrangler dev -c wrangler.test.toml --port 8794)
import pathlib, sys

sys.stdout.reconfigure(encoding="utf-8")
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8794"
DOG = str(pathlib.Path(__file__).resolve().parent / "testdata/dog.jpg")
errors = []


def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what, flush=True)
    if not ok:
        errors.append(what)


with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="msedge", args=["--disable-gpu"])
    ctx = b.new_context(locale="en-US", accept_downloads=True, viewport={"width": 1000, "height": 800})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    asked = []
    pg.on("request", lambda r: asked.append(r.url) if "/parts/" in r.url and "manifest" not in r.url else None)
    pg.goto(f"{BASE}/?ep=cpu")

    # U-RC1: Not now fetches nothing and leaves the photo stopped, with Try again
    pg.set_input_files("#pick", DOG)
    pg.wait_for_selector("#dlAsk:not([hidden])", timeout=10000)
    pg.click("#dlLater")
    pg.wait_for_timeout(600)
    check(not asked and pg.is_hidden("#dlSheet") and pg.is_visible("#failRetry"), f"Not now downloads nothing and offers Try again ({len(asked)} parts)")

    # U-RC5: Back while downloading closes the sheet as Cancel and stays on the photo
    pg.click("#failRetry")
    pg.click("#dlGo", timeout=10000)
    pg.wait_for_function("() => document.getElementById('dlBar').value > 0", timeout=60000)
    pg.go_back()
    pg.wait_for_timeout(800)
    check(pg.is_hidden("#dlSheet") and pg.is_visible("#work") and pg.evaluate("__R.items.length") == 1,
          "Back during the download stops it and keeps the photo on screen")

    # cut it for real now
    pg.click("#failRetry")
    pg.click("#dlGo", timeout=10000)
    pg.wait_for_function("() => __R.cur && __R.cur.state === 'done'", timeout=240000)
    pg.wait_for_timeout(300)
    check("Background removed" in pg.inner_text("#sr"), f"a screen reader hears the cut is done ({pg.inner_text('#sr')!r})")
    check("background removed" in (pg.get_attribute("#view", "aria-label") or ""), f"the photo's label says so ({pg.get_attribute('#view', 'aria-label')!r})")
    check(pg.is_visible("#doneHint"), "a line says how to fix the edges")

    # U-RC21: a toast sits above the tools
    pg.evaluate("() => document.querySelector('[data-bg=white]').click()")
    pg.set_input_files("#pickMore", DOG)  # a second photo, so the background toast shows
    pg.wait_for_function("() => __R.items.length === 2 && __R.items[1].state === 'done'", timeout=120000)
    pg.click("[data-bg=blur]")
    pg.wait_for_selector("#toast:not([hidden])")
    tb, tl = pg.locator("#toast").bounding_box(), pg.locator(".tools").bounding_box()
    check(tb["y"] + tb["height"] <= tl["y"] + 1, f"the notice sits above the tools (toast bottom {tb['y'] + tb['height']:.0f}, tools top {tl['y']:.0f})")

    # U-RC18: the strip shows the cut-out, not the original
    check(pg.evaluate("[...document.querySelectorAll('#strip img')].every((i) => i.src.startsWith('data:image/png'))"), "the strip shows the cut-outs")

    # U-RC17: double tap zooms in, Fit goes back
    box = pg.locator("#view").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pg.mouse.click(cx, cy)
    pg.mouse.click(cx, cy)
    pg.wait_for_timeout(200)
    z = pg.evaluate("__R.view.z")
    check(z > 1 and pg.is_visible("#fitBtn"), f"double tap zooms in and Fit shows (zoom {z})")
    pg.click("#fitBtn")
    pg.wait_for_timeout(200)  # the button hides on the next frame
    check(pg.evaluate("__R.view.z") == 1 and pg.is_hidden("#fitBtn"), "Fit shows the whole photo again")

    # U-RC20: a tap on the colour swatch uses that colour at once
    pg.evaluate("() => document.getElementById('bgColor').click()")
    check(pg.evaluate("__R.cur.bg.k") == "color", "the first tap on Colour uses the colour shown")  # pinned: U-RC20, the tap picks Colour
    pg.keyboard.press("Escape")

    # U-RC7: Save says it is working and can't run twice
    pg.evaluate("() => { window.__saves = 0; const o = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__saves++; return o.call(this); }; }")
    pg.evaluate("() => { const b = document.getElementById('saveBtn'); b.click(); window.__during = [b.disabled, b.textContent]; b.click(); }")
    during = pg.evaluate("window.__during")
    pg.wait_for_function("() => document.getElementById('saveBtn').textContent === 'Saved'", timeout=30000)
    pg.wait_for_timeout(500)
    check(during[0] and "Saving" in during[1] and pg.evaluate("window.__saves") == 1, f"Save shows it is working and saves once ({during}, {pg.evaluate('window.__saves')} saves)")
    # APP-RULES 289: once saved the button says so and waits for a change; another background makes it live again
    check(pg.evaluate("document.getElementById('saveBtn').disabled"), "a saved photo's Save waits for a change")
    # another colour is a change (the kind stays "color" for the resume check below)
    pg.evaluate("() => { const c = document.getElementById('bgColor'); c.value = '#123456'; c.dispatchEvent(new Event('input')); }")
    pg.wait_for_function("() => !document.getElementById('saveBtn').disabled && document.getElementById('saveBtn').textContent === 'Save'", timeout=5000)
    check(True, "a change makes Save live again")

    # U-RC3: the photos come back after the page is closed
    pg.wait_for_timeout(800)
    pg.reload()
    pg.wait_for_selector("#resume:not([hidden])", timeout=10000)
    # pinned: two photos were open
    check("2 photos" in pg.inner_text("#resumeText"), f"after the page closed it offers the photos again ({pg.inner_text('#resumeText')!r})")
    pg.click("#resumeGo")
    pg.wait_for_function("() => __R.items.length === 2 && __R.items.every((i) => i.state === 'done')", timeout=60000)
    # pinned: what this test set: photo 1 white, then blur, then the colour tap (adding photo 2 keeps photo 1 shown); photo 2 none
    check(pg.evaluate("__R.items.map((i) => i.bg.k)") == ["color", "none"],
          f"they come back cut out, with their backgrounds ({pg.evaluate('__R.items.map((i) => i.bg.k)')})")

    # U-RC2: the last photo removed has Undo
    pg.click("#removeBtn")
    pg.click("#removeBtn")
    pg.wait_for_selector("#home:not([hidden])")
    check("Undo" in pg.inner_text("#toast"), f"removing the last photo offers Undo ({pg.inner_text('#toast')!r})")
    pg.click("#toast .toastAct")
    check(pg.is_visible("#work") and pg.evaluate("__R.items.length") == 1 and pg.evaluate("__R.cur.state") == "done", "Undo brings the photo and its cut back")  # pinned: U-RC2, one photo was removed
    pg.click("#workBack")
    pg.click("#workBack")
    pg.wait_for_selector("#home:not([hidden])")
    pg.wait_for_timeout(800)
    pg.reload()
    pg.wait_for_timeout(1500)
    check(pg.is_hidden("#resume"), "leaving on purpose forgets the kept photos")

    # U-RC16: removing the tool asks once
    pg.wait_for_selector("#modelDrop:not([hidden])", timeout=10000)
    pg.click("#modelDrop")
    check("Tap again" in pg.inner_text("#modelDrop") and pg.evaluate("caches.has('recorte-model-1')"), f"Remove the tool asks first ({pg.inner_text('#modelDrop')!r})")

    # U-RC25: the privacy page opens with no internet
    pg.wait_for_function("() => navigator.serviceWorker.controller !== null", timeout=15000)
    ctx.set_offline(True)
    pg.goto(f"{BASE}/privacy")
    check("Recorte: privacy" in pg.inner_text("body"), "the privacy page opens offline")
    ctx.set_offline(False)

    check(not [e for e in errors if e.startswith("pageerror")], "no page errors")
    b.close()

print("errors:", errors)
print("OK" if not errors else "FAILED")
sys.exit(1 if errors else 0)
