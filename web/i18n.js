// UI language: the browser's, or ?lang=xx in the link. English text is the key; other languages map it.
// Add a language: copy the "es" block, translate the right-hand side.

import { FEEDBACK_ES } from "./feedback.js";

const DICT = {
  es: { // Spanish as spoken in Argentina (vos)
    ...FEEDBACK_ES,
    "Report a problem or idea": "Contar un problema o una idea",
    "Feedback": "Comentarios",
    "Include technical details": "Incluir detalles técnicos",
    "Recorte · remove the background from photos": "Recorte · sacale el fondo a tus fotos",
    "Recorte": "Recorte",
    "Take the background out of a photo, right here on this device. Your photos are never uploaded.": "Sacale el fondo a una foto acá mismo, en este dispositivo. Tus fotos nunca se suben a ningún lado.",
    "Choose photos": "Elegir fotos",
    "Or drop photos here, or paste one.": "O soltá fotos acá, o pegá una.",
    "The first time, Recorte downloads its cutting tool (about 115 MB, once). After that it works without internet.": "La primera vez, Recorte descarga su herramienta de recorte (unos 115 MB, una sola vez). Después funciona sin internet.",
    "The first time, Recorte downloads its cutting tool (about {mb} MB, once). After that it works without internet.": "La primera vez, Recorte descarga su herramienta de recorte (unos {mb} MB, una sola vez). Después funciona sin internet.",
    "The cutting tool is on this device: Recorte works without internet.": "La herramienta de recorte está en este dispositivo: Recorte funciona sin internet.",
    "Remove the downloaded tool": "Borrar la herramienta descargada",
    "Remove the downloaded tool ({mb} MB)": "Borrar la herramienta descargada ({mb} MB)",
    "Removed. Recorte downloads it again the next time you cut a photo.": "Borrada. Recorte la vuelve a descargar la próxima vez que recortes una foto.",
    "Full size, no watermark, no account.": "Tamaño completo, sin marca de agua, sin cuenta.",
    "Fix the edges with your finger.": "Arreglá los bordes con el dedo.",
    "Put a colour, a blur or another photo behind.": "Poné atrás un color, un desenfoque u otra foto.",
    "Free, no account, no ads · Open source": "Gratis, sin cuenta, sin anuncios · Código abierto",
    "GitHub": "GitHub",
    "Privacy": "Privacidad",
    "Back": "Volver",
    "Save": "Guardar",
    "The photo with its background removed": "La foto sin el fondo",
    "Cutting out…": "Recortando…",
    "Cancel": "Cancelar",
    "Try again": "Probar de nuevo",
    "Photos": "Fotos",
    "Background": "Fondo",
    "None": "Ninguno",
    "White": "Blanco",
    "Colour": "Color",
    "Background colour": "Color del fondo",
    "Blur": "Desenfocado",
    "Photo…": "Foto…",
    "Fix edges": "Arreglar bordes",
    "Keep brush": "Pincel para dejar",
    "Bring back": "Recuperar",
    "Erase": "Borrar",
    "Paint over what the cut took away to bring it back, or over what is left to erase it. Two fingers move and zoom.": "Pintá sobre lo que el recorte se llevó para recuperarlo, o sobre lo que sobra para borrarlo. Con dos dedos movés y hacés zoom.",
    "Edges not right? Fix them with Bring back and Erase.": "¿Los bordes no quedaron bien? Arreglalos con Recuperar y Borrar.",
    "Nothing clear to keep was found. Paint over what you want with Bring back.": "No se encontró nada claro para dejar. Pintá con Recuperar lo que querés.",
    "Fit": "Ajustar",
    "The photo": "La foto",
    "{name}: the original photo": "{name}: la foto original",
    "{name}: background removed": "{name}: sin fondo",
    "{name}: being cut out": "{name}: recortándose",
    "{name}: not cut out": "{name}: sin recortar",
    "Start over": "Empezar de nuevo",
    "Go on": "Seguir",
    "{n} photos from last time are still here.": "Siguen acá {n} fotos de la última vez.",
    "{n} photo from last time is still here.": "Sigue acá {n} foto de la última vez.",
    "Saving…": "Guardando…",
    "Couldn't make the picture: this device ran out of memory. Close other apps and try again.": "No se pudo armar la imagen: este dispositivo se quedó sin memoria. Cerrá otras apps y probá de nuevo.",
    "Downloading {n} photos. If your browser asks about saving several files, allow it.": "Descargando {n} fotos. Si el navegador pregunta por guardar varios archivos, permitilo.",
    "Downloading {n} photo. If your browser asks about saving several files, allow it.": "Descargando {n} foto. Si el navegador pregunta por guardar varios archivos, permitilo.",
    "Recorte was still setting up. Share the photos again: it works from now on.": "Recorte todavía se estaba preparando. Compartí las fotos de nuevo: desde ahora funciona.",
    "Getting ready…": "Preparando…",
    "Cutting out… {s} s (usually about {n} s)": "Recortando… {s} s (suele tardar unos {n} s)",
    "Cutting out… {s} s (the first one can take up to a minute)": "Recortando… {s} s (la primera puede tardar hasta un minuto)",
    "Stay on this screen until it's done.": "Quedate en esta pantalla hasta que termine.",
    "Get the cutting tool?": "¿Descargar la herramienta de recorte?",
    "To cut out photos, Recorte needs its cutting tool: {mb} MB, once.": "Para recortar fotos, Recorte necesita su herramienta de recorte: {mb} MB, una sola vez.",
    "A newer cutting tool is ready: {mb} MB, once.": "Hay una herramienta de recorte más nueva: {mb} MB, una sola vez.",
    "This device's graphics chip couldn't run the cutting tool. Recorte needs the version for the processor: {mb} MB, once.": "El chip gráfico de este dispositivo no pudo usar la herramienta de recorte. Recorte necesita la versión para el procesador: {mb} MB, una sola vez.",
    "You're on mobile data: this can use a lot of it.": "Estás con datos móviles: esto puede gastar muchos.",
    "This device seems to have only {free} MB free for it.": "Parece que este dispositivo tiene solo {free} MB libres para esto.",
    "Not now": "Ahora no",
    "Download": "Descargar",
    "Keep Recorte open until it finishes. If you leave, it goes on from where it stopped.": "Dejá Recorte abierto hasta que termine. Si salís, sigue desde donde quedó.",
    "Tap again to remove it. Recorte downloads it again next time ({mb} MB).": "Tocá de nuevo para borrarla. Recorte la vuelve a descargar la próxima vez ({mb} MB).",
    "Erase brush": "Pincel para borrar",
    "Size": "Tamaño",
    "Brush size": "Tamaño del pincel",
    "Undo": "Deshacer",
    "Hold to see the original": "Mantené apretado para ver la original",
    "Paint over the parts to keep or to erase. Two fingers move and zoom.": "Pintá encima de lo que querés dejar o borrar. Con dos dedos movés y hacés zoom.",
    "Share": "Compartir",
    "Save all": "Guardar todas",
    "Remove this photo": "Quitar esta foto",
    "Add photos": "Agregar fotos",
    "Getting the cutting tool": "Descargando la herramienta de recorte",
    "Recorte keeps it on this device, so next time it starts at once, even with no internet.": "Recorte la guarda en este dispositivo, así la próxima vez arranca al toque, incluso sin internet.",
    "Starting…": "Empezando…",
    "Keep this page open until it finishes.": "Dejá esta página abierta hasta que termine.",
    "Drop the photos to cut them out": "Soltá las fotos para recortarlas",
    "No internet, and the cutting tool isn't on this device yet. Connect once to get it.": "No hay internet y la herramienta de recorte todavía no está en este dispositivo. Conectate una vez para descargarla.",
    "This device has no room left for the cutting tool. Free some space and try again.": "No queda lugar en este dispositivo para la herramienta de recorte. Liberá espacio y probá de nuevo.",
    "This device ran out of memory. Close other apps or tabs and try again, or try a smaller photo.": "Este dispositivo se quedó sin memoria. Cerrá otras apps o pestañas y probá de nuevo, o probá con una foto más chica.",
    "The download arrived damaged. Try again.": "La descarga llegó dañada. Probá de nuevo.",
    "The download didn't work. Try again in a minute.": "La descarga no funcionó. Probá de nuevo en un minuto.",
    "Something went wrong. Try again.": "Algo salió mal. Probá de nuevo.",
    "{a} of {b} MB": "{a} de {b} MB",
    "Photo": "Foto",
    "{name} isn't a photo, so it was left out.": "{name} no es una foto, así que quedó afuera.",
    "{names} aren't photos, so they were left out.": "{names} no son fotos, así que quedaron afuera.",
    "Recorte wasn't ready for that yet. Share the photos again.": "Recorte todavía no estaba listo para eso. Compartí las fotos de nuevo.",
    "No photo came with the share. Try choosing it here instead.": "No llegó ninguna foto. Probá elegirla desde acá.",
    "{n} cut-out photos aren't saved. Tap Back again to leave without them.": "Hay {n} fotos recortadas sin guardar. Tocá Volver de nuevo para salir sin ellas.",
    "{n} cut-out photo isn't saved. Tap Back again to leave without it.": "Hay {n} foto recortada sin guardar. Tocá Volver de nuevo para salir sin ella.",
    "{name} is very big, so it was made {w} × {h} to fit this device.": "{name} es muy grande, así que se achicó a {w} × {h} para que entre en este dispositivo.",
    "{name} couldn't be opened: this browser can't read that kind of picture. Save it as JPG or PNG and try again.": "No se pudo abrir {name}: este navegador no lee ese tipo de imagen. Guardala como JPG o PNG y probá de nuevo.",
    "Background removed.": "Fondo quitado.",
    "Stopped.": "Detenido.",
    "Waiting for the photo before it…": "Esperando a la foto anterior…",
    "Cutting out… about {n} seconds": "Recortando… unos {n} segundos",
    "Cutting out… the first one can take up to a minute.": "Recortando… la primera puede tardar hasta un minuto.",
    "Stopped before this photo was cut out.": "Se detuvo antes de recortar esta foto.",
    "Photo {n} of {m}": "Foto {n} de {m}",
    "Waiting": "En espera",
    "Cutting…": "Recortando…",
    "Done": "Lista",
    "Didn't work": "No funcionó",
    "Stopped": "Detenida",
    "Saved": "Guardada",
    "Photo removed": "Foto quitada",
    "Background changed for this photo.": "Cambió el fondo de esta foto.",
    "Use it for all": "Usarlo en todas",
    "(no background)": "(sin fondo)",
    "(new background)": "(fondo nuevo)",
    "Sharing didn't work here. Use Save instead.": "Compartir no funcionó acá. Usá Guardar.",
    "Downloading {name}. If it doesn't show in your downloads, use Share.": "Descargando {name}. Si no aparece en tus descargas, usá Compartir.",
    "Saved {n} photos in your Downloads": "Se guardaron {n} fotos en tus Descargas",
    "Saved {n} photo in your Downloads": "Se guardó {n} foto en tus Descargas",
    "Recorte · not found": "Recorte · no encontrada",
    "Not found": "No encontrada",
    "This page doesn't exist.": "Esta página no existe.",
    "Open Recorte": "Abrir Recorte",
    "No connection. Open Recorte once with internet, and after that it works offline.": "No hay conexión. Abrí Recorte una vez con internet y después funciona sin conexión.",
  },
};

