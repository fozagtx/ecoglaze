// Ecoglaze side panel: UI + local inference backends.
// Backend A ("webgpu"): Minico M1.1 350M ONNX q8, runs in this page via Transformers.js.
//   Acceleration: WebGPU GPU, WebNN NPU/GPU (when the browser exposes navigator.ml), or WASM CPU.
// Backend B ("server"): OpenAI-compatible chat completions on localhost (llama.cpp or MLX).

import { PROFILES, buildPrompt, cleanOutput, maxTokensFor } from "./lib/prompts.js";

const HF_MODEL = "Mincofficial/Minico-M1.1-ONNX";
const DEFAULT_SERVER = "http://localhost:8080/v1/chat/completions";
const MAX_CHUNKS = 40;
const GEN_OPTS = { temperature: 0.6, top_p: 0.95, min_p: 0.05 };

const els = {
  pageTitle: document.getElementById("page-title"),
  pageUrl: document.getElementById("page-url"),
  profile: document.getElementById("profile"),
  btnRewrite: document.getElementById("btn-rewrite"),
  btnRewriteLabel: document.getElementById("btn-rewrite-label"),
  btnStop: document.getElementById("btn-stop"),
  btnRestore: document.getElementById("btn-restore"),
  readmode: document.getElementById("readmode"),
  modelStatus: document.getElementById("model-status"),
  btnLoad: document.getElementById("btn-load"),
  progress: document.getElementById("progress"),
  progressBar: document.getElementById("progress-bar"),
  status: document.getElementById("status"),
  statusText: document.getElementById("status-text"),
  stats: document.getElementById("stats"),
  serverOpts: document.getElementById("server-opts"),
  serverUrl: document.getElementById("server-url"),
  serverModel: document.getElementById("server-model"),
  accelOpts: document.getElementById("accel-opts"),
  accelerator: document.getElementById("accelerator"),
  accelDetect: document.getElementById("accel-detect"),
};

const state = {
  backend: "webgpu",
  serverUrl: DEFAULT_SERVER,
  serverModel: "",
  accel: "auto",
  profile: "plain",
  targetTabId: null,
  model: null, // { tokenizer, model, device }
  loading: null,
  busy: false,
  abort: false,
  queue: Promise.resolve(),
};

// ---------- small UI helpers ----------

// state: idle | running | ok | warn | fail. The word carries the status; the glyph is the mark beside it.
function setStatus(message, state) {
  els.statusText.textContent = message;
  els.status.dataset.state = state || "idle";
}

function setModelStatus(message) {
  els.modelStatus.textContent = message;
  els.modelStatus.title = message;
}

function setProgress(fraction) {
  if (fraction == null) {
    els.progress.hidden = true;
    return;
  }
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  els.progress.hidden = false;
  els.progressBar.style.width = pct + "%";
  els.progress.setAttribute("aria-valuenow", String(pct));
}

function shortHost(url) {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  } catch {
    return url;
  }
}

const DEVICE_LABELS = {
  webgpu: "WebGPU",
  "webnn-npu": "NPU (WebNN)",
  "webnn-gpu": "GPU (WebNN)",
  "webnn-cpu": "CPU (WebNN)",
  webnn: "WebNN",
  wasm: "CPU (WASM)",
};

function deviceLabel(device) {
  return DEVICE_LABELS[device] || device;
}

function accelSupport() {
  return {
    gpu: typeof navigator !== "undefined" && !!navigator.gpu,
    nn: typeof navigator !== "undefined" && !!navigator.ml,
  };
}

// Ordered list of devices to try for this browser. The first that loads wins.
function devicePlan() {
  const { gpu, nn } = accelSupport();
  const webgpu = gpu ? ["webgpu"] : [];
  const webnn = nn ? ["webnn-npu", "webnn-gpu", "webnn-cpu"] : [];
  if (state.accel === "cpu") return ["wasm"];
  if (state.accel === "webgpu") return [...webgpu, "wasm"];
  if (state.accel === "webnn") return [...webnn, ...webgpu, "wasm"];
  // Auto: WebGPU GPU first (macOS and Windows), then NPU/WebNN when the browser exposes it, then CPU.
  return [...webgpu, ...(nn ? ["webnn-npu", "webnn-gpu"] : []), "wasm"];
}

