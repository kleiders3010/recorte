# ONNX Runtime Web 1.31.1 (vendored, unchanged)

Source: npm `onnxruntime-web@1.31.1` (https://github.com/microsoft/onnxruntime), MIT licence, Copyright (c) Microsoft
Corporation. Files copied as they are from `node_modules/onnxruntime-web/dist/` by `tools/prep_parts.py`:

- `ort.wasm.min.mjs` + `ort-wasm-simd-threaded.mjs`: the processor (wasm) runtime
- `ort.all.min.mjs` + `ort-wasm-simd-threaded.jsep.mjs`: the graphics-chip (WebGPU) runtime

Their `.wasm` files (14.8 MB and 29.5 MB) are over Cloudflare's 25 MiB file limit for the second one, so both are
served from `web/parts/` in 5 MB pieces like the model, checked by sha256, and handed to the runtime as
`env.wasm.wasmBinary` (web/cut.js). Changed lines: none.
