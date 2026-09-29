let MODES = [];
let activeMode = "blog";
let historyCache = [];

const $ = (id) => document.getElementById(id);

async function refreshStatus() {
  try {
    const r = await fetch("/api/status");
    const j = await r.json();
    const pill = $("statusPill");
    if (j.configured) {
      pill.textContent = `● Ready (${j.source}) · ${j.model}`;
      pill.className = "pill pill-on";
    } else {
      pill.textContent = "● Not configured";
      pill.className = "pill pill-off";
    }
  } catch { /* offline */ }
}

async function loadModes() {
  const r = await fetch("/api/modes");
  const j = await r.json();
  MODES = j.modes;
  const grid = $("modeGrid");
  grid.innerHTML = "";
  MODES.forEach((m) => {
    const b = document.createElement("button");
    b.className = "mode-card" + (m.id === activeMode ? " active" : "");
    b.innerHTML = `<b>${m.label}</b><span>${m.description}</span>`;
    b.onclick = () => {
      activeMode = m.id;
      document.querySelectorAll(".mode-card").forEach((el) => el.classList.remove("active"));
      b.classList.add("active");
      $("activeModeLabel").textContent = m.label;
      $("activeModeDesc").textContent = m.description;
    };
    grid.appendChild(b);
  });
  const cur = MODES.find((m) => m.id === activeMode);
  if (cur) { $("activeModeLabel").textContent = cur.label; $("activeModeDesc").textContent = cur.description; }
}

async function loadHistory() {
  try {
    const r = await fetch("/api/history");
    const j = await r.json();
    historyCache = j.history || [];
    const ul = $("historyList");
    ul.innerHTML = "";
    if (!historyCache.length) {
      ul.innerHTML = `<li><span>No generations yet — create something!</span></li>`;
      return;
    }
    historyCache.forEach((h, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<b>${h.label} · ${h.tone}/${h.length}</b><span>${h.topic}</span>`;
      li.onclick = () => {
        activeMode = h.mode;
        document.querySelectorAll(".mode-card").forEach((el) => el.classList.remove("active"));
        const idx = MODES.findIndex((m) => m.id === h.mode);
        if (idx >= 0 && $("modeGrid").children[idx]) $("modeGrid").children[idx].classList.add("active");
        const m = MODES.find((x) => x.id === h.mode);
        if (m) { $("activeModeLabel").textContent = m.label; $("activeModeDesc").textContent = m.description; }
        $("toneSel").value = h.tone;
        $("lengthSel").value = h.length;
        $("resultArea").value = h.content;
        $("topicInput").value = historyCache[i].topic || $("topicInput").value;
        hideError();
      };
      ul.appendChild(li);
    });
  } catch { /* ignore */ }
}

function showError(msg) {
  const e = $("errorBox");
  e.textContent = msg;
  e.hidden = false;
}
function hideError() { $("errorBox").hidden = true; }

async function generate(regen = false) {
  hideError();
  $("copyMsg").textContent = "";
  const topic = $("topicInput").value;
  if (!topic.trim()) { showError("Please enter a topic or paste text first."); return; }
  if (topic.length > 3000) { showError("Input must be 3000 characters or fewer."); return; }
  $("genState").textContent = regen ? "Regenerating…" : "Generating…";
  $("generateBtn").disabled = true; $("regenBtn").disabled = true;
  try {
    const r = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: activeMode,
        topic,
        tone: $("toneSel").value,
        length: $("lengthSel").value,
        extra: $("extraInput").value,
        regenerate: regen,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) {
      showError(j.error || `Request failed (${r.status}).`);
      return;
    }
    $("resultArea").value = j.content;
    await loadHistory();
  } catch (e) {
    showError("Network error: could not reach the server.");
  } finally {
    $("genState").textContent = "";
    $("generateBtn").disabled = false; $("regenBtn").disabled = false;
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  await loadModes();
  await refreshStatus();
  await loadHistory();
  $("topicInput").addEventListener("input", () => { $("charCount").textContent = $("topicInput").value.length; });
  $("generateBtn").onclick = () => generate(false);
  $("regenBtn").onclick = () => generate(true);
  $("clearBtn").onclick = () => { $("topicInput").value = ""; $("resultArea").value = ""; $("extraInput").value = ""; $("charCount").textContent = "0"; hideError(); };
  $("copyBtn").onclick = async () => {
    const v = $("resultArea").value;
    if (!v) { $("copyMsg").textContent = "Nothing to copy."; return; }
    try { await navigator.clipboard.writeText(v); $("copyMsg").textContent = "Copied!"; }
    catch {
      $("resultArea").select(); document.execCommand("copy");
      $("copyMsg").textContent = "Copied!";
    }
  };
  $("clearHistBtn").onclick = async () => { await fetch("/api/history", { method: "DELETE" }); await loadHistory(); };

  // Settings modal
  const modal = $("modal");
  $("settingsBtn").onclick = () => { modal.hidden = false; $("keyMsg").textContent = ""; refreshStatus(); };
  $("closeModalBtn").onclick = () => { modal.hidden = true; };
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.hidden = true; });
  $("saveKeyBtn").onclick = async () => {
    $("keyMsg").textContent = "Verifying…";
    const r = await fetch("/api/key", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: $("keyInput").value }),
    });
    const j = await r.json();
    if (j.ok) { $("keyMsg").textContent = "Key verified & saved for this session."; $("keyInput").value = ""; }
    else $("keyMsg").textContent = "✕ " + (j.error || "Verification failed.");
    await refreshStatus();
  };
  $("removeKeyBtn").onclick = async () => {
    await fetch("/api/key", { method: "DELETE" });
    $("keyMsg").textContent = "Session key removed (falls back to .env).";
    await refreshStatus();
  };
});
