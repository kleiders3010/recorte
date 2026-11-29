// Recorte: takes the background out of photos on this device. The photos never leave it: a Web Worker (cut.js) runs
// the cutting model here; this page picks the photos, shows the cut-out, lets the person fix the edges with a brush,
// puts a background behind (none, white, a colour, a blur of the photo, another photo) and saves full size.
import { t, translatePage, LANG } from "./i18n.js";
import { openFeedback } from "./feedback.js";

const VERSION = "1.0.0";
const $ = (s) => document.querySelector(s);
const MODEL_CACHE = "recorte-model-1";
const MAXPX = 24e6; // pinned: biggest photo kept full size (24 MP: ~100 MB per copy in memory on a phone)
const LOCAL = ["127.0.0.1", "localhost"].includes(location.hostname);
// test switch, only on a page served from this computer (APP-RULES 36/103): ?ep=cpu skips the graphics chip
const FORCE_CPU = LOCAL && new URLSearchParams(location.search).get("ep") === "cpu";
const safeGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

translatePage();

// ---------- state ----------
const S = {
  items: [], cur: null, worker: null, ready: null, starting: null, job: null,
  brush: null, holding: false, view: { z: 1, x: 0, y: 0 }, nextId: 1, lastMs: Number(safeGet("recorte.ms")) || 0,
};
window.__R = S; // read by the tests

// ---------- small UI helpers ----------
let toastTimer;
function toast(text, act) {
  const d = $("#toast");
  d.textContent = text;
  if (act) {
    const b = document.createElement("button");
    b.className = "toastAct";
    b.type = "button";
    b.textContent = act.label;
    b.onclick = () => { d.hidden = true; act.run(); };
    d.append(" ", b);
  }
  d.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { d.hidden = true; }, Math.max(5000, text.length * 70) + (act ? 3000 : 0));
}

