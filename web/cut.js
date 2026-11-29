// The cutting worker (a Web Worker, so the page stays responsive while the model runs). It gets the runtime and the
// model from parts/ (5 MB pieces, each checked by sha256 against parts/manifest.json), keeps them in Cache Storage
// so the next visit works with no internet, and turns one S x S picture into one S x S matte.
//
// page -> worker: { t: "init", gpu: bool }                 worker -> page: { t: "progress", got, total, from }
//                 { t: "run", id, px: Uint8ClampedArray }                  { t: "ready", gpu, size }
//                                                                          { t: "mask", id, a: Uint8Array, ms }
//                                                                          { t: "error", code, detail, id? }
// Model: BiRefNet_lite (MIT, Peng Zheng et al.), browser export by clevr.tools. Input "input_image" [1,3,S,S],
// ImageNet-normalized; output "output_image" logits (sigmoid gives 0..1). 768 px on a graphics chip, 512 px on the
// processor (the 768 one needs too much memory there on phones).
export const MODEL_CACHE = "recorte-model-1";
const PATHS = {
  gpu: { rt: "jsep", model: "m768", size: 768, js: "vendor/ort/ort.all.min.mjs", ep: "webgpu" },
  cpu: { rt: "wasm", model: "m512", size: 512, js: "vendor/ort/ort.wasm.min.mjs", ep: "wasm" },
};
const base = new URL("./", self.location.href).href;
let sess = null, ort = null, path = null;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function manifest(cache) {
  const url = base + "parts/manifest.json";
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error("manifest " + res.status);
    await cache.put(url, res.clone());
    return await res.json();
  } catch (e) {
    const kept = await cache.match(url);
    if (kept) return kept.json();
    throw Object.assign(new Error(String(e.message || e)), { code: "offline" });
  }
}

// one file from its parts: kept ones are checked, missing or broken ones are fetched and checked
async function getFile(cache, man, id, report) {
  const f = man.files[id];
  const out = new Uint8Array(f.size);
  let at = 0;
  for (const p of f.parts) {
    const url = base + "parts/" + p.f + "?h=" + p.h.slice(0, 12);
    let buf = null;
    const kept = await cache.match(url);
    if (kept) {
      buf = await kept.arrayBuffer();
      if (buf.byteLength !== p.n || hex(await crypto.subtle.digest("SHA-256", buf)) !== p.h) {
        await cache.delete(url);
        buf = null;
      } else report(p.n, true);
    }
    if (!buf) {
      let res;
      try {
        res = await fetch(url);
      } catch (e) {
        throw Object.assign(new Error(String(e.message || e)), { code: "offline" });
      }
      if (!res.ok) throw Object.assign(new Error("part " + p.f + " " + res.status), { code: "server" });
      buf = await res.arrayBuffer();
      if (buf.byteLength !== p.n || hex(await crypto.subtle.digest("SHA-256", buf)) !== p.h) {
        throw Object.assign(new Error("part " + p.f + " did not match"), { code: "broken" });
      }
      try {
        await cache.put(url, new Response(buf));
      } catch (e) {
        throw Object.assign(new Error(String(e.message || e)), { code: "space" });
      }
      report(p.n, false);
    }
    out.set(new Uint8Array(buf), at);
    at += p.n;
  }
  return out;
}

async function init(gpu) {
  path = PATHS[gpu ? "gpu" : "cpu"];
  const cache = await caches.open(MODEL_CACHE);
  const man = await manifest(cache);
  const total = man.files[path.rt].size + man.files[path.model].size;
  let got = 0, fromNet = 0, last = 0;
  const report = (n, kept) => {
    got += n;
    if (!kept) fromNet += n;
    const now = Date.now();
    if (now - last > 150 || got === total) {
      last = now;
      postMessage({ t: "progress", got, total, net: fromNet });
    }
  };
  const wasm = await getFile(cache, man, path.rt, report);
  const model = await getFile(cache, man, path.model, report);
  // parts of an older version (a new model or runtime) are let go: only what the manifest names stays kept
  const now = new Set(Object.values(man.files).flatMap((f) => f.parts.map((p) => base + "parts/" + p.f + "?h=" + p.h.slice(0, 12))));
  now.add(base + "parts/manifest.json");
  for (const req of await cache.keys()) if (!now.has(req.url)) await cache.delete(req);
  ort = await import(base + path.js);
  ort.env.wasm.wasmPaths = base + "vendor/ort/";
  ort.env.wasm.wasmBinary = wasm.buffer;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  try {
    sess = await ort.InferenceSession.create(model, { executionProviders: [path.ep], graphOptimizationLevel: "all" });
  } catch (e) {
    throw Object.assign(new Error(String(e.message || e)), { code: gpu ? "gpu" : "memory" });
  }
  postMessage({ t: "ready", gpu, size: path.size, threads: ort.env.wasm.numThreads });
}

async function run(id, px) {
  const S = path.size, N = S * S;
  const x = new Float32Array(3 * N);
  const M = [0.485, 0.456, 0.406], D = [0.229, 0.224, 0.225];
  for (let i = 0; i < N; i++) {
    x[i] = (px[i * 4] / 255 - M[0]) / D[0];
    x[N + i] = (px[i * 4 + 1] / 255 - M[1]) / D[1];
    x[2 * N + i] = (px[i * 4 + 2] / 255 - M[2]) / D[2];
  }
  const t0 = performance.now();
  let r;
  try {
    r = await sess.run({ [sess.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, S, S]) });
  } catch (e) {
    throw Object.assign(new Error(String(e.message || e)), { code: "memory" });
  }
  const m = r[sess.outputNames[sess.outputNames.length - 1]].data;
  const a = new Uint8Array(N);
  for (let i = 0; i < N; i++) a[i] = Math.round(255 / (1 + Math.exp(-m[i])));
  postMessage({ t: "mask", id, a, ms: Math.round(performance.now() - t0) }, [a.buffer]);
}

self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.t === "init") await init(d.gpu);
    else if (d.t === "run") await run(d.id, d.px);
  } catch (err) {
    postMessage({ t: "error", code: err.code || "other", detail: String(err.message || err).slice(0, 300), id: d.id });
  }
};