function renderAccelDetect() {
  const { gpu, nn } = accelSupport();
  const parts = [];
  if (gpu) parts.push("WebGPU GPU");
  if (nn) parts.push("WebNN NPU/GPU");
  els.accelDetect.textContent = parts.length
    ? "Available here: " + parts.join(", ") + ", plus CPU. NPU needs Chrome or Edge with WebNN on Windows."
    : "No WebGPU or WebNN in this browser. CPU only.";
}

function renderBackendUi() {
  const server = state.backend === "server";
  els.serverOpts.hidden = !server;
  els.accelOpts.hidden = server;
  els.btnLoad.hidden = server || !!state.model;
  if (server) {
    setModelStatus("Local server, " + shortHost(state.serverUrl));
  } else if (state.model) {
    setModelStatus("Minico M1.1, 350M, " + deviceLabel(state.model.device));
  } else {
    setModelStatus("Minico M1.1, 350M, not loaded");
  }
}

function updateRewriteButton() {
  els.btnRewrite.disabled = !state.targetTabId;
  els.btnRewrite.classList.toggle("pending", state.busy);
  els.btnRewrite.setAttribute("aria-busy", String(state.busy));
  els.btnRewriteLabel.textContent = state.busy ? "Rewriting" : "Rewrite page";
}

// ---------- target tab ----------

async function getTargetTab() {
  try {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active && /^https?:/i.test(active.url || "")) return active;
    const all = await chrome.tabs.query({});
    const pages = all.filter((t) => /^https?:/i.test(t.url || ""));
    if (!pages.length) return null;
    const { lastPageTabId } = await chrome.storage.session.get({ lastPageTabId: 0 });
    return pages.find((t) => t.id === lastPageTabId) || pages[pages.length - 1];
  } catch {
    return null;
  }
}

async function refreshTarget() {
  const tab = await getTargetTab();
  state.targetTabId = tab ? tab.id : null;
  els.pageTitle.textContent = tab ? tab.title || tab.url : "No web page open";
  els.pageTitle.title = tab ? tab.url || "" : "";
  const urlText = tab ? shortHost(tab.url || "") : "";
  els.pageUrl.textContent = urlText;
  els.pageUrl.title = tab ? tab.url || "" : "";
  els.pageUrl.hidden = !urlText;
  updateRewriteButton();
  if (!tab) {
    els.btnRestore.disabled = true;
    return;
  }
  try {
    const st = await sendToTab(tab.id, { type: "pp-status" });
    if (!state.busy) els.btnRestore.disabled = !(st && st.rewritten > 0);
    els.readmode.checked = !!(st && st.read);
  } catch {
    // no content script on this page (browser pages, extension pages, PDFs)
  }
}

async function sendToTab(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg);
}

function tabErrorMessage(err, tab) {
  const raw = String((err && err.message) || err || "");
  if (/Receiving end does not exist|Could not establish connection|message port closed|cannot access/i.test(raw)) {
    const web = /^https?:/i.test((tab && tab.url) || "");
    return web
      ? "Ecoglaze could not reach this page. Reload the page, then try again."
      : "This page cannot be edited. Open a normal web page.";
  }
  return raw;
}

// ---------- WebGPU backend (Transformers.js + Minico M1.1 ONNX) ----------