// a sheet is a dialog: focus goes in, Tab stays in, Esc closes, focus comes back (APP-RULES 175/243)
function openSheet(el, onEsc) {
  const back = document.activeElement;
  el.hidden = false;
  const items = () => [...el.querySelectorAll("button, input, a[href], [tabindex]")].filter((x) => !x.disabled && x.offsetParent);
  const key = (e) => {
    if (e.key === "Escape") { e.preventDefault(); onEsc(); }
    if (e.key === "Tab") {
      const f = items();
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  el.addEventListener("keydown", key);
  setTimeout(() => items()[0]?.focus(), 0);
  return () => { el.hidden = true; el.removeEventListener("keydown", key); back?.focus?.(); };
}

let lock = null;
async function keepAwake(on) {
  try {
    if (on && !lock && navigator.wakeLock) lock = await navigator.wakeLock.request("screen");
    if (!on && lock) { await lock.release(); lock = null; }
  } catch {}
}

const mb = (n) => Math.round(n / 1e6);

// ---------- the cutting tool (model + runtime) ----------
let manifestP = null;
const getManifest = () => (manifestP ||= fetch("/parts/manifest.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  .then(async (m) => m || (await (await caches.open(MODEL_CACHE)).match(new URL("/parts/manifest.json", location.href).href))?.json() || null));

let gpuP = null;
const wantGpu = () => (gpuP ||= (async () => {
  if (FORCE_CPU || safeGet("recorte.cpu") === "1" || !navigator.gpu) return false;
  try { return !!(await navigator.gpu.requestAdapter()); } catch { return false; }
})());

const filesFor = (gpu) => (gpu ? ["jsep", "m768"] : ["wasm", "m512"]);
async function toolSize() {
  const m = await getManifest();
  if (!m) return 0;
  return filesFor(await wantGpu()).reduce((a, f) => a + m.files[f].size, 0);
}
async function toolKept() {
  const m = await getManifest();
  if (!m) return false;
  const c = await caches.open(MODEL_CACHE);
  for (const f of filesFor(await wantGpu())) {
    for (const p of m.files[f].parts) if (!(await c.match(new URL(`/parts/${p.f}?h=${p.h.slice(0, 12)}`, location.href).href))) return false;
  }
  return true;
}

async function showToolNote() {
  const size = await toolSize();
  const kept = await toolKept().catch(() => false);
  $("#modelText").textContent = kept
    ? t("The cutting tool is on this device: Recorte works without internet.")
    : t("The first time, Recorte downloads its cutting tool (about {mb} MB, once). After that it works without internet.", { mb: mb(size) || 115 });
  $("#modelDrop").hidden = !kept;
  $("#modelDrop").textContent = t("Remove the downloaded tool ({mb} MB)", { mb: mb(size) });
}
$("#modelDrop").onclick = async () => {
  if (S.worker) { S.worker.terminate(); S.worker = null; S.ready = null; }
  await caches.delete(MODEL_CACHE);
  toast(t("Removed. Recorte downloads it again the next time you cut a photo."));
  showToolNote();
};
showToolNote();

const ERR = {
  offline: () => t("No internet, and the cutting tool isn't on this device yet. Connect once to get it."),
  space: () => t("This device has no room left for the cutting tool. Free some space and try again."),
  memory: () => t("This device ran out of memory. Close other apps or tabs and try again, or try a smaller photo."),
  broken: () => t("The download arrived damaged. Try again."),
  server: () => t("The download didn't work. Try again in a minute."),
  other: () => t("Something went wrong. Try again."),
};

// starts the worker and waits until the model is loaded; shows the download sheet when parts must come from the net
function startTool() {
  if (S.ready) return Promise.resolve(S.ready);
  if (S.starting) return S.starting;
  S.starting = (async () => {
    const gpu = await wantGpu();
    const kept = await toolKept().catch(() => false);
    let close = null;
    if (!kept) {
      $("#dlBar").value = 0;
      $("#dlText").textContent = t("Starting…");
      close = openSheet($("#dlSheet"), () => $("#dlCancel").click());
    }
    keepAwake(true);
    const w = new Worker("/cut.js", { type: "module" });
    S.worker = w;
    try {
      return await new Promise((ok, no) => {
        $("#dlCancel").onclick = () => no(Object.assign(new Error("cancelled"), { code: "cancelled" }));
        w.onerror = (e) => { e.preventDefault?.(); no(Object.assign(new Error(e.message || "worker"), { code: "memory" })); };
        w.onmessage = (e) => {
          const d = e.data;
          if (d.t === "progress") {
            $("#dlBar").value = d.got / d.total;
            $("#dlText").textContent = t("{a} of {b} MB", { a: mb(d.got), b: mb(d.total) });
          } else if (d.t === "ready") ok(d);
          else if (d.t === "error") no(Object.assign(new Error(d.detail), { code: d.code }));
        };
        w.postMessage({ t: "init", gpu });
      }).then((d) => {
        S.ready = d;
        w.onmessage = onWorker;
        w.onerror = (e) => { e.preventDefault?.(); workerDied("memory"); };
        showToolNote();
        return d;
      });
    } catch (e) {
      w.terminate();
      S.worker = null;
      if (e.code === "gpu") {
        // the graphics chip couldn't take it: the processor's version from now on
        safeSet("recorte.cpu", "1");
        gpuP = null;
        close?.();
        close = null;
        S.starting = null;
        return startTool();
      }
      throw e;
    } finally {
      close?.();
      S.starting = null;
      if (!S.job) keepAwake(false);
    }
  })();
  return S.starting;
}

// ---------- photos ----------
function baseName(name) {
  const b = String(name || "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 80);
  return !b || /^image$/i.test(b) ? `${t("Photo")} ${new Date().toISOString().slice(0, 10)}` : b;
}

async function addFiles(list) {
  const files = [...list].filter((f) => f && (f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)));
  const skipped = [...list].filter((f) => !files.includes(f));
  for (const f of skipped) toast(t("{name} isn't a photo, so it was left out.", { name: f.name }));
  if (!files.length) return;
  const added = [];
  for (const file of files) {
    const it = { id: S.nextId++, file, name: baseName(file.name), state: "wait", strokes: [], bg: { k: "none" }, saved: false, thumb: URL.createObjectURL(file) };
    S.items.push(it);
    added.push(it);
  }
  showWork();
  if (!S.cur || !S.items.includes(S.cur)) select(added[0]);
  else drawStrip();
  processNext();
}

function showWork() {
  if (!$("#work").hidden) return;
  $("#home").hidden = true;
  $("#work").hidden = false;
  history.pushState({ p: "work" }, "");
  requestAnimationFrame(render);
}

const unsaved = () => S.items.filter((i) => i.state === "done" && !i.saved);
let leaveArmed = 0;
function leaveWork(fromPop) {
  const n = unsaved().length;
  if (n && Date.now() - leaveArmed > 6000) {
    leaveArmed = Date.now();
    if (fromPop) history.pushState({ p: "work" }, "");
    toast(t("{n} cut-out photos aren't saved. Tap Back again to leave without them.", { n }));
    return;
  }
  leaveArmed = 0;
  if (S.job) cancelJob();
  for (const i of S.items) { URL.revokeObjectURL(i.thumb); i.bmp?.close?.(); }
  S.items = [];
  S.cur = null;
  $("#work").hidden = true;
  $("#home").hidden = false;
  if (!fromPop && history.state?.p === "work") history.back();
  $("#pickBtn").focus();
}
$("#workBack").onclick = () => leaveWork(false);
addEventListener("popstate", () => { if (!$("#work").hidden) leaveWork(true); });
addEventListener("beforeunload", (e) => { if (unsaved().length || S.starting) { e.preventDefault(); e.returnValue = ""; } });

const pickers = ["#pick", "#pickMore"];
for (const p of pickers) $(p).addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
for (const l of document.querySelectorAll("label[role=button]")) {
  l.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); l.querySelector("input").click(); } });
}
addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files || [])];
  if (f.length) { e.preventDefault(); addFiles(f); }
});
let dragN = 0;
addEventListener("dragenter", (e) => { if ([...e.dataTransfer.types].includes("Files")) { dragN++; $("#dropCover").hidden = false; } });
addEventListener("dragleave", () => { if (--dragN <= 0) { dragN = 0; $("#dropCover").hidden = true; } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragN = 0;
  $("#dropCover").hidden = true;
  if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
});

