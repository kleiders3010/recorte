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
  // on the work screen it sits above the tools, so it never covers their buttons (U-RC21)
  const tools = document.querySelector("#work:not([hidden]) .tools");
  d.style.bottom = tools ? `${tools.getBoundingClientRect().height + 10}px` : "";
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

// the browser lets the screen lock go when the app is hidden; it is asked for again on return (U-RC15)
let lock = null, awake = false;
async function keepAwake(on) {
  awake = on;
  try {
    if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && awake) keepAwake(true); });

// screen readers: a live region that really speaks (an aria-label change doesn't, U-RC12)
function say(text) {
  const r = $("#sr");
  r.textContent = "";
  setTimeout(() => { r.textContent = text; }, 50);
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
  $("#modelDrop").textContent = t("Remove the downloaded tool ({mb} MB)", { mb: mb(await keptSize()) || mb(size) });
  dropArmed = 0;
}
// everything kept in the tool's storage (also another version's parts), for the remove button
async function keptSize() {
  const m = await getManifest();
  if (!m) return 0;
  const c = await caches.open(MODEL_CACHE), keys = new Set((await c.keys()).map((r) => r.url));
  let n = 0;
  for (const f of Object.values(m.files)) for (const p of f.parts) if (keys.has(new URL(`/parts/${p.f}?h=${p.h.slice(0, 12)}`, location.href).href)) n += p.n;
  return n;
}
// asks once before deleting (U-RC16): the first tap says what happens, the second removes
let dropArmed = 0;
$("#modelDrop").onclick = async () => {
  if (Date.now() - dropArmed > 6000) {
    dropArmed = Date.now();
    $("#modelDrop").textContent = t("Tap again to remove it. Recorte downloads it again next time ({mb} MB).", { mb: mb(await toolSize()) });
    return;
  }
  dropArmed = 0;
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

const cancelled = () => Object.assign(new Error("cancelled"), { code: "cancelled" });

// before any download: what it is, how big, and a warning on mobile data or low space; nothing starts until Download
// (APP-RULES 253; U-RC1, U-RC6). Resolves true for Download, false for Not now / Back / Esc.
async function askDownload(size, why) {
  const anyKept = (await keptSize().catch(() => 0)) > 0;
  $("#dlHead").textContent = t("Get the cutting tool?");
  $("#dlAskText").textContent = why === "gpu"
    ? t("This device's graphics chip couldn't run the cutting tool. Recorte needs the version for the processor: {mb} MB, once.", { mb: mb(size) })
    : anyKept
      ? t("A newer cutting tool is ready: {mb} MB, once.", { mb: mb(size) })
      : t("To cut out photos, Recorte needs its cutting tool: {mb} MB, once.", { mb: mb(size) });
  const warn = [];
  const c = navigator.connection;
  if (c && (c.type === "cellular" || c.saveData)) warn.push(t("You're on mobile data: this can use a lot of it."));
  try {
    const e = await navigator.storage?.estimate?.();
    if (e?.quota && e.quota - e.usage < size * 1.1) warn.push(t("This device seems to have only {free} MB free for it.", { free: mb(e.quota - e.usage) }));
  } catch {}
  $("#dlWarn").textContent = warn.join(" ");
  $("#dlWarn").hidden = !warn.length;
  $("#dlAsk").hidden = false;
  $("#dlRun").hidden = true;
  return new Promise((ok) => {
    let close = null;
    const done = (yes) => { S.ask = null; close(); ok(yes); };
    S.ask = () => done(false); // Back while asking
    close = openSheet($("#dlSheet"), () => done(false));
    $("#dlGo").onclick = () => done(true);
    $("#dlLater").onclick = () => done(false);
  });
}

// starts the worker and waits until the model is loaded; asks first and shows the download sheet when parts must
// come from the net
function startTool(why) {
  if (S.ready) return Promise.resolve(S.ready);
  if (S.starting) return S.starting;
  S.starting = (async () => {
    const gpu = await wantGpu();
    const kept = await toolKept().catch(() => false);
    let close = null;
    if (!kept) {
      if (!(await askDownload(await toolSize(), why || S.why))) { S.starting = null; throw cancelled(); }
      S.why = null;
      $("#dlHead").textContent = t("Getting the cutting tool");
      $("#dlAsk").hidden = true;
      $("#dlRun").hidden = false;
      $("#dlBar").value = 0;
      $("#dlText").textContent = t("Starting…");
      close = openSheet($("#dlSheet"), () => $("#dlCancel").click());
    }
    keepAwake(true);
    const w = new Worker("/cut.js", { type: "module" });
    S.worker = w;
    try {
      return await new Promise((ok, no) => {
        // Cancel, Back while downloading (U-RC5) and leaving the photos all stop it the same way
        S.stopStart = () => no(cancelled());
        $("#dlCancel").onclick = () => no(cancelled());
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
        // ask the browser to keep the tool when space runs low (U-RC6)
        navigator.storage?.persist?.().catch(() => {});
        showToolNote();
        return d;
      });
    } catch (e) {
      w.terminate();
      if (S.worker === w) S.worker = null;
      if (e.code === "gpu") {
        // the graphics chip couldn't take it: the processor's version from now on, the chip's parts let go (U-RC4)
        await useCpu();
        close?.();
        close = null;
        S.starting = null;
        return startTool("gpu");
      }
      throw e;
    } finally {
      S.stopStart = null;
      close?.();
      S.starting = null;
      if (!S.job) keepAwake(false);
    }
  })();
  return S.starting;
}

// from now on the processor's version; the graphics chip's parts are deleted so they don't take room (U-RC4)
async function useCpu() {
  safeSet("recorte.cpu", "1");
  gpuP = null;
  try {
    const m = await getManifest(), c = await caches.open(MODEL_CACHE);
    for (const f of ["jsep", "m768"]) for (const p of m?.files[f]?.parts || []) await c.delete(new URL(`/parts/${p.f}?h=${p.h.slice(0, 12)}`, location.href).href);
  } catch {}
}

// ---------- photos ----------
function baseName(name) {
  const b = String(name || "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 80);
  return !b || /^image$/i.test(b) ? `${t("Photo")} ${new Date().toISOString().slice(0, 10)}` : b;
}

// show: the first new photo is the one on screen (a share), even when others are open
async function addFiles(list, show) {
  const files = [...list].filter((f) => f && (f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)));
  const skipped = [...list].filter((f) => !files.includes(f));
  // one notice names them all (one per file replaced the one before, so only the last was seen)
  if (skipped.length === 1) toast(t("{name} isn't a photo, so it was left out.", { name: skipped[0].name }));
  else if (skipped.length) toast(t("{names} aren't photos, so they were left out.", { names: skipped.map((f) => f.name).join(", ") }));
  if (!files.length) return;
  const added = [];
  for (const file of files) {
    const it = { id: S.nextId++, file, name: baseName(file.name), state: "wait", strokes: [], bg: { k: "none" }, saved: false, thumb: URL.createObjectURL(file) };
    S.items.push(it);
    added.push(it);
  }
  showWork();
  if (show || !S.cur || !S.items.includes(S.cur)) select(added[0]);
  else drawStrip();
  saveSession();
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
  dropSession();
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
addEventListener("popstate", () => {
  // Back with the download sheet open is its Cancel / Not now, and the photos stay (U-RC5, APP-RULES 170)
  if (!$("#dlSheet").hidden) {
    history.pushState({ p: "work" }, "");
    if (S.ask) S.ask();
    else $("#dlCancel").click();
    return;
  }
  if (!$("#work").hidden) leaveWork(true);
});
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
      it.tiny = tinyOf(bmp);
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
    makeThumb(it, it.tiny);
    it.tiny = null;
    // almost nothing kept: say what to do next instead of an empty checkerboard (U-RC10)
    let kept = 0;
    for (let i = 0; i < N * N; i++) if (d.a[i] > 128) kept++;
    it.empty = kept / (N * N) < 0.01;
    if (it === S.cur) {
      it.full = it.blur = null;
      if (it.empty) {
        toast(t("Nothing clear to keep was found. Paint over what you want with Bring back."));
        if (S.brush !== "keep") setBrush("keep");
      } else announce(t("Background removed."));
    }
    saveSession();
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

async function gpuFailed(it) {
  S.worker?.terminate();
  S.worker = null;
  S.ready = null;
  await useCpu();
  S.why = "gpu"; // the ask before the next download says why (U-RC4)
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
  S.stopStart?.(); // a download in progress stops too, and its sheet closes (U-RC5)
  S.ask?.();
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
    // the estimate is the cut itself; getting the tool ready first is said as such, and the seconds so far count up
    // (U-RC9)
    const secs = S.lastMs ? Math.max(2, Math.round(S.lastMs / 1000)) : 0;
    const job = S.job?.it === it ? S.job : null;
    const so = job?.t0 ? Math.round((Date.now() - job.t0) / 1000) : 0;
    $("#busyText").textContent = st === "wait" && S.job
      ? t("Waiting for the photo before it…")
      : !job?.t0 ? t("Getting ready…")
        : secs ? t("Cutting out… {s} s (usually about {n} s)", { s: so, n: secs }) : t("Cutting out… {s} s (the first one can take up to a minute)", { s: so });
  }
  clearTimeout(S.tick);
  if (busy && S.job?.t0) S.tick = setTimeout(updateBusy, 1000);
  $("#failBox").hidden = !(st === "fail" || st === "stopped");
  if (st === "fail") $("#failText").textContent = it.err;
  if (st === "stopped") $("#failText").textContent = t("Stopped before this photo was cut out.");
  const done = st === "done";
  for (const b of document.querySelectorAll(".tools .chip, #saveBtn, #shareBtn")) if (b.id !== "undoBtn") b.disabled = !done || saving;
  // APP-RULES 289 (Cambia U-C9 sweep): a saved photo's button says "Saved" and waits for a change (another
  // background, the brush), so a second tap doesn't make a duplicate; Share stays for sending it on
  if (!saving) {
    const savedNow = done && !!it?.saved;
    $("#saveBtn").textContent = savedNow ? t("Saved") : t("Save");
    if (savedNow) $("#saveBtn").disabled = true;
  }
  $("#bgColor").disabled = $("#bgPhoto").disabled = !done;
  $("#colorChip").classList.toggle("off", !done);
  $("#photoChip").classList.toggle("off", !done);
  $("#saveAll").disabled = saving;
  $("#doneHint").hidden = !done || !!S.brush || S.brushUsed || it.empty || S.holding || S.view.z > 1;
  if (it) {
    $("#view").setAttribute("aria-label", S.holding ? t("{name}: the original photo", { name: it.name })
      : done ? t("{name}: background removed", { name: it.name })
        : busy ? t("{name}: being cut out", { name: it.name }) : t("{name}: not cut out", { name: it.name }));
  }
  $("#undoBtn").disabled = !done || !it.strokes.length;
  $("#shareBtn").hidden = !canShareFiles();
  $("#saveAll").hidden = S.items.filter((i) => i.state === "done").length < 2;
  const n = S.items.length, i = S.items.indexOf(it) + 1;
  $("#workHead").textContent = n > 1 ? t("Photo {n} of {m}", { n: i, m: n }) : it?.name || "";
}

const announce = say;

// the strip shows the cut-out once it is done, a small copy (light on memory: no full-size decode, U-RC18)
function tinyOf(src) {
  const k = 128 / Math.max(src.width, src.height);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(src.width * k));
  c.height = Math.max(1, Math.round(src.height * k));
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function makeThumb(it, tiny) {
  if (!tiny || !it.small) return;
  const c = document.createElement("canvas");
  c.width = tiny.width;
  c.height = tiny.height;
  const g = c.getContext("2d");
  g.drawImage(tiny, 0, 0);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(it.small, 0, 0, c.width, c.height);
  it.cutThumb = c.toDataURL("image/png");
}

// ---------- the open photos are kept on this device until the person leaves them on purpose (U-RC3) ----------
// Android may close the page while the gallery or another app is in front; coming back offers to go on.
function idb(mode, fn) {
  return new Promise((ok, no) => {
    const r = indexedDB.open("recorte", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("s");
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const db = r.result, tx = db.transaction("s", mode), q = fn(tx.objectStore("s"));
      tx.oncomplete = () => { db.close(); ok(q?.result); };
      tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
    };
  });
}
let saveT = 0;
function saveSession() {
  clearTimeout(saveT);
  saveT = setTimeout(writeSession, 400);
}
async function writeSession() {
  try {
    if (!S.items.length) { await idb("readwrite", (s) => s.delete("session")); return; }
    const items = [];
    for (const it of S.items) {
      if (it.state === "done" && it.small && !it.maskBlob) it.maskBlob = await new Promise((ok) => it.small.toBlob(ok, "image/png"));
      const bg = it.bg.k === "photo" ? { k: "photo", file: it.bg.file } : { k: it.bg.k, c: it.bg.c };
      items.push({ name: it.name, file: it.file, mask: it.state === "done" ? it.maskBlob || null : null, strokes: it.strokes, bg, saved: it.saved, cutThumb: it.cutThumb || null });
    }
    await idb("readwrite", (s) => s.put({ items, cur: S.items.indexOf(S.cur), at: Date.now() }, "session"));
  } catch {}
}
const dropSession = () => { clearTimeout(saveT); idb("readwrite", (s) => s.delete("session")).catch(() => {}); };

const readSession = () => idb("readonly", (s) => s.get("session")).catch(() => null);
async function offerResume() {
  const ses = await readSession();
  if (!ses?.items?.length || !$("#work").hidden || S.items.length) return;
  $("#resumeText").textContent = t("{n} photos from last time are still here.", { n: ses.items.length });
  $("#resume").hidden = false;
  $("#resumeGo").onclick = () => resume(ses);
  $("#resumeDrop").onclick = () => { $("#resume").hidden = true; dropSession(); $("#pickBtn").focus(); };
}
async function resume(ses, quiet) { // quiet: another photo is about to be shown (a share)
  $("#resume").hidden = true;
  const added = [];
  for (const x of ses.items) {
    const it = { id: S.nextId++, file: x.file, name: x.name, state: "wait", strokes: x.strokes || [], bg: { k: "none" }, saved: !!x.saved, thumb: URL.createObjectURL(x.file), cutThumb: x.cutThumb || null };
    if (x.bg?.k === "photo") {
      try { it.bg = { k: "photo", file: x.bg.file, img: await createImageBitmap(x.bg.file, { imageOrientation: "from-image" }) }; } catch {}
    } else if (x.bg) it.bg = x.bg;
    if (x.mask) {
      try {
        const b = await createImageBitmap(x.mask);
        const c = document.createElement("canvas");
        c.width = b.width;
        c.height = b.height;
        c.getContext("2d").drawImage(b, 0, 0);
        b.close();
        Object.assign(it, { small: c, maskBlob: x.mask, state: "done" });
      } catch {}
    }
    S.items.push(it);
    added.push(it);
  }
  showWork();
  if (!quiet) select(added[Math.min(Math.max(0, ses.cur), added.length - 1)]);
  processNext();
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
    img.src = it.state === "done" && it.cutThumb ? it.cutThumb : it.thumb;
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
  // the last photo too gets Undo (U-RC2): the screen goes home, Undo brings the photo and its work back
  dropItem(it);
  toast(t("Photo removed"), { label: t("Undo"), run: () => {
    S.items.splice(Math.min(k, S.items.length), 0, it);
    if (it.state === "cut" || it.state === "stopped") it.state = "wait";
    showWork();
    select(it);
    saveSession();
    processNext();
  } });
  saveSession();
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
    $("#fitBtn").hidden = !(S.view.z > 1);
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
  saveSession();
  const others = S.items.filter((i) => i !== it && i.bg !== bg);
  if (others.length) toast(t("Background changed for this photo."), { label: t("Use it for all"), run: () => { for (const i of S.items) { i.bg = bg; i.saved = false; } drawStrip(); render(); saveSession(); } });
}
for (const b of document.querySelectorAll("[data-bg]")) b.onclick = () => setBg({ k: b.dataset.bg });
$("#bgColor").addEventListener("input", (e) => { if (S.cur) { S.cur.bg = { k: "color", c: e.target.value }; S.cur.saved = false; syncTools(); render(); } });
$("#bgColor").addEventListener("change", (e) => setBg({ k: "color", c: e.target.value }));
// a tap on Colour uses the colour shown at once (picking the same one again fires no change, U-RC20)
$("#bgColor").addEventListener("click", (e) => { if (S.cur && S.cur.bg.k !== "color") setBg({ k: "color", c: e.target.value }); });
$("#bgPhoto").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    setBg({ k: "photo", file: f, img: await createImageBitmap(f, { imageOrientation: "from-image" }) });
  } catch {
    toast(t("{name} couldn't be opened: this browser can't read that kind of picture. Save it as JPG or PNG and try again.", { name: f.name }));
  }
});

