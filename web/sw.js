// Recorte works with no internet once it has been opened (that is the point of a tool that never uploads): pages
// and files come fresh from the server when there is a connection (network first) and from the kept copy when there
// is none. The cutting model and runtime are kept by cut.js in their own cache ("recorte-model-1"), never here.
// The offline page is for a phone that never had the app (APP-RULES 178).
const CACHE = "recorte-app-2";
const at = (f) => new URL(f, self.registration.scope).href;
const OFFLINE = at("offline");
const SHELL = at("./");
const FILES = ["offline", "privacy", "offline.js", "pages.js", "i18n.js", "feedback.js", "style.css", "app.js", "cut.js", "img/icon-192.png", "manifest.webmanifest",
  "vendor/ort/ort.all.min.mjs", "vendor/ort/ort.wasm.min.mjs", "vendor/ort/ort-wasm-simd-threaded.mjs", "vendor/ort/ort-wasm-simd-threaded.jsep.mjs"].map(at);

self.addEventListener("install", (e) => {
  // a failed copy fails the install: the browser tries again on the next visit
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...FILES, SHELL])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("recorte-app-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
const keep = (key, res) => {
  if (res.ok && res.type === "basic") caches.open(CACHE).then((c) => c.put(key, res.clone())).catch(() => {});
  return res;
};
// Photos shared to Recorte (the phone's share sheet, APP-RULES 222) arrive as a POST to /share: they are kept in
// "recorte-share" for the page to pick up (?shared=<count>), never sent anywhere.
const SHARE = "recorte-share";
async function takeShare(req) {
  let files = [];
  try { files = (await req.formData()).getAll("photos").filter((f) => f && typeof f !== "string" && f.size); } catch {}
  const c = await caches.open(SHARE);
  await Promise.all((await c.keys()).map((k) => c.delete(k)));
  await Promise.all(files.map((f, i) => c.put(at("shared/" + i), new Response(f, { headers: { "content-type": f.type || "image/jpeg", "x-name": encodeURIComponent(f.name || "photo") } }))));
  return Response.redirect(at("./?shared=" + files.length), 303);
}
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method === "POST" && new URL(req.url).pathname === "/share") { e.respondWith(takeShare(req)); return; }
  if (req.method !== "GET") return;
  if (req.mode === "navigate") {
    const path = new URL(req.url).pathname;
    const page = !/\/(offline|privacy|404)(\.html)?$/.test(path);
    // the privacy page is kept too, so it opens offline for someone who has the app (U-RC25)
    const kept = page ? SHELL : /\/privacy(\.html)?$/.test(path) ? at("privacy") : OFFLINE;
    e.respondWith(
      fetch(req)
        .then((res) => (page ? keep(SHELL, res) : res))
        .catch(() => caches.match(kept).then((r) => r || caches.match(OFFLINE)).then((r) => r || Response.error())),
    );
    return;
  }
  const url = req.url.split(/[?#]/)[0];
  if (FILES.includes(url)) e.respondWith(fetch(req).then((res) => keep(url, res)).catch(() => caches.match(url).then((r) => r || Response.error())));
});
