// Recorte's only server code. Every page and file is a static asset (served before this runs); what reaches here is a
// share from the phone's share sheet (POST /share) that came before the app's offline copy (sw.js) was installed, so
// nothing could take the photos. They are not read or kept: the page says to share them again.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/share" && req.method === "POST") return Response.redirect(new URL("/?shared=lost", url).href, 303);
    return env.ASSETS.fetch(req);
  },
};
