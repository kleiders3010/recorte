# Photos shared to Recorte (the phone's share sheet posts them to /share, APP-RULES 222): with the app's offline copy
# installed they open on the work screen; before it is installed the page says to share again (nothing is lost
# silently).  python worker/share_test.py [base-url]   (local: wrangler dev -c wrangler.test.toml --port 8794)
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


# a share the way Chrome sends one from the Android app: a multipart POST with the files under "photos"
FORM = """() => { const f = document.createElement('form'); f.method = 'post'; f.action = '/share'; f.enctype = 'multipart/form-data';
  const i = document.createElement('input'); i.type = 'file'; i.name = 'photos'; i.multiple = true; i.id = 'shareIn'; f.id = 'shareForm';
  f.append(i); document.body.append(f); }"""

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="msedge", args=["--disable-gpu"])
    # 1. no offline copy yet: the server answers, the page asks for the share again
    c1 = b.new_context(locale="en-US", service_workers="block")
    pg = c1.new_page()
    pg.goto(f"{BASE}/?ep=cpu")
    pg.evaluate(FORM)
    pg.set_input_files("#shareIn", DOG)
    with pg.expect_navigation():
        pg.evaluate("document.getElementById('shareForm').submit()")
    pg.wait_for_selector("#toast:not([hidden])", timeout=5000)
    check("Share the photos again" in pg.inner_text("#toast"), f"a share before the app is ready asks for it again ({pg.inner_text('#toast')!r})")  # pinned: the lost-share text
    check("shared" not in pg.url, f"the address is clean afterwards ({pg.url})")
    c1.close()

    # 2. with the offline copy: two shared photos open on the work screen with their names
    c2 = b.new_context(locale="en-US")
    pg = c2.new_page()
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    pg.goto(f"{BASE}/?ep=cpu")
    pg.wait_for_function("navigator.serviceWorker.ready.then(() => true)", timeout=15000)
    pg.reload()
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=15000)
    pg.evaluate(FORM)
    pg.set_input_files("#shareIn", [DOG, DOG])
    with pg.expect_navigation():
        pg.evaluate("document.getElementById('shareForm').submit()")
    pg.wait_for_selector("#work:not([hidden])", timeout=10000)
    n = pg.evaluate("__R.items.length")
    check(n == 2, f"both shared photos are open ({n})")  # pinned: two photos were shared
    check(pg.evaluate("__R.items.every((i) => i.name === 'dog')"), "they keep the photo's name (saved files are named after it)")
    check("shared" not in pg.url, f"the address is clean afterwards ({pg.url})")
    left = pg.evaluate("caches.open('recorte-share').then((c) => c.keys()).then((k) => k.length)")
    check(left == 0, f"nothing shared stays kept after it is opened ({left})")
    # 3. the page is closed with those photos open (Android does that), then one more photo is shared: the kept
    #    photos stay and the shared one joins them, on screen (a share used to replace the kept ones unseen)
    pg.wait_for_timeout(1200)  # the open photos are written down 0.4 s after a change
    pg.close()
    pg = c2.new_page()
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    pg.goto(f"{BASE}/?ep=cpu")
    pg.wait_for_selector("#resume:not([hidden])", timeout=10000)
    pg.evaluate(FORM)
    pg.set_input_files("#shareIn", DOG)
    with pg.expect_navigation():
        pg.evaluate("document.getElementById('shareForm').submit()")
    pg.wait_for_selector("#work:not([hidden])", timeout=10000)
    try:
        pg.wait_for_function("() => __R.items.length >= 3", timeout=5000)
    except Exception:
        pass
    n = pg.evaluate("__R.items.length")
    check(n == 3, f"a share keeps the photos from last time and adds the new one ({n} open)")  # pinned: 2 kept + 1 shared
    check(pg.evaluate("__R.cur === __R.items[__R.items.length - 1]"), "the shared photo is the one on screen")
    pg.wait_for_timeout(1200)
    kept = pg.evaluate("""() => new Promise((ok) => { const r = indexedDB.open('recorte', 1);
      r.onsuccess = () => { const q = r.result.transaction('s').objectStore('s').get('session'); q.onsuccess = () => ok(q.result ? q.result.items.length : 0); }; })""")
    check(kept == 3, f"all three are written down for next time ({kept})")
    check(not [e for e in errors if e.startswith("pageerror")], "no page errors")
    c2.close()
    b.close()

print("errors:", errors)
print("OK" if not errors else "FAILED")
sys.exit(1 if errors else 0)
