# Ecoglaze: readable web, on your machine

A Chrome/Edge (Manifest V3) side-panel extension that rewrites any web page - or a selected sentence - into plain, ADHD- or dyslexia-friendly text. The model runs **on your machine**: in the browser (Minico M1.1 350M, ONNX q8, WebGPU) or against a local OpenAI-compatible server (llama.cpp / MLX running Minico M2.1). No text is sent anywhere.

Built for the Minico hackathon, in the repeat-winning shape "accessibility page rewriter" (compare EduAdapt, Marionette, AAC Board AI on TensorHack's winners index) with the one thing cloud incumbents lack: fully local, offline inference.

The interface follows the **Glaze** design system (design.how/systems/glaze): ink and paper surfaces, greys as ink at alphas, colour only for status (green done, amber warning, coral failure), a grey shell holding a white panel for each card, pill controls, and one translucent ink-glass primary button per group. No drop shadows, no decorative gradients, status shown as a glyph plus a word.

## Load it

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder (`ecoglaze/`).
4. Pin **Ecoglaze**, open any article, click the toolbar icon. The side panel opens on the right.
5. Click **Load model** (first time downloads the 486 MB Minico M1.1 ONNX q8 build into the browser cache, ~90 s at 8 MB/s, then it is cached), or pick **Local server** under *Model and settings*.

Selection actions work without opening the panel: select text on a page and click **Simplify** or **Explain** in the small bubble.

## What it does

| Control | Effect |
|---|---|
| Reading profile | `Plain English`, `ADHD-friendly` (bullets), `Dyslexia-friendly`, `Young reader (10-13)`, `Plain English (ESL)` |
| Rewrite page | Rewrites up to 40 visible text blocks, streaming them in as they finish; **Stop** interrupts after the current section |
| Restore original | Puts back the exact original HTML of every rewritten block (inline links included) |
| Read mode | Page-wide wider line spacing, letter spacing and a 68ch line width |
| Selection bubble | **Simplify** (with *Replace* or *Close*) and **Explain** on any 8-2000 character selection |

Sampling follows the model cards: `temperature 0.6`, `top_p 0.95`, `min_p 0.05`. Thinking is kept off/short: M1.1 runs with `enable_thinking: false` (empty think block in the prompt), the server backend sends `chat_template_kwargs: {"reasoning_effort":"low","enable_thinking":false}` and whatever the server's reasoning budget is.

## Backends

### In the browser (default)
- Model: `Mincofficial/Minico-M1.1-ONNX`, `onnx/model_quantized.onnx` (q8, 510 MB) via vendored Transformers.js 4.4.0 + onnxruntime-web 1.31.1 (`vendor/transformers.bundle.js`, `vendor/ort-wasm-simd-threaded.asyncify.{mjs,wasm}` - no CDN at runtime).
- Device: WebGPU, automatic fallback to WASM (slow) if WebGPU fails.
- Prompt: Minico M1.1 chat template with `enable_thinking = false`; verified byte-for-byte against `llama-server /apply-template`.
- Needs `host_permissions` only for `huggingface.co` and `*.hf.co` (model download).

### Local server (optional, stronger model)
- llama.cpp (recommended command):
  ```
  llama-server -hf Mincofficial/Minico-M2.1-1.7B-GGUF:Q6_K --jinja -c 32768 \
    --no-reasoning-preserve --reasoning-budget 0 --port 8080
  ```
  `--reasoning-budget 0` is important: M2.1 has no true "thinking off" mode and otherwise spends 400-1200 tokens reasoning before answering a paragraph (~10-40 s per section). With it: ~2-4 s per section.
- MLX: `python -m mlx_vlm.server --model Mincofficial/Minico-M2.1-1.7B-MLX-4bit --port 8084`; set URL to `http://127.0.0.1:8084/v1/chat/completions` and fill in the model name. (Requires `mlx-vlm==0.8.4`; `mlx-lm` does not support the LFM3 architecture yet.)
- Any OpenAI-compatible chat completions server at a localhost URL works; the `model` field is optional except on MLX.

## Files

```
manifest.json        MV3 manifest, fixed extension key (id fmbaagkeibdjfgkgoneghamegckfgboi), CSP with wasm-unsafe-eval
background.js        service worker: toolbar click opens the side panel; remembers the last web tab
sidepanel.html/.css/.js   UI, profiles, backends, rewrite loop, selection handling
lib/prompts.js       profiles, system prompts, output cleanup, token budgets
content.js/.css      block extraction, rewrite rendering (bullets -> ul/li), restore, read mode, selection bubble (shadow DOM)
vendor/              Transformers.js web bundle + onnxruntime-web wasm (pinned 4.4.0 / 1.31.1)
test/sample-article.html   4-paragraph test page with ids p1..p4 and window.__ppOriginal for restore checks
```

## Verified behavior (this machine: Apple M5, macOS 27, ego lite / Chrome 145+)

- In-browser M1.1 WebGPU: model loaded on first try in 94 s (486 MB download + init), rewrite of the 4-paragraph sample article: **4/4 sections, 9.1 s (2.3 s/section)**, plain-English paragraphs, no server.
- Local server M2.1 Q6_K (`--reasoning-budget 0`): **4/4 sections in 7.7-15.2 s (1.9-3.8 s/section)**; `ADHD-friendly` profile renders as a real `<ul>` list; plain profile as paragraphs.
- Restore after a panel reload re-enables via `pp-status` and restores the original HTML byte-for-byte on all 4 blocks.
- Read mode: `.pp-read` toggles on `documentElement` (line-height 27.2 px on the sample article).
- Selection bubble: Simplify returned a result, Replace spliced it into the DOM; Explain produced a grounded explanation; bubble closes.
- Tool calling / JSON schema checks done against the same model during scoping (llama-server returns valid `tool_calls` and strict JSON).

## Known limits

- Rewriting a block replaces its inline children (links, emphasis) with plain text. **Restore original** brings the exact HTML back. Blocks containing images/forms/media are skipped.
- Chrome-internal pages, PDFs, and non-http(s) pages cannot be edited (no content script there).
- Long pages are capped at 40 blocks per pass.
- The first in-browser load downloads 486 MB (cached by the browser afterwards); WASM fallback is much slower than WebGPU.
- Model licence: LFM Open License v1.0 - free for organisations under the $10M revenue threshold; keep `LICENSE` and `MODIFICATIONS.md` notes if you redistribute the model files.
- The fixed `key` in `manifest.json` pins the extension id for reproducible testing; regenerate it for a real release.
