# Play store pictures for Recorte: phone screenshots (1080x1920) in English and Spanish, the feature graphic
# (1024x500) per language and the 512 icon. Cuts the test photo (public domain dog) in the real app.
#   python android/store/make_store.py [base-url]   (local: wrangler dev -c worker/wrangler.test.toml --port 8794)
import base64, pathlib, sys

sys.stdout.reconfigure(encoding="utf-8")
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8794"
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DOG = str(ROOT / "worker/testdata/dog.jpg")
SUF = {"en": "", "es": "-es"}  # Spanish shots get their own names, so the Play upload check can tell them apart
PHONE = dict(viewport={"width": 360, "height": 640}, device_scale_factor=3, is_mobile=True, has_touch=True)
# Play Metadata policy: no price or promo words in these taglines (tools/play_listing_check.py reads them)
TAG = [("en", "Remove the background from photos", "Right on your phone. Your photos are never uploaded."),
       ("es", "Sacale el fondo a tus fotos", "En tu propio teléfono. Tus fotos nunca se suben.")]

Image.open(ROOT / "tools/icon-1024.png").resize((512, 512), Image.LANCZOS).save(HERE / "icon-512.png")
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="msedge", args=["--disable-gpu"])
    cut_png = None
    for lang, loc in (("en", "en-US"), ("es", "es-AR")):
        (HERE / f"shots-{lang}").mkdir(exist_ok=True)
        ctx = b.new_context(locale=loc, accept_downloads=True, **PHONE)
        pg = ctx.new_page()
        pg.goto(f"{BASE}/?ep=cpu")
        pg.set_input_files("#pick", DOG)
        pg.click("#dlGo", timeout=15000)  # the ask before the download (U-RC1)
        pg.wait_for_function("() => __R.cur && __R.cur.state === 'done'", timeout=240000)
        pg.add_style_tag(content="#doneHint { display: none !important; }")  # the first-cut hint covers the subject in a store picture
        pg.wait_for_timeout(700)
        pg.screenshot(path=str(HERE / f"shots-{lang}/1-cut{SUF[lang]}.png"))
        if cut_png is None:
            with pg.expect_download() as dl:
                pg.click("#saveBtn")
            cut_png = pathlib.Path(dl.value.path()).read_bytes()
            pg.wait_for_selector("#toast", state="hidden", timeout=15000)
        pg.click("[data-bg=blur]")
        pg.wait_for_timeout(600)
        pg.screenshot(path=str(HERE / f"shots-{lang}/2-blur{SUF[lang]}.png"))
        pg.evaluate("() => { const i = document.getElementById('bgColor'); i.value = '#f4c430'; i.dispatchEvent(new Event('change', { bubbles: true })); }")
        pg.wait_for_timeout(600)
        pg.evaluate("() => { const t = document.getElementById('toast'); if (t) t.hidden = true; }")
        pg.screenshot(path=str(HERE / f"shots-{lang}/3-colour{SUF[lang]}.png"))
        pg.click("[data-brush=keep]")
        pg.wait_for_timeout(400)
        pg.screenshot(path=str(HERE / f"shots-{lang}/4-brush{SUF[lang]}.png"))
        ctx.close()
        ctx = b.new_context(locale=loc, **PHONE)
        pg = ctx.new_page()
        pg.goto(f"{BASE}/?ep=cpu")
        pg.wait_for_timeout(1200)
        # Play Metadata policy: no price words in store pictures either; the footer starts "Free, no account, no ads"
        pg.evaluate("() => document.querySelector('.foot').style.visibility = 'hidden'")
        pg.screenshot(path=str(HERE / f"shots-{lang}/5-start{SUF[lang]}.png"))
        ctx.close()

    icon = base64.b64encode((HERE / "icon-512.png").read_bytes()).decode()
    dog = base64.b64encode(pathlib.Path(DOG).read_bytes()).decode()
    cut = base64.b64encode(cut_png).decode()
    for lang, title, sub in TAG:
        ctx = b.new_context(viewport={"width": 1024, "height": 500})
        pg = ctx.new_page()
        pg.set_content(f"""<body style="margin:0;width:1024px;height:500px;background:#4338ca;font-family:'Segoe UI',system-ui,sans-serif;color:#fff;display:flex;align-items:center;overflow:hidden">
<div style="padding:0 0 0 56px;width:430px">
  <div style="display:flex;align-items:center;gap:18px"><img src="data:image/png;base64,{icon}" style="width:84px;height:84px;padding:6px;background:#fff;border-radius:24px">
  <div style="font-size:52px;font-weight:700">Recorte</div></div>
  <div style="font-size:34px;font-weight:600;line-height:1.2;margin-top:26px">{title}</div>
  <div style="font-size:21px;line-height:1.35;margin-top:14px;opacity:.9">{sub}</div>
</div>
<div style="position:relative;width:520px;height:420px;margin-left:10px">
  <img src="data:image/jpeg;base64,{dog}" style="position:absolute;left:0;top:30px;width:300px;border-radius:14px;box-shadow:0 8px 30px #0005">
  <div style="position:absolute;left:200px;top:60px;width:300px;height:247px;border-radius:14px;box-shadow:0 8px 30px #0006;
    background:#fff conic-gradient(#e4e4ee 25%,#fff 0 50%,#e4e4ee 0 75%,#fff 0) 0 0/24px 24px;overflow:hidden">
    <img src="data:image/png;base64,{cut}" style="width:300px;display:block"></div>
</div></body>""")
        pg.wait_for_timeout(300)
        pg.screenshot(path=str(HERE / ("feature-1024x500.png" if lang == "en" else f"feature-1024x500-{lang}.png")))
        ctx.close()
    b.close()
for f in sorted(HERE.rglob("*.png")):
    print(f.name, Image.open(f).size)