// decodes a photo full size (made smaller only past MAXPX, said once)
function decode(it) {
  if (it.bmp) return Promise.resolve(it.bmp);
  return (it.dec ||= decodeNow(it).finally(() => { it.dec = null; }));
}
async function decodeNow(it) {
  let bmp = await createImageBitmap(it.file, { imageOrientation: "from-image" });
  if (bmp.width * bmp.height > MAXPX) {
    const k = Math.sqrt(MAXPX / (bmp.width * bmp.height));
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const small = await createImageBitmap(bmp, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
    bmp.close();
    bmp = small;
    if (!it.shrunk) { it.shrunk = true; toast(t("{name} is very big, so it was made {w} × {h} to fit this device.", { name: it.name, w, h })); }
  }
  it.w = bmp.width;
  it.h = bmp.height;
  it.bmp = bmp;
  return bmp;
}

function release(it) {
  if (!it || it === S.cur) return;
  it.bmp?.close?.();
  it.bmp = null;
  it.full = null;
  it.blur = null;
}

// ---------- the cutting queue ----------
function processNext() {
  if (S.job) return;
  const it = S.items.find((i) => i.state === "wait");
  if (!it) { keepAwake(false); return; }
  S.job = { it };
  it.state = "cut";
  drawStrip();
  updateBusy();
  keepAwake(true);
  (async () => {
    const job = S.job;
    let ready;
    try {
      ready = await startTool();
    } catch (e) {
      if (S.job !== job) return;
      S.job = null;
      it.state = "wait";
      if (e.code === "cancelled") { for (const i of S.items) if (i.state === "wait") i.state = "stopped"; }
      else { it.state = "fail"; it.err = (ERR[e.code] || ERR.other)(); }
      drawStrip();
      updateBusy();
      return;
    }
    if (S.job !== job) return;
    let px;
    try {
      const fresh = !it.bmp;
      const bmp = await decode(it);
      const N = ready.size, c = new OffscreenCanvas(N, N), g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, N, N);
      px = g.getImageData(0, 0, N, N).data;
      if (fresh) release(it);
    } catch {
      S.job = null;
      dropItem(it);
      toast(t("{name} couldn't be opened: this browser can't read that kind of picture. Save it as JPG or PNG and try again.", { name: it.file.name }));
      processNext();
      return;
    }
    if (S.job !== job) return;
    job.t0 = Date.now();
    updateBusy();
    S.worker.postMessage({ t: "run", id: it.id, px }, [px.buffer]);
  })();
}

