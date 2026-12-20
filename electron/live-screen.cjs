// Use the system picker on macOS when available. Windows and older macOS
// versions must also get an explicit choice, never a default display.
function configureLiveScreen(session, getMainWindow, { desktopCapturer, Menu } = require("electron")) {
  session.setDisplayMediaRequestHandler(async (request, reply) => {
    const window = getMainWindow();
    const active = () => window && getMainWindow() === window && request.frame === window.webContents.mainFrame;
    if (!request.userGesture || request.audioRequested || !request.videoRequested || !active()) return reply(null);
    let selected;
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 },
      });
      if (sources.length && active()) {
        const menu = Menu.buildFromTemplate(sources.map(source => ({
          label: process.platform === "win32" ? source.name.replaceAll("&", "&&") : source.name,
          click: () => { selected = source; },
        })));
        await new Promise(resolve => menu.popup({ window, callback: resolve }));
      }
    } catch {
      return reply(null);
    }
    // An empty object grants a stream with no video and throws in Electron.
    reply(selected && active() ? { video: selected } : null);
  }, { useSystemPicker: process.platform === "darwin" });
}

module.exports = { configureLiveScreen };
