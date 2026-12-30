// Ecoglaze content script: extract readable blocks, apply rewrites, restore originals,
// and host the selection bubble (Simplify / Explain). No network access here.
(() => {
  if (window.__ecoglazeLoaded) return;
  window.__ecoglazeLoaded = true;

  const SKIP_SELECTOR = [
    "script", "style", "noscript", "textarea", "input", "select", "option", "button", "pre", "code",
    "svg", "math", "canvas", "iframe", "nav", "footer", "header", "aside",
    "[aria-hidden='true']", "[contenteditable='true']", "[role='navigation']", "[role='banner']",
    "[role='contentinfo']", "[role='complementary']", "[role='menu']", "[role='menubar']", "[role='tablist']",
  ].join(",");

  const INLINE = new Set([
    "A", "ABBR", "B", "BDI", "BDO", "BR", "CITE", "DATA", "DEL", "DFN", "EM", "I", "INS", "KBD",
    "MARK", "Q", "RP", "RT", "RUBY", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR",
  ]);

  const MEDIA_QUERY = "img,picture,video,audio,iframe,canvas,input,button,select,textarea,svg,math";
  const CANDIDATE_QUERY =
    "p,li,h1,h2,h3,h4,h5,h6,blockquote,figcaption,td,th,dd,dt,caption,div,span,section,article,main";
  const MIN_LEN = 60;
  const MAX_LEN = 1600;

  /** @type {Map<Element, string>} element -> original innerHTML */
  const originals = new Map();
  /** @type {Element[]} block id -> element for the current extraction */
  let chunkEls = [];

  const normalize = (s) => (s || "").replace(/\s+/g, " ").trim();

  function looksLikeBullets(text) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return false;
    const bullet = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l)).length;
    return bullet >= Math.ceil(lines.length * 0.6);
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  }

  function extractBlocks(limit) {
    chunkEls = [];
    const out = [];
    const body = document.body;
    if (!body) return out;
    const chosen = [];
    const els = body.querySelectorAll(CANDIDATE_QUERY);
    for (const el of els) {
      if (out.length >= limit) break;
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest(SKIP_SELECTOR)) continue;

      // Leaf block: only inline children, no media or interactive descendants.
      let hasBlockChild = false;
      for (const c of el.children) {
        if (!INLINE.has(c.tagName)) {
          hasBlockChild = true;
          break;
        }
      }
      if (hasBlockChild) continue;
      if (el.querySelector(MEDIA_QUERY)) continue;

      // Do not re-process an ancestor already chosen (pre-order walk picks the outermost leaf block).
      let covered = false;
      for (const c of chosen) {
        if (c.contains(el)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;

      if (!isVisible(el)) continue;
      const text = normalize(el.innerText || el.textContent || "");
      if (text.length < MIN_LEN || text.length > MAX_LEN) continue;

      const id = chunkEls.length;
      chunkEls.push(el);
      chosen.push(el);
      out.push({ id, text });
    }
    return out;
  }

  function renderRewrite(el, text) {
    if (!originals.has(el)) originals.set(el, el.innerHTML);
    const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const frag = document.createDocumentFragment();
    const tag = el.tagName;
    const canWrapList = !/^(LI|TD|TH|DT|DD|P|H[1-6])$/.test(tag);
    if (looksLikeBullets(text) && canWrapList) {
      const ul = document.createElement("ul");
      ul.className = "pp-list";
      for (const line of lines) {
        const li = document.createElement("li");
        li.textContent = line.replace(/^([-*•]|\d+[.)])\s+/, "");
        ul.appendChild(li);
      }
      frag.appendChild(ul);
    } else {
      lines.forEach((line, i) => {
        if (i) frag.appendChild(document.createElement("br"));
        frag.appendChild(document.createTextNode(line.replace(/^[-*•]\s+/, "• ")));
      });
    }
    el.replaceChildren(frag);
    el.classList.add("pp-rewritten");
  }

  function applyItems(items) {
    let applied = 0;
    for (const it of items || []) {
      const el = chunkEls[it.id];
      if (!el || !el.isConnected || typeof it.text !== "string" || !it.text.trim()) continue;
      renderRewrite(el, it.text);
      applied++;
    }
    return applied;
  }

  function restoreAll() {
    let restored = 0;
    for (const [el, html] of originals) {
      if (el.isConnected) {
        el.innerHTML = html;
        el.classList.remove("pp-rewritten");
      }
      restored++;
    }
    originals.clear();
    return restored;
  }

  function setReadMode(on) {
    document.documentElement.classList.toggle("pp-read", !!on);
  }

  // ---------- Selection bubble ----------

  let bubbleHost = null;
  let bubbleRoot = null;
  let bubbleEl = null;
  let savedRange = null;
  let savedText = "";
  let pendingAction = null;

  function ensureBubble() {
    if (bubbleHost) return;
    bubbleHost = document.createElement("div");
    bubbleHost.id = "pp-bubble-host";
    bubbleHost.setAttribute("data-pp-ui", "1");
    bubbleHost.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;";
    bubbleRoot = bubbleHost.attachShadow({ mode: "open" });
    bubbleRoot.innerHTML = `
      <style>
        .b {
          --ov-paper: #FFFDF7; --ov-text-1: #26332D; --ov-text-2: #5D6B63; --ov-text-3: #8A958D;
          --ov-line: #E4D9C5; --ov-line-faint: #F0E8D9; --ov-line-strong: #C9BBA2; --ov-field: #F3ECDD;
          --ov-brand: #1F6B57; --ov-brand-strong: #15503F; --ov-brand-soft: #DCEFE6;
          --ov-focus: #1F6B57; --ov-fail: #B23B2B;
          --ov-sans: "Geist", -apple-system, ui-sans-serif, system-ui, "Segoe UI", sans-serif;
          position: fixed; max-width: 340px; padding: 9px;
          background: var(--ov-paper); color: var(--ov-text-1);
          border: 1px solid var(--ov-line); border-radius: 12px;
          box-shadow: 0 12px 32px rgb(31 46 40 / .18), 0 2px 6px rgb(31 46 40 / .08);
          font: 400 13px/1.5 var(--ov-sans); color-scheme: light;
          animation: pp-in 170ms cubic-bezier(.2, .8, .2, 1);
        }
        @keyframes pp-in { from { opacity: 0; transform: translateY(6px) scale(.96); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .b { animation: none; } }
        .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        button { all: unset; box-sizing: border-box; cursor: pointer;
                 display: inline-flex; align-items: center; justify-content: center;
                 height: 28px; padding: 0 11px; border-radius: 999px;
                 font-family: inherit; font-size: 12px; font-weight: 600; line-height: 1.35; letter-spacing: 0;
                 color: var(--ov-text-1); background-color: var(--ov-field);
                 box-shadow: inset 0 0 0 1px var(--ov-line);
                 transition: background-color 140ms cubic-bezier(.2, .8, .2, 1),
                             transform 120ms cubic-bezier(.2, .8, .2, 1),
                             box-shadow 140ms cubic-bezier(.2, .8, .2, 1); }
        button:hover:not([disabled]) { background-color: var(--ov-paper); box-shadow: inset 0 0 0 1px var(--ov-line-strong); transform: translateY(-1px); }
        button:active:not([disabled]) { transform: translateY(0) scale(.96); }
        button:focus-visible { outline: 2px solid var(--ov-focus); outline-offset: 2px; }
        button.primary { color: #FFFFFF; background-color: var(--ov-brand);
                         box-shadow: 0 1px 2px rgb(21 80 63 / .25); }
        button.primary:hover:not([disabled]) { background-color: var(--ov-brand-strong); box-shadow: 0 3px 8px rgb(21 80 63 / .28); }
        button[disabled] { opacity: .45; cursor: default; }
        .result { margin-top: 8px; max-height: 220px; overflow: auto; white-space: pre-wrap;
                  background: var(--ov-field); color: var(--ov-text-1);
                  border-radius: 10px; padding: 8px 10px; }
        .result.muted { color: var(--ov-text-2); }
        .result.err { color: var(--ov-fail); }
        .after { margin-top: 8px; }
      </style>
      <div class="b" hidden role="dialog" aria-label="Ecoglaze actions">
        <div class="row act">
          <button class="primary" data-a="simplify" title="Rewrite the selected text in plain English">Simplify</button>
          <button data-a="explain" title="Explain the selected text simply">Explain</button>
        </div>
        <div class="result" hidden></div>
        <div class="row after" hidden></div>
      </div>`;
    bubbleEl = bubbleRoot.querySelector(".b");
    bubbleRoot.addEventListener("mousedown", (e) => e.preventDefault());
    bubbleRoot.addEventListener("click", onBubbleClick);
    document.documentElement.appendChild(bubbleHost);
  }

  function positionBubble(rect) {
    const b = bubbleEl;
    b.hidden = false;
    const w = 348;
    const estH = 260;
    const left = Math.max(8, Math.min(window.innerWidth - w, rect.left));
    let top = rect.bottom + 8;
    if (top + estH > window.innerHeight - 8) top = Math.max(8, rect.top - estH - 8);
    b.style.left = left + "px";
    b.style.top = top + "px";
  }

  function showActionBubble(rect) {
    ensureBubble();
    pendingAction = null;
    bubbleEl.querySelectorAll("button[data-a]").forEach((btn) => (btn.disabled = false));
    const result = bubbleEl.querySelector(".result");
    result.hidden = true;
    result.classList.remove("err", "muted");
    result.textContent = "";
    const after = bubbleEl.querySelector(".after");
    after.hidden = true;
    after.replaceChildren();
    positionBubble(rect);
  }

  function hideBubble() {
    if (bubbleEl) bubbleEl.hidden = true;
  }

  function setBubbleBusy(on) {
    bubbleEl.querySelectorAll("button[data-a]").forEach((btn) => (btn.disabled = on));
    const result = bubbleEl.querySelector(".result");
    if (on) {
      result.hidden = false;
      result.classList.remove("err");
      result.classList.add("muted");
      result.textContent = "Thinking";
    }
  }

  function showResult(msg) {
    ensureBubble();
    setBubbleBusy(false);
    const result = bubbleEl.querySelector(".result");
    result.hidden = false;
    result.classList.remove("muted");
    const after = bubbleEl.querySelector(".after");
    after.hidden = true;
    after.replaceChildren();
    if (msg.error) {
      result.classList.add("err");
      if (msg.error === "NO_PANEL") {
        result.textContent = "Open Ecoglaze from the toolbar, then try again.";
        addAfterButton("Close", () => hideBubble());
      } else if (/context invalidated|receiving end does not exist|message port closed/i.test(msg.error)) {
        result.textContent = "Ecoglaze was updated. Reload this page to use it again.";
        addAfterButton("Reload page", () => window.location.reload(), true);
        addAfterButton("Close", () => hideBubble());
      } else {
        result.textContent = "Could not: " + msg.error;
        addAfterButton("Close", () => hideBubble());
      }
      return;
    }
    result.classList.remove("err");
    result.textContent = msg.text || "";
    if (msg.action === "simplify") {
      addAfterButton("Replace", () => replaceSelection(msg.text), true);
      addAfterButton("Close", () => hideBubble());
    } else {
      addAfterButton("Close", () => hideBubble());
    }
  }

  function addAfterButton(label, onClick, primary) {
    const after = bubbleEl.querySelector(".after");
    after.hidden = false;
    const btn = document.createElement("button");
    btn.textContent = label;
    if (primary) btn.className = "primary";
    btn.addEventListener("click", onClick);
    after.appendChild(btn);
  }

  function replaceSelection(text) {
    if (!savedRange) return;
    try {
      savedRange.deleteContents();
      const lines = String(text).split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const frag = document.createDocumentFragment();
      lines.forEach((line, i) => {
        if (i) frag.appendChild(document.createElement("br"));
        frag.appendChild(document.createTextNode(line.replace(/^[-*•]\s+/, "• ")));
      });
      savedRange.insertNode(frag);
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
    } catch (e) {
      // selection became invalid after DOM changes; nothing to replace
    }
    hideBubble();
  }

  function contextAlive() {
    try {
      return !!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function sendRuntime(msg, onError) {
    if (!contextAlive()) {
      onError("invalidated");
      return;
    }
    try {
      chrome.runtime.sendMessage(msg, () => {
        let lastError = "";
        try {
          lastError = (chrome.runtime.lastError && chrome.runtime.lastError.message) || "";
        } catch {
          lastError = "Extension context invalidated";
        }
        if (!lastError) return;
        onError(/context invalidated/i.test(lastError) ? "invalidated" : "nopanel");
      });
    } catch {
      onError("invalidated");
    }
  }

  function onBubbleClick(e) {
    const btn = e.target.closest ? e.target.closest("button[data-a]") : null;
    if (!btn) return;
    const action = btn.dataset.a;
    pendingAction = action;
    setBubbleBusy(true);
    sendRuntime({ type: "pp-selection", action, text: savedText }, (kind) => {
      showResult({ error: kind === "nopanel" ? "NO_PANEL" : "Extension context invalidated.", action });
    });
  }

  document.addEventListener(
    "mouseup",
    (e) => {
      if (bubbleHost && e.composedPath().includes(bubbleHost)) return;
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const text = sel.toString().replace(/\s+/g, " ").trim();
        if (text.length < 8 || text.length > 2000) return;
        savedRange = sel.getRangeAt(0).cloneRange();
        savedText = text;
        showActionBubble(sel.getRangeAt(0).getBoundingClientRect());
      }, 10);
    },
    true
  );

  // ---------- Extension messages ----------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "pp-ping":
        sendResponse({ ok: true });
        return;
      case "pp-status":
        sendResponse({ rewritten: originals.size, read: document.documentElement.classList.contains("pp-read") });
        return;
      case "pp-extract": {
        const limit = Math.min(Math.max(Number(msg.limit) || 40, 1), 80);
        sendResponse({ chunks: extractBlocks(limit), title: document.title });
        return;
      }
      case "pp-apply":
        sendResponse({ applied: applyItems(msg.items) });
        return;
      case "pp-restore":
        sendResponse({ restored: restoreAll() });
        return;
      case "pp-readmode":
        setReadMode(msg.on);
        sendResponse({ on: !!msg.on });
        return;
      case "pp-selection-result":
        showResult(msg);
        return;
    }
  });
})();