function onWorker(e) {
  const d = e.data;
  const job = S.job;
  if (!job || d.id !== job.it.id) return;
  const it = job.it;
  S.job = null;
  if (d.t === "mask") {
    const N = S.ready.size;
    const c = document.createElement("canvas");
    c.width = c.height = N;
    const g = c.getContext("2d"), id = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = d.a[i]; }
    g.putImageData(id, 0, 0);
    it.small = c;
    it.state = "done";
    it.ms = d.ms;
    S.lastMs = d.ms;
    safeSet("recorte.ms", String(d.ms));
    if (it === S.cur) { it.full = it.blur = null; announce(t("Background removed.")); }
  } else if (d.t === "error") {
    if (S.ready?.gpu) return gpuFailed(it);
    it.state = "fail";
    it.err = (ERR[d.code] || ERR.other)();
  }
  drawStrip();
  updateBusy();
  render();
  processNext();
}

function gpuFailed(it) {
  safeSet("recorte.cpu", "1");
  gpuP = null;
  S.worker?.terminate();
  S.worker = null;
  S.ready = null;
  it.state = "wait";
  processNext();
}

function workerDied(code) {
  S.worker?.terminate();
  S.worker = null;
  const was = S.ready;
  S.ready = null;
  const it = S.job?.it;
  S.job = null;
  if (!it) return;
  if (was?.gpu) return gpuFailed(it);
  it.state = "fail";
  it.err = (ERR[code] || ERR.other)();
  drawStrip();
  updateBusy();
  processNext();
}

function cancelJob() {
  const it = S.job?.it;
  S.job = null;
  if (S.worker) { S.worker.terminate(); S.worker = null; S.ready = null; }
  for (const i of S.items) if (i.state === "wait" || i.state === "cut") i.state = "stopped";
  keepAwake(false);
  drawStrip();
  updateBusy();
  if (it) toast(t("Stopped."));
}
$("#busyCancel").onclick = cancelJob;
$("#failRetry").onclick = () => {
  for (const i of S.items) if (i.state === "fail" || i.state === "stopped") i.state = "wait";
  updateBusy();
  processNext();
};

function updateBusy() {
  const it = S.cur;
  const st = it?.state;
  const busy = st === "wait" || st === "cut";
  $("#busy").hidden = !busy;
  if (busy) {
    const secs = S.lastMs ? Math.max(2, Math.round(S.lastMs / 1000)) : 0;
    $("#busyText").textContent = st === "wait" && S.job
      ? t("Waiting for the photo before it…")
      : secs ? t("Cutting out… about {n} seconds", { n: secs }) : t("Cutting out… the first one can take up to a minute.");
  }
  $("#failBox").hidden = !(st === "fail" || st === "stopped");
  if (st === "fail") $("#failText").textContent = it.err;
  if (st === "stopped") $("#failText").textContent = t("Stopped before this photo was cut out.");
  const done = st === "done";
  for (const b of document.querySelectorAll(".tools .chip, #saveBtn, #shareBtn")) if (b.id !== "undoBtn") b.disabled = !done;
  $("#bgColor").disabled = $("#bgPhoto").disabled = !done;
  $("#undoBtn").disabled = !done || !it.strokes.length;
  $("#shareBtn").hidden = !canShareFiles();
  $("#saveAll").hidden = S.items.filter((i) => i.state === "done").length < 2;
  const n = S.items.length, i = S.items.indexOf(it) + 1;
  $("#workHead").textContent = n > 1 ? t("Photo {n} of {m}", { n: i, m: n }) : it?.name || "";
}

function announce(text) {
  $("#workHead").setAttribute("aria-label", text);
  setTimeout(() => $("#workHead").removeAttribute("aria-label"), 1500);
}

const LABEL = { wait: "Waiting", cut: "Cutting…", done: "Done", fail: "Didn't work", stopped: "Stopped" };
function drawStrip() {
  const ul = $("#strip");
  ul.hidden = S.items.length < 2;
  ul.replaceChildren(...S.items.map((it) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-current", String(it === S.cur));
    const label = it.saved ? t("Saved") : t(LABEL[it.state]);
    b.setAttribute("aria-label", `${it.name}: ${label}`);
    const img = document.createElement("img");
    img.src = it.thumb;
    img.alt = "";
    img.width = img.height = 64;
    const st = document.createElement("span");
    st.className = "st";
    st.textContent = label;
    b.append(img, st);
    b.onclick = () => select(it);
    li.append(b);
    return li;
  }));
  updateBusy();
}

async function select(it) {
  const old = S.cur;
  S.cur = it;
  release(old);
  S.view = { z: 1, x: 0, y: 0 };
  drawStrip();
  try { await decode(it); } catch {}
  syncTools();
  render();
}

