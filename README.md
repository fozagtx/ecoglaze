<div align="center">

# Ecoglaze

**Readable web, on your machine.**

Ecoglaze turns any page, or one selected sentence, into plain, ADHD- or dyslexia-friendly text. The model runs on your own computer, so nothing you read is sent anywhere.

</div>

![Ecoglaze side panel beside a rewritten Wikipedia article](assets/screenshot.png)

## The problem

Most pages are written for people who already know the subject. Jargon, long sentences and dense paragraphs are hard for people with ADHD or dyslexia, young readers, and anyone reading a second language. Cloud AI tools can simplify a page, but they send everything you read to a server.

## The solution

Ecoglaze is a Chrome and Edge side panel. Open it on an article, pick how you want it written, and press **Rewrite page**. Each section is rewritten in place as it finishes. **Restore original** puts the exact HTML back.

On the real Wikipedia article [Photosynthesis](https://en.wikipedia.org/wiki/Photosynthesis), on an Apple M5 Mac, in the browser with no server:

| | Result |
| --- | ---: |
| Sections rewritten | 40 of 40 |
| Time | 92.6 to 112.2 seconds over two runs |
| Per section | 2.3 to 2.8 seconds |
| Sent off the device | nothing |

The first paragraph came back as:

> Photosynthesis is when plants, algae, and cyanobacteria capture sunlight to make food. They turn light energy into chemical energy stored in complex organic molecules. These molecules include sugars, starches, phytoglycogen, and cellulose. Cells break down these molecules using cellular respiration to release energy.

Five reading profiles: **Plain English**, **ADHD-friendly** (short bullets), **Dyslexia-friendly** (short sentences and plain words), **Young reader (10 to 13)**, and **Plain English (ESL)**.

Select a sentence on any page to get a bubble with **Simplify** and **Explain** without opening the panel. **Read mode** adds line spacing, letter spacing and a 68-character line width to the page.

## Built with

- **[Minico M1.1](https://huggingface.co/Mincofficial/Minico-M1.1-ONNX)** 350M, ONNX q8, 510 MB, running inside the browser through [Transformers.js](https://huggingface.co/docs/transformers.js) 4.4.0 and onnxruntime-web 1.31.1, both vendored under `vendor/`.
- **[Minico M2.1](https://huggingface.co/Mincofficial/Minico-M2.1-1.7B-GGUF)** 1.7B, through a local llama.cpp or MLX server when you want more speed or better rewrites.
- **WebGPU**, **WebNN** (NPU on Windows browsers that expose it) or CPU for in-browser inference. **Plain JavaScript**, no build step, Manifest V3.

## Install

Requires Chrome or Edge with WebGPU (any recent version on macOS, Windows or Linux).

1. Download or clone this folder.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder.
4. Pin **Ecoglaze**, then click its icon on any article. The side panel opens on the right.
5. Click **Load model** once. The first load downloads the 510 MB model into the browser cache and reuses it afterwards.

To read a page already open when you reload the extension, reload the page once. The selection bubble and the panel now say so and offer a **Reload page** button.

## Speed options

Under **Model and settings** you choose where the model runs.

**In this browser** is the default: Minico M1.1, 350M. Pick the acceleration:

| Option | Tries, in order |
| --- | --- |
| Auto | WebGPU, WebNN NPU, WebNN GPU, WebNN CPU, CPU |
| GPU: WebGPU | WebGPU, then CPU. Metal on macOS, Direct3D 12 on Windows |
| Neural processor: NPU via WebNN | WebNN NPU, GPU, CPU, then WebGPU, then CPU. Needs Chrome or Edge with WebNN on Windows |
| CPU: WASM | CPU only |

The status line shows the device that actually loaded, for example `Minico M1.1, 350M, WebGPU`.

**Local server** is faster and writes better, on macOS and Windows. Start Minico M2.1 with llama.cpp and point the panel at `http://localhost:8080/v1/chat/completions`:

```bash
# macOS
brew install llama.cpp
# Windows
winget install ggml.llamacpp

llama-server -hf Mincofficial/Minico-M2.1-1.7B-GGUF:Q6_K --jinja -c 32768 \
  --no-reasoning-preserve --reasoning-budget 0 -ngl 99 --port 8080
```

`-ngl 99` puts every layer on the GPU. The Windows package is Vulkan; for NVIDIA you can also use the CUDA build from the llama.cpp releases. `--reasoning-budget 0` keeps M2.1 from spending 400 to 1200 tokens thinking before each section. Use `:Q4_K_M` instead of `:Q6_K` if you have less than 8 GB of RAM.

On Apple silicon you can use MLX instead. It needs `mlx-vlm==0.8.4`; `mlx-lm` does not support this architecture yet.

```bash
python -m mlx_vlm.server --model Mincofficial/Minico-M2.1-1.7B-MLX-4bit --port 8084
```

Set the URL to `http://127.0.0.1:8084/v1/chat/completions` and fill in the model name.

## Privacy

- Rewriting, explaining and model loading run on your machine. No analytics, no telemetry, no remote API.
- Network access is limited to `huggingface.co` and `*.hf.co` for the one-time model download, and `localhost` / `127.0.0.1` for an optional local server.
- Permissions: `sidePanel`, `storage`, `tabs`. Tabs is used to find the article tab and send it messages.

## How a rewrite works

1. The content script collects visible text blocks from 60 to 1600 characters. Navigation, headers, footers, code, images, forms, buttons and links-only fragments are skipped.
2. Each block goes to the model with the profile's prompt and fixed sampling: temperature 0.6, top_p 0.95, min_p 0.05. Thinking is off for M1.1 and short for the server.
3. The reply is cleaned of thinking traces, code fences, preambles and trailing questions, then written into the block as plain text or a bullet list.
4. The original HTML of every block is kept. **Restore original** puts all of it back, inline links included.

## Tested

- **Wikipedia, Photosynthesis:** 40 of 40 sections in 92.6 to 112.2 seconds with in-browser M1.1 on WebGPU, no server. Explain on a word or phrase returns an explanation of that phrase; Simplify on two-word fragments is weak with the 350M model.
- **Four-paragraph sample page** (`test/sample-article.html`): 4 of 4 sections in 9.1 seconds in the browser, 7.7 to 15.2 seconds on the local M2.1 server.
- **Restore original** returns the original HTML byte for byte, including after closing and reopening the panel.
- **Selection bubble, read mode, Stop, acceleration fallback:** checked in Chrome / ego lite on macOS. Picking NPU via WebNN falls back to WebGPU when WebNN is not available and reports what loaded.

## Costs and limits

- The in-browser model is free and offline after the first 510 MB download. A local server costs nothing but disk (1.43 GB for Q6_K) and RAM.
- A rewrite pass is capped at 40 blocks. Blocks with images, forms or media are skipped.
- Rewriting a block replaces inline links and emphasis with plain text until **Restore original**.
- Chrome internal pages, PDFs and `file://` pages cannot be edited.
- NPU support depends on the browser. On macOS the fast paths are WebGPU, MLX and llama.cpp; the Apple Neural Engine is not available to extensions.
- The WebNN NPU path is implemented and falls back safely but was not exercised on a Windows NPU machine.
- The model files are under the LFM Open License v1.0 (free under $10M revenue; keep `LICENSE` and `MODIFICATIONS.md` when redistributing the weights).

## Using it fairly

Rewrites are drafts. A 350M model can change or drop a detail, so check numbers, names and medical or legal pages against the original before relying on the rewrite. Hover or use **Restore original** to compare. Never use a rewrite as the only source for medical, legal or safety decisions.

## Files

```text
manifest.json             MV3 manifest, fixed extension key (id fmbaagkeibdjfgkgoneghamegckfgboi),
                          CSP with wasm-unsafe-eval
background.js             toolbar click opens the side panel, remembers the last web tab
sidepanel.html/.css/.js   UI, profiles, backends, rewrite loop, selection handling
lib/prompts.js            profiles, prompts, output cleanup, token budgets
content.js/.css           block extraction, bullet lists, restore, read mode, selection bubble
vendor/                   Transformers.js web bundle and onnxruntime-web wasm
icons/                    16, 48 and 128 px icons
assets/                   logo.svg, icon128.png, screenshot.png
test/sample-article.html  four-paragraph sample page
```
