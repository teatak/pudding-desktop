const activeNotifications = new Set();
const { nativeText } = require("./native-i18n.cjs");

function notificationPlainText(value, limit = 80) {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/(`{3,}|~{3,})[^\n]*\n[\s\S]*?\1/g, " ")
    .replace(/^\s*\[[^\]]+\]:\s+.*$/gm, " ")
    .replace(/!?\[([^\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<https?:\/\/([^>]+)>/g, "https://$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)/gm, "")
    .replace(/(`+)([^`]+)\1/g, "$2")
    .replace(/(\*\*|__|~~)([\s\S]*?)\1/g, "$2")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|\s)_([^_\n]+)_(?=\s|[.,，。!?！？]|$)/g, "$1$2")
    .replace(/\\([\\`*_{}\[\]()#+.!>~-])/g, "$1")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, entity => ({"&amp;":"&", "&lt;":"<", "&gt;":">", "&quot;":'"', "&apos;":"'", "&nbsp;":" "})[entity])
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ").trim();
  const characters = Array.from(text);
  return characters.length > limit ? characters.slice(0, limit - 1).join("") + "…" : text;
}

// Only delivery receipts live here; canonical turns/approvals remain in core.
// Every producer uses the same canonical turn, approval or input-request ID.
function createBackgroundNotifier({ Notification, app, getWindow, getLocale, open, deliver = deliverNotification }) {
  const seen = new Set();
  return (request, { baseline = false } = {}) => {
    if (!["completed", "approval", "input", "failed"].includes(request?.kind)
      || typeof request.id !== "string" || !request.id
      || typeof request.sessionID !== "string" || !request.sessionID) return false;
    const key = `${request.kind}:${request.id}`;
    if (seen.has(key)) return false;
    const terminal = request.kind === "completed" || request.kind === "failed";
    if ((baseline && terminal) || !shouldNotifyBackground(getWindow())) {
      // Foreground completions have already been presented. Pending approvals
      // stay eligible until they actually notify or disappear from core.
      if (terminal) seen.add(key);
      return false;
    }
    seen.add(key);
    const label = nativeText(getLocale(), `notification_${request.kind}`);
    const title = `${label} · ${notificationPlainText(request.title, 100) || "Pudding"}`;
    const body = notificationPlainText(request.body) || label;
    let notification = null;
    if (Notification.isSupported()) {
      try {
        notification = new Notification({ title, body, silent: false });
        notification.on("click", () => {
          Promise.resolve().then(() => open(request)).catch(error => console.error("[electron] open notification failed", error));
        });
        notification.on("failed", (_event, error) => console.error("[electron] notification failed", error));
      } catch (error) {
        console.error("[electron] failed to construct Notification", error);
      }
    }
    deliver({ notification, app });
    return true;
  };
}

function shouldNotifyBackground(window) {
  if (!window) return true;
  const isFocused = typeof window.isFocused === "function" ? window.isFocused() : false;
  const isMinimized = typeof window.isMinimized === "function" ? window.isMinimized() : false;
  const isVisible = typeof window.isVisible === "function" ? window.isVisible() : true;

  if (isFocused && !isMinimized && isVisible) {
    return false;
  }
  return true;
}

function deliverNotification({ notification, app }) {
  if (notification) {
    activeNotifications.add(notification);
    const release = () => {
      activeNotifications.delete(notification);
    };
    notification.once?.("close", release);
    notification.once?.("failed", release);
    // 保护超时：最多保持 60 秒引用，避免内存泄漏
    const timer = setTimeout(release, 60_000);
    timer?.unref?.();

    try {
      notification.show();
    } catch (err) {
      console.error("[electron] notification show error:", err);
      release();
    }
  }

  // macOS Dock 图标弹跳提醒（温和提示 1 次）
  if (process.platform === "darwin" && app?.dock) {
    try {
      app.dock.bounce("informational");
    } catch {}
  }
}

module.exports = {
  shouldNotifyBackground,
  deliverNotification,
  createBackgroundNotifier,
  notificationPlainText,
  _activeNotifications: activeNotifications,
};