function dropItem(it) {
  const k = S.items.indexOf(it);
  if (k < 0) return;
  S.items.splice(k, 1);
  if (S.cur === it) {
    S.cur = null;
    const next = S.items[Math.min(k, S.items.length - 1)];
    if (next) select(next);
  }
  if (!S.items.length) { S.items = []; leaveArmed = Date.now(); leaveWork(false); }
  drawStrip();
}

$("#removeBtn").onclick = () => {
  const it = S.cur;
  if (!it) return;
  const k = S.items.indexOf(it);
  if (S.job?.it === it) cancelJob();
  if (S.items.length === 1) {
    dropItem(it);
    return;
  }
  dropItem(it);
  toast(t("Photo removed"), { label: t("Undo"), run: () => { S.items.splice(k, 0, it); if (it.state === "cut" || it.state === "stopped") it.state = "wait"; select(it); processNext(); } });
};

// ---------- drawing ----------
const view = $("#view");
const tmp = document.createElement("canvas");

function fullMask(it) {
  if (it.full) return it.full;
  if (!it.small || !it.w) return null;
  const c = document.createElement("canvas");
  c.width = it.w;
  c.height = it.h;
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(it.small, 0, 0, it.w, it.h);
  for (const s of it.strokes) paint(g, s, 0);
  it.full = c;
  return c;
}