const baseOf = (l) => String(l || "").toLowerCase().split("-")[0];
const known = (b) => b === "en" || Object.hasOwn(DICT, b);
function safeGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
function pick() {
  const asked = new URLSearchParams(location.search).get("lang");
  if (asked && known(baseOf(asked))) {
    try { localStorage.setItem("recorte.lang", baseOf(asked)); } catch {}
  }
  const want = [asked, safeGet("recorte.lang"), ...(navigator.languages || [navigator.language])].filter(Boolean);
  for (const l of want) if (known(baseOf(l))) return baseOf(l);
  return "en";
}

export const LANG = pick();
const table = LANG !== "en" && Object.hasOwn(DICT, LANG) ? DICT[LANG] : {};

// The one-form of a counted text (APP-RULES 234): used when n is 1 ("{n} of {m}" texts: when m is 1).
export const ONE = {
  "{n} cut-out photos aren't saved. Tap Back again to leave without them.": "{n} cut-out photo isn't saved. Tap Back again to leave without it.",
  "Saved {n} photos in your Downloads": "Saved {n} photo in your Downloads",
  "Downloading {n} photos. If your browser asks about saving several files, allow it.": "Downloading {n} photo. If your browser asks about saving several files, allow it.",
  "{n} photos from last time are still here.": "{n} photo from last time is still here.",
};

/** t("{name} left", { name }) -> the text in the UI language, placeholders filled. */
export function t(text, vars) {
  const count = vars && (text.includes("{m}") ? vars.m : vars.n);
  const key = vars && count !== "" && Number(count) === 1 && Object.hasOwn(ONE, text) ? ONE[text] : text;
  let s = Object.hasOwn(table, key) ? table[key] : key.startsWith("one:") ? text : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Translates the static page: text nodes and title / placeholder / alt / aria-label attributes. */
export function translatePage(root = document) {
  document.documentElement.lang = LANG;
  if (LANG === "en") return;
  document.title = t(document.title);
  const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const raw = n.nodeValue;
    const s = raw.trim();
    if (!s) continue;
    // "Open source · <a>" keeps its separator
    const core = s.replace(/\s*·\s*$/, "");
    if (table[core]) n.nodeValue = raw.replace(core, table[core]);
  }
  for (const el of (root.body || root).querySelectorAll("[title],[placeholder],[aria-label]")) {
    for (const a of ["title", "placeholder", "aria-label"]) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
  }
}