// ---------- brush, zoom, compare ----------
function setBrush(mode) {
  S.brush = S.brush === mode ? null : mode;
  if (S.brush) S.brushUsed = true;
  for (const b of document.querySelectorAll("[data-brush]")) b.setAttribute("aria-pressed", String(S.brush === b.dataset.brush));
  $("#sizeWrap").hidden = $("#brushHint").hidden = !S.brush;
  $("#stage").classList.toggle("brush", !!S.brush);
  updateBusy();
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
// double tap (no brush on) zooms in there, or back to the whole photo (U-RC17)
let lastTap = null;
function doubleTap(e) {
  const now = Date.now(), at = [e.clientX, e.clientY];
  const hit = lastTap && now - lastTap.t < 320 && Math.hypot(at[0] - lastTap.at[0], at[1] - lastTap.at[1]) < 30;
  lastTap = hit ? null : { t: now, at };
  if (!hit) return false;
  if (S.view.z > 1) { S.view = { z: 1, x: 0, y: 0 }; render(); }
  else zoomAt({ ...S.view }, 2.5, e.clientX, e.clientY);
  return true;
}
$("#fitBtn").onclick = () => { S.view = { z: 1, x: 0, y: 0 }; render(); };
stage.addEventListener("pointerdown", (e) => {
  const it = S.cur;
  if (!it || it.state !== "done" || e.target.closest(".busy, .fitBtn")) return;
  if (!S.brush && e.isPrimary && doubleTap(e)) return;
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
  saveSession();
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
  saveSession();
  updateBusy();
  render();
};
const hold = (on) => { S.holding = on; $("#holdBtn").setAttribute("aria-pressed", String(on)); updateBusy(); render(); };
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
  if (!blob) throw Object.assign(new Error("toBlob"), { code: "memory" }); // the browser couldn't make it (memory)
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

// a save shows it is working, can't run twice, and says when the phone ran out of memory (U-RC7)
let saving = false;
async function busySave(btn, work) {
  if (saving) return;
  saving = true;
  const kids = [...btn.childNodes]; // the Share button holds an icon too
  btn.disabled = true;
  btn.replaceChildren(t("Saving…"));
  try {
    await work();
  } catch (e) {
    if (e?.name !== "AbortError") toast(t("Couldn't make the picture: this device ran out of memory. Close other apps and try again."));
  } finally {
    saving = false;
    btn.replaceChildren(...kids);
    updateBusy();
  }
}
$("#saveBtn").onclick = () => busySave($("#saveBtn"), async () => {
  const it = S.cur;
  if (!it || it.state !== "done") return;
  const f = await outFile(it);
  download(f);
  it.saved = true;
  drawStrip();
  saveSession();
  toast(t("Downloading {name}. If it doesn't show in your downloads, use Share.", { name: f.name }), canShareFiles() ? { label: t("Share"), run: () => share([f]) } : null);
});
$("#shareBtn").onclick = () => busySave($("#shareBtn"), async () => {
  const it = S.cur;
  if (!it || it.state !== "done") return;
  if (await share([await outFile(it)])) { it.saved = true; drawStrip(); saveSession(); }
});
// several: on a phone one share with every file (a browser may block a row of downloads after the first, U-RC8);
// elsewhere downloads one after another, and the message says to allow them if the browser asks
$("#saveAll").onclick = () => busySave($("#saveAll"), async () => {
  const done = S.items.filter((i) => i.state === "done");
  const files = [];
  for (const it of done) files.push(await outFile(it));
  if (canShareFiles() && matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) {
    if (await share(files)) { for (const it of done) it.saved = true; drawStrip(); saveSession(); }
    return;
  }
  for (const f of files) {
    download(f);
    await new Promise((r) => setTimeout(r, 350));
  }
  for (const it of done) it.saved = true;
  drawStrip();
  saveSession();
  toast(t("Downloading {n} photos. If your browser asks about saving several files, allow it.", { n: done.length }));
});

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
  if (n === "lost") { toast(t("Recorte was still setting up. Share the photos again: it works from now on.")); return; }
  const files = [];
  try {
    const c = await caches.open("recorte-share");
    for (const k of await c.keys()) {
      const r = await c.match(k);
      if (r) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get("x-name") || "photo"), { type: r.headers.get("content-type") || "image/jpeg" }));
      await c.delete(k);
    }
  } catch {}
  if (files.length) {
    // photos kept from last time (not left on purpose) stay, the shared ones join them: a share never replaces them
    // unseen (the start page's "still here" offer is skipped on this path)
    const ses = await readSession();
    if (ses?.items?.length && !S.items.length) await resume(ses, true);
    addFiles(files, true);
  } else toast(t("No photo came with the share. Try choosing it here instead."));
}
takeShared().then(offerResume);
document.documentElement.lang = LANG;
