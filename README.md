<p align="center"><img src="assets/icon128.png" width="80" height="80" alt="Ecoglaze icon"></p>

# Ecoglaze

**Readable web, on your machine.**

Ecoglaze is a Chrome/Edge (Manifest V3) side-panel extension that rewrites any web page, or a selected sentence, into plain, ADHD- or dyslexia-friendly text. The model runs on your computer, in the browser or against a local server, so nothing you read is sent anywhere.

![Ecoglaze side panel beside a rewritten Wikipedia article](assets/screenshot.png)

## Features

- **Five reading profiles:** Plain English, ADHD-friendly (bullets), Dyslexia-friendly, Young reader (10 to 13), Plain English (ESL).
- **Rewrite page:** rewrites up to 40 visible text blocks, applying each one as it finishes. Stop interrupts after the current block.
- **Restore original:** brings back the exact original HTML of every rewritten block, inline links included.
- **Read mode:** page-wide line spacing, letter spacing and a 68ch line width.
- **Selection bubble:** select text on any page and click Simplify (with Replace or Close) or Explain, without opening the panel.
- **Two local backends:** Minico M1.1 350M in the browser on WebGPU, or any local OpenAI-compatible server (llama.cpp or MLX running Minico M2.1).

Sampling follows the model cards: temperature 0.6, top_p 0.95, min_p 0.05. Thinking is kept off or short: M1.1 runs with `enable_thinking: false`; the server backend sends `chat_template_kwargs: {"reasoning_effort":"low","enable_thinking":false}` alongside whatever reasoning budget the server is started with.

## Install

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder (`ecoglaze/`).
4. Pin **Ecoglaze** and click the toolbar icon on any article. The side panel opens on the right.
5. Click **Load model** once. The first load downloads the 510 MB Minico M1.1 ONNX q8 build into the browser cache, then reuses it. Or pick **Local server** under *Model and settings*.

## Backends

### In the browser (default)

- Model: `Mincofficial/Minico-M1.1-ONNX`, `onnx/model_quantized.onnx` (q8, 510 MB).
- Runtime: vendored Transformers.js 4.4.0 and onnxruntime-web 1.31.1 (`vendor/`), so no CDN is touched at runtime.
- Device: WebGPU, with automatic fallback to WASM if WebGPU fails.
- Prompt: Minico M1.1 chat template with `enable_thinking = false`, checked against `llama-server /apply-template`.

### Local server (optional, stronger model)

llama.cpp with Minico M2.1:

```bash
llama-server -hf Mincofficial/Minico-M2.1-1.7B-GGUF:Q6_K --jinja -c 32768 \
  --no-reasoning-preserve --reasoning-budget 0 --port 8080
```

Set the URL to `http://localhost:8080/v1/chat/completions`. `--reasoning-budget 0` matters: M2.1 has no true thinking-off mode and otherwise spends 400 to 1200 tokens reasoning before each paragraph. With it, a section takes about 2 to 4 seconds.

MLX with Minico M2.1:

```bash
python -m mlx_vlm.server --model Mincofficial/Minico-M2.1-1.7B-MLX-4bit --port 8084
```

Set the URL to `http://127.0.0.1:8084/v1/chat/completions` and fill in the model name. Needs `mlx-vlm==0.8.4`; `mlx-lm` does not support the LFM3 architecture yet.

## Privacy

- Rewriting, explaining and model loading run on your machine. There is no analytics, telemetry or remote API call.
- The extension requests network access only to `huggingface.co` and `*.hf.co` for the one-time model download, and to `localhost` / `127.0.0.1` for an optional local server.
- Host permissions are `sidePanel`, `storage` and `tabs`; the last is used to find the article tab and send rewrite messages to it.

## Tested

On an Apple M5, macOS 27, ego lite / Chromium 145+:

- **Real Wikipedia article** (`en.wikipedia.org/wiki/Photosynthesis`): 40 of 40 sections rewritten with the in-browser Minico M1.1 on WebGPU in 92.6 to 112.2 seconds over two runs (2.3 to 2.8 seconds per section), no server.
- **Sample article** (`test/sample-article.html`, 4 paragraphs): 4 of 4 sections in 9.1 seconds with the in-browser model; local server M2.1 in 7.7 to 15.2 seconds.
- **Restore original** returns the original HTML byte for byte on all blocks, including after closing and reopening the panel.
- **Selection bubble** Simplify + Replace and Explain both work on the real Wikipedia article; for example Explain returned: *"Photosynthesis is when plants use sunlight, water, and carbon dioxide to make their own food. It helps them grow and produces oxygen as a byproduct."*
- **Read mode** toggles line spacing, letter spacing and line width on the page.

## Files

```
manifest.json             MV3 manifest, fixed extension key (id fmbaagkeibdjfgkgoneghamegckfgboi),
                          CSP with wasm-unsafe-eval
background.js             service worker: toolbar click opens the side panel; remembers the last web tab
sidepanel.html/.css/.js   UI, profiles, backends, rewrite loop, selection handling
lib/prompts.js            profiles, system prompts, output cleanup, token budgets
content.js/.css           block extraction, rewrite rendering (bullets as ul/li), restore, read mode,
                          selection bubble in a shadow DOM
vendor/                   Transformers.js web bundle + onnxruntime-web wasm
icons/                    16, 48 and 128 px icons
assets/                   logo.svg, icon128.png, screenshot.png (README)
test/sample-article.html  four-paragraph test page with ids p1 to p4 and window.__ppOriginal
```

## Known limits

- Rewriting a block replaces its inline children (links, emphasis) with plain text. **Restore original** brings the exact HTML back. Blocks containing images, forms or media are skipped.
- Chrome-internal pages, PDFs and non-http(s) pages cannot be edited; there is no content script there.
- A rewrite pass is capped at 40 blocks.
- The first in-browser load downloads 510 MB (cached by the browser afterwards). The WASM fallback is much slower than WebGPU.
- Model files are downloaded at runtime, not bundled. Minico M1.1 and M2.1 are under the LFM Open License v1.0 (free for organisations under the $10M revenue threshold; keep `LICENSE` and `MODIFICATIONS.md` when redistributing the weights).
- The fixed `key` in `manifest.json` pins the extension id for reproducible testing; regenerate it for a release.
