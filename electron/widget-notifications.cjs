const { notificationPlainText } = require("./background-notifications.cjs");
const permission = "notifications.show";

function notificationInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["title", "body", "tag"].includes(key)))
    throw new Error("Notification accepts title, body and tag only");
  if (typeof input.title !== "string" || !input.title.trim() || Array.from(input.title).length > 120)
    throw new Error("title must contain 1–120 characters");
  if (input.body !== undefined && (typeof input.body !== "string" || Array.from(input.body).length > 1000))
    throw new Error("body must contain at most 1000 characters");
  if (input.tag !== undefined && (typeof input.tag !== "string" || !input.tag.trim() || input.tag.length > 80))
    throw new Error("tag must contain 1–80 characters");
  return { title: input.title.trim(), body: input.body || "", tag: input.tag };
}

class WidgetNotifications {
  constructor({ permissions, Notification, open, now = Date.now }) {
    this.permissions = permissions;
    this.Notification = Notification;
    this.open = open;
    this.now = now;
    this.active = new Set();
    this.lastSent = new Map();
  }

  getPermission(guest) {
    const record = this.permissions.guests.get(guest?.id);
    if (!this.permissions.valid(record)) return "denied";
    return this.permissions.get(record.itemID, permission);
  }

  async requestPermission(guest) {
    if (!this.Notification.isSupported()) return "denied";
    await this.permissions.authorize(guest, permission, { background: true });
    return this.getPermission(guest);
  }

  async show(guest, input) {
    const value = notificationInput(input);
    if (!this.Notification.isSupported()) return { shown: false, reason: "unavailable" };
    const record = this.permissions.guests.get(guest?.id);
    if (!this.permissions.valid(record)) return { shown: false, reason: "closed" };
    if (!await this.permissions.authorize(guest, permission, { background: true }))
      return { shown: false, reason: this.getPermission(guest) === "prompt" ? "permission_required" : "permission_denied" };
    if (!this.permissions.valid(record) || this.getPermission(guest) !== "granted") return { shown: false, reason: "permission_denied" };
    const now = this.now();
    if (now - (this.lastSent.get(record.itemID) ?? -Infinity) < 3000) return { shown: false, reason: "rate_limited" };
    this.lastSent.set(record.itemID, now);
    if (value.tag) for (const entry of this.active)
      if (entry.itemID === record.itemID && entry.tag === value.tag) entry.cancel("closed");
    let notification;
    try {
      notification = new this.Notification({
        title: `${notificationPlainText(record.title, 80) || "Pudding"} · ${notificationPlainText(value.title, 120)}`,
        body: notificationPlainText(value.body, 1000), silent: false,
      });
    } catch { return { shown: false, reason: "delivery_failed" }; }
    return new Promise(resolve => {
      let settled = false;
      const entry = { notification, itemID: record.itemID, guest, tag: value.tag };
      const finish = result => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
      const release = () => { this.active.delete(entry); finish({ shown: false, reason: "delivery_failed" }); };
      entry.cancel = reason => { finish({ shown: false, reason }); notification.close(); this.active.delete(entry); };
      const timer = setTimeout(() => entry.cancel("delivery_failed"), 5000);
      timer.unref?.();
      this.active.add(entry);
      notification.once("show", () => {
        if (!this.permissions.valid(record)) return entry.cancel("closed");
        if (this.getPermission(guest) !== "granted") return entry.cancel("permission_denied");
        finish({ shown: true });
      });
      notification.once("failed", release);
      notification.once("close", release);
      notification.on("click", () => {
        if (this.permissions.valid(record) && this.getPermission(guest) === "granted") this.open(record);
      });
      try { notification.show(); }
      catch { release(); }
    });
  }

  closeItem(itemID) {
    for (const entry of this.active) if (entry.itemID === itemID) entry.cancel("permission_denied");
  }

  closeGuest(guest) {
    for (const entry of this.active) if (entry.guest === guest) entry.cancel("closed");
  }
}

module.exports = { WidgetNotifications, notificationInput };