function paint(g, s, from) {
  g.save();
  g.globalCompositeOperation = s.mode === "keep" ? "source-over" : "destination-out";
  g.strokeStyle = g.fillStyle = "#fff";
  g.lineWidth = s.r * 2;
  g.lineCap = g.lineJoin = "round";
  const p = s.pts;
  if (p.length === 1) {
    g.beginPath();
    g.arc(p[0][0], p[0][1], s.r, 0, Math.PI * 2);
    g.fill();
  } else {
    g.beginPath();
    const a = Math.max(0, from - 1);
    g.moveTo(p[a][0], p[a][1]);
    for (let i = a + 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
    g.stroke();
  }
  g.restore();
}

function blurOf(it) {
  if (it.blur) return it.blur;
  const k = Math.min(1, 640 / Math.max(it.w, it.h));
  const w = Math.max(1, Math.round(it.w * k)), h = Math.max(1, Math.round(it.h * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  // only the background is blurred: the subject is cut out of the photo first, so it leaves no pale halo of itself
  // around its edges; the hole is filled from around it by blurring wider underneath (a blur of a picture with a
  // hole is a weighted average of what is left)
  const holed = document.createElement("canvas");
  holed.width = w;
  holed.height = h;
  const hg = holed.getContext("2d");
  hg.drawImage(it.bmp, 0, 0, w, h);
  const m = fullMask(it);
  if (m) { hg.globalCompositeOperation = "destination-out"; hg.drawImage(m, 0, 0, w, h); }
  const side = Math.max(w, h), pad = Math.round(side * 0.05);
  const layer = (radius, times) => {
    for (let i = 0; i < times; i++) {
      if ("filter" in g) {
        g.filter = `blur(${Math.max(1, Math.round(radius))}px)`;
        // drawn a bit past the edges so the blur doesn't fade to clear at the border
        g.drawImage(holed, -pad, -pad, w + 2 * pad, h + 2 * pad);
        g.filter = "none";
      } else {
        const k = Math.max(2, Math.round(radius / 1.5));
        const s = document.createElement("canvas");
        s.width = Math.max(1, Math.round(w / k));
        s.height = Math.max(1, Math.round(h / k));
        s.getContext("2d").drawImage(holed, 0, 0, s.width, s.height);
        g.imageSmoothingQuality = "high";
        g.drawImage(s, 0, 0, w, h);
      }
    }
  };
  layer(side * 0.12, 4);
  layer(side * 0.045, 3);
  layer(side * 0.018, 2);
  it.blur = c;
  return c;
}

// draws the background, then the cut-out, into g over the rectangle x, y, w, h
function compose(g, it, x, y, w, h, holding, scratch) {
  const bg = it.bg;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (bg.k === "white" || bg.k === "color") { g.fillStyle = bg.k === "white" ? "#ffffff" : bg.c; g.fillRect(x, y, w, h); }
  else if (bg.k === "blur") { g.imageSmoothingQuality = "high"; g.drawImage(blurOf(it), x, y, w, h); }
  else if (bg.k === "photo" && bg.img) {
    const k = Math.max(w / bg.img.width, h / bg.img.height), bw = bg.img.width * k, bh = bg.img.height * k;
    g.drawImage(bg.img, x + (w - bw) / 2, y + (h - bh) / 2, bw, bh);
  }
  g.restore();
  const m = fullMask(it);
  if (holding || !m) { g.drawImage(it.bmp, x, y, w, h); return; }
  const sg = scratch.getContext("2d");
  sg.clearRect(0, 0, scratch.width, scratch.height);
  sg.globalCompositeOperation = "source-over";
  sg.imageSmoothingQuality = "high";
  sg.drawImage(it.bmp, x, y, w, h);
  sg.globalCompositeOperation = "destination-in";
  sg.drawImage(m, x, y, w, h);
  sg.globalCompositeOperation = "source-over";
  g.drawImage(scratch, 0, 0);
}

function geom() {
  const it = S.cur, dpr = devicePixelRatio || 1;
  const cw = Math.round(view.clientWidth * dpr), ch = Math.round(view.clientHeight * dpr);
  const s0 = Math.min(cw / it.w, ch / it.h) * 0.96, s = s0 * S.view.z;
  const dx = (cw - it.w * s) / 2 + S.view.x * dpr, dy = (ch - it.h * s) / 2 + S.view.y * dpr;
  return { dpr, cw, ch, s, dx, dy };
}

let rq = 0;
function render() {
  if (rq) return;
  rq = requestAnimationFrame(() => {
    rq = 0;
    const it = S.cur;
    const g = view.getContext("2d");
    if (!it || !it.bmp || $("#work").hidden) { g.clearRect(0, 0, view.width, view.height); return; }
    const { cw, ch, s, dx, dy, dpr } = geom();
    if (view.width !== cw || view.height !== ch) { view.width = cw; view.height = ch; }
    if (tmp.width !== cw || tmp.height !== ch) { tmp.width = cw; tmp.height = ch; }
    g.clearRect(0, 0, cw, ch);
    g.imageSmoothingQuality = "high";
    if (it.state !== "done") { g.globalAlpha = 0.55; g.drawImage(it.bmp, dx, dy, it.w * s, it.h * s); g.globalAlpha = 1; return; }
    compose(g, it, dx, dy, it.w * s, it.h * s, S.holding, tmp);
    if (S.brush && pointerAt) {
      g.beginPath();
      g.arc(pointerAt[0] * dpr, pointerAt[1] * dpr, (Number($("#brushSize").value) * dpr) / 2, 0, Math.PI * 2);
      g.lineWidth = 2 * dpr;
      g.strokeStyle = S.brush === "keep" ? "#22c55e" : "#ef4444";
      g.stroke();
    }
  });
}
new ResizeObserver(render).observe(view);

// ---------- background ----------
function syncTools() {
  const it = S.cur;
  if (!it) return;
  for (const b of document.querySelectorAll("[data-bg]")) b.setAttribute("aria-pressed", String(it.bg.k === b.dataset.bg));
  $("#colorChip").classList.toggle("on", it.bg.k === "color");
  $("#colorChip").setAttribute("aria-pressed", String(it.bg.k === "color"));
  $("#photoChip").setAttribute("aria-pressed", String(it.bg.k === "photo"));
  updateBusy();
}

function setBg(bg) {
  const it = S.cur;
  if (!it) return;
  it.bg = bg;
  it.saved = false;
  syncTools();
  render();
  drawStrip();
  const others = S.items.filter((i) => i !== it && i.bg !== bg);
  if (others.length) toast(t("Background changed for this photo."), { label: t("Use it for all"), run: () => { for (const i of S.items) { i.bg = bg; i.saved = false; } drawStrip(); render(); } });
}
for (const b of document.querySelectorAll("[data-bg]")) b.onclick = () => setBg({ k: b.dataset.bg });
$("#bgColor").addEventListener("input", (e) => { if (S.cur) { S.cur.bg = { k: "color", c: e.target.value }; S.cur.saved = false; syncTools(); render(); } });
$("#bgColor").addEventListener("change", (e) => setBg({ k: "color", c: e.target.value }));
$("#bgPhoto").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    setBg({ k: "photo", img: await createImageBitmap(f, { imageOrientation: "from-image" }) });
  } catch {
    toast(t("{name} couldn't be opened: this browser can't read that kind of picture. Save it as JPG or PNG and try again.", { name: f.name }));
  }
});

