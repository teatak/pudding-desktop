function guestsForHost(contents, owner, guestSession) {
  return contents.filter(guest => !guest.isDestroyed()
    && guest.getType() === "webview"
    && guest.hostWebContents === owner
    && guest.session === guestSession);
}

function openGuestDevTools(guest) {
  guest.openDevTools({ mode: "detach", activate: true });
}

function guestDevToolsShortcut(input, platform) {
  if (input.type !== "keyDown") return null;
  const modifier = platform === "darwin" ? input.meta : input.control;
  const key = input.key?.toLowerCase();
  if (modifier && input.alt && input.shift) {
    if (key === "i") return "widget";
    if (key === "b") return "browser";
  }
  if (key === "f12" || (modifier && key === "i"
    && (platform === "darwin" ? input.alt : input.shift))) return "focused";
  return null;
}

module.exports = { guestsForHost, openGuestDevTools, guestDevToolsShortcut };