function loadWebGPUModel() {
  if (state.model) return Promise.resolve(state.model);
  if (state.loading) return state.loading;
  state.loading = (async () => {
    els.btnLoad.disabled = true;
    els.btnLoad.classList.add("pending");
    els.btnLoad.setAttribute("aria-busy", "true");
    setModelStatus("Loading Transformers.js");
    try {
      const { AutoTokenizer, AutoModelForCausalLM, env } = await import("./vendor/transformers.bundle.js");
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      // Use the onnxruntime-web wasm files vendored next to Transformers.js (no CDN, works offline).
      if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
        env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL("vendor/");
        env.backends.onnx.wasm.numThreads = 1;
      }

      setModelStatus("Loading tokenizer");
      const tokenizer = await AutoTokenizer.from_pretrained(HF_MODEL);

      const plan = devicePlan();
      const progress_callback = (p) => {
        if (p && p.status === "progress" && p.file && /onnx/.test(p.file)) {
          const pct = typeof p.progress === "number" ? p.progress.toFixed(0) : "?";
          const mb = p.total ? " (" + (p.loaded / 1048576).toFixed(0) + " / " + (p.total / 1048576).toFixed(0) + " MB)" : "";
          setModelStatus("Downloading M1.1, " + pct + "%" + mb);
        }
      };

      let model = null;
      let device = null;
      let lastError = null;
      for (const candidate of plan) {
        try {
          setModelStatus(candidate === "wasm" && plan[0] !== "wasm" ? "Falling back to CPU" : "Loading M1.1 on " + deviceLabel(candidate));
          model = await AutoModelForCausalLM.from_pretrained(HF_MODEL, { dtype: "q8", device: candidate, progress_callback });
          device = candidate;
          break;
        } catch (err) {
          lastError = err;
          console.warn("Model load failed on " + candidate, err);
        }
      }
      if (!model) throw lastError || new Error("No device available for the model");

      state.model = { tokenizer, model, device };
      setModelStatus("Minico M1.1, 350M, " + deviceLabel(device));
      els.btnLoad.hidden = true;
      return state.model;
    } finally {
      els.btnLoad.disabled = false;
      els.btnLoad.classList.remove("pending");
      els.btnLoad.setAttribute("aria-busy", "false");
      state.loading = null;
    }
  })();
  return state.loading;
}

// Minico M1.1 chat template (chat_template.jinja) with enable_thinking = false.
// Verified against llama-server /apply-template for Minico M1.1.
function m11Prompt(system, user) {
  const open = "<" + "think>";
  const close = "<" + "/think>";
  return (
    "<|startoftext|>" +
    "<|im_start|>system\n" + system + "<|im_end|>\n" +
    "<|im_start|>user\n" + user + "<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    open + "\n\n" + close + "\n\n\n"
  );
}

function enqueue(task) {
  const run = state.queue.then(task, task);
  state.queue = run.catch(() => {});
  return run;
}

async function generateWebGPU(system, user, maxNew) {
  const { tokenizer, model } = await loadWebGPUModel();
  return enqueue(async () => {
    const prompt = m11Prompt(system, user);
    const inputs = tokenizer(prompt);
    const inputIds = inputs.input_ids;
    const promptLen = inputIds.dims[1];
    const out = await model.generate({
      ...inputs,
      max_new_tokens: maxNew,
      do_sample: true,
      temperature: GEN_OPTS.temperature,
      top_p: GEN_OPTS.top_p,
      repetition_penalty: 1.05,
    });
    let text = "";
    try {
      const generated = out.slice(null, [promptLen, null]);
      text = tokenizer.batch_decode(generated, { skip_special_tokens: true })[0] || "";
    } catch (err) {
      console.warn("slice failed, decoding tokens manually", err);
      const ids = typeof out.tolist === "function" ? out.tolist()[0].slice(promptLen) : [];
      text = ids.length ? tokenizer.decode(ids, { skip_special_tokens: true }) : "";
    }
    return cleanOutput(text);
  });
}

// ---------- Local server backend (llama.cpp / MLX, OpenAI-compatible) ----------

async function generateServer(system, user, maxNew) {
  const ask = async (max_tokens) => {
    const body = {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: GEN_OPTS.temperature,
      top_p: GEN_OPTS.top_p,
      min_p: GEN_OPTS.min_p,
      max_tokens,
      stream: false,
      // llama.cpp (Minico templates) and MLX both accept these hints; unknown keys are ignored.
      reasoning_effort: "low",
      chat_template_kwargs: { reasoning_effort: "low", enable_thinking: false },
    };
    if (state.serverModel.trim()) body.model = state.serverModel.trim();

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180000);
    let res;
    try {
      res = await fetch(state.serverUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (err) {
      throw new Error("local server not reachable at " + shortHost(state.serverUrl));
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 160);
      throw new Error("local server returned " + res.status + (detail ? ": " + detail : ""));
    }
    const data = await res.json();
    const choice = (data.choices && data.choices[0]) || {};
    const msg = choice.message || {};
    return { text: cleanOutput(msg.content || ""), finish: choice.finish_reason };
  };

  let out = await ask(maxNew);
  if (!out.text && out.finish === "length") {
    // Reasoning models can spend the whole budget thinking; retry once with more room.
    out = await ask(Math.min(2400, maxNew * 2 + 400));
  }
  if (!out.text) {
    throw new Error("local server returned no answer (model may have used all tokens thinking)");
  }
  return out.text;
}

