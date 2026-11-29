// Store reports package download+install progress as 0..80 and 80..100.
// Package completion is not proof that the entire operation succeeded.
function installProgressState({ state, percent }) {
  switch (state) {
    case "Pending": return null;
    case "Downloading": return percent >= 80
      ? { stage: "confirming", percent: null }
      : { stage: "downloading", percent: Math.floor(percent / 0.8) };
    case "Deploying": return percent >= 100
      ? { stage: "processing", percent: null }
      : { stage: "installing", percent: percent >= 80 ? Math.floor((percent - 80) * 5) : null };
    default: return { stage: "processing", percent: null };
  }
}

const messages = {
  preparing: ["storePreparingTitle", "storePreparingMessage"],
  confirming: ["storeConfirmingTitle", "storeConfirmingMessage"],
  downloading: ["storeDownloadingTitle", "storeDownloadingMessage"],
  installing: ["storeInstallingTitle", "storeInstallingMessage"],
  processing: ["storeProcessingTitle", "storeProcessingMessage"],
  restoring: ["storeRestoringTitle", "storeRestoringMessage"],
  handoff: ["updatesStoreTitle", "storeHandoffMessage"],
};
const escapeHTML = text => text.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

function attachStoreUpdateStatus(window, text, {
  handoff = false, locale = "en", setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
} = {}) {
  let current = { stage: handoff ? "handoff" : "preparing", percent: null };
  let loaded = false, closed = false, delayed = false, timer;
  const render = () => {
    if (!loaded || closed) return;
    const [titleKey, messageKey] = messages[current.stage];
    const view = { title: text(titleKey), message: text(messageKey), percent: current.percent, delayed };
    // Only trusted native strings and validated Store progress enter this page.
    void window.webContents.executeJavaScript(`(() => {
      const view = ${JSON.stringify(view)};
      document.getElementById('status').textContent = view.title;
      document.getElementById('message').textContent = view.message;
      const bar = document.getElementById('progress');
      bar.setAttribute('aria-label', view.title);
      if (view.percent === null) bar.removeAttribute('value');
      else bar.value = view.percent;
      document.getElementById('percent').textContent = view.percent === null ? '' : view.percent + '%';
      document.getElementById('waiting').hidden = !view.delayed;
    })()`).catch(error => { if (!closed) console.error("[electron] Store update status could not render", error); });
  };
  const armTimer = () => {
    clearTimeoutFn(timer);
    timer = setTimeoutFn(() => { delayed = true; render(); }, 45_000);
    timer.unref?.();
  };
  const show = (stage, percent = null) => {
    if (closed || (stage === current.stage && percent === current.percent)) return;
    current = { stage, percent };
    delayed = false;
    armTimer(); render();
  };
  window.once("closed", () => { closed = true; clearTimeoutFn(timer); });
  const [titleKey, messageKey] = messages[current.stage];
  const html = `<!doctype html><html lang="${escapeHTML(locale)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;padding:24px;font:14px/1.5 system-ui;background:Canvas;color:CanvasText}
h1{margin:0 0 10px;font-size:18px;font-weight:600}p{margin:0}#message{min-height:63px}
.progress-row{display:flex;align-items:center;gap:12px;margin-top:16px;height:18px}
progress{width:100%;height:6px;accent-color:CanvasText}#percent{font-size:12px;font-variant-numeric:tabular-nums;flex-shrink:0}
#waiting{margin-top:14px;font-size:12px;opacity:.75}[hidden]{display:none}
</style></head><body>
<h1 id="status" role="status">${escapeHTML(text(titleKey))}</h1>
<p id="message">${escapeHTML(text(messageKey))}</p>
<div class="progress-row"><progress id="progress" max="100" aria-label="${escapeHTML(text(titleKey))}"></progress><span id="percent" aria-hidden="true"></span></div>
<p id="waiting" role="status" hidden>${escapeHTML(text("storeWaitingMessage"))}</p>
</body></html>`;
  void window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).then(() => {
    if (!closed) { loaded = true; render(); }
  }).catch(error => { if (!closed) console.error("[electron] Store update window could not load", error); });
  armTimer();
  return { show, progress(update) { const next = installProgressState(update); if (next) show(next.stage, next.percent); } };
}

module.exports = { attachStoreUpdateStatus, installProgressState };
