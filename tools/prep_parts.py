"""Makes web/parts/: the cutting model and the runtime's wasm, split in 5 MB parts with a manifest (sha256 per part
and per file). Cloudflare serves files up to 25 MiB; the models are ~100 MB and the GPU runtime 29.5 MB.

    python tools/prep_parts.py            (run before a deploy or a local test; web/parts/ is not in git)

Sources (pinned, checked by sha256 before splitting):
  - models: huggingface.co/clevr-tools/birefnet-lite-web @ f01535dc (MIT; BiRefNet_lite by Peng Zheng et al.,
    re-exported for browsers by clevr.tools, weights untouched), kept in C:/AI/Caches/recorte, downloaded if missing
  - wasm: onnxruntime-web 1.31.1 from npm (worker/node_modules, `npm ci` in worker/)
Also copies the runtime's small JS files to web/vendor/ort/ (those are in git, see web/vendor/ort/ORIGIN.md).
"""
import hashlib, json, pathlib, shutil, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
CACHE = pathlib.Path("C:/AI/Caches/recorte")
REV = "f01535dcce4c28a8688ee631ca15719b779b3f86"
HF = f"https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/{REV}/"
ORT = ROOT / "worker/node_modules/onnxruntime-web/dist"
PART = 5 * 1024 * 1024
# id: (source path, sha256 of the whole file; pinned: measured 2026-11-28 from the pinned sources)
FILES = {
    "m512": (CACHE / "birefnet_lite_512_fp16w.onnx", "20e3fb3e7bbb75e0b4f152759413a6ab19a599a1c2e1db7ce7741792eaf639fb"),
    "m768": (CACHE / "birefnet_lite_768_fp16w.onnx", "120ac2a3a0830a7156b5a3074d07000e0220def3b9ca68d55626b6c90a5e9b61"),
    "wasm": (ORT / "ort-wasm-simd-threaded.wasm", None),
    "jsep": (ORT / "ort-wasm-simd-threaded.jsep.wasm", None),
}
SMALL = ["ort.wasm.min.mjs", "ort.all.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.jsep.mjs"]


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    if not ORT.exists():
        sys.exit("worker/node_modules missing: run `npm ci` in worker/ first")
    pkg = json.loads((ORT.parent / "package.json").read_text(encoding="utf-8"))
    if pkg["version"] != "1.31.1":  # pinned: the runtime version the app was tested with
        sys.exit(f"onnxruntime-web {pkg['version']}, expected 1.31.1")
    out = WEB / "parts"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir()
    man = {"version": 1, "files": {}}
    for fid, (src, want) in FILES.items():
        if not src.exists() and src.parent == CACHE:
            CACHE.mkdir(parents=True, exist_ok=True)
            print("downloading", src.name, flush=True)
            urllib.request.urlretrieve(HF + src.name, src)
        data = src.read_bytes()
        got = sha(data)
        if want and got != want:
            sys.exit(f"{src.name}: sha256 {got}, expected {want}")
        parts = []
        (out / fid).mkdir()
        for i in range(0, len(data), PART):
            chunk = data[i : i + PART]
            name = f"{fid}/{i // PART:02d}.bin"
            (out / name).write_bytes(chunk)
            parts.append({"f": name, "n": len(chunk), "h": sha(chunk)})
        man["files"][fid] = {"size": len(data), "sha256": got, "parts": parts}
        print(fid, len(data), len(parts), "parts", flush=True)
    (out / "manifest.json").write_text(json.dumps(man, indent=1), encoding="utf-8")
    vend = WEB / "vendor/ort"
    vend.mkdir(parents=True, exist_ok=True)
    for f in SMALL:
        shutil.copyfile(ORT / f, vend / f)
    shutil.copyfile(ORT.parent / "LICENSE", vend / "LICENSE") if (ORT.parent / "LICENSE").exists() else None
    print("ok")


main()
