function guestsForHost(contents, owner, guestSession) {
  return contents.filter(guest => !guest.isDestroyed()
    && guest.getType() === "webview"
    && guest.hostWebContents === owner
    && guest.session === guestSession);
}

function openGuestDevTools(guest) {
  guest.openDevTools({ mode: "detach", activate: true });
}

function openOrChooseGuestDevTools(guests, showMenu) {
  const target = guests.length === 1 ? guests[0] : guests.find(guest => guest.isFocused());
  if (target) {
    openGuestDevTools(target);
  } else if (guests.length > 1) {
    showMenu(guests.map(guest => ({
      label: `${guest.getTitle() || guest.getURL()} (#${guest.id})`,
      click: () => { if (!guest.isDestroyed()) openGuestDevTools(guest); },
    })));
  }
}

function guestDevToolsShortcut(input, platform, isBrowserGuest) {
  if (input.type !== "keyDown") return null;
  const modifier = platform === "darwin" ? input.meta : input.control;
  const key = input.key?.toLowerCase();
  if (modifier && input.alt && input.shift) {
    if (key === "i") return "widget";
    if (key === "b" || (platform === "darwin" && input.code === "KeyB" && !/^[a-z]$/.test(key))) {
      return isBrowserGuest ? "focused" : "browser";
    }
  }
  if (key === "f12" || (modifier && key === "i"
    && (platform === "darwin" ? input.alt : input.shift))) return "focused";
  return null;
}

module.exports = { guestsForHost, openGuestDevTools, openOrChooseGuestDevTools, guestDevToolsShortcut };
