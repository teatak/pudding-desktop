const { desktopCapturer, Menu } = require("electron");

// Current macOS presents its own window/display picker. Older systems must
// still get an explicit choice, never a silent default to the entire screen.
function configureLiveScreen(session, getMainWindow) {
  session.setDisplayMediaRequestHandler(async (request, reply) => {
    const window = getMainWindow();
    if (!window || !request.userGesture || request.audioRequested || !request.videoRequested ||
        request.frame !== window.webContents.mainFrame) return reply({});
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length || window.isDestroyed() || request.frame !== window.webContents.mainFrame) return reply({});
      let selected;
      const menu = Menu.buildFromTemplate(sources.map(source => ({
        label: source.name, click: () => { selected = source; },
      })));
      menu.popup({ window, callback: () => reply(selected ? { video: selected } : {}) });
    } catch {
      reply({});
    }
  }, { useSystemPicker: true });
}

module.exports = { configureLiveScreen };
