# Recorte

Take the background out of a photo, on your own phone or computer. Nothing is uploaded: the cutting model runs in
the browser. Full size, no watermark, no account, no ads. Works offline after the first use.

Web: https://cutout.jurisgames.com · Android: the same app from Google Play (a Trusted Web Activity).

- Several photos at once, a strip to move between them, Save all
- Fix the edges with a keep / erase brush (Undo; two fingers or the mouse wheel zoom)
- Background: none (PNG), white, any colour, a blur of the photo's own background, or another photo (JPG)
- English and Spanish

## Problems or ideas

In the app: Send feedback (start page). If the app doesn't open at all, open an issue at
https://github.com/kleiders3010/recorte/issues or email hello@jurisgames.com.

## How it works

- `web/` is the whole app: static files served by a Cloudflare Worker (assets only, `worker/wrangler.toml`).
- `web/cut.js` (a Web Worker) downloads the cutting tool once from `web/parts/` (5 MB pieces, each checked by sha256
  against `parts/manifest.json`), keeps it in Cache Storage (`recorte-model-1`), and turns a photo into a matte.
- A device whose graphics chip can run it (WebGPU) uses the 768 px model (~104 MB + 29.5 MB runtime); others use the
  512 px model on the processor (~101 MB + 14.8 MB runtime), several threads when the page is cross-origin isolated
  (`web/_headers`: COOP + COEP).
- `web/app.js` puts the matte back at full size, applies brush strokes, draws the background and saves.
- `web/sw.js` keeps the app's own files so it opens with no connection.

## Build and test

```
cd worker && npm ci          # wrangler + onnxruntime-web (pinned)
cd .. && python tools/prep_parts.py   # makes web/parts/ (not in git): models from the pinned Hugging Face revision
cd worker && npx wrangler dev -c wrangler.test.toml --port 8794
python worker/e2e_test.py    # the whole flow in headless Edge
python worker/spanish_test.py
```

## Credits

- Cutting model: BiRefNet_lite by Peng Zheng, Dehong Gao, Deng-Ping Fan, Li Liu, Jorma Laaksonen, Wanli Ouyang and Nicu
  Sebe, "Bilateral Reference for High-Resolution Dichotomous Image Segmentation" (CAAI AIR 2024), MIT licence
  (https://github.com/ZhengPeng7/BiRefNet). Browser export by clevr.tools
  (https://huggingface.co/clevr-tools/birefnet-lite-web, revision f01535dc, MIT; weights not retrained).
- ONNX Runtime Web 1.31.1, MIT licence, Microsoft (`web/vendor/ort/ORIGIN.md`).

License: Apache-2.0 (the app's own code).