async function generate(system, user, maxNew) {
  if (state.backend === "server") return generateServer(system, user, maxNew);
  return generateWebGPU(system, user, maxNew);
}

// ---------- Page rewrite flow ----------

async function rewritePage() {
  if (state.busy) return;
  const tab = await getTargetTab();
  if (!tab) {
    setStatus("Open a web page first.", "warn");
    return;
  }
  state.targetTabId = tab.id;
  state.busy = true;
  state.abort = false;
  els.btnStop.hidden = false;
  updateRewriteButton();
  els.stats.textContent = "";
  try {
    if (state.backend === "webgpu") {
      setStatus("Preparing model", "running");
      await loadWebGPUModel();
    }

    setStatus("Reading the page", "running");
    let extracted;
    try {
      await sendToTab(tab.id, { type: "pp-restore" });
      extracted = await sendToTab(tab.id, { type: "pp-extract", limit: MAX_CHUNKS });
    } catch (err) {
      setStatus(tabErrorMessage(err, tab), "fail");
      return;
    }
    const chunks = (extracted && extracted.chunks) || [];
    if (!chunks.length) {
      setStatus("No long paragraphs found on this page", "warn");
      return;
    }

    const profile = state.profile;
    const t0 = performance.now();
    let done = 0;
    let failed = 0;
    let lastError = "";
    setProgress(0);
    for (const chunk of chunks) {
      if (state.abort) break;
      setStatus("Rewriting section " + (done + 1) + " of " + chunks.length, "running");
      const { system, user } = buildPrompt(profile, "simplify", chunk.text);
      try {
        const out = await generate(system, user, maxTokensFor(chunk.text, "simplify"));
        if (out) {
          await sendToTab(tab.id, { type: "pp-apply", items: [{ id: chunk.id, text: out }] });
        }
      } catch (err) {
        failed++;
        lastError = (err && err.message) || String(err);
        if (state.abort) break;
        setStatus("Stopped after " + done + " of " + chunks.length + ": " + lastError, "fail");
        break;
      }
      done++;
      setProgress(done / chunks.length);
    }

    els.btnRestore.disabled = done === 0;
    const secs = (performance.now() - t0) / 1000;
    if (state.abort) {
      setStatus("Stopped after " + done + " of " + chunks.length + " sections", "warn");
    } else if (failed && done === 0) {
      setStatus("Could not rewrite: " + lastError, "fail");
    } else if (failed) {
      setStatus("Done, " + done + " of " + chunks.length + " sections rewritten", "warn");
    } else {
      setStatus("Done, " + done + " sections rewritten", "ok");
    }
    els.stats.textContent =
      done + " of " + chunks.length + " sections in " + secs.toFixed(1) + " s" +
      (done ? ", " + (secs / done).toFixed(1) + " s per section" : "") +
      ". " + (state.backend === "server" ? "Local server" : "In-browser M1.1") + ", nothing left this device.";
  } catch (err) {
    setStatus("Could not rewrite: " + (err && err.message ? err.message : String(err)), "fail");
  } finally {
    state.busy = false;
    els.btnStop.hidden = true;
    updateRewriteButton();
    setTimeout(() => setProgress(null), 600);
  }
}

async function restorePage() {
  if (state.busy) return;
  const tab = await getTargetTab();
  if (!tab) return;
  try {
    const res = await sendToTab(tab.id, { type: "pp-restore" });
    els.btnRestore.disabled = true;
    const n = res && res.restored ? res.restored : 0;
    setStatus(n ? "Original restored, " + n + " sections" : "Nothing to restore", n ? "ok" : "idle");
  } catch (err) {
    setStatus(tabErrorMessage(err, tab), "fail");
  }
}

async function toggleReadMode() {
  const tab = await getTargetTab();
  if (!tab) return;
  try {
    await sendToTab(tab.id, { type: "pp-readmode", on: els.readmode.checked });
  } catch (err) {
    els.readmode.checked = !els.readmode.checked;
    setStatus(tabErrorMessage(err, tab), "warn");
  }
}

// ---------- Selection actions (from the page bubble) ----------

