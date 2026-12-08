# Every English text the page can show has a Spanish entry (APP-RULES 180): t("...") in the scripts, the LABEL table,
# the visible text and aria-labels / titles of index.html, offline.html and 404.html, and the one-forms of counted texts.
#   python worker/spanish_test.py
import html.parser, pathlib, re, sys

sys.stdout.reconfigure(encoding="utf-8")
WEB = pathlib.Path(__file__).resolve().parent.parent / "web"
i18n = (WEB / "i18n.js").read_text(encoding="utf-8")
fb = (WEB / "feedback.js").read_text(encoding="utf-8")
es_block = i18n[i18n.index("es: {"): i18n.index("const baseOf")]
fb_block = fb[fb.index("export const FEEDBACK_ES"):]
KEY = re.compile(r'^\s*"((?:[^"\\]|\\.)*)":', re.M)
have = set(KEY.findall(es_block)) | set(KEY.findall(fb_block))
want = {}


def need(text, where):
    text = text.strip()
    if text and re.search(r"[A-Za-z]", text):
        want.setdefault(text, where)


for f in ("app.js", "offline.js", "notfound.js"):
    src = (WEB / f).read_text(encoding="utf-8")
    for m in re.finditer(r'\bt\(\s*"((?:[^"\\]|\\.)*)"', src):
        need(m.group(1), f)
    lab = re.search(r"const LABEL = \{([^}]*)\}", src)
    if lab:
        for m in re.finditer(r':\s*"([^"]+)"', lab.group(1)):
            need(m.group(1), f + " LABEL")
one = i18n[i18n.index("export const ONE"):]
one = one[: one.index("};")]
for m in re.finditer(r'"([^"]+)":\s*"([^"]+)"', one):
    need(m.group(2), "ONE")


class P(html.parser.HTMLParser):
    def __init__(self, name):
        super().__init__()
        self.name, self.skip, self.title = name, 0, False

    def handle_starttag(self, tag, attrs):
        self.title = tag == "title"
        if tag in ("script", "style"):
            self.skip += 1
        for k, v in attrs:
            if k in ("aria-label", "title", "placeholder") and v:
                need(v, self.name)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip -= 1

    def handle_data(self, data):
        if self.title:  # the page title is translated whole (document.title = t(document.title))
            need(" ".join(data.split()), self.name)
            self.title = False
        elif not self.skip:
            for part in re.split(r"\s*·\s*", data.strip()):
                need(" ".join(part.split()), self.name)


for f in ("index.html", "offline.html", "404.html"):  # 404.html: it was English only
    p = P(f)
    p.feed((WEB / f).read_text(encoding="utf-8"))
# translatePage keeps "Free, no account, no ads · Open source" whole (the separator before a link is kept)
want.pop("Free, no account, no ads", None)
want.pop("Open source", None)
need("Free, no account, no ads · Open source", "index.html")

missing = {k: v for k, v in want.items() if k not in have}
for k, v in missing.items():
    print(f"FAIL no Spanish for {k!r} ({v})")
print(f"{len(want)} texts, {len(missing)} without Spanish")
print("OK" if not missing else "FAILED")
sys.exit(1 if missing else 0)