// ---------- brush, zoom, compare ----------
function setBrush(mode) {
  S.brush = S.brush === mode ? null : mode;
  for (const b of document.querySelectorAll("[data-brush]")) b.setAttribute("aria-pressed", String(S.brush === b.dataset.brush));
  $("#sizeWrap").hidden = $("#brushHint").hidden = !S.brush;
  $("#stage").classList.toggle("brush", !!S.brush);
  render();
}
for (const b of document.querySelectorAll("[data-brush]")) b.onclick = () => setBrush(b.dataset.brush);

const pts = new Map();
let stroke = null, pinch = null, pan = null, pointerAt = null;
const stage = $("#stage");
function toImage(e) {
  const r = view.getBoundingClientRect(), { dpr, s, dx, dy } = geom();
  return [((e.clientX - r.left) * dpr - dx) / s, ((e.clientY - r.top) * dpr - dy) / s];
}
stage.addEventListener("pointerdown", (e) => {
  const it = S.cur;
  if (!it || it.state !== "done" || e.target.closest(".busy")) return;
  stage.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) {
    if (stroke && stroke.pts.length < 6) { it.full = it.blur = null; stroke = null; fullMask(it); }
    else if (stroke) endStroke();
    const [a, b] = [...pts.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, z: S.view.z, x: S.view.x, y: S.view.y };
    pan = null;
    return;
  }
  if (S.brush) {
    const r = Number($("#brushSize").value) / 2 * geom().dpr / geom().s;
    stroke = { mode: S.brush, r, pts: [toImage(e)] };
    paint(fullMask(it).getContext("2d"), stroke, 0);
    render();
  } else if (S.view.z > 1) pan = { sx: e.clientX, sy: e.clientY, x: S.view.x, y: S.view.y };
});
stage.addEventListener("pointermove", (e) => {
  const r = view.getBoundingClientRect();
  pointerAt = [e.clientX - r.left, e.clientY - r.top];
  if (!pts.has(e.pointerId)) { if (S.brush) render(); return; }
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && pts.size >= 2) {
    const [a, b] = [...pts.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    zoomAt(pinch, Math.min(12, Math.max(1, (pinch.z * d) / pinch.d)), pinch.mx, pinch.my, mx - pinch.mx, my - pinch.my);
    return;
  }
  if (stroke) {
    stroke.pts.push(toImage(e));
    paint(fullMask(S.cur).getContext("2d"), stroke, stroke.pts.length - 1);
    render();
  } else if (pan) {
    S.view.x = pan.x + e.clientX - pan.sx;
    S.view.y = pan.y + e.clientY - pan.sy;
    render();
  }
});
function endStroke() {
  const it = S.cur;
  if (!stroke || !it) return;
  it.strokes.push(stroke);
  it.saved = false;
  it.blur = null;
  stroke = null;
  updateBusy();
  drawStrip();
  render();
}
const up = (e) => {
  pts.delete(e.pointerId);
  if (pts.size < 2) pinch = null;
  if (!pts.size) { endStroke(); pan = null; }
};
stage.addEventListener("pointerup", up);
stage.addEventListener("pointercancel", up);
stage.addEventListener("pointerleave", () => { pointerAt = null; if (S.brush) render(); });

// zoom so the image point under (cx, cy) stays under the fingers' midpoint
function zoomAt(from, z, cx, cy, mvx = 0, mvy = 0) {
  const it = S.cur;
  if (!it) return;
  const r = view.getBoundingClientRect();
  const cw = r.width, ch = r.height, s0 = Math.min(cw / it.w, ch / it.h) * 0.96;
  const px = cx - r.left, py = cy - r.top;
  const dx0 = (cw - it.w * s0 * from.z) / 2 + from.x, dy0 = (ch - it.h * s0 * from.z) / 2 + from.y;
  const ix = (px - dx0) / (s0 * from.z), iy = (py - dy0) / (s0 * from.z);
  const dx1 = px + mvx - ix * s0 * z, dy1 = py + mvy - iy * s0 * z;
  S.view.z = z;
  S.view.x = z === 1 ? 0 : dx1 - (cw - it.w * s0 * z) / 2;
  S.view.y = z === 1 ? 0 : dy1 - (ch - it.h * s0 * z) / 2;
  render();
}
stage.addEventListener("wheel", (e) => {
  if (!S.cur || S.cur.state !== "done") return;
  e.preventDefault();
  zoomAt({ ...S.view }, Math.min(12, Math.max(1, S.view.z * Math.exp(-e.deltaY * 0.0015))), e.clientX, e.clientY);
}, { passive: false });