async function handleSelection(msg, tabId) {
  if (!tabId) return;
  const action = msg.action === "explain" ? "explain" : "simplify";
  try {
    const { system, user } = buildPrompt(state.profile, action, String(msg.text || ""));
    const out = await generate(system, user, maxTokensFor(String(msg.text || ""), action));
    await chrome.tabs.sendMessage(tabId, { type: "pp-selection-result", action, text: out });
  } catch (err) {
    await chrome.tabs
      .sendMessage(tabId, { type: "pp-selection-result", action, error: (err && err.message) || String(err) })
      .catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "pp-selection" && sender.tab && sender.tab.id) {
    sendResponse({ received: true });
    handleSelection(msg, sender.tab.id);
  }
});

// ---------- Wiring ----------

function fillProfiles() {
  els.profile.replaceChildren();
  for (const [id, p] of Object.entries(PROFILES)) {
    const chip = document.createElement("label");
    chip.className = "chip";
    chip.title = p.instruction;
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "profile";
    input.value = id;
    const text = document.createElement("span");
    text.textContent = p.label;
    chip.append(input, text);
    els.profile.appendChild(chip);
  }
}

async function loadSettings() {
  const saved = await chrome.storage.local.get({
    backend: "webgpu",
    serverUrl: DEFAULT_SERVER,
    serverModel: "",
    accel: "auto",
    profile: "plain",
  });
  state.backend = saved.backend === "server" ? "server" : "webgpu";
  state.serverUrl = saved.serverUrl || DEFAULT_SERVER;
  state.serverModel = saved.serverModel || "";
  state.accel = ["auto", "webgpu", "webnn", "cpu"].includes(saved.accel) ? saved.accel : "auto";
  state.profile = PROFILES[saved.profile] ? saved.profile : "plain";

  els.profile.querySelectorAll('input[name="profile"]').forEach((r) => (r.checked = r.value === state.profile));
  els.serverUrl.value = state.serverUrl;
  els.serverModel.value = state.serverModel;
  els.accelerator.value = state.accel;
  document.querySelectorAll('input[name="backend"]').forEach((r) => (r.checked = r.value === state.backend));
  renderAccelDetect();
  renderBackendUi();
}

function saveSetting(key, value) {
  chrome.storage.local.set({ [key]: value }).catch(() => {});
}

function wire() {
  els.btnRewrite.addEventListener("click", rewritePage);
  els.btnStop.addEventListener("click", () => {
    state.abort = true;
    setStatus("Stopping", "running");
  });
  els.btnRestore.addEventListener("click", restorePage);
  els.readmode.addEventListener("change", toggleReadMode);
  els.profile.addEventListener("change", (e) => {
    const input = e.target;
    if (!input || input.name !== "profile" || !input.checked) return;
    state.profile = input.value;
    saveSetting("profile", state.profile);
  });

  els.btnLoad.addEventListener("click", async () => {
    try {
      setStatus("Loading model, downloads 510 MB the first time", "running");
      await loadWebGPUModel();
      setStatus("Model ready", "ok");
      renderBackendUi();
    } catch (err) {
      setStatus("Could not load the model: " + (err && err.message ? err.message : String(err)), "fail");
      setModelStatus("Minico M1.1, failed to load");
    }
  });

  document.querySelectorAll('input[name="backend"]').forEach((r) =>
    r.addEventListener("change", () => {
      if (!r.checked) return;
      state.backend = r.value;
      saveSetting("backend", state.backend);
      renderBackendUi();
    })
  );

  els.accelerator.addEventListener("change", () => {
    if (state.busy || state.loading) {
      els.accelerator.value = state.accel;
      return;
    }
    state.accel = els.accelerator.value;
    saveSetting("accel", state.accel);
    if (state.model) {
      state.model = null;
      setStatus("Ready", "idle");
    }
    renderBackendUi();
  });

  els.serverUrl.addEventListener("change", () => {
    state.serverUrl = els.serverUrl.value.trim() || DEFAULT_SERVER;
    els.serverUrl.value = state.serverUrl;
    saveSetting("serverUrl", state.serverUrl);
    renderBackendUi();
  });
  els.serverModel.addEventListener("change", () => {
    state.serverModel = els.serverModel.value.trim();
    saveSetting("serverModel", state.serverModel);
  });

  chrome.tabs.onActivated.addListener(() => refreshTarget());
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status === "complete" || info.title) refreshTarget();
  });
}

async function init() {
  fillProfiles();
  await loadSettings();
  wire();
  await refreshTarget();
  setStatus("Ready", "idle");
}

init();