$("#undoBtn").onclick = () => {
  const it = S.cur;
  if (!it?.strokes.length) return;
  it.strokes.pop();
  it.full = it.blur = null;
  it.saved = false;
  updateBusy();
  render();
};
const hold = (on) => { S.holding = on; $("#holdBtn").setAttribute("aria-pressed", String(on)); render(); };
$("#holdBtn").addEventListener("pointerdown", () => hold(true));
for (const ev of ["pointerup", "pointerleave", "pointercancel"]) $("#holdBtn").addEventListener(ev, () => S.holding && hold(false));
$("#holdBtn").addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); hold(true); } });
$("#holdBtn").addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") hold(false); });
$("#holdBtn").addEventListener("contextmenu", (e) => e.preventDefault());

// ---------- saving ----------
async function outFile(it) {
  const fresh = !it.bmp;
  await decode(it);
  const c = document.createElement("canvas");
  c.width = it.w;
  c.height = it.h;
  const sc = document.createElement("canvas");
  sc.width = it.w;
  sc.height = it.h;
  compose(c.getContext("2d"), it, 0, 0, it.w, it.h, false, sc);
  const png = it.bg.k === "none";
  const blob = await new Promise((ok) => c.toBlob(ok, png ? "image/png" : "image/jpeg", 0.92));
  if (fresh) release(it);
  const name = `${it.name} ${png ? t("(no background)") : t("(new background)")}.${png ? "png" : "jpg"}`;
  return new File([blob], name, { type: blob.type });
}

function download(f) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(f);
  a.download = f.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const canShareFiles = () => {
  try { return !!navigator.canShare?.({ files: [new File([""], "a.png", { type: "image/png" })] }); } catch { return false; }
};

async function share(files) {
  try {
    await navigator.share({ files });
    return true;
  } catch (e) {
    if (e.name !== "AbortError") toast(t("Sharing didn't work here. Use Save instead."));
    return false;
  }
}

$("#saveBtn").onclick = async () => {
  const it = S.cur;
  if (!it || it.state !== "done") return;
  const f = await outFile(it);
  download(f);
  it.saved = true;
  drawStrip();
  toast(t("Saved in your Downloads: {name}", { name: f.name }), canShareFiles() ? { label: t("Share"), run: () => share([f]) } : null);
};
$("#shareBtn").onclick = async () => {
  const it = S.cur;
  if (!it || it.state !== "done") return;
  if (await share([await outFile(it)])) { it.saved = true; drawStrip(); }
};
$("#saveAll").onclick = async () => {
  const done = S.items.filter((i) => i.state === "done");
  for (const it of done) {
    download(await outFile(it));
    it.saved = true;
    await new Promise((r) => setTimeout(r, 350));
  }
  drawStrip();
  toast(t("Saved {n} photos in your Downloads", { n: done.length }));
};

// ---------- feedback ----------
document.addEventListener("click", (e) => {
  if (!e.target.closest(".fbOpen")) return;
  e.preventDefault();
  openFeedback({
    app: "recorte", version: VERSION, t, toast,
    details: () => ({ page: $("#work").hidden ? "home" : "work", gpu: !!S.ready?.gpu, size: S.ready?.size || 0, threads: S.ready?.threads || 0, isolated: crossOriginIsolated, photos: S.items.length, lastMs: S.lastMs }),
  });
});

// ---------- offline copy of the app ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

// ---------- photos shared to Recorte (share sheet, APP-RULES 222): sw.js keeps them in "recorte-share" ----------
async function takeShared() {
  const q = new URLSearchParams(location.search), n = q.get("shared");
  if (n === null) return;
  history.replaceState(null, "", location.pathname);
  if (n === "lost") { toast(t("Recorte wasn't ready for that yet. Share the photos again.")); return; }
  const files = [];
  try {
    const c = await caches.open("recorte-share");
    for (const k of await c.keys()) {
      const r = await c.match(k);
      if (r) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get("x-name") || "photo"), { type: r.headers.get("content-type") || "image/jpeg" }));
      await c.delete(k);
    }
  } catch {}
  if (files.length) addFiles(files);
  else toast(t("No photo came with the share. Try choosing it here instead."));
}
takeShared();
document.documentElement.lang = LANG;
